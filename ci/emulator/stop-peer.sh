# The caller starts this child and requests graceful shutdown with adb emu kill.
# Only reap the process started by the current shell, never a host-wide match.
reap_emulator_peer() {
  local pid="$1" grace="$2"
  if ! timeout "$grace" tail --pid="$pid" -s 0.1 -f /dev/null; then
    if kill -0 "$pid" 2>/dev/null; then
      echo "Peer did not exit within $grace, terminating child $pid" >&2
      kill -KILL "$pid" 2>/dev/null || true
    fi
  fi
  wait "$pid" 2>/dev/null || true
  if kill -0 "$pid" 2>/dev/null; then
    echo "Peer $pid still running" >&2
    return 1
  fi
}
