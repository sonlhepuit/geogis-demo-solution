// Data copilot: Vietnamese question → structured query (intent, period, group, filters)
// → result table/chart + the equivalent Odoo ORM call. Pattern-based for the demo; the PoC
// lets an LLM produce the same structure, checked against the user's access rights.
import { PRODUCTS, CHANNELS, REGIONS, SALESPEOPLE, VENDORS, TODAY, addDays, daysBetween } from './data.js';

export const normalize = (s) =>
  ` ${String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[?!.,;:()"]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()} `;

export const SUGGESTIONS = [
  'Doanh thu theo tháng năm nay',
  'Top 5 khách hàng nợ quá hạn',
  'Sản phẩm nào sắp hết hàng?',
  'So sánh doanh thu quý 4 với quý 3 theo kênh',
  'Lợi nhuận gộp theo nhóm hàng 6 tháng gần đây',
  'Công nợ phải trả đến hạn tuần này',
  'Doanh thu đèn LED 150W theo khu vực',
  'Dự báo doanh thu tháng 12',
];

const Y = 2026;
const iso = (y, m, d = 1) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const monthP = (m) => ({ from: iso(Y, m), to: m === 12 ? iso(Y + 1, 1) : iso(Y, m + 1), label: `tháng ${m}/${Y}` });
const quarterP = (q) => ({ from: iso(Y, q * 3 - 2), to: q === 4 ? iso(Y + 1, 1) : iso(Y, q * 3 + 1), label: `quý ${q}/${Y}` });
const ROMAN = { i: 1, ii: 2, iii: 3, iv: 4 };
const TOMORROW = addDays(TODAY, 1);

const GROUPS = [
  ['month', / (theo|tung|hang|moi) thang /, 'tháng', 'date:month'],
  ['channel', / theo (kenh|kenh ban|doi ban hang) /, 'kênh', 'team_id'],
  ['region', / theo (khu vuc|vung|mien) /, 'khu vực', 'x_region'],
  ['sp', / theo (nhan vien|sale|nguoi ban|nhan su ban hang) /, 'nhân viên', 'user_id'],
  ['product', / theo (san pham|mat hang|ma hang) /, 'sản phẩm', 'product_id'],
  ['customer', / theo khach( hang)? /, 'khách hàng', 'partner_id'],
  ['cat', / theo (nhom|nhom hang|danh muc|nganh hang|loai hang) /, 'nhóm hàng', 'categ_id'],
];
const PRODUCT_PATTERNS = [
  [/ led 100 ?w | den (led )?100 ?w /, 1],
  [/ led 150 ?w | den (led )?150 ?w /, 2],
  [/ bo dieu khien /, 3],
  [/ tu dieu khien /, 4],
  [/ cam bien muc nuoc /, 5],
  [/ cam bien nghieng /, 6],
  [/ tram quan trac /, 7],
  [/ gateway | lorawan /, 8],
  [/ camera /, 9],
  [/ cap dien | cap cvv /, 10],
  [/ cot den /, 11],
  [/ lap dat | dich vu lap /, 12],
];
const CAT_PATTERNS = [
  [/ chieu sang /, 'Chiếu sáng'],
  [/ cam bien( iot)? | iot /, 'Cảm biến IoT'],
  [/ thiet bi mang /, 'Thiết bị mạng'],
  [/ vat tu dien /, 'Vật tư điện'],
  [/ nhom dich vu | mang dich vu /, 'Dịch vụ'],
];

