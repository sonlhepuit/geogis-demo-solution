// Citizen field-report hub: intake, AI triage (keyword classifier), duplicate detection,
// routing to the responsible unit, crews with road routing, SLA and escalation, citizen
// feedback. Everything runs on a simulated clock; units, crews and people are fictional.
import { distanceM } from '../shared/map.js';
import { along, cumulative } from '../lighting/routing.js';

export const CATS = {
  road: { label: 'Mặt đường hư hỏng, ổ gà', short: 'Mặt đường', icon: '🕳️', color: '#8d6e63', unit: 'road', sla: 48, work: [50, 110], kw: { 'ổ gà': 3, 'ổ voi': 3, 'sụt lún': 3, 'lún': 2, 'nứt': 1.5, 'mặt đường': 2, 'bong tróc': 2, 'hố ga': 2.5, 'nắp cống': 2, 'lồi lõm': 2, 'đường hỏng': 2.5, 'sụt': 1.5, 'hố sâu': 2, 'hố': 1 } },
  light: { label: 'Đèn chiếu sáng hỏng', short: 'Chiếu sáng', icon: '💡', color: '#f2a93b', unit: 'light', sla: 24, work: [25, 60], kw: { 'đèn đường': 3, 'không sáng': 3, 'tối om': 2.5, 'tối': 1.2, 'chập chờn': 2.5, 'bóng đèn': 2.5, 'cột đèn': 2.5, 'đèn': 1.5, 'mất điện chiếu sáng': 3, 'sáng cả ngày': 2.5 } },
  waste: { label: 'Rác thải, phế thải', short: 'Rác thải', icon: '🗑️', color: '#2f9e6b', unit: 'waste', sla: 12, work: [25, 50], kw: { 'rác': 3, 'phế thải': 3, 'xà bần': 3, 'bốc mùi': 2, 'hôi thối': 2, 'đổ trộm': 3, 'thùng rác': 2.5, 'túi nilon': 1.5, 'chưa thu gom': 3, 'đầy rác': 3, 'phế thải xây dựng': 2 } },
  flood: { label: 'Ngập úng, tắc cống', short: 'Ngập úng', icon: '🌊', color: '#1e88e5', unit: 'drain', sla: 6, work: [40, 90], kw: { 'ngập': 3, 'úng': 2.5, 'tắc cống': 3.5, 'cống': 1.5, 'nước tràn': 2.5, 'đọng nước': 2.5, 'thoát nước': 2, 'miệng cống': 2.5, 'nước dâng': 2.5, 'mưa': 0.8 } },
  tree: { label: 'Cây xanh gãy, đổ, nghiêng', short: 'Cây xanh', icon: '🌳', color: '#43a047', unit: 'tree', sla: 8, work: [45, 120], kw: { 'cây': 2, 'cành': 2.5, 'gãy': 2, 'cây đổ': 3.5, 'nghiêng': 2, 'bật gốc': 3.5, 'cây xanh': 2.5, 'mục': 1.5, 'tán cây': 2, 'rễ cây': 2 } },
  encroach: { label: 'Lấn chiếm vỉa hè, lòng đường', short: 'Lấn chiếm', icon: '🚧', color: '#e0457b', unit: 'order', sla: 48, work: [20, 45], kw: { 'lấn chiếm': 3.5, 'vỉa hè': 1.5, 'chiếm': 1.5, 'bán hàng': 2, 'đỗ xe': 2, 'trông giữ xe': 2.5, 'dựng rạp': 2.5, 'quán': 1.2, 'lòng đường': 1.5, 'biển quảng cáo': 2, 'không có lối đi': 2.5 } },
  build: { label: 'Xây dựng sai phép', short: 'Xây dựng', icon: '🏗️', color: '#a26bdb', unit: 'build', sla: 72, work: [30, 60], kw: { 'xây dựng': 2.5, 'xây trái phép': 3.5, 'không phép': 3, 'sai phép': 3.5, 'cơi nới': 3, 'công trình': 1.5, 'vật liệu xây dựng': 2.5, 'cát sỏi': 2, 'thêm tầng': 3 } },
  noise: { label: 'Tiếng ồn, ô nhiễm', short: 'Ô nhiễm', icon: '📢', color: '#ff8c42', unit: 'env', sla: 48, work: [20, 40], kw: { 'ồn': 2.5, 'karaoke': 3.5, 'loa kẹo kéo': 3.5, 'loa': 1.5, 'khói': 2.5, 'bụi': 2, 'ô nhiễm': 3, 'đốt rác': 3, 'mùi khét': 2.5, 'tiếng ồn': 3 } },
  traffic: { label: 'Đèn tín hiệu, biển báo', short: 'Giao thông', icon: '🚦', color: '#d81b60', unit: 'signal', sla: 12, work: [30, 60], kw: { 'đèn tín hiệu': 3.5, 'đèn giao thông': 3.5, 'đèn xanh đỏ': 3.5, 'biển báo': 3, 'vạch kẻ': 2.5, 'gương cầu': 3, 'ùn tắc': 2, 'tắc đường': 2, 'nút giao': 1.5 } },
  other: { label: 'Khác / chưa rõ', short: 'Khác', icon: '❔', color: '#7a8699', unit: 'ward', sla: 72, work: [20, 40], kw: {} },
};

export const UNITS = {
  road: { name: 'Đội duy tu đường bộ', short: 'Duy tu đường' },
  light: { name: 'Đội chiếu sáng đô thị', short: 'Chiếu sáng' },
  waste: { name: 'Đơn vị vệ sinh môi trường', short: 'Môi trường' },
  drain: { name: 'Đội thoát nước', short: 'Thoát nước' },
  tree: { name: 'Đội cây xanh', short: 'Cây xanh' },
  order: { name: 'Tổ trật tự đô thị phường', short: 'Trật tự ĐT' },
  build: { name: 'Tổ kiểm tra xây dựng', short: 'Xây dựng' },
  env: { name: 'Cán bộ tài nguyên – môi trường phường', short: 'TN-MT phường' },
  signal: { name: 'Đội quản lý tín hiệu giao thông', short: 'Tín hiệu GT' },
  ward: { name: 'Bộ phận tiếp nhận phường', short: 'Phường' },
};

