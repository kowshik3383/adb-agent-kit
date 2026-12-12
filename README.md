# adb-agent-kit

[![test](https://github.com/kowshik3383/adb-agent-kit/actions/workflows/test.yml/badge.svg)](https://github.com/kowshik3383/adb-agent-kit/actions/workflows/test.yml)
[![npm](https://img.shields.io/npm/v/adb-agent-kit)](https://www.npmjs.com/package/adb-agent-kit)
[![Glama MCP](https://glama.ai/mcp/servers/kowshik3383/adb-agent-kit/badges/score.svg)](https://glama.ai/mcp/servers/kowshik3383/adb-agent-kit)

Fast, human-like Android UI testing over ADB, built for **AI agents and scripts at the same time**.
Install it, point your agent at it, and the agent drives the phone through a few typed tools instead of raw `adb` commands.

## Demo (14s real-device MCP run)

> Plain-English prompt → MCP tool calls (`snapshot`, `tap`, `scroll`, `assert_text` in `16 ms`, `snapshot({ diff: true })` in `14 ms`) on a physical USB Android phone.

[Watch the 14s side-by-side demo (MP4)](https://github.com/kowshik3383/adb-agent-kit/raw/main/docs/demo.mp4)

<video src="https://github.com/kowshik3383/adb-agent-kit/raw/main/docs/demo.mp4" controls muted playsinline width="100%"></video>

- **Zero dependencies.** Talks to the ADB server directly over TCP (port 5037). It never spawns an `adb` process per action.
- **Persistent shell.** One `shell,v2,raw:sh` connection is reused for commands and lifecycle work.
- **Optional on-device UiAutomator server.** Auto-deployed dex jar gives ~10–100× faster snapshots, actions and JPEG screenshots. Falls back to shell mode automatically.
- **Human-style actions.** `tap("Log 2 activities")`, `type(...)`, `scroll`, `key("back")`. No manual coordinates or sleeps.
- **Auto-wait + auto-observe.** Taps, launches and typing wait for the UI to settle and return a compact diff of what changed.
- **Record & replay with safety rails.** Stable id/text/desc targets heal moved layouts. Ambiguous selectors never execute; replay fails unless a unique saved target can heal it, and scaled-coordinate fallback is opt-in.
- **Batching, multi-device pool, failure evidence.** One call can run several steps; failures return per-step timings and the screen at that moment.
- **An execution layer, not a test framework.** No Maestro or Appium dependency; one small library usable as an MCP server or JS API.

## Quick start

Requirements: Node 18+, an ADB server running (`adb start-server`), and a device or emulator with USB debugging on.
The fast on-device server is optional; it needs Android 4.3+ with the legacy `uiautomator` command.

### 1. One-line MCP install (recommended)

**Claude Code:**
```bash
claude mcp add android -- npx -y -p adb-agent-kit adb-agent-mcp
```

**Cursor / Claude Desktop / Windsurf / Antigravity (`mcpServers`):**
```json
{
  "mcpServers": {
    "android": {
      "command": "npx",
      "args": ["-y", "-p", "adb-agent-kit", "adb-agent-mcp"]
    }
  }
}
```

**Or install as a library / CLI:**
```bash
npm install adb-agent-kit
```

### Tell your agent how to use it

```
You can drive the connected Android phone with the `android` tools.
1. Call `snapshot` to see the screen (compact text, no screenshots needed). Add diff:true after acting.
2. Call `act` with a batch of steps. Prefer text or id selectors over ref or x/y.
3. Never sleep. Use wait_for (add gone:true to wait for something to disappear).
4. If a step fails, read the returned screen + change summary before retrying.
5. Use `screenshot` with format:"jpeg", maxWidth:360 only when text is ambiguous.
To test a scenario: call `controls` (animations off, wake, unlock), clear/grant, launch, then act like a user.
```

## Tools

| Tool | What it does |
|---|---|
| `list_devices` | Devices and emulators the ADB server can see |
| `snapshot` | Current screen as text: `[ref] role "label" #id {tap} @x,y`; `diff:true` adds changed elements |
| `act` | Ordered steps: `tap`, `double_tap`, `long_press`, `type`, `key`, `back`, `scroll`, `swipe`, `launch`, `open_url`, `clear`, `grant`, `revoke`, `wait_for`, `wait_idle`, `animations`, `controls`, `observe`, `assert_text`, `screenshot` |
| `screenshot` | PNG by default; JPEG + `maxWidth`/`quality` for small images |
| `device_info` | Model, Android version, screen size, active backend (server/shell), fallback errors |
| `controls` | Animations, stay-awake, wake/unlock, orientation, immersive mode |
| `record` | Run steps once and save them with stable targets + coordinates |
| `replay` | Replay a recording; heals unique id/text/desc targets. Ambiguous matches fail; scaled-coordinate fallback requires `allowCoordinates:true` |

Selectors: `text` (exact, case-insensitive, falls back to "contains"), `textContains`, `id` (full or short resource-id), `desc`, `index`, `ref` (from the latest snapshot), or `x`/`y`.

Example `act` call (testing a duplicate-submit bug):

```json
{ "steps": [
  { "action": "clear", "package": "com.example.app" },
  { "action": "grant", "package": "com.example.app", "permission": "android.permission.POST_NOTIFICATIONS" },
  { "action": "launch", "package": "com.example.app" },
  { "action": "tap", "text": "Log 2 activities" },
  { "action": "tap", "text": "Save" },
  { "action": "tap", "text": "Save" },
  { "action": "assert_text", "text": "Saved once" }
] }
```

## Benchmarks (measured on a real device)

Device: Xiaomi 2411DRN47I, Android 16 / SDK 36, 720×1640, USB. Host: Windows 10.0.26300, Node v25.8.2.
Method: `bench/bench.js`, 6 iterations after one warm-up, same scenarios as the baseline. Latencies are p50 / p95 in ms.
Baseline was v0.1 with the Android-16 file-dump shim; “after” is v0.2.0 with persistent shell + on-device server.
Raw data: [`bench/bench-before.json`](bench/bench-before.json), [`bench/bench-after.json`](bench/bench-after.json).

| Operation | Before p50 / p95 | After p50 / p95 | p50 speedup |
|---|---:|---:|---:|
| `snapshot` | 2445.8 / 4068.0 | **15.3 / 18.8** | **160×** |
| `launch` Settings | 5903.1 / 6124.8 | **1152.2 / 1295.0** | **5.1×** |
| `tap("Wi-Fi")` + settle | 7613.2 / 7726.1 | **1212.2 / 1615.9** | **6.3×** |
| `type` (no settle) | 167.0 / 220.6 | **47.2 / 87.8** | **3.5×** |
| `screenshot` PNG | 358.5 / 399.7 | **154.9 / 183.0** | **2.3×** |
| `screenshot` JPEG 360 px | not measured (PNG only) | **73.7 / 81.0** | best small-image option |

Notes:
- The on-device server startup/deploy is ~1.1 s on the first call; the warm-up excludes it. If it cannot start, results fall back to shell mode and are slower but still avoid per-action adb process spawns.
- The JPEG row is not apples-to-apples with the PNG baseline; it is included because it is the recommended agent path.
- All numbers above are measured on the real device. Unit tests use a mock ADB server and are not used for benchmark claims. Settings transition timing varies between runs; the raw JSON is the source of truth.

## How it works

1. **Persistent shell session.** `ShellSession` opens `shell,v2,raw:sh` once, writes commands as stdin frames and reads stdout/stderr/exit frames. Commands are serialized; a command timeout or closed socket marks the session for reopen on the next call. This removes the repeated host handshake/process cost.
2. **On-device UiAutomator server.** `assets/adbk-server.jar` is a ~8 KB dex jar built from `android-server/` with `javac` + `d8` (no Gradle, no APK). It is pushed with ADB sync where supported, falling back to a chunked base64 shell write on newer adbd variants that reject the legacy `SEND` framing (observed on Android 16), started with the legacy `uiautomator runtest` launcher, and reached through an ADB TCP forward protected by a random token file. It provides raw accessibility XML, direct motion events, key events, Unicode text via `ACTION_SET_TEXT`, on-device JPEG/PNG scaling, and `UiAutomation.waitForIdle`. If any step fails, the device silently uses the shell backend.
3. **Compact snapshots and diffs.** XML is parsed into interesting elements only (`text`, `desc`, `id`, clickable/scrollable/checkable), assigned refs, and rendered as one line per element. `diffSnapshots` reports added/removed/changed elements; actions that settle leave a fresh snapshot so agents usually pay once per action.
4. **Auto-wait.** `tap`/`launch`/`type` wait for the screen hash to stabilise (bounded by a timeout). `wait_for` polls for an element, optionally for it to disappear.
5. **Record/replay with safety rails.** `recordSteps` saves the step plus a stable target (`id`, `text`, `desc`, coordinates, screen size). `replaySteps` first retries the original selector, then unique id/text/desc candidates. An ambiguous selector is never executed: replay tries a unique saved target and otherwise fails with `AMBIGUOUS_SELECTOR` instead of guessing. Scaled-coordinate fallback happens only when `allowCoordinates:true`, and every healing decision is reported.
6. **Test conditions.** Animations off, stay-awake, wake, keyguard dismissal, orientation, immersive mode. Package-level `clear`/`grant`/`revoke`.
7. **Multi-device and platforms.** `DevicePool` hands out free devices round-robin and runs jobs concurrently. `src/platform.js` defines a platform-neutral facade; Android is implemented, iOS is an explicit stub (`UnsupportedPlatformError`) with the same methods so a WebDriverAgent backend can be added without changing callers.

   `pool.close()` immediately stops new leases and waits for running jobs to finish and manual leases to be released before closing the connections. Finish jobs and release manual leases in `finally`; don't await `close()` while holding a lease. Queued batch calls that haven't acquired a lease report that the pool is closed.

### Why the on-device server?

On modern Android, `uiautomator dump /dev/tty` may not print XML (observed on Xiaomi/Android 16; it only prints `UI hierchary dumped to: /dev/tty`). Shell snapshots then cost seconds: dump to file + `cat` + parse. The server avoids the file/process path and returns XML over one socket in tens of milliseconds. It is opt-in by backend selection and auto-falls back if the device, jar, or `uiautomator` command is unavailable.

Backend selection:

```js
const d = await Device.connect({ serial, backend: 'auto' });  // default: try server, fall back
// backend: 'shell'  = persistent shell only (no jar deploy)
// backend: 'server' = require the on-device server, throw if unavailable
```

For MCP, set `ADBK_BACKEND=shell` to disable the on-device server, or `ADBK_BACKEND=server` to require it. `ADBK_TRACE=path.jsonl` records per-operation latency events.

## JS API

```js
import { Device, recordSteps, replaySteps } from 'adb-agent-kit';

const d = await Device.connect({ serial: '...' });
await d.controls({ animations: false, wake: true, unlock: true });
await d.launch('com.example.app');

const snap = await d.snapshot({ diff: true });
console.log(snap.text);
console.log(snap.diff);

await d.tap('Save', { settle: true });
await d.type('hello', { into: 'Search', submit: true });

const rec = await recordSteps(d, [{ action: 'tap', text: 'Save' }], 'flows/save.json');
const replay = await replaySteps(d, 'flows/save.json', { allowCoordinates: false });
console.log(rec, replay.ok, snap.hash);
await d.close();
```

`snapshot()` returns `{ items, screen, app, hash, text, ms, via, diff? }`; `via` is `server` or `shell`.
`screenshot()` returns a Buffer by default; pass `{ format: 'jpeg', maxWidth: 360, quality: 70 }` for small images, or `{ path }` to also write a file.
`replaySteps()` defaults to `allowCoordinates:false`; opt in only when you accept coordinate-based healing. Ambiguous selectors throw `AmbiguousSelectorError` (`code: AMBIGUOUS_SELECTOR`) instead of tapping the first match.
`Device.close()` sends the server `quit`, closes the shell, and removes the ADB forward.

## Development

```bash
npm test          # 74 tests: protocol, persistent shell mock, server reliability, security, CLI/reporters, replay safety, pool
npm run bench -- --serial <serial> --iters 6 --json bench/bench-after.json
```

Rebuild the on-device jar after changing `android-server/`:

```powershell
$env:ANDROID_HOME = "C:\Users\you\AppData\Local\Android\Sdk"
$env:JAVA_HOME = "C:\Program Files\Eclipse Adoptium\jdk-21...\"
.\android-server\build.ps1
```

The server source deliberately uses hidden/reflective `getAutomatorBridge().mUiAutomation` because Android 16's stub `uiautomator.jar` removed some legacy dump methods. It is not a public API; if a future Android build blocks it, the client falls back to shell mode. The jar is prebuilt in `assets/` so npm users do not need a JDK.

## Limitations / honest notes

- This is an execution layer, not a complete test framework: bring your own runner, reporting, and CI assertions (or use the MCP/JS APIs).
- iOS is a stub, not a working driver.
- The on-device server is Android-specific (UiAutomator). It may not work on ROMs that remove `uiautomator runtest`; fallback is automatic.
- Snapshot is text/XML, not vision; image-only UIs still need `screenshot`.
- Selectors should be as specific as possible. Text-only targets can legitimately match multiple elements; replay fails instead of guessing, so add `index` or a unique id.
- The server uses an `app_process` UiAutomator test process with a localhost token; it is intended for test devices, not production phones.

## Links

- **npm package**: https://www.npmjs.com/package/adb-agent-kit
- **GitHub repository**: https://github.com/kowshik3383/adb-agent-kit
- **Glama MCP directory**: https://glama.ai/mcp/servers/kowshik3383/adb-agent-kit
- **Changelog**: [CHANGELOG.md](CHANGELOG.md)
- **Roadmap**: [ROADMAP.md](ROADMAP.md)
- `type()` with non-ASCII works on the on-device server; shell fallback still only supports printable ASCII via `input text`.
- Benchmark numbers are one device/one host; emulator and older Android latencies differ.

See [`ROADMAP.md`](ROADMAP.md) for the prioritized next steps.

MIT.
