#!/bin/bash
# Builds p2-ble (Bluetooth helper for p2) and installs it in ~/.local/lib/p2/p2-ble.
# Signed with a local code-signing identity when there is one, so the Bluetooth permission
# granted once survives rebuilds (with an ad-hoc signature macOS asks again every build).
set -euo pipefail
cd "$(dirname "$0")"
swift build -c release
DEST="$HOME/.local/lib/p2"
mkdir -p "$DEST"
cp .build/release/p2-ble "$DEST/p2-ble"
IDENTITY="${P2_SIGN_IDENTITY:-$(security find-identity -v -p codesigning | awk 'NR==1 && $2 ~ /^[0-9A-F]{40}$/ {print $2}')}"
codesign --force --sign "${IDENTITY:--}" --identifier io.github.kayakman.p2-ble "$DEST/p2-ble"
echo "Instalado en $DEST/p2-ble (la primera vez macOS pedirá permiso de Bluetooth)"