function periods(q) {
  const out = [];
  const take = (re, fn) => {
    for (const m of q.matchAll(re)) {
      const p = fn(m);
      if (p) out.push({ ...p, at: m.index });
    }
  };
  take(/ thang (1[0-2]|[1-9])(?! thang)(?= )/g, (m) => monthP(Number(m[1])));
  take(/ quy (iv|iii|ii|i|[1-4]) /g, (m) => quarterP(ROMAN[m[1]] || Number(m[1])));
  take(/ thang nay /g, () => ({ ...monthP(12), to: TOMORROW, label: 'tháng này (đến 08/12)' }));
  take(/ thang truoc /g, () => monthP(11));
  take(/ quy nay /g, () => ({ ...quarterP(4), to: TOMORROW, label: 'quý này' }));
  take(/ quy truoc /g, () => quarterP(3));
  take(/ (\d{1,2}) thang (gan day|qua|gan nhat|vua qua|cuoi) /g, (m) => {
    const n = Math.min(12, Number(m[1]));
    return { from: iso(Y, 12 - n + 1), to: TOMORROW, label: `${n} tháng gần đây` };
  });
  take(/ (6 thang dau nam|nua dau nam) /g, () => ({ from: iso(Y, 1), to: iso(Y, 7), label: '6 tháng đầu năm' }));
  take(/ tuan nay /g, () => ({ from: '2026-12-07', to: '2026-12-14', label: 'tuần này (07–13/12)' }));
  take(/ (nam nay|nam 2026|tu dau nam|ca nam|luy ke) /g, () => ({ from: iso(Y, 1), to: TOMORROW, label: `năm ${Y} (đến 08/12)` }));
  // drop "tháng 12" that is part of "6 tháng gần đây" etc.
  return out.sort((a, b) => a.at - b.at).filter((p, i, a) => !a.slice(0, i).some((x) => x.from === p.from && x.to === p.to));
}

export function parse(raw) {
  const q = normalize(raw);
  const chips = [];
  let intent = 'sales';
  if (/ (ton kho|het hang|sap het|thieu hang|dat hang them|nhap them|cham luan chuyen|ton lau|hang ton|du ban) /.test(q)) intent = 'stock';
  else if (/ (phai tra|tra nha cung cap|tra ncc|no nha cung cap) /.test(q) || (/ (nha cung cap|ncc) /.test(q) && / (no|den han|thanh toan) /.test(q))) intent = 'ap';
  else if (/ (cong no|phai thu|no qua han|qua han|chua thanh toan|tuoi no|thu tien) /.test(q)) intent = 'ar';
  else if (/ (du bao|uoc tinh|du kien) /.test(q)) intent = 'forecast';
  const ps = periods(q);
  if (intent === 'sales' && (/ (so sanh|so voi|tang truong|tang hay giam) /.test(q) || ps.length >= 2)) intent = 'compare';
  let measure = 'revenue';
  if (/ (loi nhuan|lai gop|bien loi nhuan|margin|lai) /.test(q)) measure = 'margin';
  else if (/ (so luong|bao nhieu (cai|bo|chiec|san pham)|san luong|ban duoc bao nhieu) /.test(q)) measure = 'qty';
  else if (/ (so don|bao nhieu don|don hang) /.test(q)) measure = 'orders';
  let group = GROUPS.find(([, re]) => re.test(q)) || null;
  const top = q.match(/ top (\d+) | (\d+) (khach|san pham|mat hang|nhan vien|nha cung cap)[^ ]* (lon|nhieu|cao|ban chay|tot)/);
  const topN = top ? Number(top[1] || top[2]) : / (lon nhat|nhieu nhat|cao nhat|ban chay nhat) /.test(q) ? 5 : null;
  if (!group && topN) {
    if (/ khach /.test(q)) group = GROUPS.find((g) => g[0] === 'customer');
    else if (/ (san pham|mat hang|ban chay) /.test(q)) group = GROUPS.find((g) => g[0] === 'product');
    else if (/ nhan vien /.test(q)) group = GROUPS.find((g) => g[0] === 'sp');
  }
  const filters = [];
  for (const [re, id] of PRODUCT_PATTERNS) if (re.test(q)) filters.push({ key: 'product', v: id, label: PRODUCTS.find((p) => p.id === id).name, odoo: `('product_id', '=', ${id})` });
  if (!filters.length) for (const [re, c] of CAT_PATTERNS) if (re.test(q) && !/ theo (nhom|nhom hang) /.test(q)) filters.push({ key: 'cat', v: c, label: c, odoo: `('categ_id.name', '=', '${c}')` });
  for (const c of CHANNELS) {
    const n = normalize(c).trim();
    if (!/ theo kenh /.test(q) && q.includes(` ${n} `)) filters.push({ key: 'channel', v: c, label: `kênh ${c}`, odoo: `('team_id.name', '=', '${c}')` });
  }
  for (const r of REGIONS) if (q.includes(normalize(r))) filters.push({ key: 'region', v: r, label: r, odoo: `('x_region', '=', '${r}')` });
  for (const s of SALESPEOPLE) if (q.includes(normalize(s.split(' ').slice(-2).join(' ')))) filters.push({ key: 'sp', v: s, label: s, odoo: `('user_id.name', '=', '${s}')` });
  const intentLabel = { sales: 'Bán hàng', compare: 'So sánh kỳ', stock: 'Tồn kho', ar: 'Công nợ phải thu', ap: 'Công nợ phải trả', forecast: 'Dự báo' }[intent];
  chips.push(intentLabel);
  if (['sales', 'compare'].includes(intent)) chips.push({ revenue: 'Doanh thu', margin: 'Lợi nhuận gộp', qty: 'Số lượng', orders: 'Số đơn' }[measure]);
  for (const p of ps) chips.push(p.label);
  if (group) chips.push(`nhóm theo ${group[2]}`);
  if (topN) chips.push(`top ${topN}`);
  for (const f of filters) chips.push(f.label);
  return { q, raw, intent, measure, periods: ps, group, topN, filters, chips, understood: intent !== 'sales' || /(doanh|ban|loi nhuan|lai|so luong|don|tieu thu)/.test(q) };
}

