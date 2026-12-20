# Local model control on Android 14

Each trial starts on a specified fixture screen. The model sees the goal,
compact screen, action history and a menu derived from the current controls.
The driver takes a fresh observation after acting. It can report a rejected
choice or unchanged state back to the model. An uncertain dispatch stops
the trial. Each task gets at most 30 turns and 120 seconds.

Both runs used Qwen2.5 3B via Ollama on GitHub-hosted CPUs, six shards of
five tasks apiece. The model digest was
`357c53fb659c5076de1d65ccb0b397446227b71a42be9d1603d46168015c9e4b`.
The elapsed column sums trial durations across shards. Token counts include
repeated observations and history as reported by Ollama.

| Controller | Final states matched | Input tokens | Output tokens | Replans | Elapsed (s) |
|---|---:|---:|---:|---:|---:|
| [Model chooses when to stop](https://github.com/kowshik3383/adb-agent-kit/actions/runs/50692533286) | 0/30 | 94,325 | 4,334 | 18 | 3,172.414 |
| [Assisted](https://github.com/kowshik3383/adb-agent-kit/actions/runs/50694145637) | 25/30 | 23,903 | 1,354 | 0 | 1,062.079 |

The model sometimes continued through the desired state. On counter tasks
it repeatedly tapped Increment. A transient match earns no credit. A final
observation must contain every expected text in the fixture app within the
deadline, without a controller error. This tests visible outcomes only.
It cannot prove an intermediate edit or exact action order.

The assisted controller uses task-specific rules to limit actions and
input literals. It also uses the **same expected labels as the scorer**
to decide when to stop. Those labels are withheld from the model prompt.
This measures a controller with a known success condition. It cannot
establish autonomous success on unfamiliar apps. The earlier one-shot
0.5B comparison changed both model and protocol.

Three scroll tasks (rows 35, 48 and 59) timed out after direction changes.
The remaining misses were editing 東x京 before sign-in and choosing the
second option after login. Both sequences ran out of permitted actions.

## Reproduce

Run the fixture benchmark workflow manually with `interactive` enabled.
For the assisted condition enable `assisted`. Use only the disposable CI
emulator. The fixture resets application state and exercises permissions.
Keep the six shards together per run. Score the saved rows from the project root.

```sh
node bench/score-interactive.mjs bench/results/verified/50692533286.jsonl
node bench/score-interactive.mjs bench/results/verified/50694145637.jsonl
```
