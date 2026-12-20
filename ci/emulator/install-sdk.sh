#!/usr/bin/env bash
# Retry provisioning only. Never retry a test or a device action.
set -euo pipefail
for attempt in 1 2 3; do
  if sdkmanager --install "$@"; then exit 0; fi
  if (( attempt == 3 )); then exit 1; fi
  echo "::warning::Android SDK install attempt $attempt failed. Retrying download."
  sleep "$((attempt * 5))"
done
