import test from 'node:test';
import assert from 'node:assert/strict';
import { validateToolCall } from '../src/mcp.js';

test('MCP rejects invalid calls before device dispatch', () => {
  const invalid = [
    ["act",null],
    ["act",{}],
    ["act",{"steps":[]}],
    ["act",{"steps":[{"action":"back"},{"action":"bad"}]}],
    ["act",{"steps":[{"action":"tap","x":10}]}],
    ["act",{"steps":[{"action":"tap","ref":-1}]}],
    ["act",{"steps":[{"action":"wait_idle","until":{"index":1}}]}],
    ["act",{"steps":[{"action":"wait_idle","until":{"text":"  "}}]}],
    ["act",{"steps":[{"action":"assert_text","text":""}]}],
    ["record",{"steps":[{"action":"type","value":2}],"path":"file"}],
    ["replay",{"recording":{"steps":[{"action":"clear"}]}}],
    ["replay",{"recording":{"steps":[{"action":"back"}]},"path":"file"}],
    ["replay",{"path":"f","vars":{"token":2}}],
    ["snapshot",{"serial":0}],
    ["screenshot",{"format":"svg"}],
    ["controls",{"animations":"false"}],
    ["unknown",{}],
  ];
  for (const [name, args] of invalid) assert.throws(() => validateToolCall(name, args), TypeError);
});

test('MCP accepts documented calls, including index zero, Unicode and replay variables', () => {
  const valid = [
    ["snapshot",{}],
    ["act",{"steps":[{"action":"tap","ref":0,"until":{"text":"界","index":0}},{"action":"key","key":"enter"}]}],
    ["act",{"steps":[{"action":"tap","x":0,"y":0}]}],
    ["replay",{"path":"trusted.json","vars":{"input1":"value"}}],
    ["record",{"path":"trusted.json","steps":[{"action":"type","value":"東京"}]}],
    ["act",{"steps":[{"action":"assert_text","textContains":"hi"}]}],
  ];
  for (const [name, args] of valid) assert.doesNotThrow(() => validateToolCall(name, args));
});