// ---------- execution ----------
export const short = (n) => {
  const a = Math.abs(n);
  if (a >= 1e9) return `${(n / 1e9).toLocaleString('vi-VN', { maximumFractionDigits: 2 })} tỷ`;
  if (a >= 1e6) return `${(n / 1e6).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} triệu`;
  return Math.round(n).toLocaleString('vi-VN');
};
const MEASURE = {
  revenue: { label: 'Doanh thu (trước thuế)', f: (l) => l.amt, odoo: 'price_subtotal:sum', money: true },
  margin: { label: 'Lợi nhuận gộp', f: (l) => l.amt - l.qty * l.cost, odoo: 'margin:sum', money: true },
  qty: { label: 'Số lượng', f: (l) => l.qty, odoo: 'product_uom_qty:sum', money: false },
  orders: { label: 'Số đơn', f: () => 0, odoo: '__count', money: false },
};
const pname = (id) => PRODUCTS.find((p) => p.id === id).name;

function salesLines(biz, period, filters) {
  const out = [];
  for (const o of biz.orders) {
    if (period && (o.date < period.from || o.date >= period.to)) continue;
    if (filters.some((f) => (f.key === 'channel' && o.channel !== f.v) || (f.key === 'region' && o.region !== f.v) || (f.key === 'sp' && o.sp !== f.v))) continue;
    for (const l of o.lines) {
      const p = PRODUCTS.find((x) => x.id === l.p);
      if (filters.some((f) => (f.key === 'product' && l.p !== f.v) || (f.key === 'cat' && p.cat !== f.v))) continue;
      out.push({ o, l, p });
    }
  }
  return out;
}
function keyOf(g, { o, p }, biz) {
  if (!g) return 'Tổng';
  if (g === 'month') return `T${o.m}`;
  if (g === 'channel') return o.channel;
  if (g === 'region') return o.region;
  if (g === 'sp') return o.sp;
  if (g === 'product') return p.name;
  if (g === 'customer') return biz.customers.find((c) => c.id === o.cust).name;
  if (g === 'cat') return p.cat;
  return '?';
}
function aggregate(rows, measure, g, biz) {
  const m = new Map();
  const orders = new Map();
  for (const r of rows) {
    const k = keyOf(g, r, biz);
    m.set(k, (m.get(k) || 0) + MEASURE[measure].f(r.l));
    if (!orders.has(k)) orders.set(k, new Set());
    orders.get(k).add(r.o.id);
  }
  if (measure === 'orders') for (const [k, s] of orders) m.set(k, s.size);
  return m;
}
const domain = (period, filters, extra = ["('state', 'in', ['sale', 'done'])"]) => [...extra, ...(period ? [`('date', '>=', '${period.from}')`, `('date', '<', '${period.to}')`] : []), ...filters.map((f) => f.odoo)];
const pyList = (a) => `[\n        ${a.join(',\n        ')},\n    ]`;