export const STATUS = {
  new: { label: 'Chờ duyệt', color: '#7a8699', open: true },
  assigned: { label: 'Đã chuyển đơn vị', color: '#5b6ee1', open: true },
  enroute: { label: 'Đang đến hiện trường', color: '#22a6c3', open: true },
  working: { label: 'Đang xử lý', color: '#ff8c42', open: true },
  done: { label: 'Đã xử lý, chờ xác nhận', color: '#2f9e6b', open: false },
  closed: { label: 'Đã đóng', color: '#9aa5b5', open: false },
  rejected: { label: 'Không hợp lệ / chuyển cơ quan khác', color: '#b0b7c3', open: false },
  merged: { label: 'Đã gộp', color: '#b0b7c3', open: false },
};

export const PRIO = {
  urgent: { label: 'Khẩn', color: '#ff3b3b', capH: 4 },
  high: { label: 'Cao', color: '#ff8c42', mult: 0.5 },
  normal: { label: 'Thường', color: '#7a8699', mult: 1 },
};

export const CHANNELS = { app: 'App', zalo: 'Zalo OA', hotline: 'Tổng đài', web: 'Cổng web' };
const URGENT_KW = ['nguy hiểm', 'tai nạn', 'trẻ em', 'học sinh', 'điện giật', 'rò điện', 'sập', 'chắn đường', 'chắn ngang', 'bị thương', 'ngã xe', 'cấp bách', 'khẩn', 'cháy'];
const NOT_COMPETENT = ['tranh chấp', 'hàng xóm cãi', 'đòi nợ', 'quảng cáo dịch vụ', 'bán hàng online', 'thừa kế', 'lương', 'bảo hiểm'];

export const AUTO_CONF = 0.6;
export const SPEED_M_MIN = 300; // crew speed in town, m per simulated minute
export const DAY = 1440;

// Report texts. {road} is replaced by the nearest real street name.
const TEXTS = {
  road: ['Ổ gà lớn giữa đường {road}, xe máy đi qua rất nguy hiểm', 'Mặt đường {road} bị sụt lún sau mưa, đọng nước', 'Nắp hố ga trên {road} bị vỡ, có thể gây tai nạn', 'Đường {road} bong tróc nhiều đoạn, lồi lõm khó đi', 'Hố sâu khoảng 20 cm ở làn sát vỉa hè {road}'],
  light: ['Đèn đường {road} không sáng 3 tối nay, rất tối', 'Cột đèn trước ngõ trên {road} chập chờn liên tục', 'Cả đoạn {road} tối om, bóng đèn hỏng', 'Đèn đường {road} sáng cả ngày, lãng phí điện'],
  waste: ['Rác thải ùn ứ ở góc {road} 2 ngày chưa thu gom, bốc mùi', 'Có người đổ trộm phế thải xây dựng trên vỉa hè {road}', 'Thùng rác công cộng {road} đầy rác, tràn ra đường', 'Xà bần đổ trộm cạnh mương {road}'],
  flood: ['Mưa xong {road} ngập sâu 30 cm, xe chết máy', 'Tắc cống ở {road}, nước tràn lên vỉa hè', 'Miệng cống {road} bị rác bịt kín, đọng nước', 'Đoạn {road} úng ngập, nước dâng vào nhà dân'],
  tree: ['Cây xanh trên {road} nghiêng hẳn ra lòng đường', 'Cành cây lớn gãy treo lơ lửng trên {road}, nguy hiểm', 'Cây đổ chắn ngang {road} sau giông', 'Cây cổ thụ trên {road} có dấu hiệu mục gốc'],
  encroach: ['Quán bán hàng lấn chiếm hết vỉa hè {road}, không có lối đi', 'Trông giữ xe trái phép dưới lòng đường {road}', 'Dựng rạp đám cưới chiếm cả làn đường {road}', 'Biển quảng cáo chắn tầm nhìn tại {road}'],
  build: ['Nhà số trong ngõ {road} đang cơi nới thêm tầng, nghi không phép', 'Công trình trên {road} để vật liệu xây dựng tràn ra đường', 'Xây trái phép trên đất công cạnh {road}'],
  noise: ['Hát karaoke ồn ào quá 23h tại {road}', 'Có người đốt rác gây khói mù mịt ở {road}', 'Công trình trên {road} gây bụi, ô nhiễm', 'Loa kẹo kéo ồn ào cả tối ở vườn hoa gần {road}'],
  traffic: ['Đèn tín hiệu nút giao {road} bị hỏng, ùn tắc', 'Biển báo cấm rẽ trên {road} bị đổ', 'Gương cầu lồi tại khúc cua {road} bị vỡ', 'Vạch kẻ đường {road} mờ hết, xe đi lộn xộn'],
};
// Ambiguous and invalid inputs that need a human.
const HARD = [
  { text: 'Đoạn {road} tối quá, cây che hết đèn', truth: 'light' },
  { text: 'Sau mưa cành cây rơi xuống làm tắc cống trên {road}', truth: 'flood' },
  { text: 'Hàng xóm tranh chấp ranh giới đất ở ngõ {road}', truth: 'invalid' },
  { text: 'Quảng cáo dịch vụ sửa nhà giá rẻ, liên hệ ngay', truth: 'invalid' },
  { text: 'Có vấn đề ở {road}, đề nghị phường xuống xem', truth: 'other' },
];
export const SAMPLE_TEXTS = [
  'Ổ gà lớn giữa đường, xe máy đi qua rất nguy hiểm, trẻ em đi học hay qua đây',
  'Đèn đường không sáng 3 tối nay, cả đoạn tối om',
  'Có người đổ trộm phế thải xây dựng trên vỉa hè',
  'Mưa xong ngập sâu, tắc cống nước tràn lên vỉa hè',
  'Cành cây lớn gãy treo lơ lửng trên đường, nguy hiểm',
  'Quán bán hàng lấn chiếm hết vỉa hè, không có lối đi',
  'Đoạn này tối quá, cây che hết đèn',
];

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Whole-word match: 'hố' must not match 'phố', 'úng' must not match 'đúng'.
const RE = new Map();
const wordRe = (w) => RE.get(w) || RE.set(w, new RegExp(`(^|[^\\p{L}])${w}(?=[^\\p{L}]|$)`, 'u')).get(w);

