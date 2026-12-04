#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# Builds the Linux x86_64 release archive in release/<version>/, with SHA256SUMS.txt. Run it on
# Ubuntu 24.04 with OBS Studio 32 from the official PPA, Qt 6, libcurl, libsecret and OpenSSL 3
# development packages (see .github/workflows/obs-plugin.yml for the exact list).
# NOT VERIFIED locally: it runs in CI only.
set -euo pipefail
cd "$(dirname "$0")/.."

version="$(python3 -I -c "import json;print(json.load(open('buildspec.json'))['version'])")"
base="VerseFloo-OBS-Plugin-v$version-Linux-x86_64"
out="release/$version"
stage="release/stage/$base"
cmake --preset ubuntu-x86_64 -DVERSEFLOO_BUILD_TESTS=OFF
cmake --build --preset ubuntu-x86_64
so="$(find build_x86_64 -maxdepth 3 -name versefloo-obs.so -print -quit)"
[[ -n "$so" ]] || { echo "versefloo-obs.so was not built" >&2; exit 1; }

rm -rf release/stage "$out"
mkdir -p "$stage/versefloo-obs/bin/64bit" "$stage/versefloo-obs/data" "$out"
install -m 0644 "$so" "$stage/versefloo-obs/bin/64bit/versefloo-obs.so"
cp -R data/. "$stage/versefloo-obs/data/"
install -m 0755 installers/linux/install.sh installers/linux/uninstall.sh "$stage/"
install -m 0644 LICENSE "$stage/LICENSE"
cat > "$stage/README.txt" <<EOF
VerseFloo for OBS Studio $version, Linux x86_64 (built on Ubuntu 24.04).
Close OBS Studio, then run ./install.sh. To remove it, run ./uninstall.sh.
Help: https://versefloo.com/obs
EOF
tar -C release/stage -czf "$out/$base.tar.gz" "$base"
python3 -I scripts/checksums.py "$out"
echo "Release files are in $out"
