#!/bin/sh
# Sets up the Dual Subs helper program on macOS or Linux.
# Safe to run again: it updates an existing install.
#   ./install.sh                     asks which languages you want
#   ./install.sh --languages fr,en   no questions
cd "$(dirname "$0")" || exit 1

usable() {  # is $1 a working Python 3.9 - 3.14?
  command -v "$1" >/dev/null 2>&1 &&
    "$1" -c 'import sys; sys.exit(not (3, 9) <= sys.version_info[:2] <= (3, 14))' >/dev/null 2>&1
}

PY=""
for candidate in python3 python3.13 python3.12 python3.11 python3.14 python3.10 \
  /opt/homebrew/bin/python3 /usr/local/bin/python3 /usr/bin/python3; do
  if usable "$candidate"; then PY="$candidate"; break; fi
done

if [ -z "$PY" ]; then
  echo "Dual Subs needs Python (version 3.9 to 3.14), and it was not found."
  if [ "$(uname -s)" = "Darwin" ]; then
    # Opens Apple's "install command line developer tools" window.
    xcode-select --install >/dev/null 2>&1
    echo "If a window opened, click Install, wait until it is done, and run this installer again."
    echo "Otherwise install Python 3.13 from https://www.python.org/downloads/ and run it again."
  else
    echo "Install it with your package manager (for example: sudo apt install python3 python3-venv)."
  fi
  exit 1
fi

exec "$PY" server/install.py "$@"
