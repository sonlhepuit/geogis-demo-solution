// Leasing Twin: rents, forecast, offers, comparison of options, rent roll file (offline).
import assert from 'node:assert/strict';
import * as F from '../src/lease/finance.js';

let n = 0;
const ok = (m) => console.log(`ok ${++n} ${m}`);
const near = (a, b, t = 1e-6, m = '') => assert.ok(Math.abs(a - b) <= t, `${m} ${a} vs ${b}`);
const NOW = 2026 * 12 + 11; // 12/2026

assert.equal(F.monthText(NOW), '12/2026');
assert.equal(F.monthText(NOW + 1), '01/2027');
assert.deepEqual(F.parseDate('03/2027'), { m: 2027 * 12 + 2, day: null });
assert.deepEqual(F.parseDate('15/03/2027'), { m: 2027 * 12 + 2, day: 15 });
assert.deepEqual(F.parseDate('2027-03-15T00:00:00'), { m: 2027 * 12 + 2, day: 15 });
for (const t of ['', 'abc', '13/2027', '3/27', '45/01/2027', null]) assert.equal(F.parseDate(t), null, String(t));
ok('months and dates');

// ---- leases
const l = { start: NOW - 13, months: 24, rent: 400000, esc: 5, free: 1 };
assert.equal(F.leaseEnd(l), NOW + 10);
assert.equal(F.rentOf(l, NOW - 14), 0);
assert.equal(F.rentOf(l, NOW - 13), 0, 'rent-free month');
assert.equal(F.rentOf(l, NOW - 12), 400000);
near(F.rentOf(l, NOW - 1), 420000, 1e-6, 'second year');
assert.equal(F.rentOf(l, NOW + 11), 0, 'after the end');
const renewed = { ...l, next: { start: NOW + 11, months: 12, rent: 450000, esc: 0, free: 0 } };
assert.equal(F.rentOf(renewed, NOW + 11), 450000);
assert.equal(F.monthsLeft(renewed, NOW), 22);
ok('rent by month: start, rent-free, yearly increase, end, renewal');

const U = (id, area, price, status, extra = {}) => ({ id, area, price, status, floor: 1, ...extra });
const units = [
  U('A', 100, 500000, 'leased', { lease: { start: NOW - 30, months: 32, rent: 400000, esc: 0 } }), // 1 month left
  U('B', 200, 500000, 'leased', { lease: { start: NOW - 12, months: 60, rent: 450000, esc: 0 } }), // 47 left
  U('C', 300, 500000, 'vacant', { vacantSince: NOW - 6 }),
  U('D', 100, 500000, 'hold', { vacantSince: NOW - 2 }),
];
{
  const r = F.rentRoll(units, NOW);
  near(r.collect, 40e6 + 90e6);
  near(r.loss, 150e6 + 50e6);
  near(r.lost, 150e6 * 6 + 50e6 * 2);
  near(r.occ, 300 / 700);
  near(r.wale, (40 * 1 + 90 * 47) / 130 / 12);
  assert.equal(r.buckets.m3.n, 1);
  assert.equal(r.buckets.later.n, 1);
  assert.equal(r.buckets.vacant.n, 2);
  assert.equal(F.expiryKey(units[0], NOW), 'm3');
  ok('rent roll: collected, lost per month, lost so far, remaining term');
}
{
  const f = F.forecast(units, [], { now: NOW, months: 12 });
  assert.equal(f.length, 12);
  near(f[0].signed, 130e6);
  near(f[1].signed, 130e6);
  near(f[2].signed, 90e6, 1, 'A has left');
  near(f[2].renew, 0.65 * 40e6, 1, 'expected renewal');
  near(f[7].renew, 0.65 * 40e6 + 0.35 * 50e6, 1, 'plus a re-let after the gap');
  for (const m of f) assert.ok(m.gap >= 200e6 - 1, 'empty units are not assumed to be let');
  const deal = { id: 'D1', unit: 'C', kind: 'new', status: 'agreed', rounds: [{ by: 'tenant', terms: { price: 480000, free: 1, months: 36, start: NOW + 2, esc: 0 } }] };
  const g = F.forecast(units, [deal], { now: NOW, months: 12 });
  near(g[2].deals, 0, 1, 'first month free');
  near(g[3].deals, 0.9 * 480000 * 300, 1);
  near(g[3].gap + g[3].deals, f[3].gap, 1, 'a deal eats into the gap');
  ok('forecast: signed, renewals, deals by stage, uncollected');
}
{
  const u = U('X', 100, 500000, 'leased');
  F.settle(u, NOW);
  assert.ok(u.lease.assumed && u.lease.start === NOW);
  u.status = 'vacant';
  F.settle(u, NOW + 3);
  assert.equal(u.lease, null);
  assert.equal(u.vacantSince, NOW + 3);
  ok('lease data follow the status');
}

