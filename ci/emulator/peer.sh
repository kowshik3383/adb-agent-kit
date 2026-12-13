#!/usr/bin/env bash
# Dedicated workflow only. The first emulator already has the fixture.
set -euo pipefail
[[ $ANDROID_SERIAL == emulator-5554 && $EXPECTED_API == 34 ]]
source ci/emulator/stop-peer.sh
peer=emulator-5556
sdk="${ANDROID_HOME:?}"
if adb devices | grep -q "^$peer"; then
  echo 'Peer serial is already occupied' >&2
  exit 1
fi
echo no | avdmanager create avd -n adbk-peer -k 'system-images;android-34;default;x86_64' -d pixel_6
"$sdk/emulator/emulator" -avd adbk-peer -port 5556 -no-snapshot -no-window -noaudio -no-boot-anim -gpu swiftshader_indirect -no-metrics -cores 2 -memory 2048 > .tmp/peer.log 2>&1 &
peer_pid=$!
cleanup() {
  if [[ $? != 0 ]]; then tail -80 .tmp/peer.log; fi
  timeout 10s adb -s "$peer" emu kill || true
  reap_emulator_peer "$peer_pid" 15s
  echo "Peer emulator stopped"
}
trap cleanup EXIT
timeout 240s adb -s "$peer" wait-for-device
timeout 240s adb -s "$peer" shell 'until [ "$(getprop sys.boot_completed)" = 1 ]; do sleep 1; done'
timeout 90s adb -s "$peer" shell am wait-for-broadcast-idle
adb -s "$peer" shell input keyevent KEYCODE_MENU
adb -s "$peer" install .tmp/emulator-fixture/fixture.apk
adb -s "$ANDROID_SERIAL" shell am force-stop io.adbk.smoke
before=$(adb forward --list)
timeout 180s node ci/emulator/peer.mjs
test "$(adb forward --list)" = "$before"
