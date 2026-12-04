#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-or-later
"""Load the plugin in a portable copy of OBS (Windows) and check OBS's own log.

Usage: python scripts/smoke_test_obs.py <portable OBS folder> [--dll PATH] [--seconds N]

It only runs in a folder that contains portable_mode.txt, so it never uses the normal OBS install or
its settings. OBS is closed the way a user would close it. It is ended by force only if it does not
close, and that counts as a failure.

OBS can report leaks of its own, so each test runs OBS without the plugin first, then with it. It fails
if the run with the plugin reports more leaks.
"""
import argparse
import base64
import json
import re
import shutil
import subprocess
import sys
import time
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
NAME = "versefloo-obs"
DOCK = "versefloo-control-dock"
LOADED = "[versefloo] Version"
STARTED = "Startup complete"


def remove(obs: Path) -> None:
    """Remove our own files from both layouts, so a leftover copy cannot be loaded by mistake."""
    for path in (obs / "plugins" / NAME, obs / "data" / "obs-plugins" / NAME):
        if path.exists():
            shutil.rmtree(path)
    (obs / "obs-plugins" / "64bit" / f"{NAME}.dll").unlink(missing_ok=True)


def install(obs: Path, dll: Path) -> Path:
    """Portable layouts differ: OBS 33 has a core folder and loads third-party plugins from plugins/."""
    remove(obs)
    new_layout = obs / "plugins" / NAME
    old_dll = obs / "obs-plugins" / "64bit" / f"{NAME}.dll"
    old_data = obs / "data" / "obs-plugins" / NAME
    if (obs / "core").is_dir():
        target, data = new_layout / f"{NAME}.dll", new_layout / "data"
    else:
        target, data = old_dll, old_data
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(dll, target)
    if (ROOT / "data").is_dir():
        shutil.copytree(ROOT / "data", data)
    return target


def skip_first_run_wizard(obs: Path) -> None:
    config = obs / "config" / "obs-studio"
    config.mkdir(parents=True, exist_ok=True)
    for name in ("global.ini", "user.ini"):
        ini = config / name
        if not ini.exists():
            ini.write_text("[General]\nFirstRun=true\nEnableAutoUpdates=false\n", encoding="utf-8")


def newest_log(logs: Path, before: set) -> str:
    fresh = sorted((p for p in logs.glob("*.txt") if p not in before), key=lambda p: p.stat().st_mtime)
    return fresh[-1].read_text(encoding="utf-8", errors="replace") if fresh else ""


def dock_position_saved(obs: Path, since: float) -> bool:
    """OBS saves its window layout in a Qt format that includes each dock's name as UTF-16."""
    for ini in (obs / "config" / "obs-studio").rglob("*.ini"):
        if ini.stat().st_mtime < since:
            continue
        for value in re.findall(r"^DockState=(.+)$", ini.read_text(encoding="utf-8-sig", errors="replace"), re.M):
            if DOCK.encode("utf-16-be") in base64.b64decode(value.strip().strip('"')):
                return True
    return False


def saved_settings(obs: Path, since: float) -> list:
    """What the plugin saved in each scene collection that OBS saved in this run."""
    found = []
    for path in (obs / "config" / "obs-studio" / "basic" / "scenes").glob("*.json"):
        if path.stat().st_mtime >= since:
            found.append(json.loads(path.read_text(encoding="utf-8")).get("modules", {}).get("versefloo"))
    return found


@dataclass
class Run:
    log: str
    forced: bool
    exit_code: int

    @property
    def leaks(self):
        match = re.search(r"Number of memory leaks: (-?\d+)", self.log)
        return int(match.group(1)) if match else None

    @property
    def clean(self) -> bool:
        return STARTED in self.log and not self.forced and self.exit_code == 0


