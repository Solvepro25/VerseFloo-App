#!/usr/bin/env python3
"""Seed the landing site's editable legal content from the design source.

Writes apps/landing/content/legal/{privacy,terms,refund}.md from the desktop legal screens
(78, 81, 84). Files are content, owned by the site owner after seeding: existing files are
NOT overwritten unless --force is passed.

Format:
    ---
    title: Privacy Policy
    updated: [DATE]
    intro: How VerseFloo handles your information, in plain language.
    ---
    ## 1. Who we are
    Paragraph text…

Brand rename (WordAlive -> VerseFloo) is applied; bracketed placeholders are kept and resolved
at render time (see docs/PLACEHOLDERS.md).
"""
from __future__ import annotations

import html
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PAGES = {78: "privacy", 81: "terms", 84: "refund"}


def clean(s: str) -> str:
    s = re.sub(r"<[^>]+>", "", s)
    s = html.unescape(s).strip()
    return s.replace("WordAlive", "VerseFloo").replace("wordalive.app", "versefloo.com")


def main() -> int:
    force = "--force" in sys.argv
    screens = json.loads((ROOT / "design/screens.json").read_text(encoding="utf-8"))
    out = ROOT / "apps/landing/content/legal"
    out.mkdir(parents=True, exist_ok=True)
    for idx, slug in PAGES.items():
        dest = out / f"{slug}.md"
        if dest.exists() and not force:
            print(f"skip {dest.relative_to(ROOT)} (exists; use --force to overwrite)")
            continue
        h = (ROOT / "design" / screens[idx]["file"]).read_text(encoding="utf-8")
        title = clean(re.search(r'font-size:44px[^>]*>(.*?)</div>', h, re.S).group(1))
        updated = clean(re.search(r'>Last updated (.*?)</div>', h, re.S).group(1))
        intro = clean(re.search(r'max-width:640">(.*?)</div>', h, re.S).group(1))
        sections = re.findall(
            r'font-size:20px;font-weight:700;line-height:28px">(.*?)</div><div style="font-size:16px;line-height:26px;color:#4A5170;margin-top:10px">(.*?)</div>',
            h,
            re.S,
        )
        lines = ["---", f"title: {title}", f"updated: {updated}", f"intro: {intro}", "---", ""]
        for heading, body in sections:
            lines += [f"## {clean(heading)}", "", clean(body), ""]
        dest.write_text("\n".join(lines), encoding="utf-8")
        print(f"wrote {dest.relative_to(ROOT)} ({len(sections)} sections)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
