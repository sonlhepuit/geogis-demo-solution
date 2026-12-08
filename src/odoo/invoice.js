// Invoice pipeline: read (XML e-invoice or PDF text) → fields → checks → match PO/receipt
// → proposed journal entry → Odoo payload. Rule-based stand-in for the AI models of the PoC.
import { COMPANY, VENDORS, POS, POSTED_BILLS, HISTORY_MAP, KEYWORD_MAP, ACCOUNTS, ASSET_THRESHOLD, numberToWords } from './data.js';

const num = (s) => {
  const t = String(s ?? '').trim();
  if (!t) return NaN;
  // "1.234.567" or "1,234,567" or "1234567.00"
  if (/^\d{1,3}([.,]\d{3})+([.,]\d{1,2})?$/.test(t)) {
    const dec = /[.,]\d{1,2}$/.test(t) && !/[.,]\d{3}$/.test(t);
    const body = dec ? t.slice(0, -3) : t;
    return Number(body.replace(/[.,]/g, '')) + (dec ? Number(`0.${t.slice(-2)}`) : 0);
  }
  return Number(t.replace(',', '.'));
};

// ---------- XML (TT78 e-invoice) ----------
export function parseXML(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('File XML không hợp lệ');
  const root = doc.getElementsByTagName('HDon')[0];
  if (!root) throw new Error('Không thấy thẻ <HDon>: không phải hóa đơn điện tử theo TT78');
  const one = (el, tag) => el?.getElementsByTagName(tag)[0]?.textContent?.trim() ?? '';
  const ttc = root.getElementsByTagName('TTChung')[0];
  const nban = root.getElementsByTagName('NBan')[0];
  const nmua = root.getElementsByTagName('NMua')[0];
  const tt = root.getElementsByTagName('TToan')[0];
  const lines = [...root.getElementsByTagName('HHDVu')].map((h) => ({
    code: one(h, 'MHHDVu'),
    name: one(h, 'THHDVu'),
    uom: one(h, 'DVTinh'),
    qty: num(one(h, 'SLuong')),
    price: num(one(h, 'DGia')),
    amount: num(one(h, 'ThTien')),
    vat: parseFloat(one(h, 'TSuat')) || 0,
  }));
  const conf = 1;
  return {
    format: 'XML hóa đơn điện tử (TT78)',
    fields: {
      type: { v: one(ttc, 'THDon'), conf },
      khh: { v: one(ttc, 'KHHDon'), conf, src: 'KHHDon' },
      number: { v: one(ttc, 'SHDon'), conf, src: 'SHDon' },
      date: { v: one(ttc, 'NLap'), conf, src: 'NLap' },
      currency: { v: one(ttc, 'DVTTe') || 'VND', conf },
      pay: { v: one(ttc, 'HTTToan'), conf },
      sellerName: { v: one(nban, 'Ten'), conf, src: 'NBan/Ten' },
      sellerMst: { v: one(nban, 'MST'), conf, src: 'NBan/MST' },
      sellerAddr: { v: one(nban, 'DChi'), conf },
      buyerName: { v: one(nmua, 'Ten'), conf },
      buyerMst: { v: one(nmua, 'MST'), conf, src: 'NMua/MST' },
      subtotal: { v: num(one(tt, 'TgTCThue')), conf, src: 'TgTCThue' },
      tax: { v: num(one(tt, 'TgTThue')), conf, src: 'TgTThue' },
      total: { v: num(one(tt, 'TgTTTBSo')), conf, src: 'TgTTTBSo' },
      words: { v: one(tt, 'TgTTTBChu'), conf },
      mccqt: { v: one(root, 'MCCQT'), conf, src: 'MCCQT' },
    },
    lines,
  };
}

