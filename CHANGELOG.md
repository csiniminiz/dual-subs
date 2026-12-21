# Changelog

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
