#!/usr/bin/env bash
set -euo pipefail
[[ ${ANDROID_SERIAL:-} == emulator-5554 ]]
[[ $ITERATIONS =~ ^([1-9][0-9]?|100)$ ]]
mkdir -p .tmp/results
adb install .tmp/emulator-fixture/fixture.apk
adb shell wm size 1080x2400
adb shell wm density 420
adb shell settings put secure show_ime_with_hard_keyboard 0
read -ra drivers <<< "$TOOLS"
(( ${#drivers[@]} > 0 ))
failed=0
for tool in "${drivers[@]}"; do
  case "$tool" in
    adb|kit|maestro|appium) ;;
    *) exit 2 ;;
  esac
  adb shell pm clear io.adbk.smoke
  export ADBK_OBSERVATIONS=".tmp/$tool-observations.json"
  if ! python3 bench/resources.py "$tool" "$ITERATIONS" | tee ".tmp/results/$tool.log"; then
    failed=1
  fi
  if ! node bench/tokens.mjs "$tool" "$ADBK_OBSERVATIONS" | tee -a ".tmp/results/$tool.log"; then
    failed=1
  fi
done
exit "$failed"
