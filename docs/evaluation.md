# Paired Android agent evaluation

Use the [30 tasks](../bench/agent-tasks.mjs) on an isolated API 34 fixture.
Clear the fixture before each trial. Start MainActivity for main and
JourneyActivity for login. For home, sign in as 東京 first. Leave camera
permission unset. Wait for the initial UI before starting the clock.

Give the model only the prompt, observation and identical action schemas.
Alternate which observation format goes first by task ID. Pin model version,
sampling settings, fixture commit and the same 30 action / 120 second limit.
Disable screenshots and OCR for both arms. Log every model call, including
retries. Obtain token totals from model usage and final labels independently
from the device. Use empty labels on timeout. Never provide expected labels
to the model. Keep sensitive traces outside public artifacts.

Call `score(rows)` with 60 records containing id, mode (compact or xml),
app, visible (final exact text array), inputTokens, outputTokens, retries
and elapsed integer ms. Compare completions out of 30 and total token costs
including failures. The score measures final states only. Review traces for
required intermediate steps before reporting task completion. Synthetic
scorer tests do not establish model performance.

## Android 14 pilot with a local CPU model

[Run 50678262380](https://github.com/kowshik3383/adb-agent-kit/actions/runs/50678262380)
at 6caa66d used Qwen2.5 0.5B via Ollama on six GitHub-hosted runners.
All reported model digest `a8b0c51577010a279d933d14c2a8ab4b268079d44c5c8830c0a93900f1827c67`.
Each runner executed five paired goals. The model generated one constrained
plan from one screen per trial. The harness executed allowed operations
through the JavaScript API. This measures single-turn planning on a synthetic
fixture. It does not evaluate interactive MCP clients or replanning.

| Observation | Final state matches | Input tokens | Output tokens | Total trial seconds | Missing element errors |
|---|---:|---:|---:|---:|---:|
| Compact | 3/30 | 9,072 | 1,539 | 154.470 | 16 |
| XML | 3/30 | 71,662 | 1,136 | 724.027 | 18 |

Compact input used 87.3% fewer tokens in this run. Only goal 22 succeeded
in both modes. Compact matched IDs 5, 22 and 24. XML matched 4, 10 and 22.
Compact goal 5 also confirmed the fixture after scrolling. XML goal 22
scrolled after opening the page. A stricter review excluding extra actions
would leave two successes per format. The low scores limit generalization.

The totals include failures and model load time when incurred. No model
calls were retried. One fixture reset was repeated before inference.
No trial exceeded 120 seconds. The model had 8,192 context tokens, a
384-token output limit, seed 42 and temperature 0. The [trial log](../bench/results/verified/50678262380.jsonl)
contains executed actions, final state evidence and model usage. Earlier
incomplete runs using a larger model or shared sessions are excluded.
To repeat, dispatch the fixture benchmark with the agent option enabled.
Record the digest because the model tag can change.

From the repository root, reproduce totals with Node 22.

```sh
node --input-type=module <<'JS'
import { readFileSync } from 'node:fs';
import { score } from './bench/agent-tasks.mjs';
const raw = readFileSync('bench/results/verified/50678262380.jsonl', 'utf8');
console.table(score(raw.trim().split('\n').map(JSON.parse)));
JS
```
