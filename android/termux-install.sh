#!/data/data/com.termux/files/usr/bin/bash
# Installs the p2 CLI in Termux, from the files android/deploy.sh leaves next to this script
# (Download/p2 on the phone). Run in Termux:
#   termux-setup-storage      # once, to see the Download folder
#   bash ~/storage/downloads/p2/termux-install.sh
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
DEST="$HOME/p2-editor"

pkg install -y nodejs-lts termux-api >/dev/null
rm -rf "$DEST.new" && mkdir -p "$DEST.new"
tar -xzf "$HERE/p2-cli.tgz" -C "$DEST.new"
termux-fix-shebang "$DEST.new/bin/p2"
rm -rf "$DEST" && mv "$DEST.new" "$DEST"
ln -sf "$DEST/bin/p2" "$PREFIX/bin/p2"

# Same write protection as on the Mac, unless this phone already has its own.
CFG="$HOME/.config/p2-editor/config.json"
if [ -f "$HERE/config.json" ] && [ ! -f "$CFG" ]; then
  mkdir -p "$(dirname "$CFG")" && cp "$HERE/config.json" "$CFG"
fi

echo "p2 installed. Next:"
echo "  1. Open P2 Bridge, tap Copy, then run: p2 android pair"
echo "  2. p2 info · p2 list · p2 help"
