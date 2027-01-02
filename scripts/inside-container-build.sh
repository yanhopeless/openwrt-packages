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

# Upstream OpenWrt 25.12 APK & GitHub Releases compatibility fixes (non-invasive, idempotent)
python3 - <<'PYEOF'
import re
from pathlib import Path

applied = []

# 1. GitHub Releases silently rewrites '~' -> '.' in release asset filenames, breaking `apk add` (404)
#    and causing asset pruning to drop every tilde-versioned package (LuCI i18n, git apps, ddnsto).
luci_mk = Path("feeds/luci/luci.mk")
if luci_mk.is_file():
    txt = luci_mk.read_text(encoding="utf-8", errors="replace")
    new_txt = txt.replace(
        "printf '%s.%05d~%s' \"$$yday\" \"$$secs\" \"$$2\"",
        "printf '%s.%05d' \"$$yday\" \"$$secs\"",
    )
    if new_txt != txt:
        luci_mk.write_text(new_txt, encoding="utf-8")
        applied.append("feeds/luci/luci.mk (strip ~hash for GitHub Releases)")

pkg_defaults = Path("include/package-defaults.mk")
if pkg_defaults.is_file():
    txt = pkg_defaults.read_text(encoding="utf-8", errors="replace")
    old_block = (
        "  ifneq ($(PKG_VERSION),)\n"
        "    ifneq ($(PKG_RELEASE),)\n"
        "      VERSION:=$(PKG_VERSION)-r$(PKG_RELEASE)\n"
        "    else\n"
        "      VERSION:=$(PKG_VERSION)\n"
        "    endif\n"
        "  else\n"
        "    VERSION:=$(PKG_RELEASE)\n"
        "  endif"
    )
    new_block = (
        "  ifneq ($(PKG_VERSION),)\n"
        "    ifneq ($(PKG_RELEASE),)\n"
        "      VERSION:=$(if $(filter feeds/kenzo/% feeds/small/%,$(patsubst $(TOPDIR)/%,%,$(if $(__pkg_source_makefile),$(__pkg_source_makefile),$(CURDIR)))),$(firstword $(subst ~, ,$(PKG_VERSION))),$(PKG_VERSION))-r$(PKG_RELEASE)\n"
        "    else\n"
        "      VERSION:=$(if $(filter feeds/kenzo/% feeds/small/%,$(patsubst $(TOPDIR)/%,%,$(if $(__pkg_source_makefile),$(__pkg_source_makefile),$(CURDIR)))),$(firstword $(subst ~, ,$(PKG_VERSION))),$(PKG_VERSION))\n"
        "    endif\n"
        "  else\n"
        "    VERSION:=$(PKG_RELEASE)\n"
        "  endif"
    )
    if old_block in txt:
        pkg_defaults.write_text(txt.replace(old_block, new_block, 1), encoding="utf-8")
        applied.append("include/package-defaults.mk (strip ~hash for kenzo/small)")

# 2. luci-theme-design: apk mkpkg rejects a hyphen in PKG_VERSION (e.g. 5.8.0-20240106 -> 5.8.0.20240106)
p = Path("feeds/kenzo/luci-theme-design/Makefile")
if p.is_file():
    txt = p.read_text(encoding="utf-8", errors="replace")
    new_txt = re.sub(r"^(PKG_VERSION:=[0-9]+(?:\.[0-9]+)+)-([0-9]{6,})\s*$", r"\1.\2", txt, flags=re.M)
    if new_txt != txt:
        p.write_text(new_txt, encoding="utf-8")
        applied.append("luci-theme-design (PKG_VERSION hyphen)")

