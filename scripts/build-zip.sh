#!/bin/sh
# Packs only the files the extension needs into dist/ for the Chrome Web Store.
set -e
cd "$(dirname "$0")/.."
VERSION=$(node -p "require('./manifest.json').version")
mkdir -p dist
OUT="dist/ip-kill-switch-$VERSION.zip"
rm -f "$OUT"
zip -qr "$OUT" manifest.json background.js lib.js services.js ui.js popup.html popup.js options.html options.js blocked.html blocked.js style.css icon16.png icon48.png icon128.png _locales
echo "$OUT"
