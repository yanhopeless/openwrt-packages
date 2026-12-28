#!/usr/bin/env bash
# Runs inside the Debian 12 openwrt-sdk-builder container as non-root user builder.
set -euo pipefail

log() { echo "[container $(date -u '+%H:%M:%S UTC')] $*"; }

git config --global --add safe.directory '*'
git config --global advice.detachedHead false

log "Extracting SDK ${SDK_FILE}..."
tar --use-compress-program=unzstd -xf "/sdk-cache/${SDK_FILE}" -C /work
SDK_DIR="$(find /work -mindepth 1 -maxdepth 1 -type d -name 'openwrt-sdk-*' | head -n1)"
if [ -z "$SDK_DIR" ]; then
  echo "ERROR: extracted SDK directory not found" >&2
  exit 1
fi
cd "$SDK_DIR"

# Reuse cached dl directory and persistent ECDSA signing keys
rm -rf dl
ln -s /dl-cache dl
cp -f /keys/private-key.pem ./private-key.pem
cp -f /keys/public-key.pem ./public-key.pem
chmod 600 ./private-key.pem

# Prepend kenzo + small feeds; omit telephony/video to speed up indexing and avoid Kconfig cycles
{
  echo "src-git kenzo ${KENZO_REPO}"
  echo "src-git small ${SMALL_REPO}"
  grep -vE '^src-git[[:space:]]+(telephony|video)[[:space:]]' feeds.conf.default
} > feeds.conf

log "Updating OpenWrt feeds..."
./scripts/feeds update -a

log "Replacing feeds/packages/lang/golang with ${GOLANG_REPO} (${GOLANG_BRANCH})..."
rm -rf feeds/packages/lang/golang
git clone --depth=1 -b "${GOLANG_BRANCH}" "${GOLANG_REPO}" feeds/packages/lang/golang

log "Installing feeds..."
./scripts/feeds install -a -p kenzo
./scripts/feeds install -a

declare -a PKGS_BIN=()
declare -a PKGS_LIB=()
declare -a PKGS_THEME=()
declare -a PKGS_APP=()
declare -a PKGS_HEAVY=()

is_skipped() {
  local target="$1"
  for s in ${SKIP_PACKAGES:-}; do
    [ "$s" = "$target" ] && return 0
  done
  return 1
}

if [ -n "${ONLY_PKGS:-}" ]; then
  for p in ${ONLY_PKGS}; do
    [ -d "package/feeds/kenzo/${p}" ] && PKGS_BIN+=("$p")
  done
