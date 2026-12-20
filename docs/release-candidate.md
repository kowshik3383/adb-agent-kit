# 0.3.0 release record

Keep client and bundled
server together. Re-read the UI on STALE_REF. Reconcile uncertain commands
against the current screen before retrying. Use stable text or content
descriptions when a recording has duplicate labels.

## Verification

- [Android API 26 through 36, five selected APIs](https://github.com/kowshik3383/adb-agent-kit/actions/runs/50657098213)
  and [Node 18, 20, 22 and 24](https://github.com/kowshik3383/adb-agent-kit/actions/runs/50657098160)
  passed on the profiling revision.
- The [matched study](../bench/MATCHED.md) covers 1,200 journeys, 1,306
  verified endurance actions and host resource limitations.
- On the [separate optimized run](https://github.com/kowshik3383/adb-agent-kit/actions/runs/50676671453),
  all 100 five-step journeys succeeded. Warm median was 3.877 s and p95 was
  4.237 s. This variant starts a known activity directly, verifies the
  foreground fixture, waits for confirmation with a 40 ms quiet interval
  and verifies input text without an additional idle wait. It does not
  change the default library or the matched study.
- The tap p95 target below 150 ms remains open. A shorter touch hold
  did not reliably reduce latency. Physical devices and OEM variants
  remain outside the tested scope.
- See the [security review](../SECURITY.md) and [model evaluation](evaluation.md).

## Release notes

The Android client can wait for a named destination and use event-driven
settling. The instrumentation APK offers another server launch path. Local
OCR is opt-in. Replay refuses ambiguous matches. Start with an isolated
emulator and test data, particularly when exposing actions through MCP.

## Show HN draft

**Show HN: adb-agent-kit – Android UI automation for agents over ADB**

I built a Node library and MCP server to let agents read and interact with
Android screens. It returns a compact list of actionable elements and can
wait for a specific destination after a tap. The repo includes a small
test APK so you can try the same workflows on an emulator.

I would like feedback on how you handle ambiguous selectors and delayed
screens. Which tasks would you use to compare agent reliability?

https://github.com/kowshik3383/adb-agent-kit

## Technical post draft — When a focused window still has no text

An Android activity can own the foreground before its first useful frame
is drawn. In our Canvas fixture, accessibility correctly returned no labels.
One OCR read could catch a blank frame, or text from a different window.

The fixture now checks the package and expected word together. While either
is missing, it takes another observation within a bounded wait. It never
replays a tap to compensate for an uncertain observation. A regression test
feeds it a blank frame, the right word in the wrong app, and finally the
right word in the fixture. A separate test proves a permanent blank fails.

This distinction also affects latency measurements. The ordinary fixture
delays confirmation by 500 ms. A target below 150 ms only makes sense on
a different screen that responds immediately. Report the stability window,
the requested destination and the observed tail latency together.
