#!/usr/bin/env python3
"""Assemble top-level catalog.json from all compiled architecture manifests."""
import argparse
import json
from pathlib import Path

ARCH_ORDER = ["aarch64_cortex-a53", "x86_64", "aarch64_generic"]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--site-dir", required=True)
    ap.add_argument("--series", required=True)
    ap.add_argument("--release", required=True)
    ap.add_argument("--kenzo-commit", default="")
    ap.add_argument("--small-commit", default="")
    ap.add_argument("--golang-commit", default="")
    ap.add_argument("--built-at", required=True)
    args = ap.parse_args()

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
                    "target": m.get("target", ""),
                    "release": m.get("openwrt_release", args.release),
                    "series": m.get("openwrt_series", args.series),
                    "package_count": m.get("package_count", 0),
                    "failed_count": m.get("failed_count", 0),
                    "total_bytes": m.get("total_bytes", 0),
                    "built_at": m.get("built_at", args.built_at),
                    "duration_human": m.get("duration_human", ""),
                    "base_path": f"{args.series}/{arch}",
                }
            )

    def sort_key(item: dict) -> tuple[int, str]:
        try:
            return (ARCH_ORDER.index(item["arch"]), item["arch"])
        except ValueError:
            return (999, item["arch"])

    arches.sort(key=sort_key)

    catalog = {
        "openwrt_release": args.release,
        "openwrt_series": args.series,
        "kenzo_commit": args.kenzo_commit[:12],
        "small_commit": args.small_commit[:12],
        "golang_commit": args.golang_commit[:12],
        "built_at": args.built_at,
        "default_arch": arches[0]["arch"] if arches else "aarch64_cortex-a53",
        "arches": arches,
    }
    (site / "catalog.json").write_text(
        json.dumps(catalog, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )


if __name__ == "__main__":
    main()