// ---------- AI triage (keyword model standing in for a text/image classifier) ----------
export function classify(text) {
  const s = ` ${String(text || '').toLowerCase().normalize('NFC')} `;
  const has = (w) => wordRe(w).test(s);
  const scores = {};
  for (const [k, c] of Object.entries(CATS)) {
    let sc = 0;
    for (const [w, wt] of Object.entries(c.kw)) if (has(w)) sc += wt;
    if (sc) scores[k] = sc;
  }
  // "cây ... đèn": light blocked by a tree is a lighting complaint first
  if (scores.light && scores.tree && (has('che') || has('khuất'))) scores.light += 2;
  const total = Object.values(scores).reduce((a, b) => a + b, 0);
  const invalid = NOT_COMPETENT.some(has);
  let top = Object.entries(scores)
    .map(([k, v]) => [k, (v / total) ** 0.8 * (1 - Math.exp(-v / 2.2))])
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3);
  if (!top.length) top = [['other', 0.3]];
  const urgent = URGENT_KW.filter(has);
  const prio = urgent.length ? 'urgent' : ['flood', 'tree', 'traffic'].includes(top[0][0]) && top[0][1] > 0.5 ? 'high' : 'normal';
  return { cat: top[0][0], conf: invalid ? Math.min(0.35, top[0][1]) : top[0][1], top, prio, urgentWords: urgent, invalid };
}

export function slaMinutes(cat, prio) {
  const base = CATS[cat].sla * 60;
  if (prio === 'urgent') return Math.min(base, PRIO.urgent.capH * 60);
  return base * PRIO[prio].mult;
}

export const hhmm = (t) => {
  const m = ((Math.floor(t) % DAY) + DAY) % DAY;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};
const START_DATE = new Date(2026, 11, 7); // Thứ Hai
export const dateOf = (t) => new Date(START_DATE.getTime() + Math.floor(t / DAY) * 86400000);
export const fmtDay = (t) => {
  const d = dateOf(t);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
};
export const stamp = (t) => `${hhmm(t)} ${fmtDay(t)}`;
export const dur = (m) => (m < 60 ? `${Math.round(m)} phút` : m < 2 * DAY ? `${(m / 60).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} giờ` : `${Math.round(m / DAY)} ngày`);

const FAMILY = ['Nguyễn', 'Trần', 'Lê', 'Phạm', 'Hoàng', 'Vũ', 'Đặng', 'Bùi', 'Đỗ', 'Ngô'];
const GIVEN = ['An', 'Bình', 'Chi', 'Dũng', 'Hà', 'Hùng', 'Lan', 'Minh', 'Nga', 'Phong', 'Quân', 'Thảo', 'Trang', 'Tuấn', 'Vy'];

export class ReportHub {
  constructor({ sampler, namer, wardOf, wards, router, seed = 20261207 }) {
    this.rand = rng(seed);
    this.sampler = sampler;
    this.namer = namer;
    this.wardOf = wardOf;
    this.wards = wards;
    this.router = router;
    this.t = 8 * 60 + 10;
    this.speed = 60;
    this.reports = [];
    this.history = [];
    this.notices = [];
    this.events = [];
    this.listeners = {};
    this.autoApprove = true;
    this.autoMerge = true;
    this.seq = 150;
    this.crews = this.makeCrews();
    this.makeHistory();
    this.seedOpen();
  }
  on(ev, fn) {
    (this.listeners[ev] ||= []).push(fn);
  }
  emit(ev, data) {
    for (const fn of this.listeners[ev] || []) fn(data);
  }
  pick(a) {
    return a[Math.floor(this.rand() * a.length)];
  }

  // ---------- setup ----------
  makeCrews() {
    const plan = [['road', 2, '🛠️'], ['light', 2, '💡'], ['waste', 2, '🚛'], ['drain', 2, '🚿'], ['tree', 1, '🪚'], ['order', 2, '👮'], ['build', 1, '📋'], ['env', 1, '🌿'], ['signal', 1, '🚦'], ['ward', 1, '🏛️']];
    const crews = [];
    for (const [unit, n, icon] of plan)
      for (let i = 0; i < n; i++) {
        const p = this.sampler();
        crews.push({ id: crews.length, unit, icon, name: `${UNITS[unit].short} ${n > 1 ? i + 1 : ''}`.trim(), lead: `${this.pick(FAMILY)} ${this.pick(GIVEN)}`, pos: p, home: p, queue: [], job: null, trip: null, doneToday: 0 });
      }
    return crews;
  }
  address(p) {
    const road = this.namer(p);
    const w = this.wards[this.wardOf(p)];
    return { road, text: `${road ? `${this.rand() < 0.5 ? `Số ${2 + Math.floor(this.rand() * 180)} ` : ''}${road}` : 'Ngõ không tên'}, ${w.name}` };
  }
  textFor(cat, road) {
    return this.pick(TEXTS[cat]).replaceAll('{road}', road || 'ngõ này');
  }
  citizen() {
    const name = `${this.pick(FAMILY)} ${this.pick(GIVEN)}`;
    return { name, phone: `09${Math.floor(10000000 + this.rand() * 89999999)}` };
  }

