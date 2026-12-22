# ✿ Dual Subs ✿

**See subtitles in two languages at once while you watch videos in Firefox.**

![A video with a German subtitle line and the English translation underneath](docs/screenshots/on-video.png)

Dual Subs reads the subtitles a video site is already showing, translates each line, and shows both lines stacked over the video. It's handy for learning a language, or for watching with someone who speaks a different one.

- 🔒 **Private:** everything is translated on your own computer. No account, no cloud.
- 🌍 **Any two of 26 languages:** you choose the pair, for example German ↔ English, French ↔ Hungarian, or English ↔ Japanese. Available: English, German, French, Spanish, Italian, Portuguese, Dutch, Hungarian, Polish, Czech, Slovak, Romanian, Swedish, Danish, Norwegian, Finnish, Greek, Turkish, Russian, Ukrainian, Arabic, Hebrew, Hindi, Japanese, Korean and Chinese.
- 🖥️ **Mac, Windows and Linux**, plus **Firefox for Android** (phones and tablets, using your computer's translator over your home WiFi).
- 📺 **Many sites:** YouTube, Netflix, Prime Video, Disney+, Vimeo, Twitch, RTL+, Jellyfin, and most sites built on common video players.

---

## Install (one time, about 5 minutes)

Dual Subs has two parts:

1. a **Firefox add-on** (the panel you click in the toolbar), and
2. a small **helper program** that does the translating on your computer.

### Step 1: Install the helper program

**On a Mac**

1. On this GitHub page, click the green **Code** button, then **Download ZIP**. Double-click the ZIP to unpack it.
2. Open the unpacked folder and double-click **`Install on Mac.command`**.
   - If your Mac says it *can't be opened* or *was not opened*: click **Done**, open **System Settings → Privacy & Security**, scroll down, click **Open Anyway**, and confirm. (On older Macs: right-click the file, choose **Open**, then **Open** again.)
   - If your Mac asks to install **command line developer tools**, click **Install**, wait until it's done, then double-click the installer again. (This is how macOS gets Python, which the helper needs.)
   - If it says you *don't have permission*, open the **Terminal** app, type `sh ` (with a space), drag the installer file into the Terminal window, and press Return.
3. It asks **which languages** you want. Press Return for German and English, or type others (for example `french english`).
4. Wait until it says **All done**. The first time, it downloads the translation engine and your language packs (a few hundred megabytes).
5. **Quit Firefox completely** (⌘Q) and open it again.

**On Windows**

1. Install **Python** from [python.org](https://www.python.org/downloads/). Version 3.13 (64-bit) is a good choice. On the first screen of its installer, tick **Add python.exe to PATH**.
2. On this GitHub page, click **Code → Download ZIP**. Right-click the ZIP and choose **Extract All…**.
3. Open the extracted folder and double-click **`Install on Windows.bat`**. If Windows says *"Windows protected your PC"*, click **More info**, then **Run anyway**.
4. Choose your languages (or press Enter for German and English) and wait until it says **All done**.
5. **Close Firefox completely** and open it again. From then on, the Start button does everything. There's nothing else to run before watching.

**On Linux:** download and unpack the ZIP, open a terminal in the folder, and run `./install.sh`. You need Python 3.9 to 3.14 (on Ubuntu/Debian also `sudo apt install python3-venv`). If Firefox was installed as a Flatpak it may not be able to start the helper; use the normal Firefox package then.

> You can always add more languages later. When you pick a new one in the panel, it offers to download it.

If the panel says **"One-time setup needed"**, the helper isn't installed yet (or Firefox hasn't been restarted since):

<img src="docs/screenshots/panel-setup-needed.png" width="320" alt="The panel showing One-time setup needed">

### Step 2: Install the Firefox add-on

- **Easiest:** download the `.xpi` file from the [Releases](../../releases) page and open it in Firefox (drag it onto a Firefox window). Click **Add** when Firefox asks.
- **For testing:** open `about:debugging#/runtime/this-firefox` in Firefox, click **Load Temporary Add-on…**, and choose `extension/manifest.json`. A temporary add-on disappears when Firefox restarts.

After installing, a **welcome page** opens. It has a live check that tells you whether everything is ready, and lets you choose your two languages.

<img src="docs/screenshots/welcome.png" width="640" alt="The welcome page with the Is everything ready check and the language chooser">

---

## Use it

<img src="docs/screenshots/panel-light.png" width="300" alt="The Dual Subs panel in light mode"> <img src="docs/screenshots/panel-dark.png" width="300" alt="The Dual Subs panel in dark mode">

1. Click the **Dual Subs** icon in the Firefox toolbar. (Can't see it? Click the puzzle-piece icon and pin Dual Subs.)
2. Press **Start**.
3. Pick your **two languages**.
4. Play a video and **turn its subtitles on**. Both lines appear over the video.
5. Press **Stop** when you're done. Nothing runs in the background while it's off.

Shortcut to open the panel: **Alt + Shift + D** (Option + Shift + D on a Mac).

### No subtitles on the video, or want two real subtitle files?

Press **Add subtitles…** in step 3 of the panel. First choose how you want two languages:

- **Translate one file:** add one subtitle file; Dual Subs translates each line.
- **Two files, one per language:** add, for example, a German file and an English file. Each line comes straight from its own file, so **no translator is needed**: this works even when the helper program is off, and on a phone without a computer. Pick files with the same release name (for example both `WEBRip.Netflix`) so they line up; each line has its own timing buttons.

Then you can:

- **opensubtitles.org or a file** (no account needed): press **Find … subtitles**. The opensubtitles.org results open in a new tab. Download one there, then drop the file into the Add subtitles window. The `.zip` works as it is. Your own `.srt` and `.vtt` files work too.
- **Built-in search:** searches opensubtitles.com without leaving Dual Subs. The first time, it shows you how to get a free API key (a free account is needed; free accounts get 5 downloads a day).

<img src="docs/screenshots/add-subtitles.png" width="360" alt="The Add subtitles window: find a subtitle on opensubtitles.org, then add the file">

If the added lines come too early or too late, use the **+½ s / −½ s** timing buttons. Added subtitles last until you leave the page.

Under **Look & feel** you can switch the panel between **Light**, **Dark** and **Auto** (follows your computer), and change the subtitle colors (try *Aqua*), the text size, the dark box behind the text, and which line goes on top.

<img src="docs/screenshots/look-light.png" width="300" alt="The Look and feel settings">

### Subtitles not showing up?

1. Make sure the **video's own subtitles are switched on**.
2. **Reload the page.** Dual Subs only starts on pages opened after it was installed or switched on.
3. In the panel, press **Point at the subtitles**, wait for a subtitle line to appear, and click it. Dual Subs remembers this for that site. **Undo for this site** forgets it again.
4. If the language comes out wrong, choose it under **"The video's subtitles are in…"** instead of *Not sure*.
5. **Troubleshooting → Check this page** shows which part of the page has the video and whether Dual Subs can reach it.

### What can't work

- Subtitles that are **burned into the picture** or drawn as images. There's no text to read.
- **Picture-in-Picture** windows. They belong to Firefox, so add-ons can't draw on them. Normal and fullscreen playback work.
- Live captions that change word by word can look a bit jumpy.

### On your Android phone or tablet

Phones can't run the translator themselves, so Dual Subs in **Firefox for Android** uses the translator on your computer, over your home WiFi. Nothing goes to the internet.

1. Set up your computer first (above) and press **Start** in its Dual Subs panel.
2. On the computer, open the panel → **Use on your phone** and turn on **Let my phone use this translator**. It shows an **address** and a **code**. If your computer asks whether Python may accept incoming connections, choose **Allow**.
3. On the phone, install Dual Subs in Firefox for Android (see [PUBLISHING.md](PUBLISHING.md) for how), open the Firefox menu → **Extensions** → **Dual Subs**, type the address and code, and tap **Connect**.

<img src="docs/screenshots/phone-access.png" width="300" alt="The Use on your phone section on the computer, showing the address and pairing code"> <img src="docs/screenshots/android-connect.png" width="260" alt="The Dual Subs panel on a phone, asking for the computer's address and code">

The subtitles adapt to portrait and landscape, split screen and small windows: they shrink to fit the video and never go below a readable size.

<img src="docs/screenshots/phone-landscape.png" width="560" alt="Dual subtitles on a phone in landscape">

To **translate** on the phone, phone and computer must be on the same WiFi, and the computer must be on with Dual Subs started. **Without a computer**, the phone can still show two subtitle files from OpenSubtitles (one per language): open **Add subtitles…** and choose **Two files, one per language**. Only devices on your home network that know the code can connect; after 10 wrong codes a device is locked out for 5 minutes. **Make a new code** in the panel stops old phones from connecting.

---

## Updates

From version 0.9.2 on, Firefox finds new versions on GitHub by itself and installs them when it restarts. If the panel then shows **Update the helper**, press it once: Dual Subs downloads the matching helper program from GitHub and installs it (about a minute). To check right away, open `about:addons`, click the gear and choose **Check for Updates**.

---

## Privacy

- Subtitle text goes from the web page to the helper program on **your own computer** (`127.0.0.1`), and nowhere else.
- Other websites can't use the helper. It only answers the Dual Subs add-on, and, only if you turn on **Use on your phone**, your own phone on the same WiFi with the pairing code.
- The only internet use is: the one-time download of the translation engine and language packs; Firefox checking GitHub for a new version of Dual Subs; the helper update from GitHub, only when you press **Update the helper**; and, only if you use **Add subtitles**, the name you search for and the files you pick on opensubtitles.org or opensubtitles.com (for the built-in search, Firefox first asks you to allow access to opensubtitles.com). Your OpenSubtitles key is stored only on your device.
- Dual Subs stores your settings, plus the subtitle box you pointed at for each site. It never stores subtitle text.

---

## For developers

<details>
<summary>How it works, testing, and packaging</summary>

### Parts

```
Firefox panel (popup)  ── Start/Stop ──▶ background page ── native messaging ──▶ native_host.py
                                              │                                   ├─ starts server.py
                                              │                                   └─ stops it by PID
content script (every frame)                  │
  ├─ reads TextTrack cues, site captions,     │
  │  generic caption elements (also inside    │
  │  shadow DOM), or a box the user picked    │
  ├─ hides the player's own captions          │
  ├─ draws a popover overlay in the top layer │
  └─ asks the background page to translate ──▶ HTTP 127.0.0.1:8766
                                                 ├─ Argos Translate (offline NMT, default)
                                                 └─ Ollama (local LLM, optional)
```

- **Caption discovery order:** subtitles the user added (OpenSubtitles or a file) replace everything else while they're loaded. Otherwise: a box the user picked → native `TextTrack` cues (with `cuechange` events) → site adapters (YouTube, Netflix, Prime Video, Disney+, Vimeo, Twitch, Shaka/RTL+, Bitmovin, Video.js, JW Player, Plyr, MediaElement, Flowplayer, Jellyfin, THEOplayer) → a generic detector for caption-like elements (including class names in several languages, like `untertitel` or `sous-titre`) → manual picker.
- **Shadow DOM:** players built as web components keep captions in a shadow root. The content script scans open roots, and closed ones through Firefox's `openOrClosedShadowRoot`, and hides those captions with inline styles (page CSS can't reach inside).
- **Languages:** the user picks a pair (A, B). Each line is detected as A or B (track label → script → common words and accents → previous line) and translated into the other. Pairs without English are translated through English.
- **Speed:** with Argos, the next few `TextTrack` cues are translated ahead of time. The line on screen always goes first.

### Server API (loopback only)

| Endpoint | Purpose |
| --- | --- |
| `GET /health` | provider, installed language pairs, downloads in progress |
| `POST /translate` | `{text, source, target, previous?, next?}` |
| `POST /packs` | `{source, target, download?}`: checks a pair or starts its one-time download |
| `POST /subs/search` | `{apiKey, query, languages, season_number?, episode_number?}`: searches OpenSubtitles |
| `POST /subs/download` | `{apiKey, fileId}`: downloads one subtitle file (as SRT text) |

With `--phone` (pairing code in the `DUALSUBS_PHONE_CODE` environment variable) the server also listens on the home network. Requests from other devices must come from a private address and send the code in an `X-DualSubs-Key` header; CORS answers are given only to `moz-extension://` origins.

Requests with a web-page `Origin`, or a non-loopback `Host`, are refused. That way, websites you visit can't use the translator or see which models you have.

Manual runs:

```sh
sh server/run.sh                       # auto: Argos if installed, else Ollama
sh server/run.sh --provider mock       # fake translator for UI testing
sh server/run.sh --provider ollama --model qwen3:4b
```

The helper runs from `~/Library/Application Support/DualSubtitles` on macOS, `%LOCALAPPDATA%\DualSubtitles` on Windows, and `~/.local/share/dual-subs` on Linux, not from this folder, because macOS protects `~/Documents`. **After changing `server.py` or `native_host.py`, run the installer again** to update that copy.

### Test page

```sh
python3 -m http.server 8896
```

Open <http://127.0.0.1:8896/test-site/>. It runs the content script with a fake translator and has buttons for a German track, an English track, plain page captions, shadow-DOM captions, and the manual picker. `test-site/extension.html` is the same page for testing the real, installed add-on.

### Package the add-on

```sh
sh package.sh          # writes dist/dual-subs-<version>.xpi
```

See [PUBLISHING.md](PUBLISHING.md) for signing and releasing.

### Files

```
Install on Mac.command   double-click installer (macOS)
Install on Windows.bat   double-click installer (Windows)
install.sh               installer (Linux, or macOS from a terminal)
package.sh               builds dist/dual-subs-<version>.xpi
extension/               Firefox add-on (Manifest V2, no build step)
  common.js              settings, languages, language detection
  content.js             caption detection, overlay, picker
  background.js          Start/Stop, translation queue, language packs
  popup.*                toolbar panel
  theme.js               Light / Dark / Auto switch for the extension pages
  welcome.*              setup guide and help page
  subtitles.*            "Add subtitles" window (opensubtitles.org links, .srt/.vtt/.zip files, opensubtitles.com search)
  theme.css              shared Frutiger Aero theme (light and dark)
server/
  server.py              local translation service
  native_host.py/.sh     Start/Stop helper that Firefox talks to
  install.py             the installer itself (all systems): runtime, engine, Firefox registration, language packs
  native_host.bat        Windows version of native_host.sh
  run.sh, run.bat        run the translator by hand (for developers)
test-site/               test page with a fake translator
```

</details>

## License

MIT. See [LICENSE](LICENSE).
