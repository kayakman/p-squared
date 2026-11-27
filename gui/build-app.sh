#!/bin/bash
# Builds "P2 Editor.app" (native arm64) and installs it in ~/Applications.
set -euo pipefail
cd "$(dirname "$0")"
swift build -c release
APP="build/P2 Editor.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp .build/release/P2Editor "$APP/Contents/MacOS/P2Editor"
cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>P2 Editor</string>
  <key>CFBundleDisplayName</key><string>P2 Editor</string>
  <key>CFBundleIdentifier</key><string>io.github.kayakman.p-squared</string>
  <key>CFBundleExecutable</key><string>P2Editor</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.1</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>15.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>LSApplicationCategoryType</key><string>public.app-category.music</string>
</dict>
</plist>
PLIST
codesign --force --sign - "$APP"
mkdir -p "$HOME/Applications"
rm -rf "$HOME/Applications/P2 Editor.app"
cp -R "$APP" "$HOME/Applications/"
echo "Instalada en ~/Applications/P2 Editor.app"