  // 90 days of closed reports: hotspots, trends and unit performance come from here.
  makeHistory() {
    const chronic = Array.from({ length: 12 }, (_, i) => ({ p: this.sampler(), cat: ['road', 'flood', 'waste', 'light', 'encroach', 'road', 'flood', 'tree', 'waste', 'encroach', 'traffic', 'noise'][i] }));
    const weights = { road: 16, light: 14, waste: 18, flood: 8, tree: 6, encroach: 14, build: 6, noise: 9, traffic: 5, other: 4 };
    const total = Object.values(weights).reduce((a, b) => a + b, 0);
    const catPick = () => {
      let r = this.rand() * total;
      for (const [k, w] of Object.entries(weights)) if ((r -= w) <= 0) return k;
      return 'other';
    };
    const chans = ['app', 'app', 'zalo', 'zalo', 'zalo', 'hotline', 'web'];
    for (let day = 90; day >= 1; day--) {
      const n = 7 + Math.floor(this.rand() * 6) + (day % 7 === 1 ? 3 : 0) + (day < 20 ? 2 : 0);
      for (let k = 0; k < n; k++) {
        let cat;
        let p;
        if (this.rand() < 0.33) {
          const c = this.pick(chronic);
          cat = c.cat;
          p = [c.p[0] + (this.rand() - 0.5) * 0.0005, c.p[1] + (this.rand() - 0.5) * 0.0005];
        } else {
          cat = catPick();
          p = this.sampler();
        }
        const created = -day * DAY + 6 * 60 + this.rand() * 16 * 60;
        const prio = this.rand() < 0.08 ? 'urgent' : this.rand() < 0.25 ? 'high' : 'normal';
        const sla = slaMinutes(cat, prio);
        const late = this.rand() < 0.14 - (90 - day) * 0.0006; // performance improving lately
        const took = late ? sla * (1.05 + this.rand() * 0.9) : sla * (0.15 + this.rand() * 0.8);
        const onTime = took <= sla;
        const r = this.rand();
        const rating = onTime ? (r < 0.58 ? 5 : r < 0.88 ? 4 : r < 0.97 ? 3 : 2) : r < 0.2 ? 4 : r < 0.5 ? 3 : r < 0.8 ? 2 : 1;
        this.history.push({ cat, p, created, took, onTime, rating, ward: this.wardOf(p), unit: CATS[cat].unit, channel: this.pick(chans) });
      }
    }
  }

  seedOpen() {
    const specs = [
      ['road', 'assigned', -300], ['light', 'assigned', -200], ['waste', 'enroute', -70], ['flood', 'working', -150], ['encroach', 'new', -25],
      ['tree', 'enroute', -50], ['noise', 'new', -12], ['road', 'working', -420], ['light', 'done', -900], ['waste', 'closed', -600],
      ['build', 'assigned', -2200], ['traffic', 'working', -260], ['encroach', 'assigned', -2600], ['road', 'assigned', -2950],
    ];
    for (const [cat, status, ago] of specs) {
      const r = this.create({ cat, at: this.t + ago, channel: this.pick(['app', 'zalo', 'zalo', 'hotline']), quiet: true });
      if (status === 'new') {
        r.status = 'new';
        continue;
      }
      this.approve(r, { quiet: true, at: r.created + 5 });
      if (['enroute', 'working', 'done', 'closed'].includes(status)) {
        const crew = this.crews.find((c) => c.id === r.crew);
        if (crew.job !== null && status !== 'done' && status !== 'closed') continue;
        if (status === 'enroute') this.startJob(crew, r, 0.4);
        if (status === 'working') {
          this.startJob(crew, r, 1);
          this.arrive(crew, true);
        }
        if (status === 'done' || status === 'closed') {
          crew.queue = crew.queue.filter((x) => x !== r.id);
          this.setStatus(r, 'done', 'Đã xử lý xong, ảnh hiện trường sau xử lý đã tải lên', r.created + 200, true);
          r.doneAt = r.created + 200;
          r.after = true;
          r.autoCloseAt = this.t + 90;
          if (status === 'closed') this.close(r, 5, 'Xử lý nhanh, cảm ơn phường', true);
        }
      }
    }
    // a few that need a human (low confidence / out of scope)
    for (const h of [HARD[0], HARD[2]]) {
      const p = this.sampler();
      const a = this.address(p);
      this.create({ text: h.text.replaceAll('{road}', a.road || 'ngõ này'), p, at: this.t - 8 - this.rand() * 20, channel: 'zalo', quiet: true });
    }
  }

