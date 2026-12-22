#!/usr/bin/env python3
"""
Dual Subs installer for macOS, Windows and Linux.

Run it through "Install on Mac.command", "Install on Windows.bat" or
install.sh. It is safe to run again: it updates an existing install.

What it does:
  1. copies the helper program to a folder that belongs to Dual Subs
  2. creates a private Python environment there and installs the translator
  3. tells Firefox where the helper is (so the Start button works)
  4. downloads the language packs you choose

Options:
  --languages de,en,fr   choose languages without being asked
  --no-models            skip step 4
"""

from __future__ import annotations

import argparse
import json
import os
import platform
import shutil
import subprocess
import sys
from pathlib import Path
from typing import List, Optional

HERE = Path(__file__).resolve().parent
EXTENSION_ID = "dual-subs@local"
HOST_NAME = "dual_subs_translator"
FILES = ["server.py", "native_host.py", "native_host.sh", "native_host.bat", "updater.py", "requirements-argos.txt"]
SYSTEM = platform.system()  # "Darwin", "Windows", "Linux"

# Windows consoles and log files may not handle every character; never crash on one.
for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(errors="replace")  # type: ignore[union-attr]
    except Exception:
        pass

LANGUAGES = {
    "en": "English", "de": "German", "fr": "French", "es": "Spanish", "it": "Italian",
    "pt": "Portuguese", "nl": "Dutch", "hu": "Hungarian", "pl": "Polish", "cs": "Czech",
    "sk": "Slovak", "ro": "Romanian", "sv": "Swedish", "da": "Danish", "nb": "Norwegian",
    "fi": "Finnish", "el": "Greek", "tr": "Turkish", "ru": "Russian", "uk": "Ukrainian",
    "ar": "Arabic", "he": "Hebrew", "hi": "Hindi", "ja": "Japanese", "ko": "Korean",
    "zh": "Chinese",
}
NAME_TO_CODE = {name.lower(): code for code, name in LANGUAGES.items()}
NAME_TO_CODE.update({"deutsch": "de", "magyar": "hu", "français": "fr", "francais": "fr", "español": "es"})


def say(text: str = "") -> None:
    print(text, flush=True)


def step(number: int, total: int, text: str) -> None:
    say(f"\nStep {number} of {total} · {text}")


def fail(text: str) -> None:
    say()
    say("Something went wrong:")
    say(f"  {text}")
    raise SystemExit(1)


# ---------------------------------------------------------------------------
# Folders
# ---------------------------------------------------------------------------

