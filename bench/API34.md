# Matched fixture results on Android 14

Commit [f182edf](https://github.com/kowshik3383/adb-agent-kit/commit/f182edf468c8a2c0fa40d4e43545e2302f46f712)
ran on GitHub-hosted Ubuntu with Node 22.23.5. The API 34 default image
was Android 14 build 11228894, Pixel 6 profile, x86_64, 1080×2400 at 420 dpi.
Ten independent jobs each ran four tools in fixed order on one emulator,
with ten journeys per tool. Every tool completed 100 of 100 journeys.
Each journey starts a new app process. The first journey per tool in
each job is cold. Subsequent journeys are warm for the client.

ADB 1.0.41 used shell commands and XML dumps. The kit used its server.
Appium 2.19.0 used UiAutomator2 4.2.9. Maestro CLI 1.40.3 was invoked
separately for each step. The APK and application state were controlled,
but JVM startup, session reuse, synchronization policies and fixed tool
order affect timing. The numbers do not predict the speed of a single
Maestro YAML flow or another app. The fixture deliberately delays its
confirmation by 500 ms.

## Journey latency and harness resources

Latency cells show nearest-rank p50 / p95 / p99 in milliseconds. With
only ten cold observations, cold p95 and p99 are both the maximum.
CPU and RSS are warm medians for the Node harness. These exclude the
ADB CLI, JVM, Appium server and emulator, so they cannot rank whole-tool
resource consumption. RSS is sampled at completion, not peak memory.

| Driver | Cold ms (10) | Warm ms (90) | CPU ms | RSS MiB | Failures |
|---|---:|---:|---:|---:|---:|
| Raw ADB | 23985.4 / 25236.6 / 25236.6 | 23280.5 / 24630.0 / 24929.4 | 25.5 | 58.7 | 0/100 |
| adb-agent-kit | 5641.9 / 19727.1 / 19727.1 | 4857.2 / 5534.6 / 5661.8 | 35.5 | 62.2 | 0/100 |
| Appium | 9270.7 / 11014.2 / 11014.2 | 5798.3 / 6673.7 / 7210.4 | 27.0 | 71.0 | 0/100 |
| Maestro | 87294.5 / 95581.3 / 95581.3 | 86452.4 / 94916.9 / 95815.2 | 15.8 | 58.8 | 0/100 |

## Warm operation latency

Each cell shows p50 / p95 / p99 ms across 90 samples, except hierarchy
retrieval with 180 because it runs twice. The kit had the lowest median
journey latency in this experiment. Appium had lower median launch and
input latency. Tap includes checking the delayed confirmation.

| Operation | Raw ADB | adb-agent-kit | Appium | Maestro |
|---|---:|---:|---:|---:|
| launch | 3542.3 / 3987.6 / 4480.5 | 1720.7 / 2111.5 / 2325.8 | 1679.6 / 2162.2 / 2492.2 | 11586.0 / 12975.5 / 13485.3 |
| hierarchy | 2000.2 / 2091.0 / 2119.6 | 3.3 / 44.8 / 45.7 | 57.6 / 423.4 / 686.9 | 8846.6 / 9406.5 / 9504.1 |
| lookup | 2001.1 / 2090.9 / 2109.5 | 3.3 / 45.3 / 57.8 | 35.6 / 54.8 / 915.8 | 9597.4 / 10464.9 / 10494.2 |
| tap | 4385.7 / 4516.1 / 4591.3 | 957.9 / 1052.3 / 1083.2 | 1235.3 / 1346.1 / 1613.9 | 12797.8 / 13697.8 / 14086.1 |
| screenshot | 220.5 / 320.7 / 328.2 | 125.1 / 196.8 / 305.6 | 240.0 / 328.9 / 355.9 | 9750.8 / 10632.2 / 10775.8 |
| scroll | 4872.2 / 5015.9 / 5224.1 | 1212.1 / 1438.4 / 1655.5 | 1876.0 / 2423.0 / 2896.0 | 12216.9 / 13391.4 / 13745.0 |
| input | 4277.8 / 4626.6 / 4738.3 | 807.8 / 921.5 / 1054.0 | 557.1 / 587.4 / 1039.6 | 14020.2 / 15120.2 / 15709.3 |

## Reproduction and evidence

Use [the workflow instructions](README.md) at the recorded commit,
setting iterations to 10 and dispatching ten times. Each job fits the
90-minute timeout. All 100 journeys in a single job would exceed that
limit at the observed CLI invocation costs. No model processed the UI
during these tests, so agent token counts are unavailable.

Each JSON file contains the four FIXTURE_RESULT records emitted by the
job in driver order. Run `node bench/summarize.mjs` to regenerate
[the full summary](results/summary.json), including cold operation
percentiles and failure rates. The script rejects mixed configurations.

- [Run 49054468058](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49054468058) · [samples](results/api34/49054468058.json)
- [Run 49054474177](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49054474177) · [samples](results/api34/49054474177.json)
- [Run 49054480496](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49054480496) · [samples](results/api34/49054480496.json)
- [Run 49054487200](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49054487200) · [samples](results/api34/49054487200.json)
- [Run 49054493687](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49054493687) · [samples](results/api34/49054493687.json)
- [Run 49054499402](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49054499402) · [samples](results/api34/49054499402.json)
- [Run 49054505129](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49054505129) · [samples](results/api34/49054505129.json)
- [Run 49054511656](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49054511656) · [samples](results/api34/49054511656.json)
- [Run 49054517557](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49054517557) · [samples](results/api34/49054517557.json)
- [Run 49054523650](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49054523650) · [samples](results/api34/49054523650.json)