  // ---------- lifecycle ----------
  create({ cat = null, text = null, p = null, at = this.t, channel = 'app', mine = false, photo = null, quiet = false, citizen = null } = {}) {
    p ||= this.sampler();
    const addr = this.address(p);
    text ||= this.textFor(cat || 'road', addr.road);
    const ai = classify(text);
    const useCat = cat && mine ? cat : ai.cat;
    const id = this.reports.length;
    const r = {
      id,
      code: `PA-${fmtDay(at).replace('/', '')}-${String(++this.seq).padStart(4, '0')}`,
      cat: useCat,
      ai,
      prio: ai.prio,
      text,
      coord: p,
      addr: addr.text,
      road: addr.road,
      ward: this.wardOf(p),
      status: 'new',
      created: at,
      events: [],
      unit: CATS[useCat].unit,
      crew: null,
      reporters: 1,
      merged: [],
      channel,
      citizen: citizen || this.citizen(),
      mine,
      photo,
      dupOf: null,
    };
    r.sla = slaMinutes(r.cat, r.prio);
    r.deadline = at + r.sla;
    this.reports.push(r);
    r.events.push({ t: at, status: 'new', note: `Tiếp nhận qua ${CHANNELS[channel]}. AI gợi ý: ${CATS[ai.cat].short} (${Math.round(ai.conf * 100)}%), ưu tiên ${PRIO[ai.prio].label}${ai.urgentWords.length ? ` vì có từ "${ai.urgentWords[0]}"` : ''}.` });
    const dup = this.findDuplicate(r);
    if (dup) {
      r.dupOf = dup.id;
      r.events.push({ t: at, status: 'new', note: `Phát hiện trùng với ${dup.code} (cách ${Math.round(distanceM(dup.coord, p))} m, cùng lĩnh vực).` });
    }
    this.notify(r, `Đã tiếp nhận phản ánh ${r.code}. Hạn xử lý: ${stamp(r.deadline)}.`, at);
    if (!quiet) {
      this.log(`${r.code} · ${CATS[r.cat].short} · ${r.addr}`, 'new', r);
      this.emit('new', r);
    }
    return r;
  }
  findDuplicate(r) {
    let best = null;
    let bd = 90;
    for (const o of this.reports) {
      if (o === r || o.cat !== r.cat || !STATUS[o.status].open || o.dupOf !== null) continue;
      if (r.created - o.created > 3 * DAY) continue;
      const d = distanceM(o.coord, r.coord);
      if (d < bd) {
        bd = d;
        best = o;
      }
    }
    return best;
  }
  needsHuman(r) {
    return r.ai.invalid || r.ai.conf < AUTO_CONF || r.cat === 'other';
  }
  setStatus(r, status, note, at = this.t, quiet = false) {
    r.status = status;
    r.events.push({ t: at, status, note });
    if (!quiet) this.emit('status', r);
  }
  // Operator (or auto-approval) confirms category/priority and routes to a unit + crew.
  approve(r, { cat = r.cat, prio = r.prio, unit = null, quiet = false, at = this.t, by = 'Cán bộ tiếp nhận' } = {}) {
    const changed = cat !== r.cat || prio !== r.prio;
    r.cat = cat;
    r.prio = prio;
    r.unit = unit || CATS[cat].unit;
    r.sla = slaMinutes(cat, prio);
    r.deadline = r.created + r.sla;
    const crew = this.bestCrew(r);
    r.crew = crew.id;
    crew.queue.push(r.id);
    this.setStatus(r, 'assigned', `${by} ${changed ? 'điều chỉnh phân loại và ' : ''}chuyển ${UNITS[r.unit].name} · tổ ${crew.name} (${crew.lead}).`, at, quiet);
    this.notify(r, `Phản ánh ${r.code} đã chuyển ${UNITS[r.unit].name}.`, at);
    if (!quiet) this.log(`${r.code} → ${UNITS[r.unit].short} · ${crew.name}`, 'assign', r);
    return crew;
  }
  bestCrew(r) {
    const cands = this.crews.filter((c) => c.unit === r.unit);
    const load = (c) => c.queue.length * 2500 + (c.job ? 1500 : 0) + distanceM(c.pos, r.coord);
    return cands.sort((a, b) => load(a) - load(b))[0];
  }
  merge(r, into) {
    into.reporters += r.reporters;
    into.merged.push(r.id);
    r.status = 'merged';
    r.mergedInto = into.id;
    r.events.push({ t: this.t, status: 'merged', note: `Gộp vào ${into.code}; người dân nhận thông báo theo phản ánh chung.` });
    into.events.push({ t: this.t, status: into.status, note: `Gộp thêm ${r.code}: ${into.reporters} người cùng phản ánh.` });
    if (into.reporters >= 3 && into.prio === 'normal') {
      into.prio = 'high';
      into.sla = slaMinutes(into.cat, 'high');
      into.deadline = into.created + into.sla;
      into.events.push({ t: this.t, status: into.status, note: 'Nâng ưu tiên lên Cao do nhiều người cùng phản ánh.' });
    }
    this.notify(r, `Phản ánh ${r.code} trùng sự việc ${into.code} đang xử lý; bạn sẽ nhận cập nhật theo ${into.code}.`);
    this.log(`${r.code} gộp vào ${into.code} (${into.reporters} người báo)`, 'merge', into);
    this.emit('status', into);
  }
  // A citizen confirms an existing public report ("Tôi cũng gặp") instead of filing a new one.
  follow(r) {
    r.reporters++;
    r.events.push({ t: this.t, status: r.status, note: `Thêm 1 người dân xác nhận cùng gặp (${r.reporters} người).` });
    if (r.reporters >= 3 && r.prio === 'normal') {
      r.prio = 'high';
      r.sla = slaMinutes(r.cat, 'high');
      r.deadline = r.created + r.sla;
      r.events.push({ t: this.t, status: r.status, note: 'Nâng ưu tiên lên Cao do nhiều người cùng phản ánh.' });
    }
    this.emit('status', r);
  }
  reject(r, reason) {
    this.setStatus(r, 'rejected', reason);
    this.notify(r, `Phản ánh ${r.code}: ${reason}`);
    this.log(`${r.code} không hợp lệ: ${reason}`, 'reject', r);
  }
  reopen(r, note = 'Người dân chưa hài lòng, mở lại để xử lý') {
    r.reopened = (r.reopened || 0) + 1;
    r.unhappy = false;
    r.rating = null;
    const crew = this.crews[r.crew] ?? this.bestCrew(r);
    r.crew = crew.id;
    crew.queue.push(r.id);
    r.deadline = Math.max(r.deadline, this.t + Math.min(r.sla, 24 * 60));
    this.setStatus(r, 'assigned', note);
  }
  close(r, rating, comment = '', quiet = false) {
    r.rating = rating;
    r.comment = comment;
    r.unhappy = rating <= 2;
    this.setStatus(r, 'closed', `Người dân đánh giá ${'★'.repeat(rating)}${'☆'.repeat(5 - rating)}${comment ? `: "${comment}"` : ''}`, this.t, quiet);
    if (!quiet && r.unhappy) this.log(`${r.code}: người dân chưa hài lòng (${rating}★), cần xem lại`, 'unhappy', r);
  }
  notify(r, text, at = this.t) {
    const ch = r.channel === 'hotline' ? 'SMS' : r.channel === 'zalo' ? 'Zalo OA' : r.channel === 'web' ? 'Email' : 'Thông báo app';
    this.notices.unshift({ t: at, ch, to: maskPhone(r.citizen.phone), text, rid: r.id });
    if (this.notices.length > 60) this.notices.pop();
  }
  log(text, kind, r) {
    this.events.unshift({ t: this.t, text, kind, rid: r?.id });
    if (this.events.length > 80) this.events.pop();
  }

