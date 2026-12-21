# Engineering review after 0.3.0

The [Node 24 run](https://github.com/kowshik3383/adb-agent-kit/actions/runs/50819174933/job/156836962066) passed 154 tests, including two fixture policy tests on #83. The authentication regression in this PR is additional. The checks below describe their tested scope. Parent issues stay open.

| Issue | Evidence | Remaining verification |
|---|---|---|
| #2 | [Pool](../test/pool-regression.test.js) covers concurrency bounds, partial startup cleanup, manual leases and shutdown during failure. | Exercise simultaneous acquisition and shutdown under sustained contention. |
| #3 | [Ownership](../test/server-owner.test.js) and [reconnect](../test/device-lock.test.js) cover endpoint isolation, death, failed startup and bounded retries. The Node run checks protocol mismatch and no replay after dispatch. | Check JAR mismatch and cleanup on both Android backends. |
| #4 and #23 | [Tree transfer](../test/tree-transfer.test.js) covers byte boundaries, invalid revisions and snapshot isolation. | Require repeated destination-verified p95 below 150 ms before adopting the experiment. |
| #5 | Node tests cover stale references, missing variables and failed post-action waits. | Report final-state scores separately for each controller. |
| #11 | [CI](../.github/workflows/test.yml) checks lint, TypeScript consumers and package installation on Linux with Node 18, 20, 22 and 24. | Verify server build reproducibility on macOS and Linux. |
| #12 | [Schema](../test/mcp-validation.test.js), [host policy](../test/mcp.test.js), [privacy](../test/privacy.test.js) and [authentication](../test/server-auth.test.js) cover invalid batches, nested file paths, observation-only dispatch, typed data, URL redaction, trace permissions and rejected handshakes. | Review external OCR tools, Windows ACLs and retention of raw screenshots and traces. |

## Security boundaries

The MCP host checks observation-only policy and validates inputs before dispatch. File-path restrictions are a separate setting. Restrict both where appropriate. Observation can still disclose screen contents. The server client checks the protocol banner, sends its token and requires READY before ping. A rejection must never include a peer's echoed token in the reported error. The loopback test checks client behavior only.

The raw shell API accepts arbitrary commands by design. Keep untrusted strings out of that API. Built-in quoting tests do not establish safety for caller-supplied shell syntax. See [security guidance](../SECURITY.md) for trusted directories and device assumptions.
