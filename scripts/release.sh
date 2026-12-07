#!/bin/bash
# Builds Unsleeved.app (Release) and a disk image with a SHA-256 checksum.
#
# Usage: scripts/release.sh [--icon] [path/to/codes.sqlite]
#
#   --icon        Re-render Resources/AppIcon.icns first. This runs the Debug app (the icon renderer is
#                 Debug-only) and needs a logged-in desktop session. The icon is tracked in git, so
#                 without this flag it is left alone.
#   codes.sqlite  Bundle this code index inside the app (optional).
#
# Optional signing, off unless set:
#   CODESIGN_IDENTITY  e.g. "Developer ID Application: Name (TEAMID)". Signs the app and the disk image.
#   NOTARY_PROFILE     a notarytool keychain profile name. Notarises and staples the disk image
#                      (needs CODESIGN_IDENTITY).
#
# Output: build/Unsleeved.dmg and build/Unsleeved.dmg.sha256
set -euo pipefail
cd "$(dirname "$0")/.."

ICON=0
INDEX=""
for arg in "$@"; do
  case "$arg" in
    --icon) ICON=1 ;;
    -*) echo "Unknown option: $arg" >&2; exit 2 ;;
    *) INDEX="$arg" ;;
  esac
done
if [[ -n "$INDEX" && ! -f "$INDEX" ]]; then echo "Index not found: $INDEX" >&2; exit 2; fi
if [[ -n "${NOTARY_PROFILE:-}" && -z "${CODESIGN_IDENTITY:-}" ]]; then
  echo "NOTARY_PROFILE needs CODESIGN_IDENTITY too." >&2; exit 2
fi

VERSION=$(awk '/MARKETING_VERSION:/ {print $2; exit}' project.yml)
if [[ -z "$VERSION" ]]; then echo "Could not read MARKETING_VERSION from project.yml." >&2; exit 1; fi
echo "Unsleeved $VERSION"

mkdir -p Resources build
# Temporary files this script makes; the finished dmg and checksum stay in build/. The icon build
# has its own derived-data folder, so a contributor's build/dd-debug (CONTRIBUTING) is never touched.
trap 'rm -rf build/dmg build/icon build/AppIcon.iconset build/dd-icon' EXIT

if [[ $ICON == 1 ]]; then
  echo "Rendering the icon from the Debug app..."
  xcodegen generate >/dev/null
  xcodebuild -project Unsleeved.xcodeproj -scheme Unsleeved -configuration Debug -derivedDataPath build/dd-icon build -quiet
  rm -rf build/icon
  build/dd-icon/Build/Products/Debug/Unsleeved.app/Contents/MacOS/Unsleeved --snapshot build/icon --icon >/dev/null
  [[ -f build/icon/icon-1024.png ]] || { echo "The Debug app did not write build/icon/icon-1024.png." >&2; exit 1; }
  ICONSET=build/AppIcon.iconset; rm -rf "$ICONSET"; mkdir -p "$ICONSET"
  for s in 16 32 128 256 512; do
    sips -z $s $s build/icon/icon-1024.png --out "$ICONSET/icon_${s}x${s}.png" >/dev/null
    sips -z $((s*2)) $((s*2)) build/icon/icon-1024.png --out "$ICONSET/icon_${s}x${s}@2x.png" >/dev/null
  done
  iconutil -c icns "$ICONSET" -o Resources/AppIcon.icns
  echo "Wrote Resources/AppIcon.icns (tracked in git: commit it if it changed)."
fi

# The index is gitignored, so copying it here never dirties the work tree.
if [[ -n "$INDEX" ]]; then cp "$INDEX" Resources/codes.sqlite; fi

xcodegen generate >/dev/null
xcodebuild -project Unsleeved.xcodeproj -scheme Unsleeved -configuration Release -derivedDataPath build/dd build -quiet
APP=build/dd/Build/Products/Release/Unsleeved.app
[[ -d "$APP" ]] || { echo "Build finished but $APP is missing." >&2; exit 1; }

if [[ -n "${CODESIGN_IDENTITY:-}" ]]; then
  echo "Signing the app..."
  codesign --force --deep --options runtime --timestamp --sign "$CODESIGN_IDENTITY" "$APP"
  codesign --verify --deep --strict "$APP"
fi

DMG=build/Unsleeved.dmg
rm -f "$DMG" "$DMG.sha256"
STAGE=build/dmg; rm -rf "$STAGE"; mkdir -p "$STAGE"
cp -R "$APP" "$STAGE/"
ln -s /Applications "$STAGE/Applications"
hdiutil create -volname Unsleeved -srcfolder "$STAGE" -ov -format UDZO "$DMG" >/dev/null

if [[ -n "${CODESIGN_IDENTITY:-}" ]]; then
  codesign --force --timestamp --sign "$CODESIGN_IDENTITY" "$DMG"
fi
if [[ -n "${NOTARY_PROFILE:-}" ]]; then
  echo "Notarising (this can take a few minutes)..."
  xcrun notarytool submit "$DMG" --keychain-profile "$NOTARY_PROFILE" --wait
  xcrun stapler staple "$DMG"
fi

# Checksum file uses the bare file name so `shasum -c` works next to the download.
(cd build && shasum -a 256 Unsleeved.dmg > Unsleeved.dmg.sha256)
echo "Built $DMG"
cat "$DMG.sha256"
