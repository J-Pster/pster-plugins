#!/usr/bin/env python3
"""
Extract exact vector SVG <symbol> sprites from a project's real icon font
(e.g., @expo/vector-icons Ionicons.ttf + glyphmaps/Ionicons.json) or SVG folder.

Produces a tiny inline <svg style="display:none"> sprite so ui-show previews
render pixel-identical production icons with zero CDN or network dependencies.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Iterable

try:
    from fontTools.pens.svgPathPen import SVGPathPen
    from fontTools.ttLib import TTFont
except ImportError:
    print(
        'Missing dependency: fontTools. Install with "pip install fonttools" (or run inside a venv with fonttools installed).',
        file=sys.stderr,
    )
    sys.exit(2)

DEFAULT_VECTOR_ICON_ROOTS = [
    "node_modules/@expo/vector-icons/build/vendor/react-native-vector-icons",
    "node_modules/react-native-vector-icons",
]


def find_icon_pack(repo: Path, pack: str) -> tuple[Path, Path]:
    """Locate <pack>.ttf and glyphmaps/<pack>.json inside the project's node_modules."""
    for rel in DEFAULT_VECTOR_ICON_ROOTS:
        base = repo / rel
        font_path = base / "Fonts" / f"{pack}.ttf"
        glyph_path = base / "glyphmaps" / f"{pack}.json"
        if font_path.is_file() and glyph_path.is_file():
            return font_path, glyph_path
    raise FileNotFoundError(
        f"Could not find {pack}.ttf and glyphmaps/{pack}.json under {repo}/node_modules"
    )


def collect_icons_from_json(data: object, found: set[str]) -> None:
    """Recursively collect icon names from keys like icon, activeIcon, inactiveIcon."""
    if isinstance(data, dict):
        for k, v in data.items():
            if isinstance(v, str) and k in {"icon", "activeIcon", "inactiveIcon", "iconName"}:
                if v.strip():
                    found.add(v.strip())
            else:
                collect_icons_from_json(v, found)
    elif isinstance(data, list):
        for item in data:
            collect_icons_from_json(item, found)


def collect_icons_from_text(text: str, found: set[str]) -> None:
    """Scan template text for ic('icon-name') or ic('Pack:icon-name') references."""
    for match in re.finditer(r"""ic\(\s*['"]([A-Za-z0-9_:-]+)['"]""", text):
        found.add(match.group(1))
    for match in re.finditer(r"""#ic-([a-z0-9-]+)""", text):
        found.add(match.group(1))


def symbol_id_for(raw_name: str) -> str:
    """Normalize 'Pack:name' or 'name' into a safe SVG symbol id suffix."""
    return raw_name.split(":", 1)[1] if ":" in raw_name else raw_name


def extract_multi_pack_symbols(
    repo: Path, default_pack: str, icon_names: Iterable[str]
) -> tuple[str, list[str]]:
    """Extract SVG <symbol> definitions across one or more vector icon packs."""
    grouped: dict[str, list[str]] = {}
    for raw in sorted(set(icon_names)):
        if ":" in raw:
            pack, name = raw.split(":", 1)
        else:
            pack, name = default_pack, raw
        grouped.setdefault(pack, []).append(name)

    all_symbols: list[str] = []
    all_missing: list[str] = []

    for pack, names in grouped.items():
        font_path, glyph_path = find_icon_pack(repo, pack)
        glyphmap: dict[str, int] = json.loads(glyph_path.read_text(encoding="utf-8"))
        font = TTFont(str(font_path))
        cmap = font.getBestCmap() or {}
        glyph_set = font.getGlyphSet()
        hmtx = font["hmtx"]
        upm = int(font["head"].unitsPerEm)
        ascent = int(font["hhea"].ascent)

        for name in names:
            codepoint = glyphmap.get(name)
            if codepoint is None or codepoint not in cmap:
                all_missing.append(f"{pack}:{name}")
                continue
            glyph_name = cmap[codepoint]
            if glyph_name not in glyph_set:
                all_missing.append(f"{pack}:{name}")
                continue

            pen = SVGPathPen(glyph_set)
            glyph_set[glyph_name].draw(pen)
            d = pen.getCommands()
            advance_w = int(hmtx[glyph_name][0]) if glyph_name in hmtx.metrics else upm
            vw = advance_w if advance_w > 0 else upm

            all_symbols.append(
                f'  <symbol id="ic-{name}" viewBox="0 0 {vw} {upm}">'
                f'<g transform="translate(0,{ascent}) scale(1,-1)">'
                f'<path d="{d}" fill="currentColor"/>'
                f"</g></symbol>"
            )

    sprite = (
        '<svg xmlns="http://www.w3.org/2000/svg" '
        'style="position:absolute;width:0;height:0;overflow:hidden" aria-hidden="true">\n'
        + "\n".join(all_symbols)
        + "\n</svg>"
    )
    return sprite, all_missing


def extract_ttf_symbols(
    font_path: Path, glyph_path: Path, icon_names: Iterable[str]
) -> tuple[str, list[str]]:
    """Backwards-compatible single-pack wrapper."""
    repo = font_path.parents[4]
    pack = font_path.stem
    return extract_multi_pack_symbols(repo, pack, icon_names)


def main() -> int:
    parser = argparse.ArgumentParser(description="Extract real SVG icon sprite from project node_modules.")
    parser.add_argument("--repo", required=True, help="Path to the project root containing node_modules.")
    parser.add_argument("--pack", default="Ionicons", help="Vector icon pack name (default: Ionicons).")
    parser.add_argument("--icons", default="", help="Comma-separated list of icon names.")
    parser.add_argument("--from-json", help="Optional JSON data file to auto-discover icon names.")
    parser.add_argument("--from-template", help="Optional HTML template file to scan for ic('...') names.")
    parser.add_argument("--out", help="Optional output file path (prints to stdout if omitted).")
    args = parser.parse_args()

    icons: set[str] = set()
    if args.icons:
        for item in args.icons.split(","):
            if item.strip():
                icons.add(item.strip())
    if args.from_json:
        collect_icons_from_json(json.loads(Path(args.from_json).read_text(encoding="utf-8")), icons)
    if args.from_template:
        collect_icons_from_text(Path(args.from_template).read_text(encoding="utf-8"), icons)

    if not icons:
        print("Error: no icon names provided or discovered.", file=sys.stderr)
        return 1

    font_path, glyph_path = find_icon_pack(Path(args.repo), args.pack)
    sprite, missing = extract_ttf_symbols(font_path, glyph_path, icons)

    if missing:
        print(f"Warning: missing icons in {args.pack}: {', '.join(missing)}", file=sys.stderr)

    if args.out:
        Path(args.out).write_text(sprite, encoding="utf-8")
    else:
        print(sprite)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
