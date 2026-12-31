#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
test "$(uname -sm)" = "Darwin arm64"
version="$(cat VERSION)"
build=176
mode="${1:---dmg}"
case "$mode" in
  --app|--dmg|--bootstrap|--offline-app) ;;
  *) echo "Usage: bash tools/mac.sh [--app|--dmg|--bootstrap|--offline-app]" >&2; exit 2 ;;
esac
sidebar="${NABIS_SIDEBAR:-0}"
if [[ "$mode" == --offline-app || "$sidebar" == 1 ]]; then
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
if [[ "$sidebar" == 1 ]]; then
  [[ "$mode" == --offline-app || "$mode" == --dmg ]] || { echo 'Use --offline-app or --dmg for Sidebar' >&2; exit 2; }
  timing="${NABIS_TIMING_ASSETS:-$HOME/Library/Application Support/NaBis Sidebar/models}"
  export COPYFILE_DISABLE=1
  product="NaBis Sidebar"
  display="На бис · Панель"
  identifier="$identifier.sidebar"
  version="${NABIS_MAC_VERSION:-$version}"
  build="${NABIS_MAC_BUILD:-$build}"
  [[ "$build" =~ ^[0-9]+$ ]] || exit 2
fi
[[ "$version" =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]] || exit 2
app="$volume/$product.app"
res="$app/Contents/Resources"
runtime="$res/runtime"
mkdir -p "$res/app" "$app/Contents/MacOS" "$tmp/icon.iconset"
export CLANG_MODULE_CACHE_PATH="${CLANG_MODULE_CACHE_PATH:-$PWD/.work/swift-cache}"
if [[ "$sidebar" == 1 ]]; then
  # Keep node itself for yt-dlp. Drop developer tools, host-specific wrappers and caches.
  rsync -a --exclude='__pycache__' --exclude='*.pyc' --exclude='.DS_Store' \
    --exclude='/lib/python3.12/site-packages/bin/' --exclude='/lib/python3.12/site-packages/pip/' \
    --exclude='/bin/pip*' --exclude='nodejs_wheel/include/' --exclude='nodejs_wheel/lib/' \
    --exclude='nodejs_wheel/bin/npm' --exclude='nodejs_wheel/bin/npx' --exclude='nodejs_wheel/bin/corepack' \
    "$NABIS_PYTHON_ROOT/" "$runtime/"
  # uv may record its original absolute installation path in both files.
  dylib="$runtime/lib/libpython3.12.dylib"
  install_name_tool -id '@rpath/libpython3.12.dylib' "$dylib"
  codesign --force --sign - --timestamp=none "$dylib"
  "$runtime/bin/python3.12" -I -B - "$runtime" <<'PY'
from pathlib import Path
import runpy, sys
config = Path(sys.argv[1]) / 'lib/python3.12/_sysconfigdata__darwin_darwin.py'
if config.is_file():
    prefix = runpy.run_path(str(config))['build_time_vars']['prefix']
    if prefix.startswith('/Users/') or prefix.startswith('/private/'):
        config.write_text(config.read_text().replace(prefix, '/__nabis_runtime__') +
            '\nimport sys\nbuild_time_vars = {k: v.replace("/__nabis_runtime__", sys.prefix) '
            'if isinstance(v, str) else v for k, v in build_time_vars.items()}\n')
PY
elif [[ -n "${NABIS_PYTHON_ROOT:-}" ]]; then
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
printf '%s\n' "$version" > "$res/app/VERSION"
rm -f "$res/app/web/demo.mp3"
if [[ "$mode" == --bootstrap ]]; then
  # The first-run edition installs a private copy outside the signed bundle.
  mkdir -p "$res/setup/NabyTune-Karaoke" "$res/setup/tools"
  cp requirements.txt "$res/setup/"
  cp NabyTune-Karaoke/separate.py "$res/setup/NabyTune-Karaoke/"
  cp tools/{mac_models,mac_setup,benchmark_kim}.py "$res/setup/tools/"
