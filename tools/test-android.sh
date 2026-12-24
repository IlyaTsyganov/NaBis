#!/bin/bash
set -euo pipefail
export PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$ANDROID_HOME/build-tools/35.0.0:$PATH"
mkdir -p screens
if [[ "$1" == tv ]]; then
  image="system-images;android-36;android-tv;x86_64"
  profile="tv_1080p"
else
  image="system-images;android-34;google_apis;x86_64"
  profile="pixel_4"
fi
sudo setfacl -m "u:$USER:rw" /dev/kvm
sdkmanager --install 'build-tools;35.0.0' 'platforms;android-35' "$image" > "$RUNNER_TEMP/sdk.log"
export ANDROID_AVD_HOME="$RUNNER_TEMP/avd"
mkdir -p "$ANDROID_AVD_HOME"
echo no | avdmanager create avd --name test --package "$image" --device "$profile" --path "$ANDROID_AVD_HOME/test.avd"
test -f "$ANDROID_AVD_HOME/test.avd/config.ini"
printf 'avd.ini.encoding=UTF-8\npath=%s/test.avd\ntarget=%s\n' "$ANDROID_AVD_HOME" "$(cut -d';' -f2 <<<"$image")" > "$ANDROID_AVD_HOME/test.ini"
emulator -list-avds | grep -x test
echo "Starting $profile"
emulator -avd test -no-window -no-boot-anim -no-audio -no-snapshot -gpu swiftshader -camera-back none > "$RUNNER_TEMP/avd.log" 2>&1 &
emu=$!
trap 'tail -20 "$RUNNER_TEMP/avd.log"; timeout 5 adb logcat -d -s AndroidRuntime:E | tail -40 || true; timeout 5 adb emu kill || true' EXIT
python3 tools/android.py
keytool -genkeypair -alias test -keystore "$RUNNER_TEMP/test.p12" -storepass testonly -keyalg RSA -validity 1 -dname CN=Test
apksigner sign --ks "$RUNNER_TEMP/test.p12" --ks-pass pass:testonly dist/unsigned.apk
for i in {1..100}; do
  kill -0 "$emu"
  if [[ "$(timeout 3 adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r' || true)" == 1 ]]; then break; fi
  sleep 2
done
echo "Verifying device"
timeout 6 adb shell input keyevent KEYCODE_WAKEUP
adb shell wm dismiss-keyguard
timeout 50 adb install -r dist/unsigned.apk
echo "Checking interface"
adb shell am start -W -n io.github.ilyatsyganov.nabis/.MainActivity
snap() {
  sleep .5
  adb exec-out screencap -p > "screens/$1.png"
  adb shell uiautomator dump /sdcard/view.xml >/dev/null
  adb exec-out cat /sdcard/view.xml > "screens/$1.xml"
  python3 -c 'import sys,xml.etree.ElementTree as ET; print([(e.get("text"),e.get("content-desc"),e.get("focused")) for e in ET.parse(sys.argv[1]).iter("node") if e.get("text") or e.get("content-desc")])' "screens/$1.xml"
}
key() { adb shell input keyevent "KEYCODE_$1"; sleep 0.3; }
snap home
grep -q 'Спеть демо' screens/home.xml
if [[ "$1" == tv ]]; then
  grep -q 'телевизоре' screens/home.xml
  key DPAD_DOWN
  key DPAD_DOWN
  snap focus
  key DPAD_CENTER
else
  coords=$(python3 -c 'import re, xml.etree.ElementTree as E; e=next(x for x in E.parse("screens/home.xml").iter("node") if x.get("text","").startswith("Спеть демо")); l,t,r,b=map(int,re.findall("[0-9]+",e.get("bounds"))); print((l+r)//2,(t+b)//2)')
  adb shell input tap $coords
fi
snap playback
grep -q 'Караоке · воспроизведение' screens/playback.xml
key DPAD_CENTER
key DPAD_RIGHT
snap paused
grep -q 'Караоке · пауза' screens/paused.xml
key DPAD_LEFT
key MEDIA_PLAY_PAUSE
snap resumed
grep -q 'Караоке · воспроизведение' screens/resumed.xml
key BACK
snap returned
grep -q 'Спеть демо' screens/returned.xml
