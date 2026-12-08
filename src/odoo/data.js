// Demo master data for a fictional equipment distributor: vendors, purchase orders, sample
// e-invoices (XML, TT78 layout), and one year of sales / receivables / stock for the copilot.
// All companies, tax codes and figures are made up.

export const TODAY = '2026-12-08';
export const COMPANY = { name: 'Công ty TNHH Thiết bị Đô thị Minh An (mô phỏng)', mst: '0109990001', addr: 'Số 18 Phố Mẫu, Phường Cầu Giấy, Hà Nội' };

// Chart of accounts (Vietnamese standard, TT200) used by the entries.
export const ACCOUNTS = {
  152: 'Nguyên liệu, vật liệu',
  153: 'Công cụ, dụng cụ',
  1561: 'Giá mua hàng hóa',
  1562: 'Chi phí thu mua hàng hóa',
  2114: 'Thiết bị, dụng cụ quản lý',
  242: 'Chi phí trả trước',
  6417: 'Chi phí bán hàng: dịch vụ mua ngoài',
  6423: 'Chi phí QLDN: đồ dùng văn phòng',
  6427: 'Chi phí QLDN: dịch vụ mua ngoài',
  1331: 'Thuế GTGT được khấu trừ',
  331: 'Phải trả cho người bán',
};
export const ASSET_THRESHOLD = 30000000; // tài sản cố định: nguyên giá từ 30 triệu

export const VENDORS = [
  { id: 11, name: 'Công ty TNHH Vật tư Kỹ thuật Sao Việt', mst: '0109990011', addr: 'KCN mẫu, Huyện Đông Anh, Hà Nội', terms: 30 },
  { id: 12, name: 'Công ty CP Điện tử Bình Minh', mst: '0109990012', addr: 'Số 5 Đường Mẫu, Quận Hà Đông, Hà Nội', terms: 45 },
  { id: 13, name: 'Công ty TNHH Văn phòng phẩm Thành Đạt', mst: '0109990013', addr: 'Số 22 Phố Mẫu, Quận Đống Đa, Hà Nội', terms: 15 },
  { id: 14, name: 'Công ty CP Viễn thông Lạc Hồng', mst: '0109990014', addr: 'Tòa nhà Mẫu, Quận Nam Từ Liêm, Hà Nội', terms: 15 },
  { id: 15, name: 'Công ty TNHH Vận tải Đông Dương', mst: '0109990015', addr: 'Số 9 Đường Mẫu, Quận Long Biên, Hà Nội', terms: 30 },
];

// Learned mapping: what the accountant used for similar lines before (product code → account).
export const HISTORY_MAP = {
  'CAP-CVV-4x6': { acc: 152, n: 14 },
  'ONG-THEP-60': { acc: 152, n: 9 },
  'BL-M16': { acc: 152, n: 6 },
  'CB-NUOC-01': { acc: 1561, n: 11 },
  'LED-150W': { acc: 1561, n: 17 },
  'VPP-GIAY-A4': { acc: 6423, n: 22 },
  'VPP-MUC-IN': { acc: 6423, n: 12 },
  'NET-1G': { acc: 6427, n: 11 },
  'VC-NOI-THANH': { acc: 1562, n: 8 },
};
// Keyword fallback when the product has no history (stands in for a trained classifier).
export const KEYWORD_MAP = [
  [/laptop|máy tính|máy chủ|server/i, 2114, 'Thiết bị quản lý; đơn giá ≥ 30 triệu → tài sản cố định'],
  [/máy khoan|dụng cụ|thang|bộ đồ nghề/i, 153, 'Công cụ dụng cụ, phân bổ dần qua 242'],
  [/giấy|mực|bút|văn phòng/i, 6423, 'Đồ dùng văn phòng'],
  [/vận chuyển|bốc xếp|cước xe|giao hàng/i, 1562, 'Chi phí thu mua hàng hóa'],
  [/internet|cước|điện thoại|thuê bao|phần mềm|license/i, 6427, 'Dịch vụ mua ngoài'],
  [/cáp|ống|thép|bu lông|vật tư/i, 152, 'Vật tư'],
  [/đèn|cảm biến|thiết bị|gateway|camera/i, 1561, 'Hàng hóa mua để bán'],
];

