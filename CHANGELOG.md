# Changelog

All notable changes to `adb-agent-kit` are documented in this file.

## Version policy

During 0.x, use a minor version for breaking changes to public JS, MCP,
CLI or recording contracts. Use patch releases for compatible fixes.
Document migration steps here before tagging. Keep the client and bundled
server together. Change the protocol version for incompatible wire changes.
A published GitHub release triggers npm publication. Only publish a release
after explicit owner authorization and a green release commit.

## 0.3.0

- Added an opt-in instrumentation backend, local OCR and compact incremental snapshots.
- MCP hosts can set `ADBK_DISABLE_FILE_PATHS=1` to reject client paths.
  Keep trace files in a trusted directory with mode 0600 on Unix.
- Replay rejects ambiguous targets. Use a unique label or description.
  Recordings with typed values require input variables for replay.
- The Android 14 fixture completed 1,306 verified taps in an hour.
  Physical OEM compatibility and sub-150 ms p95 remain unverified.


- Canvas fixture readiness checks both the foreground package and expected OCR word. See the [0.3.0 draft](docs/release-candidate.md).

- Server settling checks accessibility events and the requested destination.
- Disconnected shell commands can report `COMMAND_OUTCOME_UNKNOWN`.
  Check device state before deciding whether to retry.
- Replay limits coordinate recovery to target selection. A changed
  snapshot reference raises `STALE_REF`. Request a new snapshot.
- CI records Node 24 source coverage and compares polling and event
  settling against the same delayed Android screen.

## 0.2.2

### Added
- **TypeScript declarations**: `types/index.d.ts` covering `Device`, `DevicePool`, `Metrics`, `runSteps`, `recordSteps`, `replaySteps`, and `createMcpServer`.
- **CLI & CI reporters**: `bin/adb-agent.js` (`adb-agent devices | info | run <flow.json>`) with `--json` and `--junit <out.xml>` output via `src/reporter.js`.
- **Linux/macOS server build**: `android-server/build.sh` matching `android-server/build.ps1`.
- **Parameterized replay & safe retries**: `replaySteps(..., { vars })` with `{{var}}` substitution, `STALE_REF` error code, and opt-in `retries` for non-mutating steps only.
- **Structured error codes**: `DEVICE_OFFLINE`, `DEVICE_UNAUTHORIZED`, `SERVER_UNAVAILABLE`, `TIMEOUT`, `COMMAND_FAILED`, `ELEMENT_NOT_FOUND`, `ELEMENT_STILL_PRESENT`, `AMBIGUOUS_SELECTOR`, `STALE_REF`.
- **Performance**: Per-session `resolve-activity` launch cache in `Device.launch()` and configurable MCP idle device cleanup (`ADBK_IDLE_TIMEOUT_MS`).
- **CI workflows**: Added `concurrency` + `npm pack --dry-run` validation to `test.yml` and added `emulator.yml` matrix for Android API 26/29/31/34/36.

### Fixed
- **On-device server reliability**: PID tracking and orphan process cleanup, `adb forward` cleanup on failure/close, `ADBK/1` protocol version enforcement, concurrent `ensure()` serialization, observable shell fallback on read-only operations, bounded reconnects, and no blind mutation retries.
- **Security**: URL scheme/control-char validation in `openUrl()`, strict integer validation in `key()`, protected system package safeguard in `clear()`, screenshot path validation, and typed-text redaction in `timings`.
- **Architecture**: `Device` constructor option validation (`backend`, `maxServerRestarts`, `serverRetryCooldownMs`).

## 0.2.1
- Initial release with persistent ADB shell, optional on-device UiAutomator server, MCP server, `DevicePool`, and self-healing replay.
