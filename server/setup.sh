#!/bin/sh
# Installs the helper runtime, a private Python environment with Argos
# Translate, the language packs, and the Firefox connection. Called by
# install.sh / "Install on Mac.command"; can also be run directly.
#   sh server/setup.sh [comma-separated language codes, default de,en]
set -eu
cd "$(dirname "$0")"
LANGS="${1:-de,en}"

case "$(uname -s)" in
  Darwin) RUNTIME_DIR="$HOME/Library/Application Support/DualSubtitles" ;;
  Linux)  RUNTIME_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/dual-subs" ;;
  *)
    echo "This setup script supports macOS and Linux. On Windows, use setup.bat."
    exit 1
    ;;
esac

echo "Step 1 of 4 · Copying the helper program…"
sh ./install_native_host.sh >/dev/null

echo "Step 2 of 4 · Creating a private Python environment…"
if [ ! -x "$RUNTIME_DIR/.venv/bin/python" ]; then
  python3 -m venv "$RUNTIME_DIR/.venv"
fi

echo "Step 3 of 4 · Installing the translation engine (this can take a few minutes)…"
"$RUNTIME_DIR/.venv/bin/python" -m pip install --quiet --upgrade pip || true
"$RUNTIME_DIR/.venv/bin/python" -m pip install --quiet -r "$RUNTIME_DIR/requirements-argos.txt"

echo "Step 4 of 4 · Downloading language packs ($LANGS)…"
cd "$RUNTIME_DIR"
"$RUNTIME_DIR/.venv/bin/python" server.py --provider argos --install-models --languages "$LANGS"

echo
echo "Installed in: $RUNTIME_DIR"
