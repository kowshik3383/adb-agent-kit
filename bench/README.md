# Hierarchy parser benchmark

Run `node bench/parser.mjs > /tmp/parser.json` from a clean source checkout.
For the baseline, copy the same script from a3d54d4 into the bench directory
of a separate worktree at e3d34eb. Use the same host and Node version.
The harness checks every row's text and ID outside each timed parse.

Linux, AMD EPYC 7763, Node 24.22.3. Synthetic 125,583-byte document with
501 nodes, 50 entity-bearing labels. No Android, transport or app time.
The first parse in each fresh process is cold. Each row below includes
1,000 subsequent parses. CPU is user plus system for the Node process.
RSS includes the harness, retained samples and V8 heap. Neither run failed.

| Source | Cold ms | Warm p50 / p95 / p99 ms | Median CPU µs | Median RSS bytes |
|---|---:|---|---:|---:|
| [e3d34eb](results/parser-before.json) | 17.79 | 2.76 / 5.55 / 9.29 | 2793 | 57364480 |
| [a3d54d4](results/parser-after.json) | 10.93 | 1.92 / 3.28 / 9.04 | 1929 | 59670528 |

The baseline CPU profile placed attribute parsing and entity decoding first
and second by self samples. Skipping replacement on plain values reduced
median latency and CPU in this pair. Median RSS increased by 2.3 MB.
Single cold samples and tail percentiles are sensitive to scheduling and GC.
Do not extrapolate these results to Android operations.

The older bench-before.json and bench-after.json describe historical runs
on a different host and phone. They are separate from this experiment.

## API 34 fixture comparison

[Read the 100-journey comparison and raw evidence](API34.md).

From a checkout, dispatch the GitHub workflow with
`gh workflow run benchmark.yml -f iterations=3 -f tools="adb kit appium maestro"`.
Use 100 for longer campaigns. Split slow tools into separate runs if needed
and report separate emulator instances. PR and push checks run two journeys
for all four tools. The raw artifact contains one FIXTURE_RESULT JSON line
per tool. Only use a dedicated disposable emulator. The runner changes its
resolution, density and keyboard settings and clears the fixture's data.

The workflow builds one APK and runs the tools in the requested order on
one Pixel 6 x86_64 emulator, 1080×2400 at 420 dpi. Each journey force-stops
the fixture before timing. Cold means the first journey for a tool, including
client initialization. Warm journeys reuse sessions where supported. All
launches start a fresh app process. Maestro starts a CLI process per step.
Appium server startup and tool installation are outside the timer.

The original eight-step journey checks the ready label, retrieves the hierarchy twice around
a lookup, taps through a delayed transition, checks PNG signature and width,
scrolls row zero out of view, and verifies typed text. A failed step ends
that journey. Missing later operations have no sample. The summary reports
attempts, failures and nearest-rank p50/p95/p99 ms over successful samples.
CPU µs and RSS bytes refer only to the Node harness, excluding external
processes and the emulator. No language model participates, so token costs
are inapplicable. Short runs check functionality, not reliable tail latency.

### Extended comparison

CI runs the 20-step variant. After the original first four steps it repeats
hierarchy, lookup and screenshot four times, then completes the same tap,
screenshot, scroll and input checks. To reproduce locally on a disposable
Linux runner with the workflow tools installed, build the APK with
`bash ci/emulator/build-fixture.sh .tmp/emulator-fixture`, run
`npm ci --ignore-scripts` and use
`ANDROID_SERIAL=emulator-5554 JOURNEY_STEPS=20 ITERATIONS=2 TOOLS="adb kit appium maestro" bash bench/run-fixture.sh`.
Set JOURNEY_STEPS=8 to run the control. Use batches for long samples,
since 100 Maestro journeys can exceed the 90-minute job limit.

DRIVER_RESOURCES uses Linux RUSAGE_CHILDREN for a whole batch including
client setup, waited CLI children and the local Appium process when used.
The largest child peak RSS in KiB is a maximum for one process. Concurrent
memory, the emulator and existing ADB daemon are outside this measure.
OBSERVATION_TOKENS counts the fixed prompt plus each native hierarchy
response using cl100k_base from js-tiktoken 1.0.21 after timing. The kit
returns compact text, ADB and Appium return XML and Maestro returns CLI
text. Representation and content differ. No model runs, so these counts
measure input size only. Actual LLM usage and cost are unavailable.

For 5, 10 and 20 operation comparisons with one Maestro flow per journey, see the [matched study](MATCHED.md).