export function run(P, biz) {
  if (P.intent === 'stock') return stock(P, biz);
  if (P.intent === 'ar') return ar(P, biz);
  if (P.intent === 'ap') return ap(P, biz);
  if (P.intent === 'forecast') return forecast(P, biz);
  if (P.intent === 'compare') return compare(P, biz);
  if (!P.understood) return { text: 'Mình chưa hiểu câu hỏi này. Bản demo hiểu các câu về doanh thu, lợi nhuận, số lượng bán, công nợ phải thu/phải trả, tồn kho và dự báo. Hãy thử một gợi ý bên dưới.', rows: [], cols: [] };
  const period = P.periods[0] || { from: iso(Y, 1), to: TOMORROW, label: `năm ${Y} (đến 08/12)` };
  const g = P.group?.[0] || null;
  const rows = salesLines(biz, period, P.filters);
  const agg = aggregate(rows, P.measure, g, biz);
  let list = [...agg.entries()];
  if (g === 'month') list.sort((a, b) => Number(a[0].slice(1)) - Number(b[0].slice(1)));
  else list.sort((a, b) => b[1] - a[1]);
  if (P.topN) list = list.slice(0, P.topN);
  const M = MEASURE[P.measure];
  const total = [...agg.values()].reduce((a, b) => a + b, 0);
  const fmtv = (v) => (M.money ? short(v) : Math.round(v).toLocaleString('vi-VN'));
  const scope = P.filters.length ? ` (${P.filters.map((f) => f.label).join(', ')})` : '';
  let text;
  if (!g) text = `${M.label}${scope} ${period.label}: <b>${fmtv(total)}${M.money ? ' đ' : ''}</b> từ ${new Set(rows.map((r) => r.o.id)).size} đơn hàng.`;
  else {
    const [kb, vb] = list.reduce((a, b) => (b[1] > a[1] ? b : a), ['–', -Infinity]);
    text = `${M.label}${scope} ${period.label} theo ${P.group[2]}: tổng <b>${fmtv(total)}${M.money ? ' đ' : ''}</b>. ${g === 'month' ? 'Cao nhất' : 'Dẫn đầu'}: <b>${kb}</b> (${fmtv(vb)}${total ? `, ${Math.round((vb / total) * 100)}%` : ''}).`;
  }
  if (P.measure === 'margin' && g) text += ` Biên lợi nhuận gộp chung ${Math.round((total / Math.max(1, aggregate(rows, 'revenue', null, biz).get('Tổng') || 1)) * 100)}%.`;
  return {
    text,
    cols: [P.group?.[2] ?? 'Chỉ tiêu', M.label, 'Tỷ trọng'],
    rows: list.map(([k, v]) => [k, fmtv(v), total ? `${((v / total) * 100).toFixed(1)}%` : '']),
    chart: g ? { type: g === 'month' ? 'line' : 'bar', labels: list.map((x) => x[0]), series: [{ name: M.label, values: list.map((x) => x[1]) }], money: M.money } : null,
    odoo: `env['sale.report'].read_group(\n    domain=${pyList(domain(period, P.filters))},\n    fields=['${M.odoo}'],\n    groupby=[${g ? `'${P.group[3]}'` : ''}],${g && g !== 'month' ? `\n    orderby='${M.odoo.split(':')[0]} desc',` : ''}${P.topN ? `\n    limit=${P.topN},` : ''}\n)`,
  };
}

