// Leasing Twin: sample buildings with mixed uses (parking, shops, serviced offices, offices, apartments, amenities).
// Every floor is written as a DXF drawing and read back by the same recogniser as a customer's drawing.
// Names, prices, fees and fittings are made up ("mô phỏng"). No DOM, runs in Node.
import { SITE, sampleDxf, parseDxf, layerSummary, recognizePlan, samplePlanSpec } from './plan.js';

// What a floor is used for. `rent` = asking rent range (VND/m²/month), `service` = service charge (VND/m²/month).
export const USES = {
  office: { vi: 'Văn phòng', en: 'Office', color: '#2e7dd1', rent: [420000, 560000], service: 95000, vat: 0.1 },
  retail: { vi: 'Bán lẻ, dịch vụ', en: 'Retail', color: '#c2570c', rent: [780000, 1350000], service: 130000, vat: 0.1 },
  room: { vi: 'Văn phòng trọn gói', en: 'Serviced office', color: '#0a9a7c', rent: [900000, 1150000], service: 0, vat: 0.1 },
  apartment: { vi: 'Căn hộ cho thuê', en: 'Apartments', color: '#6a4ce2', rent: [230000, 330000], service: 16500, vat: 0 },
  parking: { vi: 'Để xe', en: 'Parking', color: '#5f6b7a' },
  amenity: { vi: 'Tiện ích chung', en: 'Amenities', color: '#b0357a' },
};
export const useOf = (u) => u?.use || 'office';
export const isOffice = (u) => useOf(u) === 'office';
export const hasDesks = (u) => ['office', 'room'].includes(useOf(u));
export const useLabel = (k, lang = 'vi') => (USES[k] || USES.office)[lang === 'en' ? 'en' : 'vi'];

// floor -1 is basement B1
export const floorCode = (n) => (n < 0 ? `B${-n}` : String(n).padStart(2, '0'));
export const floorText = (n, lang = 'vi') => (n < 0 ? `${lang === 'en' ? 'Basement' : 'Hầm'} B${-n}` : `${lang === 'en' ? 'Floor' : 'Tầng'} ${n}`);

// ---------------------------------------------------------------- drawing helpers
const EXT = 0.3;
const TOWER = [0, 0, 42, 24];
const PODIUM = [-9, -6, 51, 30];
const CORE = [[15, 8], [27, 8], [27, 16], [15, 16]];
const rectPoly = ([x0, y0, x1, y1]) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