def run_obs(obs: Path, seconds: int) -> Run:
    exe = obs / "bin" / "64bit" / "obs64.exe"
    logs = obs / "config" / "obs-studio" / "logs"
    before = set(logs.glob("*.txt")) if logs.exists() else set()
    command = [str(exe), "--portable", "--multi", "--disable-updater", "--disable-missing-files-check"]
    process = subprocess.Popen(command, cwd=exe.parent)
    forced = False
    try:
        deadline = time.monotonic() + 90
        # this line comes after all plugins have loaded, so both runs wait for the same point
        while time.monotonic() < deadline and process.poll() is None and STARTED not in newest_log(logs, before):
            time.sleep(1)
        if process.poll() is None:
            time.sleep(seconds)
        # without /F, Windows asks the window to close, as if the user had closed it; retry while it starts up
        for _ in range(6):
            if process.poll() is not None:
                break
            subprocess.run(["taskkill", "/PID", str(process.pid)], capture_output=True, check=False)
            try:
                process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                pass
    finally:
        if process.poll() is None:
            forced = True
            process.kill()
            process.wait()
    return Run(newest_log(logs, before), forced, process.returncode)


def main() -> None:
    # OBS's log has characters that the Windows console's default encoding cannot print
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("obs", type=Path)
    parser.add_argument("--dll", type=Path, default=ROOT / "build_x64" / "RelWithDebInfo" / f"{NAME}.dll")
    parser.add_argument("--seconds", type=int, default=8, help="how long to keep OBS open after it starts")
    args = parser.parse_args()

    obs = args.obs.resolve()
    if not (obs / "portable_mode.txt").exists() or not (obs / "bin" / "64bit" / "obs64.exe").exists():
        sys.exit(f"{obs} is not a portable OBS folder (portable_mode.txt and bin/64bit/obs64.exe are needed)")
    if not args.dll.exists():
        sys.exit(f"Plugin not found: {args.dll}")
    skip_first_run_wizard(obs)

    remove(obs)
    control = run_obs(obs, args.seconds)
    print(f"Without the plugin: {control.leaks} leak(s)")
    print(f"Installed to {install(obs, args.dll).relative_to(obs)}")
    started = time.time()
    test = run_obs(obs, args.seconds)
    settings = saved_settings(obs, started)
    print(f"With the plugin: {test.leaks} leak(s)")

    for line in test.log.splitlines():
        if "[versefloo]" in line or re.search(r"OBS \d+\.\d+\.\d+.*\(64-bit", line):
            print("  " + line.strip())
    failed_to_load = [line for line in test.log.splitlines() if NAME in line and re.search(r"fail|incompatible|not loaded|newer libobs", line, re.I)]
    checks = {
        "control run was clean and had no plugin": control.clean and "versefloo" not in control.log.lower(),
        "plugin loaded": LOADED in test.log and not failed_to_load,
        "the background worker started (signed out, so no network requests)": "[versefloo] Connection: signed out" in test.log,
        "the dock was added, then removed before the background worker stopped": 0 <= test.log.find("[versefloo] Dock added") < test.log.find("[versefloo] Dock removed") < test.log.find("[versefloo] Connection: disconnected"),
        "OBS saved the dock's position": dock_position_saved(obs, started),
        "the scene collection holds only the audio source choice": bool(settings) and all(s is not None and set(s) == {"audio_source"} for s in settings),
        "the background worker stopped before the plugin unloaded": 0 <= test.log.find("[versefloo] Connection: disconnected") < test.log.find("[versefloo] Unloaded"),
        "plugin unloaded": "[versefloo] Unloaded" in test.log,
        "OBS started, closed by itself and returned exit code 0": test.clean,
        "the plugin added no memory leaks": control.leaks is not None and test.leaks is not None and test.leaks <= control.leaks,
    }
    for name, passed in checks.items():
        print(f"{'PASS' if passed else 'FAIL'}  {name}")
    print(f"  saved in the scene collection: {settings}")
    for line in failed_to_load:
        print("  " + line.strip())
    if not test.clean:
        print(f"  exit code {test.exit_code}, forced to close: {test.forced}")
    sys.exit(0 if all(checks.values()) else 1)


if __name__ == "__main__":
    main()