// ---------- PDF text (heuristic, lower confidence) ----------
export function parsePdfText(text) {
  const T = text.normalize('NFC').replace(/\s+/g, ' ');
  const m = (re) => T.match(re);
  const f = {};
  const set = (k, v, conf) => (f[k] = { v, conf });
  const khh = m(/K[ýí] hi[ệe]u[^:]{0,20}:\s*([0-9][A-Z0-9]{5,6}|[A-Z][0-9]{2}[A-Z]{3})/i);
  set('khh', khh?.[1] ?? '', khh ? 0.86 : 0);
  const no = m(/(?<!m[ẫa]u )S[ốo]\s*(?:h[óo]a đơn)?\s*:\s*(\d{1,8})\b/i);
  set('number', no?.[1] ?? '', no ? 0.84 : 0);
  const d = m(/Ng[àa]y\s*(\d{1,2})\s*th[áa]ng\s*(\d{1,2})\s*n[ăa]m\s*(\d{4})/i);
  set('date', d ? `${d[3]}-${d[2].padStart(2, '0')}-${d[1].padStart(2, '0')}` : '', d ? 0.9 : 0);
  const msts = [...T.matchAll(/(?:M[ãa] s[ốo] thu[ếe]|MST)\s*[:.]?\s*(\d{10}(?:-\d{3})?)/gi)].map((x) => x[1]);
  const seller = msts.find((x) => x !== COMPANY.mst) ?? '';
  set('sellerMst', seller, seller ? 0.82 : 0);
  set('buyerMst', msts.includes(COMPANY.mst) ? COMPANY.mst : msts[1] ?? '', msts.length > 1 ? 0.8 : 0.3);
  const sn = m(/(?:Đơn vị bán hàng|Người bán|Tên người bán)\s*:?\s*(.{5,90}?)(?=\s*(?:M[ãa] s[ốo] thu[ếe]|MST|Địa chỉ))/i);
  set('sellerName', sn?.[1]?.trim() ?? '', sn ? 0.78 : 0);
  set('sellerAddr', '', 0);
  set('buyerName', '', 0);
  const money = (re) => {
    const x = m(re);
    return x ? num(x[1]) : NaN;
  };
  const sub = money(/C[ộo]ng ti[ềe]n h[àa]ng[^0-9]{0,40}([\d.,]{4,})/i);
  const tax = money(/Ti[ềe]n thu[ếe] GTGT[^0-9]{0,40}([\d.,]{3,})/i);
  const tot = money(/T[ổo]ng (?:c[ộo]ng )?ti[ềe]n thanh to[áa]n[^0-9]{0,40}([\d.,]{4,})/i);
  set('subtotal', sub, Number.isFinite(sub) ? 0.8 : 0);
  set('tax', tax, Number.isFinite(tax) ? 0.8 : 0);
  set('total', tot, Number.isFinite(tot) ? 0.85 : 0);
  const words = m(/S[ốo] ti[ềe]n (?:viết )?bằng chữ\s*:?\s*([^.]{8,160}?đồng)/i);
  set('words', words?.[1]?.trim() ?? '', words ? 0.75 : 0);
  set('mccqt', m(/M[ãa] (?:c[ủu]a )?(?:CQT|cơ quan thuế)\s*:?\s*([0-9A-F]{20,40})/i)?.[1] ?? '', 0.7);
  set('type', /gi[áa] tr[ịi] gia t[ăa]ng/i.test(T) ? 'Hóa đơn giá trị gia tăng' : 'Chứng từ', 0.7);
  set('currency', 'VND', 0.6);
  set('pay', '', 0);
  // one summary line: PDF tables are not reliable enough to split without the AI model
  const items = T.match(/Th[àa]nh ti[ềe]n(.*?)C[ộo]ng ti[ềe]n h[àa]ng/i)?.[1] ?? '';
  const lines = Number.isFinite(sub) ? [{ code: '', name: items.trim() || 'Hàng hóa, dịch vụ (không tách được dòng)', uom: '', qty: 1, price: sub, amount: sub, vat: Number.isFinite(tax) && sub ? Math.round((tax / sub) * 100) : 10, summary: true }] : [];
  return { format: 'PDF (đọc lớp chữ, thử nghiệm)', fields: f, lines };
}

