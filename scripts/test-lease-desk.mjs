// Running the building: viewings, packages, deposits, handover, meters, invoices, repairs, services, rooms, seats.
import assert from 'node:assert/strict';
import { createStore } from '../src/lease/store.js';
import { createDesk, planPackage, visitIcs, contractHtml, invoiceHtml, invoicesCsv, paidOf, invoiceState, servicePrice, addDays, CHECKLIST, may } from '../src/lease/desk.js';
import { BUILDINGS, floorsOf, planOfType, resourcesOf, floorCode, askingRent } from '../src/lease/towers.js';
import { monthOf, seedLease } from '../src/lease/finance.js';

let now = new Date(2027, 2, 16, 8, 0).getTime(); // a Tuesday morning
const m = monthOf(now);
const info = BUILDINGS.find((b) => b.id === 'm1');
const floors = floorsOf(info.levels);
const plans = Object.fromEntries(floors.map((f) => [f.key, planOfType(f.key)]));
const units = new Map();
let k = 0;
for (const f of floors)
  for (const a of plans[f.key].areas) {
    const id = `${floorCode(f.n)}.${a.name}`;
    const price = askingRent(f.use, f, () => 0.5, 32);
    const leased = ++k % 3 !== 0;
    units.set(id, { id, floor: f.n, use: f.use, area: a.area, poly: a.poly, price, status: leased ? 'leased' : 'vacant', tenant: leased ? `Khách ${id} (mô phỏng)` : '', lease: leased ? seedLease(price, () => 0.4, m) : null });
  }
const store = createStore('desk-test');
const res = resourcesOf({ floors, plans });
const d = createDesk({ store, building: { id: 'm1', name: info.name }, units, profile: info.profile, resources: res, clock: () => now });
const apply = () => store.applyTo(units, now);
const today = d.today();
assert.equal(today, '2027-03-16');

// ---- the simulated start is consistent
assert.ok(d.invoices().length > 60 && d.invoices().every((x) => x.sim && x.m === m - 1));
assert.ok(d.invoices().every((x) => Math.abs(x.lines.reduce((s, l) => s + l[2], 0) + x.vat - x.total) < 2));
assert.ok(d.agenda().overdue.length > 0 && d.agenda().debt > 0);
assert.ok(JSON.stringify(store.svc()).length < 250000, 'fits in the browser store');

// ---- viewings
assert.deepEqual(d.slots('2027-03-21'), [], 'closed on Sunday');
assert.equal(d.slots(addDays(today, -1)).filter((s) => s.free).length, 0);
const day = addDays(today, 3);
const free = [...units.values()].find((u) => u.status === 'vacant').id;
d.as('tenant');
const v = d.addVisit({ unit: free, day, time: '09:15', name: 'An' });
assert.ok(v.ok);
assert.ok(d.addVisit({ unit: free, day, time: '09:15', name: 'Bình' }).ok);
assert.equal(d.addVisit({ unit: free, day, time: '09:15', name: 'Chi' }).reason, 'full');
assert.equal(d.setVisit(v.visit.id, 'ok').reason, 'perm', 'a visitor cannot confirm');
d.as('leasing');
assert.ok(d.setVisit(v.visit.id, 'ok', { day, time: '10:00' }).ok);
assert.equal(d.slots(day).find((s) => s.time === '09:15').free, 1);
const ics = visitIcs(v.visit, 'Tòa, M1', now);
assert.match(ics, /DTSTART:20270319T030000Z/);
assert.match(ics, /Tòa\\, M1/);
assert.match(d.outbox()[0].text, /xác nhận/);

