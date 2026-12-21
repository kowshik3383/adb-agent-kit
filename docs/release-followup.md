# Release checklist after v0.3.0

The [five-image Android matrix](https://github.com/kowshik3383/adb-agent-kit/actions/runs/50695527001) passed. Main includes ADB reconnect recovery, observation-only MCP access, multi-turn execution, a [case study and emulator demo](https://github.com/kowshik3383/adb-agent-kit/blob/main/docs/android-agent-case-study.md). This checklist tracks remaining work without changing runtime behavior.

## P1 — Performance and autonomous control

- [ ] Reach tap-and-settle p95 below 150 ms on repeated API 34 runs (#23). Keep #78 separate pending improvement. In the [100 taps per group comparison](https://github.com/kowshik3383/adb-agent-kit/actions/runs/50695735598), the 10 ms setting measured 172.71 ms and the experiment measured 184.41 ms.
- [ ] Improve autonomous stopping and recovery (#5). Rerun all [30 tasks](https://github.com/kowshik3383/adb-agent-kit/blob/main/bench/INTERACTIVE.md) and report tokens and failures. Autonomous control scored 0/30. Assisted control scored 25/30 using expected labels to stop. Keep the scores separate.

## P2 — Verification

- [ ] Review both [three-hour emulator sessions](https://github.com/kowshik3383/adb-agent-kit/actions/runs/50692403534) for errors, memory growth and latency drift. The first was running and the second queued when this draft opened. Continuous six-hour operation remains unverified.
- [ ] Finish the security and privacy review covering input handling, authentication, sensitive logs, screenshots and recordings (#12).
- [ ] Extend matched competitive benchmarks with 20-step journeys, single-flow Maestro and consistent token accounting (#10, #22).
- [ ] Check the remaining architecture, recovery, performance and developer experience issues against tests and link evidence before closing each one (#2, #3, #4, #11).

## P3 — Release and outreach

- [ ] Prepare release notes, verify a clean install from the package tarball and check GitHub and npm versions after the next release.
- [ ] Review the Show HN draft and demo claims (#26). External submission requires separate approval.

Physical phone and OEM testing (#1, #21) remains deferred under the emulator-only scope.
