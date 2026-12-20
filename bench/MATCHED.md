# Matched single-flow journeys on Android 14

All 1,200 journeys succeeded. Each cell shows warm median / p95 seconds.
Each length ran in its own GitHub Actions job with 100 attempts per tool.
Exclude the first cold client trial and use nearest ranks on the remaining
99. The app starts fresh each time. All tools run in fixed order on the
same emulator within a job. Differences across lengths include runner noise.

| Steps and run | adb-agent-kit | Appium | Maestro | Raw ADB |
|---|---:|---:|---:|---:|
| [5](https://github.com/kowshik3383/adb-agent-kit/actions/runs/50648381472) | 4.564 / 4.836 | 5.341 / 5.698 | 20.823 / 21.301 | 16.984 / 17.385 |
| [10](https://github.com/kowshik3383/adb-agent-kit/actions/runs/50648388003) | 4.521 / 4.794 | 5.571 / 6.186 | 20.864 / 21.727 | 22.861 / 23.166 |
| [20](https://github.com/kowshik3383/adb-agent-kit/actions/runs/50648393477) | 5.010 / 5.386 | 7.082 / 7.457 | 23.108 / 23.754 | 36.449 / 36.735 |

![Journey duration by tool and length](results/matched/benchmark.png)

The [workflow](../.github/workflows/benchmark.yml) ran the matched protocol
at d75b1fa. Dispatch it with 100 iterations, all four tools and one size at a
time. Launch, confirmation, screenshot, scroll and text input form the base.
Each additional five operations repeat three visible lookups and two captures.
Maestro executes one YAML flow per journey, including CLI startup. Appium
and the kit reuse client sessions. These synthetic results do not establish
performance on other apps, OEM devices or AI tasks. Keep the older per-step
[8-operation study](API34.md) separate.

[Raw samples and CSV](results/matched/) include child process CPU seconds
for the entire batch and largest child peak RSS in MiB. The resource numbers
exclude emulator costs and do not represent total concurrent memory.

## Endurance and tap latency

A [separate API 34 run](https://github.com/kowshik3383/adb-agent-kit/actions/runs/50647841404)
at eb64125 completed 1,306 alternating immediate transitions in 3,602 seconds.
Default p95 was 377.5 ms for 654 actions. With a 40 ms quiet window and
an explicit destination it was 169.0 ms for 652 actions. The regular comparison
app intentionally delays its result by 500 ms. Do not combine the timings.

The [trace](results/matched/endurance.jsonl) shows four active Node resources
throughout. Median RSS rose from 57.3 MiB in the first 100 samples to
59.0 MiB in the last 100. One run cannot rule out leaks. Socket recovery
took 524 ms and explicit app restart took 860 ms. The [later main profile](https://github.com/kowshik3383/adb-agent-kit/actions/runs/50657098213)
reported 228.5 ms at 40 ms and 205.0 ms at 10 ms. The sub-150 ms goal
remains open. No default timing was changed.
