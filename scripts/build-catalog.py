#!/usr/bin/env python3
"""Assemble top-level catalog.json from all compiled architecture manifests."""
import argparse
import json
from pathlib import Path


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--site-dir", required=True)
    ap.add_argument("--targets-file", required=True)
    ap.add_argument("--series", required=True)
    ap.add_argument("--release", required=True)
    ap.add_argument("--kenzo-commit", default="")
    ap.add_argument("--small-commit", default="")
    ap.add_argument("--golang-commit", default="")
    ap.add_argument("--built-at", required=True)
    args = ap.parse_args()

    targets_list = json.loads(Path(args.targets_file).read_text(encoding="utf-8"))
    order_map = {t["arch"]: idx for idx, t in enumerate(targets_list)}
    family_map = {t["arch"]: t.get("family", "Other") for t in targets_list}

    site = Path(args.site_dir)
    series_dir = site / args.series
    arches = []

    if series_dir.is_dir():
        for manifest_path in sorted(series_dir.glob("*/manifest.json")):
            m = json.loads(manifest_path.read_text(encoding="utf-8"))
            arch = m["arch"]
            arches.append(
                {
                    "arch": arch,
                    "family": m.get("family") or family_map.get(arch, "Other"),
                    "target": m.get("target", ""),
                    "release": m.get("openwrt_release", args.release),
                    "series": m.get("openwrt_series", args.series),
                    "kenzo_commit": m.get("kenzo_commit", ""),
                    "small_commit": m.get("small_commit", ""),
                    "golang_commit": m.get("golang_commit", ""),
                    "package_count": m.get("package_count", 0),
                    "failed_count": m.get("failed_count", 0),
                    "total_bytes": m.get("total_bytes", 0),
                    "built_at": m.get("built_at", args.built_at),
                    "duration_human": m.get("duration_human", ""),
                    "meta_path": f"{args.series}/{arch}",
                    "download_base": m.get("download_base", f"{args.series}/{arch}"),
                }
            )

    arches.sort(key=lambda item: (order_map.get(item["arch"], 999), item["arch"]))

    target_kenzo = args.kenzo_commit[:12]
    target_golang = args.golang_commit[:12]
    synced_arch_count = sum(
        1
        for a in arches
        if a.get("release") == args.release
        and (not target_kenzo or a.get("kenzo_commit") == target_kenzo)
        and (not target_golang or a.get("golang_commit") == target_golang)
    )

    catalog = {
        "openwrt_release": args.release,
        "openwrt_series": args.series,
        "kenzo_commit": target_kenzo,
        "small_commit": args.small_commit[:12],
        "golang_commit": target_golang,
        "built_at": args.built_at,
        "arch_count": len(arches),
        "synced_arch_count": synced_arch_count,
        "default_arch": arches[0]["arch"] if arches else "aarch64_cortex-a53",
        "arches": arches,
    }
    (site / "catalog.json").write_text(
        json.dumps(catalog, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )


if __name__ == "__main__":
    main()
