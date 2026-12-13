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

The last runtime commit above passed 100 local tests on Node 24.22.3.
All four Node lanes and five emulator jobs passed on that exact merge.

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

[Issue 25](https://github.com/kowshik3383/adb-agent-kit/issues/25) was
closed after the consumer checks and five-API fixture passed. Use the
[roadmap](ROADMAP.md) for open work. In particular, test multiple devices
on the same daemon, induced daemon loss, mixed-action stress and extended
fixture flows. Profile event-driven settling against a visible destination
before changing defaults. A separate agent-driven experiment needs a
fixed prompt and tokenizer. The direct drivers do not generate tokens.
Whole-tool CPU and peak memory still require measurements outside Node.

Keep [physical validation](https://github.com/kowshik3383/adb-agent-kit/issues/1)
with the owner. No new phone or OEM support claim is warranted. No
release was published or requested.
