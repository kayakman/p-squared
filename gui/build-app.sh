#!/bin/bash
# Builds "P-Squared.app" (native arm64) and installs it in ~/Applications.
set -euo pipefail
cd "$(dirname "$0")"
swift build -c release
NAME="P-Squared"
APP="build/$NAME.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp .build/release/P2Editor "$APP/Contents/MacOS/P2Editor"
cp -R Resources/*.lproj "$APP/Contents/Resources/"
# App icon (Icon Composer document: light, dark and tinted variants) → Assets.car + AppIcon.icns.
xcrun actool AppIcon.icon --compile "$APP/Contents/Resources" --platform macosx \
  --minimum-deployment-target 15.0 --app-icon AppIcon --output-partial-info-plist /tmp/p2-icon-partial.plist >/dev/null
cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>P-Squared</string>
  <key>CFBundleDevelopmentRegion</key><string>es</string>
  <key>CFBundleLocalizations</key><array><string>es</string><string>en</string></array>
  <key>CFBundleDisplayName</key><string>P-Squared</string>
  <key>CFBundleIdentifier</key><string>io.github.kayakman.p-squared</string>
  <key>CFBundleExecutable</key><string>P2Editor</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundleIconName</key><string>AppIcon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.1</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>15.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>LSApplicationCategoryType</key><string>public.app-category.music</string>
  <key>LSMultipleInstancesProhibited</key><true/>
</dict>
</plist>
PLIST
codesign --force --sign - "$APP"
# NO_INSTALL=1: leave the bundle in build/ (e.g. while the installed copy is running).
if [ -n "${NO_INSTALL:-}" ]; then echo "Generada en $(pwd)/$APP"; exit 0; fi
mkdir -p "$HOME/Applications"
rm -rf "$HOME/Applications/$NAME.app"
# The app used to be called "P2 Editor": remove that copy unless it is running right now.
if [ -d "$HOME/Applications/P2 Editor.app" ] && ! pgrep -f "P2 Editor.app/Contents/MacOS" >/dev/null; then
  rm -rf "$HOME/Applications/P2 Editor.app"
fi
cp -R "$APP" "$HOME/Applications/"
echo "Instalada en ~/Applications/$NAME.app"
