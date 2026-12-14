# Engineering handoff

## Verified merges on main

Each link in the last column is a post-merge run. The earlier implementation
notes are superseded by this evidence. No npm release was made.

| Work | PR | Merge | Checks |
|---|---|---|---|
| Dev lint, declarations, packed installation | [29](https://github.com/kowshik3383/adb-agent-kit/pull/29) | 50cea060d7516d481d885f6bf8da2677c57b32b0 | [Node](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49051142602) |
| Server waiter cleanup | [28](https://github.com/kowshik3383/adb-agent-kit/pull/28) | 63124eb45a839bd265db0e646f91bba33740028a | [Node](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49051311792), [Android](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49051330611) |
| ADB callbacks and length checks | [30](https://github.com/kowshik3383/adb-agent-kit/pull/30) | 87e4c2afb9a4648c40866b30b0f21f30265a9d5e | [Node](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49051587980) |
| Shared startup and MCP shutdown | [31](https://github.com/kowshik3383/adb-agent-kit/pull/31) | ecf19549cd3fc430132e2b06c907b3dd2ae88081 | [Node](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49051837742) |
| Destination waits and fixture | [32](https://github.com/kowshik3383/adb-agent-kit/pull/32) | e3d34eb70220f0983a154e3c438b469c964968e4 | [Node](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49052199828), [Android](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49052199829) |
| XML parser | [33](https://github.com/kowshik3383/adb-agent-kit/pull/33) | cee9637f503dc60c921e3b253a63e1fe366f2e19 | [Node](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49052981057), [Android](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49052980935) |
| Matched comparison drivers | [34](https://github.com/kowshik3383/adb-agent-kit/pull/34) | f182edf468c8a2c0fa40d4e43545e2302f46f712 | [Node](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49054410989), [benchmark](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49054410963) |
| Serial-specific forwarding | [35](https://github.com/kowshik3383/adb-agent-kit/pull/35) | aa44b14a721a5ef4f4d21c48246fc257b831ca36 | [Node](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49055288304), [Android](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49055288273) |
| Android boot readiness | [36](https://github.com/kowshik3383/adb-agent-kit/pull/36) | 0a3a2126c6085977b5e8c211f7c035a88b73442a | [Node](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49056092877), [Android](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49056092888) |
| Fallback and 1,000 snapshots | [37](https://github.com/kowshik3383/adb-agent-kit/pull/37) | 00659aad8fd364de6c8d561f0aab97a2147157f4 | [Node](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49056645277), [Android](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49056645256) |
| Reproducible 400-journey report | [38](https://github.com/kowshik3383/adb-agent-kit/pull/38) | 59b0024e6b759567a9a3a69b73c55933d27f0013 | [Node](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49057073444) |
| Server setup listener cleanup | [39](https://github.com/kowshik3383/adb-agent-kit/pull/39) | 34865838aa29b1318b806cfaa4b524aa4c7e1ea7 | [Node](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49057447133), [Android](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49057447153) |
| Destination contract | [40](https://github.com/kowshik3383/adb-agent-kit/pull/40) | 5b6ec09ddb8d47a0979f566ea9021c752eb832ad | [Node](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49058087490), [Android](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49058087567) |
| Verification record | [41](https://github.com/kowshik3383/adb-agent-kit/pull/41) | 3f7dd4ffe123e98bc65d43dc684cc2823400c660 | [Node](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49058503787) |
| Event settling | [42](https://github.com/kowshik3383/adb-agent-kit/pull/42) | 0d5bcf31f641ea9b5b18724d30ab99baf7dbcd50 | [Node](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49083470019), [Android](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49083470031) |
| Shared ADB daemon | [43](https://github.com/kowshik3383/adb-agent-kit/pull/43) | d93d7641ec07cdd5d9db3950e4b10a438fe08514 | [Node](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49084182631), [Android cancelled](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49084182599) |
| Bound peer shutdown | [44](https://github.com/kowshik3383/adb-agent-kit/pull/44) | ced12ca5bba69a75d8bd934e81c225d7153e369f | [Node](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49087277232), [Android](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49087277275) |
| Offline journey and mixed stress | [45](https://github.com/kowshik3383/adb-agent-kit/pull/45) | 726c2ed5ca73c6332665fb4f808ae2cce372ef68 | [Node](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49088538170), [Android](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49088538436) |
| Incomplete shell responses | [46](https://github.com/kowshik3383/adb-agent-kit/pull/46) | daeac57ddc142a92ae14d610b8efa69e6c3d591f | [Node](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49089880717), [Android](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49089880886) |
| Replay and stale references | [47](https://github.com/kowshik3383/adb-agent-kit/pull/47) | 2e1bade61ccb60e6675e13f9e226e13387ced803 | [Node](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49091086800), [Android](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49091086823) |
| Coverage and polling control | [48](https://github.com/kowshik3383/adb-agent-kit/pull/48) | c2742151246fe9c13dc5e092e787e93e54f43416 | [Node](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49092433801), [Android](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49092433820) |
| Extended evidence | [49](https://github.com/kowshik3383/adb-agent-kit/pull/49) | d753c9bd3f6cf43365b163cf3f67c69d01f03f71 | [Node](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49093210470) |
| Server ownership and transport recovery | [50](https://github.com/kowshik3383/adb-agent-kit/pull/50) | 3198cc4c03de6f2c16bcd6a6bb02229c15c2276b | [Node](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49094631584), [Android](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49094631581) |
| Private output and recording variables | [51](https://github.com/kowshik3383/adb-agent-kit/pull/51) | 12265fc3bfe84aa11ebb9487c360b1f2745d0452 | [Node](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49095939143), [Android](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49095939156) |
| Permission dialog and cursor editing | [52](https://github.com/kowshik3383/adb-agent-kit/pull/52) | b3fbc21945fe7a6ae8a50b5ab0e656021f7f99d4 | [Node](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49097290204), [Android](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49097290210) |
| Independent ADB endpoints | [53](https://github.com/kowshik3383/adb-agent-kit/pull/53) | 59256ab5c3b8b41528e3ba180a88cc38b5bfd095 | [Node](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49099034106), [Android](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49099034247) |
| Incremental transfer and image buffers | [54](https://github.com/kowshik3383/adb-agent-kit/pull/54) | f03d5406626c2df8a85e6e8ba3285e667350e7c6 | [Node](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49100841859), [Android](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49100841775) |
| Reuse identical parses | [55](https://github.com/kowshik3383/adb-agent-kit/pull/55) | a615ffd2f1825b6438c5d238e6efce9836bfa43b | [Node](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49317094964), [Android](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49317095873) |

The #43 API 34 job stalled during peer shutdown after the assertions.
The rerun also failed to complete. #44 bounded the wait and passed the
five-image matrix, including the peer test. The #48 tree passed 116 local
tests and the full matrix. Node 24.22.3 measured 90.96% source lines,
77.71% branches and 80.74% functions locally with `npm run coverage`.
The Node 24 workflow saves coverage.info as source-coverage.

## Reproducing the evidence

Use Node 24 and run `npm ci --ignore-scripts`, `npm run lint`,
`npm run typecheck`, `npm run check:package` and `npm test`. The last
command needs loopback sockets. No physical phone is needed. The original
17 test files had 74 passing tests on Node 24. To reproduce #28, copy
test/server-read-waiters.test.js into a detached worktree at ebc47fe.
The timeout case fails there, and the wake-up case passes on both versions.

[Android details](docs/compatibility.md) distinguish a controlled peer
exit from an unexpected crash and explicit shell selection. API 36 needed
a retry on #32 and two retries on #35 for OS dialogs. PR #36 added a
preflight for launcher readiness. All later fixture assertions remain active.

[Parser data](bench/README.md), [matched journeys](bench/API34.md) and
[performance notes](bench/investigation.md) document the measurement
boundaries. The benchmark archive download was unavailable in the work
environment. Each stored JSON batch comes from the same FIXTURE_RESULT
lines in its linked Actions log. The regression regenerates the aggregate.

## Remaining work

Issues #6, #7, #8, #9 and #25 are closed. The #52 Node 24 job timed
out before passing on retry. The #53 API 34 job passed on a fresh
emulator after a setup timeout. #55 passed 128 tests locally before
the workspace became unavailable. The last executable changes passed
four Node versions and five Android images on main.

The API 34 fixture denies a system permission request, edits Unicode
with cursor and backspace keys and exercises 500 taps with 500 reads.
Same-host clients contend for a lease per daemon endpoint and serial.
An independent host or a second daemon can still target the same device.
Verify abrupt process death, orphaned forwards and structured errors (#2, #3).

Saved recordings use numbered input variables. Public reports omit screen
evidence for flows with typing. Continue auditing shell arguments, trace
output and trusted parent directories (#12). Validate MCP arguments before
dispatch, review replay evidence and verify the release workflow without
publishing (#5, #11, #13).

[Measurements](bench/investigation.md) cover transfer, immediate taps
and delayed navigation. Profile input injection and server traversal
before changing quiet windows (#4, #23). The existing matched benchmark
has eight operations. Extend it to 20, account for child processes and
use a fixed tokenizer on a comparable agent task (#10, #22). Record a
30-second MCP demonstration and document the architecture (#14, #26).
Prototype an optional instrumentation APK and opt-in visual fallback
for inaccessible content (#21, #24). Test the APK on an owner-supplied
OEM device before claiming support.

Keep [physical validation](https://github.com/kowshik3383/adb-agent-kit/issues/1)
with the owner. No new phone or OEM support claim is warranted. No
release was published or requested.
