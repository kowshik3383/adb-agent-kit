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
    appium)
      appium --address 127.0.0.1 >.tmp/appium.log 2>&1 &
      pid=$!
      curl --retry 20 --retry-connrefused --retry-delay 1 -fsS http://127.0.0.1:4723/status
      echo
      ;;
    adb|kit|maestro) ;;
    *) exit 2 ;;
  esac
  adb shell pm clear io.adbk.smoke
  if ! node bench/fixture.mjs "$tool" "$ITERATIONS" | tee ".tmp/results/$tool.log"; then
    failed=1
  fi
  if [[ $tool == appium ]]; then
    kill "$pid"
    wait "$pid" || true
  fi
done
exit "$failed"
