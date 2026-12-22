#!/usr/bin/env python3
"""
Updates the Dual Subs helper program from its GitHub release.

native_host.py starts this in the background, and only after the user pressed
"Update the helper" in the panel. It downloads the source of one exact release,
checks that it really is that version, and runs the installer inside it.
Progress is written to update.json, which the panel reads through native_host.py.
"""

from __future__ import annotations

import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

import native_host

SOURCE = "https://github.com/csiniminiz/dual-subs/archive/refs/tags/v{version}.zip"
MAX_BYTES = 60_000_000


class UpdateError(Exception):
    pass


def write_state(state: str, version: str, error: str = "") -> None:
    data = {"state": state, "version": version, "error": error, "pid": os.getpid(), "at": time.time()}
    temporary = native_host.UPDATE_FILE.with_suffix(".tmp")
    temporary.write_text(json.dumps(data), encoding="utf-8")
    os.replace(temporary, native_host.UPDATE_FILE)


def download(version: str) -> bytes:
    url = SOURCE.format(version=version)
    try:
        with urllib.request.urlopen(url, timeout=60) as response:
            data = response.read(MAX_BYTES + 1)
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            raise UpdateError(f"Version {version} is not on GitHub yet. Try again later.") from exc
        raise UpdateError(f"GitHub answered with error {exc.code}. Try again later.") from exc
    except OSError as exc:
        raise UpdateError("Could not reach GitHub. Check your internet connection.") from exc
    if len(data) > MAX_BYTES:
        raise UpdateError("The download is much bigger than expected, so it was not used.")
    return data


def unpack(data: bytes, version: str, folder: Path) -> Path:
    """Returns the installer inside the download, after checking its version."""
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            if sum(item.file_size for item in archive.infolist()) > 4 * MAX_BYTES:
                raise UpdateError("The download is much bigger than expected, so it was not used.")
            archive.extractall(folder)
    except zipfile.BadZipFile as exc:
        raise UpdateError("The download is damaged. Try again.") from exc
    installers = list(folder.glob("*/server/install.py"))
    if len(installers) != 1:
        raise UpdateError("The release on GitHub has no installer in it.")
    found = native_host.helper_version(installers[0].parent / "server.py")
    if found != version:
        raise UpdateError(f"The release v{version} on GitHub contains version {found or 'unknown'}, so it was not used.")
    return installers[0]


def install(installer: Path) -> None:
    result = subprocess.run(
        [sys.executable, str(installer), "--no-models"],
        cwd=str(installer.parent),
        env={**os.environ, "DUALSUBS_UPDATER": "1"},
        stdin=subprocess.DEVNULL,
        stdout=sys.stdout,
        stderr=subprocess.STDOUT,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    if result.returncode != 0:
        raise UpdateError("The installer stopped with an error. Download the newest version and run its installer.")


def main() -> int:
    version, port = sys.argv[1], int(sys.argv[2])
    if not re.fullmatch(native_host.VERSION_PATTERN, version):
        return 2
    write_state("running", version)
    was_running = native_host.port_open(port) and native_host.read_pid() is not None
    folder = Path(tempfile.mkdtemp(prefix="dual-subs-"))
    error = ""
    try:
        import server  # knows how to find certificates on every Mac

        server._use_bundled_certificates()
        install(unpack(download(version), version, folder))
    except UpdateError as exc:
        error = str(exc)
    except Exception as exc:
        error = f"The update did not work: {exc}"
    finally:
        shutil.rmtree(folder, ignore_errors=True)
    print(error or "Updated.", flush=True)
    if was_running and not native_host.port_open(port):
        native_host.start_server(port, os.environ.get("DUALSUBS_PHONE_CODE", ""))
    write_state("failed" if error else "done", version, error)
    return 1 if error else 0


if __name__ == "__main__":
    raise SystemExit(main())
