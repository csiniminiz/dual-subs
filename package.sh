#!/bin/sh
# Builds the Firefox add-on file (.xpi) into dist/.
# Upload that file to addons.mozilla.org to get it signed (see PUBLISHING.md).
set -eu
cd "$(dirname "$0")"
VERSION=$(python3 -c 'import json; print(json.load(open("extension/manifest.json"))["version"])')
mkdir -p dist
OUT="dist/dual-subs-$VERSION.xpi"
rm -f "$OUT"
cd extension
zip -qr -X "../$OUT" . -x '.*' -x '__MACOSX/*'
echo "Wrote $(cd .. && pwd)/$OUT"
