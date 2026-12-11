#!/usr/bin/env python3
"""
Programmatic compiler for /ui-show previews.

Combines:
1. A reusable HTML template containing <!--__UI_SHOW_ICONS__--> and /*__UI_SHOW_DATA__*/
2. A structured JSON fixture/theme file (data.json)
3. Real vector icons extracted directly from the project's node_modules icon font

Writes one self-contained, offline-safe HTML preview under 512 KB.
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import sys
from pathlib import Path


def _load_extractor():
    mod_path = Path(__file__).resolve().parent / "extract-icons.py"
    spec = importlib.util.spec_from_file_location("extract_icons", mod_path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Could not load {mod_path}")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


_extractor = _load_extractor()
collect_icons_from_json = _extractor.collect_icons_from_json
collect_icons_from_text = _extractor.collect_icons_from_text
extract_multi_pack_symbols = _extractor.extract_multi_pack_symbols


def main() -> int:
    parser = argparse.ArgumentParser(description="Compile a /ui-show interactive HTML preview.")
    parser.add_argument("--template", required=True, help="HTML template path.")
    parser.add_argument("--data", required=True, help="JSON data/theme file path.")
    parser.add_argument("--repo", required=True, help="Project root with node_modules icon pack.")
    parser.add_argument("--pack", default="Ionicons", help="Vector icon pack (default: Ionicons).")
    parser.add_argument("--extra-icons", default="", help="Extra comma-separated icon names.")
    parser.add_argument("--out", required=True, help="Output self-contained HTML path.")
    args = parser.parse_args()

    template_text = Path(args.template).read_text(encoding="utf-8")
    data_obj = json.loads(Path(args.data).read_text(encoding="utf-8"))

    icons: set[str] = set()
    collect_icons_from_json(data_obj, icons)
    collect_icons_from_text(template_text, icons)
    if args.extra_icons:
        for item in args.extra_icons.split(","):
            if item.strip():
                icons.add(item.strip())

    sprite, missing = extract_multi_pack_symbols(Path(args.repo), args.pack, icons)

    if missing:
        print(f"Warning: {len(missing)} icon(s) not found in {args.pack}: {', '.join(missing)}", file=sys.stderr)

    data_json = json.dumps(data_obj, ensure_ascii=False)
    out_html = template_text.replace("<!--__UI_SHOW_ICONS__-->", sprite).replace(
        "/*__UI_SHOW_DATA__*/", data_json
    )

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(out_html, encoding="utf-8")

    size_kb = out_path.stat().st_size / 1024
    print(f"Compiled {out_path} ({size_kb:.1f} KB, {len(icons) - len(missing)} real {args.pack} icons)")
    return 0


if __name__ == "__main__":
    # Allow importing extract-icons.py with hyphenated name cleanly
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    raise SystemExit(main())