export const POS = [
  {
    name: 'PO-2026-0412',
    vendor: 11,
    date: '2026-11-24',
    lines: [
      { code: 'CAP-CVV-4x6', name: 'Cáp điện CVV 4x6 mm²', uom: 'm', qty: 500, price: 18500, received: 500 },
      { code: 'ONG-THEP-60', name: 'Ống thép mạ kẽm D60', uom: 'cây', qty: 120, price: 215000, received: 120 },
      { code: 'BL-M16', name: 'Bu lông neo M16', uom: 'bộ', qty: 400, price: 12000, received: 400 },
    ],
  },
  {
    name: 'PO-2026-0419',
    vendor: 12,
    date: '2026-11-27',
    lines: [
      { code: 'CB-NUOC-01', name: 'Cảm biến mực nước siêu âm', uom: 'cái', qty: 200, price: 385000, received: 200 },
      { code: 'LED-150W', name: 'Đèn LED đường phố 150W', uom: 'bộ', qty: 80, price: 1250000, received: 72 },
    ],
  },
];

// Prior bills already in the ledger (for duplicate and recurring checks).
export const POSTED_BILLS = [{ vendor: 14, khh: 'C26TLH', number: '3311', date: '2026-11-05', total: 2420000 }];

// ---------- sample e-invoices (XML) ----------
const BUYER = { name: COMPANY.name, mst: COMPANY.mst, addr: COMPANY.addr };
export const SAMPLE_INVOICES = [
  {
    file: 'HD_C26TSV_00001287.xml',
    tag: 'Khớp PO, tự hạch toán',
    seller: VENDORS[0],
    khh: 'C26TSV',
    number: '1287',
    date: '2026-12-02',
    pay: 'Chuyển khoản',
    lines: [
      ['CAP-CVV-4x6', 'Cáp điện CVV 4x6 mm²', 'm', 500, 18500, 10],
      ['ONG-THEP-60', 'Ống thép mạ kẽm D60', 'cây', 120, 215000, 10],
      ['BL-M16', 'Bu lông neo M16', 'bộ', 400, 12000, 10],
    ],
  },
  {
    file: 'HD_C26TBM_00000642.xml',
    tag: 'Lệch giá, thiếu hàng nhập',
    seller: VENDORS[1],
    khh: 'C26TBM',
    number: '642',
    date: '2026-12-03',
    pay: 'Chuyển khoản',
    lines: [
      ['CB-NUOC-01', 'Cảm biến mực nước siêu âm', 'cái', 200, 385000, 10],
      ['LED-150W', 'Đèn LED đường phố 150W', 'bộ', 80, 1325000, 10],
    ],
  },
  {
    file: 'HD_C26TTD_00004410.xml',
    tag: 'Chi phí, không có PO',
    seller: VENDORS[2],
    khh: 'C26TTD',
    number: '4410',
    date: '2026-12-04',
    pay: 'Tiền mặt/Chuyển khoản',
    lines: [
      ['VPP-GIAY-A4', 'Giấy in A4 70gsm', 'ram', 60, 68000, 8],
      ['VPP-MUC-IN', 'Mực in laser đen', 'hộp', 6, 520000, 8],
      ['', 'Bút bi, kẹp giấy, sổ tay (gói văn phòng)', 'gói', 10, 95000, 8],
    ],
  },
  {
    file: 'HD_C26TLH_00003390.xml',
    tag: 'Định kỳ hàng tháng',
    seller: VENDORS[3],
    khh: 'C26TLH',
    number: '3390',
    date: '2026-12-05',
    pay: 'Chuyển khoản',
    lines: [['NET-1G', 'Cước Internet cáp quang 1 Gbps tháng 12/2026', 'tháng', 1, 2200000, 10]],
  },
  {
    file: 'HD_C26TAP_00000058.xml',
    tag: 'NCC mới, tài sản & CCDC',
    seller: { id: null, name: 'Công ty TNHH Giải pháp Công nghệ An Phú', mst: '0109990016', addr: 'Số 3 Phố Mẫu, Quận Thanh Xuân, Hà Nội' },
    khh: 'C26TAP',
    number: '58',
    date: '2026-12-06',
    pay: 'Chuyển khoản',
    lines: [
      ['', 'Máy tính xách tay kỹ thuật 16" (RAM 32GB)', 'chiếc', 2, 32500000, 10],
      ['', 'Máy khoan pin cầm tay 20V', 'chiếc', 3, 4500000, 10],
    ],
  },
  {
    file: 'scan_hoa_don_SV_1287_ban_sao.xml',
    tag: 'Gửi trùng',
    dupOf: 0,
  },
];

