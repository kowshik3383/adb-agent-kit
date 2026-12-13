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
- **Settling.** On [API 34](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49083470031/job/150983485516)
  each warm server tapped after ten independent app launches. All 20
  taps observed the requested destination after the 500 ms fixture delay.
  Reproduce with the API 34 job of emulator.yml at 0d5bcf3, which runs
  ci/emulator/compare-settle.mjs against the first parent and candidate.
  [Raw samples](results/settle-api34.json) include exact commits and Node
  version. Polling used 155 dumps and event settling used 20. Nearest-rank
  p50/p95/p99 in ms were 894.53/959.51/959.51 and 851.92/937.57/937.57.
  Median Node CPU fell from 11,960 to 2,833 µs. Median sampled Node RSS
  rose from 61,431,808 to 63,037,440 bytes. These are small sequential
  samples. They exclude launch, server startup and Android resource use.
  The last two percentiles are maxima. No cold-start gain is established.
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
