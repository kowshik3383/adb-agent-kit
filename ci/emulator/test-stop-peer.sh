#!/usr/bin/env bash
set -euo pipefail
source ci/emulator/stop-peer.sh
# A child that remains alive after the graceful shutdown request.
sleep 30 &
pid=$!
reap_emulator_peer "$pid" 0.2s
if kill -0 "$pid" 2>/dev/null; then exit 1; fi
true &
pid=$!
reap_emulator_peer "$pid" 1s
if kill -0 "$pid" 2>/dev/null; then exit 1; fi
