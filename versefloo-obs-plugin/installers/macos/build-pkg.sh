#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# Builds the macOS installer package from the plugin bundle (universal: Apple Silicon and Intel).
#
#   installers/macos/build-pkg.sh <version> <folder with versefloo-obs.plugin> <output folder>
#
# The package installs into /Library/Application Support/obs-studio/plugins, which OBS reads for every
# user. Signing and notarization are separate (notarize.sh) and need Apple credentials.
# NOT VERIFIED: written on Windows; never run on a Mac (see docs/VERIFICATION.md).
set -euo pipefail

version="${1:?version}"
stage="${2:?folder with versefloo-obs.plugin}"
out="${3:?output folder}"
bundle="$stage/versefloo-obs.plugin"
[[ -d "$bundle" ]] || { echo "No $bundle: run cmake --install first" >&2; exit 1; }
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[A-Za-z0-9.]+)?$ ]] || { echo "Bad version: $version" >&2; exit 1; }

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/root" "$work/scripts" "$out"
cp -R "$bundle" "$work/root/"

# Before installing: OBS must be closed, and a copy in the user's own plugin folder would be loaded
# instead of the new one, so it is removed (only our own bundle).
cat > "$work/scripts/preinstall" <<'EOF'
#!/bin/bash
if pgrep -x OBS >/dev/null 2>&1; then
  echo "OBS Studio is open. Close it and run the installer again." >&2
  exit 1
fi
user_home=$(dscl . -read "/Users/$USER" NFSHomeDirectory 2>/dev/null | awk '{print $2}')
[[ -n "$user_home" && -d "$user_home/Library/Application Support/obs-studio/plugins/versefloo-obs.plugin" ]] &&
  rm -rf "$user_home/Library/Application Support/obs-studio/plugins/versefloo-obs.plugin"
exit 0
EOF
chmod 755 "$work/scripts/preinstall"

pkgbuild \
  --root "$work/root" \
  --install-location "/Library/Application Support/obs-studio/plugins" \
  --identifier com.versefloo.obs-plugin \
  --version "$version" \
  --scripts "$work/scripts" \
  "$work/versefloo-obs.pkg"

cat > "$work/distribution.xml" <<EOF
<?xml version="1.0" encoding="utf-8"?>
<installer-gui-script minSpecVersion="2">
  <title>VerseFloo for OBS Studio $version</title>
  <organization>com.versefloo</organization>
  <options customize="never" require-scripts="false" hostArchitectures="arm64,x86_64"/>
  <volume-check><allowed-os-versions><os-version min="12.0"/></allowed-os-versions></volume-check>
  <choices-outline><line choice="plugin"/></choices-outline>
  <choice id="plugin" title="VerseFloo for OBS Studio"><pkg-ref id="com.versefloo.obs-plugin"/></choice>
  <pkg-ref id="com.versefloo.obs-plugin" version="$version">versefloo-obs.pkg</pkg-ref>
</installer-gui-script>
EOF
productbuild --distribution "$work/distribution.xml" --package-path "$work" "$out/VerseFloo-OBS-Plugin-v$version-macOS-Universal.pkg"
echo "Built $out/VerseFloo-OBS-Plugin-v$version-macOS-Universal.pkg (not signed)"
