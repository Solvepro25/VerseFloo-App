#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-or-later
"""Starts a portable OBS with whatever VerseFloo files are installed in it (nothing is copied), and
checks from OBS's log that the plugin loaded and unloaded cleanly. Used to test the installers.

Usage: python -I scripts/check_installed.py <portable OBS folder> [seconds]
Prints PASS or FAIL lines; exits 0 only if every check passed.
"""
import sys
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
import smoke_test_obs as smoke  # noqa: E402


def main() -> int:
    obs = Path(sys.argv[1]).resolve()
    seconds = int(sys.argv[2]) if len(sys.argv) > 2 else 8
    if not (obs / "portable_mode.txt").exists():
        print("FAIL  not a portable OBS folder")
        return 2
    run = smoke.run_obs(obs, seconds)
    lines = [line for line in run.log.splitlines() if "versefloo" in line.lower()]
    checks = {
        "OBS loaded the installed plugin": any("[versefloo] Version" in line and "loaded" in line for line in lines),
        "the dock was added": any("[versefloo] Dock added" in line for line in lines),
        "the plugin unloaded": any("[versefloo] Unloaded" in line for line in lines),
        "OBS reported no problem loading it": not any("failed" in line.lower() or "could not" in line.lower() for line in lines),
        "OBS started and closed cleanly": run.clean,
    }
    for name, ok in checks.items():
        print(f"{'PASS' if ok else 'FAIL'}  {name}")
    if not all(checks.values()):
        print("\n".join(lines[:20]))
    return 0 if all(checks.values()) else 1


if __name__ == "__main__":
    sys.exit(main())
