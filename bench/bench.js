import fs from 'node:fs';
import { Device } from '../src/device.js';
import { summarize } from '../src/metrics.js';

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : def; };
const SERIAL = opt('serial', 'd9280355');
const ITER = Number(opt('iters', 6));
const BACKEND = opt('backend', 'auto');
const OUT = opt('json', 'bench/bench-after.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const d = await Device.connect({ serial: SERIAL, backend: BACKEND });
await d.animations(false);
await d.launch('com.android.settings');
await sleep(400);
await d.snapshot();
const info = await d.deviceInfo();

const samples = {};
const rec = (op, ms) => (samples[op] ||= []).push(Math.round(ms * 10) / 10);

for (let i = 0; i < ITER + 1; i++) {
  const t = performance.now(); await d.snapshot(); if (i) rec('snapshot', performance.now() - t);
}

for (let i = 0; i < ITER + 1; i++) {
  await d.key('home'); await sleep(250);
  const t = performance.now(); await d.launch('com.android.settings'); if (i) rec('launch', performance.now() - t);
  await sleep(250);
}

for (let i = 0; i < ITER + 1; i++) {
  const t = performance.now(); await d.tap('Wi-Fi'); if (i) rec('tap', performance.now() - t);
  await d.key('back'); await sleep(300);
}

await d.openUrl('https://example.com'); await sleep(1200);
await d.tap({ id: 'url_bar' }, { settle: false });
for (let i = 0; i < ITER + 1; i++) {
  const t = performance.now(); await d.type('bench', { settle: false }); if (i) rec('type', performance.now() - t);
  await d.key('escape'); await sleep(100);
  await d.tap({ id: 'url_bar' }, { settle: false });
}

for (let i = 0; i < ITER + 1; i++) {
  const t = performance.now(); await d.screenshot(); if (i) rec('screenshot', performance.now() - t);
}
for (let i = 0; i < ITER + 1; i++) {
  const t = performance.now(); await d.screenshot({ format: 'jpeg', maxWidth: 360, quality: 70 }); if (i) rec('screenshot_jpeg_360', performance.now() - t);
}

const out = {
  env: {
    host: 'Windows 10.0.26300', node: process.version, device: `${info.manufacturer} ${info.model}`,
    android: `${info.android} (SDK ${info.sdk})`, resolution: `${info.screen?.w}x${info.screen?.h}`, connection: 'USB',
    backend: info.backend, persistent: info.persistent, note: 'v0.2.0; same scenarios as bench-before.json',
  },
  iters: ITER, samples, summary: summarize(samples),
};
console.log(JSON.stringify(out.summary, null, 2));
fs.mkdirSync('bench', { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(out, null, 2));
await d.close();
process.exit(0);
