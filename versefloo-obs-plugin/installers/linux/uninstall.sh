#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# Removes VerseFloo for OBS Studio for the current user, and this user's saved VerseFloo sign-in: the
# Secret Service entry and, if one was ever needed, the encrypted fallback file.
# Only VerseFloo's own files are removed. NOT VERIFIED on Linux.
set -uo pipefail

if pgrep -x obs >/dev/null 2>&1; then
  echo "Close OBS Studio first, then run this again." >&2
  exit 1
fi
data="${XDG_DATA_HOME:-$HOME/.local/share}"
rm -rf "$HOME/.config/obs-studio/plugins/versefloo-obs" "$data/obs-studio/plugins/versefloo-obs"
# the sign-in (src/auth/secure_store_linux.cpp): schema com.versefloo.obs, attribute entry
if command -v secret-tool >/dev/null 2>&1; then
  secret-tool clear entry "VerseFloo for OBS Studio" >/dev/null 2>&1 || true
else
  echo "secret-tool is not installed, so a saved sign-in may remain in your keyring (search for 'VerseFloo')."
fi
rm -rf "$data/versefloo-obs" # the plugin's private folder: the fallback file and its key
echo "VerseFloo for OBS Studio has been removed. To also remove this computer from your account, open"
echo "https://app.versefloo.com/integrations/obs and choose Disconnect."
