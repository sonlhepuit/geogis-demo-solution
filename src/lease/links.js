// Leasing Twin share links. Everything the receiver needs is in the URL hash, so a layout arranged by a
// tenant or broker can be sent without a server:
//   b    building id (left out for the default building)      u    unit id
//   l    furniture layout (furnish-core encodeLayout)         n    layout name
//   s    proposal: "unit~layout,unit,…"                       ref  partner code (broker or channel)
//   src  how the visitor arrived: link | pdf
//   v    floors whose units were split or joined (space.js encodeOps)
//   d,o  an offer: deal id and its terms "price.free.months.start.esc.deposit"
export const DEFAULT_BUILDING = 'technosoft';
const RENAMED = { dn07: DEFAULT_BUILDING }; // earlier id of the sample tower

const enc = encodeURIComponent;
const dec = (s) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return '';
  }
};

export function buildHash({ building, unit, layout, name, set, ref, src, floors, deal, offer } = {}) {
  const q = [];
  if (building && building !== DEFAULT_BUILDING) q.push(`b=${enc(building)}`);
  if (unit) q.push(`u=${enc(unit)}`);
  if (layout) q.push(`l=${enc(layout)}`);
  if (layout && name) q.push(`n=${enc(name.slice(0, 40))}`);
  if (set?.length) q.push(`s=${set.map((x) => enc(enc(x.unit).replace(/~/g, '%7E') + (x.layout ? `~${x.layout}` : ''))).join(',')}`);
  if (floors) q.push(`v=${enc(floors)}`);
  if (deal) q.push(`d=${enc(deal)}`);
  if (offer) q.push(`o=${enc(offer)}`);
  if (ref) q.push(`ref=${enc(ref)}`);
  if (src) q.push(`src=${enc(src)}`);
  return q.length ? `#${q.join('&')}` : '';
}

// Links come from outside: every field is length-limited and codes are restricted to safe characters.
export function parseHash(hash = '') {
  const m = {};
  for (const part of String(hash).replace(/^#/, '').slice(0, 20000).split('&')) {
    const i = part.indexOf('=');
    if (i > 0) m[part.slice(0, i)] = part.slice(i + 1);
  }
  const out = {
    building: RENAMED[dec(m.b || '')] || dec(m.b || '').slice(0, 120) || DEFAULT_BUILDING,
    unit: dec(m.u || '').slice(0, 80) || null,
    layout: dec(m.l || '').slice(0, 6000) || null,
    name: dec(m.n || '').slice(0, 40) || null,
    ref: cleanRef(dec(m.ref || '')),
    src: ['link', 'pdf'].includes(m.src) ? m.src : null,
    floors: dec(m.v || '').slice(0, 2000) || null,
    deal: /^[A-Za-z0-9]{2,24}$/.test(dec(m.d || '')) ? dec(m.d) : null,
    offer: /^\d{1,8}(\.\d{1,5}){5}$/.test(dec(m.o || '')) ? dec(m.o) : null,
    set: [],
  };
  if (m.s)
    out.set = m.s
      .split(',')
      .slice(0, 12)
      .map((x) => {
        const t = dec(x);
        const i = t.indexOf('~');
        return { unit: dec(i < 0 ? t : t.slice(0, i)).slice(0, 80), layout: i < 0 ? null : t.slice(i + 1).slice(0, 6000) };
      })
      .filter((x) => x.unit);
  return out;
}
export const cleanRef = (s) => (/^[A-Z0-9]{3,10}$/.test(String(s || '').toUpperCase()) ? String(s).toUpperCase() : null);

// Uploaded drawings exist only in the browser that opened them: a link to them would open nothing.
export const canShare = (buildingId) => !String(buildingId || '').startsWith('up:');
