// Brochure PDF and social share image for one leasable unit, made in the browser.
// Pages are drawn on canvas (so Vietnamese text renders with the page font), encoded as JPEG and
// wrapped in a minimal hand-written PDF. No server, no extra dependencies.
// pdfFromJpegs() has no DOM dependency and runs in Node too.
import { labelPoint, outlineEdges, compass8 } from './plan.js';

const RAD = Math.PI / 180;
const FONT = "'Be Vietnam Pro', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
export const font = (size, weight = 400) => `${weight} ${Math.round(size)}px ${FONT}`;

const DEFAULT_COLORS = { vacant: '#2f9e6b', hold: '#e0a030', leased: '#8d97a8' };
const DEFAULT_STATUS = {
  vi: { vacant: 'Còn trống', hold: 'Đang đàm phán', leased: 'Đã thuê' },
  en: { vacant: 'Available', hold: 'Under offer', leased: 'Leased' },
};
const COMPASS_EN = {
  Bắc: 'North',
  'Đông Bắc': 'North-east',
  Đông: 'East',
  'Đông Nam': 'South-east',
  Nam: 'South',
  'Tây Nam': 'South-west',
  Tây: 'West',
  'Tây Bắc': 'North-west',
};
const DENSITY_L = { vi: { airy: 'thoáng', std: 'tiêu chuẩn', dense: 'dày', custom: 'phương án riêng' }, en: { airy: 'spacious', std: 'standard', dense: 'dense', custom: 'custom layout' } };
const isCustom = (d) => d === DENSITY_L.vi.custom || d === DENSITY_L.en.custom;

const L = {
  vi: {
    kind: 'BROCHURE Ô CHO THUÊ',
    unitTitle: (id, f) => `Ô ${id} · Tầng ${f}`,
    area: 'Diện tích',
    areaSub: 'tim tường, ước tính',
    rent: 'Giá thuê',
    rentSub: 'đ/m²/tháng',
    totalRent: 'Tiền thuê/tháng',
    totalCost: 'Chi phí/tháng',
    totalRentSub: 'triệu đồng, chưa VAT',
    totalCostSub: 'triệu đồng, gồm phí (ước tính)',
    views: 'Hướng nhìn',
    noView: 'Không có cửa sổ',
    viewsSub: (n, g) => `${n} ô kính · ${g} m mặt kính`,
    sun: 'Nắng trực tiếp',
    sunSub: (m, a, d) => `sáng ${m} h · chiều ${a} h · ngày ${d}`,
    noSunSub: (d) => `không có nắng chiếu vào · ngày ${d}`,
    seats: 'Bố trí thử',
    seatsSub: (dens, per) => `chỗ ngồi, ${isCustom(dens) ? '' : 'mật độ '}${dens}${per ? ` · ${per} m²/người` : ''}`,
    handover: 'Bàn giao',
    from: 'Từ',
    leasedNow: 'Đang có khách thuê',
    entrance: 'Cửa vào',
    entranceSub: (core) => `cách lõi thang máy ≈ ${core} m`,
    unknown: 'Chưa xác định',
    status: 'Trạng thái',
    windows: 'Cửa sổ',
    core: 'Tới lõi thang máy',
    sunRow: (d) => `Nắng ngày ${d}`,
    rooms: (n) => `${n} phòng`,
    highlights: 'Điểm nổi bật',
    planTitle: (f) => `Mặt bằng tầng ${f}`,
    planNote: (id) => `Ô ${id} được viền đậm. Bàn ghế là phương án bố trí thử để ước sức chứa.`,
    infoTitle: 'Thông tin ô',
    costTitle: 'Chi phí ước tính mỗi tháng',
    costTotal: 'Tổng cộng',
    rentRow: 'Tiền thuê',
    contact: 'Xem 3D trực tuyến và đặt lịch xem thực tế:',
    contactLine: (b) => `Liên hệ đội cho thuê ${b} để nhận báo giá chính thức.`,
    disclaimer: 'Dữ liệu cho thuê là mô phỏng; diện tích ước tính theo tim tường, cần đối chiếu hồ sơ pháp lý.',
    generated: (d) => `Tạo ngày ${d}`,
    page: (i, n) => `Trang ${i}/${n}`,
    selected: 'Ô đang xem',
    meeting: 'Phòng họp',
    pantry: 'Pantry',
    north: 'B',
    tipCorner: (n) => `Ô góc, nhìn ${n} hướng, nhiều ánh sáng tự nhiên.`,
    tipAfternoon: 'Có nắng chiều chiếu trực tiếp: nên tính rèm hoặc kính Low-E.',
    tipDiffuse: 'Ánh sáng tán xạ đều, hợp làm khu làm việc tập trung.',
    tipSeats: (s, dens) => `Bố trí thử được ${s} chỗ ngồi${isCustom(dens) ? ' theo phương án riêng của khách' : ` ở mật độ ${dens}`}.`,
    tipCore: (m) => `Cách lõi thang máy khoảng ${m} m.`,
    tipEntrance: (d) => `Cửa vào mở ra hành lang, quay về hướng ${d}.`,
    tipReady: (r) => `Có thể bàn giao từ ${r}.`,
    money: (v) => `${num(v, 0, 'vi')} đ`,
    perMonth: '/tháng',
  },
  en: {
    kind: 'UNIT BROCHURE',
    unitTitle: (id, f) => `Unit ${id} · Floor ${f}`,
    area: 'Area',
    areaSub: 'centre-line, estimated',
    rent: 'Rent',
    rentSub: 'VND/m²/month',
    totalRent: 'Monthly rent',
    totalCost: 'Monthly cost',
    totalRentSub: 'million VND, excl. VAT',
    totalCostSub: 'million VND, incl. charges (est.)',
    views: 'Views',
    noView: 'No windows',
    viewsSub: (n, g) => `${n} windows · ${g} m of glazing`,
    sun: 'Direct sun',
    sunSub: (m, a, d) => `morning ${m} h · afternoon ${a} h · ${d}`,
    noSunSub: (d) => `no direct sun · ${d}`,
    seats: 'Test fit',
    seatsSub: (dens, per) => `seats, ${dens}${isCustom(dens) ? '' : ' density'}${per ? ` · ${per} m²/person` : ''}`,
    handover: 'Handover',
    from: 'From',
    leasedNow: 'Currently leased',
    entrance: 'Entrance',
    entranceSub: (core) => `≈ ${core} m to the lift core`,
    unknown: 'Not identified',
    status: 'Status',
    windows: 'Windows',
    core: 'To the lift core',
    sunRow: (d) => `Sun on ${d}`,
    rooms: (n) => `${n} rooms`,
    highlights: 'Highlights',
    planTitle: (f) => `Floor ${f} plan`,
    planNote: (id) => `Unit ${id} is outlined. Desks show a test fit used to estimate capacity.`,
    infoTitle: 'Unit details',
    costTitle: 'Estimated monthly cost',
    costTotal: 'Total',
    rentRow: 'Rent',
    contact: 'View it in 3D online and book a site visit:',
    contactLine: (b) => `Contact the ${b} leasing team for a formal quote.`,
    disclaimer: 'Leasing data are simulated; areas are centre-line estimates and must be checked against legal documents.',
    generated: (d) => `Generated ${d}`,
    page: (i, n) => `Page ${i}/${n}`,
    selected: 'This unit',
    meeting: 'Meeting',
    pantry: 'Pantry',
    north: 'N',
    tipCorner: (n) => `Corner unit with views in ${n} directions and plenty of daylight.`,
    tipAfternoon: 'Direct afternoon sun: plan for blinds or low-E glass.',
    tipDiffuse: 'Even, diffuse daylight, good for focused work areas.',
    tipSeats: (s, dens) => isCustom(dens) ? `The tenant’s own layout gives ${s} seats.` : `A ${dens} test fit gives ${s} seats.`,
    tipCore: (m) => `About ${m} m from the lift core.`,
    tipEntrance: (d) => `Entrance opens onto the corridor, facing ${d}.`,
    tipReady: (r) => `Available for handover from ${r}.`,
    money: (v) => `VND ${num(v, 0, 'en')}`,
    perMonth: '/month',
  },
};

