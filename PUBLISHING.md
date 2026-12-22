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

1. Build the add-on file: open **Terminal**, type `cd ` (with a space), drag the `dual-subs` folder into the window, press Return, then type `sh package.sh` and press Return. This creates `dist/dual-subs-0.9.1.xpi`.
2. Go to **addons.mozilla.org/developers** and sign in (create a free Firefox account if needed).
3. Click **Submit a New Add-on**. When it asks how to distribute it, choose **On your own** (unlisted).
4. Upload the `.xpi` file from the `dist` folder. Mozilla runs automatic checks. Warnings are OK; errors need fixing.
5. When it's done, download the **signed** `.xpi` file. This is the one other people can install.

> If Mozilla says the add-on ID is already taken, change `"id": "dual-subs@local"` in `extension/manifest.json` to something unique, like `"dual-subs@yourname"`. Change the same text in `server/install.py` (the line with `EXTENSION_ID`), then repeat from step 1. Everyone who installed the old version then needs to run the installer again.

### Android

When you upload a new version on addons.mozilla.org, tick **Firefox for Android** as well as Firefox when it asks which apps the add-on works with.

For people to install Dual Subs on a phone, there are two ways:

- **Easiest:** make the add-on **listed** (public) on addons.mozilla.org. Then people can find it in Firefox for Android under **Extensions** and install it with one tap.
- **Keep it unlisted:** people download the signed `.xpi` file onto their phone, then in Firefox for Android go to **Settings → About Firefox**, tap the Firefox logo 5 times to turn on the hidden debug menu, go back to **Settings**, choose **Install extension from file**, and pick the downloaded file.

---

## 3. Make a Release on GitHub

1. Open your project on github.com and click **Releases** (right side), then **Draft a new release**.
2. Under **Choose a tag**, type `v0.9.1` and click **Create new tag**.
3. Title: `Dual Subs 0.9.1`. In the description, say what's new.
4. Drag the **signed** `.xpi` file into the box at the bottom.
5. Click **Publish release**.

Now people can follow the README: download the ZIP (for the helper program) and the `.xpi` from Releases (for Firefox).

---

## Releasing a new version later

> After every update, run the installer again on each computer. The panel reminds you if the helper program and the add-on are from different versions.


1. In `extension/manifest.json`, raise the `"version"` (for example `0.9.1` → `0.9.2`). Mozilla refuses a version number it has already signed.
2. Run `sh package.sh`, upload the new `.xpi` to addons.mozilla.org under your existing add-on (**Upload New Version**), and download the signed file.
3. Commit and push in GitHub Desktop, then make a new Release with the new signed `.xpi`.
