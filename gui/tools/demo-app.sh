#!/bin/bash
# Opens a separate copy of P-Squared on the simulated pedal (made-up presets), for screenshots.
#   tools/demo-app.sh [light|dark] [extra app arguments, e.g. -demoSheet files]
set -euo pipefail
APPEARANCE="${1:-dark}"; shift || true
DEMO="/tmp/p2-demo/P-Squared.app"
rm -rf /tmp/p2-demo && mkdir -p /tmp/p2-demo
# $APP_SRC: the bundle to copy (default: the installed app; gui/build/P-Squared.app after NO_INSTALL=1 build-app.sh).
cp -R "${APP_SRC:-$HOME/Applications/P-Squared.app}" "$DEMO"
/usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier io.github.kayakman.p-squared.demo" "$DEMO/Contents/Info.plist"
codesign --force --sign - "$DEMO" >/dev/null 2>&1
echo '{ "protected": ["19A", "19B", "19C", "19D"] }' > /tmp/p2-demo/config.json
defaults delete io.github.kayakman.p-squared.demo >/dev/null 2>&1 || true
open -g -n "$DEMO" --env P2_TRANSPORT=sim --env P2_CONFIG=/tmp/p2-demo/config.json --env P2_SIM_ACTIVE="${P2_SIM_ACTIVE:-0C}" \
  --args -AppleLanguages "(en)" -appearance "$APPEARANCE" "$@"
