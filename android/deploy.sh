#!/bin/bash
# Builds the P2 Bridge app and the p2 CLI for Android and puts them on a phone (adb, USB
# debugging on). Pick the phone with ANDROID_SERIAL when more than one device is connected.
# Without adb, copy android/build/p2-bridge.apk and android/build/termux/ to the phone by hand.
set -euo pipefail
cd "$(dirname "$0")/.."
npm run build >/dev/null
android/build.sh >/dev/null 2>&1 || android/build.sh
STAGE=android/build/termux
rm -rf "$STAGE" && mkdir -p "$STAGE"
COPYFILE_DISABLE=1 tar --no-mac-metadata --no-xattrs -czf "$STAGE/p2-cli.tgz" dist bin package.json LICENSE
cp android/termux-install.sh "$STAGE/"
[ -f "$HOME/.config/p2-editor/config.json" ] && cp "$HOME/.config/p2-editor/config.json" "$STAGE/"
echo "Built: android/build/p2-bridge.apk and $STAGE/"
if command -v adb >/dev/null && adb get-state >/dev/null 2>&1; then
  adb install -r android/build/p2-bridge.apk
  adb shell mkdir -p /sdcard/Download/p2
  adb push "$STAGE/." /sdcard/Download/p2/ >/dev/null
  echo "On the phone: open P2 Bridge; in Termux run termux-setup-storage (once) and"
  echo "  bash ~/storage/downloads/p2/termux-install.sh"
else
  echo "No phone found over adb."
fi
