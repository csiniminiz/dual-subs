# Putting Dual Subs on GitHub (step by step)

This guide is for the person who publishes Dual Subs. You don't need to know how to code.

There are three parts:

1. **Put the code on GitHub**, so people can download it.
2. **Get the Firefox add-on signed by Mozilla** (free), so people can install it permanently.
3. **Make a "Release"** on GitHub, so the signed add-on is easy to find.

---

## 1. Put the code on GitHub

The easiest tool is **GitHub Desktop**. It keeps the installer files "double-clickable", which uploading files through the website does not.

1. Download and install **GitHub Desktop** from desktop.github.com. Sign in with your GitHub account.
2. Unpack the `dual-subs` folder somewhere you'll keep it, for example in your home folder.
3. In GitHub Desktop: **File → Add Local Repository…**, then choose the `dual-subs` folder. (It's already set up as a repository with one saved version.)
4. Click **Publish repository**. Choose a name (for example `dual-subs`) and **untick "Keep this code private"** so others can see it. Click **Publish**.

Your project is now online at `github.com/<your-username>/dual-subs`.

**Later changes:** after editing files, open GitHub Desktop. Type a short summary at the bottom left (for example "Fix typo in README"), click **Commit to main**, then **Push origin**.

---

## 2. Get the add-on signed (so it installs permanently)

Normal Firefox only installs add-ons that Mozilla has signed. Signing is free and automatic. You can keep the add-on off the public add-on store ("unlisted").

1. Build the add-on file: open **Terminal**, type `cd ` (with a space), drag the `dual-subs` folder into the window, press Return, then type `sh package.sh` and press Return. This creates `dist/dual-subs-0.4.0.xpi`.
2. Go to **addons.mozilla.org/developers** and sign in (create a free Firefox account if needed).
3. Click **Submit a New Add-on**. When it asks how to distribute it, choose **On your own** (unlisted).
4. Upload the `.xpi` file from the `dist` folder. Mozilla runs automatic checks. Warnings are OK; errors need fixing.
5. When it's done, download the **signed** `.xpi` file. This is the one other people can install.

> If Mozilla says the add-on ID is already taken, change `"id": "dual-subs@local"` in `extension/manifest.json` to something unique, like `"dual-subs@yourname"`. Change the same text in `server/install_native_host.sh` (the line with `allowed_extensions`), then repeat from step 1. Everyone who installed the old version then needs to run the installer again.

---

## 3. Make a Release on GitHub

1. Open your project on github.com and click **Releases** (right side), then **Draft a new release**.
2. Under **Choose a tag**, type `v0.4.0` and click **Create new tag**.
3. Title: `Dual Subs 0.4.0`. In the description, say what's new.
4. Drag the **signed** `.xpi` file into the box at the bottom.
5. Click **Publish release**.

Now people can follow the README: download the ZIP (for the helper program) and the `.xpi` from Releases (for Firefox).

---

## Releasing a new version later

> **0.5.0 is a new version** (it adds "Add subtitles"), so follow these steps once more for it. Also run `Install on Mac.command` again yourself, because the helper program changed too.


1. In `extension/manifest.json`, raise the `"version"` (for example `0.4.0` → `0.4.1`). Mozilla refuses a version number it has already signed.
2. Run `sh package.sh`, upload the new `.xpi` to addons.mozilla.org under your existing add-on (**Upload New Version**), and download the signed file.
3. Commit and push in GitHub Desktop, then make a new Release with the new signed `.xpi`.