function num(n, d = 0, lang = 'vi') {
  if (!Number.isFinite(n)) return '–';
  return n.toLocaleString(lang === 'en' ? 'en-US' : 'vi-VN', { maximumFractionDigits: d, minimumFractionDigits: d });
}
const dirName = (d, lang) => (lang === 'en' ? COMPASS_EN[d] || d : d);
const dayLabel = (iso) => (iso ? iso.split('-').reverse().slice(0, 2).join('/') : '');

// ---------------------------------------------------------------- minimal PDF writer
// Width, height and component count from the JPEG's SOF marker.
function jpegInfo(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8) throw new Error('not a JPEG');
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) {
      i++;
      continue;
    }
    const m = b[i + 1];
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7) || m === 0xff) {
      i += m === 0xff ? 1 : 2;
      continue;
    }
    const segLen = (b[i + 2] << 8) | b[i + 3];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      return { h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8], comps: b[i + 9] };
    }
    i += 2 + segLen;
  }
  throw new Error('JPEG without SOF marker');
}

const latin1 = (s) => {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
};
// PDF text string as UTF-16BE hex with BOM, safe for any Unicode title
const pdfText = (s) => {
  let hex = 'FEFF';
  for (const ch of String(s)) {
    const c = ch.codePointAt(0);
    if (c > 0xffff) {
      const v = c - 0x10000;
      hex += (0xd800 + (v >> 10)).toString(16).padStart(4, '0') + (0xdc00 + (v & 0x3ff)).toString(16).padStart(4, '0');
    } else hex += c.toString(16).padStart(4, '0');
  }
  return `<${hex.toUpperCase()}>`;
};

