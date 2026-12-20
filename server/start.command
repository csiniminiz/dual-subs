#!/bin/sh
set -eu
cd "$(dirname "$0")"

case "$(uname -s)" in
  Darwin)
    RUNTIME_DIR="$HOME/Library/Application Support/DualSubtitles"
    ;;
  Linux)
    RUNTIME_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/dual-subs"
    ;;
  *)
    echo "Unsupported platform."
    exit 1
    ;;
esac

if [ ! -f "$RUNTIME_DIR/server.py" ]; then
  echo "Run ./setup.sh first."
  exit 1
fi

if [ -x "$RUNTIME_DIR/.venv/bin/python" ]; then
  exec "$RUNTIME_DIR/.venv/bin/python" "$RUNTIME_DIR/server.py" "$@"
fi
exec python3 "$RUNTIME_DIR/server.py" "$@"
