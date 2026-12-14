import { Device, DevicePool, type Snapshot, ShellSessionError } from 'adb-agent-kit';

export async function capture(serial: string): Promise<Buffer> {
  const device = await Device.connect({ serial, backend: 'auto' });
  try {
    const screen: Snapshot = await device.snapshot({ diff: true, ocr: false });
    screen.ocr?.words.map(word => word.confidence.toFixed(2));
    if (screen.items.length) await device.tap({ text: 'Confirm' }, { until: { text: 'Confirmed' }, settle: true });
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
// @ts-expect-error Snapshot references expire across screen transitions.
new Device().waitIdle({ until: { ref: 1 } });
// @ts-expect-error Index alone does not identify a destination.
new Device().tap('Save', { until: { index: 1 } });


export async function checkPool(serials: string[]): Promise<string[]> {
  const pool = await DevicePool.connect({ serials, concurrency: 2, backend: 'auto' });
  try {
    const lease = pool.acquire();
    try {
      await lease.device.snapshot();
    } finally {
      lease.release();
    }
    const results = await pool.runOnAll(async device => (await device.snapshot()).hash);
    return Array.from(results, ([serial, result]) =>
      result.ok ? result.value : serial + ': ' + result.error);
  } finally {
    await pool.close();
  }
}
