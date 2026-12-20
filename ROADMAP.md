# Roadmap


See the [candidate checklist and validation evidence](docs/release-candidate.md).
See the [verification record](AGENT_HANDOFF_AND_STATUS.md) and
[Android evidence](docs/compatibility.md). An implemented subtask does
not close its parent issue.

## Available today

- Replay rejects ambiguous healing targets, supports variables and requires
  explicit coordinate fallback. Read-only step retries are opt-in.
- The CLI runs flows and writes JSON or JUnit. DevicePool drains leases.
- The client caches launch components and evicts failed starts. MCP caches
  devices, expires idle connections and drains active calls at EOF.
- ADBK/1 checks the server banner, token and ping. Startup is shared per
  Device. The client attempts orphan cleanup and bounded reconnects.
- Node 18/20/22/24 run lint, strict consumer checks, package installation
  and tests. The Android fixture covers five emulator APIs.
- Taps can wait for a named destination. The server uses accessibility events with a polling fallback.

## Reliability and test coverage

- [Owner device checks](https://github.com/kowshik3383/adb-agent-kit/issues/1)
  include USB recovery, OEM restrictions, permissions and sustained use.
- [Architecture](https://github.com/kowshik3383/adb-agent-kit/issues/2) and
  [server lifecycle](https://github.com/kowshik3383/adb-agent-kit/issues/3)
  still need consistent structured error coverage, killed-client recovery
  and cross-host coordination. Same-host startup now uses a lease per ADB endpoint and serial.
- [Mock transport](https://github.com/kowshik3383/adb-agent-kit/issues/6)
  covers daemon replacement, truncated shell output and split exit markers.
  [Emulators](https://github.com/kowshik3383/adb-agent-kit/issues/7)
  cover simultaneous API 34 devices and induced fallback.
- The [fixture](https://github.com/kowshik3383/adb-agent-kit/issues/8)
  covers login, duplicate labels, WebView, failures and permissions.
  [API 34 tests](https://github.com/kowshik3383/adb-agent-kit/issues/9) verify cursor editing and permission denial.

## Performance and product work

- [Performance](https://github.com/kowshik3383/adb-agent-kit/issues/4)
  now includes versioned XML transfers and bounded image buffer reuse.
  Measure MCP response size, cold launch and server traversal. [Event-driven settling](https://github.com/kowshik3383/adb-agent-kit/issues/23)
  reduced dumps on a delayed transition. The immediate counter still needs
  a p95 below 150 ms. See [measurements](bench/investigation.md).
- [Comparisons](https://github.com/kowshik3383/adb-agent-kit/issues/10)
  and [longer journeys](https://github.com/kowshik3383/adb-agent-kit/issues/22)
  now include [1,200 matched trials](bench/MATCHED.md) with child resource accounting.
  Whole-system measurements and broader application coverage remain open.
- [Agent work](https://github.com/kowshik3383/adb-agent-kit/issues/5)
  includes richer stale-reference detection, recording review and retry
  evidence. [Developer experience](https://github.com/kowshik3383/adb-agent-kit/issues/11)
  includes explicit pool status in MCP and broader declaration coverage.
- [Security](https://github.com/kowshik3383/adb-agent-kit/issues/12),
  [release checks](https://github.com/kowshik3383/adb-agent-kit/issues/13)
  and [documentation](https://github.com/kowshik3383/adb-agent-kit/issues/14)
  include a [scoped review](SECURITY.md) and clean package installation tests.
  Further review is needed for external tools and OEM-specific permissions. CI stores Node 24 source coverage. See the
  [version policy](CHANGELOG.md).
- [APK server](https://github.com/kowshik3383/adb-agent-kit/issues/21),
  [WebView or vision](https://github.com/kowshik3383/adb-agent-kit/issues/24)
  and [MCP demo](https://github.com/kowshik3383/adb-agent-kit/issues/26)
  have different coverage. The instrumentation backend and local OCR have fixture tests. Broader WebView support and an MCP walkthrough remain open.

## Unscheduled ideas

iOS through WebDriverAgent, accessibility audits, reversible network, GPS
and locale controls, recording and trace viewing, and APK management are
unverified ideas without delivery commitments.
