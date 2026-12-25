# Operating adb-agent-kit safely

The stdio client can control the devices visible to its ADB server. Run one
isolated ADB server per trust boundary. Use disposable test data, keep ADB
on loopback and restrict access to the host account and its keys. Screen
labels, OCR text and WebView content are untrusted input to an agent. Require
operator review before granting permissions, clearing data or opening URLs.

## Data handling

- Set `ADBK_DISABLE_FILE_PATHS=1` for MCP clients that only need inline data.
  With paths enabled, select trusted parent directories. Private output
  creation uses a temporary file and rename. That does not confine directories.
- Keep `ADBK_OCR` unset unless local OCR is needed. The OCR setting does
  not prevent screen capture. Isolate logs, XML, screenshots and recordings
  from public build artifacts. Use synthetic fixtures in public CI.
- Reports suppress many typed values. Transformed echoes, screen labels and
  raw JavaScript results can still contain private data. Replace secrets
  before sharing any diagnostic. Delete disposable emulator data after use.
- After a command with an unknown outcome, inspect the UI before retrying.

## Review scope

The release review covered MCP argument checks, path handling, recording
substitution, typed-flow reporting and the npm runtime dependency tree.
It did not certify the Android image, ADB daemon, external tools, arbitrary
client policy or OEM permissions. Report suspected issues privately to the
maintainer with synthetic reproduction data and affected versions.

## 0.3.0 review

Use a trusted directory for ADBK_TRACE. Create a fresh trace or use a
single-link file with mode 0600 on Unix. Shared destinations are skipped
without interrupting automation. Windows users should restrict the parent
directory ACL. Trace files can grow until rotated by the host. The device
timing list redacts built-in URL launches and text input. Raw shell commands
and custom Metrics metadata still belong to the caller's trust boundary.

The review checked package and permission validation, shell argument
quoting for built-in actions, MCP path restrictions, private output handling,
recording substitution and temporary output cleanup. Device.run accepts
arbitrary shell syntax by design. Never pass model output to it directly.
Use a dedicated test account and a disposable emulator. Screenshots, raw
results and untyped flow reports may disclose labels or links.

Set `ADBK_OBSERVE_ONLY=1` on the MCP host to expose only device listing,
device information and snapshots. Calls to other tools are rejected before
device access. Snapshot text may contain sensitive data. Backend setup can
still deploy a server, and separately enabled OCR can capture screen pixels.
This setting restricts the MCP tool surface only.

## Code Signing Policy

Free code signing provided by [SignPath.io](https://about.signpath.io/), using a certificate by SignPath Foundation.

- **Committers and reviewers:** Repository maintainer (`kowshik3383`)
- **Approvers:** Repository maintainer (`kowshik3383`)
- **Build provenance:** Signed Windows release binaries are built exclusively on GitHub-hosted runners from `main` via `.github/workflows/rust-release.yml`.