// ---- offers
{
  const t = { price: 500000, free: 2, months: 24, start: NOW + 1, esc: 0, deposit: 3 };
  near(F.effective(t), (500000 * 22) / 24);
  near(F.effective({ ...t, free: 0, esc: 10 }), (500000 * 12 + 550000 * 12) / 24);
  near(F.contractValue(t, 100), 500000 * 22 * 100, 1);
  const c = F.cleanTerms({ price: '-5', free: '99', months: '12', esc: 'x', start: '' }, { now: NOW, asking: 500000 });
  assert.deepEqual(c, { price: 0, free: 11, months: 12, start: NOW + 1, esc: 0, deposit: 3 });
  ok('net effective rent and input limits');
}
{
  const owner = { price: 520000, free: 1, months: 36, start: NOW + 1, esc: 3, deposit: 3 };
  const tenant = { price: 470000, free: 2, months: 36, start: NOW + 1, esc: 0, deposit: 3 };
  const floor = 0.92 * 520000;
  const ideas = F.counterIdeas(owner, tenant, { floor });
  assert.ok(ideas.length >= 2, `ideas ${ideas.map((i) => i.key)}`);
  const goal = Math.max(floor, (F.effective(owner) + F.effective(tenant)) / 2);
  for (const i of ideas) {
    assert.ok(F.effective(i.terms) >= goal - 1, `${i.key} below the goal`);
    assert.ok(F.effective(i.terms) <= F.effective(owner) * 1.12, `${i.key} asks for far more than the first offer`);
  }
  const head = ideas.find((i) => i.key === 'headline');
  assert.equal(head.terms.price, 520000, 'keeps the asking price');
  assert.ok(head.terms.free >= 1);
  ok(`counter-offers of equal value: ${ideas.map((i) => `${i.key} ${i.terms.price / 1000}k/${i.terms.free}m/${i.terms.months}m/${i.terms.esc}% = ${Math.round(i.eff / 1000)}k`).join('; ')}`);
}

// ---- demand and options
{
  assert.equal(F.suits(100, 100), 1);
  assert.equal(F.suits(70, 100), 0);
  assert.equal(F.suits(200, 100), 0);
  assert.ok(F.suits(150, 100) > 0 && F.suits(150, 100) < 1);
  const leads = [20, 20, 25, 30, 60].map((people) => ({ people }));
  const small = F.demand(200, leads, [400]);
  const large = F.demand(400, leads, [200]);
  assert.ok(small.asks > large.asks && small.rate > large.rate, 'more enquiries for the smaller size');
  const crowded = F.demand(200, leads, [200, 200, 200]);
  assert.ok(crowded.rate < small.rate, 'competition from other empty units');
  const w0 = F.waitMonths(small.rate, { price: 500000, asking: 500000 });
  const w1 = F.waitMonths(small.rate, { price: 450000, asking: 500000 });
  const w2 = F.waitMonths(small.rate, { price: 500000, asking: 500000, free: 3.6 });
  assert.ok(w1 < w0 && Math.abs(w1 - w2) < 1e-6, 'a cut and rent-free months of equal value act the same');
  assert.ok(F.waitMonths(small.rate, { price: 500000, asking: 500000, since: 8 }) > w0 + 3.9, 'standing empty for long means waiting for longer');
  assert.ok(F.waitMonths(0.001, { price: 5, asking: 5 }) === 24);
  ok('waiting time from enquiries, competition and price');
}
{
  const as = { ...F.ASSUME, discount: 0, horizon: 12 };
  const e = F.evaluate({ parts: [{ area: 100, price: 100000, wait: 2, free: 1 }], capex: 5e6, commission: 1 }, as);
  near(e.collected, 9 * 10e6 - 5e6 - 10e6, 1, '9 paid months less works and commission');
  near(e.npv, e.collected, 1);
  const half = F.evaluate({ parts: [{ area: 100, price: 100000, wait: 2.5 }] }, as);
  near(half.collected, 9.5 * 10e6, 1, 'part of a month');
  const disc = F.evaluate({ parts: [{ area: 100, price: 100000, wait: 2 }] }, { ...as, discount: 10 });
  assert.ok(disc.npv < disc.collected);
  const wait = { parts: [{ area: 100, price: 100000, wait: 9 }] };
  const be = F.breakEven(wait, F.evaluate({ parts: [{ area: 100, price: 90000, wait: 3 }] }, as).npv, as);
  near(12 - be, (9 * 90000) / 100000, 0.01, 'break-even month');
  assert.equal(F.breakEven(wait, 1e12, as), null);
  ok('option value: works, commission, rent-free, discounting, break-even');
}