else
  if [[ "$mode" == --offline-app || "$sidebar" == 1 ]]; then
    "$py" -I -B -c 'import av, certifi, ctranslate2, fastapi, faster_whisper, imageio_ffmpeg, nodejs_wheel, onnxruntime, psutil, python_multipart, qrcode, scipy, uvicorn, yt_dlp, ytmusicapi, langdetect, opencc, pypinyin, pykakasi, korean_romanizer'
    if [[ "$sidebar" == 1 ]]; then
      "$py" -I -B -c 'from shazamio import Shazam; import importlib.metadata as m; assert m.version("shazamio") == "0.9.0"'
    fi
    stage=(tools/mac_models.py "$res/app" --offline)
    if [[ "$sidebar" == 1 ]]; then
      stage+=(--timing-assets "$timing")
    fi
    "$py" -E -s -B "${stage[@]}"
  else
    "$py" -I -B -m pip install --disable-pip-version-check --only-binary=:all: --target "$site" -r requirements.txt
    export SSL_CERT_FILE="$site/certifi/cacert.pem"
    "$py" -E -s -B tools/mac_models.py "$res/app"
  fi
fi
if [[ "$sidebar" == 1 ]]; then
  cp tools/sidebar-notices.md "$res/THIRD-PARTY.md"
else
  cp README.md SONG_CHECKS.md "$res/"
fi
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
<key>CFBundleVersion</key><string>$build</string>
<key>LSMinimumSystemVersion</key><string>15.0</string>
<key>NSHighResolutionCapable</key><true/>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
<key>NSLocalNetworkUsageDescription</key><string>Подключение телефона и телевизора к домашнему караоке.</string>
</dict></plist>
PLIST
sources=(tools/mac.swift)
if [[ "$sidebar" == 1 ]]; then
  plutil -insert NaBisUpdateRepository -string "${NABIS_UPDATE_REPOSITORY:-IlyaTsyganov/NaBis}" "$app/Contents/Info.plist"
  plutil -insert NaBisUpdateKey -string "$(cat tools/sidebar-update.pub)" "$app/Contents/Info.plist"
  cp tools/mac.swift "$tmp/main.swift"
  sources=(-D NABIS_UPDATES "$tmp/main.swift" tools/mac_feed.swift tools/mac_update.swift)
fi
xcrun swiftc -O -framework AppKit -framework WebKit -target arm64-apple-macos15.0 "${sources[@]}" -o "$app/Contents/MacOS/NaBis"
codesign --force --sign - --timestamp=none "$app"
codesign --verify --strict "$app"
if [[ "$mode" == --dmg ]]; then
  ln -s /Applications "$volume/Applications"
  dmg="$tmp/NaBis-$version-macOS-arm64.dmg"
  if [[ "$sidebar" == 1 ]]; then
    cp tools/sidebar-install.txt "$volume/Установка · Install.txt"
  fi
  hdiutil create -quiet -volname "$display" -srcfolder "$volume" -format UDZO -fs HFS+ "$dmg"
  hdiutil verify "$dmg"
  hdiutil attach -nobrowse -readonly -mountpoint "$tmp/mounted" "$dmg"
  app="$tmp/mounted/$product.app"
  res="$app/Contents/Resources"
  codesign --verify --deep --strict "$app"
fi
if [[ "$mode" == --app || "$mode" == --dmg ]]; then
  py="$res/runtime/bin/python3.12"
  export SSL_CERT_FILE="$res/runtime/lib/python3.12/site-packages/certifi/cacert.pem"
  if [[ "$sidebar" == 1 ]]; then
    export NABIS_MODELS="$res/app/models"
    NABIS_TEST_PORT=$("$py" -I -B -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1])')
    export NABIS_TEST_PORT
  fi
  "$py" -E -s -B -X utf8 "$res/app/smoke.py"
  NABIS_HOME="$tmp/test-home" "$app/Contents/MacOS/NaBis" --self-test | tee "$tmp/ui.log"
  grep -q NABIS_GUI_OK "$tmp/ui.log"
  "$py" -I -B tools/benchmark_kim.py "$res/app" > "$PWD/.work/kim.json" 2> "$PWD/.work/kim-plan.log"
  cat "$PWD/.work/kim.json"
fi
if [[ "$mode" == --dmg ]]; then
  if [[ "$sidebar" == 1 && -n "${NABIS_UPDATE_KEY:-}" ]]; then
    xcrun swiftc -O tools/mac_sign.swift -o "$tmp/sign"
    "$tmp/sign" sign "$NABIS_UPDATE_KEY" tools/sidebar-update.pub "$dmg"
    mv "$dmg.sig" dist/
  fi
  mv "$dmg" dist/
  (cd dist && shasum -a 256 "$(basename "$dmg")" | tee "$(basename "$dmg").sha256")
else
  if [[ -e "dist/$product.app" ]]; then
    mv "dist/$product.app" "dist/$product-previous-$(date +%Y%m%d-%H%M%S).app"
  fi
  mv "$app" dist/
  codesign --verify --strict "dist/$product.app"
  echo "$PWD/dist/$product.app"
fi
