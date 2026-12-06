#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# Removes VerseFloo for OBS Studio from this Mac, and this user's saved VerseFloo sign-in.
#
#   bash uninstall.sh          (asks for an administrator password to remove the shared copy)
#
# Only VerseFloo's own files are removed. NOT VERIFIED on a Mac.
set -uo pipefail

if pgrep -x OBS >/dev/null 2>&1; then
  echo "Close OBS Studio first, then run this again." >&2
  exit 1
fi
rm -rf "$HOME/Library/Application Support/obs-studio/plugins/versefloo-obs.plugin"
if [[ -d "/Library/Application Support/obs-studio/plugins/versefloo-obs.plugin" ]]; then
  sudo rm -rf "/Library/Application Support/obs-studio/plugins/versefloo-obs.plugin"
fi
sudo pkgutil --forget com.versefloo.obs-plugin >/dev/null 2>&1 || true
# the plugin's Keychain item (src/auth/secure_store_macos.cpp); "could not be found" is fine
security delete-generic-password -s "VerseFloo for OBS Studio" -a "VerseFloo" >/dev/null 2>&1 || true
echo "VerseFloo for OBS Studio has been removed. To also remove this computer from your account, open"
echo "https://app.versefloo.com/integrations/obs and choose Disconnect."