// ---- to-do list
{
  const deals = [{ id: 'D1', unit: 'D', kind: 'new', status: 'counter', rounds: [{ by: 'tenant', terms: { price: 450000, months: 36 } }] }];
  const t = F.tasks({ units, deals, now: NOW });
  assert.deepEqual(new Set(t.map((x) => x.kind)), new Set(['renew', 'fill', 'reply']));
  assert.equal(t.find((x) => x.kind === 'renew').unit, 'A');
  near(t.find((x) => x.kind === 'renew').gapPct, 0.2);
  assert.ok(!t.some((x) => x.unit === 'B'), 'nothing to do for a long lease');
  assert.equal(new Set(t.map((x) => x.unit)).size, t.length, 'one line per unit');
  const old = F.tasks({ units: [U('E', 100, 5e5, 'leased', { lease: { start: NOW - 30, months: 12, rent: 4e5 } })], now: NOW });
  assert.equal(old[0].kind, 'overdue');
  assert.ok(old[0].value > 0);
  ok('to-do list: what is worth the most first, one line per unit');
}

// ---- rent roll file
{
  const list = [U('05.03', 150, 500000, 'vacant'), U('05.04', 150, 500000, 'leased', { tenant: '=cmd()', lease: { start: NOW - 3, months: 36, rent: 480000, esc: 3, free: 0, deposit: 3 } }), U('06.01', 100, 500000, 'leased', { tenant: 'X', lease: { start: NOW, months: 12, rent: 1, esc: 0 } })];
  const csv = F.rentRollCsv(list);
  assert.ok(csv.includes(`"'=cmd()"`), 'formula neutralised');
  const same = F.readRentRoll(csv, list);
  assert.deepEqual(same.errors, []);
  const c4 = same.changes.find((c) => c.id === '05.04');
  assert.deepEqual([c4.lease.start, c4.lease.months, c4.lease.rent, c4.lease.esc], [NOW - 3, 36, 480000, 3]);
  const vn = 'Mã ô;Khách thuê;Ngày bắt đầu;Ngày hết hạn;Giá thuê (đ/m²/tháng);Tăng giá (%/năm)\r\n5.03;Đơn vị thử;01/01/2027;01/01/2030;"520.000";"3,5%"\r\n06.01;;;;;\r\n99.9;Ai;01/2027;02/2027;1;\r\n05.04;Lỗi;xx;02/2027;1;\r\n05.04;Ngược;03/2027;02/2027;1;';
  const r = F.readRentRoll(vn, list);
  const a = r.changes.find((c) => c.id === '05.03');
  assert.deepEqual([a.tenant, a.lease.start, a.lease.months, a.lease.rent, a.lease.esc], ['Đơn vị thử', 2027 * 12, 36, 520000, 3.5]);
  assert.equal(r.changes.find((c) => c.id === '06.01').status, 'vacant');
  assert.equal(r.errors.length, 3, r.errors.join('\n'));
  for (const [s, v] of [['520.000', 520000], ['520,000', 520000], ['520', 520000], ['520000 đ', 520000], ['1.250.000', 1250000], ['480,5', 480500], ['', null], ['abc', null]]) assert.equal(F.parseRent(s), v, s);
  assert.equal(F.readRentRoll('a,b\n1,2', list).changes.length, 0);
  assert.equal(F.readRentRoll('', list).changes.length, 0);
  ok('rent roll file: round trip, Excel habits (5.03, semicolons, 520.000, 3,5%), clear errors');
}
console.log(`\n${n} checks passed`);
