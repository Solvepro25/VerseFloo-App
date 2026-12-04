#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# Builds the macOS release files (universal: Apple Silicon and Intel) in release/<version>/: the
# installer package, a zip of the plugin bundle, and SHA256SUMS.txt. With Apple credentials in the
# environment (installers/macos/notarize.sh lists them) it signs and notarizes; otherwise the files
# are NOT signed, and macOS will warn users about them.
# NOT VERIFIED locally: it runs in CI only.
set -euo pipefail
cd "$(dirname "$0")/.."

version="$(python3 -I -c "import json;print(json.load(open('buildspec.json'))['version'])")"
out="release/$version"
stage="release/stage"
cmake --preset macos -DVERSEFLOO_BUILD_TESTS=OFF
cmake --build --preset macos --config Release
rm -rf "$stage" "$out"
mkdir -p "$out"
cmake --install build_macos --config Release --prefix "$stage"
[[ -d "$stage/versefloo-obs.plugin" ]] || { echo "versefloo-obs.plugin was not installed" >&2; exit 1; }

if [[ -n "${CODESIGN_IDENT:-}" && -n "${APPLE_ID:-}" ]]; then
  installers/macos/notarize.sh "$version" "$stage" "$out"
else
  echo "No Apple credentials: the package is NOT signed or notarized."
  installers/macos/build-pkg.sh "$version" "$stage" "$out"
fi
(cd "$stage" && ditto -c -k --keepParent versefloo-obs.plugin "$OLDPWD/$out/VerseFloo-OBS-Plugin-v$version-macOS-Universal.zip")
cp installers/macos/uninstall.sh "$out/VerseFloo-OBS-Plugin-uninstall-macOS.sh"
python3 -I scripts/checksums.py "$out"
echo "Release files are in $out"
