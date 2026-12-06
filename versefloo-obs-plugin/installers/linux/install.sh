#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# Installs VerseFloo for OBS Studio for the current user, from the unpacked Linux archive:
#
#   ./install.sh            (run it from the folder that holds versefloo-obs/)
#
# It finds the OBS version and uses that version's plugin folder, removes our own copy from the other
# layout, and checks that every library the plugin needs is present. Nothing outside the user's home
# folder changes, and no administrator rights are needed.
#
# The archive is built on Ubuntu 24.04 for x86_64. Other distributions need the same libraries (Qt 6,
# libcurl, libsecret, OpenSSL 3); the check below says if one is missing. The Flatpak OBS needs a
# Flatpak extension instead, which this archive is not (docs/OBS_INSTALLATION.md).
# NOT VERIFIED: written on Windows; never run on Linux (see docs/VERIFICATION.md).
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
src="$here/versefloo-obs"
[[ -f "$src/bin/64bit/versefloo-obs.so" ]] || { echo "Run this from the unpacked VerseFloo archive." >&2; exit 1; }
[[ "$(uname -m)" == "x86_64" ]] || { echo "This archive is for x86_64 only." >&2; exit 1; }

if ! command -v obs >/dev/null 2>&1; then
  if command -v flatpak >/dev/null 2>&1 && flatpak info com.obsproject.Studio >/dev/null 2>&1; then
    echo "Only the Flatpak version of OBS was found. It needs the VerseFloo Flatpak extension; see https://versefloo.com/obs." >&2
  else
    echo "OBS Studio was not found. Install OBS Studio 32 or later first." >&2
  fi
  exit 1
fi
version="$(obs --version 2>/dev/null | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | head -1 || true)"
major="${version%%.*}"
if [[ -z "$version" || "$major" -lt 32 ]]; then
  echo "This is OBS Studio ${version:-of an unknown version}. VerseFloo needs OBS Studio 32 or later." >&2
  exit 1
fi
if pgrep -x obs >/dev/null 2>&1; then
  echo "Close OBS Studio first, then run this again." >&2
  exit 1
fi

missing="$(ldd "$src/bin/64bit/versefloo-obs.so" | awk '/not found/ {print $1}' | grep -v -E '^lib(obs|obs-frontend-api)\.so' || true)"
if [[ -n "$missing" ]]; then
  echo "These libraries are missing; install them with your package manager, then run this again:" >&2
  echo "$missing" >&2
  exit 1
fi

old="$HOME/.config/obs-studio/plugins/versefloo-obs"
new="${XDG_DATA_HOME:-$HOME/.local/share}/obs-studio/plugins/versefloo-obs"
if [[ "$major" -ge 33 ]]; then
  rm -rf "$old" # our own folder only
  mkdir -p "$new/data"
  install -m 0644 "$src/bin/64bit/versefloo-obs.so" "$new/versefloo-obs.so"
  rm -rf "$new/data/fonts"
  cp -R "$src/data/." "$new/data/"
  target="$new"
else
  rm -rf "$new"
  mkdir -p "$old/bin/64bit" "$old/data"
  install -m 0644 "$src/bin/64bit/versefloo-obs.so" "$old/bin/64bit/versefloo-obs.so"
  rm -rf "$old/data/fonts"
  cp -R "$src/data/." "$old/data/"
  target="$old"
fi
echo "Installed for OBS Studio $version in $target"
echo "Open OBS Studio, then choose Docks > VerseFloo and press Connect Account."
