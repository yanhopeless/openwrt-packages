#!/usr/bin/env python3
"""Generate manifest.json for a single architecture build output."""
import argparse
import json
import re
from pathlib import Path


def parse_apk_filename(filename: str) -> tuple[str, str]:
    stem = filename[:-4] if filename.endswith(".apk") else filename
    m = re.match(r"^(.+?)-(\d[0-9A-Za-z._~+-]*-r\d+[0-9A-Za-z._~+-]*)$", stem)
    if m:
        return m.group(1), m.group(2)
    m2 = re.match(r"^(.+?)-(\d[0-9A-Za-z._~+-]*)$", stem)
    if m2:
        return m2.group(1), m2.group(2)
    return stem, ""


def classify(name: str) -> str:
    if name.startswith("luci-i18n-"):
        return "i18n"
    if name.startswith("luci-theme-"):
        return "theme"
    if name.startswith("luci-"):
        return "luci"
    return "bin"


def find_i18n_match(name: str, by_name: dict[str, dict]) -> dict | None:
    candidates = []
    if name.startswith("luci-app-"):
        slug = name[len("luci-app-") :]
        candidates.append(f"luci-i18n-{slug}-zh-cn")
    elif name.startswith("luci-theme-"):
        slug = name[len("luci-theme-") :]
        candidates.extend([f"luci-i18n-{slug}-theme-zh-cn", f"luci-i18n-{slug}-zh-cn"])
    for cand in candidates:
        if cand in by_name:
            return by_name[cand]
    return None


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--staging", required=True)
    ap.add_argument("--release", required=True)
    ap.add_argument("--series", required=True)
    ap.add_argument("--target", required=True)
    ap.add_argument("--arch", required=True)
    ap.add_argument("--family", default="")
    ap.add_argument("--download-base", required=True)
    ap.add_argument("--kenzo-commit", default="")
    ap.add_argument("--small-commit", default="")
    ap.add_argument("--golang-commit", default="")
    ap.add_argument("--built-at", required=True)
    ap.add_argument("--duration-sec", type=int, default=0)
    ap.add_argument("--failed-tsv", default="")
    ap.add_argument("--build-mode", default="full")
    ap.add_argument("--prev-manifest", default="")
    ap.add_argument("--rebuilt-pkgs", default="")
    ap.add_argument("--removed-pkgs", default="")
    ap.add_argument("--skipped-pkgs", default="")
    args = ap.parse_args()

    staging = Path(args.staging)
    packages = []
    for p in sorted(staging.glob("*.apk")):
        name, version = parse_apk_filename(p.name)
        packages.append(
            {
                "name": name,
                "version": version,
                "filename": p.name,
                "size": p.stat().st_size,
                "category": classify(name),
            }
        )

    by_name = {pkg["name"]: pkg for pkg in packages}
    for pkg in packages:
        match = find_i18n_match(pkg["name"], by_name)
        if match:
            pkg["i18n_name"] = match["name"]
            pkg["i18n_filename"] = match["filename"]

    new_failed: dict[str, dict] = {}
    if args.failed_tsv and Path(args.failed_tsv).is_file():
        for raw in Path(args.failed_tsv).read_text(encoding="utf-8", errors="replace").splitlines():
            if not raw.strip():
                continue
            parts = raw.split("\t")
            src = parts[0]
            reason = parts[1] if len(parts) > 1 else "编译失败"
            log_rel = parts[2] if len(parts) > 2 else ""
            new_failed[src] = {"source": src, "reason": reason, "log": log_rel}

    rebuilt_set = set(args.rebuilt_pkgs.split())
    removed_set = set(args.removed_pkgs.split())
    skipped_set = set(args.skipped_pkgs.split())

    merged_failed: dict[str, dict] = {}
    if args.build_mode == "incremental" and args.prev_manifest and Path(args.prev_manifest).is_file():
        try:
            prev_data = json.loads(Path(args.prev_manifest).read_text(encoding="utf-8"))
            for item in prev_data.get("failed", []):
                src = item.get("source", "")
                if src and src not in rebuilt_set and src not in removed_set and src not in skipped_set:
                    merged_failed[src] = item
        except Exception:
            pass

    merged_failed.update(new_failed)
    failed = [merged_failed[k] for k in sorted(merged_failed)]

    mins, secs = divmod(max(0, args.duration_sec), 60)
    hours, mins = divmod(mins, 60)
    if hours:
        duration_human = f"{hours}h {mins}m"
    elif mins:
        duration_human = f"{mins}m {secs}s"
    else:
        duration_human = f"{secs}s"

    manifest = {
        "openwrt_release": args.release,
        "openwrt_series": args.series,
        "target": args.target,
        "arch": args.arch,
        "family": args.family,
        "download_base": args.download_base.rstrip("/"),
        "kenzo_commit": args.kenzo_commit[:12],
        "small_commit": args.small_commit[:12],
        "golang_commit": args.golang_commit[:12],
        "build_mode": args.build_mode,
        "rebuilt_sources": sorted(rebuilt_set),
        "built_at": args.built_at,
        "duration_sec": args.duration_sec,
        "duration_human": duration_human,
        "package_count": len(packages),
        "failed_count": len(failed),
        "total_bytes": sum(p["size"] for p in packages),
        "packages": packages,
        "failed": failed,
    }
    (staging / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )


if __name__ == "__main__":
    main()
