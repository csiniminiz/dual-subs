#!/bin/sh
# Sets up the Dual Subs helper program on macOS or Linux.
# Safe to run again: it updates an existing install.
cd "$(dirname "$0")" || exit 1

echo
echo "  Dual Subs setup"
echo "  ---------------"
echo

if ! command -v python3 >/dev/null 2>&1; then
  echo "Python 3 was not found."
  if [ "$(uname -s)" = "Darwin" ]; then
    echo "On a Mac: open the Terminal app, type   xcode-select --install   and press Return."
    echo "Follow the steps, then double-click the installer again."
  else
    echo "Install Python 3 with your package manager (for example: sudo apt install python3 python3-venv)."
  fi
  exit 1
fi

if ! python3 -c 'import sys; sys.exit(0 if sys.version_info >= (3, 9) else 1)' 2>/dev/null; then
  echo "Your Python is too old ($(python3 --version 2>&1)). Dual Subs needs Python 3.9 or newer."
  exit 1
fi

# Extra languages to download now, e.g.:  ./install.sh fr hu
LANGS="de,en"
for code in "$@"; do LANGS="$LANGS,$code"; done

sh server/setup.sh "$LANGS" || exit 1

echo
echo "  All done!"
echo
echo "  Next:"
echo "   1. Quit Firefox completely and open it again."
echo "   2. Click the Dual Subs icon in the toolbar and press Start."
echo
