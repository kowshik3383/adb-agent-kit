import test from 'node:test';
import { readFileSync } from 'node:fs';

function verify(records, report) {
  if (records.length !== 2) throw Error('expected two matrix runs');
  for (const [index, { trees, counter }] of records.entries()) {
    if (trees.length !== 10 || counter.length !== 100) throw Error('missing API 34 records');
    for (const [phase, label] of ['full', 'incremental', 'tap'].entries()) {
      const batches = trees.slice(5 * phase, 5 * phase + 5);
      const rows = phase === 2 ? counter.map(([count, ms, cpu, rss], i) => {
        if (count !== 501 + i) throw Error('counter gap');
        return [ms, 0, cpu, rss];
      }) : batches.flatMap((batch, i) => {
        if (batch.api !== 34 || batch.offset !== 20 * i || batch.sha !== batches[0].sha) throw Error('mixed batch');
        return batch.samples;
      });
      if (rows.length !== 100 || rows.some(row => row.length !== 4 || !row.every(Number.isFinite))) throw Error('invalid samples');
      const rank = (field, p) => rows.map(row => row[field]).sort((a,b) => a - b)[p - 1];
      const latency = [50, 95, 99].map(p => rank(0, p).toFixed(2)).join(' / ');
      const bytes = rows.reduce((sum, row) => sum + row[1], 0) || 'unmeasured';
      const cells = ['#' + (54 + index) + ' ' + label, latency, bytes, rank(2, 50), rank(3, 50)];
      if (!report.includes('| ' + cells.join(' | ') + ' |')) throw Error('incorrect summary for ' + label);
    }
  }
}

test('reproduce the two API 34 transfer and immediate tap tables', () => {
  verify(JSON.parse(readFileSync('bench/results/tree-transfer.json', 'utf8')),
    readFileSync('bench/investigation.md', 'utf8'));
});
