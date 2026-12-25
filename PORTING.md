# Rust host migration • approval draft

Baseline [main at 514a3de](https://github.com/kowshik3383/adb-agent-kit/tree/514a3de984615fc8843f9a2620c5cf1eed0e8846) · 514a3de984615fc8843f9a2620c5cf1eed0e8846 · Node 0.3.0

Only this plan changes on `port/rust-host`. All 162 baseline files appear once below (81 port, 61 keep, 19 replace, 1 delete). **Port** moves behavior and assertions into Rust. **Keep** retains the asset, source or historical evidence. **Replace** changes the mechanism while carrying its obligations forward. **Delete** retires obsolete tooling only after parity. Every original stays available throughout comparison.

## Proposed sequence

Use a Cargo workspace with crates/core (adb-agent-kit), crates/cli (adb-agent) and crates/mcp (adb-agent-mcp). Put nonshipping benchmark and CI binaries under workspace examples with shared test support. Use Tokio for I/O and deadlines, serde for data, thiserror for typed failures and clap with explicit compatibility handling for parsing and exits.

1. Capture Node reference outputs and transcripts at the pinned revision. Port mock-adb first. Use loopback ephemeral ports, deterministic clocks where possible, split packets, delayed replies, malformed frames and connection loss. Run identical scenarios against both implementations using fresh server state. Compare bytes, JSON field presence and types, errors, action counts and cleanup. Normalize only nondeterministic IDs, ports, paths and timings.
2. Port protocol and shell, then locking and server lifecycle. Default to TCP 127.0.0.1:5037 with ANDROID_ADB_SERVER_ADDRESS and ANDROID_ADB_SERVER_PORT. Preserve serial selection, two forwarding statuses, norebind, shell v2 raw streams and exit frames, serialized persistent sessions and sync push with shell base64 fallback. No per-action adb subprocess. Embed the unchanged JAR using `include_bytes!`, hash and transfer those bytes. Verify ADBK/1, token line and READY before commands. Test failed authentication, ownership loss, restart budgets and disposal.
3. Port UI parsing, device, OCR and steps. Compare exact snapshot text, selector precedence, ambiguous matches, Unicode offsets, revision splices, diffs, destination waits and stale references. Keep STALE_REF and AMBIGUOUS_SELECTOR distinct. After possible dispatch, a lost acknowledgement must yield COMMAND_OUTCOME_UNKNOWN where applicable. Never resend an uncertain mutation, including via backend fallback, coordinate healing or reconnect. Assert the fake peer received one action even when a later wait fails.
4. Port privacy, metrics, recording/replay, reports, platform and pool. Round-trip existing recordings both ways. Preserve variable substitution, coordinate opt-in and redaction. Test exclusive 0600 sibling writes, regular-file checks, atomic rename, failure cleanup and symlink refusal. Check trace append separately for no-follow, nonblocking, private mode and link count. Include platform-specific tests.
5. Port CLI and MCP. Compare devices, info, run, -h/--help, --serial, --json, --junit and --allow-coordinates, including invalid input, streams and exit codes. Snapshot initialize, tools/list and tools/call for list_devices, snapshot, act, screenshot, device_info, controls, record and replay. Compare complete schemas, ordering, filtered observation mode, error evidence and JSON-RPC-only stdout. Use rmcp only if it preserves negotiation, framing and responses. Otherwise implement the existing stdio contract directly with Tokio and serde.
6. Port benchmark runners, scoring, emulator probes and verification scripts. Run offline fixtures first. Separately verify emulator, instrumentation, recovery, endurance, multi-device and physical-device scenarios where available. Keep historical measurements separate from new results.
7. After parity, update README, live docs, CI and packaging last. Test clean installs of both binaries without Node or a source checkout, including embedded JAR deployment. Check Cargo package contents because a relative path outside the core crate may disappear when packaged. Retire JS only after passing comparisons and retaining reusable golden fixtures.

**Every module** ships with all corresponding tests in the same step. Run `cargo fmt --all`, `cargo clippy --workspace --all-targets -- -D warnings` and `cargo test --workspace` after each step. Record results and unresolved checks before proceeding. Keep Node tests running during migration. A representative case in the inventory identifies a suite, never limits its coverage.

**Environment contract** covers ADBK_BACKEND, ADBK_IDLE_TIMEOUT_MS, ADBK_OBSERVE_ONLY, ADBK_OCR, ADBK_TRACE, ADBK_REPLAY_VARS, ADBK_DISABLE_FILE_PATHS and benchmark ADBK_OBSERVATIONS. Compare unset, explicit and invalid values. With ADBK_DISABLE_FILE_PATHS=1 reject top-level paths and nested step paths including recording.steps before device dispatch.

**Approval decision** — proposed distribution is a Rust API and native binaries. Existing npm imports, TypeScript consumers and npx launch commands would require migration. A compatibility binding or launcher would be separate scope. Preserve published package history. No Rust builds, device checks, release or parity results are claimed at planning time.

## .github

| Source | Decision | Destination or reason |
|---|---|---|
| `.github/workflows/benchmark.yml` | replace | Invoke Rust measurements and retain artifacts |
| `.github/workflows/emulator.yml` | replace | Run Rust probes on the Android matrix |
| `.github/workflows/publish.yml` | replace | Build and verify native releases instead of npm publication |
| `.github/workflows/test.yml` | replace | Run workspace checks and platform matrix |

## Project documents and ignores

| Source | Decision | Destination or reason |
|---|---|---|
| `.gitignore` | replace | Add Cargo target ignores and retain local artifact exclusions |
| `AGENT_HANDOFF_AND_STATUS.md` | keep | Retain project history and refresh migration status last |
| `CHANGELOG.md` | keep | Preserve version history |
| `LAUNCH_POSTS.md` | keep | Archive original launch copy |
| `LICENSE` | keep | Preserve MIT terms |
| `README.md` | replace | Document native install, API and command examples last |
| `ROADMAP.md` | keep | Preserve outstanding work and update milestones last |
| `SECURITY.md` | keep | Preserve disclosure policy and update supported versions last |

## android-server

| Source | Decision | Destination or reason |
|---|---|---|
| `android-server/build.ps1` | keep | Retain Android build entry point for the existing device artifact |
| `android-server/build.sh` | keep | Retain Android build entry point for the existing device artifact |
| `android-server/instrumentation/AndroidManifest.xml` | keep | Retain Android instrumentation registration |
| `android-server/instrumentation/InstrumentationServer.java` | keep | Retain Android Java source or compile-time API for device builds |
| `android-server/instrumentation/build.sh` | keep | Retain Android build entry point for the existing device artifact |
| `android-server/src/android/test/RepetitiveTest.java` | keep | Retain Android Java source or compile-time API for device builds |
| `android-server/src/com/adbk/Server.java` | keep | Retain Android Java source or compile-time API for device builds |
| `android-server/src/com/adbk/ServerCore.java` | keep | Retain Android Java source or compile-time API for device builds |
| `android-server/stubs/com/android/uiautomator/core/UiDevice.java` | keep | Retain Android Java source or compile-time API for device builds |
| `android-server/stubs/com/android/uiautomator/testrunner/UiAutomatorTestCase.java` | keep | Retain Android Java source or compile-time API for device builds |

## assets

| Source | Decision | Destination or reason |
|---|---|---|
| `assets/adbk-server.jar` | keep | Embed unchanged DEX archive in core. SHA-256 1014c2c294764bd30ebb0cc820719f81b89a97fe98f15e7334a7d22cee5a140d |

## bench

| Source | Decision | Destination or reason |
|---|---|---|
| `bench/API34.md` | keep | Retain methodology and historical context, refresh live commands last |
| `bench/INTERACTIVE.md` | keep | Retain methodology and historical context, refresh live commands last |
| `bench/MATCHED.md` | keep | Retain methodology and historical context, refresh live commands last |
| `bench/README.md` | keep | Retain methodology and historical context, refresh live commands last |
| `bench/agent-tasks.mjs` | port | Rust example — Reproduce task pairs and scoring rules |
| `bench/bench-after.json` | keep | Preserve original benchmark evidence for comparison |
| `bench/bench-before.json` | keep | Preserve original benchmark evidence for comparison |
| `bench/bench.js` | port | Rust example — Preserve backend samples and output options |
| `bench/fixture.mjs` | port | Rust example — Collect equivalent fixture observations |
| `bench/interactive.mjs` | port | Rust example — Keep guarded choices and repetition limits |
| `bench/investigation.md` | keep | Retain methodology and historical context, refresh live commands last |
| `bench/journey.mjs` | port | Rust example — Preserve matched workflow steps |
| `bench/model.mjs` | port | Rust example — Preserve model trials and action schema using mocked responses in tests |
| `bench/parser.mjs` | port | Rust example — Reproduce warm parser timing and revision metadata |
| `bench/repeated.mjs` | port | Rust example — Repeat hierarchy measurements |
| `bench/resources.py` | replace | Preserve Python sampling and invoke the Rust fixture instead of node bench/fixture.mjs |
| `bench/results/api34/49054468058.json` | keep | Preserve original benchmark evidence for comparison |
| `bench/results/api34/49054474177.json` | keep | Preserve original benchmark evidence for comparison |
| `bench/results/api34/49054480496.json` | keep | Preserve original benchmark evidence for comparison |
| `bench/results/api34/49054487200.json` | keep | Preserve original benchmark evidence for comparison |
| `bench/results/api34/49054493687.json` | keep | Preserve original benchmark evidence for comparison |
| `bench/results/api34/49054499402.json` | keep | Preserve original benchmark evidence for comparison |
| `bench/results/api34/49054505129.json` | keep | Preserve original benchmark evidence for comparison |
| `bench/results/api34/49054511656.json` | keep | Preserve original benchmark evidence for comparison |
| `bench/results/api34/49054517557.json` | keep | Preserve original benchmark evidence for comparison |
| `bench/results/api34/49054523650.json` | keep | Preserve original benchmark evidence for comparison |
| `bench/results/matched/50648381472.json` | keep | Preserve original benchmark evidence for comparison |
| `bench/results/matched/50648388003.json` | keep | Preserve original benchmark evidence for comparison |
| `bench/results/matched/50648393477.json` | keep | Preserve original benchmark evidence for comparison |
| `bench/results/matched/benchmark.csv` | keep | Preserve original benchmark evidence for comparison |
| `bench/results/matched/benchmark.png` | keep | Preserve original benchmark evidence for comparison |
| `bench/results/matched/endurance.jsonl` | keep | Preserve original benchmark evidence for comparison |
| `bench/results/parser-after.json` | keep | Preserve original benchmark evidence for comparison |
| `bench/results/parser-before.json` | keep | Preserve original benchmark evidence for comparison |
| `bench/results/settle-api34.json` | keep | Preserve original benchmark evidence for comparison |
| `bench/results/summary.json` | keep | Preserve original benchmark evidence for comparison |
| `bench/results/tree-transfer.json` | keep | Preserve original benchmark evidence for comparison |
| `bench/results/verified/50676671453.json` | keep | Preserve original benchmark evidence for comparison |
| `bench/results/verified/50678262380.jsonl` | keep | Preserve original benchmark evidence for comparison |
| `bench/results/verified/50692533286.jsonl` | keep | Preserve original benchmark evidence for comparison |
| `bench/results/verified/50694145637.jsonl` | keep | Preserve original benchmark evidence for comparison |
| `bench/results/verified/mcp-50692718071.jsonl` | keep | Preserve original benchmark evidence for comparison |
| `bench/run-fixture.sh` | replace | Retain shell orchestration and switch Node calls to Rust runners |
| `bench/run-model.sh` | replace | Retain shell orchestration and switch Node calls to Rust runners |
| `bench/score-interactive.mjs` | port | Rust example — Aggregate interactive outcomes by mode |
| `bench/summarize.mjs` | port | Rust example — Recompute run summaries from raw evidence |
| `bench/tokens.mjs` | port | Rust example — Match cl100k_base counts including the fixed prompt |

## bin

| Source | Decision | Destination or reason |
|---|---|---|
| `bin/adb-agent-mcp.js` | port | MCP main isolates JSON-RPC stdout |
| `bin/adb-agent.js` | port | CLI main preserves argument and output behavior |

## ci

| Source | Decision | Destination or reason |
|---|---|---|
| `ci/consumer.ts` | replace | Compile a downstream Rust consumer against packaged APIs |
| `ci/emulator/AndroidManifest.xml` | keep | Retain Android fixture behavior for integration tests |
| `ci/emulator/JourneyActivity.java` | keep | Retain Android fixture behavior for integration tests |
| `ci/emulator/MainActivity.java` | keep | Retain Android fixture behavior for integration tests |
| `ci/emulator/build-fixture.sh` | keep | Retain independent emulator setup or teardown checks |
| `ci/emulator/compare-settle.mjs` | port | Rust example — Compare baseline and candidate settling |
| `ci/emulator/display.mjs` | port | Rust example — Exercise display changes |
| `ci/emulator/endurance.mjs` | port | Rust example — Preserve timed sampling and profiling windows |
| `ci/emulator/install-sdk.sh` | keep | Retain independent emulator setup or teardown checks |
| `ci/emulator/instrumentation.mjs` | port | Rust example — Exercise the installed APK backend |
| `ci/emulator/journey.mjs` | port | Rust example — Validate activity transitions and waits |
| `ci/emulator/mcp-journey.mjs` | port | Rust example — Drive the native stdio child through a complete journey |
| `ci/emulator/peer.mjs` | port | Rust example — Exercise concurrent device leases |
| `ci/emulator/peer.sh` | replace | Retain shell orchestration and switch Node calls to Rust runners |
| `ci/emulator/readiness.mjs` | port | Rust example — Recognize launcher startup dialogs |
| `ci/emulator/recovery.mjs` | port | Rust example — Verify recovery after disruption |
| `ci/emulator/run-smoke.sh` | replace | Retain shell orchestration and switch Node calls to Rust runners |
| `ci/emulator/smoke.mjs` | port | Rust example — Verify emulator operations end to end |
| `ci/emulator/stop-peer.sh` | keep | Retain independent emulator setup or teardown checks |
| `ci/emulator/test-stop-peer.sh` | keep | Retain independent emulator setup or teardown checks |
| `ci/emulator/visual.mjs` | port | Rust example — Wait for the expected rendered word |
| `ci/package.mjs` | port | Rust example — Verify release contents and clean consumer installs |

## docs

| Source | Decision | Destination or reason |
|---|---|---|
| `docs/android-agent-case-study.md` | keep | Preserve the original case study |
| `docs/android-demo.mp4` | keep | Preserve the recorded demonstration as historical evidence |
| `docs/compatibility.md` | keep | Retain device matrix and distinguish Rust verification |
| `docs/evaluation.md` | keep | Preserve evaluation rules and refresh commands last |
| `docs/index.html` | replace | Update public installation examples and runtime claims |
| `docs/release-candidate.md` | replace | Adapt release checklist to native artifacts |

## Package and launcher configuration

| Source | Decision | Destination or reason |
|---|---|---|
| `eslint.config.js` | replace | Cargo lint settings and Clippy enforce Rust checks |
| `package-lock.json` | replace | Cargo.lock pins workspace dependencies |
| `package.json` | replace | Cargo manifests and release metadata take over exports, scripts and binaries |
| `smithery.yaml` | replace | Launch installed adb-agent-mcp with equivalent environment mapping |

## src

| Source | Decision | Destination or reason |
|---|---|---|
| `src/device-lock.js` | port | Core — Enforce serial ownership and EOF release |
| `src/device.js` | port | Core — Preserve connection, selection, gestures and backend recovery |
| `src/index.js` | port | Workspace — Expose the public API across core and MCP |
| `src/mcp.js` | port | MCP — Retain tool schemas, validation, cache and JSON-RPC dispatch |
| `src/metrics.js` | port | Core — Match percentiles and safe trace appends |
| `src/ocr.js` | port | Core — Preserve opt-in recognition and TSV word coordinates |
| `src/platform.js` | port | Core — Keep Android adapter and explicit unsupported-platform errors |
| `src/pool.js` | port | Core — Retain leases, fairness and concurrency limits |
| `src/privacy.js` | port | Core — Protect private files, results and recordings |
| `src/protocol.js` | port | Core — Frame ADB requests, shell, sync and forwarding |
| `src/replay.js` | port | Core — Keep recording format and conservative target recovery |
| `src/reporter.js` | port | Core — Match JSON and escaped JUnit reports |
| `src/server.js` | port | Core — Manage authenticated device server, queues and forwarding |
| `src/steps.js` | port | Core — Preserve step dispatch and result formatting |
| `src/ui.js` | port | Core — Match XML parsing, selectors, compact text and diffs |

## test

| Source | Decision | Destination or reason |
|---|---|---|
| `test/adb-read.test.js` | port | Rust adb-read suite including ADB read timeouts release waiters and the next read still wakes |
| `test/agent-intelligence.test.js` | port | Rust agent-intelligence suite including replaySteps substitutes {{vars}} and errors on missing variables |
| `test/agent-tasks.test.js` | port | Rust agent-tasks suite including agent scorer requires one pair per task and verifies the final app and labels |
| `test/architecture-validation.test.js` | port | Rust architecture-validation suite including Device constructor validates backend, maxServerRestarts, and serverRetryCooldownMs |
| `test/benchmark-evidence.test.js` | port | Rust benchmark-evidence suite including published API 34 summary is reproducible from the raw samples |
| `test/benchmark.test.js` | port | Rust benchmark suite including 20-step comparison retains the original journey and repeats equivalent screen checks |
| `test/connection-cleanup.test.js` | port | Rust connection-cleanup suite including ADB connect timeout releases temporary listeners and destroys the socket |
| `test/destination.test.js` | port | Rust destination suite including stable source screen does not satisfy a destination wait |
| `test/device-lock.test.js` | port | Rust device-lock suite including device owner rejects a rival, recovers from death and releases on EOF |
| `test/device.test.js` | port | Rust device suite including connect picks the only online device and rejects ambiguity |
| `test/devx.test.js` | port | Rust devx suite including toJsonReport and toJunitXml format pass and failure results |
| `test/documentation.test.js` | port | Rust documentation suite including verification documents link to local evidence and valid step examples |
| `test/emulator-readiness.test.js` | port | Rust emulator-readiness suite including launcher preflight waits only on recognized Android startup dialogs |
| `test/event-settle.test.js` | port | Rust event-settle suite including server quiet interval returns one fresh snapshot without polling |
| `test/extras.test.js` | port | Rust extras suite including shell session reuses one connection for many commands |
| `test/gesture-validation.test.js` | port | Rust gesture-validation suite including invalid gestures never reach transport |
| `test/instrumentation.test.js` | port | Rust instrumentation suite including only explicit instrumentation uses the installed APK |
| `test/interactive.test.js` | port | Rust interactive suite including interactive planner reobserves and blocks repetition after no visible change |
| `test/lifecycle.test.js` | port | Rust lifecycle suite including parallel startup is shared per device and close drains initialization |
| `test/mcp-validation.test.js` | port | Rust mcp-validation suite including MCP rejects invalid calls before device dispatch |
| `test/mcp.test.js` | port | Rust mcp suite including MCP server: initialize, list tools, act, snapshot, error evidence |
| `test/mock-adb.js` | port | Shared Tokio TCP fixture for protocol and device tests |
| `test/mock-recovery.test.js` | port | Rust mock-recovery suite including OnDeviceServer handles fragmented partial packets across header and body |
| `test/ocr.test.js` | port | Rust ocr suite including OCR is opt-in and an accessible label prevents screenshot capture |
| `test/performance.test.js` | port | Rust performance suite including Device.launch caches resolve-activity component per package and evicts on error |
| `test/pool-regression.test.js` | port | Rust pool-regression suite including round robin and idempotent release |
| `test/privacy.test.js` | port | Rust privacy suite including reporters suppress typed data, error echoes, screen and healing details without mutating results |
| `test/protocol.test.js` | port | Rust protocol suite including lists devices with state |
| `test/replay-safety.test.js` | port | Rust replay-safety suite including a failed post-action wait never retries an already dispatched tap using coordinates |
| `test/runok-errors.test.js` | port | Rust runok-errors suite including runOk exposes command exit failures as AdbError |
| `test/screenshot-validation.test.js` | port | Rust screenshot-validation suite including server screenshot rejects malformed headers with AdbError |
| `test/security-validation.test.js` | port | Rust security-validation suite including openUrl rejects non-URI strings and control characters |
| `test/server-command-queue.test.js` | port | Rust server-command-queue suite including server commands serialize exchanges |
| `test/server-owner.test.js` | port | Rust server-owner suite including independent clients fail before touching a leased device and can acquire after close |
| `test/server-read-waiters.test.js` | port | Rust server-read-waiters suite including timed out reads and line reads release their waiters |
| `test/server-reliability.test.js` | port | Rust server-reliability suite including OnDeviceServer rejects unsupported protocol versions and accepts ADBK/1 |
| `test/shell-failure.test.js` | port | Rust shell-failure suite including shell v2 EOF without an exit frame is a failure, even after stdout |
| `test/transfer-evidence.test.js` | port | Rust transfer-evidence suite including reproduce the two API 34 transfer and immediate tap tables |
| `test/tree-transfer.test.js` | port | Rust tree-transfer suite including versioned snapshots splice UTF-8 bytes and accept a fresh full baseline |
| `test/ui.test.js` | port | Rust ui suite including parses nodes, entities, quoted ">" and bounds |
| `test/visual-readiness.test.js` | port | Rust visual-readiness suite including Canvas readiness requires the target word in the fixture, not a focused blank frame |

## TypeScript configuration

| Source | Decision | Destination or reason |
|---|---|---|
| `tsconfig.json` | delete | Retire TS compiler settings once consumer coverage moves to Cargo |

## types

| Source | Decision | Destination or reason |
|---|---|---|
| `types/index.d.ts` | replace | Public Rust types and compile tests cover the declaration contract |
