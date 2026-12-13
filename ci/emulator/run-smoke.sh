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
node ci/emulator/smoke.mjs
test "$(adb forward --list)" = "$before"
