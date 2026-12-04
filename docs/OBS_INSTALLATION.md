# Installing VerseFloo for OBS Studio

For church media teams and support staff. You need OBS Studio 32.0 or later (64-bit) and a VerseFloo account. Downloads are on versefloo.com/obs and in the customer app under **Settings → OBS Studio** (app.versefloo.com/integrations/obs).

**Status of each installer** (details in `VERIFICATION.md`): the Windows installer has been tested installing into, upgrading and uninstalling from portable OBS 32.2.2 and 33.0.3; installing into a normal OBS installation has not been tested yet. The macOS and Linux installers are written but have never been built or run. None of the files are signed yet.

## Before you install

1. Close OBS Studio. Windows will not replace a plugin that OBS has loaded.
2. Check your OBS version: **Help → About**. Version 32.0 or later is needed.
3. Optional: check the download against `SHA256SUMS.txt` from the same page.
   - Windows (PowerShell): `Get-FileHash .\VerseFloo-OBS-Plugin-v1.0.0-Windows-x64.exe`
   - macOS: `shasum -a 256 VerseFloo-OBS-Plugin-v1.0.0-macOS-Universal.pkg`
   - Linux: `sha256sum -c SHA256SUMS.txt --ignore-missing`

## Windows (x64)

Run `VerseFloo-OBS-Plugin-v<version>-Windows-x64.exe` and approve the administrator prompt.

- The installer finds OBS from the registry. If OBS is somewhere else, or you use a **portable** copy, choose its folder on the second page.
- For a normal OBS installation, VerseFloo goes into OBS's shared plugin folder, `C:\ProgramData\obs-studio\plugins\versefloo-obs`, in the layout your OBS version expects (OBS 32: `bin\64bit\versefloo-obs.dll`; OBS 33 and later: `versefloo-obs.dll`). Nothing in `C:\Program Files\obs-studio` is changed.
- For a portable OBS, VerseFloo goes inside that folder (OBS 32: `obs-plugins\64bit`; OBS 33: `plugins\versefloo-obs`).
- Only an uninstaller is written to `C:\Program Files\VerseFloo for OBS Studio`.
- **Upgrading:** run the new installer. It replaces VerseFloo's files only, and you stay signed in. If you moved from OBS 32 to 33, run it again so the plugin moves to the new layout.
- **Silent install** (for IT teams): `VerseFloo-OBS-Plugin-v<version>-Windows-x64.exe /S [/OBS=<OBS folder>]`.
- **Manual install** from the zip: copy `versefloo-obs\bin\64bit\versefloo-obs.dll` and `versefloo-obs\data` into the layout above for your OBS version.

**Uninstall:** Windows Settings → Apps → *VerseFloo for OBS Studio* → Uninstall (silent: `Uninstall.exe /S`). It removes VerseFloo's files and the saved VerseFloo sign-in of the Windows account that runs the uninstaller. If OBS is used under a different Windows account, sign out in the dock first, or remove *VerseFloo for OBS Studio* in that account's Credential Manager (Windows Credentials → Generic Credentials).

## macOS (Apple Silicon and Intel)

Open `VerseFloo-OBS-Plugin-v<version>-macOS-Universal.pkg` and follow the steps. It installs `versefloo-obs.plugin` into `/Library/Application Support/obs-studio/plugins` for every user, and removes an older copy from your own `~/Library/Application Support/obs-studio/plugins`.

Until the package is signed and notarized, macOS will block it. To open it anyway: Control-click the package → **Open** → **Open**. Only do this for a package whose checksum matches `SHA256SUMS.txt`.

**Uninstall:** run `bash VerseFloo-OBS-Plugin-uninstall-macOS.sh` from the download page. It removes the plugin from both folders and the VerseFloo item from your Keychain.

## Linux (x86_64)

The archive is built on Ubuntu 24.04 for OBS from the official PPA (`ppa:obsproject/obs-studio`). Other distributions work if they have the same libraries: Qt 6, libcurl, libsecret and OpenSSL 3. The installer checks this and names anything missing.

```bash
tar -xzf VerseFloo-OBS-Plugin-v1.0.0-Linux-x86_64.tar.gz
cd VerseFloo-OBS-Plugin-v1.0.0-Linux-x86_64
./install.sh
```

It installs for your user only, without administrator rights: OBS 32 into `~/.config/obs-studio/plugins/versefloo-obs`, OBS 33 and later into `~/.local/share/obs-studio/plugins/versefloo-obs` (or under `$XDG_DATA_HOME`).

- **Flatpak OBS:** this archive does not work inside the Flatpak sandbox. A Flatpak extension (`com.obsproject.Studio.Plugin.VerseFloo`) is needed and is not built yet.
- **Snap and distribution builds of OBS** may use other library versions and are not supported by this archive.

**Uninstall:** `./uninstall.sh`. It removes the plugin and your saved sign-in: the Secret Service entry (needs `secret-tool`), and the encrypted fallback file in `~/.local/share/versefloo-obs` if one was ever needed.

## After installing

1. Open OBS. Choose **Docks → VerseFloo**.
2. Press **Connect Account**. Your browser opens the VerseFloo approval page. Sign in with your email code, check the computer name and OBS version shown, and press **Approve**.
3. Add sources: **+** in the Sources list → **VerseFloo Presentation** (or Scripture or Lyrics). They are transparent by default and follow whatever the live service shows.
4. To listen from OBS instead of the web console, choose an audio source in the dock and press **Start Listening**.

## What is stored on this computer

| Data | Where | Removed when |
|---|---|---|
| Sign-in (a renewable token, never your password) | Windows Credential Manager, macOS Keychain, or Linux Secret Service. If the Secret Service cannot be used, an encrypted file in `~/.local/share/versefloo-obs` (AES-256-GCM, key file readable only by you) | You press **Sign Out** in the dock, disconnect the computer in the customer app, or uninstall |
| Source appearance (theme, font, colours, margins) | The OBS scene collection | You delete the source |
| The audio source chosen in the dock | The OBS scene collection (its OBS ID only) | You choose another or delete the scene collection |
| Audio, transcripts, lyrics, Bible text | Memory only; never written to disk or logs | Straight after use |

To cut off a computer you no longer have, open **Settings → OBS Studio** in the customer app and press **Disconnect** next to it (or disconnect all of them). The plugin is signed out within seconds if it is online, and the next time it connects if not.
