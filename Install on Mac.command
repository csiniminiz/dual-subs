#!/bin/sh
# Double-click this file in Finder to set up Dual Subs on your Mac.
# (If macOS says it can't be opened: System Settings > Privacy & Security > Open Anyway.)
cd "$(dirname "$0")" || exit 1
sh ./install.sh
status=$?
echo
if [ "$status" -eq 0 ]; then
  echo "You can close this window now."
else
  echo "Something went wrong (see the messages above)."
  echo "You can close this window, fix the problem, and double-click the installer again."
fi
echo
printf "Press Return to close… "
read -r _ || true
