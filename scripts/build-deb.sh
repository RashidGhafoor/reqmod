#!/usr/bin/env bash
# Builds dist/reqmod_<version>_amd64.deb with its own Node runtime bundled.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VERSION="$(node -p "require('$ROOT/package.json').version")"
NODE_BIN="$(command -v node)"
"$NODE_BIN" -e 'process.exit(+process.versions.node.split(".")[0] < 22 ? 1 : 0)' || { echo "Node 22+ needed to bundle" >&2; exit 1; }

STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
PKG="$STAGE/reqmod_${VERSION}_amd64"
APP="$PKG/opt/reqmod/app"

echo "Building UI…"
(cd "$ROOT" && npm run --silent build >/dev/null)

echo "Staging files…"
mkdir -p "$APP/src" "$APP/ui" "$PKG/opt/reqmod/node/bin" "$PKG/usr/bin" "$PKG/DEBIAN" \
         "$PKG/usr/share/applications" "$PKG/usr/share/icons/hicolor/scalable/apps"
cp -r "$ROOT/src/server" "$APP/src/"
cp -r "$ROOT/ui/dist" "$APP/ui/"
cp "$ROOT/package.json" "$ROOT/package-lock.json" "$APP/"
(cd "$APP" && npm ci --omit=dev --silent --no-audit --no-fund)
cp "$NODE_BIN" "$PKG/opt/reqmod/node/bin/node"
strip "$PKG/opt/reqmod/node/bin/node" 2>/dev/null || true

cat > "$PKG/usr/bin/reqmod" <<'SH'
#!/bin/sh
exec /opt/reqmod/node/bin/node /opt/reqmod/app/src/server/main.js "$@"
SH
chmod 755 "$PKG/usr/bin/reqmod"

sed "s|@BIN@|/usr/bin/reqmod|" "$ROOT/assets/reqmod.desktop" > "$PKG/usr/share/applications/reqmod.desktop"
sed "s|@BIN@|/usr/bin/reqmod|" "$ROOT/assets/reqmod-browser.desktop" > "$PKG/usr/share/applications/reqmod-browser.desktop"
cp "$ROOT/assets/reqmod.svg" "$ROOT/assets/reqmod-browser.svg" "$PKG/usr/share/icons/hicolor/scalable/apps/"

SIZE_KB="$(du -sk "$PKG" | cut -f1)"
cat > "$PKG/DEBIAN/control" <<CTRL
Package: reqmod
Version: ${VERSION}
Section: devel
Priority: optional
Architecture: amd64
Depends: google-chrome-stable | google-chrome-beta | google-chrome-unstable, libnss3-tools
Installed-Size: ${SIZE_KB}
Maintainer: ReqMod <noreply@localhost>
Description: Inspect and modify web traffic in a separate Chrome
 ReqMod launches its own Chrome window and lets you inspect requests and
 change responses, request bodies, headers and status codes with rules.
 Nothing is attached to the browser: traffic goes through a local proxy
 trusted only by that Chrome. Includes its own Node.js runtime.
CTRL

cat > "$PKG/DEBIAN/postinst" <<'POST'
#!/bin/sh
set -e
command -v update-desktop-database >/dev/null && update-desktop-database -q /usr/share/applications || true
command -v gtk-update-icon-cache >/dev/null && gtk-update-icon-cache -q /usr/share/icons/hicolor || true
exit 0
POST
cp "$PKG/DEBIAN/postinst" "$PKG/DEBIAN/postrm"
chmod 755 "$PKG/DEBIAN/postinst" "$PKG/DEBIAN/postrm"

mkdir -p "$ROOT/dist"
OUT="$ROOT/dist/reqmod_${VERSION}_amd64.deb"
dpkg-deb --root-owner-group -Zxz --build "$PKG" "$OUT" >/dev/null
echo "Built $OUT ($(du -h "$OUT" | cut -f1))"

# Install notes next to the build
sed "s/@VERSION@/$VERSION/g" "$ROOT/assets/HOW TO INSTALL.txt" > "$ROOT/dist/HOW TO INSTALL.txt"
