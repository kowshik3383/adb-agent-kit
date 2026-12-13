#!/usr/bin/env node
import fs from 'node:fs';
import { writePrivate } from '../src/privacy.js';
import { Device, listDevices, adbAddress, runSteps, formatResult } from '../src/index.js';
import { replaySteps, formatReplay } from '../src/replay.js';
import { toJsonReport, toJunitXml } from '../src/reporter.js';

const args = process.argv.slice(2);
const cmd = args[0];

function flag(name) {
  const i = args.indexOf(name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : null;
}

function hasFlag(name) {
  return args.includes(name);
}

if (!cmd || cmd === '--help' || cmd === '-h') {
  console.log(`adb-agent — Android UI automation CLI

Usage:
  adb-agent devices
  adb-agent info [--serial <id>]
  adb-agent run <flow.json> [--serial <id>] [--json] [--junit <out.xml>] [--allow-coordinates]`);
  process.exit(0);
}

if (cmd === 'devices') {
  const devs = await listDevices(adbAddress(process.env));
  for (const d of devs) console.log(`${d.serial}\t${d.state}`);
  process.exit(0);
}

if (cmd === 'info') {
  const d = await Device.connect({ serial: flag('--serial') || undefined });
  try {
    console.log(JSON.stringify(await d.deviceInfo(), null, 2));
  } finally {
    await d.close();
  }
  process.exit(0);
}

if (cmd === 'run') {
  const file = args[1];
  if (!file || file.startsWith('--')) {
    console.error('Usage: adb-agent run <flow.json> [--serial <id>] [--json] [--junit <out.xml>]');
    process.exit(2);
  }
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const d = await Device.connect({ serial: flag('--serial') || undefined });
  let res;
  try {
    if (Array.isArray(data)) res = await runSteps(d, data);
    else if (data && Array.isArray(data.steps)) res = await replaySteps(d, data, { vars: JSON.parse(process.env.ADBK_REPLAY_VARS || '{}'), allowCoordinates: hasFlag('--allow-coordinates') });
    else throw new Error('flow.json must be an array of steps or a recording object { version, steps }');
  } finally {
    await d.close();
  }
  const junitPath = flag('--junit');
  if (junitPath) writePrivate(junitPath, toJunitXml(res, { suiteName: file }));
  if (hasFlag('--json')) console.log(toJsonReport(res));
  else console.log(Array.isArray(data) ? formatResult(res) : formatReplay(res));
  process.exit(res.ok ? 0 : 1);
}

console.error(`Unknown command: ${cmd}. Run adb-agent --help.`);
process.exit(2);