function sheet(type, box) {
  const s = { type, box, W: box[2], H: box[3], walls: [], doors: [], windows: [], areas: [], rooms: [], balconies: [], texts: [], cols: [], core: CORE, north: -25, decor: {} };
  const wall = (a, b, t = 0.15) => s.walls.push({ a, b, t });
  // the leaf opens to the left of a -> b
  const door = (a, b) => {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    s.doors.push({ block: L > 1 ? 'DOOR_D12' : 'DOOR_S09', p: a, rot: (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI });
  };
  const area = (name, box4) => s.areas.push({ name, poly: rectPoly(box4) });
  const [x0, y0, x1, y1] = box;
  const e = EXT / 2;
  wall([x0, y0 + e], [x1, y0 + e], EXT);
  wall([x0, y1 - e], [x1, y1 - e], EXT);
  wall([x0 + e, y0], [x0 + e, y1], EXT);
  wall([x1 - e, y0], [x1 - e, y1], EXT);
  // 1.8 m panes along the outside, kept clear of the given positions (partitions, columns)
  const glaze = (step, { skipX = [], skipY = [] } = {}) => {
    const run = (from, to, skip, put) => {
      const n = Math.floor((to - from - 1) / step);
      const pad = (to - from - n * step) / 2;
      for (let i = 0; i < n; i++) {
        const c = from + pad + (i + 0.5) * step;
        if (!skip.some((v) => Math.abs(v - c) < 1.05)) put(c);
      }
    };
    run(x0, x1, skipX, (c) => s.windows.push({ block: 'WIN_18', p: [c - 0.9, y0 + e], rot: 0 }, { block: 'WIN_18', p: [c - 0.9, y1 - e], rot: 0 }));
    run(y0, y1, skipY, (c) => s.windows.push({ block: 'WIN_18', p: [x0 + e, c - 0.9], rot: 90 }, { block: 'WIN_18', p: [x1 - e, c - 0.9], rot: 90 }));
  };
  const cols = (xs, ys) => {
    for (const x of xs) for (const y of ys) if (!(x > 14.6 && x < 27.4 && y > 7.6 && y < 16.4)) s.cols.push([x, y]);
  };
  s.texts.push({ p: [17.2, 12], s: 'LÕI THANG MÁY - WC', h: 0.45 });
  return { s, wall, door, area, glaze, cols };
}
const prop = (kind, x, y, w, d, r = 0, tag = '') => ({ kind, rect: [x - w / 2, y - d / 2, x + w / 2, y + d / 2], poly: rectPoly([x - w / 2, y - d / 2, x + w / 2, y + d / 2]), r, ...(tag && { tag }) });
const room = (kind, rect, label, cap = 0) => ({ kind, rect, poly: rectPoly(rect), label, cap, r: 0 });
const fit = (o = {}) => ({ pairs: [], seats: 0, rooms: [], props: [], meets: 0, meetSeats: 0, density: 'decor', ...o });

// ---------------------------------------------------------------- floor types
// parking: `box` of the tower (under a tower) or of the podium
function parking(type, box, open) {
  const { s, glaze, cols } = sheet(type, box);
  const [x0, y0, x1, y1] = box;
  const wide = x1 - x0 > 50;
  cols(wide ? [-0.6, 7.2, 14.2, 27.8, 34.8, 42.6] : [7.4, 14.2, 27.8, 34.6], wide ? [y0 + 6.1, y1 - 6.1] : [6.1, 17.9]);
  if (open) glaze(4.2);
  const cars = [];
  const row = (from, to, y, r) => {
    for (let x = from + 1.25; x + 1.25 <= to; x += 2.6) if (!s.cols.some((c) => Math.abs(c[0] - x) < 1.3 && Math.abs(c[1] - y) < 2.6)) cars.push([x, y, r]);
  };
  row(x0 + 0.8, x1 - 0.8, y0 + 3.1, 0);
  row(x0 + 0.8, x1 - 0.8, y1 - 3.1, 2);
  if (wide) {
    row(x0 + 7, 13.4, 12, 0);
    row(28.6, x1 - 7, 12, 0);
  }
  // motorbikes stand near the core
  const bikes = [];
  for (const [bx0, bx1] of [[x0 + (wide ? 16 : 6.4), 13.6], [28.4, x1 - (wide ? 16 : 6.4)]]) for (const y of [8.4, 15.6]) for (let x = bx0; x < bx1; x += 0.8) bikes.push([x, y, 0]);
  const taken = (i) => (i * 7919) % 100 < 72;
  s.bays = { cars: cars.length, bikes: bikes.length * 4 };
  s.decor['*'] = fit({ props: [...cars.map(([x, y, r], i) => prop(taken(i) ? 'car' : 'bay', x, y, 2.4, 5, r)), ...bikes.filter((_, i) => taken(i + 3)).map(([x, y]) => prop('bike', x, y, 0.6, 1.8))] });
  s.texts.push({ p: [x0 + 2, 12], s: open ? 'BAI XE NOI' : 'TANG HAM DE XE', h: 0.4 });
  return s;
}

// shops around a mall corridor; on the ground floor the middle bay is the lobby
function shops(type, { lobby }) {
  const { s, wall, door, area, glaze, cols } = sheet(type, PODIUM);
  const [x0, y0, x1, y1] = PODIUM;
  const S = [4.5, 8, 16, 19.5]; // corridor bands
  wall([x0 + EXT, S[0]], [x1 - EXT, S[0]]);
  wall([x0 + EXT, S[3]], [x1 - EXT, S[3]]);
  const names = [];
  const shop = (box4) => {
    const n = String(names.length + 1).padStart(2, '0');
    names.push(n);
    area(n, box4);
    return n;
  };
  const furnish = (n, [a, b, c, d], back) => {
    const w = c - a;
    const h = d - b;
    const props = [prop('counter', a + w * 0.5, back === 'top' ? d - 1.6 : b + 1.6, 2.4, 0.7, back === 'top' ? 2 : 0)];
    for (let x = a + 2.2; x < c - 1.6; x += 2.8) for (let y = b + 3.6; y < d - 3; y += 2.4) props.push(prop('shelf', x, y, 1.8, 0.6));
    s.decor[n] = fit({ props: h > 6 ? props : props.slice(0, 1) });
  };
  for (let i = 0; i < 5; i++) {
    const b = [x0 + i * 12, S[3], x0 + (i + 1) * 12, y1];
    if (i) wall([b[0], S[3]], [b[0], y1 - EXT]);
    door([b[0] + 5.4, S[3]], [b[0] + 6.6, S[3]]);
    furnish(shop(b), b, 'top');
  }
  for (let i = 0; i < 5; i++) {
    const b = [x0 + i * 12, y0, x0 + (i + 1) * 12, S[0]];
    if (i) wall([b[0], y0 + EXT], [b[0], S[0]]);
    door([b[0] + 6.6, S[0]], [b[0] + 5.4, S[0]]);
    if (lobby && i === 2) {
      s.decor['*'] = fit({ props: [prop('reception', 21, 1.6, 2.4, 1.6, 0, 'Sảnh chính'), prop('sofa', 17.6, -2.4, 2.8, 2.4), prop('sofa', 24.4, -2.4, 2.8, 2.4)] });
      s.texts.push({ p: [18.5, -4], s: 'SANH CHINH', h: 0.4 });
    } else furnish(shop(b), b, 'bottom');
  }
  for (const [a, c] of [[x0, 11.5], [30.5, x1]]) {
    const b = [a, S[1], c, S[2]];
    const [l, r] = [Math.max(a, x0 + EXT), Math.min(c, x1 - EXT)];
    wall([l, S[1]], [r, S[1]]);
    wall([l, S[2]], [r, S[2]]);
    wall([a < 0 ? c : a, S[1]], [a < 0 ? c : a, S[2]]);
    const m = (a + c) / 2;
    door([m + 0.6, S[1]], [m - 0.6, S[1]]);
    door([m - 0.6, S[2]], [m + 0.6, S[2]]);
    furnish(shop(b), b, 'bottom');
  }
  cols([x0 + 0.6, 3.9, 14.4, 27.6, 38.1, x1 - 0.6], [y0 + 0.6, y1 - 0.6]);
  glaze(2.4, { skipX: [3, 15, 27, 39, ...s.cols.map((c) => c[0])], skipY: [4.5, 8, 16, 19.5] });
  s.texts.push({ p: [13, 17.4], s: 'HANH LANG', h: 0.3 });
  return s;
}

// serviced offices: furnished rooms rented by the month, a hot-desk hall and meeting rooms by the hour
function serviced(type) {
  const { s, wall, door, area, glaze, cols } = sheet(type, TOWER);
  const R = { x0: 13.2, x1: 28.8, y0: 6.2, y1: 17.8 };
  wall([R.x0, EXT], [R.x0, 24 - EXT]);
  wall([R.x1, EXT], [R.x1, 24 - EXT]);
  wall([R.x0, R.y0], [R.x1, R.y0]);
  wall([R.x0, R.y1], [R.x1, R.y1]);
  for (const x of [18.4, 23.6]) {
    wall([x, EXT], [x, R.y0]);
    wall([x, R.y1], [x, 24 - EXT]);
  }
  wall([R.x1, 12], [42 - EXT, 12]);
  wall([EXT, 9], [R.x0, 9]);
  [[13.2, 18.4], [18.4, 23.6], [23.6, 28.8]].forEach(([a, b], i) => {
    area(`0${i + 1}`, [a, R.y1, b, 24]);
    door([(a + b) / 2 - 0.45, R.y1], [(a + b) / 2 + 0.45, R.y1]);
  });
  [[23.6, 28.8], [18.4, 23.6], [13.2, 18.4]].forEach(([a, b], i) => {
    area(`0${i + 4}`, [a, 0, b, R.y0]);
    door([(a + b) / 2 + 0.45, R.y0], [(a + b) / 2 - 0.45, R.y0]);
  });
  area('07', [R.x1, 12, 42, 24]);
  area('08', [R.x1, 0, 42, 12]);
  door([R.x1, 15.6], [R.x1, 14.4]);
  door([R.x1, 9.6], [R.x1, 8.4]);
  door([R.x0, 13.4], [R.x0, 14.6]);
  door([R.x0, 7], [R.x0, 7.9]);
  // hot desks in the north-west, meeting centre in the south-west
  const pairs = [];
  for (const y of [11.4, 14.6, 17.8, 21]) for (const x of [2.4, 3.8, 5.2, 7.6, 9]) pairs.push({ c: [x, y], horiz: true, w: 1.4 });
  s.decor['*'] = fit({
    pairs,
    seats: pairs.length * 2,
    rooms: [room('meeting', [0.6, 0.7, 5, 4.4], 'Phòng họp 10 chỗ', 10), room('huddle', [5.6, 0.7, 8.6, 3.4], 'Phòng họp 4 chỗ', 4), room('board', [0.6, 5, 7.4, 8.7], 'Phòng họp 16 chỗ', 16)],
    props: [prop('sofa', 10.9, 20.6, 2.8, 2.4)],
  });
  s.seatsAt = pairs.length * 2;
  cols([0.6, 41.4], [0.6, 12, 23.4]);
  glaze(2.6, { skipX: [13.2, 18.4, 23.6, 28.8], skipY: [9, 12] });
  s.texts.push({ p: [2, 23], s: 'KHU CHO NGOI LINH HOAT', h: 0.3 });
  return s;
}

const mid = ({ p, rot }) => [p[0] + 0.9 * Math.cos((rot * Math.PI) / 180), p[1] + 0.9 * Math.sin((rot * Math.PI) / 180)]; // of a 1.8 m opening

// twelve apartments: one quarter is drawn, the other three are its mirror images
function apartments(type) {
  const { s, wall, door, area, glaze, cols } = sheet(type, TOWER);
  const flips = [[0, 0], [1, 0], [1, 1], [0, 1]];
  const X = (f, x) => (f[0] ? 42 - x : x);
  const Y = (f, y) => (f[1] ? 24 - y : y);
  let k = 0;
  for (const f of flips) {
    const odd = f[0] !== f[1];
    const p = ([x, y]) => [X(f, x), Y(f, y)];
    const w = (a, b, t) => wall(p(a), p(b), t);
    const d = (a, b) => (odd ? door(p(b), p(a)) : door(p(a), p(b)));
    const box = ([a, b, c, e]) => {
      const [q, r] = [p([a, b]), p([c, e])];
      return [Math.min(q[0], r[0]), Math.min(q[1], r[1]), Math.max(q[0], r[0]), Math.max(q[1], r[1])];
    };
    const turn = (r) => (f[1] ? (4 - r + 2) % 4 : r); // upside down
    const at = (kind, x, y, ww, dd, r = 0) => prop(kind, ...p([x, y]), ww, dd, turn(r % 2 && f[0] !== f[1] ? r + 2 : r));
    const name = (n, x, y) => s.rooms.push({ name: n, p: [X(f, x) + 1, Y(f, y)] }); // the text starts a metre to the left
    // a sliding door to a balcony of its own: middle of the door, half the width of the balcony
    const balcony = (side, c, half, deep = 1.3) => {
      const q = side === 'y' ? [[c - 0.9, 23.85], [c + 0.9, 23.85]] : [[0.15, c - 0.9], [0.15, c + 0.9]];
      const [a, b] = q.map(p);
      s.doors.push({ block: 'DOOR_SL18', p: a, rot: (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI });
      s.balconies.push(rectPoly(box(side === 'y' ? [c - half, 24, c + half, 24 + deep] : [-deep, c - half, 0, c + half])));
    };
    const add = (rect, props) => {
      const n = String(++k).padStart(2, '0');
      area(n, box(rect));
      s.decor[n] = fit({ props });
    };
    // corner flat, two bedrooms
    w([6.6, 12], [6.6, 24 - EXT]);
    w([6.6, 13.2], [13.2, 13.2]);
    d([6.6, 13.05], [6.6, 12.15]);
    w([EXT, 19.4], [6.6, 19.4]);
    w([3.3, 19.4], [3.3, 24 - EXT]);
    d([1.2, 19.4], [2.1, 19.4]);
    d([4.5, 19.4], [5.4, 19.4]);
    w([4.4, 14.4], [6.6, 14.4]);
    w([4.4, 14.4], [4.4, 17]);
    w([4.4, 17], [6.6, 17]);
    d([4.4, 15.2], [4.4, 16.1]);
    add([0, 12, 6.6, 24], [at('bed', 1.8, 22.4, 1.6, 2.1), at('bed', 5, 22.4, 1.6, 2.1), at('kitchen', 2, 12.8, 2.4, 0.65), at('dining', 2, 15.1, 1.5, 1.5), at('couch', 1.6, 17.9, 2, 0.9), at('shower', 6.02, 16.42, 0.9, 0.9), at('toilet', 6.2, 14.85, 0.42, 0.66), at('basin', 5.2, 14.72, 0.6, 0.45), at('wardrobe', 2.88, 20.3, 0.6, 1.4), at('wardrobe', 6.18, 20.3, 0.6, 1.4)]);
    name('Phòng ngủ 1', 1.6, 21);
    name('Phòng ngủ 2', 4.9, 21);
    name('WC', 5.4, 15.8);
    name('Khách + bếp', 2.2, 16.6);
    balcony('x', 16.3, 1.7);
    // one bedroom
    w([13.2, 13.2], [13.2, 24 - EXT]);
    d([7.4, 13.2], [8.3, 13.2]);
    w([10.9, 13.2], [10.9, 15.8]);
    w([10.9, 15.8], [13.2, 15.8]);
    d([10.9, 14.9], [10.9, 14]);
    w([9.9, 18.2], [9.9, 24 - EXT]);
    w([9.9, 18.2], [13.2, 18.2]);
    d([11.1, 18.2], [12, 18.2]);
    add([6.6, 13.2, 13.2, 24], [at('bed', 11.6, 22.4, 1.6, 2.1), at('kitchen', 9.7, 13.75, 1.6, 0.65), at('dining', 8.1, 16.6, 1.5, 1.5), at('couch', 7.8, 20.4, 2, 0.9), at('shower', 12.62, 15.25, 0.9, 0.9), at('toilet', 12.8, 13.65, 0.42, 0.66), at('basin', 11.7, 13.52, 0.6, 0.45), at('wardrobe', 12.78, 19.2, 0.6, 1.4)]);
    name('Phòng ngủ', 11.4, 20.6);
    name('WC', 11.8, 14.6);
    name('Khách + bếp', 8.4, 18.4);
    balcony('y', 8.25, 1.45);
    // studio
    w([13.2, 17.8], [21, 17.8]);
    if (!f[0]) w([21, 17.8], [21, 24 - EXT]);
    d([17.8, 17.8], [18.7, 17.8]);
    w([13.2, 20], [15.6, 20]);
    w([15.6, 17.8], [15.6, 20]);
    d([15.6, 19.4], [15.6, 18.5]);
    add([13.2, 17.8, 21, 24], [at('bed', 14.8, 22.3, 1.6, 2.1), at('kitchen', 19.9, 18.4, 1.7, 0.65), at('dining', 19.4, 20.6, 1.5, 1.5), at('couch', 16.9, 21.1, 2, 0.9), at('shower', 13.8, 19.4, 0.9, 0.9), at('toilet', 13.6, 18.25, 0.42, 0.66), at('basin', 14.6, 18.12, 0.6, 0.45)]);
    name('Phòng ở', 17.4, 19.4);
    name('WC', 14.6, 18.9);
    balcony('y', 18.6, 1.7);
    // corridor wall towards the core
    w([13.2, 13.2], [13.2, 17.8]);
  }
  cols([0.6, 41.4], [0.6, 23.4]);
  glaze(2.05, { skipX: [3.3, 6.6, 9.9, 13.2, 21, 28.8, 32.1, 35.4, 38.7], skipY: [4.6, 12, 19.4] });
  // no window where a balcony door is
  const gates = s.doors.filter((d) => d.block === 'DOOR_SL18').map((d) => mid(d));
  for (const x of [4.95, 37.05]) for (const y of [0.15, 23.85]) s.windows.push({ block: 'WIN_18', p: [x - 0.9, y], rot: 0 }); // second bedrooms
  s.windows = s.windows.filter((w) => gates.every((g) => Math.hypot(g[0] - mid(w)[0], g[1] - mid(w)[1]) > 1.9));
  s.texts.push({ p: [8, 12], s: 'HANH LANG', h: 0.3 });
  return s;
}

// shared amenities on one open floor: gym, pool, community rooms
function amenities(type) {
  const { s, glaze, cols } = sheet(type, TOWER);
  const gym = [];
  for (const x of [30.6, 32.6, 34.6, 36.6, 38.6]) gym.push(prop('treadmill', x, 21.8, 0.9, 1.9), prop('bench', x, 17.6, 0.8, 1.7));
  s.decor['*'] = fit({
    rooms: [room('board', [1, 14.4, 8.6, 18.6], 'Phòng cộng đồng 30 chỗ', 16), room('meeting', [1, 19.4, 6, 23.2], 'Phòng họp cư dân', 10), room('pantry', [8, 19.6, 13, 23.2], 'Bếp chung')],
    props: [prop('pool', 6.6, 6, 11, 5.4, 0, 'Bể bơi'), prop('sofa', 21, 20.6, 2.8, 2.4), prop('sofa', 21, 3.4, 2.8, 2.4), prop('reception', 21, 6, 2.4, 1.6, 0, 'Quầy lễ tân'), ...gym, prop('mat', 34.6, 5, 9, 5, 0, 'Sân tập, yoga')],
  });
  cols([0.6, 13.4, 28.6, 41.4], [0.6, 23.4]);
  glaze(2.4, { skipX: [13.4, 28.6] });
  s.texts.push({ p: [30, 15.4], s: 'PHONG TAP', h: 0.3 });
  return s;
}

export const TYPES = {
  PB: () => parking('PB', PODIUM, false),
  PO: () => parking('PO', PODIUM, true),
  PT: () => parking('PT', TOWER, false),
  G: () => shops('G', { lobby: true }),
  R: () => shops('R', { lobby: false }),
  W: () => serviced('W'),
  H: () => apartments('H'),
  S: () => amenities('S'),
};
// drawing -> plan, the same way as for an uploaded file; fittings and parking bays are added afterwards
const done = new Map();
export function planOfType(k) {
  if (!done.has(k)) {
    const s = TYPES[k] ? TYPES[k]() : samplePlanSpec(k);
    const doc = parseDxf(sampleDxf(s));
    const plan = recognizePlan(doc, Object.fromEntries(layerSummary(doc).map((l) => [l.name, l.kind])));
    if (!s.areas.length) {
      plan.areas = []; // nothing for rent on this floor
      plan.warnings = [];
    }
    done.set(k, { ...plan, decor: s.decor, bays: s.bays, seatsAt: s.seatsAt });
  }
  return done.get(k);
}
export const TYPE_NAMES = { PB: 'Hầm để xe', PO: 'Tầng để xe nổi', PT: 'Hầm để xe', G: 'Sảnh và cửa hàng', R: 'Tầng thương mại', W: 'Văn phòng trọn gói', H: 'Căn hộ', S: 'Tiện ích chung', A: 'Văn phòng 6 ô', B: 'Văn phòng 2 ô', C: 'Văn phòng nguyên sàn' };

// ---------------------------------------------------------------- buildings
// levels: [from, to, plan type, use, storey height]; level 0 does not exist, -1 is the first basement
const M1 = [[-2, -1, 'PB', 'parking', 3.6], [1, 1, 'G', 'retail', 5.4], [2, 3, 'R', 'retail', 4.8], [4, 4, 'W', 'room', 3.8], [5, 9, 'A', 'office', 3.8], [10, 15, 'B', 'office', 3.8], [16, 17, 'C', 'office', 3.8], [18, 18, 'S', 'amenity', 4.5], [19, 32, 'H', 'apartment', 3.3]];
const C2 = [[-1, -1, 'PB', 'parking', 3.6], [1, 1, 'G', 'retail', 5.4], [2, 2, 'R', 'retail', 4.8], [3, 5, 'PO', 'parking', 3.2], [6, 6, 'S', 'amenity', 4.5], [7, 26, 'H', 'apartment', 3.3]];
const F3 = [[-1, -1, 'PT', 'parking', 3.6], [1, 1, 'A', 'retail', 4.8], [2, 4, 'W', 'room', 3.8], [5, 8, 'A', 'office', 3.8], [9, 9, 'B', 'office', 3.8]];

const HOURS = { office: ['08:00', '18:30'], retail: ['09:00', '22:00'], home: ['00:00', '24:00'] };
const PCCC = ['Báo cháy địa chỉ, chữa cháy tự động từng tầng', 'Hai thang thoát hiểm có tăng áp', 'Diễn tập PCCC hai lần mỗi năm'];
const RULES = ['Nộp bản vẽ fit-out trước khi thi công 10 ngày làm việc', 'Thi công gây ồn sau 18:30 hoặc ngày nghỉ', 'Ký quỹ thi công, hoàn lại sau nghiệm thu', 'Không đụng tới đầu phun chữa cháy và cửa chống cháy khi chưa có duyệt'];
const base = { carFee: 1500000, bikeFee: 120000, power: 3400, water: 22000, acHour: 180000, hours: HOURS, pccc: PCCC, rules: RULES };

export const BUILDINGS = [
  {
    id: 'technosoft',
    site: SITE,
    area: 'Quận trung tâm (vị trí mô phỏng)',
    blurb: ['Văn phòng 20 tầng, có tầng chia nhỏ và nửa sàn.', 'A 20-storey office tower with small units and half floors.'],
    grade: 'Văn phòng hạng B+',
    profile: { ...base, year: 2019, lifts: 4, cars: 120, bikes: 400, backup: '100% phụ tải ưu tiên', ceiling: 2.7, load: 300 },
  },
  {
    id: 'm1',
    name: 'Tổ hợp M1 (mô phỏng)',
    levels: M1,
    demoFloor: 4,
    site: { ...SITE, lat: 21.0122, lon: 105.7798, label: 'Hà Nội, phía tây (vị trí mô phỏng)' },
    area: 'Phía tây (vị trí mô phỏng)',
    blurb: ['Một tòa bốn công năng: 2 hầm xe, 3 tầng cửa hàng, văn phòng, tiện ích và căn hộ.', 'Four uses in one tower: parking, shops, offices, amenities and apartments.'],
    grade: 'Tổ hợp đa năng',
    profile: { ...base, year: 2024, lifts: 8, backup: '100% phụ tải', ceiling: 2.8, load: 350, carFee: 1700000 },
  },
  {
    id: 'c2',
    name: 'Tòa C2: căn hộ và thương mại (mô phỏng)',
    levels: C2,
    demoFloor: 7,
    site: { ...SITE, lat: 20.9948, lon: 105.8108, label: 'Hà Nội, phía nam (vị trí mô phỏng)' },
    area: 'Phía nam (vị trí mô phỏng)',
    blurb: ['Khối đế cửa hàng, ba tầng để xe nổi, 20 tầng căn hộ cho thuê.', 'Shops in the podium, three parking levels above ground, 20 floors of rental apartments.'],
    grade: 'Căn hộ cho thuê, khối đế thương mại',
    profile: { ...base, year: 2023, lifts: 6, backup: 'Hành lang, thang máy, bơm nước', ceiling: 2.6, load: 200, carFee: 1300000, bikeFee: 100000 },
  },
  {
    id: 'f3',
    name: 'Tòa F3: văn phòng linh hoạt (mô phỏng)',
    levels: F3,
    demoFloor: 2,
    site: { ...SITE, lat: 21.041, lon: 105.7904, label: 'Hà Nội, phía bắc (vị trí mô phỏng)' },
    area: 'Phía bắc (vị trí mô phỏng)',
    blurb: ['Tòa thấp 9 tầng: phòng trọn gói theo tháng, chỗ ngồi theo ngày, phòng họp theo giờ.', 'A 9-storey building: furnished rooms by the month, desks by the day, meeting rooms by the hour.'],
    grade: 'Văn phòng linh hoạt',
    profile: { ...base, year: 2021, lifts: 3, backup: '80% phụ tải', ceiling: 2.7, load: 300, carFee: 1400000 },
  },
];
export const infoOf = (id) => BUILDINGS.find((b) => b.id === id) || null;

// levels -> floors with their height above ground, lowest first
export function floorsOf(levels) {
  const list = levels.flatMap(([a, b, key, use, h]) => Array.from({ length: b - a + 1 }, (_, i) => ({ n: a + i, key, use, h })));
  const down = list.filter((f) => f.n < 0).sort((p, q) => q.n - p.n);
  const up = list.filter((f) => f.n > 0).sort((p, q) => p.n - q.n);
  let z = 0;
  for (const f of down) f.elev = z -= f.h;
  z = 0;
  for (const f of up) {
    f.elev = z;
    z += f.h;
  }
  return [...down.reverse(), ...up].map((f) => ({ ...f, elev: Math.round(f.elev * 100) / 100 }));
}

// asking rent of a unit; r = random stream
export function askingRent(use, f, r, top) {
  if (use === 'retail') return Math.round(((f.n === 1 ? 1120000 : 820000) + r() * 220000) / 10000) * 10000;
  const [lo, hi] = USES[use].rent;
  return Math.round((lo + (hi - lo) * (0.65 * (f.n / Math.max(1, top)) + 0.35 * r())) / 5000) * 5000;
}
export const tenantName = (use, id) => ({ retail: `Cửa hàng ${id}`, apartment: `Cư dân căn ${id}`, room: `Khách phòng ${id}` })[use] || `Đơn vị thuê ${id.replace('.', '-')}`;

// what is rented by the hour, the day or the seat in a building
export function resourcesOf(b) {
  const out = { rooms: [], zones: [], parking: [] };
  for (const f of b.floors) {
    const plan = b.plans[f.base ?? f.key];
    if (f.use === 'parking') out.parking.push({ floor: f.n, ...plan.bays });
    if (f.use === 'room') {
      const price = { 4: 120000, 10: 260000, 16: 420000 };
      for (const r of plan.decor?.['*']?.rooms || []) out.rooms.push({ id: `${floorCode(f.n)}-H${r.cap}`, floor: f.n, name: `${r.label}, tầng ${f.n}`, cap: r.cap, hour: price[r.cap] || 200000, open: 8, close: 20, rect: r.rect });
      out.zones.push({ id: `${floorCode(f.n)}-CN`, floor: f.n, name: `Chỗ ngồi linh hoạt, tầng ${f.n}`, total: plan.seatsAt, month: 2900000, day: 220000 });
    }
    if (f.use === 'amenity') {
      out.rooms.push(
        { id: `${floorCode(f.n)}-CD`, floor: f.n, name: `Phòng cộng đồng, tầng ${f.n}`, cap: 30, hour: 300000, open: 8, close: 22 },
        { id: `${floorCode(f.n)}-YG`, floor: f.n, name: `Sân tập, yoga, tầng ${f.n}`, cap: 16, hour: 150000, open: 6, close: 22 },
      );
    }
  }
  return out;
}
