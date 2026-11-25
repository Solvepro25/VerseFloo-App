#!/usr/bin/env python3
"""Unpack the WordAlive/VerseFloo design bundle into clean per-screen HTML.

Usage:
    python scripts/extract.py [path/to/design-bundle.html] [--out design]

The source is a "bundler" HTML file:
  * outer  <script type="__bundler/manifest">   {uuid: {mime, compressed, data(base64)}}
  * outer  <script type="__bundler/page_order"> [uuid, ...]  (90 screens)
  * outer  <script type="__bundler/template">   JSON string: a board of <iframe src="about:blank#uuid">
    each preceded by an <h2> holding the screen name; width/height give the breakpoint.
  * every screen is itself a bundle with the same blocks; its template holds the real,
    static, inline-styled markup inside <x-dc>, plus Plus Jakarta Sans woff2 fonts and
    runtime scripts referenced by manifest uuid.

Outputs (re-runnable, overwrites):
  <out>/screens/NN-<slug>.html  clean standalone HTML for each screen (fonts linked locally)
  <out>/fonts/<sha1>.woff2      font files referenced by the screens (deduplicated)
  <out>/screens.json            [{index, name, slug, width, height, uuid, file}]

Cleaning rules: drop the runtime <script src=uuid>, the <script type="text/x-dc"> logic block
and any other scripts; unwrap <x-dc>/<helmet>; rename sc-camel-* attributes to their camelCase
SVG names (sc-camel-view-box -> viewBox); rewrite font url("uuid") to ../fonts/uuid.woff2.
Markup is never edited by hand: re-run this script after the design file changes.
"""
from __future__ import annotations

import argparse
import base64
import gzip
import hashlib
import html
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def block(kind: str, src: str) -> str | None:
    m = re.search(r'<script type="' + re.escape(kind) + r'">(.*?)</script>', src, re.S)
    return m.group(1) if m else None


def asset_bytes(entry: dict) -> bytes:
    raw = base64.b64decode(entry["data"])
    if str(entry.get("compressed")).lower() == "true":
        raw = gzip.decompress(raw)
    return raw


def slugify(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")


def camel(attr: str) -> str:
    head, *rest = attr.split("-")
    return head + "".join(p.capitalize() for p in rest)


def clean_screen(template: str, fonts: dict[str, str]) -> str:
    t = template
    # 1. drop every <script ...>...</script> (runtime + text/x-dc logic)
    t = re.sub(r"<script\b[^>]*>.*?</script>", "", t, flags=re.S)
    # 2. collect <style> from <helmet> into head, unwrap x-dc/helmet
    styles = re.findall(r"<style>(.*?)</style>", t, flags=re.S)
    t = re.sub(r"<helmet>.*?</helmet>", "", t, flags=re.S)
    t = re.sub(r"</?x-dc>", "", t)
    # 3. sc-camel-foo-bar="..." -> fooBar="..."
    t = re.sub(r"\bsc-camel-([a-z-]+)=", lambda m: camel(m.group(1)) + "=", t)
    # 3b. <sc-raw-select> wrappers are real <select> elements
    t = re.sub(r"<(/?)sc-raw-([a-z]+)", r"<\1\2", t)
    css = "\n".join(styles)
    # 4. fonts: url("uuid") -> ../fonts/uuid.woff2
    def font_url(m: re.Match) -> str:
        uid = m.group(1)
        return f'url("../fonts/{fonts[uid]}.woff2")' if uid in fonts else m.group(0)

    css = re.sub(r'url\("([0-9a-f-]{36})"\)', font_url, css)
    body = re.search(r"<body>(.*)</body>", t, flags=re.S)
    title = re.search(r"<title>(.*?)</title>", t, flags=re.S)
    inner = body.group(1).strip() if body else t
    return (
        "<!DOCTYPE html>\n<html lang=\"en\"><head><meta charset=\"utf-8\">"
        f"<title>{title.group(1) if title else ''}</title>\n<style>\n{css}\n</style></head>\n"
        f"<body>\n{inner}\n</body></html>\n"
    )


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("source", nargs="?", default=str(ROOT / "design/source/design-bundle.html"))
    ap.add_argument("--out", default=str(ROOT / "design"))
    args = ap.parse_args()

    src_path = Path(args.source)
    if not src_path.exists():
        print(f"source not found: {src_path}", file=sys.stderr)
        return 1
    outer = src_path.read_text(encoding="utf-8")
    manifest = json.loads(block("__bundler/manifest", outer) or "{}")
    order = json.loads(block("__bundler/page_order", outer) or "[]")
    board = json.loads(block("__bundler/template", outer) or '""')

    # board: <h2>Name</h2><iframe src="about:blank#uuid" ... width="W" height="H">
    meta: dict[str, dict] = {}
    for m in re.finditer(
        r"<h2>(.*?)</h2>\s*<iframe[^>]*src=\"about:blank#([0-9a-f-]{36})\"[^>]*width=\"(\d+)\"[^>]*height=\"(\d+)\"",
        board,
        flags=re.S,
    ):
        meta[m.group(2)] = {"name": html.unescape(m.group(1)), "width": int(m.group(3)), "height": int(m.group(4))}

    out = Path(args.out)
    (out / "screens").mkdir(parents=True, exist_ok=True)
    (out / "fonts").mkdir(parents=True, exist_ok=True)
    for old in [*(out / "screens").glob("*.html"), *(out / "fonts").glob("*.woff2")]:
        old.unlink()

    screens = []
    for idx, uid in enumerate(order):
        inner = asset_bytes(manifest[uid]).decode("utf-8")
        inner_manifest = json.loads(block("__bundler/manifest", inner) or "{}")
        inner_template = json.loads(block("__bundler/template", inner) or '""')
        fonts = {}
        for aid, entry in inner_manifest.items():
            if entry.get("mime") == "font/woff2":
                data = asset_bytes(entry)
                # every screen re-embeds the same subsets under new uuids: dedupe by content
                name = hashlib.sha1(data).hexdigest()[:12]
                fonts[aid] = name
                fp = out / "fonts" / f"{name}.woff2"
                if not fp.exists():
                    fp.write_bytes(data)
        m = meta.get(uid, {"name": f"screen {idx}", "width": 0, "height": 0})
        # the template's x-dc preview size is authoritative when present
        pv = re.search(r"\$preview&quot;:\{&quot;width&quot;:(\d+),&quot;height&quot;:(\d+)", inner_template)
        if pv and not m["width"]:
            m["width"], m["height"] = int(pv.group(1)), int(pv.group(2))
        slug = slugify(m["name"])
        fname = f"{idx:02d}-{slug}.html"
        (out / "screens" / fname).write_text(clean_screen(inner_template, fonts), encoding="utf-8")
        screens.append({"index": idx, "name": m["name"], "slug": slug, "width": m["width"],
                        "height": m["height"], "uuid": uid, "file": f"screens/{fname}"})

    (out / "screens.json").write_text(json.dumps(screens, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"extracted {len(screens)} screens -> {out / 'screens'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
