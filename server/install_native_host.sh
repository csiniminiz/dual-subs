#!/bin/sh
set -eu

HERE="$(cd "$(dirname "$0")" && pwd)"
MANIFEST_NAME="dual_subs_translator.json"

case "$(uname -s)" in
  Darwin)
    RUNTIME_DIR="$HOME/Library/Application Support/DualSubtitles"
    TARGET_DIR="$HOME/Library/Application Support/Mozilla/NativeMessagingHosts"
    ;;
  Linux)
    RUNTIME_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/dual-subs"
    TARGET_DIR="$HOME/.mozilla/native-messaging-hosts"
    ;;
  *)
    echo "Native messaging installation is supported by this script on macOS and Linux only."
    echo "On Windows, start the server manually with server\\run.bat, then use the extension."
    exit 1
    ;;
esac

mkdir -p "$RUNTIME_DIR" "$TARGET_DIR"

if [ "$HERE" != "$RUNTIME_DIR" ]; then
  cp -f "$HERE/server.py" "$RUNTIME_DIR/server.py"
  cp -f "$HERE/native_host.py" "$RUNTIME_DIR/native_host.py"
  cp -f "$HERE/native_host.sh" "$RUNTIME_DIR/native_host.sh"
  cp -f "$HERE/requirements-argos.txt" "$RUNTIME_DIR/requirements-argos.txt"
  # Stop an older running copy so the updated version is used next time.
  if [ -f "$RUNTIME_DIR/server.pid" ]; then
    kill "$(cat "$RUNTIME_DIR/server.pid")" 2>/dev/null || true
    rm -f "$RUNTIME_DIR/server.pid"
  fi
fi

chmod +x "$RUNTIME_DIR/native_host.py" "$RUNTIME_DIR/native_host.sh"

python3 - "$RUNTIME_DIR/native_host.sh" "$TARGET_DIR/$MANIFEST_NAME" <<'PY'
import json
import sys

host_script, manifest_path = sys.argv[1], sys.argv[2]
manifest = {
    "name": "dual_subs_translator",
    "description": "Starts and stops the Dual Subtitles local translator",
    "path": host_script,
    "type": "stdio",
    "allowed_extensions": ["dual-subs@local"],
}
with open(manifest_path, "w", encoding="utf-8") as handle:
    json.dump(manifest, handle, indent=2, ensure_ascii=False)
    handle.write("\n")
print(manifest_path)
PY

echo "Runtime installed at: $RUNTIME_DIR"
echo "Native messaging helper installed for Firefox."
echo "Manifest: $TARGET_DIR/$MANIFEST_NAME"
echo "Restart Firefox once so it notices the helper."
