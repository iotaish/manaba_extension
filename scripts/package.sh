#!/bin/sh
set -e

SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
ROOT_DIR=$(cd "$SCRIPT_DIR/.." && pwd)
SOURCE_DIR="$ROOT_DIR/source_code"
DIST_DIR="$ROOT_DIR/dist"

VERSION=$(grep '"version"' "$SOURCE_DIR/manifest.json" | sed -E 's/.*"version": "([^"]+)".*/\1/')
VERSION_UNDERSCORE=$(echo "$VERSION" | tr '.' '_')

FIREFOX_ZIP="$DIST_DIR/manaba-extension_firefox_v${VERSION_UNDERSCORE}.zip"
CHROMIUM_DIR="$DIST_DIR/chromium"
CHROMIUM_ZIP="$DIST_DIR/v${VERSION_UNDERSCORE}.zip"
SOURCE_ZIP="$DIST_DIR/manaba-extension_source_v${VERSION_UNDERSCORE}.zip"

if [ -f "$ROOT_DIR/vendor/key2pdf/scripts/build.ts" ]; then
  sh "$SCRIPT_DIR/sync_key2pdf.sh"
fi

mkdir -p "$DIST_DIR"

echo "[Packager] Packaging Firefox AMO build v${VERSION} -> ${FIREFOX_ZIP}"
(cd "$SOURCE_DIR" && zip -FS -r "$FIREFOX_ZIP" . -x "background_sw.js" "*.DS_Store" "*__MACOSX*" "*.git*")

echo "[Packager] Preparing Chromium (Chrome / Edge) build v${VERSION} -> ${CHROMIUM_ZIP}"
rm -rf "$CHROMIUM_DIR"
mkdir -p "$CHROMIUM_DIR"
cp -R "$SOURCE_DIR/." "$CHROMIUM_DIR/"
deno run --allow-read --allow-write "$SCRIPT_DIR/store_manifest.js" \
  "$SOURCE_DIR/manifest.json" \
  "$CHROMIUM_DIR/manifest.json"
(cd "$CHROMIUM_DIR" && zip -FS -r "$CHROMIUM_ZIP" . -x "*.DS_Store" "*__MACOSX*" "*.git*")

echo "[Packager] Packaging AMO review source archive v${VERSION} -> ${SOURCE_ZIP}"
rm -f "$SOURCE_ZIP"
(
  cd "$ROOT_DIR"
  INCLUDE_PATHS="source_code vendor/key2pdf scripts tests converter deno.json README.md"
  for optional in PRIVACY.md docs; do
    if [ -e "$optional" ]; then
      INCLUDE_PATHS="$INCLUDE_PATHS $optional"
    fi
  done
  # shellcheck disable=SC2086
  zip -FS -r "$SOURCE_ZIP" $INCLUDE_PATHS \
    -x "*.DS_Store" "*__MACOSX*" "*.git*" "*/.git" "vendor/key2pdf/.git/*" "vendor/key2pdf/dist/*" "dist/*"
)

echo "[Packager] Created:"
ls -lh "$FIREFOX_ZIP" "$CHROMIUM_ZIP" "$SOURCE_ZIP"