function compare(P, biz) {
  let [a, b] = P.periods;
  if (!a) a = quarterP(4);
  if (!b) {
    // previous equivalent period
    if (a.label.startsWith('tháng')) {
      const m = Number(a.from.slice(5, 7));
      b = monthP(m - 1 || 1);
    } else {
      const q = Math.ceil(Number(a.from.slice(5, 7)) / 3);
      b = quarterP(Math.max(1, q - 1));
    }
  }
  // "quý 4 so với quý 3": first is current, second is base
  const cur = a;
  const base = b;
  const g = P.group?.[0] || null;
  const A = aggregate(salesLines(biz, cur, P.filters), P.measure, g, biz);
  const B = aggregate(salesLines(biz, base, P.filters), P.measure, g, biz);
  const keys = [...new Set([...A.keys(), ...B.keys()])];
  const M = MEASURE[P.measure];
  const fmtv = (v) => (M.money ? short(v) : Math.round(v).toLocaleString('vi-VN'));
  const ta = [...A.values()].reduce((x, y) => x + y, 0);
  const tb = [...B.values()].reduce((x, y) => x + y, 0);
  const pct = (x, y) => (y ? `${x >= y ? '+' : ''}${(((x - y) / y) * 100).toFixed(1)}%` : 'mới');
  const partial = cur.to === TOMORROW;
  const rows = keys.map((k) => [k, fmtv(B.get(k) || 0), fmtv(A.get(k) || 0), pct(A.get(k) || 0, B.get(k) || 0)]).sort((x, y) => (A.get(y[0]) || 0) - (A.get(x[0]) || 0));
  return {
    text: `${M.label} ${cur.label} <b>${fmtv(ta)}</b> so với ${base.label} <b>${fmtv(tb)}</b>: <b>${pct(ta, tb)}</b>.${partial ? ' Lưu ý kỳ hiện tại chưa kết thúc.' : ''}${g && rows.length ? ` Tốt nhất: <b>${[...keys].sort((x, y) => ((A.get(y) || 0) - (B.get(y) || 0)) - ((A.get(x) || 0) - (B.get(x) || 0)))[0]}</b>.` : ''}`,
    cols: [P.group?.[2] ?? 'Chỉ tiêu', base.label, cur.label, 'Thay đổi'],
    rows: g ? rows : [['Tổng', fmtv(tb), fmtv(ta), pct(ta, tb)]],
    chart: { type: 'bar2', labels: g ? rows.map((r) => r[0]) : ['Tổng'], series: [{ name: base.label, values: (g ? rows.map((r) => B.get(r[0]) || 0) : [tb]) }, { name: cur.label, values: (g ? rows.map((r) => A.get(r[0]) || 0) : [ta]) }], money: M.money },
    odoo: [cur, base].map((p) => `env['sale.report'].read_group(\n    domain=${pyList(domain(p, P.filters))},\n    fields=['${M.odoo}'],\n    groupby=[${g ? `'${P.group[3]}'` : ''}],\n)`).join('\n# so với\n'),
  };
}

function stock(P, biz) {
  const slow = / (cham|ton lau|khong ban duoc|cham luan chuyen) /.test(P.q);
  const low = / (sap het|het hang|thieu|dat hang them|nhap them|dat them|du ban) /.test(P.q);
  let list = biz.stock.map((s) => ({ ...s, p: PRODUCTS.find((p) => p.id === s.p) }));
  if (P.filters.some((f) => f.key === 'cat')) list = list.filter((s) => s.p.cat === P.filters.find((f) => f.key === 'cat').v);
  if (P.filters.some((f) => f.key === 'product')) list = list.filter((s) => s.p.id === P.filters.find((f) => f.key === 'product').v);
  const need = (s) => Math.max(0, Math.ceil(s.daily * (s.lead + 14) - s.onHand - s.incoming));
  let text;
  if (low) {
    list = list.filter((s) => (s.onHand + s.incoming) / Math.max(s.daily, 0.01) < s.lead + 7).sort((a, b) => a.cover - b.cover);
    text = list.length ? `<b>${list.length} mặt hàng</b> sẽ hết trước khi hàng mới về (thời gian nhập + 7 ngày an toàn). Gấp nhất: <b>${list[0].p.name}</b>, còn khoảng ${Math.round(list[0].cover)} ngày bán, thời gian nhập ${list[0].lead} ngày.` : 'Không có mặt hàng nào sắp hết.';
  } else if (slow) {
    list = list.filter((s) => s.cover > 45).sort((a, b) => b.cover - a.cover);
    text = `<b>${list.length} mặt hàng</b> tồn trên 45 ngày bán. Tồn lâu nhất: <b>${list[0]?.p.name ?? '–'}</b> (${Math.round(list[0]?.cover ?? 0)} ngày), giá trị tồn ${short(list.reduce((a, s) => a + s.onHand * s.p.cost, 0))} đ.`;
  } else {
    list.sort((a, b) => a.cover - b.cover);
    text = `Tồn kho ${list.length} mặt hàng, giá trị theo giá vốn <b>${short(list.reduce((a, s) => a + s.onHand * s.p.cost, 0))} đ</b>.`;
  }
  return {
    text,
    cols: ['Sản phẩm', 'Tồn', 'Đang về', 'Bán/ngày', 'Đủ bán (ngày)', low ? 'Đề xuất đặt' : 'Giá trị tồn'],
    rows: list.map((s) => [s.p.name, s.onHand.toLocaleString('vi-VN'), s.incoming || '', s.daily.toLocaleString('vi-VN', { maximumFractionDigits: 1 }), Math.round(s.cover), low ? need(s).toLocaleString('vi-VN') : short(s.onHand * s.p.cost)]),
    chart: { type: 'bar', labels: list.map((s) => s.p.name), series: [{ name: 'Số ngày đủ bán', values: list.map((s) => Math.round(s.cover)) }], money: false, ref: low ? null : 45 },
    odoo: `env['stock.quant'].read_group(\n    domain=[('location_id.usage', '=', 'internal')],\n    fields=['quantity:sum'],\n    groupby=['product_id'],\n)\n# bán bình quân 30 ngày từ sale.report, hàng đang về từ purchase.order.line,\n# thời gian nhập từ product.supplierinfo.delay${low ? "\n# đề xuất đặt → tạo stock.warehouse.orderpoint / purchase.order nháp" : ''}`,
    action: low && list.length ? { label: `Tạo ${list.length} đề nghị mua hàng nháp`, kind: 'rfq', items: list.map((s) => [s.p.name, need(s)]) } : null,
  };
}