def runtime_dir() -> Path:
    if SYSTEM == "Darwin":
        return Path.home() / "Library" / "Application Support" / "DualSubtitles"
    if SYSTEM == "Windows":
        base = os.environ.get("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
        return Path(base) / "DualSubtitles"
    base = os.environ.get("XDG_DATA_HOME") or str(Path.home() / ".local" / "share")
    return Path(base) / "dual-subs"


def venv_python(runtime: Path) -> Path:
    if SYSTEM == "Windows":
        return runtime / ".venv" / "Scripts" / "python.exe"
    return runtime / ".venv" / "bin" / "python"


# ---------------------------------------------------------------------------
# Steps
# ---------------------------------------------------------------------------

def stop_old_server(runtime: Path) -> None:
    """Stop a running translator, but only if it really is ours."""
    sys.path.insert(0, str(HERE))
    import native_host

    native_host.BASE = runtime
    native_host.SERVER = runtime / "server.py"
    native_host.PID_FILE = runtime / "server.pid"
    native_host.stop_server()


def copy_files(runtime: Path) -> None:
    runtime.mkdir(parents=True, exist_ok=True)
    stop_old_server(runtime)
    for name in FILES:
        source = HERE / name
        if not source.exists():
            fail(f"{name} is missing from the download. Download the ZIP from GitHub again.")
        if source.resolve() != (runtime / name).resolve():
            shutil.copy2(source, runtime / name)
    if SYSTEM != "Windows":
        for name in ("native_host.sh", "native_host.py"):
            (runtime / name).chmod(0o755)


def environment_works(runtime: Path) -> bool:
    python = venv_python(runtime)
    if not python.exists():
        return False
    # Versions before 0.9 installed PyTorch and Stanza (over 1 GB). Start clean.
    if any((runtime / ".venv").glob("[Ll]ib/**/site-packages/stanza")):
        return False
    try:
        check = "import sys; print('%d.%d' % sys.version_info[:2])"
        result = subprocess.run([str(python), "-c", check], capture_output=True, text=True, timeout=60)
    except Exception:
        return False
    # The Python it was made with may have been removed or replaced since.
    return result.returncode == 0 and result.stdout.strip() == "%d.%d" % sys.version_info[:2]


def make_environment(runtime: Path) -> None:
    venv = runtime / ".venv"
    python = venv_python(runtime)
    if not environment_works(runtime):
        shutil.rmtree(venv, ignore_errors=True)
        result = subprocess.run([sys.executable, "-m", "venv", str(venv)])
        if result.returncode != 0 or not python.exists():
            hint = ""
            if SYSTEM == "Linux":
                hint = " On Ubuntu/Debian, install it with: sudo apt install python3-venv"
            shutil.rmtree(venv, ignore_errors=True)
            fail("Could not create a Python environment." + hint)
    pip = [str(python), "-m", "pip", "--disable-pip-version-check", "install", "--quiet"]
    subprocess.run(pip + ["--upgrade", "pip"])
    # Ready-made packages only: building them would need a compiler.
    result = subprocess.run(
        pip + ["--upgrade", "--only-binary", ":all:", "-r", str(runtime / "requirements-argos.txt")]
    )
    if result.returncode == 0:
        # Without its dependencies: Dual Subs does not need PyTorch and Stanza.
        result = subprocess.run(pip + ["--no-deps", "argostranslate==1.9.6"])
    if result.returncode != 0:
        fail(
            "Installing the translation engine failed.\n"
            "  - Check your internet connection and run the installer again.\n"
            f"  - If it fails again: your Python {platform.python_version()} may be too new or too old for it.\n"
            "    Install Python 3.13 from https://www.python.org/downloads/ and run the installer again."
        )


def register_with_firefox(runtime: Path) -> str:
    host = runtime / ("native_host.bat" if SYSTEM == "Windows" else "native_host.sh")
    manifest = {
        "name": HOST_NAME,
        "description": "Starts and stops the Dual Subs translator",
        "path": str(host),
        "type": "stdio",
        "allowed_extensions": [EXTENSION_ID],
    }

    if SYSTEM == "Windows":
        manifest_path = runtime / f"{HOST_NAME}.json"
        manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
        import winreg  # noqa: WPS433 (Windows only)

        key_path = rf"Software\Mozilla\NativeMessagingHosts\{HOST_NAME}"
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, key_path) as key:
            winreg.SetValueEx(key, "", 0, winreg.REG_SZ, str(manifest_path))
        return str(manifest_path)

    if SYSTEM == "Darwin":
        target = Path.home() / "Library" / "Application Support" / "Mozilla" / "NativeMessagingHosts"
    else:
        target = Path.home() / ".mozilla" / "native-messaging-hosts"
    target.mkdir(parents=True, exist_ok=True)
    manifest_path = target / f"{HOST_NAME}.json"
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return str(manifest_path)


def check_helper(runtime: Path) -> None:
    """Ask the helper for its status the same way Firefox does."""
    import struct

    host = runtime / ("native_host.bat" if SYSTEM == "Windows" else "native_host.sh")
    command = [str(host)] if SYSTEM == "Windows" else ["sh", str(host)]
    message = json.dumps({"command": "status"}).encode("utf-8")
    try:
        result = subprocess.run(
            command, input=struct.pack("<I", len(message)) + message, capture_output=True, timeout=30
        )
        length = struct.unpack("<I", result.stdout[:4])[0]
        reply = json.loads(result.stdout[4 : 4 + length].decode("utf-8"))
    except Exception as exc:
        fail(f"The helper program does not answer ({exc}).")
    if not reply.get("ok"):
        fail(f"The helper program answered with an error: {reply.get('error')}")


