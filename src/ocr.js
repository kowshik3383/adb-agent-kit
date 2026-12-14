import { execFile } from 'node:child_process';

// The PNG moves only through pipes. No caller-supplied executable or arguments.
export function recognize(png) {
  return new Promise((resolve, reject) => {
    const child = execFile('tesseract', ['stdin', 'stdout', '--psm', '11', 'tsv'],
      { timeout: 15000, maxBuffer: 2 ** 20, killSignal: 'SIGKILL' }, (error, stdout) => {
        if (error) {
          const message = error.code === 'ENOENT' ? 'install Tesseract with English language data or disable OCR' : 'local OCR failed';
          reject(Object.assign(new Error(message), { code: 'OCR_FAILED' }));
        } else resolve(stdout);
      });
    child.stdin.on('error', () => { /* reported through the child exit */ });
    child.stdin.end(png);
  });
}

export function wordsFromTsv(tsv, width, height) {
  const words = [];
  for (const row of tsv.split(/\r?\n/)) {
    const fields = row.split('\t');
    if (fields[0] !== '5' || fields.length !== 12) continue;
    const [left, top, w, h, confidence] = fields.slice(6, 11).map(Number);
    const text = fields[11].trim();
    if (!text || !Number.isFinite(confidence) || confidence < 60 || confidence > 100) continue;
    if (![left, top, w, h].every(Number.isSafeInteger) || left < 0 || top < 0 ||
        w <= 0 || h <= 0 || left + w > width || top + h > height) continue;
    words.push({ text: text.slice(0, 120), confidence, x: left + Math.floor(w / 2), y: top + Math.floor(h / 2) });
    if (words.length >= 80) break;
  }
  return words;
}

export async function withOcr(device, snapshot, read = recognize) {
  if (snapshot.items.some(item => item.text.trim() || item.desc.trim())) return snapshot;
  const png = await device.screenshot({ format: 'png' });
  if (png.length < 24 || png.toString('ascii', 12, 16) !== 'IHDR') throw new Error('invalid OCR screenshot');
  const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
  const words = wordsFromTsv(await read(png), width, height);
  const labels = words.map(word => JSON.stringify(word.text) + ' @' + word.x + ',' + word.y);
  return {
    ...snapshot, ocr: { width, height, words },
    text: snapshot.text + '\n[OCR estimates in screenshot pixels, verify before tapping]\n' + (labels.join('\n') || 'No confident words'),
  };
}
