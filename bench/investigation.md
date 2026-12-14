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
  insertions. The server sends a byte splice against a matching revision
  and a full body after baseline loss. The client reuses parsed data only
  for identical XML. The server still traverses the tree.
- **Launch and sessions.** Device.launch caches a resolved component
  and evicts failed starts. Each measured launch force-stops the app.
  MCP caches by serial and drains active calls on EOF. The benchmark
  drives JavaScript directly, so it does not measure MCP serialization
  or agent token use.
- **Screenshots.** The server captures and compresses a bitmap per call.
  Warm full-width PNG capture had a 125.1 ms median. The server now reuses small encoding buffers and recycles bitmaps.
  API 34 checks PNG, JPEG and PNG again. Profile device allocations
  and rotation separately.
- **Memory.** The [API 34 soak](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49056645256/job/150898244947)
  checked every response and waiter queue. RSS increased about 4.9 MB
  across 1,000 snapshots. Metrics limits its event history but retains
  duration samples until reset. Long sessions should consider resetting
  metrics between reports. Investigate retained heaps over multiple
  cycles before changing percentile semantics.

## Repeated reads and immediate taps

[Raw API 34 records](results/tree-transfer.json) come from the
[#54 matrix](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49100841775/job/151038353187)
and [#55 matrix](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49317095873/job/151749979608).
Each job used one disposable emulator for both phases. The first parent
ran with full transfers and polling. The candidate used versioned
responses and event settling. Both phases measured 100 warm reads of
the confirmed screen. Each candidate also completed 100 counter taps
with a 40 ms quiet interval and an exact destination check. No samples
failed. These are sequential runs with different hosts across jobs.

| PR and operation | p50 / p95 / p99 ms | Payload bytes total | Median Node CPU µs | Median Node RSS bytes |
|---|---:|---:|---:|---:|
| #54 full | 2.22 / 43.15 / 53.47 | 1764100 | 498 | 63365120 |
| #54 incremental | 3.41 / 46.75 / 71.85 | 1623 | 582 | 66752512 |
| #54 tap | 250.62 / 352.04 / 493.55 | unmeasured | 858 | 62373888 |
| #55 full | 3.12 / 45.03 / 56.68 | 1764100 | 439 | 63418368 |
| #55 incremental | 2.90 / 45.55 / 68.86 | 1623 | 164 | 64401408 |
| #55 tap | 225.19 / 313.99 / 512.76 | unmeasured | 737 | 62009344 |

The transfer reduction is clear. Tail latency did not improve consistently.
The immediate tap p95 exceeded 150 ms in both jobs. CPU and sampled RSS
exclude the emulator. These runs do not measure cold startup.

To reproduce, check out the merge SHA in the second phase of each record
with its first parent. Run the API 34 job of emulator.yml on those
revisions. The comparison uses ci/emulator/compare-settle.mjs and
ci/emulator/journey.mjs. Tree rows are elapsed ms, response body bytes,
Node CPU µs and RSS bytes. Counter rows are count, elapsed ms, Node CPU µs
and RSS bytes. Use nearest rank. For an isolated host check run
`node bench/repeated.mjs` at #55. The first row is cold and 100 are warm.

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