function ar(P, biz) {
  const overdueOnly = / (qua han|tre han|no xau) /.test(P.q);
  const aging = / (tuoi no|aging|nhom ngay|theo thoi gian) /.test(P.q);
  let inv = biz.ar.filter((x) => x.residual > 0);
  if (overdueOnly) inv = inv.filter((x) => x.due < TODAY);
  if (P.filters.some((f) => f.key === 'region')) inv = inv.filter((x) => biz.customers.find((c) => c.id === x.cust).region === P.filters.find((f) => f.key === 'region').v);
  const total = inv.reduce((a, x) => a + x.residual, 0);
  const odoo = `env['account.move'].read_group(\n    domain=[\n        ('move_type', '=', 'out_invoice'),\n        ('state', '=', 'posted'),\n        ('payment_state', 'in', ['not_paid', 'partial']),${overdueOnly ? `\n        ('invoice_date_due', '<', '${TODAY}'),` : ''}\n    ],\n    fields=['amount_residual:sum'],\n    groupby=['${aging ? 'invoice_date_due:month' : 'partner_id'}'],\n    orderby='amount_residual desc',${P.topN ? `\n    limit=${P.topN},` : ''}\n)`;
  if (aging) {
    const B = [['Chưa đến hạn', -1e9, 0], ['1–30 ngày', 1, 30], ['31–60 ngày', 31, 60], ['61–90 ngày', 61, 90], ['Trên 90 ngày', 91, 1e9]];
    const sums = B.map(([n, lo, hi]) => [n, inv.filter((x) => { const d = daysBetween(x.due, TODAY); return d >= lo && d <= hi; }).reduce((a, x) => a + x.residual, 0)]);
    return { text: `Phải thu còn lại <b>${short(total)} đ</b>; quá hạn trên 60 ngày <b>${short(sums[3][1] + sums[4][1])} đ</b>.`, cols: ['Tuổi nợ', 'Số tiền', 'Tỷ trọng'], rows: sums.map(([n, v]) => [n, short(v), total ? `${((v / total) * 100).toFixed(1)}%` : '']), chart: { type: 'bar', labels: sums.map((s) => s[0]), series: [{ name: 'Phải thu', values: sums.map((s) => s[1]) }], money: true }, odoo };
  }
  const by = new Map();
  for (const x of inv) {
    const e = by.get(x.cust) || { v: 0, n: 0, maxAge: 0 };
    e.v += x.residual;
    e.n++;
    e.maxAge = Math.max(e.maxAge, daysBetween(x.due, TODAY));
    by.set(x.cust, e);
  }
  let list = [...by.entries()].sort((a, b) => b[1].v - a[1].v);
  if (P.topN) list = list.slice(0, P.topN);
  const name = (id) => biz.customers.find((c) => c.id === id).name;
  return {
    text: `${overdueOnly ? 'Nợ quá hạn' : 'Công nợ phải thu'} <b>${short(total)} đ</b> của ${by.size} khách hàng.${list[0] ? ` Lớn nhất: <b>${name(list[0][0])}</b> ${short(list[0][1].v)} đ, quá hạn lâu nhất ${list[0][1].maxAge} ngày.` : ''}`,
    cols: ['Khách hàng', 'Còn nợ', 'Số hóa đơn', 'Quá hạn lâu nhất'],
    rows: list.map(([id, e]) => [name(id), short(e.v), e.n, e.maxAge > 0 ? `${e.maxAge} ngày` : 'chưa đến hạn']),
    chart: { type: 'bar', labels: list.map(([id]) => name(id).replace(/^Công ty (CP|TNHH) /, '')), series: [{ name: 'Còn nợ', values: list.map(([, e]) => e.v) }], money: true },
    odoo,
    action: overdueOnly && list.length ? { label: `Soạn thư nhắc nợ cho ${list.length} khách hàng`, kind: 'dunning', items: list.map(([id, e]) => [name(id), e.v]) } : null,
  };
}

