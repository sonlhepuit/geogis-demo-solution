// The guided tours press real buttons: what they change must never reach the visitor's own data.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const kept = new Map();
globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) };
const { createStore, beginDraft, endDraft, partners, setPartner } = await import('../src/lease/store.js');

function check(label) {
  const s = createStore('tour-test');
  s.setUnit('05.01', { price: 400000 });
  const before = JSON.stringify([...kept]);
  beginDraft();
  s.setUnit('05.01', { price: 1, status: 'hold' });
  s.setSettings({ commission: 3 });
  setPartner('MG01', { active: false });
  assert.equal(createStore('tour-test').unitPatch('05.01').price, 1, `${label}: the tour sees its own changes`);
  assert.equal(partners().find((p) => p.id === 'MG01').active, false);
  assert.equal(JSON.stringify([...kept]), before, `${label}: nothing is written while it runs`);
  endDraft();
  s.reload();
  assert.equal(s.unitPatch('05.01').price, 400000, `${label}: the old price is back`);
  assert.notEqual(s.unitPatch('05.01').status, 'hold');
  assert.notEqual(s.settings().commission, 3);
  assert.equal(partners().find((p) => p.id === 'MG01').active, true);
  s.setUnit('05.01', { price: 500000 });
  assert.equal(createStore('tour-test').unitPatch('05.01').price, 500000, `${label}: saving works again`);
}
check('storage');
// private window: nothing can be stored, the memory copy must be protected too
globalThis.localStorage = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() {} };
check('blocked storage');

// every screen of the landlord sits in exactly one group
const main = readFileSync(new URL('../src/lease/main.js', import.meta.url), 'utf8');
const owner = main.match(/owner: \[([^\]]+)\]/)[1].match(/\w+/g).sort();
const groups = [...main.match(/const GROUPS = \[([\s\S]*?)\n\];/)[1].matchAll(/tabs: \[([^\]]+)\]/g)].flatMap((m) => m[1].match(/\w+/g)).sort();
assert.deepEqual(groups, owner);
console.log('test-lease-tour: OK');
