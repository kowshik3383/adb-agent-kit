import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHierarchy, findNode, describe } from '../src/ui.js';
import { tree } from './mock-adb.js';

const xml = tree([
  { text: 'Log 2 activities', id: 'com.demo:id/log_btn', cls: 'android.widget.Button', clickable: true, bounds: [100, 1700, 980, 1900] },
  { text: 'Tom & Jerry > "quotes"\nline2', cls: 'android.widget.TextView', bounds: [0, 300, 1080, 400] },
  { desc: 'Back', cls: 'android.widget.ImageButton', clickable: true, bounds: [0, 0, 120, 120] },
  { text: 'Disabled', cls: 'android.widget.Button', clickable: true, enabled: false, bounds: [0, 500, 300, 600] },
  { text: 'Log', id: 'com.demo:id/log_label', bounds: [0, 700, 300, 800] },
]);

test('parses nodes, entities, quoted ">" and bounds', () => {
  const nodes = parseHierarchy(xml);
  const t = nodes.find((n) => n.text.startsWith('Tom'));
  assert.equal(t.text, 'Tom & Jerry > "quotes"\nline2');
  const b = nodes.find((n) => n.id.endsWith('log_btn'));
  assert.deepEqual([b.cx, b.cy], [540, 1800]);
});

test('ignores the trailing "UI hierchary dumped" line', () => assert.ok(parseHierarchy(xml).length >= 5));

const items = parseHierarchy(xml).map((n, ref) => ({ ...n, ref }));
test('selectors: exact text, desc, id, contains', () => {
  assert.equal(findNode(items, 'Log 2 activities').id, 'com.demo:id/log_btn');
  assert.equal(findNode(items, { text: 'back' }).desc, 'Back');
  assert.equal(findNode(items, { id: 'log_btn' }).text, 'Log 2 activities');
  assert.equal(findNode(items, { textContains: 'activities' }).text, 'Log 2 activities');
});
test('exact match beats contains; shorthand falls back to contains', () => {
  assert.equal(findNode(items, 'Log').id, 'com.demo:id/log_label');
  assert.equal(findNode(items, 'activ').text, 'Log 2 activities');
  assert.equal(findNode(items, { text: 'activ' }), null);
});
test('enabled elements are preferred; empty selector throws', () => {
  assert.equal(findNode(items, 'Disabled').enabled, false);
  assert.throws(() => findNode(items, {}), /empty selector/);
});
test('describe is compact', () => assert.match(describe({ ...items.find((n) => n.id.endsWith('log_btn')) }), /^\[\d+\] button "Log 2 activities" #log_btn \{tap\} @540,1800$/));

test('plain, Unicode and entity attributes preserve exact decoding', () => {
  const [node] = parseHierarchy('<node text="東京 > Café" content-desc="A &amp; B &#x1F680; &#10; &amp;lt;" bounds="[0,0][1,1]" />');
  assert.equal(node.text, '東京 > Café');
  assert.equal(node.desc, 'A & B 🚀 \n &lt;');
});
