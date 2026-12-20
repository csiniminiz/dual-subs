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
    RUNTIME_DIR=""
    ;;
esac

if [ -n "$RUNTIME_DIR" ] && [ -f "$RUNTIME_DIR/server.py" ]; then
  if [ -x "$RUNTIME_DIR/.venv/bin/python" ]; then
    exec "$RUNTIME_DIR/.venv/bin/python" "$RUNTIME_DIR/server.py" "$@"
  fi
  exec python3 "$RUNTIME_DIR/server.py" "$@"
fi

if [ -x .venv/bin/python ]; then
  exec .venv/bin/python server.py "$@"
fi
exec python3 server.py "$@"
