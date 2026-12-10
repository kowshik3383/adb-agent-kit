# Roadmap

Prioritized by real-device impact, with the current state after v0.2.1. No dates; reorder as user feedback arrives.

## Recently completed

- [x] Replay hard-fails on ambiguous selector matches instead of tapping the first match.
- [x] Scaled-coordinate replay fallback is opt-in (`allowCoordinates:true`).
- [x] `findMatches` + `AmbiguousSelectorError` exposed for callers.
- [x] GitHub Actions test matrix across supported Node versions.

## P0 — robustness of the fast path

- [ ] **CI matrix for the on-device server.** Emulator images Android 8, 10, 12, 14, 16 + one OEM ROM. Verify `uiautomator runtest`, reflection into `UiAutomation`, token handshake, and automatic shell fallback.
- [ ] **Server lifecycle hardening.** Detect orphan servers, version the protocol/jar, restart on crash, clean `adb forward` rules on process exit, and avoid duplicate servers after a killed MCP client.
- [ ] **Settle correctness tests.** Assert that `tap()` returns only after the destination screen is visible for real transitions (not just a stable hash); add a timeout trace.
- [ ] **Keystore / permission flows.** Helper for Android 13+ notification permission, runtime permission dialogs, and keyboard IME enable/select.
- [ ] **Structured errors.** Stable error codes (`DEVICE_OFFLINE`, `SERVER_UNAVAILABLE`, `ELEMENT_NOT_FOUND`, `TIMEOUT`) for CI and agents.

## P1 — latency

- [ ] **Event-driven settle.** Use `UiAutomation.waitForIdle` / accessibility events instead of polling full snapshots; target <150 ms tap+observe p95. Current tap p50 is ~1.2 s in the latest cold-state run.
- [ ] **Incremental tree.** Send only changed nodes from the server (node ids + patches) after the first snapshot, or subscribe to accessibility events. Target <10 ms p95 for unchanged screens.
- [ ] **Launch cache.** Cache `resolve-activity` per package for the session; try `am start -W` with a shorter wait and fall back only when it is not usable.
- [ ] **Screenshot warm path.** Keep the server's `UiAutomation` connection hot; reuse a bitmap buffer. Target <30 ms for 360 px JPEG p95.
- [ ] **Persistent MCP device cache.** Keep the server/forward alive across tool calls (already), and add a short idle timeout instead of relying on process exit.

## P2 — coverage and ergonomics

- [ ] **iOS driver.** Implement `IosPlatform` on top of WebDriverAgent/XCUITest with the existing `Platform` methods (`snapshot`, `act`, `screenshot`, `controls`). Keep the current explicit stub until real device tests exist.
- [ ] **Vision fallback (optional).** OCR or image matching for Canvas/WebGL/games where accessibility is empty; keep it off by default and label results.
- [ ] **WebView selectors.** Expose accessibility nodes inside WebViews consistently; add `web_text`/`web_id` selectors if Chromium exposes them.
- [ ] **Record/replay v2.** Parameterize recordings (`{{email}}`), capture waits and assertions, and add a diff review before saving.
- [ ] **CLI + CI reporter.** `adb-agent run flow.json --junit out.xml` for pipelines; keep MCP as the agent surface.
- [ ] **Multi-device MCP.** Expose the `DevicePool` through MCP tools with explicit device selection and per-device status.
- [ ] **Stability/retry policy.** Opt-in retries for transient UI races with evidence, never blind retries of mutating actions.

## P3 — nice to have

- [ ] Accessibility audit mode (touch targets, labels, contrast).
- [ ] Network/airplane/GPS/locale controls with restore.
- [ ] Screen recording + trace viewer.
- [ ] APK install/uninstall helpers and version pinning.
- [ ] Optional APK-based server for ROMs without `uiautomator runtest`.
