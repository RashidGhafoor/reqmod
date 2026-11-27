#!/usr/bin/env bash
# Builds dist/ReqMod-<version>-mac.zip: a universal ReqMod.app (Apple Silicon + Intel)
# with Node bundled for both. Unsigned: first launch needs right-click → Open.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VERSION="$(node -p "require('$ROOT/package.json').version")"
NODE_V="$(node -p 'process.version')"           # bundle the same Node we test with
CACHE="${XDG_CACHE_HOME:-$HOME/.cache}/reqmod-build"
mkdir -p "$CACHE"

fetch_node() {   # $1 = arm64 | x64  → prints path to the extracted node binary
    local arch="$1" name="node-${NODE_V}-darwin-$1"
    local tgz="$CACHE/$name.tar.gz"
    if [ ! -f "$CACHE/$name/bin/node" ]; then
        [ -f "$CACHE/SHASUMS256-$NODE_V.txt" ] || curl -fsSL "https://nodejs.org/dist/$NODE_V/SHASUMS256.txt" -o "$CACHE/SHASUMS256-$NODE_V.txt"
        [ -f "$tgz" ] || curl -fsSL "https://nodejs.org/dist/$NODE_V/$name.tar.gz" -o "$tgz"
        (cd "$CACHE" && grep " $name.tar.gz\$" "SHASUMS256-$NODE_V.txt" | sha256sum -c - >/dev/null) || { echo "checksum mismatch for $name" >&2; exit 1; }
        tar -xzf "$tgz" -C "$CACHE" "$name/bin/node"
    fi
    echo "$CACHE/$name/bin/node"
}

echo "Fetching Node $NODE_V for macOS…"
NODE_ARM="$(fetch_node arm64)"
NODE_X64="$(fetch_node x64)"

echo "Building UI…"
(cd "$ROOT" && npm run --silent build >/dev/null)

STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
APPDIR="$STAGE/ReqMod.app/Contents"
RES="$APPDIR/Resources"
mkdir -p "$APPDIR/MacOS" "$RES/app/src" "$RES/app/ui" "$RES/node"
cp -r "$ROOT/src/server" "$RES/app/src/"
cp -r "$ROOT/ui/dist" "$RES/app/ui/"
cp "$ROOT/package.json" "$ROOT/package-lock.json" "$RES/app/"
(cd "$RES/app" && npm ci --omit=dev --silent --no-audit --no-fund)
cp "$NODE_ARM" "$RES/node/node-arm64"
cp "$NODE_X64" "$RES/node/node-x64"

cat > "$APPDIR/MacOS/ReqMod" <<'SH'
#!/bin/sh
# Starts ReqMod in the background with the bundled Node for this Mac's chip,
# then exits at once so macOS doesn't wait on it ("not responding").
# Opening the app again just focuses the running ReqMod window.
HERE="$(cd "$(dirname "$0")/../Resources" && pwd)"
case "$(uname -m)" in arm64) NODE="$HERE/node/node-arm64" ;; *) NODE="$HERE/node/node-x64" ;; esac
LOGDIR="$HOME/.local/share/reqmod/logs"
mkdir -p "$LOGDIR"
echo "--- $(date) launch ($(uname -m), macOS $(sw_vers -productVersion 2>/dev/null))" >> "$LOGDIR/launcher.log"
nohup "$NODE" "$HERE/app/src/server/main.js" "$@" >> "$LOGDIR/launcher.log" 2>&1 < /dev/null &
exit 0
SH
chmod 755 "$APPDIR/MacOS/ReqMod" "$RES/node/node-arm64" "$RES/node/node-x64"

cat > "$APPDIR/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>ReqMod</string>
  <key>CFBundleDisplayName</key><string>ReqMod</string>
  <key>CFBundleIdentifier</key><string>local.reqmod.app</string>
  <key>CFBundleVersion</key><string>${VERSION}</string>
  <key>CFBundleShortVersionString</key><string>${VERSION}</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleExecutable</key><string>ReqMod</string>
  <key>CFBundleIconFile</key><string>reqmod</string>
  <key>LSMinimumSystemVersion</key><string>11.0</string>
  <key>LSUIElement</key><true/>
  <key>NSHighResolutionCapable</key><true/>
</dict></plist>
PLIST

echo "Making icon…"
python3 - "$ROOT/assets/reqmod.svg" "$RES/reqmod.icns" <<'PY'
import struct, subprocess, sys
svg, out = sys.argv[1], sys.argv[2]
chunks = b''
for kind, size in [(b'ic07', 128), (b'ic08', 256), (b'ic09', 512), (b'ic10', 1024)]:
    png = subprocess.run(['rsvg-convert', '-w', str(size), '-h', str(size), svg], check=True, capture_output=True).stdout
    chunks += kind + struct.pack('>I', len(png) + 8) + png
open(out, 'wb').write(b'icns' + struct.pack('>I', len(chunks) + 8) + chunks)
PY

mkdir -p "$ROOT/dist"
OUT="$ROOT/dist/ReqMod-${VERSION}-mac.zip"
rm -f "$OUT"
(cd "$STAGE" && zip -qry "$OUT" ReqMod.app)
echo "Built $OUT ($(du -h "$OUT" | cut -f1))"

# Install notes next to the build
sed "s/@VERSION@/$VERSION/g" "$ROOT/assets/HOW TO INSTALL.txt" > "$ROOT/dist/HOW TO INSTALL.txt"