  // ---------- crews ----------
  startJob(crew, r, progress = 0) {
    const route = this.router.route(crew.pos, r.coord);
    const cum = cumulative(route.coords);
    crew.job = r.id;
    crew.trip = { coords: route.coords, cum, length: cum[cum.length - 1], done: cum[cum.length - 1] * progress };
    crew.pos = along(route.coords, cum, crew.trip.done);
    r.eta = this.t + (crew.trip.length - crew.trip.done) / SPEED_M_MIN;
    this.setStatus(r, 'enroute', `Tổ ${crew.name} xuất phát, ${(crew.trip.length / 1000).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} km, dự kiến tới ${hhmm(r.eta)}.`, this.t, progress > 0);
  }
  arrive(crew, quiet = false) {
    const r = this.reports[crew.job];
    crew.pos = r.coord;
    crew.trip = null;
    const [a, b] = CATS[r.cat].work;
    crew.workUntil = this.t + a + this.rand() * (b - a);
    this.setStatus(r, 'working', `Check-in tại hiện trường (cách điểm báo ${Math.round(3 + this.rand() * 12)} m), chụp ảnh trước xử lý.`, this.t, quiet);
  }
  finish(crew) {
    const r = this.reports[crew.job];
    crew.job = null;
    crew.queue = crew.queue.filter((x) => x !== r.id);
    crew.doneToday++;
    r.doneAt = this.t;
    r.after = true;
    this.setStatus(r, 'done', `${pickFix(r.cat, this.rand)}. Đã tải ảnh sau xử lý.`);
    this.notify(r, `Phản ánh ${r.code} đã được xử lý. Mời bạn xem ảnh và đánh giá.`);
    this.log(`${r.code} đã xử lý xong (${dur(this.t - r.created)})`, 'done', r);
    r.autoCloseAt = r.mine ? this.t + DAY : this.t + 40 + this.rand() * 200;
  }
  // Reorders a crew's queue along a short road tour.
  optimise(crew) {
    const ids = crew.queue.filter((id) => id !== crew.job);
    if (ids.length < 2) return null;
    const t = this.router.tour(crew.pos, ids.map((id) => this.reports[id].coord));
    const ordered = t.order.map((i) => ids[i]);
    crew.queue = crew.job !== null ? [crew.job, ...ordered] : ordered;
    return { ids: ordered, length: t.length };
  }

  // ---------- clock ----------
  step(dt) {
    this.t += dt;
    const hour = (this.t % DAY) / 60;
    const rate = (hour > 6 && hour < 22 ? 6 : 0.8) / 60; // reports per minute
    if (this.rand() < rate * dt) this.incoming();
    for (const r of this.reports) {
      if (r.status === 'new' && !r.dupOf && this.autoApprove && !this.needsHuman(r) && this.t - r.created > 2) {
        this.approve(r, { by: 'Tự động (AI tin cậy cao)' });
      } else if (r.status === 'new' && r.dupOf !== null && this.autoMerge && this.t - r.created > 20) {
        this.merge(r, this.reports[r.dupOf]);
      }
      if (STATUS[r.status].open && !r.escalated && this.t > r.deadline) {
        r.escalated = true;
        r.events.push({ t: this.t, status: r.status, note: `Quá hạn xử lý. Đã báo lãnh đạo ${this.wards[r.ward].name} và ${UNITS[r.unit].name}.` });
        this.log(`${r.code} quá hạn ${dur(r.sla)} · ${CATS[r.cat].short} · ${this.wards[r.ward].name}`, 'overdue', r);
        this.emit('overdue', r);
      }
      if (r.status === 'done' && r.autoCloseAt && this.t > r.autoCloseAt) {
        const onTime = r.doneAt <= r.deadline;
        const x = this.rand();
        const rating = onTime ? (x < 0.6 ? 5 : x < 0.9 ? 4 : 3) : x < 0.3 ? 3 : x < 0.7 ? 2 : 4;
        this.close(r, rating, rating <= 2 ? 'Xử lý chậm, chỗ cũ vẫn còn' : '');
      }
    }
    for (const c of this.crews) {
      if (c.job === null) {
        const next = c.queue.find((id) => this.reports[id].status === 'assigned');
        c.queue = c.queue.filter((id) => ['assigned', 'enroute', 'working'].includes(this.reports[id].status));
        if (next !== undefined) this.startJob(c, this.reports[next]);
        continue;
      }
      if (c.trip) {
        c.trip.done += SPEED_M_MIN * dt;
        c.pos = along(c.trip.coords, c.trip.cum, c.trip.done);
        if (c.trip.done >= c.trip.length) this.arrive(c);
      } else if (this.t >= c.workUntil) this.finish(c);
    }
  }
  incoming() {
    if (this.rand() < 0.1) {
      const h = this.pick(HARD);
      const p = this.sampler();
      const a = this.address(p);
      return this.create({ text: h.text.replaceAll('{road}', a.road || 'ngõ này'), p, channel: this.pick(['zalo', 'web', 'hotline']) });
    }
    const w = { road: 3, light: 3, waste: 4, flood: 1, tree: 1, encroach: 3, build: 1, noise: 2, traffic: 1 };
    let x = this.rand() * 19;
    let cat = 'road';
    for (const [k, v] of Object.entries(w)) if ((x -= v) <= 0) {
      cat = k;
      break;
    }
    // some reports repeat an open issue nearby
    const open = this.reports.filter((r) => r.cat === cat && STATUS[r.status].open);
    let p = null;
    if (open.length && this.rand() < 0.12) {
      const o = this.pick(open);
      p = [o.coord[0] + (this.rand() - 0.5) * 0.0006, o.coord[1] + (this.rand() - 0.5) * 0.0006];
    }
    return this.create({ cat, p, channel: this.pick(['app', 'zalo', 'zalo', 'hotline', 'web']) });
  }
  tick(realSeconds) {
    let dt = (this.speed * realSeconds) / 60;
    while (dt > 0) {
      const d = Math.min(dt, 1);
      this.step(d);
      dt -= d;
    }
    this.emit('tick');
  }
  start() {
    if (this.running) return;
    this.running = true;
    let last = performance.now();
    this.timer = setInterval(() => {
      const now = performance.now();
      this.tick(Math.min(1, (now - last) / 1000));
      last = now;
    }, 250);
  }
  stop() {
    this.running = false;
    clearInterval(this.timer);
  }

