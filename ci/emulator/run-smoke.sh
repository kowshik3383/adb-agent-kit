#!/usr/bin/env bash
set -euo pipefail
export ANDROID_SERIAL="${ANDROID_SERIAL:-emulator-5554}"
if [[ ! $ANDROID_SERIAL =~ ^emulator-[0-9]+$ ]]; then
  echo 'Refusing to run a CI fixture against a physical device' >&2
  exit 1
fi
trap 'status=$?; if (( status != 0 )); then
  mkdir -p .tmp
  timeout 8s adb -s "$ANDROID_SERIAL" exec-out screencap -p > .tmp/emulator-failure.png || rm -f .tmp/emulator-failure.png
fi' EXIT
if [[ ${EXPECTED_API:-} == 36 ]]; then
  timeout 90s adb -s "$ANDROID_SERIAL" shell am wait-for-broadcast-idle
fi
adb -s "$ANDROID_SERIAL" install .tmp/emulator-fixture/fixture.apk
before=$(adb forward --list)
if [[ ${EXPECTED_API:-} == 34 ]] && ! git diff --quiet HEAD^1 HEAD -- assets/adbk-server.jar ci/emulator/compare-settle.mjs src/device.js src/server.js; then
  mkdir -p .tmp/baseline
  git archive HEAD^1 src assets package.json | tar -x -C .tmp/baseline
  node ci/emulator/compare-settle.mjs
fi
adb -s "$ANDROID_SERIAL" shell am force-stop io.adbk.smoke
node ci/emulator/smoke.mjs
if [[ ${EXPECTED_API:-} == 34 ]]; then timeout 300s node ci/emulator/journey.mjs; fi
adb -s "$ANDROID_SERIAL" install .tmp/instrumentation.apk
node ci/emulator/instrumentation.mjs
adb -s "$ANDROID_SERIAL" uninstall io.adbk.instrumentation
test "$(adb forward --list)" = "$before"
if [[ ${EXPECTED_API:-} == 34 ]]; then bash ci/emulator/peer.sh; fi
if [[ ${EXPECTED_API:-} == 34 ]]; then timeout 150s node ci/emulator/recovery.mjs; fi
if [[ ${EXPECTED_API:-} == 34 ]]; then timeout 240s node ci/emulator/mcp-journey.mjs; fi
if [[ ${ENDURANCE:-} == true ]]; then
  node ci/emulator/endurance.mjs
elif [[ $EXPECTED_API == 34 ]]; then
  timeout 180s node ci/emulator/endurance.mjs --profile
fi
if [[ $EXPECTED_API == 34 ]]; then node ci/emulator/display.mjs; fi
test "$(adb forward --list)" = "$before"
