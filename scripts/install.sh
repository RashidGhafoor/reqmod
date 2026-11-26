#!/usr/bin/env bash
# Installs ReqMod for the current user: app files, launcher, menu entry, icon.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DATA="${XDG_DATA_HOME:-$HOME/.local/share}"
APP="$DATA/reqmod/app"
NODE="$(command -v node)"

[ -n "$NODE" ] || { echo "node not found on PATH" >&2; exit 1; }
"$NODE" -e 'process.exit(+process.versions.node.split(".")[0] < 22 ? 1 : 0)' || { echo "Node 22+ required" >&2; exit 1; }

echo "Building UI…"
(cd "$ROOT" && npm run --silent build >/dev/null)

echo "Installing to $APP"
rm -rf "$APP.new"
mkdir -p "$APP.new/src" "$APP.new/ui"
cp -r "$ROOT/src/server" "$APP.new/src/"
cp -r "$ROOT/ui/dist" "$APP.new/ui/"
cp "$ROOT/package.json" "$ROOT/package-lock.json" "$APP.new/"
(cd "$APP.new" && npm ci --omit=dev --silent --no-audit --no-fund)
rm -rf "$APP" && mv "$APP.new" "$APP"

mkdir -p "$HOME/.local/bin"
cat > "$HOME/.local/bin/reqmod" <<SH
#!/bin/sh
exec "$NODE" "$APP/src/server/main.js" "\$@"
SH
chmod +x "$HOME/.local/bin/reqmod"

mkdir -p "$DATA/icons/hicolor/scalable/apps" "$DATA/applications"
cp "$ROOT/assets/reqmod.svg" "$DATA/icons/hicolor/scalable/apps/reqmod.svg"
cp "$ROOT/assets/reqmod-browser.svg" "$DATA/icons/hicolor/scalable/apps/reqmod-browser.svg"
sed "s|@BIN@|$HOME/.local/bin/reqmod|" "$ROOT/assets/reqmod-browser.desktop" > "$DATA/applications/reqmod-browser.desktop"
sed "s|@BIN@|$HOME/.local/bin/reqmod|" "$ROOT/assets/reqmod.desktop" > "$DATA/applications/reqmod.desktop"
update-desktop-database "$DATA/applications" 2>/dev/null || true
gtk-update-icon-cache -q "$DATA/icons/hicolor" 2>/dev/null || true

echo "Installed ($(du -sh "$APP" | cut -f1)). Open “ReqMod” from the app grid, or run: reqmod"
