# Changelog

## 0.9.2

- **Automatic updates:** Firefox now finds new versions of Dual Subs on GitHub by itself and installs them the next time it restarts.
- **"Update the helper" button:** when the add-on was updated, the panel offers to update the helper program too, with one click. No need to download and run the installer again.
- This version still has to be installed by hand once: the add-on file and the installer.

## 0.9.1

- **opensubtitles.org without an account:** "Add subtitles…" now opens the opensubtitles.org results for your movie and language in a new tab. Download there, then drop the file into Dual Subs. No API key needed.
- **.zip files work directly**, no unpacking. If a .zip has several subtitle files, you choose one.
- The built-in opensubtitles.com search (with a key) is still there, in the second tab.

## 0.9.0

A full check of the whole project. **Run the installer again after updating.**

**Faster and smaller**
- The translator no longer loads PyTorch and Stanza for every line. Lines are translated faster, Start takes a moment instead of many seconds, and the installation is much smaller.
- Sentences that a subtitle breaks over two lines are translated as one sentence.
- Added subtitles appear exactly on time (before: up to a third of a second late) and disappear on time.
- With a slow translator, old lines are skipped instead of piling up.

**Fixed**
- Installation failed on Windows with Python 3.13 and newer, and with python.org's Python on a Mac.
- A broken language-pack download blocked that language for good.
- The old line could flash while a new one was being translated.
- The site's own subtitles could show together with added ones.
- Added subtitles stayed on when YouTube moved on to another video.
- OpenSubtitles: Norwegian searches found nothing; one language could crowd out the other; old Hungarian, Polish, Russian and other files showed wrong letters.
- Phone: the panel could forget which tab has the video; a phone with an old code could lock itself out; switching off on one device could switch off another through Firefox Sync.
- Windows: status checks were slow, and two translators could run at once.
- The log file no longer grows without limit.
- The panel says so when the helper program is older than the add-on.

## 0.8.0

**New**
- **Two subtitle files, one per language** (computer and phone): add e.g. a German and an English file from OpenSubtitles or your own files, and see both at once without any translation. Works without the helper program, and on a phone without a computer.
- Each line has its own timing buttons when two files are used.
- The add-on can search and download from OpenSubtitles by itself (it asks for permission to access opensubtitles.com the first time), so this also works when the translator is off.

## 0.7.0

**New**
- **Firefox for Android.** The phone uses the translator on your computer over your home WiFi, with a pairing code. Turn it on under **Use on your phone** in the computer's panel.
- Subtitles fit any screen: portrait and landscape, split screen, small windows and mini players. They shrink to fit (never below 12 px) and move after rotating.
- The panel uses the full screen on phones, with bigger buttons, and switches to two columns on wide screens.
- On-page messages appear at the top, so they don't cover the subtitles.

## 0.6.0

**New**
- **Windows works like Mac and Linux:** double-click `Install on Windows.bat` once; after that the Start button starts and stops the translator. No more running a file before each use.
- The installer asks which languages you want, and the welcome page has a language chooser. New installs start with your browser's language (plus English) instead of always German/English.
- Lighter Frutiger Aero look with Windows Vista/7-style buttons, and a **Light / Dark / Auto** switch in Look & feel.
- Screenshots in the README and on the welcome page.
- The installer now tests a real translation at the end, so problems show up right away.

**Fixed**
- "Cannot load model … weights_only" error: newer PyTorch versions (2.6+) refused to load the language packs, so nothing was translated. This affected Mac, Windows and Linux.
- On Windows the panel always said the helper wasn't installed.
- When the translator had a problem, the panel now shows the real reason instead of "not installed".

## 0.5.0

**New**
- **Add subtitles** when a video has none: search OpenSubtitles from inside Dual Subs (with your own free API key), or use a .srt/.vtt file.
- Timing buttons (+½ s / −½ s) to line up added subtitles with the video.
- Added subtitles are translated ahead of time, like the video's own subtitles.

## 0.4.0

**New**
- Any two of 26 languages (German ↔ English is still the default). New languages download once, from the panel.
- Works on more sites: players that keep subtitles inside shadow DOM (web-component players), plus Vimeo, Twitch, Plyr, MediaElement, Flowplayer, Jellyfin and THEOplayer, and caption class names in several languages.
- Subtitles from video tracks appear faster (reacts to each new line instead of checking 3 times a second).
- New look: Frutiger Aero theme (sky, glass and gloss) with light and dark mode, new icons.
- Redesigned panel with three numbered steps, plain-language status messages, a live subtitle preview and color presets.
- Welcome page with a setup guide and a live "is everything ready?" check. It opens on first install.
- Double-click installer for Mac (`Install on Mac.command`).
- Shows a hint when the video's subtitles are in a language outside your chosen pair.

**Fixed**
- The keyboard shortcut (Alt+Shift+D) did not work.
- Websites could use the local translator and see your installed models. Now only the add-on can.
- "Pick subtitle box" closed the panel silently when there was no video or the translator was off.
- Changing a setting in the panel could switch subtitles back on or off by accident.
- Dragging the sliders saved settings dozens of times per second.
- Firefox sometimes couldn't find Python to start the helper (on Macs with Homebrew Python).
- Player buttons like "Skip intro" could be mistaken for subtitles.
- (Windows) checking whether the translator was running could stop it instead.
