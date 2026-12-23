// Leasing Twin: share links, broker attribution, client protection and unit holds (offline, Node).
import { buildHash, parseHash, canShare, DEFAULT_BUILDING } from '../src/lease/links.js';
import { createStore, partners, partnerById, addPartner, setPartner, phoneKey, companyKey, leadsCsv, feedRows, feedCsv } from '../src/lease/store.js';

let failed = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${msg}`);
  if (!cond) failed++;
};
const DAY = 86400000;

// ---- links
const h = buildHash({ building: 't7', unit: 'T12 VP-701', layout: '1d042s-3f.m003w-2a', name: 'Phương án A & B', ref: 'MG01', src: 'link' });
const p = parseHash(h);
ok(p.building === 't7' && p.unit === 'T12 VP-701' && p.layout === '1d042s-3f.m003w-2a' && p.name === 'Phương án A & B' && p.ref === 'MG01' && p.src === 'link', `link keeps building, unit, layout, name and broker: ${h}`);
ok(parseHash('#u=12.01&src=link').unit === '12.01' && parseHash('#u=12.01&src=link').building === DEFAULT_BUILDING && parseHash('#b=dn07&u=12.01').building === DEFAULT_BUILDING, 'links sent before this version still open');
const set = [{ unit: '12.01', layout: '1d042s-3f' }, { unit: 'T3 VP,1~x' }];
const ps = parseHash(buildHash({ set, ref: 'MG02' }));
ok(ps.set.length === 2 && ps.set[0].layout === '1d042s-3f' && ps.set[1].unit === 'T3 VP,1~x' && ps.set[1].layout === null, 'proposal with several units, odd unit names survive');
ok(parseHash('#ref=<script>&src=evil&u=%E0%A4%A').ref === null && parseHash('#ref=<script>&src=evil').src === null && parseHash('#u=%E0%A4%A').unit === null, 'bad codes and broken encoding are ignored');
ok(!canShare('up:file.dxf') && canShare('t7'), 'uploaded drawings cannot be shared by link');

// ---- keys
ok(phoneKey('+84 912 345 678') === phoneKey('0912.345.678') && phoneKey('09xx xxx 123') === '', 'phone numbers compare by their last 9 digits');
ok(companyKey('Công ty TNHH Đại Phát (mô phỏng)') === companyKey('DAI PHAT Co., Ltd') && companyKey('Cty') === '', 'company names compare without legal form and accents');

// ---- store
const units = new Map(['1', '2', '3', '4', '5', '6', '7', '8'].map((n, i) => [n, { id: n, floor: 3, area: 100 + i, price: 400000, status: ['vacant', 'hold', 'leased', 'vacant'][i % 4], ready: '01/2027', tenant: 'X' }]));
const st = createStore('test');
st.seed(units);
const rep = st.partnerReport(30);
ok(rep.some((r) => r.partner.id === 'MG01' && r.views > 0) && rep.some((r) => r.partner.type === 'channel' && r.views > 0), 'seeded activity is attributed to brokers and channels');
ok(st.holds({ status: 'pending' }).length === 1 && st.holds({ status: 'approved' }).length === 1, 'one hold waiting, one running');
const views = st.report(30).views;
st.trackView('1', 'broker', 'MG01');
ok(st.report(30).views === views + 1 && st.partnerReport(30).find((r) => r.partner.id === 'MG01').views === rep.find((r) => r.partner.id === 'MG01').views + 1, 'a visit through a broker link counts for that broker');

const a = st.registerClient({ partner: 'MG01', company: 'Công ty CP Sao Mai', name: 'A', phone: '0912 345 678', units: ['1'] });
ok(a.ok && Math.round((a.client.until - a.client.ts) / DAY) === 60, 'first broker registers a client for 60 days');
const b = st.registerClient({ partner: 'MG02', company: 'Khác', name: 'B', phone: '+84912345678' });
ok(!b.ok && b.by === 'MG01', 'same phone from another broker is refused');
ok(!st.registerClient({ partner: 'MG02', company: 'SAO MAI JSC', phone: '0900000001' }).ok, 'same company with another phone is refused');
const again = st.registerClient({ partner: 'MG01', phone: '0912345678', units: ['4'] });
ok(again.ok && again.again && again.client.units.join() === '1,4' && again.client.company === 'Công ty CP Sao Mai', 'the same broker only adds to the registration');
ok(st.registerClient({ partner: 'MG02', phone: '0912345678', company: 'Sao Mai' }, Date.now() + 61 * DAY).ok, 'after the protection period another broker may register');

const s2 = createStore('test2');
s2.registerClient({ partner: 'MG01', company: 'Sao Mai', phone: '0912345678' });
const l1 = s2.addLead({ unit: '1', name: 'C', phone: '0912345678', source: 'web' });
ok(l1.protectedBy === 'MG01', 'a protected client who writes directly is still shown as the broker’s client');
const l2 = s2.addLead({ unit: '1', name: 'D', phone: '0988000111', company: 'Mới', source: 'broker', partner: 'MG02', layoutText: '=1+1' });
ok(!l2.protectedBy && s2.clients('MG02').length === 1, 'a request through a broker link registers the client for that broker');
const l3 = s2.addLead({ unit: '1', name: 'E', phone: '0988000222', source: 'channel', partner: 'KENH01' });
ok(!l3.protectedBy && s2.clients('KENH01').length === 0, 'channels are counted but do not own clients');
ok(leadsCsv(s2.leads()).includes(`"'=1+1"`), 'formulas typed into a form are neutralised in the CSV');

// ---- holds
const r1 = s2.requestHold({ partner: 'MG01', unit: '1', unitStatus: 'vacant', client: 'Sao Mai', days: 5 });
ok(r1.ok && r1.hold.status === 'pending' && !('unitStatus' in r1.hold), 'hold request is waiting');
ok(s2.requestHold({ partner: 'MG01', unit: '1', unitStatus: 'vacant' }).reason === 'dup', 'no second request for the same unit');
const r2 = s2.requestHold({ partner: 'MG02', unit: '1', unitStatus: 'vacant', client: 'Mới', days: 5 });
ok(r2.ok && s2.decideHold(r1.hold.id, 'approve', { unitStatus: 'vacant' }).status === 'hold' && s2.unitPatch('1').status === 'hold', 'approval blocks the unit');
ok(s2.decideHold(r2.hold.id, 'approve') === null, 'a second hold on the same unit cannot be approved');
ok(s2.requestHold({ partner: 'MG02', unit: '1' }).reason === 'dup' && s2.requestHold({ partner: 'KENH01', unit: '1' }).reason === 'busy', 'no new request while the unit is held');
ok(s2.sweep(Date.now() + 4 * DAY) === 0 && s2.sweep(Date.now() + 6 * DAY) === 1 && s2.unitPatch('1').status === 'vacant', 'an expired hold frees the unit');
s2.decideHold(r2.hold.id, 'approve');
ok(s2.decideHold(r2.hold.id, 'win').status === 'leased' && s2.partnerReport(30).find((r) => r.partner.id === 'MG02').won === 1, 'closing the deal counts for the broker');
const r3 = s2.requestHold({ partner: 'MG01', unit: '4', unitStatus: 'vacant' });
s2.decideHold(r3.hold.id, 'approve', { unitStatus: 'vacant' });
s2.setUnit('4', { status: 'vacant' });
s2.closeHoldFor('4', 'vacant');
ok(s2.holds({ unit: '4' })[0].status === 'released', 'changing the status by hand releases the hold');

// ---- layouts, partners, feed
const x = s2.saveLayout({ unit: '1', code: '1d042s-3f', seats: 8 });
const y = s2.saveLayout({ unit: '1', code: '1d042s-3g', seats: 8 });
s2.saveLayout({ ...x, seats: 10 });
ok(x.name === 'Phương án A' && y.name === 'Phương án B' && s2.layouts('1').length === 2 && s2.layouts('1')[0].seats === 10, 'layouts get names and can be updated');
s2.deleteLayout(x.id);
ok(s2.layouts('1').length === 1 && s2.saveLayout({ unit: '1', code: '1', seats: 0 }).name === 'Phương án A', 'deleting frees the name');
const np = addPartner({ type: 'broker', name: 'Môi giới C (mô phỏng)' });
setPartner('MG02', { active: false });
ok(np.id === 'MG03' && partnerById('MG03') && partnerById('MG02').active === false && partners().length === 5, 'new partner gets the next code');
const feed = feedRows(units.values(), (u) => `https://x/#u=${u.id}`);
ok(feed.length === 4 && feed.every((r) => !('tenant' in r)) && feedCsv(feed).split('\r\n').length === 5, 'availability feed lists vacant units only, without tenants');
s2.reset();
ok(!s2.leads().length && !s2.holds().length && !s2.layouts().length, 'reset clears everything of the building');

console.log(failed ? `\n${failed} failed` : '\nAll partner tests passed');
process.exit(failed ? 1 : 0);