// ---- package of several floors
const on = (n) => [...units.values()].filter((u) => u.floor === n);
for (const u of on(10)) Object.assign(u, { status: 'vacant', lease: null });
for (const u of on(11)) Object.assign(u, { status: 'leased', lease: { start: m - 30, months: 36, rent: 5e5, esc: 0, free: 0, deposit: 3 } });
const picked = [...on(10), ...on(11)];
const P = planPackage({ picked, all: [...units.values()], start: m + 1, months: 36, esc: 0 });
assert.deepEqual(P.floors, [10, 11]);
assert.equal(P.off, 5);
assert.deepEqual(P.phases.map((x) => x.m), [m + 1, m + 6]);
const hand = on(10).reduce((s, u) => s + u.area * u.price * 0.95 * 36, 0) + on(11).reduce((s, u) => s + u.area * u.price * 0.95 * 31, 0);
assert.ok(Math.abs(P.sum - hand) < 1, 'total by hand');
assert.equal(planPackage({ picked: on(10), all: [...units.values()], start: m, months: 60 }).off, 5, 'one floor 3% + long term 2%');
assert.equal(planPackage({ picked: [...units.values()].filter((u) => u.status === 'vacant').slice(0, 1), all: [...units.values()], start: m, months: 60 }).off, 0);
d.as('tenant');
const g = d.askPackage({ picked: picked.map((u) => u.id), start: m + 1, months: 36, esc: 0, client: 'Doanh nghiệp DN-90' });
assert.ok(g.ok);
assert.equal(d.setPackage(g.pack.id, 'ok').ok, false);
d.as('manager');
assert.equal(d.setPackage(g.pack.id, 'signed').ok, false, 'not before approval');
assert.ok(d.setPackage(g.pack.id, 'ok').ok);
apply();
assert.ok(on(10).every((u) => u.status === 'hold') && on(11).every((u) => u.status === 'leased'));
assert.ok(d.setPackage(g.pack.id, 'signed').ok);
apply();
assert.ok(on(10).every((u) => u.status === 'leased' && u.tenant === 'Doanh nghiệp DN-90' && u.lease.months === 36));
assert.equal(d.nextPart(g.pack.id).ok, false);
now = new Date(2027, 8, 2, 9).getTime();
for (const u of on(11)) store.setUnit(u.id, { status: 'vacant', lease: null });
apply();
assert.ok(d.nextPart(g.pack.id).ok);
apply();
assert.ok(on(11).every((u) => u.lease.start === m + 6 && u.lease.start + u.lease.months === m + 37), 'one end date');
now = new Date(2027, 2, 16, 8, 0).getTime();

// ---- deposit of a new contract starts at zero
const u10 = on(10)[0].id;
const c = d.contracts().find((x) => x.unit === u10);
assert.equal(c.paid, 0);
assert.equal(d.as('tech').payDeposit(u10, 1e6).reason, 'perm');
assert.ok(d.as('account').payDeposit(u10, 1e12).ok);
assert.equal(d.contracts().find((x) => x.unit === u10).paid, c.due, 'never more than due');
assert.equal(d.payDeposit(u10, 5).ok, false);

// ---- handover: nothing signed before every line is checked; what is wrong becomes a repair ticket
d.as('tech');
const hd = d.handovers().find((x) => x.unit === u10);
assert.equal(d.signHandover(hd.id, 'owner').ok, false);
CHECKLIST.forEach((_, i) => d.checkHandover(hd.id, i, i !== 2));
d.signHandover(hd.id, 'owner');
assert.equal(hd.status, 'open');
const before = d.tickets({ open: true }).length;
assert.ok(d.as('tenant').signHandover(hd.id, 'tenant').ok);
assert.equal(hd.status, 'done');
assert.equal(d.tickets({ open: true }).length, before + 1);

// ---- meters
d.as('account');
const lu = [...units.values()].find((u) => u.status === 'leased' && d.meter(u.id) && u.use === 'office' && u.lease.start < m);
const old = { ...d.meter(lu.id) };
assert.equal(d.readMeter(lu.id, { power: old.p[1] - 1, water: old.w[1] }).ok, false);
const jump = { power: old.p[1] + old.avg * 3, water: old.w[1] + 5 };
assert.equal(d.readMeter(lu.id, jump).reason, 'jump');
assert.ok(d.readMeter(lu.id, jump, { sure: true }).ok);
assert.ok(d.readMeter(lu.id, { power: old.p[1] + 100, water: old.w[1] + 5 }).ok, 'corrected in the same month');
assert.deepEqual(d.meter(lu.id).p, [old.p[1], old.p[1] + 100]);
const other = d.unread()[0];
const im = d.importMeters(`ô;điện;nước\n${other.id};${d.meter(other.id).p[1] + 10};${d.meter(other.id).w[1] + 1}\nZZ.1;1;1\n${other.id};x;1`);
assert.deepEqual([im.done.length, im.errors.length], [1, 2]);

