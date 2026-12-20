#!/usr/bin/env bash
set -euo pipefail
[[ $ANDROID_SERIAL == emulator-5554 && $GITHUB_ACTIONS == true ]]
[[ $(adb shell getprop ro.kernel.qemu) == 1 ]]
mkdir -p .tmp/results
adb install .tmp/emulator-fixture/fixture.apk
adb shell settings put secure show_ime_with_hard_keyboard 0
node bench/model.mjs