# 3. luci-app-subconverter: Makefile hardcodes $(TOPDIR)/package/$(PKG_NAME)/* instead of $(CURDIR)/*
p = Path("feeds/kenzo/luci-app-subconverter/Makefile")
if p.is_file():
    txt = p.read_text(encoding="utf-8", errors="replace")
    new_txt = txt.replace("$(TOPDIR)/package/$(PKG_NAME)", "$(CURDIR)")
    if new_txt != txt:
        p.write_text(new_txt, encoding="utf-8")
        applied.append("luci-app-subconverter (CURDIR)")

# 4. ddnsto: prebuilt upstream tarball only ships x86_64/aarch64/arm/mipsel binaries
p = Path("feeds/kenzo/ddnsto/Makefile")
if p.is_file():
    txt = p.read_text(encoding="utf-8", errors="replace")
    if "@(" not in txt:
        new_txt = re.sub(r"^(\s*DEPENDS:=)\s*$", r"\1@(x86_64||aarch64||arm||mipsel)", txt, count=1, flags=re.M)
        if new_txt != txt:
            p.write_text(new_txt, encoding="utf-8")
            applied.append("ddnsto (arch DEPENDS)")

# 5. tower: Go package missing $(GO_ARCH_DEPENDS) (fails on armeb / 32-bit powerpc)
p = Path("feeds/kenzo/tower/Makefile")
if p.is_file():
    txt = p.read_text(encoding="utf-8", errors="replace")
    if "GO_ARCH_DEPENDS" not in txt:
        new_txt = re.sub(r"^(\s*DEPENDS:=)(.*)$", r"\1$(GO_ARCH_DEPENDS) \2", txt, count=1, flags=re.M)
        if new_txt != txt:
            p.write_text(new_txt, encoding="utf-8")
            applied.append("tower (GO_ARCH_DEPENDS)")

# 6. openlist2: modernc.org/libc (pure-Go SQLite) lacks big-endian powerpc64 build constraints
p = Path("feeds/kenzo/openlist2/Makefile")
if p.is_file():
    txt = p.read_text(encoding="utf-8", errors="replace")
    if "powerpc64" not in txt:
        new_txt = re.sub(r"^(\s*DEPENDS:=\$\(GO_ARCH_DEPENDS\))(.*)$", r"\1 @!powerpc64\2", txt, count=1, flags=re.M)
        if new_txt != txt:
            p.write_text(new_txt, encoding="utf-8")
            applied.append("openlist2 (!powerpc64)")

print(f"[compat] Applied {len(applied)} patch(es): {', '.join(applied) if applied else 'none'}")
PYEOF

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

queue_pkg() {
  local p="$1"
  is_skipped "$p" && return 0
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
}

if [ "${INCREMENTAL:-0}" = "1" ] || [ -n "${ONLY_PKGS:-}" ]; then
  for p in ${ONLY_PKGS:-}; do
    if [ -d "package/feeds/kenzo/${p}" ]; then
      queue_pkg "$p"
    else
      log "Note: queued package '${p}' not found in feeds/kenzo (possibly removed)."
    fi
  done
