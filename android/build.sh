#!/bin/bash
# Builds android/build/p2-bridge.apk with the Android SDK tools directly (no Gradle).
#   ANDROID_HOME: SDK (default: Homebrew's android-commandlinetools).
# Signing key: ~/.config/p2-editor/android-bridge.keystore, created on first build
# (keep it: Android only updates the app if later builds use the same key).
set -euo pipefail
cd "$(dirname "$0")/bridge"
SDK="${ANDROID_HOME:-/opt/homebrew/share/android-commandlinetools}"
BT="$(ls -d "$SDK"/build-tools/* | sort -V | tail -1)"
JAR="$SDK/platforms/android-35/android.jar"
OUT=../build
KS="$HOME/.config/p2-editor/android-bridge.keystore"
PASS="p2-bridge-local"
VERSION_CODE="${VERSION_CODE:-1}"
VERSION_NAME="${VERSION_NAME:-0.1}"

rm -rf "$OUT" && mkdir -p "$OUT/gen" "$OUT/classes" "$OUT/dex"
"$BT/aapt2" compile --dir res -o "$OUT/res.zip"
"$BT/aapt2" link -o "$OUT/unsigned.apk" -I "$JAR" --manifest AndroidManifest.xml "$OUT/res.zip" \
  --java "$OUT/gen" --min-sdk-version 26 --target-sdk-version 35 \
  --version-code "$VERSION_CODE" --version-name "$VERSION_NAME"
javac -nowarn -Xlint:-options -source 8 -target 8 -bootclasspath "$JAR" -d "$OUT/classes" \
  $(find "$OUT/gen" src -name '*.java')
"$BT/d8" --min-api 26 --lib "$JAR" --output "$OUT/dex" $(find "$OUT/classes" -name '*.class')
(cd "$OUT/dex" && zip -q -u ../unsigned.apk classes.dex)
"$BT/zipalign" -f -p 4 "$OUT/unsigned.apk" "$OUT/aligned.apk"
if [ ! -f "$KS" ]; then
  mkdir -p "$(dirname "$KS")"
  keytool -genkeypair -keystore "$KS" -storepass "$PASS" -keypass "$PASS" -alias p2bridge \
    -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=P2 Bridge" >/dev/null 2>&1
fi
"$BT/apksigner" sign --ks "$KS" --ks-pass "pass:$PASS" --out "$OUT/p2-bridge.apk" "$OUT/aligned.apk"
"$BT/apksigner" verify "$OUT/p2-bridge.apk"
echo "APK: $(cd "$OUT" && pwd)/p2-bridge.apk"
