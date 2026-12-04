# VerseFloo for OBS Studio: troubleshooting

For church media teams and VerseFloo support. The messages below are the plugin's exact wording. If none of this helps, email support@versefloo.com with your OBS log: **Help → Log Files → Upload Current Log File**, then send the link. The log never contains your sign-in, code, account details, transcripts, lyrics or Bible text.

## The plugin does not appear

| What you see | What to do |
|---|---|
| No **Docks → VerseFloo** menu item, and no VerseFloo sources | Check **Help → About**: OBS must be 32.0 or later and 64-bit. Run the installer again with OBS closed. In the log, look for `[versefloo] Version … loaded`. |
| OBS 33 marks VerseFloo as a legacy plugin | It was installed for OBS 32. Run the installer again so it moves to OBS 33's layout. |
| Linux: nothing loads | Run `./install.sh` again: it lists missing libraries. The Flatpak OBS needs the Flatpak extension, which this archive is not (see `OBS_INSTALLATION.md`). |
| macOS: "cannot be opened because it is from an unidentified developer" | The package is not signed yet. See `OBS_INSTALLATION.md` for how to open it, and check its checksum first. |

## Connecting your account

| Message | Meaning and fix |
|---|---|
| "Approve this computer in your browser. Only approve it if the page shows this same code:" | Your browser opened the approval page. Sign in, check the code matches, and press **Approve**. If no browser opened, press the dock's button to open the page again. |
| "The code expired. Connect again to get a new one." | Codes last a few minutes. Press **Connect Account** again. |
| "The request was denied in the browser." | Someone pressed **Deny**. Press **Connect Account** to start again. |
| "Too many attempts. Wait a few minutes and try again." | Rate limit; wait, then connect again. |
| "Your sign-in could not be saved on this computer. You will need to connect again after OBS closes." | The system's secure storage refused the sign-in (Windows Credential Manager, macOS Keychain, Linux Secret Service). On Linux, make sure a keyring such as GNOME Keyring or KWallet is running. |
| "This sign-in is no longer valid. Connect again." or "This OBS was signed out of VerseFloo." | The computer was disconnected in the customer app, the account was suspended, or the sign-in was used from two places at once (a safety measure). Connect again. |
| "The connection is not secure, so it was stopped. Check this computer's date and time, and your network." | The certificate check failed. Usually a wrong clock, or a network that intercepts HTTPS (some school and office networks). The plugin never turns certificate checks off. |

## Connection

The dock's status line shows **Connected**, **Connecting**, **Reconnecting**, **Not connected** or **Authentication required**.

| Message | Meaning and fix |
|---|---|
| "Cannot reach VerseFloo. Check your internet connection and try again." | No route to api.versefloo.com. Check the internet connection and any firewall. The plugin keeps retrying by itself; **Reconnect** tries straight away. |
| "Another OBS window is using this VerseFloo connection." | Two OBS windows on one computer share one sign-in, and only one can be connected. Close the other OBS. |
| "This version of the VerseFloo plugin is no longer supported. Download the latest version from versefloo.com." | The server no longer accepts this version. Install the latest from versefloo.com/obs. |
| "This version of the plugin will stop being supported. Please update it at versefloo.com/obs." | Still works for now. Update soon. |
| "VerseFloo for OBS 1.2.0 is available." with a **Download** button | A newer version exists for your system and OBS version. **Download** opens versefloo.com/obs. The plugin never updates itself. |

While disconnected, the sources show nothing, or the message set under **When not connected** in the source's properties. They never show old content as if it were current. When the connection returns they show the live service's current item without you doing anything.

## The live service

| What you see | Meaning and fix |
|---|---|
| "No service is running" | Nobody has started a service. Press **Start Session** in the dock, or start one in the web console; the dock joins it automatically. |
| "Subscription expired" or "Subscription paused" | Starting a service or listening is blocked until the subscription is active. A service already running is never stopped. Manage billing in the customer app. |
| "VerseFloo is not connected. Try again when it is connected." | A button was pressed while disconnected. Nothing was sent. |
| "VerseFloo did not answer. Check the screen before trying again." | The command may or may not have been applied. Look at the source before pressing it again. |
| "The live session changed, so this was not sent again." | The service was stopped or restarted while the command waited. Press it again if still needed. |

## Listening from OBS

| What you see | Meaning and fix |
|---|---|
| **Start Listening** is greyed out | Choose an audio source in the dock first. Only OBS inputs that produce sound are listed (microphones, audio capture, media sources). |
| "Listening to *another computer*" with **Use this computer's audio instead** | Another client (the web console or another OBS) is sending audio. Only one can send at a time, so talk time is never counted twice. Press the button to take over; the other one stops. |
| "Waiting for audio" | Listening is on, but no client is sending audio yet. |
| Listening stopped by itself | The audio source being listened to was deleted in OBS, or talk time ran out. The log says which. |
| "The backup speech provider (Deepgram) is active. Check the results more carefully." | The main speech service is unavailable and the backup is being used. Detection still works; check it more carefully. |
| Nothing is detected | Make sure the chosen source is not muted (muted audio is sent as silence) and its level moves in OBS's Audio Mixer. The plugin uses OBS's own copy of the audio, at OBS's sample rate, converted to 16 kHz mono. |

Audio and transcripts are never stored on the computer or in the logs.

## Sources

| What you see | Meaning and fix |
|---|---|
| The source is empty | Normal when signed out, disconnected, or when nothing is on screen. A Scripture source shows only scripture and a Lyrics source only lyrics; use Presentation for both. |
| Text is cut off or tiny | Turn on **Shrink long text to fit** in the source's properties, or reduce the font size or margins. |
| Two scenes show slightly different text | Check each source's own appearance settings; the shared appearance applies only to settings a source has not overridden. |
| Credits or copyright are missing | Turn on **Song credits** (Lyrics and Presentation) or **Copyright notice** (Scripture and Presentation) in the source's properties. Where a licence requires them, the server always sends them. |

## Support checklist

1. OBS version and system (Help → About; Windows, macOS or Linux and its version).
2. VerseFloo plugin version: the log line `[versefloo] Version …`, or Windows Settings → Apps.
3. The uploaded OBS log link.
4. The approximate time of the problem, and the church's account email.

Support staff can see the computer's connection history and errors in the admin dashboard's **OBS Studio** section.
