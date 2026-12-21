# Android compatibility and troubleshooting


The [post-OCR-fix run](https://github.com/kowshik3383/adb-agent-kit/actions/runs/50647637593) passed all five APIs at c7924a0. Physical devices remain unverified. The table below preserves the original measurements.
The [main matrix](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49056645256)
ran at `00659aad8fd364de6c8d561f0aab97a2147157f4` with Node 22 on Ubuntu,
default x86_64 images, KVM and the Pixel 6 hardware profile. Each row links
to the job with the fixture assertions and final PNG byte count.

| Android | API | Server and UI | PNG bytes | Automatic and explicit shell | Cleanup |
|---|---:|---|---:|---|---|
| 8 | [26](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49056645256/job/150898244902) | Pass | 82295 | Pass | Pass |
| 10 | [29](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49056645256/job/150898244612) | Pass | 78531 | Pass | Pass |
| 12 | [31](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49056645256/job/150898244792) | Pass | 77692 | Pass | Pass |
| 14 | [34](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49056645256/job/150898244947) | Pass | 75786 | Pass | Pass |
| 16 | [36](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49056645256/job/150898244874) | Pass | 73978 | Pass | Pass |

Each job installed the Java fixture, connected over ADB, checked the SDK,
launched it, confirmed the delayed transition, verified protocol ADBK/1,
captured a PNG, scrolled the first row away and entered `café 東京`.
The real server received quit. With no restart budget, the next snapshot
automatically used shell and still showed confirmation. A separate shell
connection checked the same UI. Cleanup checked the client socket, local
port and unchanged ADB forward list without inspecting every OS process.
On API 34 the same server returned 1,000 consecutive Unicode snapshots
in 18.86 s with zero queued waiters after each read. Node RSS rose from
60,219,392 to 65,138,688 bytes. Two readings cannot establish a leak.

API 36 previously presented [System UI](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49052199829)
and [Quickstep](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49055288273)
dialogs. The latter took three attempts. PR #36 added a broadcast-idle check
and a narrowly scoped startup guard for these English OS dialogs. All
five jobs above passed on the first attempt. Use
`gh workflow run emulator.yml --ref main` to repeat. The [extended matrix](https://github.com/kowshik3383/adb-agent-kit/actions/runs/49088538436)
also ran two API 34 emulators on one ADB daemon. Independent sessions
used separate forwards and Unicode values. The API 34 journey covered
grant and revoke, invalid and valid login, duplicate labels, replay,
double tap, long press and 500 taps each followed by a matching read.
The offline WebView exposed article text on this image. Other pages,
cross-origin content and OEM WebViews can expose different trees.

## Physical devices and limitations

No new physical-device verification. Historical phone results and the demo
only describe their recorded runs. [Owner validation](https://github.com/kowshik3383/adb-agent-kit/issues/1)
remains open for USB reconnects, permissions, interactive actions, replay
and extended sessions. Other images, OEM builds, physical Android hardware
and unlisted API levels are unverified by this matrix.

- Run `adb devices -l` first. Authorize the debugging prompt for an
  unauthorized device. Reconnect an offline device and specify its serial
  when multiple devices are listed.
- Inspect `await device.deviceInfo()` after the first snapshot. Startup is
  lazy. Check `serverError` and `sessionError` for failures. A missing
  legacy runner or restricted reflection can prevent startup. Try
  `backend: 'shell'` for basic actions. Shell text entry is ASCII-only.
- A stable screen can precede navigation. Supply a destination selector or
  call `waitFor`. Inspect the last snapshot on timeout, including system
  overlays. Refresh references after UI changes.
- Close devices in a finally block and check `adb forward --list` after
  interrupted runs. Avoid removing unrelated forwards.
- Accessibility snapshots cannot identify arbitrary canvas pixels. There
  is no Chromium DOM bridge, vision fallback, iOS driver or alternative
  APK server. Use a disposable emulator for the fixture benchmarks.

## Destination-verified taps on main

For a test that transitions to a previously absent label, JavaScript callers
can opt in with `await device.tap('Next', { fastTap: true, until: 'Result' })`.
The client observes the screen first and refuses an already present destination.
The updated server injects a synchronous 12 ms press and the client checks the requested
destination with a 10 ms quiet window by default. Check the returned
`settled` flag. Rendering may continue beyond that interval. Use the normal
tap for animations, repeated labels and irreversible actions. Missing or
ambiguous outcomes require a fresh observation before deciding what to do.
Older servers use their normal touch duration. This option is absent in 0.3.0.

If the destination is missing after the first quiet window, the client checks once more before waiting for a new event. This never repeats the press.
For coordinate taps, an immediate caller may pass the unmodified snapshot
used to locate the button as `before`. Only the latest snapshot from this
device, returned within 50 ms, can replace the extra preflight read. Never
reuse it after another action. The CI profile locates the button before
starting the timer for all three groups. It measures tap through destination
verification, excluding the initial observation.