// pages: [{ jpeg: Uint8Array, wPx, hPx, links? }] -> PDF bytes, one image per page, centred and fitted.
export function pdfFromJpegs(pages, { pageWmm = 210, pageHmm = 297, title = '' } = {}) {
  if (!pages?.length) throw new Error('no pages');
  const W = (pageWmm * 72) / 25.4;
  const H = (pageHmm * 72) / 25.4;
  const f = (v) => (+v.toFixed(3)).toString();
  const chunks = [];
  const offsets = [];
  let size = 0;
  const push = (b) => {
    chunks.push(b);
    size += b.length;
  };
  const obj = (n, ...parts) => {
    offsets[n] = size;
    push(latin1(`${n} 0 obj\n`));
    for (const p of parts) push(typeof p === 'string' ? latin1(p) : p);
    push(latin1('\nendobj\n'));
  };
  const n = pages.length;
  const pageObj = (i) => 4 + i * 3;
  push(latin1('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n'));
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Count ${n} /Kids [${pages.map((_, i) => `${pageObj(i)} 0 R`).join(' ')}] >>`);
  obj(3, `<< /Title ${pdfText(title || 'Brochure')} /Creator ${pdfText('Leasing Twin PoC')} /Producer ${pdfText('Leasing Twin PoC')} >>`);
  pages.forEach((pg, i) => {
    const info = jpegInfo(pg.jpeg);
    const wPx = pg.wPx || info.w;
    const hPx = pg.hPx || info.h;
    const cs = info.comps === 1 ? '/DeviceGray' : info.comps === 4 ? '/DeviceCMYK' : '/DeviceRGB';
    const a = wPx / hPx;
    const [dw, dh] = a > W / H ? [W, W / a] : [H * a, H];
    const content = `q ${f(dw)} 0 0 ${f(dh)} ${f((W - dw) / 2)} ${f((H - dh) / 2)} cm /Im0 Do Q`;
    const p = pageObj(i);
    // clickable areas: { x, y, w, h, url } in image pixels from the top left
    const k = dw / wPx;
    const [ox, oy] = [(W - dw) / 2, (H + dh) / 2];
    const uri = (u) => u.replace(/[^\x21-\x7e]/gu, encodeURIComponent).replace(/[()\\]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
    const annots = (pg.links || []).map((l) => `<< /Type /Annot /Subtype /Link /Border [0 0 0] /Rect [${f(ox + l.x * k)} ${f(oy - (l.y + l.h) * k)} ${f(ox + (l.x + l.w) * k)} ${f(oy - l.y * k)}] /A << /S /URI /URI (${uri(l.url)}) >> >>`);
    obj(p, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(W)} ${f(H)}] /Resources << /XObject << /Im0 ${p + 2} 0 R >> >> /Contents ${p + 1} 0 R${annots.length ? ` /Annots [${annots.join(' ')}]` : ''} >>`);
    obj(p + 1, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    obj(
      p + 2,
      `<< /Type /XObject /Subtype /Image /Width ${info.w} /Height ${info.h} /ColorSpace ${cs} /BitsPerComponent 8 /Filter /DCTDecode${
        info.comps === 4 ? ' /Decode [1 0 1 0 1 0 1 0]' : ''
      } /Length ${pg.jpeg.length} >>\nstream\n`,
      pg.jpeg,
      '\nendstream',
    );
  });
  const count = 4 + n * 3;
  const xref = size;
  let x = `xref\n0 ${count}\n0000000000 65535 f \n`;
  for (let k = 1; k < count; k++) x += `${String(offsets[k]).padStart(10, '0')} 00000 n \n`;
  x += `trailer\n<< /Size ${count} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  push(latin1(x));
  const out = new Uint8Array(size);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

// ---------------------------------------------------------------- canvas helpers
export function rrect(ctx, x, y, w, h, r) {
  const k = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + k, y);
  ctx.arcTo(x + w, y, x + w, y + h, k);
  ctx.arcTo(x + w, y + h, x, y + h, k);
  ctx.arcTo(x, y + h, x, y, k);
  ctx.arcTo(x, y, x + w, y, k);
  ctx.closePath();
}

export function wrap(ctx, text, maxW) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    const t = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(t).width <= maxW || !cur) cur = t;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

// shrink the font until the text fits on one line; returns the size used
export function fitFont(ctx, text, maxW, size, weight, min = size * 0.55) {
  let s = size;
  ctx.font = font(s, weight);
  while (s > min && ctx.measureText(text).width > maxW) {
    s -= 1;
    ctx.font = font(s, weight);
  }
  return s;
}

export function ellipsize(ctx, text, maxW) {
  if (ctx.measureText(text).width <= maxW) return text;
  let t = String(text);
  while (t.length > 1 && ctx.measureText(`${t}…`).width > maxW) t = t.slice(0, -1);
  return `${t}…`;
}

function pill(ctx, text, x, y, color, size = 22) {
  ctx.font = font(size, 700);
  const w = ctx.measureText(text).width + size * 1.3;
  const h = size * 1.75;
  rrect(ctx, x, y, w, h, h / 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + size * 0.65, y + h / 2 + 1);
  ctx.textBaseline = 'alphabetic';
  return { w, h };
}

function loadImage(src) {
  return new Promise((resolve) => {
    if (!src) return resolve(null);
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function drawCover(ctx, img, x, y, w, h, r = 0) {
  const a = img.width / img.height;
  let sw = img.width;
  let sh = img.height;
  if (a > w / h) sw = img.height * (w / h);
  else sh = img.width / (w / h);
  ctx.save();
  if (r) {
    rrect(ctx, x, y, w, h, r);
    ctx.clip();
  }
  ctx.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, x, y, w, h);
  ctx.restore();
}

const hexA = (hex, a) => {
  const h = String(hex).replace('#', '');
  const v = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.padEnd(6, '0');
  return `rgba(${parseInt(v.slice(0, 2), 16)},${parseInt(v.slice(2, 4), 16)},${parseInt(v.slice(4, 6), 16)},${a})`;
};

// ---------------------------------------------------------------- 2D floor plan
// Draws the floor (plan metres, y up) into the rect. Returns { s, X, Y, P } (P maps a plan point to canvas).
export function drawFloorPlan(
  ctx,
  plan,
  { x, y, w, h, units = [], highlight = null, fit = null, north = plan?.north ?? 0, statusColors = DEFAULT_COLORS, accent = '#2e7dd1', pad = 46, lang = 'vi', labels = true } = {},
) {
  const T = L[lang] || L.vi;
  const bb = plan.bbox;
  const bw = Math.max(1, bb.maxX - bb.minX);
  const bh = Math.max(1, bb.maxY - bb.minY);
  const s = Math.max(0.01, Math.min((w - 2 * pad) / bw, (h - 2 * pad) / bh));
  const ox = x + (w - bw * s) / 2;
  const oy = y + (h - bh * s) / 2;
  const X = (p) => ox + (p[0] - bb.minX) * s;
  const Y = (p) => oy + (bb.maxY - p[1]) * s;
  const P = (p) => [X(p), Y(p)];
  const poly = (pts) => {
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(X(p), Y(p)) : ctx.moveTo(X(p), Y(p))));
    ctx.closePath();
  };
  const outline = (pts) => {
    if (outlineEdges(pts).length === pts.length) return poly(pts);
    ctx.beginPath();
    for (const [a, b] of outlineEdges(pts)) {
      ctx.moveTo(X(a), Y(a));
      ctx.lineTo(X(b), Y(b));
    }
  };
  const seg = (a, b) => {
    ctx.beginPath();
    ctx.moveTo(X(a), Y(a));
    ctx.lineTo(X(b), Y(b));
    ctx.stroke();
  };
  const hl = typeof highlight === 'string' ? units.find((u) => u.id === highlight) : highlight;
  ctx.save();
  ctx.lineJoin = 'miter';

  // floor slab
  ctx.fillStyle = '#f6f7f9';
  if (plan.footprint && !plan.footprint.leaked) for (const [x0, y0, x1, y1] of plan.footprint.rects) ctx.fillRect(X([x0, 0]) - 0.5, Y([0, y1]) - 0.5, (x1 - x0) * s + 1, (y1 - y0) * s + 1);
  else ctx.fillRect(X([bb.minX, 0]), Y([0, bb.maxY]), bw * s, bh * s);

  // units tinted by status
  for (const u of units) {
    const c = statusColors[u.status] || '#8d97a8';
    poly(u.poly);
    ctx.fillStyle = hexA(c, u === hl || u.id === hl?.id ? 0.3 : 0.16);
    ctx.fill();
  }
  if (hl && !units.some((u) => u.id === hl.id)) {
    poly(hl.poly);
    ctx.fillStyle = hexA(accent, 0.18);
    ctx.fill();
  }

  // cores, hatched
  for (const c of plan.cores || []) {
    poly(c);
    ctx.fillStyle = '#e1e5ec';
    ctx.fill();
    ctx.save();
    poly(c);
    ctx.clip();
    const xs = c.map(X);
    const ys = c.map(Y);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    ctx.strokeStyle = '#b8c0cc';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let k = x0 - (y1 - y0); k < x1; k += 9) {
      ctx.moveTo(k, y1);
      ctx.lineTo(k + (y1 - y0), y0);
    }
    ctx.stroke();
    ctx.restore();
    poly(c);
    ctx.strokeStyle = '#8f99a8';
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }

  // test-fit rooms and desks (room names go on top of everything else, see below)
  for (const r of fit?.rooms || []) {
    const pantry = r.kind === 'pantry';
    poly(r.poly);
    ctx.fillStyle = pantry ? '#fdf0da' : '#e2eefc';
    ctx.fill();
    ctx.strokeStyle = pantry ? '#d39a2c' : '#3d7fcf';
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }
  for (const r of fit?.props || []) {
    poly(r.poly);
    ctx.fillStyle = '#e3efe5';
    ctx.fill();
    ctx.strokeStyle = '#6f9a78';
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }
  for (const p of fit?.pairs || []) {
    const half = (p.w * 0.96) / 2;
    for (const side of [1, -1]) {
      // desk top spans 0..0.7 m across the bench, chair centred at 0.98 m
      const rect = p.horiz
        ? [p.c[0] - half, p.c[1] + Math.min(0, side * 0.7), p.c[0] + half, p.c[1] + Math.max(0, side * 0.7)]
        : [p.c[0] + Math.min(0, side * 0.7), p.c[1] - half, p.c[0] + Math.max(0, side * 0.7), p.c[1] + half];
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#7d8796';
      ctx.lineWidth = 0.8;
      const rx = X([rect[0], 0]);
      const ry = Y([0, rect[3]]);
      ctx.fillRect(rx, ry, (rect[2] - rect[0]) * s, (rect[3] - rect[1]) * s);
      ctx.strokeRect(rx, ry, (rect[2] - rect[0]) * s, (rect[3] - rect[1]) * s);
      const ch = p.horiz ? [p.c[0], p.c[1] + side * 0.98] : [p.c[0] + side * 0.98, p.c[1]];
      ctx.beginPath();
      ctx.arc(X(ch), Y(ch), Math.max(1.5, 0.24 * s), 0, Math.PI * 2);
      ctx.fillStyle = '#9db1c7';
      ctx.fill();
    }
  }

  // walls (square caps close the corners; openings are painted over them afterwards)
  ctx.lineCap = 'square';
  for (const wl of plan.walls || []) {
    ctx.strokeStyle = wl.single ? '#5b6676' : '#1f2a38';
    ctx.lineWidth = Math.max(1.4, wl.t * s);
    seg(wl.a, wl.b);
  }
  ctx.lineCap = 'butt';
  const ends = (o) => [
    [o.c[0] - (o.u[0] * o.w) / 2, o.c[1] - (o.u[1] * o.w) / 2],
    [o.c[0] + (o.u[0] * o.w) / 2, o.c[1] + (o.u[1] * o.w) / 2],
  ];
  for (const o of plan.openings || []) {
    const [a, b] = ends(o);
    if (o.kind === 'window') {
      ctx.strokeStyle = '#cfe7fa';
      ctx.lineWidth = Math.max(2.5, o.t * s + 1);
      seg(a, b);
      ctx.strokeStyle = '#2e7dd1';
      ctx.lineWidth = 1.3;
      seg(a, b);
    } else {
      ctx.strokeStyle = '#f6f7f9';
      ctx.lineWidth = Math.max(2.5, o.t * s + 1);
      seg(a, b);
      ctx.strokeStyle = '#8a5a2b';
      ctx.lineWidth = 1.3;
      if (o.swing) {
        // leaf from the hinge along the swing direction, quarter arc back to the jamb
        const leaf = [a[0] + o.swing[0] * o.w, a[1] + o.swing[1] * o.w];
        seg(a, leaf);
        ctx.beginPath();
        for (let k = 0; k <= 16; k++) {
          const t = (k / 16) * (Math.PI / 2);
          const d = [Math.cos(t) * o.u[0] + Math.sin(t) * o.swing[0], Math.cos(t) * o.u[1] + Math.sin(t) * o.swing[1]];
          const q = [a[0] + d[0] * o.w, a[1] + d[1] * o.w];
          k ? ctx.lineTo(X(q), Y(q)) : ctx.moveTo(X(q), Y(q));
        }
        ctx.setLineDash([4, 3]);
        ctx.stroke();
        ctx.setLineDash([]);
      } else seg(a, b);
    }
  }

  // columns
  for (const c of plan.columns || []) {
    poly(c);
    ctx.fillStyle = '#2b3644';
    ctx.fill();
  }

  for (const r of fit?.rooms || []) {
    if (r.kind === 'phone') continue; // too small for a name
    const pantry = r.kind === 'pantry';
    const c = labelPoint(r.poly);
    ctx.font = font(Math.max(10, Math.min(16, s * 0.55)), 700);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    const t = r.label || (pantry ? T.pantry : T.meeting);
    ctx.strokeText(t, X(c), Y(c));
    ctx.fillStyle = pantry ? '#8a5a14' : '#1f4f8f';
    ctx.fillText(t, X(c), Y(c));
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.lineJoin = 'miter';
  }

  // unit outlines and labels
  for (const u of units) {
    if (u.id === hl?.id) continue;
    outline(u.poly);
    ctx.strokeStyle = hexA(statusColors[u.status] || '#8d97a8', 0.85);
    ctx.lineWidth = 1.6;
    ctx.setLineDash([7, 5]);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  if (hl) {
    outline(hl.poly);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 5;
    ctx.stroke();
  }
  if (labels)
    for (const u of hl && !units.some((v) => v.id === hl.id) ? [...units, hl] : units) {
      const sel = u.id === hl?.id;
      if (sel && (fit?.pairs?.length || fit?.rooms?.length)) {
        // the middle of a furnished unit is busy: tag its top-left corner instead
        const cx = Math.min(...u.poly.map(X));
        const cy = Math.min(...u.poly.map(Y));
        ctx.font = font(Math.max(13, Math.min(20, s * 0.8)), 800);
        const t = `${u.label} · ${num(u.area, 0, lang)} m²`;
        const tw = ctx.measureText(t).width + 18;
        const th = Math.max(13, Math.min(20, s * 0.8)) * 1.6;
        rrect(ctx, cx + 8, cy + 8, tw, th, th / 2);
        ctx.fillStyle = accent;
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.textBaseline = 'middle';
        ctx.fillText(t, cx + 17, cy + 8 + th / 2 + 1);
        ctx.textBaseline = 'alphabetic';
        continue;
      }
      const c = labelPoint(u.poly);
      const fs = Math.max(11, Math.min(sel ? 26 : 20, s * (sel ? 1.1 : 0.85)));
      ctx.font = font(fs, 800);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(255,255,255,0.92)';
      ctx.lineJoin = 'round';
      ctx.strokeText(u.label, X(c), Y(c) - fs * 0.45);
      ctx.fillStyle = sel ? accent : '#1f2a38';
      ctx.fillText(u.label, X(c), Y(c) - fs * 0.45);
      ctx.font = font(fs * 0.62, 600);
      const sub = `${num(u.area, 0, lang)} m²`;
      ctx.strokeText(sub, X(c), Y(c) + fs * 0.5);
      ctx.fillStyle = '#4a5566';
      ctx.fillText(sub, X(c), Y(c) + fs * 0.5);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.lineJoin = 'miter';
    }

  // north arrow (plan.north is the drawing bearing of true north, clockwise from drawing +y = canvas up)
  const nx = x + w - 40;
  const ny = y + 48;
  ctx.beginPath();
  ctx.arc(nx, ny, 24, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.strokeStyle = '#c3cad4';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.save();
  ctx.translate(nx, ny);
  ctx.rotate(north * RAD);
  ctx.beginPath();
  ctx.moveTo(0, -20);
  ctx.lineTo(7, 4);
  ctx.lineTo(0, 0);
  ctx.lineTo(-7, 4);
  ctx.closePath();
  ctx.fillStyle = '#d64545';
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(0, 20);
  ctx.lineTo(7, 4);
  ctx.lineTo(0, 0);
  ctx.lineTo(-7, 4);
  ctx.closePath();
  ctx.fillStyle = '#9aa3b0';
  ctx.fill();
  ctx.restore();
  const tip = [nx + Math.sin(north * RAD) * 33, ny - Math.cos(north * RAD) * 33];
  ctx.font = font(15, 800);
  ctx.fillStyle = '#d64545';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(T.north, tip[0], tip[1]);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  // scale bar
  const target = (w * 0.2) / s;
  const Ls = [1, 2, 5, 10, 20, 50, 100, 200];
  const Lm = Ls.reduce((best, v) => (v <= target ? v : best), 1);
  const sx = x + 18;
  const sy = y + h - 22;
  const sw = Lm * s;
  ctx.fillStyle = '#1f2a38';
  ctx.fillRect(sx, sy, sw / 2, 7);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(sx + sw / 2, sy, sw / 2, 7);
  ctx.strokeStyle = '#1f2a38';
  ctx.lineWidth = 1;
  ctx.strokeRect(sx, sy, sw, 7);
  ctx.font = font(13, 600);
  ctx.fillStyle = '#3b4658';
  ctx.fillText('0', sx - 3, sy - 6);
  ctx.textAlign = 'right';
  ctx.fillText(`${Lm} m`, sx + sw + 6, sy - 6);
  ctx.textAlign = 'left';
  ctx.restore();
  return { s, X, Y, P };
}

// ---------------------------------------------------------------- shared derived values
function derive(data) {
  const lang = data.lang === 'en' ? 'en' : 'vi';
  const T = L[lang];
  const u = data.unit;
  const a = data.analysis || {};
  const fit = data.fit || null;
  const brand = { name: data.brand?.name || (lang === 'en' ? 'Leasing team' : 'Đội cho thuê'), color: data.brand?.color || '#2e7dd1' };
  const statusLabels = data.statusLabels || DEFAULT_STATUS[lang];
  const statusColors = { ...DEFAULT_COLORS, ...(data.statusColors || {}) };
  const rentMonth = (u.price || 0) * (u.area || 0);
  const cost =
    data.cost && data.cost.rows?.length
      ? data.cost
      : { rows: [[T.rentRow, rentMonth]], total: rentMonth, fallback: true };
  const facing = (a.facing || []).map(([d]) => dirName(d, lang));
  const sunM = a.sunHours?.morning || 0;
  const sunA = a.sunHours?.afternoon || 0;
  const dens = DENSITY_L[lang][fit?.density] || DENSITY_L[lang].std;
  const day = dayLabel(data.day);
  const tips = [];
  if (facing.length >= 2) tips.push(T.tipCorner(facing.length));
  if (sunA >= 2) tips.push(T.tipAfternoon);
  else if ((a.facing || []).some(([d]) => /Bắc/.test(d)) && sunM + sunA < 1.5) tips.push(T.tipDiffuse);
  if (fit?.seats) tips.push(T.tipSeats(fit.seats, dens));
  if (a.entrance) tips.push(T.tipEntrance(dirName(compass8(a.entrance.bearing), lang)));
  if (Number.isFinite(a.toCore)) tips.push(T.tipCore(num(a.toCore, 0, lang)));
  if (u.ready) tips.push(T.tipReady(u.ready));
  return { lang, T, u, a, fit, brand, statusLabels, statusColors, rentMonth, cost, facing, sunM, sunA, dens, day, tips };
}

const money = (v, lang) => (typeof v === 'number' ? L[lang].money(v) : String(v ?? ''));

export async function fontsReady() {
  if (typeof document === 'undefined' || !document.fonts) return;
  const wait = Promise.all([400, 600, 700, 800].map((wt) => document.fonts.load(`${wt} 32px 'Be Vietnam Pro'`, 'Tiếng Việt ổ'))).catch(() => {});
  await Promise.race([wait, new Promise((r) => setTimeout(r, 3000))]);
  await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 1000))]);
}

export function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function footer(ctx, d, W, H, i, n) {
  const { T, lang } = d;
  ctx.fillStyle = '#e1e5eb';
  ctx.fillRect(70, H - 92, W - 140, 2);
  ctx.font = font(19, 400);
  ctx.fillStyle = '#6a7585';
  const lines = wrap(ctx, T.disclaimer, W - 140 - 220);
  lines.slice(0, 2).forEach((l, k) => ctx.fillText(l, 70, H - 58 + k * 26));
  ctx.textAlign = 'right';
  ctx.fillText(T.page(i, n), W - 70, H - 58);
  const today = new Date();
  ctx.fillText(T.generated(today.toLocaleDateString(lang === 'en' ? 'en-GB' : 'vi-VN')), W - 70, H - 32);
  ctx.textAlign = 'left';
}

function tile(ctx, x, y, w, h, label, value, sub, color = '#0f1b2d') {
  rrect(ctx, x, y, w, h, 16);
  ctx.fillStyle = '#f4f6f9';
  ctx.fill();
  const lb = label.toUpperCase();
  fitFont(ctx, lb, w - 36, 20, 600, 15);
  ctx.fillStyle = '#5d6878';
  ctx.fillText(ellipsize(ctx, lb, w - 36), x + 18, y + 36);
  fitFont(ctx, value, w - 36, 38, 800, 22);
  ctx.fillStyle = color;
  ctx.fillText(value, x + 18, y + 84);
  if (sub) {
    ctx.font = font(17, 400);
    ctx.fillStyle = '#5d6878';
    const lines = wrap(ctx, sub, w - 36).slice(0, 2);
    lines.forEach((l, k) => ctx.fillText(ellipsize(ctx, l, w - 36), x + 18, y + 114 + k * 22));
  }
}

// ---------------------------------------------------------------- brochure pages
async function page1(d, data) {
  const W = 1240;
  const H = 1754;
  const c = canvas(W, H);
  const ctx = c.getContext('2d');
  const { T, u, a, fit, brand, lang } = d;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);

  // brand header
  ctx.fillStyle = brand.color;
  ctx.fillRect(0, 0, W, 118);
  ctx.fillStyle = '#ffffff';
  fitFont(ctx, brand.name, 700, 38, 800, 24);
  ctx.fillText(brand.name, 70, 72);
  ctx.font = font(20, 700);
  ctx.textAlign = 'right';
  ctx.fillText(T.kind, W - 70, 66);
  ctx.textAlign = 'left';

  // title
  ctx.font = font(26, 500);
  ctx.fillStyle = '#5d6878';
  ctx.fillText(ellipsize(ctx, data.building?.name || '', W - 140), 70, 178);
  const title = T.unitTitle(u.id, u.floor);
  const ts = fitFont(ctx, title, W - 140 - 260, 64, 800, 36);
  ctx.fillStyle = '#0f1b2d';
  ctx.fillText(title, 70, 250);
  const tw = ctx.measureText(title).width;
  ctx.font = font(ts, 800);
  pill(ctx, d.statusLabels[u.status] || u.status, 70 + tw + 22, 250 - ts * 0.78, d.statusColors[u.status] || '#8d97a8', 24);

  // hero: 3D snapshot, or the floor plan when there is none
  const hx = 70;
  const hy = 290;
  const hw = W - 140;
  const hh = 640;
  const img = await loadImage(data.snapshot);
  if (img) drawCover(ctx, img, hx, hy, hw, hh, 22);
  else {
    rrect(ctx, hx, hy, hw, hh, 22);
    ctx.fillStyle = '#eef1f5';
    ctx.fill();
    drawFloorPlan(ctx, data.plan, { x: hx, y: hy, w: hw, h: hh, units: data.units || [u], highlight: u, fit, statusColors: d.statusColors, accent: brand.color, lang });
  }

  // KPI tiles, 4 x 2
  const tw4 = (W - 140 - 3 * 20) / 4;
  const th = 162;
  const ty = hy + hh + 34;
  const totalMonth = d.cost.fallback ? d.rentMonth : d.cost.total;
  const tiles = [
    [T.area, `${num(u.area, 1, lang)} m²`, T.areaSub],
    [T.rent, num(u.price, 0, lang), T.rentSub],
    [d.cost.fallback ? T.totalRent : T.totalCost, num(totalMonth / 1e6, 1, lang), d.cost.fallback ? T.totalRentSub : T.totalCostSub, brand.color],
    [T.views, d.facing.slice(0, 2).join(', ') || T.noView, a.windows ? T.viewsSub(a.windows, num(a.glazing || 0, 1, lang)) : ''],
    [T.sun, `${num(d.sunM + d.sunA, 1, lang)} h`, d.sunM + d.sunA ? T.sunSub(num(d.sunM, 1, lang), num(d.sunA, 1, lang), d.day) : T.noSunSub(d.day)],
    [T.seats, fit ? String(fit.seats) : '–', fit ? T.seatsSub(d.dens, fit.seats ? num(u.area / fit.seats, 1, lang) : '') : ''],
    [T.handover, u.ready || '–', u.ready ? `${T.from} ${u.ready}` : T.leasedNow],
    [T.entrance, a.entrance ? dirName(compass8(a.entrance.bearing), lang) : T.unknown, Number.isFinite(a.toCore) ? T.entranceSub(num(a.toCore, 0, lang)) : ''],
  ];
  tiles.forEach(([lb, v, sub, col], i) => tile(ctx, 70 + (i % 4) * (tw4 + 20), ty + Math.floor(i / 4) * (th + 20), tw4, th, lb, v, sub, col));

  // highlights
  let y = ty + 2 * th + 20 + 66;
  ctx.font = font(28, 800);
  ctx.fillStyle = '#0f1b2d';
  ctx.fillText(T.highlights, 70, y);
  y += 16;
  ctx.font = font(22, 400);
  for (const t of d.tips.slice(0, 5)) {
    const lines = wrap(ctx, t, W - 140 - 34);
    if (y + lines.length * 32 > H - 230) break;
    ctx.fillStyle = brand.color;
    ctx.beginPath();
    ctx.arc(80, y + 24, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#2b3a4f';
    lines.forEach((l, k) => ctx.fillText(l, 104, y + 32 + k * 32));
    y += lines.length * 32 + 8;
  }

  // link
  if (data.link) {
    const ly = H - 200;
    rrect(ctx, 70, ly, W - 140, 86, 16);
    ctx.fillStyle = hexA(brand.color, 0.09);
    ctx.fill();
    ctx.font = font(20, 600);
    ctx.fillStyle = '#2b3a4f';
    ctx.fillText(T.contact, 94, ly + 34);
    ctx.font = font(20, 700);
    ctx.fillStyle = brand.color;
    ctx.fillText(ellipsize(ctx, data.link, W - 140 - 48), 94, ly + 66);
    c.links = [{ x: 70, y: ly, w: W - 140, h: 86, url: data.linkFull || data.link }];
  }
  footer(ctx, d, W, H, 1, 2);
  return c;
}

async function page2(d, data) {
  const W = 1240;
  const H = 1754;
  const c = canvas(W, H);
  const ctx = c.getContext('2d');
  const { T, u, a, fit, brand, lang } = d;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = brand.color;
  ctx.fillRect(0, 0, W, 96);
  ctx.fillStyle = '#ffffff';
  ctx.font = font(26, 800);
  ctx.fillText(ellipsize(ctx, `${T.unitTitle(u.id, u.floor)} · ${data.building?.name || ''}`, W - 140 - 200), 70, 60);
  ctx.font = font(19, 700);
  ctx.textAlign = 'right';
  ctx.fillText(brand.name, W - 70, 58);
  ctx.textAlign = 'left';

  // floor plan
  ctx.font = font(32, 800);
  ctx.fillStyle = '#0f1b2d';
  ctx.fillText(T.planTitle(u.floor), 70, 160);
  ctx.font = font(19, 400);
  ctx.fillStyle = '#5d6878';
  ctx.fillText(ellipsize(ctx, T.planNote(u.id), W - 140), 70, 192);
  const px = 70;
  const py = 214;
  const pw = W - 140;
  const ph = 760;
  rrect(ctx, px, py, pw, ph, 18);
  ctx.fillStyle = '#fbfcfd';
  ctx.fill();
  ctx.strokeStyle = '#e1e5eb';
  ctx.lineWidth = 2;
  ctx.stroke();
  drawFloorPlan(ctx, data.plan, { x: px, y: py, w: pw, h: ph, units: data.units?.length ? data.units : [u], highlight: u, fit, statusColors: d.statusColors, accent: brand.color, lang });

  // legend
  let lx = 70;
  const ly = py + ph + 34;
  ctx.font = font(18, 600);
  const legend = [
    ...Object.entries(d.statusLabels).map(([k, lb]) => [d.statusColors[k], lb, false]),
    [brand.color, T.selected, true],
  ];
  for (const [col, lb, outline] of legend) {
    if (outline) {
      ctx.strokeStyle = col;
      ctx.lineWidth = 4;
      ctx.strokeRect(lx + 2, ly - 16, 20, 20);
    } else {
      ctx.fillStyle = hexA(col, 0.55);
      ctx.fillRect(lx, ly - 18, 24, 24);
    }
    ctx.fillStyle = '#3b4658';
    ctx.fillText(lb, lx + 34, ly);
    lx += 34 + ctx.measureText(lb).width + 34;
  }

  // details table (left) and cost table (right)
  const top = ly + 56;
  const colW = (W - 140 - 40) / 2;
  const rows = [
    [T.status, d.statusLabels[u.status] || u.status],
    [T.area, `${num(u.area, 1, lang)} m²`],
    [T.rent, `${num(u.price, 0, lang)} ${T.rentSub}`],
    [T.views, d.facing.join(', ') || T.noView],
    [T.windows, a.windows ? T.viewsSub(a.windows, num(a.glazing || 0, 1, lang)) : '–'],
    [T.entrance, a.entrance ? `${dirName(compass8(a.entrance.bearing), lang)} · ${num(a.entrance.w, 1, lang)} m` : T.unknown],
    [T.core, Number.isFinite(a.toCore) ? `≈ ${num(a.toCore, 0, lang)} m` : '–'],
    [T.sunRow(d.day), d.sunM + d.sunA ? `${num(d.sunM + d.sunA, 1, lang)} h` : '0 h'],
    [T.seats, fit ? `${fit.seats} · ${d.dens}${fit.rooms?.length ? ` · ${T.rooms(fit.rooms.length)}` : ''}` : '–'],
    [T.handover, u.ready ? `${T.from} ${u.ready}` : T.leasedNow],
  ];
  const table = (x0, y0, w0, heading, list, totalRow) => {
    ctx.font = font(26, 800);
    ctx.fillStyle = '#0f1b2d';
    ctx.fillText(heading, x0, y0);
    let yy = y0 + 22;
    const rh = 46;
    list.forEach(([k, v], i) => {
      if (i % 2 === 0) {
        ctx.fillStyle = '#f4f6f9';
        ctx.fillRect(x0, yy, w0, rh);
      }
      ctx.font = font(19, 500);
      ctx.fillStyle = '#5d6878';
      ctx.fillText(ellipsize(ctx, k, w0 * 0.46), x0 + 14, yy + 30);
      ctx.font = font(19, 700);
      ctx.fillStyle = '#0f1b2d';
      ctx.textAlign = 'right';
      ctx.fillText(ellipsize(ctx, v, w0 * 0.5), x0 + w0 - 14, yy + 30);
      ctx.textAlign = 'left';
      yy += rh;
    });
    if (totalRow) {
      ctx.fillStyle = hexA(brand.color, 0.12);
      ctx.fillRect(x0, yy, w0, rh + 6);
      ctx.font = font(21, 800);
      ctx.fillStyle = '#0f1b2d';
      ctx.fillText(totalRow[0], x0 + 14, yy + 33);
      ctx.textAlign = 'right';
      ctx.fillStyle = brand.color;
      ctx.fillText(totalRow[1], x0 + w0 - 14, yy + 33);
      ctx.textAlign = 'left';
      yy += rh + 6;
    }
    return yy;
  };
  table(70, top, colW, T.infoTitle, rows);
  const costRows = d.cost.rows.map(([k, v]) => [k, money(v, lang)]);
  const yCost = table(70 + colW + 40, top, colW, T.costTitle, costRows, [T.costTotal, `${money(d.cost.total, lang)}${T.perMonth}`]);

  // contact box under the cost table, sized to its content
  const bw = colW;
  const bx = 70 + colW + 40;
  const by = yCost + 30;
  ctx.font = font(20, 700);
  const cLines = wrap(ctx, T.contactLine(brand.name), bw - 44).slice(0, 2);
  ctx.font = font(18, 700);
  const linkLines = [];
  if (data.link) {
    // long links break on any character
    let line = '';
    for (const ch of data.link) {
      if (ctx.measureText(line + ch).width > bw - 44) {
        linkLines.push(line);
        line = '';
      }
      line += ch;
    }
    if (line) linkLines.push(line);
  }
  const shown = linkLines.slice(0, 3);
  const bh = 34 + cLines.length * 28 + (shown.length ? 40 + shown.length * 24 : 0) + 18;
  if (by + bh < H - 110) {
    rrect(ctx, bx, by, bw, bh, 16);
    ctx.fillStyle = hexA(brand.color, 0.09);
    ctx.fill();
    ctx.font = font(20, 700);
    ctx.fillStyle = '#0f1b2d';
    let yy = by + 40;
    for (const l of cLines) {
      ctx.fillText(l, bx + 22, yy);
      yy += 28;
    }
    if (shown.length) {
      ctx.font = font(18, 500);
      ctx.fillStyle = '#5d6878';
      ctx.fillText(T.contact, bx + 22, yy + 8);
      ctx.font = font(18, 700);
      ctx.fillStyle = brand.color;
      c.links = [{ x: bx, y: by, w: bw, h: bh, url: data.linkFull || data.link }];
      shown.forEach((l, k) => ctx.fillText(k === 2 && linkLines.length > 3 ? `${l.slice(0, -1)}…` : l, bx + 22, yy + 38 + k * 24));
    }
  }
  footer(ctx, d, W, H, 2, 2);
  return c;
}

// Page canvases (1240 x 1754, A4 at 150 dpi); exported for previews.
export async function renderBrochurePages(data) {
  await fontsReady();
  const d = derive(data);
  return [await page1(d, data), await page2(d, data)];
}

export const toBytes = (c, q = 0.9) =>
  new Promise((resolve, reject) =>
    c.toBlob((b) => (b ? b.arrayBuffer().then((ab) => resolve(new Uint8Array(ab)), reject) : reject(new Error('toBlob failed'))), 'image/jpeg', q),
  );

export async function brochurePdf(data) {
  const pages = await renderBrochurePages(data);
  const jpegs = [];
  for (const c of pages) jpegs.push({ jpeg: await toBytes(c, 0.9), wPx: c.width, hPx: c.height, links: c.links });
  const d = derive(data);
  const bytes = pdfFromJpegs(jpegs, { title: `${d.T.unitTitle(data.unit.id, data.unit.floor)} · ${data.building?.name || ''}` });
  return new Blob([bytes], { type: 'application/pdf' });
}

// ---------------------------------------------------------------- share image (1200 x 630)
export async function renderShareImage(data) {
  await fontsReady();
  const d = derive(data);
  const { T, u, fit, brand, lang } = d;
  const W = 1200;
  const H = 630;
  const c = canvas(W, H);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);
  const lw = 640;
  const img = await loadImage(data.snapshot);
  if (img) drawCover(ctx, img, 0, 0, lw, H);
  else {
    ctx.fillStyle = '#eef1f5';
    ctx.fillRect(0, 0, lw, H);
    drawFloorPlan(ctx, data.plan, { x: 0, y: 0, w: lw, h: H, units: data.units || [u], highlight: u, fit, statusColors: d.statusColors, accent: brand.color, lang, pad: 40 });
  }
  // brand band
  ctx.fillStyle = brand.color;
  ctx.fillRect(lw, 0, W - lw, 86);
  ctx.fillStyle = '#ffffff';
  fitFont(ctx, brand.name, W - lw - 80, 30, 800, 18);
  ctx.fillText(brand.name, lw + 40, 55);

  const x = lw + 40;
  const mw = W - lw - 80;
  const head = lang === 'en' ? `Unit ${u.id}` : `Ô ${u.id}`;
  fitFont(ctx, head, mw, 56, 800, 30);
  ctx.fillStyle = '#0f1b2d';
  ctx.fillText(head, x, 158);
  ctx.font = font(22, 500);
  ctx.fillStyle = '#5d6878';
  ctx.fillText(ellipsize(ctx, `${lang === 'en' ? 'Floor' : 'Tầng'} ${u.floor} · ${data.building?.name || ''}`, mw), x, 196);
  pill(ctx, d.statusLabels[u.status] || u.status, x, 214, d.statusColors[u.status] || '#8d97a8', 20);

  const rows = [
    [T.area, `${num(u.area, 1, lang)} m²`],
    [T.rent, `${num(u.price, 0, lang)} ${T.rentSub}`],
    [T.views, d.facing.slice(0, 2).join(', ') || T.noView],
    [T.seats, fit ? `${fit.seats} ${lang === 'en' ? 'seats' : 'chỗ ngồi'}` : '–'],
  ];
  let y = 292;
  for (const [k, v] of rows) {
    ctx.font = font(19, 600);
    ctx.fillStyle = '#5d6878';
    ctx.fillText(k.toUpperCase(), x, y);
    ctx.font = font(27, 800);
    ctx.fillStyle = '#0f1b2d';
    ctx.fillText(ellipsize(ctx, v, mw), x, y + 33);
    y += 66;
  }
  if (data.link) {
    let short = data.link.replace(/^https?:\/\//, '');
    ctx.font = font(18, 600);
    ctx.fillStyle = brand.color;
    short = ellipsize(ctx, short, mw);
    ctx.fillText(short, x, H - 46);
  }
  ctx.font = font(15, 400);
  ctx.fillStyle = '#8a94a3';
  ctx.fillText(lang === 'en' ? 'Simulated data' : 'Dữ liệu mô phỏng', x, H - 20);
  return c;
}

export async function shareImage(data) {
  const c = await renderShareImage(data);
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/jpeg', 0.88));
}