function ap(P, biz) {
  const p = P.periods[0] || (/ tuan /.test(P.q) ? { from: '2026-12-07', to: '2026-12-14', label: 'tuần này' } : { from: '2026-12-01', to: '2027-01-01', label: 'tháng 12' });
  const list = biz.ap.filter((x) => x.due < p.to).sort((a, b) => (a.due < b.due ? -1 : 1));
  const total = list.reduce((a, x) => a + x.residual, 0);
  const vname = (id) => VENDORS.find((v) => v.id === id).name;
  return {
    text: `Phải trả đến hạn ${p.label} (gồm cả khoản đã quá hạn): <b>${short(total)} đ</b>, ${list.length} hóa đơn. ${list.some((x) => x.due < TODAY) ? `Có <b>${list.filter((x) => x.due < TODAY).length}</b> khoản đã quá hạn.` : ''}`,
    cols: ['Nhà cung cấp', 'Chứng từ', 'Hạn', 'Số tiền'],
    rows: list.map((x) => [vname(x.vendor), x.ref, `${x.due.slice(8)}/${x.due.slice(5, 7)}${x.due < TODAY ? ' ⚠' : ''}`, short(x.residual)]),
    chart: { type: 'bar', labels: list.map((x) => `${x.due.slice(8)}/${x.due.slice(5, 7)}`), series: [{ name: 'Đến hạn', values: list.map((x) => x.residual) }], money: true },
    odoo: `env['account.move'].search_read(\n    domain=[\n        ('move_type', '=', 'in_invoice'),\n        ('state', '=', 'posted'),\n        ('payment_state', 'in', ['not_paid', 'partial']),\n        ('invoice_date_due', '<', '${p.to}'),\n    ],\n    fields=['partner_id', 'name', 'invoice_date_due', 'amount_residual'],\n    order='invoice_date_due',\n)`,
    action: list.length ? { label: 'Lập đề nghị thanh toán theo hạn', kind: 'payrun', items: list.map((x) => [vname(x.vendor), x.residual]) } : null,
  };
}

function forecast(P, biz) {
  const mtd = salesLines(biz, { from: '2026-12-01', to: TOMORROW }, P.filters).reduce((a, r) => a + r.l.amt, 0);
  const nov = salesLines(biz, monthP(11), P.filters).reduce((a, r) => a + r.l.amt, 0);
  const runRate = (mtd / 8) * 31;
  const blended = runRate * 0.6 + nov * 1.08 * 0.4;
  const low = blended * 0.88;
  const high = blended * 1.1;
  return {
    text: `Dự báo doanh thu tháng 12/2026: khoảng <b>${short(blended)} đ</b> (khoảng ${short(low)}–${short(high)}). Cách tính: 60% theo tốc độ 8 ngày đầu tháng (${short(mtd)} đ), 40% theo tháng 11 cộng mùa vụ cuối năm 8%.`,
    cols: ['Thành phần', 'Giá trị'],
    rows: [['Đã bán 01–08/12', short(mtd)], ['Theo tốc độ hiện tại × 31 ngày', short(runRate)], ['Tháng 11 × 1,08', short(nov * 1.08)], ['Dự báo kết hợp', short(blended)]],
    chart: { type: 'line', labels: [...Array.from({ length: 11 }, (_, i) => `T${i + 1}`), 'T12 dự báo'], series: [{ name: 'Doanh thu', values: [...Array.from({ length: 11 }, (_, i) => salesLines(biz, monthP(i + 1), P.filters).reduce((a, r) => a + r.l.amt, 0)), blended] }], money: true, lastDashed: true },
    odoo: `env['sale.report'].read_group(\n    domain=${pyList(domain({ from: '2026-01-01', to: TOMORROW }, P.filters))},\n    fields=['price_subtotal:sum'],\n    groupby=['date:month'],\n)\n# mô hình dự báo chạy ngoài Odoo (PoC: theo mùa vụ + pipeline crm.lead)`,
  };
}
