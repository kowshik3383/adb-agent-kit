// The accessibility root can become active during the launch animation.
// Repeat observations only, never relaunch or interact with the screen.
export async function waitForWord(device, pkg, word, timeout = 15000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const snap = await device.snapshot({ ocr: true });
    if (snap.app === pkg && snap.ocr?.words.some(w => w.text === word)) return snap;
    if (Date.now() >= deadline) throw new Error('Canvas word missing: ' + word + '\n' + snap.text);
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}