// ---------- checks ----------
const normWords = (s) => String(s || '').toLowerCase().normalize('NFC').replace(/[^\p{L}\s]/gu, '').replace(/\s+/g, ' ').trim();
export function runChecks(inv, processed = []) {
  const F = Object.fromEntries(Object.entries(inv.fields).map(([k, v]) => [k, v.v]));
  const out = [];
  const add = (id, label, status, detail) => out.push({ id, label, status, detail });
  const vendor = VENDORS.find((v) => v.mst === F.sellerMst);
  inv.vendor = vendor || null;

  if (/^PDF/.test(inv.format)) {
    const low = Object.entries(inv.fields).filter(([k, v]) => ['khh', 'number', 'date', 'sellerMst', 'total'].includes(k) && v.conf < 0.95);
    add('conf', 'Độ tin cậy trích xuất', 'warn', `Đọc từ PDF: ${low.length} trường chính cần xác nhận nhanh; dòng hàng gộp theo tổng`);
  }
  add('buyer', 'Hóa đơn xuất đúng cho công ty', F.buyerMst === COMPANY.mst ? 'ok' : 'fail', F.buyerMst === COMPANY.mst ? `MST người mua ${F.buyerMst}` : `MST người mua "${F.buyerMst || 'không đọc được'}" khác MST công ty ${COMPANY.mst}`);
  add('mst', 'Mã số thuế người bán hợp lệ', /^\d{10}(-\d{3})?$/.test(F.sellerMst) ? 'ok' : 'fail', F.sellerMst || 'Không đọc được MST');
  add('vendor', 'Nhà cung cấp có trong danh mục', vendor ? 'ok' : 'warn', vendor ? `${vendor.name} · điều khoản ${vendor.terms} ngày` : 'NCC mới: đề xuất tạo đối tác từ thông tin trên hóa đơn');
  if (inv.lines.length && !inv.lines[0].summary) {
    const bad = inv.lines.filter((l) => Math.abs(l.qty * l.price - l.amount) > 1);
    const sum = inv.lines.reduce((a, l) => a + l.amount, 0);
    add('lines', 'Thành tiền từng dòng = SL × đơn giá; cộng dòng = tiền hàng', !bad.length && Math.abs(sum - F.subtotal) <= 1 ? 'ok' : 'fail', bad.length ? `${bad.length} dòng sai thành tiền` : `Cộng ${inv.lines.length} dòng = ${vnd(sum)}`);
    const byRate = {};
    for (const l of inv.lines) byRate[l.vat] = (byRate[l.vat] || 0) + l.amount;
    const tax = Object.entries(byRate).reduce((a, [r, b]) => a + Math.round((b * Number(r)) / 100), 0);
    add('vat', 'Thuế GTGT tính đúng theo thuế suất', Math.abs(tax - F.tax) <= 2 ? 'ok' : 'fail', `${Object.keys(byRate).map((r) => `${r}%`).join(', ')} · tính lại ${vnd(tax)}`);
  }
  add('total', 'Tổng thanh toán = tiền hàng + thuế', Math.abs(F.subtotal + F.tax - F.total) <= 2 ? 'ok' : 'fail', `${vnd(F.subtotal)} + ${vnd(F.tax)} = ${vnd(F.subtotal + F.tax)}`);
  if (F.words) {
    const ok = normWords(F.words) === normWords(numberToWords(F.total));
    add('words', 'Số tiền bằng chữ khớp số', ok ? 'ok' : 'warn', ok ? F.words : `Đọc lại: "${numberToWords(F.total)}"`);
  }
  if (/^C/i.test(F.khh || '')) add('mccqt', 'Có mã của cơ quan thuế (ký hiệu C)', F.mccqt ? 'ok' : 'warn', F.mccqt ? `${F.mccqt.slice(0, 12)}…` : 'Thiếu mã CQT, cần tra cứu trên cổng hóa đơn');
  add('period', 'Ngày hóa đơn thuộc kỳ đang mở', F.date >= '2026-12-01' ? 'ok' : 'warn', F.date >= '2026-12-01' ? `Kỳ 12/2026 · ${F.date}` : `Kỳ ${F.date?.slice(0, 7) || '?'} đã khóa sổ, cần kế toán trưởng duyệt`);
  const key = `${F.sellerMst}|${F.khh}|${String(F.number).replace(/^0+/, '')}`;
  const dup = POSTED_BILLS.find((b) => `${VENDORS.find((v) => v.id === b.vendor)?.mst}|${b.khh}|${b.number}` === key) || processed.find((p) => p.key === key && p.status !== 'rejected');
  inv.key = key;
  add('dup', 'Không trùng hóa đơn đã nhận', dup ? 'fail' : 'ok', dup ? `Trùng ${F.khh} số ${F.number} của cùng người bán${dup.file ? ` (file ${dup.file})` : ' đã ghi sổ'}` : `Khóa kiểm tra: MST + ký hiệu + số`);
  // recurring bills
  const prev = vendor && POSTED_BILLS.find((b) => b.vendor === vendor.id);
  if (prev) {
    const d = (F.total - prev.total) / prev.total;
    add('recur', 'So với kỳ trước của NCC', Math.abs(d) <= 0.2 ? 'ok' : 'warn', `Kỳ trước ${vnd(prev.total)} → ${d >= 0 ? '+' : ''}${(d * 100).toFixed(0)}%`);
  }
  // 3-way match
  const po = vendor && POS.find((p) => p.vendor === vendor.id);
  inv.po = po || null;
  inv.match = [];
  if (po) {
    for (const l of inv.lines) {
      const pl = po.lines.find((x) => x.code && x.code === l.code);
      if (!pl) {
        inv.match.push({ line: l, status: 'warn', note: 'Không có trên PO' });
        continue;
      }
      const dp = (l.price - pl.price) / pl.price;
      const notes = [];
      let st = 'ok';
      if (Math.abs(dp) > 0.02) {
        st = 'fail';
        notes.push(`Đơn giá ${vnd(l.price)} so với PO ${vnd(pl.price)} (${dp > 0 ? '+' : ''}${(dp * 100).toFixed(1)}%, dung sai ±2%)`);
      }
      if (l.qty > pl.received) {
        st = 'fail';
        notes.push(`Hóa đơn ${l.qty} ${l.uom}, kho mới nhập ${pl.received}`);
      }
      inv.match.push({ line: l, pl, status: st, note: notes.join('; ') || `Khớp PO và phiếu nhập (${pl.received}/${pl.qty} ${pl.uom})`, diff: (l.price - pl.price) * l.qty + (l.qty - Math.min(l.qty, pl.received)) * pl.price });
    }
    const fails = inv.match.filter((x) => x.status === 'fail');
    add('po', `Đối chiếu 3 bên với ${po.name} (PO · phiếu nhập · hóa đơn)`, fails.length ? 'fail' : 'ok', fails.length ? `${fails.length} dòng lệch, chênh ${vnd(inv.match.reduce((a, x) => a + (x.status === 'fail' ? Math.max(0, x.diff) : 0), 0))} trước thuế` : 'Tất cả dòng khớp');
  } else if (inv.lines.some((l) => [152, 1561].includes(suggestAccount(l).acc))) {
    add('po', 'Đối chiếu PO', 'warn', 'Hàng hóa/vật tư nhưng không tìm thấy PO của NCC này');
  }
  const status = dup ? 'blocked' : out.some((c) => c.status === 'fail') ? 'exception' : out.some((c) => c.status === 'warn') ? 'review' : 'auto';
  return { checks: out, status };
}

