#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-or-later
"""Writes SHA256SUMS.txt for every release file in a folder, or checks one.

Usage: python scripts/checksums.py <folder>            write <folder>/SHA256SUMS.txt
       python scripts/checksums.py --check <folder>    check every file listed there

The format is the one `sha256sum -c` and `shasum -a 256 -c` read, so users can check a download.
"""
import hashlib
import sys
from pathlib import Path

NAME = "SHA256SUMS.txt"


def digest(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def main() -> int:
    check = sys.argv[1:2] == ["--check"]
    args = sys.argv[2:] if check else sys.argv[1:]
    if len(args) != 1:
        print(__doc__, file=sys.stderr)
        return 2
    folder = Path(args[0])
    sums = folder / NAME
    if check:
        bad = 0
        for line in sums.read_text(encoding="utf-8").splitlines():
            expected, name = line.split("  ", 1)
            ok = (folder / name).is_file() and digest(folder / name) == expected
            print(f"{name}: {'OK' if ok else 'FAILED'}")
            bad += not ok
        return 1 if bad else 0
    files = sorted(p for p in folder.iterdir() if p.is_file() and p.name != NAME)
    if not files:
        print(f"No files in {folder}", file=sys.stderr)
        return 1
    sums.write_text("".join(f"{digest(p)}  {p.name}\n" for p in files), encoding="utf-8", newline="\n")
    print(sums.read_text(encoding="utf-8"), end="")
    return 0


if __name__ == "__main__":
    sys.exit(main())
