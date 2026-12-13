# Performance investigation

[Parser measurements](README.md) isolate host work. The
[API 34 experiment](API34.md) measures full journeys. These inputs have
different node counts. Subtracting one measurement from the other would
not isolate ADB latency.

## What changed

On the synthetic document, most attributes do not contain an ampersand.
Skipping entity replacement on these values reduced median parse CPU by
864 µs. The full suite checks mixed escaped text, numeric code points,
Unicode and quoted angle brackets. The candidate and baseline have
separate Git SHAs and separate raw records.

## What still costs time

- **Hierarchy retrieval and transport.** The Java server serializes the
  accessibility tree on every snapshot. A client-side diff only changes
  what the agent sees. On the API 34 fixture a warm server snapshot had
  a 3.3 ms median while the raw driver, including a CLI process, dump,
  file read and parse, had a 2,000.2 ms median. These paths do different
  work. Neither number measures a single network round trip.
- **Settling.** The JS loop checks hashes at 40 ms intervals after each
  completed dump. The Java idle command calls UiAutomation.waitForIdle
  with a 200 ms quiet window. An idle source screen can precede the
  fixture's 500 ms transition. Replacing the destination check with
  that command would permit premature success. An event-driven candidate
  must still verify the destination, bound its total wait and handle
  missing events and a dead server. Compare dumps per action and the
  same journey before accepting it. The warm tap p95 here was 1,052.3 ms.
- **Incremental updates.** References currently enumerate filtered nodes
  in the most recent snapshot. They cannot safely identify nodes across
  insertions. A delta protocol needs versioned baselines and a full
  refresh after lost state, reconnect or reorder.
- **Launch and sessions.** Device.launch caches a resolved component
  and evicts failed starts. Each measured launch force-stops the app.
  MCP caches by serial and drains active calls on EOF. The benchmark
  drives JavaScript directly, so it does not measure MCP serialization
  or agent token use.
- **Screenshots.** The server captures and compresses a bitmap per call.
  Warm full-width PNG capture had a 125.1 ms median. Before reusing
  buffers, profile Android allocations at consistent resolution and check
  rotation, byte length and stale pixels. JPEG scaling changes the output.
- **Memory.** The [API 34 soak](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49056645256/job/150898244947)
  checked every response and waiter queue. RSS increased about 4.9 MB
  across 1,000 snapshots. Metrics limits its event history but retains
  duration samples until reset. Long sessions should consider resetting
  metrics between reports. Investigate retained heaps over multiple
  cycles before changing percentile semantics.

## Matched API 34 journeys

```mermaid
xychart-beta
    title "Warm journey p50 in seconds, 90 samples per driver"
    x-axis ["ADB", "Kit", "Appium", "Maestro CLI"]
    y-axis "Seconds" 0 --> 90
    bar [23.28, 4.86, 5.80, 86.45]
```

Each operation in the Maestro driver invokes the CLI. See the
[per-operation table and run links](API34.md) before comparing approaches.