else
  for d in package/feeds/kenzo/*; do
    [ -d "$d" ] || continue
    p="$(basename "$d")"
    is_skipped "$p" && continue
    if [ "$p" = "quickfile" ] || [ "$p" = "luci-app-quickfile" ]; then
      PKGS_HEAVY+=("$p")
    elif [[ "$p" == luci-lib-* ]]; then
      PKGS_LIB+=("$p")
    elif [[ "$p" == luci-theme-* ]]; then
      PKGS_THEME+=("$p")
    elif [[ "$p" == luci-app-* ]]; then
      PKGS_APP+=("$p")
    else
      PKGS_BIN+=("$p")
    fi
  done
fi

ALL_PKGS=("${PKGS_BIN[@]}" "${PKGS_LIB[@]}" "${PKGS_THEME[@]}" "${PKGS_APP[@]}" "${PKGS_HEAVY[@]}")
TOTAL="${#ALL_PKGS[@]}"
log "Queued ${TOTAL} source directories from feeds/kenzo."

cat > .config <<'CFG'
CONFIG_USE_APK=y
CONFIG_SIGNED_PACKAGES=y
CONFIG_LUCI_LANG_zh_Hans=y
CONFIG_ALL=n
CONFIG_ALL_KMODS=n
CONFIG_ALL_NONSHARED=n
CFG

python3 - "$SDK_DIR/feeds/kenzo.index" "${ALL_PKGS[@]}" >> .config <<'PYEOF'
import sys
from pathlib import Path

index_path = Path(sys.argv[1])
queued = set(sys.argv[2:])
exclude_subpkgs = {"smartdns-ui"}

cur_src = None
selected = []
for line in index_path.read_text(encoding="utf-8", errors="replace").splitlines():
    if line.startswith("Source-Makefile:"):
        parts = line.split(":", 1)[1].strip().split("/")
        cur_src = parts[2] if len(parts) >= 4 and parts[0] == "feeds" and parts[1] == "kenzo" else None
    elif line.startswith("Package:") and cur_src in queued:
        pkg = line.split(":", 1)[1].strip()
        if not pkg or pkg in exclude_subpkgs:
            continue
        if pkg.startswith("luci-i18n-") and not pkg.endswith("-zh-cn"):
            continue
        selected.append(pkg)

for pkg in sorted(set(selected)):
    print(f"CONFIG_PACKAGE_{pkg}=m")
print(f"# Selected {len(set(selected))} kenzo binary packages (incl. zh-cn i18n)", file=sys.stderr)
PYEOF

make defconfig >/dev/null 2>&1 || make defconfig >/dev/null
SEL_COUNT="$(grep -c '^CONFIG_PACKAGE_.*=m$' .config || true)"
log "Configured ${SEL_COUNT} module packages in .config."

# Pre-build Go host toolchain only when at least one selected kenzo Go package is supported on this arch
NEED_GO=0
for p in "${ALL_PKGS[@]}"; do
  if grep -q 'golang-package\.mk' "package/feeds/kenzo/${p}/Makefile" 2>/dev/null; then
    if grep -q "^CONFIG_PACKAGE_${p}=m$" .config 2>/dev/null; then
      NEED_GO=1
      break
    fi
  fi
done

if [ "$NEED_GO" -eq 1 ] && [ -d package/feeds/packages/golang ]; then
  log "Pre-building golang/host toolchain (-j${BUILD_JOBS})..."
  if ! make package/feeds/packages/golang/host/compile -j"${BUILD_JOBS}" V=s > /staging/logs/_golang-host.log 2>&1; then
    log "WARN: golang/host pre-build failed (see logs/_golang-host.log); continuing."
  else
    rm -f /staging/logs/_golang-host.log
  fi
fi

: > /staging/failed.tsv
OK_SRC=0
FAIL_SRC=0
QUICKFILE_TIMED_OUT=0

for idx in "${!ALL_PKGS[@]}"; do
  pkg="${ALL_PKGS[$idx]}"
  num="$((idx + 1))"
  if [ "$pkg" = "luci-app-quickfile" ] && [ "$QUICKFILE_TIMED_OUT" -eq 1 ]; then
    FAIL_SRC="$((FAIL_SRC + 1))"
    printf '%s\t%s\t%s\n' "$pkg" "依赖 quickfile 编译超时（Rust/LLVM）" "logs/quickfile.log" >> /staging/failed.tsv
    log "[${num}/${TOTAL}] SKIP ${pkg}: quickfile already timed out."
    continue
  fi
  log "[${num}/${TOTAL}] Compiling ${pkg}..."
  log_file="/staging/logs/${pkg}.log"
  pkg_limit="${PKG_TIMEOUT:-900}"
  if [ "$pkg" = "quickfile" ]; then
    pkg_limit="600"
  fi
  rc=0
  timeout "$pkg_limit" make "package/feeds/kenzo/${pkg}/compile" -j"${BUILD_JOBS}" V=s > "$log_file" 2>&1 || rc=$?
  if [ "$rc" -ne 0 ] && [ "$rc" -ne 124 ]; then
    rc=0
    timeout "$pkg_limit" make "package/feeds/kenzo/${pkg}/compile" -j1 V=s >> "$log_file" 2>&1 || rc=$?
  fi
  if [ "$rc" -eq 0 ]; then
    OK_SRC="$((OK_SRC + 1))"
    rm -f "$log_file"
  else
    FAIL_SRC="$((FAIL_SRC + 1))"
    if [ "$rc" -eq 124 ]; then
      reason="编译超时 (>${pkg_limit}s)"
      [ "$pkg" = "quickfile" ] && QUICKFILE_TIMED_OUT=1
    else
      reason="$(grep -iE 'error:|ERROR:|failed|No such file|not found|cannot find|incompatible' "$log_file" | tail -n1 | tr '\t\r\n' '   ' | cut -c1-140 || true)"
      [ -n "$reason" ] || reason="退出码 ${rc}"
    fi
    printf '%s\t%s\t%s\n' "$pkg" "$reason" "logs/${pkg}.log" >> /staging/failed.tsv
    log "  FAIL ${pkg}: ${reason}"
  fi
done

log "Compilation loop finished: source_ok=${OK_SRC}, source_fail=${FAIL_SRC}"

find "${SDK_DIR}/bin/packages" -type f -name '*.apk' \( -path '*/kenzo/*' -o -path '*/small/*' \) -exec cp -f {} /staging/ \; 2>/dev/null || true

cd /staging
shopt -s nullglob
APKS=( *.apk )
shopt -u nullglob

if [ "${#APKS[@]}" -eq 0 ]; then
  log "ERROR: zero .apk files produced!"
  exit 1
fi

log "Generating signed packages.adb for ${#APKS[@]} APK files..."
"${SDK_DIR}/staging_dir/host/bin/apk" mkndx \
  --root "$SDK_DIR" \
  --keys-dir "$SDK_DIR" \
  --allow-untrusted \
  --description "yanhopeless/openwrt-packages ${OPENWRT_RELEASE}/${OPENWRT_ARCH}" \
  --sign "${SDK_DIR}/private-key.pem" \
  --output packages.adb \
  "${APKS[@]}"

sha256sum "${APKS[@]}" packages.adb > sha256sums
log "Index generated successfully ($(ls -lh packages.adb | awk '{print $5}'))."
