#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
test "$(uname -sm)" = "Darwin arm64"
version=1.6.0
mode="${1:---dmg}"
case "$mode" in
  --app|--dmg|--bootstrap|--offline-app) ;;
  *) echo "Usage: bash tools/mac.sh [--app|--dmg|--bootstrap|--offline-app]" >&2; exit 2 ;;
esac
if [[ "$mode" == --offline-app ]]; then
  : "${NABIS_PYTHON_ROOT:?set the directory of the preinstalled Python runtime}"
  : "${NABIS_SEPARATOR_ASSETS:?set the directory containing weights}"
fi
mkdir -p dist .work
tmp="$(mktemp -d "$PWD/.work/mac.XXXXXXXX")"
trap 'if [[ -d "$tmp/mounted" ]]; then hdiutil detach "$tmp/mounted" || exit 1; fi; rm -rf "$tmp"' EXIT
volume="$tmp/volume"
product=NaBis
display="На бис"
identifier=io.github.ilyatsyganov.nabis
if [[ "${NABIS_SIDEBAR:-0}" == 1 ]]; then
  [[ "$mode" == --offline-app ]] || { echo 'Use --offline-app for the sidebar preview' >&2; exit 2; }
  product="NaBis Sidebar"
  display="На бис · Панель"
  identifier="$identifier.sidebar"
fi
app="$volume/$product.app"
res="$app/Contents/Resources"
runtime="$res/runtime"
mkdir -p "$res/app" "$app/Contents/MacOS" "$tmp/icon.iconset"
export CLANG_MODULE_CACHE_PATH="${CLANG_MODULE_CACHE_PATH:-$PWD/.work/swift-cache}"
if [[ -n "${NABIS_PYTHON_ROOT:-}" ]]; then
  cp -R "$NABIS_PYTHON_ROOT" "$runtime"
else
  export UV_PYTHON_INSTALL_DIR="$tmp/toolchain"
  export UV_PYTHON_BIN_DIR="$tmp/bin"
  uv python install 3.12
  cp -R "$tmp/toolchain"/cpython-3.12.*-macos-aarch64-none "$runtime"
fi
py="$runtime/bin/python3.12"
site="$runtime/lib/python3.12/site-packages"
"$py" -I -B -c 'import platform,sys; assert sys.version_info[:2]==(3,12) and platform.machine()=="arm64"'
cp -R web *.py tools/smoke.py "$res/app/"
rm -f "$res/app/web/demo.mp3"
if [[ "$mode" == --bootstrap ]]; then
  # The first-run edition installs a private copy outside the signed bundle.
  mkdir -p "$res/setup/NabyTune-Karaoke" "$res/setup/tools"
  cp requirements.txt "$res/setup/"
  cp NabyTune-Karaoke/separate.py "$res/setup/NabyTune-Karaoke/"
  cp tools/{mac_models,mac_setup,benchmark_kim}.py "$res/setup/tools/"
else
  if [[ "$mode" == --offline-app ]]; then
    "$py" -I -B -c 'import av, certifi, ctranslate2, fastapi, faster_whisper, imageio_ffmpeg, nodejs_wheel, onnxruntime, psutil, python_multipart, qrcode, scipy, uvicorn, yt_dlp, ytmusicapi, langdetect, opencc, pypinyin, pykakasi, korean_romanizer'
    "$py" -E -s -B tools/mac_models.py "$res/app" --offline
  else
    "$py" -I -B -m pip install --disable-pip-version-check --only-binary=:all: --target "$site" -r requirements.txt
    export SSL_CERT_FILE="$site/certifi/cacert.pem"
    "$py" -E -s -B tools/mac_models.py "$res/app"
  fi
fi
cp README.md SONG_CHECKS.md "$res/"
for size in 16 32 128 256 512; do
  sips -z "$size" "$size" tools/icon.png --out "$tmp/icon.iconset/icon_${size}x${size}.png" >/dev/null
  n=$((2*size))
  sips -z "$n" "$n" tools/icon.png --out "$tmp/icon.iconset/icon_${size}x${size}@2x.png" >/dev/null
