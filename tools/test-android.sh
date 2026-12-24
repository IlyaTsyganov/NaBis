#!/bin/bash
set -euo pipefail
export PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$ANDROID_HOME/build-tools/35.0.0:$PATH"
mkdir -p screens
if [[ "$1" == tv ]]; then
  image="system-images;android-36;android-tv;x86_64"
  profile="tv_1080p"
else
  image="system-images;android-30;default;x86_64"
  profile="pixel_4"
fi
sudo setfacl -m "u:$USER:rw" /dev/kvm
if [[ "$1" == tv && "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]]; then
  # API 36 requires a 7.2 GB userdata image even with a smaller partition
  # requested. This disposable Java-only job does not need any preloaded NDK.
  df -h "$RUNNER_TEMP"
  for ndk in "$ANDROID_HOME"/ndk/*; do
    if [[ -f "$ndk/source.properties" ]]; then
      sdkmanager --uninstall "ndk;$(basename "$ndk")" > "$RUNNER_TEMP/ndk.log"
    fi
  done
  df -h "$RUNNER_TEMP"
fi
sdkmanager --install 'build-tools;35.0.0' 'platforms;android-35' "$image" > "$RUNNER_TEMP/sdk.log" || { tail -c 1200 "$RUNNER_TEMP/sdk.log"; exit 1; }
export ANDROID_AVD_HOME="$RUNNER_TEMP/avd"
mkdir -p "$ANDROID_AVD_HOME"
echo no | avdmanager create avd --name test --package "$image" --device "$profile" --path "$ANDROID_AVD_HOME/test.avd"
test -f "$ANDROID_AVD_HOME/test.avd/config.ini"
sed -i '/^disk.dataPartition.size/d' "$ANDROID_AVD_HOME/test.avd/config.ini"
echo 'disk.dataPartition.size=1536M' >> "$ANDROID_AVD_HOME/test.avd/config.ini"
printf 'avd.ini.encoding=UTF-8\npath=%s/test.avd\ntarget=%s\n' "$ANDROID_AVD_HOME" "$(cut -d';' -f2 <<<"$image")" > "$ANDROID_AVD_HOME/test.ini"
emulator -list-avds | grep -x test
echo "Starting $profile"
# The TV image imports the test runner's ADB public key on first boot.
adb start-server
test -s "$HOME/.android/adbkey.pub"
emulator -avd test -no-window -no-boot-anim -no-audio -no-snapshot -gpu swiftshader -camera-back none -partition-size 1536 -no-metrics > "$RUNNER_TEMP/avd.log" 2>&1 &
emu=$!
trap 'tail -20 "$RUNNER_TEMP/avd.log"; timeout 5 adb logcat -d -s AndroidRuntime:E NaBis:E MediaPlayer:E | tail -40 || true; timeout 5 adb emu kill || true' EXIT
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
timeout 60 adb install --no-incremental -r dist/unsigned.apk
adb shell settings put global window_animation_scale 0
adb shell settings put global transition_animation_scale 0
adb shell settings put global animator_duration_scale 0
sleep 4
echo "Checking interface"
adb shell am start -W -n io.github.ilyatsyganov.nabis/.MainActivity
snap() {
  sleep 1.5
  for n in 1 2 3; do
    adb shell uiautomator dump "/sdcard/$1.xml" || true
    if adb exec-out cat "/sdcard/$1.xml" > "screens/$1.xml" && grep -q 'io.github.ilyatsyganov.nabis' "screens/$1.xml"; then break; fi
    sleep 1
  done
  adb exec-out screencap -p > "screens/$1.png"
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
# UIAutomator waits for the entire tree to be idle. A running position label
# deliberately never settles, so capture the live stage via the view hierarchy.
capture_stage() {
  sleep 1
  adb exec-out screencap -p > "screens/$1.png"
  adb shell dumpsys activity top | grep -F 'io.github.ilyatsyganov.nabis.Stage{' > "screens/$1.txt"
  cat "screens/$1.txt"
}
capture_stage playback
key DPAD_CENTER
key DPAD_RIGHT
capture_stage paused
key DPAD_LEFT
key DPAD_CENTER
capture_stage resumed
if cmp -s screens/paused.png screens/resumed.png; then echo 'Player did not change after seek and resume'; exit 1; fi
key BACK
snap returned
grep -q 'Спеть демо' screens/returned.xml