// ---------- entry ----------
export function suggestAccount(l, learned = {}) {
  if (l.code && learned[l.code]) return { acc: learned[l.code], conf: 0.99, why: 'Theo lựa chọn bạn vừa ghi nhớ' };
  if (l.code && HISTORY_MAP[l.code]) {
    const h = HISTORY_MAP[l.code];
    return { acc: h.acc, conf: Math.min(0.98, 0.6 + h.n * 0.025), why: `${h.n} lần hạch toán trước cho mã ${l.code}` };
  }
  for (const [re, acc, why] of KEYWORD_MAP) {
    if (!re.test(l.name)) continue;
    if (acc === 2114 && l.price < ASSET_THRESHOLD) return { acc: 153, conf: 0.72, why: `Đơn giá ${vnd(l.price)} < 30 triệu → công cụ dụng cụ` };
    if (acc === 153 && l.price >= ASSET_THRESHOLD) return { acc: 2114, conf: 0.72, why: `Đơn giá ≥ 30 triệu → tài sản cố định` };
    return { acc, conf: 0.74, why };
  }
  return { acc: 1561, conf: 0.4, why: 'Không nhận ra mặt hàng, mặc định hàng hóa: cần kế toán chọn' };
}
export function proposeEntry(inv, learned = {}) {
  const F = Object.fromEntries(Object.entries(inv.fields).map(([k, v]) => [k, v.v]));
  const partner = inv.vendor?.name || F.sellerName || 'NCC mới';
  const lines = inv.lines.map((l) => {
    const s = suggestAccount(l, learned);
    return { kind: 'line', src: l, acc: s.acc, conf: s.conf, why: s.why, label: l.summary ? 'Tiền hàng (theo tổng trên PDF)' : l.name, debit: l.amount, credit: 0, tax: l.vat };
  });
  if (F.tax) lines.push({ kind: 'tax', acc: 1331, conf: 1, why: 'Thuế GTGT đầu vào được khấu trừ', label: `Thuế GTGT ${[...new Set(inv.lines.map((l) => `${l.vat}%`))].join(', ')}`, debit: F.tax, credit: 0 });
  lines.push({ kind: 'payable', acc: 331, conf: 1, why: 'Phải trả người bán', label: partner, debit: 0, credit: F.total });
  return { partner, ref: `${F.khh}/${F.number}`, date: F.date, lines };
}
export function odooPayload(inv, entry) {
  const F = Object.fromEntries(Object.entries(inv.fields).map(([k, v]) => [k, v.v]));
  const vals = {
    move_type: 'in_invoice',
    partner_id: inv.vendor?.id ?? `<new res.partner vat=${F.sellerMst}>`,
    ref: entry.ref,
    invoice_date: F.date,
    invoice_date_due: inv.vendor ? addDaysIso(F.date, inv.vendor.terms) : F.date,
    ...(inv.po ? { invoice_origin: inv.po.name } : {}),
    invoice_line_ids: entry.lines
      .filter((l) => l.kind === 'line')
      .map((l) => [0, 0, { name: l.src.name.slice(0, 80), quantity: l.src.qty, price_unit: l.src.price, account_id: String(l.acc), tax_ids: [[6, 0, [`VAT ${l.tax}% (mua vào)`]]], ...(inv.po && l.src.code ? { purchase_line_id: `${inv.po.name}/${l.src.code}` } : {}) }]),
  };
  return vals;
}
function addDaysIso(iso, n) {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}
export const vnd = (n) => (Number.isFinite(n) ? `${Math.round(n).toLocaleString('vi-VN')} đ` : '–');
export { ACCOUNTS };
