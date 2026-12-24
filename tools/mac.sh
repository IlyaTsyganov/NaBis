#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
test "$(uname -sm)" = "Darwin arm64"
version=1.6.0
tmp="$(mktemp -d)"
volume="$tmp/volume"
app="$volume/NaBis.app"
res="$app/Contents/Resources"
runtime="$res/runtime"
mkdir -p "$res/app" "$app/Contents/MacOS" "$tmp/icon.iconset" dist
export UV_PYTHON_INSTALL_DIR="$tmp/toolchain"
export UV_PYTHON_BIN_DIR="$tmp/bin"
uv python install 3.12
cp -R "$tmp/toolchain"/cpython-3.12.*-macos-aarch64-none "$runtime"
py="$runtime/bin/python3.12"
site="$runtime/lib/python3.12/site-packages"
uv pip install --python "$py" --target "$site" --only-binary :all: -r requirements.txt
cp -R web *.py tools/smoke.py "$res/app/"
cp README.md "$res/"
for size in 16 32 128 256 512; do
  sips -z "$size" "$size" tools/icon.png --out "$tmp/icon.iconset/icon_${size}x${size}.png" >/dev/null
  n=$((2*size))
  sips -z "$n" "$n" tools/icon.png --out "$tmp/icon.iconset/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil -c icns "$tmp/icon.iconset" -o "$res/NaBis.icns"
cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleName</key><string>NaBis</string>
<key>CFBundleDisplayName</key><string>На бис</string>
<key>CFBundleIdentifier</key><string>io.github.ilyatsyganov.nabis</string>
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
ln -s /Applications "$volume/Applications"
dmg="$PWD/dist/NaBis-$version-macOS-arm64.dmg"
hdiutil create -quiet -volname 'На бис' -srcfolder "$volume" -format UDZO -fs HFS+ "$dmg"
hdiutil verify "$dmg"
hdiutil attach -nobrowse -readonly -mountpoint "$tmp/mounted" "$dmg"
trap 'hdiutil detach "$tmp/mounted"' EXIT
mounted="$tmp/mounted/NaBis.app/Contents/Resources"
cd "$tmp"
"$mounted/runtime/bin/python3.12" -E -s -B -X utf8 "$mounted/app/smoke.py"
NABIS_HOME="$tmp/test-home" "$tmp/mounted/NaBis.app/Contents/MacOS/NaBis" --self-test | tee "$tmp/ui.log"
grep -q NABIS_GUI_OK "$tmp/ui.log"
shasum -a 256 "$dmg"