def choose_languages(given: Optional[str]) -> List[str]:
    if given is None and sys.stdin and sys.stdin.isatty():
        say()
        say("Which languages do you want to use?")
        say("  Press Return for German and English, or type others, for example:  french english")
        say("  Available: " + ", ".join(sorted(LANGUAGES.values())))
        say("  (You can add more later from the Dual Subs panel.)")
        try:
            given = input("> ").strip()
        except EOFError:
            given = ""
    words = [word.strip().lower() for word in (given or "").replace(",", " ").split() if word.strip()]
    codes: List[str] = []
    for word in words:
        code = word if word in LANGUAGES else NAME_TO_CODE.get(word)
        if not code:
            say(f"  (Skipping '{word}': not a language Dual Subs knows.)")
            continue
        if code not in codes:
            codes.append(code)
    if not codes:
        codes = ["de", "en"]
    if "en" not in codes:
        codes.append("en")  # every language pack is paired with English
    return codes


def install_models(runtime: Path, codes: List[str]) -> None:
    python = venv_python(runtime)
    result = subprocess.run(
        [str(python), str(runtime / "server.py"), "--provider", "argos", "--install-models", "--languages", ",".join(codes)],
        cwd=str(runtime),
    )
    if result.returncode != 0:
        fail("The language packs could not be installed. See the message above. Often it is the internet connection:\n  check it and run the installer again.")


def test_translation(runtime: Path, codes: List[str]) -> None:
    """Translate one word so a broken engine is caught now, not while watching."""
    python = venv_python(runtime)
    other = next((code for code in codes if code != "en"), "de")
    script = (
        "import sys; sys.path.insert(0, sys.argv[1]); import server; "
        "server.init_argos(); print(server.translate_argos('Hello.', 'en', sys.argv[2]))"
    )
    result = subprocess.run(
        [str(python), "-c", script, str(runtime), other],
        cwd=str(runtime),
        capture_output=True,
        encoding="utf-8",
        errors="replace",
        env={**os.environ, "PYTHONIOENCODING": "utf-8"},
        timeout=600,
    )
    if result.returncode != 0:
        detail = (result.stderr or result.stdout).strip().splitlines()
        fail("The translation test failed: " + (detail[-1] if detail else "unknown error"))
    say(f"  Test: 'Hello.' → '{result.stdout.strip().splitlines()[-1]}'")


def main() -> int:
    parser = argparse.ArgumentParser(description="Install the Dual Subs helper program")
    parser.add_argument("--languages", help="comma- or space-separated language codes or names")
    parser.add_argument("--no-models", action="store_true", help="do not download language packs")
    args = parser.parse_args()

    say()
    say("  Dual Subs setup")
    say("  ---------------")

    if sys.version_info < (3, 9):
        fail(f"Dual Subs needs Python 3.9 or newer (you have {platform.python_version()}).")
    if sys.maxsize < 2**32 or (SYSTEM == "Windows" and "ARM" in sys.version.upper()):
        fail("Please install the normal 64-bit Python (on Windows: \"Windows installer (64-bit)\") from python.org.")

    codes = [] if args.no_models else choose_languages(args.languages)
    runtime = runtime_dir()
    total = 4 if args.no_models else 5

    step(1, total, "Copying the helper program…")
    copy_files(runtime)

    step(2, total, "Installing the translation engine (this can take a few minutes the first time)…")
    make_environment(runtime)

    step(3, total, "Connecting the helper to Firefox…")
    register_with_firefox(runtime)
    check_helper(runtime)
    say("  Firefox can now start and stop the translator.")

    if not args.no_models:
        names = ", ".join(LANGUAGES[code] for code in codes)
        step(4, total, f"Downloading language packs ({names})…")
        install_models(runtime, codes)
        step(5, total, "Testing a translation…")
        test_translation(runtime, codes)
    else:
        step(4, total, "Skipping language packs.")

    if "DUALSUBS_UPDATER" not in os.environ:  # updater.py keeps its own notes
        (runtime / "update.json").unlink(missing_ok=True)
    say()
    say("  All done!")
    say()
    say("  Next:")
    say("   1. Quit Firefox completely and open it again.")
    say("   2. Click the Dual Subs icon in the toolbar and press Start.")
    say()
    say(f"  (Installed in: {runtime})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
