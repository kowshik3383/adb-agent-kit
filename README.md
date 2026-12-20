# adb-agent-kit

[![test](https://github.com/kowshik3383/adb-agent-kit/actions/workflows/test.yml/badge.svg)](https://github.com/kowshik3383/adb-agent-kit/actions/workflows/test.yml)
[![npm](https://img.shields.io/npm/v/adb-agent-kit)](https://www.npmjs.com/package/adb-agent-kit)
[![Glama MCP](https://glama.ai/mcp/servers/kowshik3383/adb-agent-kit/badges/score.svg)](https://glama.ai/mcp/servers/kowshik3383/adb-agent-kit)

Give an MCP agent a compact view of an Android screen, let it act on a
visible label and verify that the destination appeared. Use the same
automation engine from a Node.js script or the CLI.

**Try a read-only first interaction** with a disposable emulator. Start
the Android SDK emulator, run `adb devices` and confirm its serial. With
Node.js installed, add the server to your MCP client.

```bash
claude mcp add android -- npx -y -p adb-agent-kit@0.3.0 adb-agent-mcp
```

Ask the client to do the following.

> Call list_devices. Use snapshot on emulator-5554 only if that serial is
> present. Tell me which controls are visible and stop before any action.

This prompt requests a read-only interaction. The default server still
allows actions. Use a trusted client and a device with no personal data.
If the list is empty, check `adb start-server` and wait for the emulator
to finish booting. Replace the serial if yours differs.

[Other clients](#quick-start) · [JavaScript](#js-api) · [Tested Android versions](docs/compatibility.md) · [Security](SECURITY.md)

[Read the Android agent case study](docs/android-agent-case-study.md) · [Watch the 30-second emulator walkthrough](docs/android-demo.mp4) (edited captures)

[Compare model-controlled and assisted runs on 30 Android tasks](bench/INTERACTIVE.md)

## Recorded MCP demo

> A recorded USB phone session shows the MCP client inspecting a screen, acting and checking the result.

https://github.com/user-attachments/assets/0c409f9c-aea5-4649-8bc8-64f4efd82d8d

- **Zero runtime dependencies.** Talks to the ADB server directly over TCP (port 5037). It never spawns an `adb` process per action.
- **Persistent shell.** One `shell,v2,raw:sh` connection is reused for commands and lifecycle work.
- **Optional on-device UiAutomator server.** The client deploys a dex jar for accessibility snapshots, gestures, Unicode text and image capture. Auto mode can fall back to the shell.
- **Human-style actions.** `tap("Log 2 activities")`, `type(...)`, `scroll`, `key("back")`. No manual coordinates or sleeps.
- **Auto-wait + auto-observe.** Taps can wait for a destination selector. Step results can include a compact diff.
- **Record and replay.** Replay uses saved id, text or description to find moved elements. Ambiguous matches require a unique alternative. Coordinate scaling is opt-in.
- **Batching, multi-device pool, failure evidence.** One call can run several steps; failures return per-step timings and the screen at that moment.
- **Use your own runner.** The library exposes MCP tools and a JS API without requiring Maestro or Appium.

## Quick start

Requirements: Node 18+, an ADB server running (`adb start-server`), and a device or emulator with USB debugging on.
The default server path requires the legacy `uiautomator runtest` command and access to UiAutomation. See [tested images and troubleshooting](docs/compatibility.md).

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
Use a dedicated test device. Only clear app data or change permissions when authorized.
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

Selectors: `text` (exact, case-insensitive), `textContains`, `id` (full or short resource-id), `desc`, `index`, `ref` (from the latest snapshot), or `x`/`y`. JavaScript string shorthand tries an exact match first and then a substring. Object selectors use `textContains` for substrings.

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

## Verification

[Five emulator images](docs/compatibility.md) passed server startup,
hierarchy retrieval, a delayed tap, Unicode input, scrolling, PNG capture,
automatic fallback, explicit shell access and forward cleanup. Physical
testing is tracked separately in [#1](https://github.com/kowshik3383/adb-agent-kit/issues/1).

## Choosing an automation tool

| Tool | Interaction model | Five-step warm median |
|---|---|---:|
| adb-agent-kit | Compact observations and actions over MCP or Node | 4.56 s |
| Appium | WebDriver sessions and element commands | 5.34 s |
| Raw ADB | Shell input and hierarchy dumps | 16.98 s |
| Maestro | One YAML flow per invocation | 20.82 s |

These are [scripted Android 14 fixture journeys](bench/MATCHED.md) with
99 warm samples per tool. They exclude model inference. In a separate
[one-shot model pilot](docs/evaluation.md), compact observations used 9,072
input tokens across 30 tasks versus 71,662 with XML. Each format achieved
only three final-state matches. We have no comparable model token totals
for the other tools.

## Measurements

[Performance investigation and comparison chart](bench/investigation.md)

[Reproduction commands and results](bench/README.md) cover a host XML
parser benchmark, [1,200 matched single-flow journeys](bench/MATCHED.md) and the earlier [400 per-step journeys](bench/API34.md). Check the sample
counts, timing boundaries and failures before comparing tools. Historical
[Xiaomi baseline](bench/bench-before.json) and [server](bench/bench-after.json)
runs used a different app, host and methodology.

## Request path

```mermaid
flowchart LR
    A[MCP client] --> B[stdio JSON-RPC]
    B --> C[Device cache by serial]
    C --> D[Device]
    E[CLI or JS steps] --> D
    D --> F[ADB host protocol]
    F --> G[Shell v2 or exec]
    F --> H[Deploy jar and set up forward]
    H --> I[Token and ADBK/1 handshake]
    I --> J[UiAutomation server]
    J --> K[Accessibility XML]
    G --> K
    K --> L[Selectors, snapshots and diffs]
```

The MCP process shares a device per serial. Within one Device, concurrent
startup calls share a promise. Shell and server commands each have their
own queue. This does not make a whole multi-step workflow atomic. Use
exclusive pool leases for independent jobs, and avoid concurrent clients
targeting the same serial. The server owns temporary files on that device.

## How it works

1. **Persistent shell session.** `ShellSession` opens `shell,v2,raw:sh` once, writes commands as stdin frames and reads stdout/stderr/exit frames. Commands are serialized; a command timeout or closed socket invalidates the session. If a dispatched command loses its response, inspect the device before retrying. `COMMAND_OUTCOME_UNKNOWN` means it may already have run.
2. **On-device UiAutomator server.** `assets/adbk-server.jar` is a dex jar built from `android-server/` with `javac` + `d8` (no Gradle, no APK). It is pushed with ADB sync where supported, falling back to a chunked base64 shell write on newer adbd variants that reject the legacy `SEND` framing (observed on Android 16), started with the legacy `uiautomator runtest` launcher, and reached through an ADB TCP forward protected by a random token file. It provides raw accessibility XML, direct motion events, key events, Unicode text via `ACTION_SET_TEXT`, on-device JPEG/PNG scaling, and `UiAutomation.waitForIdle`. The client requests a serial-specific forward without rebinding an occupied port. It verifies ADBK/1, a token and a ping. Auto mode can fall back on startup or a failed read. A failed server mutation is surfaced to avoid duplicating actions.
3. **Compact snapshots and diffs.** XML is parsed into interesting elements only (`text`, `desc`, `id`, clickable/scrollable/checkable), assigned refs, and rendered as one line per element. `diffSnapshots` reports added/removed/changed elements; actions that settle leave a fresh snapshot so agents usually pay once per action.
4. **Auto-wait.** With a current server, the client waits for accessibility events and a quiet interval, then checks fresh XML. Shell and older servers use snapshot hashes. A destination selector adds a visibility condition. `wait_for` polls for an element, optionally for it to disappear.
5. **Record/replay with safety rails.** `recordSteps` saves the step plus a stable target (`id`, `text`, `desc`, coordinates, screen size). `replaySteps` first retries the original selector, then unique id/text/desc candidates. An ambiguous selector is never executed: replay tries a unique saved target and otherwise fails with `AMBIGUOUS_SELECTOR` instead of guessing. Scaled coordinates require `allowCoordinates:true` and are considered only before dispatch. A failed destination wait never triggers another tap. Reference actions check a fresh snapshot and reject changed nodes with `STALE_REF`. Refresh the snapshot and choose the target again. Identical replacements can still look unchanged.
6. **Test conditions.** Animations off, stay-awake, wake, keyguard dismissal, orientation, immersive mode. Package-level `clear`/`grant`/`revoke`.
7. **Multi-device and platforms.** `DevicePool` hands out free devices round-robin and runs jobs concurrently. `src/platform.js` defines a platform-neutral facade; Android is implemented, iOS is an explicit stub (`UnsupportedPlatformError`) with the same methods so a WebDriverAgent backend can be added without changing callers.

   `pool.close()` immediately stops new leases and waits for running jobs to finish and manual leases to be released before closing the connections. Finish jobs and release manual leases in `finally`; don't await `close()` while holding a lease. Queued batch calls that haven't acquired a lease report that the pool is closed.

### Why the on-device server?

On modern Android, `uiautomator dump /dev/tty` may not print XML (observed on Xiaomi/Android 16; it only prints `UI hierchary dumped to: /dev/tty`). The client can dump to a temporary file, read it and parse the result. The server returns XML over the existing socket. Auto mode attempts server startup and can fall back to shell if the jar or legacy runner is unavailable.

Backend selection:

```js
const d = await Device.connect({ serial, backend: 'auto' });  // default: try server, fall back
// backend: 'shell'  = shell commands only (no jar deploy)
// backend: 'server' = throw on server startup failure
```

For MCP, set `ADBK_BACKEND=shell` to disable the on-device server, or `ADBK_BACKEND=server` to surface startup failures. Check `(await d.snapshot()).via` to see the actual transport. `ADBK_TRACE=path.jsonl` records per-operation latency events.

## JS API

This example uses the installed test APK on a fresh CI emulator. Replace
the serial and selectors for other applications. Use version 0.3.0 or later for destination-aware taps.

```js
import { Device } from 'adb-agent-kit';

const d = await Device.connect({ serial: 'emulator-5554' });
try {
  await d.launch('io.adbk.smoke');
  await d.waitFor({ text: 'Fixture ready' });
  await d.tap({ text: 'CONFIRM FIXTURE' }, {
    until: { text: 'Fixture confirmed' }, settleTimeout: 12000,
  });
  const snap = await d.snapshot({ diff: true });
  console.log(snap.text, snap.via);
} finally {
  await d.close();
}
```

For repeatable flows, use `recordSteps` to capture a target and then
call `replaySteps(d, recording, { vars: { user: 'demo' } })` from a
known starting screen. Saved recordings replace nonempty typed values
with variables by step number. For a first-step input, supply
`vars: { input1: 'demo' }` to replay in JS or MCP. The CLI reads a JSON
object from `ADBK_REPLAY_VARS`. Supply secrets through a trusted runner.
In-memory results, older recordings, screenshots and UI labels can still
contain personal data. Use trusted directories and review before sharing.
Reports omit screen text and step arguments for flows containing typing.
On POSIX the kit writes screenshots, recordings and JUnit files with
owner-only permissions and refuses final symlinks.

The CLI accepts an array of steps or a recording
with `adb-agent run flow.json --serial emulator-5554 --junit results.xml`.

`snapshot()` returns `{ items, screen, app, hash, text, ms, via, diff? }`; `via` is `server` or `shell`.
`screenshot()` returns a Buffer by default; pass `{ format: 'jpeg', maxWidth: 360, quality: 70 }` for small images, or `{ path }` to also write a file.
`replaySteps()` defaults to `allowCoordinates:false`; opt in only when you accept coordinate-based healing. Inspect `ok` and the step results for unresolved ambiguous targets.
`Device.close()` sends the server `quit`, closes the shell, and removes the ADB forward.

### Waiting for navigation

A quiet interval can still leave the source screen visible. For a known transition,
use `await d.tap('Save', { until: { text: 'Saved' }, settleTimeout: 5000 })`
or add `until` to a `tap` or `wait_idle` step. Use `text`, `textContains`, `id` or `desc` and an optional index.
Coordinates and refs cannot identify a destination. The destination
must match before stabilization counts. An absent destination at timeout raises `ELEMENT_NOT_FOUND` with
a snapshot. Check `settled` for a visible but changing screen. Setting
`settle: false` bypasses this wait. Use `try/finally` to close the device.

## Development

```bash
npm ci --ignore-scripts
npm run lint
npm run typecheck
npm run check:package
npm test
node bench/parser.mjs > /tmp/parser.json
```

Run `gh workflow run emulator.yml` for the Android matrix.
The [fixture benchmark](bench/README.md) uses disposable emulators.
The legacy `npm run bench` script changes device settings and interacts
with installed apps. Avoid running it on a personal device.

Rebuild the on-device jar after changing `android-server/`:

```powershell
$env:ANDROID_HOME = "C:\Users\you\AppData\Local\Android\Sdk"
$env:JAVA_HOME = "C:\Program Files\Eclipse Adoptium\jdk-21...\"
.\android-server\build.ps1
```

The server source deliberately uses hidden/reflective `getAutomatorBridge().mUiAutomation` because Android 16's stub `uiautomator.jar` removed some legacy dump methods. It is not a public API; if a future Android build blocks it, the client falls back to shell mode. The jar is prebuilt in `assets/` so npm users do not need a JDK.

## Limitations

- Use the CLI for JSON and JUnit output or build assertions in your own runner.
- The iOS stub throws UnsupportedPlatformError.
- The on-device server is Android-specific (UiAutomator). It may not work on ROMs that remove `uiautomator runtest`; fallback is automatic.
- Snapshots contain accessibility data. Use `screenshot` for image-only content.
- Selectors should be as specific as possible. Text-only targets can legitimately match multiple elements; replay fails instead of guessing, so add `index` or a unique id.
- The server uses an `app_process` UiAutomator test process with a localhost token; it is intended for test devices, not production phones.
- Unicode text entry requires the server. Shell `input text` accepts printable ASCII only.

## Links

- **npm package**: https://www.npmjs.com/package/adb-agent-kit
- **GitHub repository**: https://github.com/kowshik3383/adb-agent-kit
- **Glama MCP directory**: https://glama.ai/mcp/servers/kowshik3383/adb-agent-kit
- **Changelog**: [CHANGELOG.md](CHANGELOG.md)
- **Roadmap**: [ROADMAP.md](ROADMAP.md)
- Benchmark numbers are one device/one host; emulator and older Android latencies differ.

See [`ROADMAP.md`](ROADMAP.md) for the prioritized next steps.

MIT.

### Unlabeled Canvas and WebView screens

Try a normal snapshot first. Android can expose WebView headings through
accessibility. If the tree has no nonblank labels, an explicit
`await d.snapshot({ ocr: true })` runs a locally installed Tesseract
with English data. MCP also requires the host setting `ADBK_OCR=1`
and a snapshot request with `ocr: true`. Default calls never run OCR.
Use a trusted PATH. A full PNG goes through a local pipe and recognized
text is returned to the caller, so avoid sensitive screens.

Read `snapshot.ocr.words` for estimated word centers in screenshot
pixels. Confidence below 60 is discarded. Verify the image and orientation
before using coordinates. Estimates never become refs, replay targets
or evidence of a stable destination. Text recognition cannot identify
arbitrary icons, hidden DOM nodes or content protected from capture.

### Optional instrumentation backend for a test device

If the legacy runner cannot start, you can build and install the separate
test APK from a checkout with JDK 17, Android SDK platform 34 and build-tools
34.0.0. Set ANDROID_HOME and choose the device serial explicitly.

```sh
bash android-server/instrumentation/build.sh .tmp/server.apk
adb -s "$SERIAL" install .tmp/server.apk
```

Use `Device.connect({ serial, backend: 'instrumentation' })` or set
`ADBK_BACKEND=instrumentation` for MCP. This explicit fallback shares the
ADBK/1 protocol. It uses Android Instrumentation.getUiAutomation() and
stores the random token in private app storage accessible to ADB via
run-as. The self-instrumenting app is debuggable, has a loopback listener,
and can interact with other apps during the test. Use only on a dedicated
test device. The kit never installs the APK automatically. Each build uses
a temporary signing key. Uninstall the previous test build before replacing
it with a newly signed one. After closing the client, remove the APK with
`adb -s "$SERIAL" uninstall io.adbk.instrumentation`.

Read `deviceInfo().serverHint` after errors. A denied input must be checked
on the screen before deciding whether to retry. Device policy can block
either backend. OEM compatibility remains unverified.

### Running MCP on a shared host

Set `ADBK_DISABLE_FILE_PATHS=1` in the MCP server environment to reject
client-supplied recording and screenshot paths, including steps in batches
and inline replays. Path access stays enabled by default for compatibility.
Inline screenshots and snapshots still return device content. Use a dedicated
emulator, a restricted OS account and a trusted client. See [security notes](SECURITY.md).
