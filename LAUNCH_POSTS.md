# Launch & Distribution Playbook (`adb-agent-kit`)

## 1. Publish to npm (run interactively for 2FA OTP)
```bash
npm publish
```
Once published, verify zero-install MCP works from anywhere:
```bash
npx -y -p adb-agent-kit adb-agent-mcp
```

---

## 2. MCP Directory Submissions

### `modelcontextprotocol/servers` (Community Servers PR)
Add under **Community Servers**:
```markdown
- **[adb-agent-kit](https://github.com/kowshik3383/adb-agent-kit)** - Zero-dependency Android UI automation MCP server over direct ADB TCP + optional on-device UiAutomator server (25ms UI snapshots, batch actions, self-healing replay).
```

### Smithery.ai & Glama.ai
- `smithery.yaml` is already committed in the repo root.
- Submit `https://github.com/kowshik3383/adb-agent-kit` on **smithery.ai** and **glama.ai/mcp/servers**.

---

## 3. Copy-Paste Launch Posts

### Show HN
**Title:** `Show HN: Adb-agent-kit – Zero-dependency Android MCP server (25ms UI snapshots)`

**Body:**
> I built `adb-agent-kit`, a zero-dependency Node.js MCP server and library that lets AI agents (Cursor, Claude Code, Windsurf, etc.) control Android devices over USB/emulator.
>
> Instead of spawning `adb` CLI processes or requiring Appium, it speaks the ADB host protocol directly over TCP (`127.0.0.1:5037`), keeps a persistent `shell,v2,raw:sh` session, and auto-deploys a tiny 8 KB on-device UiAutomator jar (`adbk-server.jar`) with automatic shell fallback.
>
> On a physical Xiaomi Android 16 phone over USB:
> - Warm `snapshot()`: **25 ms p50** (vs ~1–2.4 s for `uiautomator dump`)
> - Compact text tree (`[ref] role "label" #id @x,y`) + `diffSnapshots` to save LLM tokens
> - Self-healing `record` / `replay` (hard-fails on ambiguous selectors; coordinate fallback is opt-in)
>
> Quick start:
> `claude mcp add android -- npx -y -p adb-agent-kit adb-agent-mcp`
>
> Repo: https://github.com/kowshik3383/adb-agent-kit

---

### Reddit (`r/ClaudeAI` / `r/cursor`)
**Title:** `I made a zero-dependency Android MCP server so Claude/Cursor can tap & test apps on your USB phone (25ms snapshots, no Appium)`

**Body:**
> If you're building React Native / Flutter / Android apps in Cursor or Claude Code, you can hook up your phone over USB and let your agent actually tap through screens, read compact UI trees, and verify its own changes.
>
> **Why it's fast:** Talks directly to ADB over TCP + auto-deploys an 8 KB on-device UiAutomator server (~25 ms snapshots on Android 16), with automatic shell fallback.
>
> **One-line install (Claude Code):**
> `claude mcp add android -- npx -y -p adb-agent-kit adb-agent-mcp`
>
> **Cursor / Claude Desktop:**
> ```json
> {
>   "mcpServers": {
>     "android": {
>       "command": "npx",
>       "args": ["-y", "-p", "adb-agent-kit", "adb-agent-mcp"]
>     }
>   }
> }
> ```
>
> Repo: https://github.com/kowshik3383/adb-agent-kit — feedback and roasts welcome!

---

### X (Twitter)
> Built a zero-dependency Android MCP server for Cursor / Claude Code / AI agents.
>
> - Direct ADB TCP (no `adb` process spawn, no Appium)
> - 25 ms UI snapshots on a real Android 16 phone
> - Compact token-efficient trees + self-healing replay
>
> Try it in 1 command:
> `claude mcp add android -- npx -y -p adb-agent-kit adb-agent-mcp`
>
> https://github.com/kowshik3383/adb-agent-kit
