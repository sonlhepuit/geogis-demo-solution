// Leasing Twin: offers, counter-offers, approval below the floor, signing, floor changes in the store (offline).
import assert from 'node:assert/strict';
import { createStore } from '../src/lease/store.js';
import { monthOf, rentRoll, termsOf } from '../src/lease/finance.js';
import { buildHash, parseHash } from '../src/lease/links.js';

let n = 0;
const ok = (m) => console.log(`ok ${++n} ${m}`);
const now = Date.now();
const M = monthOf(now);
const mk = () => new Map([
  ['1', { id: '1', floor: 1, area: 100, price: 500000, status: 'vacant', vacantSince: M - 5, tenant: '' }],
  ['2', { id: '2', floor: 1, area: 200, price: 500000, status: 'leased', tenant: 'T2', lease: { start: M - 30, months: 33, rent: 420000, esc: 0, free: 0 } }],
  ['3', { id: '3', floor: 1, area: 100, price: 500000, status: 'vacant', vacantSince: M - 5, tenant: '' }],
]);
const T = (x = {}) => ({ price: 500000, free: 1, months: 36, start: M + 1, esc: 3, deposit: 3, ...x });
const client = { company: 'Đơn vị thử (mô phỏng)', name: 'A', phone: '0900000001' };

{
  const s = createStore('deal-1');
  const lead = s.addLead({ unit: '1', name: 'A', phone: '0900000001', people: 10, partner: 'MG01' });
  const { deal } = s.createDeal({ unit: '1', client, leadId: lead.id, partner: 'MG01', terms: T(), asking: 500000 });
  assert.equal(deal.status, 'sent');
  assert.equal(s.leads()[0].status, 'nego');
  assert.equal(s.answerDeal(deal.id, { by: 'owner', action: 'accept' }).ok, false, 'not the landlord\'s turn');
  assert.equal(s.answerDeal(deal.id, { by: 'tenant', action: 'counter', terms: T({ price: 490000 }) }).deal.status, 'counter');
  assert.equal(s.answerDeal(deal.id, { by: 'tenant', action: 'accept' }).ok, false, 'not the tenant\'s turn');
  const r = s.answerDeal(deal.id, { by: 'owner', action: 'accept' });
  assert.equal(r.deal.status, 'agreed');
  assert.equal(r.patch.status, 'hold');
  assert.equal(s.createDeal({ unit: '1', client, terms: T(), asking: 500000 }).ok, false, 'space already agreed');
  s.requestHold({ unit: '1', partner: 'MG01', unitStatus: 'vacant' });
  const g = s.signDeal(deal.id);
  assert.equal(g.patch.status, 'leased');
  const u = mk();
  s.applyTo(u);
  assert.equal(u.get('1').status, 'leased');
  assert.equal(u.get('1').tenant, client.company);
  assert.deepEqual([u.get('1').lease.start, u.get('1').lease.months, u.get('1').lease.rent, u.get('1').lease.free], [M + 1, 36, 490000, 1]);
  assert.equal(s.leads()[0].status, 'won');
  assert.equal(s.signDeal(deal.id).ok, false, 'cannot be signed twice');
  assert.equal(s.partnerReport().find((p) => p.partner.id === 'MG01').won, 1);
  ok('offer, counter-offer, agreement, signature: unit, contract, lead and broker follow');
}
{
  const s = createStore('deal-2');
  const low = s.createDeal({ unit: '1', client, terms: T({ price: 430000, esc: 0 }), asking: 500000 }).deal;
  assert.equal(low.status, 'approval');
  assert.equal(s.answerDeal(low.id, { by: 'tenant', action: 'accept' }).ok, false, 'the tenant does not see it before approval');
  assert.equal(s.approveDeal(low.id, true).deal.status, 'sent');
  const d2 = s.createDeal({ unit: '3', client, terms: T(), asking: 500000 }).deal;
  s.answerDeal(d2.id, { by: 'tenant', action: 'counter', terms: T({ price: 400000, esc: 0 }) });
  const r = s.answerDeal(d2.id, { by: 'owner', action: 'accept' });
  assert.equal(r.deal.status, 'approval');
  assert.equal(r.patch, null, 'nothing changes on the unit yet');
  assert.equal(s.approveDeal(d2.id, false).deal.status, 'counter', 'refused: back to negotiation');
  s.answerDeal(d2.id, { by: 'owner', action: 'counter', terms: T({ price: 410000, esc: 0 }) });
  assert.equal(s.deal(d2.id).status, 'approval');
  s.approveDeal(d2.id, false);
  assert.equal(termsOf(s.deal(d2.id)).price, 400000, 'the refused offer is taken back');
  s.answerDeal(d2.id, { by: 'owner', action: 'accept' });
  assert.equal(s.approveDeal(d2.id, true).deal.status, 'agreed');
  assert.equal(s.unitPatch('3').status, 'hold');
  assert.equal(s.answerDeal(d2.id, { by: 'tenant', action: 'stop' }).patch.status, 'vacant', 'the space is free again');
  ok('below the floor: needs approval, both ways; stopping frees the space');
}
{
  const s = createStore('deal-3');
  const u = mk();
  s.applyTo(u);
  const d = s.createDeal({ kind: 'renew', unit: '2', client: { company: 'T2' }, terms: T({ price: 480000, free: 0, start: M + 3, months: 24 }), asking: 500000 }).deal;
  s.answerDeal(d.id, { by: 'tenant', action: 'accept' });
  assert.equal(s.deal(d.id).status, 'agreed');
  assert.equal(s.unitPatch('2'), null, 'a renewal does not take the unit off the market');
  s.signDeal(d.id, { current: u.get('2').lease });
  const v = mk();
  s.applyTo(v);
  assert.equal(v.get('2').lease.rent, 420000, 'the current contract runs on');
  assert.equal(v.get('2').lease.next.rent, 480000);
  assert.equal(rentRoll(v.values(), M).buckets.later.n, 1);
  ok('renewal: starts when the running contract ends');
}
{
  const s = createStore('deal-4');
  s.setUnit('2', { status: 'vacant' });
  let u = mk();
  s.applyTo(u);
  assert.equal(u.get('2').lease, null);
  assert.equal(u.get('2').vacantSince, M);
  assert.equal(u.get('1').vacantSince, M - 5);
  s.setUnit('1', { status: 'leased' });
  s.setUnit('1', { price: 510000 });
  u = mk();
  s.applyTo(u);
  assert.ok(u.get('1').lease.assumed);
  s.setUnit('1', { status: 'leased', lease: { start: M, months: 12, rent: 1, esc: 0, free: 0 } });
  s.setUnit('1', { status: 'vacant' });
  u = mk();
  s.applyTo(u);
  assert.equal(u.get('1').lease, null, 'an old contract does not come back');
  ok('status changed by hand: contract and vacancy date follow');
}
{
  const s = createStore('deal-5');
  s.setOps(19, [{ op: 'split', unit: '01', axis: 0, at: 1140 }]);
  s.setUnit('19.01A', { price: 1 });
  assert.equal(createStore('deal-5').ops(19).length, 1);
  s.setOps(19, [], ['19.01A', '19.01B']);
  assert.equal(s.ops(19).length, 0);
  assert.equal(s.unitPatch('19.01A'), null, 'edits of a removed unit go with it');
  const h = buildHash({ unit: '19.01A', floors: '19~s!01!0!1140', deal: 'D1', offer: '500000.1.36.24324.3.3', src: 'link' });
  const p = parseHash(h);
  assert.deepEqual([p.unit, p.floors, p.deal, p.offer], ['19.01A', '19~s!01!0!1140', 'D1', '500000.1.36.24324.3.3']);
  assert.equal(parseHash('#d=<img>&o=1;alert(1)').deal, null);
  assert.equal(parseHash('#d=<img>&o=1;alert(1)').offer, null);
  ok('floor changes and offers travel in a link; odd codes are refused');
}
{
  const s = createStore('deal-6');
  const u = mk();
  for (let i = 4; i < 40; i++) u.set(String(i), { id: String(i), floor: 1 + (i % 6), area: 100 + (i % 4) * 60, price: 500000, status: i % 3 ? 'vacant' : 'hold', vacantSince: M - (i % 7), tenant: '' });
  s.seed(u);
  s.applyTo(u);
  s.seedDeals(u);
  const open = s.deals({ open: true });
  assert.ok(open.length >= 1 && open.every((d) => d.sim), 'simulated deals flagged');
  assert.equal(s.seedDeals(u), false);
  s.clearSim();
  assert.equal(s.deals().length, 0);
  ok('sample deals are flagged as simulated and can be cleared');
}
console.log(`\n${n} checks passed`);
