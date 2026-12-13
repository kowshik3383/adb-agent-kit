import { Device, type Snapshot, ShellSessionError } from 'adb-agent-kit';

export async function capture(serial: string): Promise<Buffer> {
  const device = await Device.connect({ serial, backend: 'auto' });
  try {
    const screen: Snapshot = await device.snapshot({ diff: true });
    if (screen.items.length) await device.tap({ text: 'Confirm' }, { settle: true });
    return await device.screenshot({ format: 'png' });
  } catch (error) {
    if (error instanceof ShellSessionError) console.error(error.code);
    throw error;
  } finally {
    await device.close();
  }
}

// @ts-expect-error Invalid backend must be rejected.
Device.connect({ backend: 'unknown' });
// @ts-expect-error Reference selectors require numeric IDs.
new Device().tap({ ref: 'one' });
