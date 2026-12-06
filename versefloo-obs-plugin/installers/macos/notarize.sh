#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# Signs the plugin bundle with the hardened runtime, builds and signs the package, then notarizes and
# staples it. It needs real Apple Developer credentials, given as environment variables:
#
#   CODESIGN_IDENT            "Developer ID Application: …"
#   CODESIGN_IDENT_INSTALLER  "Developer ID Installer: …"
#   APPLE_ID, APPLE_TEAM_ID, APPLE_APP_PASSWORD   (an app-specific password for notarytool)
#
#   installers/macos/notarize.sh <version> <folder with versefloo-obs.plugin> <output folder>
#
# NOT VERIFIED: VerseFloo has no Apple credentials yet, and this has never run. Do not describe a
# package as notarized unless this script finished and `stapler validate` passed.
set -euo pipefail

version="${1:?version}"
stage="${2:?folder}"
out="${3:?output folder}"
for name in CODESIGN_IDENT CODESIGN_IDENT_INSTALLER APPLE_ID APPLE_TEAM_ID APPLE_APP_PASSWORD; do
  [[ -n "${!name:-}" ]] || { echo "Missing $name: signing and notarization need Apple credentials" >&2; exit 2; }
done
here="$(cd "$(dirname "$0")" && pwd)"

codesign --force --deep --options runtime --timestamp --sign "$CODESIGN_IDENT" "$stage/versefloo-obs.plugin"
codesign --verify --strict --verbose=2 "$stage/versefloo-obs.plugin"

"$here/build-pkg.sh" "$version" "$stage" "$out"
pkg="$out/VerseFloo-OBS-Plugin-v$version-macOS-Universal.pkg"
productsign --timestamp --sign "$CODESIGN_IDENT_INSTALLER" "$pkg" "$pkg.signed"
mv "$pkg.signed" "$pkg"
pkgutil --check-signature "$pkg"

xcrun notarytool submit "$pkg" --apple-id "$APPLE_ID" --team-id "$APPLE_TEAM_ID" --password "$APPLE_APP_PASSWORD" --wait
xcrun stapler staple "$pkg"
xcrun stapler validate "$pkg"
echo "Signed, notarized and stapled: $pkg"
