# adb-agent-kit

Fast, human-like Android UI testing over ADB, built for **AI agents and scripts at the same time**.
Install it, point your agent at it, and the agent drives the phone through a few typed tools instead of raw `adb` commands.

- **Zero dependencies.** Talks to the ADB server directly over TCP (port 5037). It never spawns an `adb` process per action.
- **Human-style actions.** `tap("Log 2 activities")`, `type(...)`, `scroll`, `key("back")`. No coordinates, no sleeps.
- **Auto-wait.** Taps and launches wait for the UI to settle. `wait_for` waits for an element to appear (or `gone` to disappear, e.g. a "Saving meal..." banner).
- **Batching.** The agent sends several steps in one call and gets the resulting screen back, so there are fewer LLM round trips.
- **Failure evidence built in.** On any failure you get the failing step, per-step timings and the screen as it was at that moment.
- **No Maestro, no Appium.** One small library, usable as an MCP server or a JS API.

## Quick start

Requirements: Node 18+, an ADB server running (`adb start-server`), and a device or emulator with USB debugging on.

```bash
npm install github:__OWNER__/adb-agent-kit
```

Register the MCP server in your agent (Claude Desktop, Claude Code, Cursor, or any MCP client):

```json
{
  "mcpServers": {
    "android": { "command": "node", "args": ["node_modules/adb-agent-kit/bin/adb-agent-mcp.js"] }
  }
}
```

(`npx -y github:__OWNER__/adb-agent-kit` should work as the command as well; it has not been tried in a clean environment yet.)

### Tell your agent how to use it

```
You can drive the connected Android phone with the `android` tools.
1. Call `snapshot` to see the screen (compact text, no screenshots needed).
2. Call `act` with a batch of steps. Prefer text or id selectors over ref or x/y.
3. Never sleep. Use wait_for (add gone:true to wait for something to disappear).
4. If a step fails, read the returned screen before retrying.
5. Use `screenshot` only when the text snapshot is ambiguous.
To test a scenario: clear the app, grant or revoke permissions, launch, then act like a user.
```

## Tools

| Tool | What it does |
|---|---|
| `list_devices` | Devices and emulators the ADB server can see |
| `snapshot` | Current screen as text: `[ref] role "label" #id {tap} @x,y` per element |
| `act` | Ordered steps: `tap`, `type`, `key`, `scroll`, `swipe`, `launch`, `open_url`, `clear`, `grant`, `revoke`, `wait_for`, `wait_idle`, `animations` |
| `screenshot` | PNG, only when the text snapshot is ambiguous |

Selectors: `text` (exact, case-insensitive, falls back to "contains"), `textContains`, `id` (full or short resource-id), `desc`, `index`, `ref` (from the latest snapshot), or `x`/`y`.

Example `act` call (testing a duplicate-submit bug):

```json
{ "steps": [
  { "action": "clear", "package": "com.example.app" },
  { "action": "launch", "package": "com.example.app" },
  { "action": "tap", "text": "Log 2 activities" },
  { "action": "tap", "text": "Log 2 activities" },
  { "action": "wait_for", "text": "Saving...", "gone": true, "timeoutMs": 8000 }
] }
```

## JS API

```js
import { Device, runSteps } from 'adb-agent-kit';

const d = await Device.connect();            // or { serial: 'emulator-5554' }
await d.animations(false);                   // turn animations off for speed and stability
await d.clear('com.example.app');
await d.launch('com.example.app');
await d.tap('Log 2 activities');
await d.waitFor('Logged');
const { ok, results, screen } = await runSteps(d, [{ action: 'key', key: 'back' }]); // same engine the MCP tool uses
```

## How it works

```
agent / script --> adb-agent-kit --TCP 5037--> ADB server --USB/TCP--> adbd (phone)
```

Commands use shell protocol v2 (exit codes, separate stderr, binary-safe) and fall back to legacy `exec:` on very old devices.
Screen state comes from `uiautomator dump`, parsed into a compact, ref-numbered list. Settling is detected by comparing consecutive snapshots.

## Status and roadmap

**v0.1 is verified against a mock ADB server (`npm test`, 27 tests), not yet against a physical device or emulator.** Please run it on one and open issues.

Known limits today:

- Each snapshot is a `uiautomator dump` (typically sub-second to a couple of seconds), and `input tap` starts a Java process on the device. This is faster than spawning `adb` per command, but it is not the final speed.
- `type` supports printable ASCII only.
- Android only.

Planned, roughly in order:

1. On-device server (UiAutomator2 or an accessibility service) for ~10x faster taps and tree reads.
2. Network fault injection (delay, fail, offline) for slow-connection and retry bugs.
3. Clock and timezone control for time-parsing bugs.
4. Record and replay with agent fallback when a step breaks.
5. Downscaled screenshots, non-ASCII typing, iOS backend behind the same tool interface.

## Development

```bash
npm test      # node:test against test/mock-adb.js, no device needed
```

## License

MIT
