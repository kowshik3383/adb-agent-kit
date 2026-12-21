# Release checklist after v0.3.0

The [five-image Android matrix](https://github.com/kowshik3383/adb-agent-kit/actions/runs/50695527001) passed. Main includes ADB reconnect recovery, observation-only MCP access, multi-turn execution, a [case study and emulator demo](https://github.com/kowshik3383/adb-agent-kit/blob/main/docs/android-agent-case-study.md). This checklist tracks remaining work without changing runtime behavior.

## P1 — Performance and autonomous control

- [ ] Keep #78 separate until repeated p95 below 150 ms (#23). The [latest API 34 profile](https://github.com/kowshik3383/adb-agent-kit/actions/runs/50821842842) verified all 300 transitions. The 10 ms control measured 163.18 ms and the opt-in synchronous press measured 175.12 ms.
- [x] Reran all 30 tasks with the goal-constrained fixture controller (#5, #83). The [latest run](https://github.com/kowshik3383/adb-agent-kit/actions/runs/50824840782) matched 30/30 with 22,240 input tokens, 1,180 output tokens and zero rejected plans. Previous iterations scored 24/30, 29/30 and 29/30. This controller uses goal-specific rules and can force stops. Keep it separate from the model-only baseline (0/30) and expected-label assisted run (25/30). Generalization remains open.

## P2 — Verification

- [x] Reviewed [two independent three-hour API 34 sessions](https://github.com/kowshik3383/adb-agent-kit/actions/runs/50692403534) using [the raw JSONL analysis](https://github.com/kowshik3383/adb-agent-kit/actions/runs/50819173583/job/156836924461). Both passed with consecutive action IDs (3,924 and 3,913). Comparing the first and last 100 per group, 40 ms p95 fell from 164.3 to 154.8 ms and 183.1 to 175.3 ms. At 180 ms it moved from 369.9 to 371.7 ms and 378.5 to 377.1 ms. Mean Node RSS grew about 2.7 MiB in each session. Peak active resources in those windows held at four. These samples cannot rule out leaks or demonstrate uninterrupted six-hour operation.
- [ ] Follow up on the scoped security review in #84. Rejected authentication, host policy, redaction and private outputs have regression coverage. External tools, Windows permissions and raw artifact retention remain open (#12).
- [ ] Extend matched competitive benchmarks with 20-step journeys, single-flow Maestro and consistent token accounting (#22, including the former #10).
- [x] Mapped existing tests and outstanding validation for #2, #3, #4 and #11 in [the engineering review](https://github.com/kowshik3383/adb-agent-kit/pull/84). Keep those parent issues open for the remaining checks.

## P3 — Release and outreach

- [ ] Prepare release notes, verify a clean install from the package tarball and check GitHub and npm versions after the next release.
- [ ] Review the Show HN draft and demo claims (#26). External submission requires separate approval.

Physical phone and OEM testing (#1, #21) remains deferred under the emulator-only scope.
