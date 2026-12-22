"""Checks a release and writes updates.json, the file Firefox reads to find
new versions. Used by .github/workflows/release.yml.

Usage: make_updates.py <tag> <owner/repo> <folder with the .xpi files>
"""

import hashlib
import json
import re
import sys
import urllib.parse
import zipfile
from pathlib import Path


def stop(text: str) -> None:
    print(f"::error::{text}")
    raise SystemExit(1)


tag, repo, folder = sys.argv[1], sys.argv[2], Path(sys.argv[3])
root = Path(__file__).resolve().parent.parent

source = json.loads((root / "extension" / "manifest.json").read_text(encoding="utf-8"))
version = source["version"]
helper = re.search(r'^VERSION = "([^"]+)"', (root / "server" / "server.py").read_text(encoding="utf-8"), re.M)

if tag != f"v{version}":
    stop(f"The tag is {tag}, but the code under it is version {version}. "
         f"Push the new code first, then make the release with the tag v{version} (exactly like that).")
if not helper or helper.group(1) != version:
    stop("extension/manifest.json and server/server.py have different versions.")

files = sorted(folder.glob("*.xpi"))
if len(files) != 1:
    stop(f"Attach exactly one signed .xpi file to the release (found {len(files)}).")
xpi = files[0]
with zipfile.ZipFile(xpi) as archive:
    names = archive.namelist()
    manifest = json.loads(archive.read("manifest.json"))
if not any(name.upper() in ("META-INF/MOZILLA.RSA", "META-INF/COSE.SIG") for name in names):
    stop("The .xpi is not signed by Mozilla. Attach the signed file you downloaded from addons.mozilla.org.")
if manifest["version"] != version:
    stop(f"The .xpi is version {manifest['version']}, but the release is {version}.")

gecko = manifest["browser_specific_settings"]["gecko"]
updates = {"addons": {gecko["id"]: {"updates": [{
    "version": version,
    "update_link": f"https://github.com/{repo}/releases/download/{tag}/{urllib.parse.quote(xpi.name)}",
    "update_hash": "sha256:" + hashlib.sha256(xpi.read_bytes()).hexdigest(),
    "applications": {"gecko": {"strict_min_version": gecko["strict_min_version"]}},
}]}}}
Path("updates.json").write_text(json.dumps(updates, indent=2) + "\n", encoding="utf-8")
print(f"Release {tag} is fine. Firefox will find it within about a day.")
