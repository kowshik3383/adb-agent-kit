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
