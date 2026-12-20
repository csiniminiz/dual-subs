#!/bin/sh
# Firefox starts this tiny helper when you press Start/Stop in the popup.
# Firefox gives it a minimal PATH, so prefer the Python inside the app's own
# environment, then the usual system locations.
set -eu
cd "$(dirname "$0")"

for candidate in ./.venv/bin/python /opt/homebrew/bin/python3 /usr/local/bin/python3 /usr/bin/python3; do
  if [ -x "$candidate" ]; then
    exec "$candidate" native_host.py
  fi
done
exec python3 native_host.py