  // ---------- scenarios ----------
  scenario(id) {
    if (id === 'rain') {
      const base = this.sampler();
      const cats = ['flood', 'flood', 'flood', 'flood', 'flood', 'flood', 'tree', 'tree', 'flood', 'light', 'tree', 'flood', 'traffic', 'flood'];
      cats.forEach((cat, i) => {
        const p = i < 9 ? [base[0] + (this.rand() - 0.5) * 0.004, base[1] + (this.rand() - 0.5) * 0.004] : this.sampler();
        const near = this.reports.find((r) => r.cat === cat && STATUS[r.status].open && distanceM(r.coord, p) < 300);
        this.create({ cat, p: near && this.rand() < 0.6 ? [near.coord[0] + 0.0001, near.coord[1] + 0.0001] : p, at: this.t - 40 + i * 3, channel: this.pick(['app', 'zalo', 'hotline']) });
      });
      return { center: base, text: `Mưa lớn: ${cats.length} phản ánh ngập, cây gãy trong 40 phút. Hệ thống gom các báo trùng, đẩy ưu tiên Cao cho ngập và cây.` };
    }
    if (id === 'dup') {
      const p = this.sampler();
      const addr = this.address(p);
      let first = null;
      for (let i = 0; i < 6; i++) {
        const r = this.create({ cat: 'road', text: i === 0 ? `Hố sâu giữa đường ${addr.road || ''}, đã có người ngã xe, rất nguy hiểm` : this.textFor('road', addr.road), p: [p[0] + (this.rand() - 0.5) * 0.0004, p[1] + (this.rand() - 0.5) * 0.0004], at: this.t - 30 + i * 5, channel: this.pick(['app', 'zalo', 'hotline']) });
        if (!first) first = r;
      }
      return { center: p, text: '6 người cùng báo một hố sâu trong 30 phút. Báo đầu tiên có "ngã xe" nên được xếp Khẩn; 5 báo sau được nhận diện là trùng để gộp.', focus: first };
    }
    if (id === 'sla') {
      const open = this.reports.filter((r) => ['assigned'].includes(r.status) && !r.escalated).slice(0, 3);
      for (const r of open) {
        r.created -= r.sla;
        r.deadline = r.created + r.sla - 1;
        r.events[0].t = r.created;
      }
      return { text: `${open.length} phản ánh bị giữ lâu ở đơn vị đã vượt hạn: hệ thống báo lãnh đạo phường và nhấp nháy trên bản đồ.`, focus: open[0] };
    }
    if (id === 'hard') {
      const made = HARD.map((h) => {
        const p = this.sampler();
        const a = this.address(p);
        return this.create({ text: h.text.replaceAll('{road}', a.road || 'ngõ này'), p, channel: 'zalo' });
      });
      return { text: 'Một loạt phản ánh mơ hồ hoặc không thuộc thẩm quyền: AI không đủ tin cậy nên chuyển cán bộ duyệt tay ở tab Hàng đợi.', focus: made[0] };
    }
    return null;
  }

