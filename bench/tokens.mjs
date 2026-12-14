import { readFileSync } from 'node:fs';
import { getEncoding } from 'js-tiktoken';

const [tool, file] = process.argv.slice(2);
const enc = getEncoding('cl100k_base');
const prompt = 'Find CONFIRM FIXTURE on this Android screen. Return the matching label.\n';
const samples = JSON.parse(readFileSync(file === '-' ? 0 : file, 'utf8')).map(screen => ({
  bytes: Buffer.byteLength(screen),
  tokens: enc.encode(prompt + screen, [], []).length,
}));
console.log('OBSERVATION_TOKENS ' + JSON.stringify({
  tool, tokenizer: 'js-tiktoken@1.0.21/cl100k_base', prompt, samples,
}));