const fmtNum = (n) => String(Math.round(n));
export function invoiceXML(s) {
  if (s.dupOf !== undefined) s = { ...SAMPLE_INVOICES[s.dupOf], file: s.file };
  const rows = s.lines.map(([code, name, uom, qty, price, vat], i) => ({ code, name, uom, qty, price, vat, amt: qty * price, i: i + 1 }));
  const byRate = {};
  for (const r of rows) {
    byRate[r.vat] ||= { base: 0, tax: 0 };
    byRate[r.vat].base += r.amt;
    byRate[r.vat].tax += Math.round((r.amt * r.vat) / 100);
  }
  const base = rows.reduce((a, r) => a + r.amt, 0);
  const tax = Object.values(byRate).reduce((a, r) => a + r.tax, 0);
  const x = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const mccqt = `00${[...`${s.khh}${s.number}${s.date}`].map((c) => c.charCodeAt(0).toString(16)).join('').toUpperCase().padEnd(32, '0').slice(0, 32)}`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<HDon>
  <DLHDon Id="data">
    <TTChung>
      <PBan>2.0.1</PBan>
      <THDon>Hóa đơn giá trị gia tăng</THDon>
      <KHMSHDon>1</KHMSHDon>
      <KHHDon>${s.khh}</KHHDon>
      <SHDon>${s.number}</SHDon>
      <NLap>${s.date}</NLap>
      <DVTTe>VND</DVTTe>
      <TGia>1</TGia>
      <HTTToan>${x(s.pay)}</HTTToan>
    </TTChung>
    <NDHDon>
      <NBan><Ten>${x(s.seller.name)}</Ten><MST>${s.seller.mst}</MST><DChi>${x(s.seller.addr)}</DChi></NBan>
      <NMua><Ten>${x(BUYER.name)}</Ten><MST>${BUYER.mst}</MST><DChi>${x(BUYER.addr)}</DChi></NMua>
      <DSHHDVu>
${rows.map((r) => `        <HHDVu><TChat>1</TChat><STT>${r.i}</STT><MHHDVu>${x(r.code)}</MHHDVu><THHDVu>${x(r.name)}</THHDVu><DVTinh>${x(r.uom)}</DVTinh><SLuong>${r.qty}</SLuong><DGia>${r.price}</DGia><ThTien>${r.amt}</ThTien><TSuat>${r.vat}%</TSuat></HHDVu>`).join('\n')}
      </DSHHDVu>
      <TToan>
        <THTTLTSuat>${Object.entries(byRate).map(([k, v]) => `<LTSuat><TSuat>${k}%</TSuat><ThTien>${v.base}</ThTien><TThue>${v.tax}</TThue></LTSuat>`).join('')}</THTTLTSuat>
        <TgTCThue>${fmtNum(base)}</TgTCThue>
        <TgTThue>${fmtNum(tax)}</TgTThue>
        <TgTTTBSo>${fmtNum(base + tax)}</TgTTTBSo>
        <TgTTTBChu>${x(numberToWords(base + tax))}</TgTTTBChu>
      </TToan>
    </NDHDon>
  </DLHDon>
  <MCCQT>${mccqt}</MCCQT>
  <DSCKS><NBan><!-- chữ ký số người bán (lược bỏ trong mẫu) --></NBan></DSCKS>
</HDon>`;
}

// Vietnamese amount in words, e.g. 1_205_000 → "Một triệu hai trăm linh năm nghìn đồng".
const D = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];
function read3(n, full) {
  const h = Math.floor(n / 100);
  const t = Math.floor((n % 100) / 10);
  const u = n % 10;
  const out = [];
  if (full || h) out.push(`${D[h]} trăm`);
  if (t === 0 && u) {
    if (full || h) out.push('linh');
    out.push(D[u]);
  } else if (t === 1) {
    out.push('mười');
    if (u) out.push(u === 5 ? 'lăm' : D[u]);
  } else if (t > 1) {
    out.push(`${D[t]} mươi`);
    if (u) out.push(u === 1 ? 'mốt' : u === 5 ? 'lăm' : D[u]);
  }
  return out.join(' ');
}
export function numberToWords(num) {
  let n = Math.round(Number(num));
  if (!n) return 'Không đồng';
  const units = ['', 'nghìn', 'triệu', 'tỷ', 'nghìn tỷ', 'triệu tỷ'];
  const groups = [];
  while (n > 0) {
    groups.push(n % 1000);
    n = Math.floor(n / 1000);
  }
  const parts = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    if (!groups[i]) continue;
    parts.push(`${read3(groups[i], i < groups.length - 1)} ${units[i]}`.trim());
  }
  const s = `${parts.join(' ')} đồng`.replace(/\s+/g, ' ');
  return s[0].toUpperCase() + s.slice(1);
}

// ---------- sales / receivables / stock for the copilot ----------
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const PRODUCTS = [
  { id: 1, name: 'Đèn LED đường phố 100W', cat: 'Chiếu sáng', price: 980000, cost: 640000, lead: 21, w: 9 },
  { id: 2, name: 'Đèn LED đường phố 150W', cat: 'Chiếu sáng', price: 1690000, cost: 1250000, lead: 21, w: 7 },
  { id: 3, name: 'Bộ điều khiển đèn thông minh', cat: 'Chiếu sáng', price: 1450000, cost: 820000, lead: 30, w: 6 },
  { id: 4, name: 'Tủ điều khiển chiếu sáng', cat: 'Chiếu sáng', price: 18500000, cost: 12900000, lead: 25, w: 1.2 },
  { id: 5, name: 'Cảm biến mực nước siêu âm', cat: 'Cảm biến IoT', price: 620000, cost: 385000, lead: 28, w: 5 },
  { id: 6, name: 'Cảm biến nghiêng 2 trục', cat: 'Cảm biến IoT', price: 1280000, cost: 760000, lead: 35, w: 3 },
  { id: 7, name: 'Trạm quan trắc môi trường mini', cat: 'Cảm biến IoT', price: 26500000, cost: 17800000, lead: 40, w: 0.5 },
  { id: 8, name: 'Gateway LoRaWAN', cat: 'Thiết bị mạng', price: 7900000, cost: 5100000, lead: 30, w: 1.4 },
  { id: 9, name: 'Camera AI giao thông', cat: 'Thiết bị mạng', price: 14800000, cost: 10300000, lead: 30, w: 0.9 },
  { id: 10, name: 'Cáp điện CVV 4x6 mm² (m)', cat: 'Vật tư điện', price: 26000, cost: 18500, lead: 7, w: 8, bulk: 120 },
  { id: 11, name: 'Cột đèn thép mạ kẽm 8 m', cat: 'Vật tư điện', price: 4600000, cost: 3350000, lead: 20, w: 2 },
  { id: 12, name: 'Dịch vụ lắp đặt & cấu hình', cat: 'Dịch vụ', price: 3500000, cost: 1600000, lead: 0, w: 3, service: true },
];
export const CHANNELS = ['Dự án', 'Đại lý', 'Bán lẻ', 'Online'];
export const REGIONS = ['Miền Bắc', 'Miền Trung', 'Miền Nam'];
export const SALESPEOPLE = ['Nguyễn Hải Nam', 'Trần Thu Trang', 'Lê Minh Đức', 'Phạm Ngọc Anh', 'Vũ Quang Huy'];
const CUST_NAMES = ['Hưng Thịnh', 'Phú Gia', 'Nam Việt', 'Trường Sơn', 'Đông Á Tech', 'Hải Âu', 'Kim Long', 'Thiên Phúc', 'Ánh Dương', 'Lam Sơn', 'Hòa Bình', 'Sông Hồng', 'Tây Nguyên', 'Cửu Long', 'Bắc Hà', 'Phương Đông', 'Hoàng Gia', 'Đại Dương', 'Trung Kiên', 'Tân Tiến', 'Thăng Long Số', 'An Khang', 'Vạn Xuân', 'Hồng Lĩnh'];
const CUST_TYPE = ['Công ty CP Xây lắp', 'Công ty TNHH Cơ điện', 'Công ty CP Hạ tầng', 'Công ty TNHH Thương mại'];

export function buildBusiness(seed = 2026) {
  const r = rng(seed);
  const pick = (a) => a[Math.floor(r() * a.length)];
  const customers = CUST_NAMES.map((n, i) => ({
    id: 100 + i,
    name: `${CUST_TYPE[i % 4]} ${n}`,
    region: REGIONS[i % 7 < 4 ? 0 : i % 7 < 5 ? 1 : 2],
    channel: CHANNELS[i % 6 === 0 ? 1 : i % 5 === 0 ? 2 : i % 9 === 0 ? 3 : 0],
    terms: [30, 30, 45, 60][i % 4],
    risk: r(),
    sp: SALESPEOPLE[i % 5],
  }));
  const orders = [];
  const season = [0.7, 0.55, 0.85, 0.9, 1, 1, 0.95, 1, 1.05, 1.15, 1.25, 1.4];
  const totalW = PRODUCTS.reduce((a, p) => a + p.w, 0);
  const pickProduct = () => {
    let x = r() * totalW;
    for (const p of PRODUCTS) if ((x -= p.w) <= 0) return p;
    return PRODUCTS[0];
  };
  let oid = 1;
  for (let m = 0; m < 12; m++) {
    const days = new Date(2026, m + 1, 0).getDate();
    const lastDay = m === 11 ? 8 : days;
    const n = Math.round(115 * season[m] * (lastDay / days) * (0.9 + r() * 0.2));
    for (let k = 0; k < n; k++) {
      const c = pick(customers);
      const ch = r() < 0.75 ? c.channel : pick(CHANNELS);
      const day = 1 + Math.floor(r() * lastDay);
      const date = `2026-${String(m + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const lines = [];
      const nl = 1 + Math.floor(r() * (ch === 'Dự án' ? 4 : 2));
      for (let j = 0; j < nl; j++) {
        const p = pickProduct();
        const base = ch === 'Dự án' ? 14 : ch === 'Đại lý' ? 9 : 2.5;
        const qty = Math.max(1, Math.round((p.bulk || 1) * base * (0.3 + r() * 1.6) / (p.price > 10e6 ? 6 : 1)));
        const disc = ch === 'Đại lý' ? 0.88 : ch === 'Dự án' ? 0.94 : 1;
        const price = Math.round((p.price * disc * (0.97 + r() * 0.06)) / 1000) * 1000;
        lines.push({ p: p.id, qty, price, cost: p.cost, amt: qty * price });
      }
      const amount = lines.reduce((a, l) => a + l.amt, 0);
      orders.push({ id: oid, name: `S${String(26000 + oid++).padStart(5, '0')}`, date, m: m + 1, cust: c.id, channel: ch, region: c.region, sp: c.sp, lines, amount });
    }
  }
  // receivables: invoice per order, paid unless recent / risky
  const ar = orders.map((o) => {
    const c = customers.find((x) => x.id === o.cust);
    const due = addDays(o.date, c.terms);
    const age = daysBetween(due, TODAY);
    const amt = Math.round(o.amount * 1.1);
    let paid = amt;
    if (age > -c.terms) {
      const pPaid = age > 120 ? 0.998 : age > 60 ? 0.97 - c.risk * 0.08 : age > 30 ? 0.86 - c.risk * 0.2 : age > 0 ? 0.62 - c.risk * 0.35 : 0.22;
      if (r() > pPaid) paid = r() < 0.3 ? Math.round(amt * 0.5) : 0;
    }
    return { inv: `INV/2026/${String(o.id).padStart(5, '0')}`, order: o.name, cust: o.cust, date: o.date, due, amount: amt, residual: amt - paid };
  });
  // stock
  const since = addDays(TODAY, -30);
  const stock = PRODUCTS.filter((p) => !p.service).map((p) => {
    const sold30 = orders.filter((o) => o.date >= since).flatMap((o) => o.lines).filter((l) => l.p === p.id).reduce((a, l) => a + l.qty, 0);
    const daily = sold30 / 30;
    const cover = [6, 48, 31, 70, 9, 55, 120, 26, 40, 14, 22][p.id - 1] ?? 30;
    const onHand = Math.round(daily * cover);
    const incoming = p.id === 2 ? 72 : p.id === 5 ? 200 : 0;
    return { p: p.id, onHand, daily, incoming, cover: daily ? onHand / daily : 999, lead: p.lead, lastSale: orders.filter((o) => o.lines.some((l) => l.p === p.id)).map((o) => o.date).sort().pop() };
  });
  // payables
  const ap = [
    { vendor: 11, ref: 'BILL/2026/11/0201', due: '2026-12-10', residual: 48600000 },
    { vendor: 12, ref: 'BILL/2026/11/0188', due: '2026-12-12', residual: 96250000 },
    { vendor: 15, ref: 'BILL/2026/11/0175', due: '2026-12-09', residual: 12800000 },
    { vendor: 13, ref: 'BILL/2026/11/0214', due: '2026-12-18', residual: 7350000 },
    { vendor: 14, ref: 'BILL/2026/11/0150', due: '2026-12-01', residual: 2420000 },
    { vendor: 12, ref: 'BILL/2026/10/0122', due: '2026-12-28', residual: 154000000 },
  ];
  return { customers, orders, ar, stock, ap };
}
export function addDays(iso, n) {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function daysBetween(a, b) {
  return Math.round((new Date(`${b}T00:00:00`) - new Date(`${a}T00:00:00`)) / 86400000);
}
