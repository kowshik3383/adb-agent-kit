# A smaller Android screen description saved tokens. Did it help the agent finish?

An Android agent looking for a button needs a label, a way to distinguish it from its neighbors and a way to check the result. A full accessibility tree provides all that information. It can also spend much of the model’s input budget on repeated class names, empty attributes and layout details.

I built [adb-agent-kit](https://github.com/kowshik3383/adb-agent-kit) to give an MCP client a compact alternative. The interesting result came when I tried to measure whether a smaller input made the agent more capable.

## Two representations, thirty goals

I ran a local Qwen2.5 0.5B model on an Android 14 emulator fixture. Each of thirty prompts ran twice, once against XML and once against a compact screen. The order alternated. Both trials started from a clean fixture and used the same action schema. Each model call had to plan the whole interaction from one observation.

The compact arm used 9,072 input tokens. The XML arm used 71,662. Both reached the expected final screen on three tasks. The overlap was just one task. When I inspected the traces I also found one match in each arm with an unnecessary action. An agent that scrolls to the correct row and then confirms a form has satisfied the screen check while doing something the user never requested.

[Read the paired results and inspect the traces](https://github.com/kowshik3383/adb-agent-kit/blob/main/docs/evaluation.md).

## Where a second observation helps

The fixture has two buttons labeled Select. After signing in, the agent can inspect their descriptions and choose Choice Two. It can then check for Selected Two before opening the next page. That gives the controller a concrete reason to proceed. If a connection breaks during a tap, the app may already have received the event. Repeating the tap could increment a counter twice. The safer response is to stop, observe and reconcile the result.

A separate latency test measures the whole journey over MCP stdio, including JSON serialization, device communication and the response. Inference and app startup are outside that clock. This separation matters because a slow model and a slow Android transition need different fixes.

## How to read the benchmark

The [matched study](https://github.com/kowshik3383/adb-agent-kit/blob/main/bench/MATCHED.md) ran four drivers at three lengths, with 100 attempts per combination. In the 20-operation case, warm medians were 5.01 seconds for the kit, 7.08 for Appium, 23.11 for Maestro and 36.45 for raw ADB. Maestro ran one YAML flow per journey. The longer sequences repeat lookups and screenshots. Client reuse, startup costs and the fixed order all affect those figures.

Those measurements describe a synthetic Android fixture. They cannot predict model task completion or behavior on a particular manufacturer’s phone. To try it yourself, start an isolated Android emulator, connect the MCP client using the README and ask it to describe the visible controls before allowing any actions.

## Timing a complete MCP interaction

The [API 34 run](https://github.com/kowshik3383/adb-agent-kit/actions/runs/50692718071)
launched the fixture outside the timer. The clock started before requesting
the login screen from a real MCP child process and stopped after the final
WebView snapshot returned. Every journey signed in with Unicode input,
selected the second of two identically labeled controls and opened an
offline page. The assertions checked both the resulting text and that
the typed value stayed out of the login response.

| Operation | Warm median | Warm p95 |
|---|---:|---:|
| Initial screen | 88 ms | 156 ms |
| Sign-in batch | 1,438 ms | 1,554 ms |
| Select by description | 364 ms | 401 ms |
| Open offline page | 593 ms | 626 ms |
| Full journey including final snapshot | 2,526 ms | 2,581 ms |

The first journey took 2,979 ms and is excluded from the warm figures.
There are ten warm journeys, so nearest-rank p95 is the slowest sample.
The recorder measures each full journey independently. Adding stage medians
will not reproduce the total. [Raw timings](../bench/results/verified/mcp-50692718071.jsonl)
are in milliseconds. The [30-second visual walkthrough](android-demo.mp4)
uses edited screenshots of the simpler confirmation fixture in two display
configurations. It is separate from the timed MCP run.