  // ---------- stats ----------
  stats() {
    const today = Math.floor(this.t / DAY) * DAY;
    const cur = this.reports.filter((r) => r.status !== 'merged');
    const open = cur.filter((r) => STATUS[r.status].open);
    const overdue = open.filter((r) => this.t > r.deadline);
    const finished = [
      ...this.history.filter((h) => h.created > this.t - 30 * DAY),
      ...cur.filter((r) => r.doneAt !== undefined).map((r) => ({ took: r.doneAt - r.created, onTime: r.doneAt <= r.deadline, rating: r.rating, cat: r.cat })),
    ];
    const rated = finished.filter((f) => f.rating);
    return {
      today: this.reports.filter((r) => r.created >= today).length,
      open: open.length,
      review: cur.filter((r) => r.status === 'new').length,
      overdue: overdue.length,
      onTime: finished.filter((f) => f.onTime).length / Math.max(1, finished.length),
      avgH: finished.reduce((a, f) => a + f.took, 0) / Math.max(1, finished.length) / 60,
      rating: rated.reduce((a, f) => a + f.rating, 0) / Math.max(1, rated.length),
      n30: finished.length,
    };
  }
  daily(days = 14) {
    const out = [];
    const today = Math.floor(this.t / DAY);
    for (let d = today - days + 1; d <= today; d++) {
      const lo = d * DAY;
      const hi = lo + DAY;
      const hs = this.history.filter((h) => h.created >= lo && h.created < hi);
      const rs = this.reports.filter((r) => r.created >= lo && r.created < hi);
      out.push({ day: d, n: hs.length + rs.length, late: hs.filter((h) => !h.onTime).length + rs.filter((r) => r.escalated).length });
    }
    return out;
  }
  byWard() {
    const rows = this.wards.map((w, i) => ({ i, name: w.name, n: 0, late: 0, took: 0, rating: 0, rated: 0, open: 0 }));
    for (const h of this.history) {
      if (h.created < this.t - 30 * DAY) continue;
      const r = rows[h.ward];
      r.n++;
      r.late += h.onTime ? 0 : 1;
      r.took += h.took;
      r.rating += h.rating;
      r.rated++;
    }
    for (const x of this.reports) if (STATUS[x.status].open) rows[x.ward].open++;
    return rows.filter((r) => r.n || r.open);
  }
  byUnit() {
    return Object.entries(UNITS).map(([id, u]) => {
      const hs = this.history.filter((h) => h.unit === id && h.created > this.t - 30 * DAY);
      const open = this.reports.filter((r) => r.unit === id && STATUS[r.status].open);
      return { id, ...u, n: hs.length, onTime: hs.filter((h) => h.onTime).length / Math.max(1, hs.length), avgH: hs.reduce((a, h) => a + h.took, 0) / Math.max(1, hs.length) / 60, open: open.length, overdue: open.filter((r) => this.t > r.deadline).length };
    });
  }
  // Places with repeated reports of the same kind in 90 days: candidates for a permanent fix.
  hotspots(min = 6) {
    const CELL = 0.0007;
    const g = new Map();
    for (const h of this.history) {
      const k = `${h.cat}:${Math.round(h.p[0] / CELL)}:${Math.round(h.p[1] / CELL)}`;
      if (!g.has(k)) g.set(k, []);
      g.get(k).push(h);
    }
    return [...g.values()]
      .filter((a) => a.length >= min)
      .map((a) => {
        const p = [a.reduce((s, h) => s + h.p[0], 0) / a.length, a.reduce((s, h) => s + h.p[1], 0) / a.length];
        return { cat: a[0].cat, n: a.length, p, last: Math.max(...a.map((h) => h.created)), road: this.namer(p), ward: this.wardOf(p) };
      })
      .sort((a, b) => b.n - a.n)
      .slice(0, 12);
  }
}

const FIX = {
  road: ['Vá ổ gà bằng bê tông nhựa nguội', 'Thay nắp hố ga, rào chắn tạm đã thu hồi', 'Cào bóc, vá lại 6 m² mặt đường'],
  light: ['Thay driver LED, đèn sáng lại', 'Thay bóng, kiểm tra tủ điều khiển', 'Siết lại đầu cốt, đèn hết chập chờn'],
  waste: ['Thu gom 1,5 m³ rác, phun khử mùi', 'Bốc dỡ phế thải, lập biên bản đổ trộm', 'Bổ sung lượt thu gom tại điểm'],
  flood: ['Nạo vét miệng cống, nước đã rút', 'Thông tắc cống bằng xe hút', 'Vớt rác chắn song chắn rác, bơm tiêu'],
  tree: ['Cắt cành gãy, thu dọn', 'Chống đỡ cây nghiêng, cắt giảm tán', 'Cưa cây đổ, thông đường'],
  encroach: ['Nhắc nhở, yêu cầu thu dọn, vỉa hè đã thông', 'Lập biên bản vi phạm lấn chiếm', 'Giải tỏa điểm trông giữ xe trái phép'],
  build: ['Kiểm tra hồ sơ cấp phép, lập biên bản, đình chỉ phần cơi nới', 'Yêu cầu che chắn, thu dọn vật liệu'],
  noise: ['Nhắc nhở hộ gia đình, cam kết không tái diễn', 'Lập biên bản hành vi đốt rác'],
  traffic: ['Thay bộ điều khiển đèn tín hiệu', 'Dựng lại biển báo', 'Thay gương cầu lồi'],
  other: ['Cán bộ phường kiểm tra, hướng dẫn người dân'],
};
function pickFix(cat, rand) {
  const a = FIX[cat] || FIX.other;
  return a[Math.floor(rand() * a.length)];
}
export const maskPhone = (p) => `${p.slice(0, 3)}***${p.slice(-3)}`;
export const maskName = (n) => n.split(' ').map((w, i, a) => (i === a.length - 1 ? w : `${w[0]}.`)).join(' ');

// Simple illustration standing in for a citizen photo (before / after).
export function photoSVG(cat, after = false) {
  const c = CATS[cat] || CATS.other;
  const bg = after ? '#dff3e6' : '#f4e8dc';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 120"><rect width="160" height="120" fill="${bg}"/><path d="M0 85 L160 70 L160 120 L0 120Z" fill="#9aa3ad"/><path d="M0 102 L160 92" stroke="#fff" stroke-width="2" stroke-dasharray="10 8"/><text x="80" y="62" font-size="42" text-anchor="middle">${after ? '✅' : c.icon}</text><text x="6" y="14" font-size="9" font-family="sans-serif" fill="#333">${after ? 'Sau xử lý' : 'Trước xử lý'} · ảnh minh họa</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
