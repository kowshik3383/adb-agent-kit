// Some API 36 images present an ANR during first boot. Only wait for known
// OS processes, before the fixture launches. Never dismiss an app failure.
export async function waitForLauncher(device) {
  const screen = await device.snapshot();
  if (screen.app !== 'android') return;
  const title = screen.items.find(item => item.id === 'android:id/alertTitle')?.text;
  if (!["Quickstep isn't responding", "System UI isn't responding"].includes(title)) return;
  const wait = screen.items.find(item => item.id === 'android:id/aerr_wait' && item.text === 'Wait');
  if (!wait) throw new Error('Missing system Wait button for ' + title);
  console.log('Waiting for emulator startup', title);
  await device.tap({ ref: wait.ref }, { settle: false });
  await device.waitFor({ id: 'android:id/aerr_wait' }, { gone: true, timeout: 15000 });
}