// ---- services, then the invoice that contains them
d.as('tenant');
const had = d.subs(lu.id).reduce((s, x) => s + servicePrice(x.service, lu, x.qty), 0);
assert.equal(d.subscribe(lu.id, 'homeclean').ok, false, 'not for offices');
const inc = d.serviceIncome().total;
assert.ok(d.subscribe(lu.id, 'std').ok);
assert.equal(d.serviceIncome().total - inc, servicePrice('std', lu));
assert.ok(servicePrice('std', lu) < servicePrice('clean', lu) + servicePrice('net', lu) + servicePrice('green', lu, 6));
const room = res.rooms[0];
const bk = d.book({ res: room.id, day: today, from: 17, to: 19, name: 'x', unit: lu.id });
assert.ok(bk.ok);
assert.equal(d.book({ res: room.id, day: today, from: 18, to: 20, name: 'y' }).reason, 'busy');
assert.ok(d.book({ res: room.id, day: today, from: 19, to: 20, name: 'y' }).ok, 'back to back');
assert.equal(d.book({ res: room.id, day: today, from: 20, to: 22, name: 'y' }).ok, false, 'after closing');
assert.equal(d.makeInvoices().reason, 'perm');
d.as('account');
const made = d.makeInvoices();
assert.ok(made.n > 60 && made.miss > 0);
assert.equal(d.makeInvoices().ok, false, 'twice adds nothing');
assert.ok(d.invoices().filter((x) => x.m === m).every((x) => x.due >= addDays(d.today(), 7)), 'a new bill is never overdue on the day it is made');
const inv = d.invoices({ unit: lu.id }).find((x) => x.m === m);
const line = (key) => inv.lines.filter((l) => l[0] === key).reduce((s, l) => s + l[2], 0);
assert.equal(line('extra'), had + servicePrice('std', lu));
assert.equal(line('booking'), 2 * room.hour);
assert.equal(line('power'), 100 * info.profile.power);
assert.equal(inv.vat, Math.round(inv.sum * 0.1));
assert.equal(invoiceState(inv, today), 'due');
assert.equal(invoiceState(inv, addDays(inv.due, 1)), 'overdue');
assert.ok(d.payInvoice(inv.id, inv.total / 2).ok);
assert.equal(invoiceState(inv, '2027-03-05'), 'part');
assert.ok(d.payInvoice(inv.id, 1e12).ok);
assert.equal(paidOf(inv), inv.total);
assert.equal(d.payInvoice(inv.id, 1).ok, false);
assert.ok(d.remind(d.invoices({ state: 'overdue' }).map((x) => x.id)).n > 0);
const flat = d.invoices().find((x) => units.get(x.unit).use === 'apartment');
assert.equal(flat.vat, 0);

// ---- repairs
d.as('tenant');
const t = d.addTicket({ unit: lu.id, kind: 'power', level: 'high', text: 'Cháy <b>ổ cắm</b>' }).ticket;
assert.equal(d.rateTicket(t.id, 5).ok, false, 'not finished yet');
assert.equal(d.moveTicket(t.id, 'done').reason, 'perm');
now += 5 * 3600000;
assert.ok(d.late(t));
d.as('tech').moveTicket(t.id, 'done', 'Ca chiều');
assert.ok(d.as('tenant').rateTicket(t.id, 4).ok);
now -= 5 * 3600000;

// ---- seats: monthly seats count on every later day
const z = res.zones[0];
const left = d.seatsFree(z.id, today);
assert.ok(d.rentSeats({ zone: z.id, kind: 'day', day: addDays(today, 5), n: left, name: 'a' }).ok);
assert.equal(d.rentSeats({ zone: z.id, kind: 'month', day: today, n: 1, name: 'b' }).reason, 'full');
assert.ok(d.rentSeats({ zone: z.id, kind: 'day', day: today, n: left, name: 'c' }).ok);
assert.equal(d.seatsFree(z.id, today), 0);

// ---- rights, files, log
assert.ok(may('manager', 'commission') && !may('tech', 'invoice') && !may('broker', 'invoice') && !may('nobody', 'visit'));
const com = d.commissions();
assert.ok(com.length && d.as('account').payCommission(com[0].key).ok && !d.payCommission(com[0].key).ok);
const doc = contractHtml({ building: info.name, contract: { ...c, tenant: '<script>x</script>' }, unit: units.get(u10), brand: 'A', rules: info.profile.rules });
assert.ok(doc.includes('Bản mẫu mô phỏng') && !doc.includes('<script>x'));
assert.ok(invoiceHtml({ inv, unit: lu, building: 'x', brand: 'y' }).includes('không phải hóa đơn điện tử'));
assert.ok(invoicesCsv([{ ...inv, id: '=1+1' }], units, today).includes("'=1+1"));
assert.ok(d.log().some((x) => x.text.includes('Lập')) && d.log().every((x) => x.who));
store.clearSim();
assert.ok(d.invoices().every((x) => !x.sim) && d.visits().every((x) => !x.sim));
console.log('test-lease-desk: OK');
