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
