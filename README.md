# ✿ Dual Subs ✿

**See subtitles in two languages at once while you watch videos in Firefox.**

```
Hallo und willkommen zu dieser Demo.        ← what the video says
Hello and welcome to this demo.             ← the translation
```

Dual Subs reads the subtitles a video site is already showing, translates each line, and shows both lines stacked over the video. It's handy for learning a language, or for watching with someone who speaks a different one.

- 🔒 **Private:** everything is translated on your own computer. No account, no cloud.
- 🌍 **Many languages:** German ↔ English by default, plus French, Spanish, Italian, Portuguese, Dutch, Hungarian, Polish, Czech, Slovak, Romanian, Swedish, Danish, Norwegian, Finnish, Greek, Turkish, Russian, Ukrainian, Arabic, Hebrew, Hindi, Japanese, Korean and Chinese.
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
   - If your Mac says it *can't be opened*, right-click the file, choose **Open**, then click **Open** again.
   - If your Mac asks to install **command line developer tools**, click **Install**, wait until it's done, then double-click the installer again. (This is how macOS gets Python, which the helper needs.)
   - If it says you *don't have permission*, open the **Terminal** app, type `sh ` (with a space), drag the installer file into the Terminal window, and press Return.
3. Wait until it says **All done**. The first time, it downloads the translation engine and the German and English language packs (a few hundred megabytes).
4. **Quit Firefox completely** (⌘Q) and open it again.

**On Linux:** download and unpack the ZIP, open a terminal in the folder, and run `./install.sh`. You need Python 3.9 or newer.

**On Windows:** the Start button can't launch the helper yet. Install Python from python.org, run `server\setup.bat` once, then double-click `server\run.bat` each time before you watch.

> Want more languages ready right away? Run the installer from a terminal with language codes, for example `./install.sh fr hu`. Otherwise Dual Subs offers to download a language the first time you pick it.

### Step 2: Install the Firefox add-on

- **Easiest:** download the `.xpi` file from the [Releases](../../releases) page and open it in Firefox (drag it onto a Firefox window). Click **Add** when Firefox asks.
- **For testing:** open `about:debugging#/runtime/this-firefox` in Firefox, click **Load Temporary Add-on…**, and choose `extension/manifest.json`. A temporary add-on disappears when Firefox restarts.

After installing, a **welcome page** opens with a live check that tells you whether everything is ready.

---

## Use it

1. Click the **Dual Subs** icon in the Firefox toolbar. (Can't see it? Click the puzzle-piece icon and pin Dual Subs.)
2. Press **Start**.
3. Pick your **two languages**.
4. Play a video and **turn its subtitles on**. Both lines appear over the video.
5. Press **Stop** when you're done. Nothing runs in the background while it's off.

Shortcut to open the panel: **Alt + Shift + D** (Option + Shift + D on a Mac).

### No subtitles on the video?

Press **Add subtitles…** in step 3 of the panel. You can:

- **Search OpenSubtitles** right from Dual Subs. The first time, it shows you how to get a free OpenSubtitles API key (a free account is needed; free accounts get 5 downloads a day).
- **Use a file:** drop in a `.srt` or `.vtt` file you downloaded yourself, for example from opensubtitles.org.

If the added lines come too early or too late, use the **+½ s / −½ s** timing buttons. Added subtitles last until you leave the page.

Under **Look & feel** you can change the colors (try *Aqua*), the text size, the dark box behind the text, and which line goes on top.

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

---

## Privacy

- Subtitle text goes from the web page to the helper program on **your own computer** (`127.0.0.1`), and nowhere else.
- Other websites can't use the helper. It only answers the Dual Subs add-on.
- The only internet use is the one-time download of the translation engine and language packs, and, only if you use **Add subtitles → Search OpenSubtitles**, the name you search for and the file you pick. Your OpenSubtitles key is stored only on your computer.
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

Requests with a web-page `Origin`, or a non-loopback `Host`, are refused. That way, websites you visit can't use the translator or see which models you have.

Manual runs:

```sh
sh server/run.sh                       # auto: Argos if installed, else Ollama
sh server/run.sh --provider mock       # fake translator for UI testing
sh server/run.sh --provider ollama --model qwen3:4b
```

The helper runs from `~/Library/Application Support/DualSubtitles` on macOS (`~/.local/share/dual-subs` on Linux), not from this folder, because macOS protects `~/Documents`. **After changing `server.py` or `native_host.py`, run the installer again** to update that copy.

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
install.sh               installer (macOS/Linux)
package.sh               builds dist/dual-subs-<version>.xpi
extension/               Firefox add-on (Manifest V2, no build step)
  common.js              settings, languages, language detection
  content.js             caption detection, overlay, picker
  background.js          Start/Stop, translation queue, language packs
  popup.*                toolbar panel
  welcome.*              setup guide and help page
  subtitles.*            "Add subtitles" window (OpenSubtitles search, local files)
  theme.css              shared Frutiger Aero theme (light and dark)
server/
  server.py              local translation service
  native_host.py/.sh     Start/Stop helper that Firefox talks to
  setup.sh, install_native_host.sh, run.sh, setup.bat, run.bat
test-site/               test page with a fake translator
```

</details>

## License

MIT. See [LICENSE](LICENSE).
