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
