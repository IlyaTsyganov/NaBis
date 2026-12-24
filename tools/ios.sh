#!/bin/bash
set -euo pipefail
tmp="$RUNNER_TEMP/nabis"
mkdir -p "$tmp/Payload" dist
xcodebuild -version
build() {
  xcodebuild -project ios/NaBis.xcodeproj -target NaBis -configuration Release -sdk "$1" -quiet \
    CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO ARCHS=arm64 ONLY_ACTIVE_ARCH=YES \
    CONFIGURATION_BUILD_DIR="$tmp/$2" build
  plutil -lint "$tmp/$2/NaBis.app/Info.plist"
  test -s "$tmp/$2/NaBis.app/demo.mp3"
  test -s "$tmp/$2/NaBis.app/demo.lrc"
}
build iphoneos phone
ipa="$PWD/dist/NaBis-1.6.0-iPhone-15-Pro-Max-unsigned.ipa"
ditto "$tmp/phone/NaBis.app" "$tmp/Payload/NaBis.app"
ditto -c -k --keepParent "$tmp/Payload" "$ipa"
unzip -tq "$ipa"
shasum -a 256 "$ipa"

xcrun simctl list runtimes
runtime=$(xcrun simctl list runtimes -j | python3 -c 'import json,sys; print(next(r["identifier"] for r in reversed(json.load(sys.stdin)["runtimes"]) if r["isAvailable"] and "iOS" in r["identifier"] and int(r["version"].split(".")[0])>=17))')
id=$(xcrun simctl create "NaBis QA" com.apple.CoreSimulator.SimDeviceType.iPhone-15-Pro-Max "$runtime")
trap 'xcrun simctl shutdown "$id" || true' EXIT
xcrun simctl boot "$id"
build iphonesimulator sim
codesign --force --sign - --timestamp=none "$tmp/sim/NaBis.app"
xcrun simctl bootstatus "$id" -b
xcrun simctl install "$id" "$tmp/sim/NaBis.app"
bundle=io.github.ilyatsyganov.nabis
check_screen() {
  name="$1"
  expected="$2"
  shift 2
  xcrun simctl launch "$id" "$bundle" "$@"
  sleep 6
  xcrun simctl io "$id" screenshot "$tmp/$name.png"
  sips -Z 900 "$tmp/$name.png" --out "dist/$name.png"
  sips -g pixelHeight -g pixelWidth "$tmp/$name.png"
  xcrun simctl terminate "$id" "$bundle"
  sips -g pixelWidth "$tmp/$name.png" | grep -q "pixelWidth: $expected"
}
check_screen library 1290
check_screen portrait 1290 --demo-test
check_screen landscape 2796 --demo-test --landscape-test