done
if ! iconutil -c icns "$tmp/icon.iconset" -o "$res/NaBis.icns" 2>"$tmp/icon.log"; then
  # Some command-line-only installations cannot reach the IconServices daemon.
  # Package the already sized PNGs verbatim as standard ICNS chunks.
  "$py" -I -B - "$tmp/icon.iconset" "$res/NaBis.icns" <<'ICNS'
from pathlib import Path
import struct, sys
def chunk(tag, data):
    return struct.pack(">4sI", tag.encode(), 8 + len(data)) + data
icons = []
for logical, normal, retina in [(16,"icp4","ic11"), (32,"icp5","ic12"), (128,"ic07","ic13"),
                                (256,"ic08","ic14"), (512,"ic09","ic10")]:
    for tag, factor in [(normal,""), (retina,"@2x")]:
        png = Path(sys.argv[1], f"icon_{logical}x{logical}{factor}.png").read_bytes()
        icons.append(chunk(tag, png))
Path(sys.argv[2]).write_bytes(chunk("icns", b"".join(icons)))
ICNS
fi
cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleName</key><string>$product</string>
<key>CFBundleDisplayName</key><string>$display</string>
<key>CFBundleIdentifier</key><string>$identifier</string>
<key>CFBundleExecutable</key><string>NaBis</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleIconFile</key><string>NaBis</string>
<key>CFBundleShortVersionString</key><string>$version</string>
<key>CFBundleVersion</key><string>160</string>
<key>LSMinimumSystemVersion</key><string>15.0</string>
<key>NSHighResolutionCapable</key><true/>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
<key>NSLocalNetworkUsageDescription</key><string>Подключение телефона и телевизора к домашнему караоке.</string>
</dict></plist>
PLIST
xcrun swiftc -O -framework AppKit -framework WebKit -target arm64-apple-macos15.0 tools/mac.swift -o "$app/Contents/MacOS/NaBis"
codesign --force --sign - --timestamp=none "$app"
codesign --verify --strict "$app"
if [[ "$mode" == --dmg ]]; then
  ln -s /Applications "$volume/Applications"
  dmg="$tmp/NaBis-$version-macOS-arm64.dmg"
  hdiutil create -quiet -volname 'На бис' -srcfolder "$volume" -format UDZO -fs HFS+ "$dmg"
  hdiutil verify "$dmg"
  hdiutil attach -nobrowse -readonly -mountpoint "$tmp/mounted" "$dmg"
  app="$tmp/mounted/NaBis.app"
  res="$app/Contents/Resources"
fi
if [[ "$mode" == --app || "$mode" == --dmg ]]; then
  py="$res/runtime/bin/python3.12"
  export SSL_CERT_FILE="$res/runtime/lib/python3.12/site-packages/certifi/cacert.pem"
  "$py" -E -s -B -X utf8 "$res/app/smoke.py"
  NABIS_HOME="$tmp/test-home" "$app/Contents/MacOS/NaBis" --self-test | tee "$tmp/ui.log"
  grep -q NABIS_GUI_OK "$tmp/ui.log"
  "$py" -I -B tools/benchmark_kim.py "$res/app" > "$PWD/.work/kim.json" 2> "$PWD/.work/kim-plan.log"
  cat "$PWD/.work/kim.json"
fi
if [[ "$mode" == --dmg ]]; then
  mv "$dmg" dist/
  shasum -a 256 "dist/$(basename "$dmg")"
else
  if [[ -e "dist/$product.app" ]]; then
    mv "dist/$product.app" "dist/$product-previous-$(date +%Y%m%d-%H%M%S).app"
  fi
  mv "$app" dist/
  codesign --verify --strict "dist/$product.app"
  echo "$PWD/dist/$product.app"
fi