else
  for d in package/feeds/kenzo/*; do
    [ -d "$d" ] || continue
    queue_pkg "$(basename "$d")"
  done
fi

# Ensure quickfile always runs before luci-app-quickfile if both are queued
if [ "${#PKGS_HEAVY[@]}" -gt 1 ]; then
  ORDERED_HEAVY=()
  for p in quickfile luci-app-quickfile; do
    for h in "${PKGS_HEAVY[@]}"; do
      [ "$h" = "$p" ] && ORDERED_HEAVY+=("$p")
    done
  done
  PKGS_HEAVY=("${ORDERED_HEAVY[@]}")
fi

CANDIDATE_PKGS=("${PKGS_BIN[@]}" "${PKGS_LIB[@]}" "${PKGS_THEME[@]}" "${PKGS_APP[@]}" "${PKGS_HEAVY[@]}")
log "Mode: INCREMENTAL=${INCREMENTAL:-0} · Candidate dirs: ${#CANDIDATE_PKGS[@]} (skipped: ${SKIP_PACKAGES:-none})"

: > /staging/failed.tsv

if [ "${#CANDIDATE_PKGS[@]}" -gt 0 ]; then
  cat > .config <<'CFG'
CONFIG_USE_APK=y
CONFIG_SIGNED_PACKAGES=y
CONFIG_LUCI_LANG_zh_Hans=y
CONFIG_ALL=n
CONFIG_ALL_KMODS=n
CONFIG_ALL_NONSHARED=n
CFG

  python3 - "$SDK_DIR/feeds/kenzo.index" "${CANDIDATE_PKGS[@]}" >> .config <<'PYEOF'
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
        cur_src = parts[-2] if len(parts) >= 4 and parts[0] == "feeds" and parts[1] == "kenzo" else None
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

  : > /staging/.skipped_arch
  # Filter candidate source dirs to those with at least one enabled subpackage for this arch
  mapfile -t ALL_PKGS < <(python3 - "$SDK_DIR/feeds/kenzo.index" "$SDK_DIR/.config" "$SDK_DIR/tmp/.config-package.in" "${CANDIDATE_PKGS[@]}" <<'PYEOF'
import re
import sys
from pathlib import Path

index_path = Path(sys.argv[1])
config_path = Path(sys.argv[2])
kconfig_path = Path(sys.argv[3])
candidates = sys.argv[4:]

enabled = set()
for line in config_path.read_text(encoding="utf-8", errors="replace").splitlines():
    if line.startswith("CONFIG_PACKAGE_") and (line.endswith("=m") or line.endswith("=y")):
        enabled.add(line[len("CONFIG_PACKAGE_"):-2])

src_to_pkgs: dict[str, set[str]] = {}
cur_src = None
for line in index_path.read_text(encoding="utf-8", errors="replace").splitlines():
    if line.startswith("Source-Makefile:"):
        parts = line.split(":", 1)[1].strip().split("/")
        cur_src = parts[-2] if len(parts) >= 4 and parts[0] == "feeds" and parts[1] == "kenzo" else None
    elif line.startswith("Package:") and cur_src:
        pkg = line.split(":", 1)[1].strip()
        if pkg:
            src_to_pkgs.setdefault(cur_src, set()).add(pkg)

skipped_arch = []
for src in candidates:
    subpkgs = src_to_pkgs.get(src, set())
    if not subpkgs or (subpkgs & enabled):
        print(src)
    else:
        skipped_arch.append(src)

Path("/staging/.skipped_arch").write_text(
    ("\n".join(skipped_arch) + "\n") if skipped_arch else "", encoding="utf-8"
)

if skipped_arch:
    print(f"[container] Skipped {len(skipped_arch)} arch/dep-unsupported package(s): {' '.join(skipped_arch)}", file=sys.stderr)
    if kconfig_path.is_file():
        kc = kconfig_path.read_text(encoding="utf-8", errors="replace")
        for src in skipped_arch:
            for pkg in sorted(src_to_pkgs.get(src, set())):
                if pkg.startswith("luci-i18n-"):
                    continue
                m = re.search(rf"(?ms)^\s*config PACKAGE_{re.escape(pkg)}\n(.*?)(?=^\s*(?:config|menuconfig|menu|endmenu|if|endif|choice|endchoice)\b|\Z)", kc)
                if m:
                    deps = [l.strip() for l in m.group(1).splitlines() if l.strip().startswith("depends on ")]
                    if deps:
                        print(f"[container]   why skipped {pkg}: {'; '.join(deps)}", file=sys.stderr)
PYEOF
  )

  TOTAL="${#ALL_PKGS[@]}"
  log "Enabled for ${OPENWRT_ARCH}: ${TOTAL} source directories."

  # Prune unnecessary official runtime DEPENDS from tmp/.packagedeps for pure LuCI, pure Go,
  # and prebuilt/script packages (runtime DEPENDS in .apk metadata remain 100% intact).
  if [ -f tmp/.packagedeps ]; then
    cp -f tmp/.packagedeps tmp/.packagedeps.full
    python3 - "$SDK_DIR" <<'PYEOF'
import re
import sys
from pathlib import Path

sdk_dir = Path(sys.argv[1])
deps_path = sdk_dir / "tmp/.packagedeps"
pruned_list_path = sdk_dir / "tmp/.pruned_kenzo_pkgs"


def split_make_tokens(s: str) -> list[str]:
    tokens = []
    buf = []
    depth = 0
    for ch in s:
        if ch == "(":
            depth += 1
            buf.append(ch)
        elif ch == ")":
            depth = max(0, depth - 1)
            buf.append(ch)
        elif ch.isspace() and depth == 0:
            if buf:
                tokens.append("".join(buf))
                buf = []
        else:
            buf.append(ch)
    if buf:
        tokens.append("".join(buf))
    return tokens


def is_no_c_link(pkg_name: str) -> bool:
    mf = sdk_dir / "package/feeds/kenzo" / pkg_name / "Makefile"
    if not mf.is_file():
        return False
    text = mf.read_text(encoding="utf-8", errors="replace")
    if "rust-package.mk" in text:
        return False
    if "golang-package.mk" in text:
        return not bool(re.search(r"CGO_ENABLED\s*[:?]?=\s*1", text))
    empty_compile = bool(
        re.search(
            r"define\s+Build/Compile\b[^\n]*\r?\n(?:\s*(?:#[^\n]*|:|true)?\r?\n)*\s*endef",
            text,
        )
    )
    if empty_compile:
        return True
    if "luci.mk" in text and "define Build/Compile" not in text:
        return True
    return False


lines = deps_path.read_text(encoding="utf-8", errors="replace").splitlines()
out_lines = []
pruned_pkgs = []
pat = re.compile(r"^(\$\(curdir\)/feeds/kenzo/([^/\s]+)/compile\s*\+=\s*)(.*)$")

for line in lines:
    m = pat.match(line)
    if m and is_no_c_link(m.group(2)):
        prefix, pkg_name, rhs = m.group(1), m.group(2), m.group(3)
        tokens = split_make_tokens(rhs)
        kept = [
            t
            for t in tokens
            if "/host/compile" in t
            or "/toolchain/compile" in t
            or "/feeds/kenzo/" in t
            or "/feeds/small/" in t
        ]
        pruned_pkgs.append(pkg_name)
        if kept:
            out_lines.append(prefix + " ".join(kept))
        # else: drop the line entirely (zero target runtime deps needed at build time)
    else:
        out_lines.append(line)

deps_path.write_text("\n".join(out_lines) + "\n", encoding="utf-8")
pruned_list_path.write_text("\n".join(sorted(set(pruned_pkgs))) + "\n", encoding="utf-8")
print(f"[deps] Pruned official runtime DEPENDS for {len(set(pruned_pkgs))} pure LuCI/Go/script packages.")
PYEOF
    cp -f tmp/.packagedeps tmp/.packagedeps.pruned
    touch tmp/.packagedeps tmp/.packagedeps.pruned
    # Prevent OpenWrt SDK's prepare-tmpinfo (run on every make invocation) from overwriting pruned tmp/.packagedeps
    if [ -f include/toplevel.mk ] && grep -q 'package-metadata\.pl mk tmp/\.packageinfo > tmp/\.packagedeps' include/toplevel.mk; then
      sed -i 's|\./scripts/package-metadata\.pl mk tmp/\.packageinfo > tmp/\.packagedeps|{ [ -f tmp/.packagedeps.pruned ] \&\& cp -f tmp/.packagedeps.pruned tmp/.packagedeps \|\| ./scripts/package-metadata.pl mk tmp/.packageinfo > tmp/.packagedeps; }|' include/toplevel.mk
      log "Locked pruned tmp/.packagedeps against SDK prepare-tmpinfo regeneration."
    fi
  fi

  # Pre-build toolchain once (~2s in SDK) so staging_dir/pkginfo has libc.so / libgcc_s.so.1 provides for Go/C packages
  TOOLCHAIN_TARGET=""
  if [ -d package/toolchain ]; then
    TOOLCHAIN_TARGET="package/toolchain/compile"
  elif [ -d package/libs/toolchain ]; then
    TOOLCHAIN_TARGET="package/libs/toolchain/compile"
  elif [ -d package/feeds/base/toolchain ]; then
    TOOLCHAIN_TARGET="package/feeds/base/toolchain/compile"
  fi
  if [ -n "$TOOLCHAIN_TARGET" ]; then
    log "Pre-building ${TOOLCHAIN_TARGET} (libc/libgcc provides)..."
    make "${TOOLCHAIN_TARGET}" -j"${BUILD_JOBS}" V=s > /staging/logs/_toolchain.log 2>&1 \
      && rm -f /staging/logs/_toolchain.log \
      || log "WARN: ${TOOLCHAIN_TARGET} pre-build failed (see logs/_toolchain.log); continuing."
  fi

  # Pre-build luci-base/host (po2lmo) once (~3s) so all LuCI packages can compile .po -> .lmo
  if [ -d package/feeds/luci/luci-base ]; then
    log "Pre-building luci-base/host (po2lmo)..."
    make package/feeds/luci/luci-base/host/compile -j"${BUILD_JOBS}" V=s > /staging/logs/_luci-base-host.log 2>&1 \
      && rm -f /staging/logs/_luci-base-host.log \
      || log "WARN: luci-base/host pre-build failed (see logs/_luci-base-host.log); continuing."
  fi

  # Pre-build Go host toolchain only when at least one queued kenzo Go package is enabled on this arch
  NEED_GO=0
  for p in "${ALL_PKGS[@]}"; do
    if grep -q 'golang-package\.mk' "package/feeds/kenzo/${p}/Makefile" 2>/dev/null; then
      NEED_GO=1
      break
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

  restore_full_deps_for_pkg() {
    local target_pkg="$1"
    [ -f tmp/.packagedeps.full ] || return 0
    grep -Fxq "$target_pkg" tmp/.pruned_kenzo_pkgs 2>/dev/null || return 0
    if python3 - "$target_pkg" <<'PYEOF'
import re, sys
from pathlib import Path

pkg = sys.argv[1]
pat = re.compile(r"^\$\(curdir\)/feeds/kenzo/" + re.escape(pkg) + r"/compile\s*\+=")
full_lines = Path("tmp/.packagedeps.full").read_text(encoding="utf-8", errors="replace").splitlines()
orig = [l for l in full_lines if pat.match(l)]
if not orig:
    raise SystemExit(1)
cur_lines = Path("tmp/.packagedeps").read_text(encoding="utf-8", errors="replace").splitlines()
kept = [l for l in cur_lines if not pat.match(l)]
merged = "\n".join(kept + orig) + "\n"
Path("tmp/.packagedeps").write_text(merged, encoding="utf-8")
Path("tmp/.packagedeps.pruned").write_text(merged, encoding="utf-8")
PYEOF
    then
      touch tmp/.packagedeps tmp/.packagedeps.pruned
      log "  Restored full DEPENDS for ${target_pkg} before retry."
    fi
  }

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
      # Safety net: if a pruned package failed (e.g. missing link library), restore full deps and retry
      restore_full_deps_for_pkg "$pkg"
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
      # Keep only the trailing 400 lines so failure logs stay tiny (<64 KB) on GitHub Pages
      if [ -f "$log_file" ] && [ "$(wc -c < "$log_file")" -gt 65536 ]; then
        tail -n 400 "$log_file" > "${log_file}.tail" && mv -f "${log_file}.tail" "$log_file"
      fi
    fi
  done

  log "Compilation loop finished: source_ok=${OK_SRC}, source_fail=${FAIL_SRC}"
fi

rm -rf /staging/.fresh
mkdir -p /staging/.fresh
find "${SDK_DIR}/bin/packages" -type f -name '*.apk' \( -path '*/kenzo/*' -o -path '*/small/*' \) -exec cp -f {} /staging/.fresh/ \; 2>/dev/null || true

python3 - "$SDK_DIR" "${INCREMENTAL:-0}" <<'PYEOF'
import re
import shutil
import sys
from pathlib import Path

sdk_dir = Path(sys.argv[1])
incremental = sys.argv[2] == "1"
staging = Path("/staging")
fresh_dir = staging / ".fresh"
prev_dir = Path("/prev")


def parse_apk_name(filename: str) -> str:
    stem = filename[:-4] if filename.endswith(".apk") else filename
    m = re.match(r"^(.+?)-(\d[0-9A-Za-z._~+-]*-r\d+[0-9A-Za-z._~+-]*)$", stem)
    if m:
        return m.group(1)
    m2 = re.match(r"^(.+?)-(\d[0-9A-Za-z._~+-]*)$", stem)
    if m2:
        return m2.group(1)
    return stem


fresh_files = sorted(fresh_dir.glob("*.apk"))
fresh_names = {parse_apk_name(p.name) for p in fresh_files}

kept = 0
replaced = 0
dropped = 0

if incremental and prev_dir.is_dir():
    valid_names: set[str] = set()
    for idx_name in ("kenzo.index", "small.index"):
        idx_path = sdk_dir / "feeds" / idx_name
        if idx_path.is_file():
            for line in idx_path.read_text(encoding="utf-8", errors="replace").splitlines():
                if line.startswith("Package:"):
                    pkg = line.split(":", 1)[1].strip()
                    if pkg:
                        valid_names.add(pkg)

    for prev_apk in sorted(prev_dir.glob("*.apk")):
        name = parse_apk_name(prev_apk.name)
        if name in fresh_names:
            replaced += 1
            continue
        if valid_names and name not in valid_names:
            dropped += 1
            continue
        shutil.copy2(prev_apk, staging / prev_apk.name)
        kept += 1

new_filenames = []
for f in fresh_files:
    shutil.copy2(f, staging / f.name)
    new_filenames.append(f.name)

(staging / ".new_apks").write_text(
    ("\n".join(new_filenames) + "\n") if new_filenames else "", encoding="utf-8"
)
shutil.rmtree(fresh_dir, ignore_errors=True)
print(
    f"[merge] incremental={incremental} fresh={len(fresh_files)} kept={kept} replaced={replaced} dropped={dropped}"
)
PYEOF

cd /staging
shopt -s nullglob
APKS=( *.apk )
shopt -u nullglob

if [ "${#APKS[@]}" -eq 0 ]; then
  log "ERROR: zero .apk files produced!"
  exit 1
fi

if ls *~*.apk >/dev/null 2>&1; then
  log "WARN: found APK filename(s) containing '~' (GitHub Releases rewrites '~' to '.'):"
  ls -1 *~*.apk
fi

log "Generating signed packages.adb for ${#APKS[@]} APK files..."
"${SDK_DIR}/staging_dir/host/bin/apk" mkndx \
  --root "$SDK_DIR" \
  --keys-dir "$SDK_DIR" \
  --allow-untrusted \
  --description "${GITHUB_REPO:-yanhopeless/openwrt-packages} ${OPENWRT_RELEASE}/${OPENWRT_ARCH}" \
  --sign "${SDK_DIR}/private-key.pem" \
  --output packages.adb \
  "${APKS[@]}"

sha256sum "${APKS[@]}" packages.adb > sha256sums
log "Index generated successfully ($(ls -lh packages.adb | awk '{print $5}'))."
