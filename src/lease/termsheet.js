// One-page term sheet (PDF) for an agreed deal: terms, floor plan with the unit, payments year by year.
// Drawn like the brochure; it records what both sides agreed and says that it is not the contract.
import { canvas, drawFloorPlan, ellipsize, fitFont, font, fontsReady, pdfFromJpegs, rrect, toBytes, wrap } from './brochure.js';
import { contractValue, effective, leaseEnd, asLease, monthText, rentOf, termsOf } from './finance.js';

const T = {
  vi: {
    title: 'BẢN GHI NHỚ ĐIỀU KHOẢN THUÊ',
    renew: 'BẢN GHI NHỚ GIA HẠN THUÊ',
    unit: 'Ô thuê',
    floor: 'Tầng',
    tenant: 'Bên thuê',
    landlord: 'Bên cho thuê',
    broker: 'Môi giới',
    area: 'Diện tích',
    areaNote: 'theo tim tường, ước tính; số chính thức theo biên bản bàn giao',
    rent: 'Giá thuê',
    per: 'đ/m²/tháng, chưa gồm phí dịch vụ và VAT',
    free: 'Miễn tiền thuê',
    months: 'tháng',
    first: 'tháng đầu',
    none: 'Không',
    term: 'Thời hạn',
    esc: 'Tăng giá',
    year: '/năm',
    deposit: 'Đặt cọc',
    depositNote: 'tháng tiền thuê',
    eff: 'Tiền thuê bình quân cả kỳ',
    total: 'Tổng tiền thuê cả kỳ',
    schedule: 'Tiền thuê theo từng năm (triệu đồng, chưa phí dịch vụ và VAT)',
    period: 'Kỳ',
    monthly: 'Mỗi tháng',
    sum: 'Cả kỳ',
    plan: 'Vị trí trên mặt bằng',
    note: 'Ghi chú',
    history: (n, d) => `Thống nhất ngày ${d} sau ${n} lượt trao đổi.`,
    signA: 'Đại diện bên cho thuê',
    signB: 'Đại diện bên thuê',
    foot: 'Tài liệu tạo từ bản demo Leasing Twin, dữ liệu mô phỏng. Bản ghi nhớ này không thay cho hợp đồng thuê và không có giá trị ràng buộc pháp lý.',
    vnd: 'đ',
    m: (v) => `${v} triệu đ`,
  },
  en: {
    title: 'LEASE TERM SHEET',
    renew: 'LEASE RENEWAL TERM SHEET',
    unit: 'Unit',
    floor: 'Floor',
    tenant: 'Tenant',
    landlord: 'Landlord',
    broker: 'Broker',
    area: 'Area',
    areaNote: 'wall centre lines, estimate; the handover record prevails',
    rent: 'Rent',
    per: 'VND/m²/month, excl. service charge and VAT',
    free: 'Rent-free',
    months: 'months',
    first: 'first month(s)',
    none: 'None',
    term: 'Term',
    esc: 'Yearly increase',
    year: '/year',
    deposit: 'Deposit',
    depositNote: 'months of rent',
    eff: 'Average rent over the term',
    total: 'Total rent over the term',
    schedule: 'Rent year by year (million VND, excl. service charge and VAT)',
    period: 'Period',
    monthly: 'Per month',
    sum: 'Total',
    plan: 'Location on the floor plan',
    note: 'Notes',
    history: (n, d) => `Agreed on ${d} after ${n} rounds.`,
    signA: 'For the landlord',
    signB: 'For the tenant',
    foot: 'Produced by the Leasing Twin demo with simulated data. This sheet does not replace the lease contract and is not legally binding.',
    vnd: 'VND',
    m: (v) => `${v} M VND`,
  },
};

export function paymentYears(t, area) {
  const l = asLease(t);
  const out = [];
  for (let from = l.start; from <= leaseEnd(l); from += 12) {
    const to = Math.min(from + 11, leaseEnd(l));
    let sum = 0;
    for (let m = from; m <= to; m++) sum += rentOf(l, m) * area;
    out.push({ from, to, monthly: rentOf({ ...l, free: 0 }, from) * area, sum });
  }
  return out;
}

export async function termSheetPage({ lang = 'vi', brand, building, unit, plan, units, deal, partner }) {
  await fontsReady();
  const X = T[lang] || T.vi;
  const nf = (v, d = 0) => new Intl.NumberFormat(lang === 'en' ? 'en-US' : 'vi-VN', { maximumFractionDigits: d }).format(v);
  const [W, H] = [1240, 1754];
  const c = canvas(W, H);
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, W, H);
  g.fillStyle = brand.color || '#2e7dd1';
  g.fillRect(0, 0, W, 14);
  const t = termsOf(deal);
  g.fillStyle = '#5d6878';
  g.font = font(20, 600);
  g.fillText(ellipsize(g, brand.name, 700), 70, 76);
  g.textAlign = 'right';
  g.fillText(ellipsize(g, brand.hotline || '', 400), W - 70, 76);
  g.textAlign = 'left';
  g.fillStyle = '#0f1b2d';
  fitFont(g, deal.kind === 'renew' ? X.renew : X.title, W - 140, 46, 800);
  g.fillText(deal.kind === 'renew' ? X.renew : X.title, 70, 140);
  g.font = font(24, 600);
  g.fillStyle = '#2b3a4f';
  g.fillText(ellipsize(g, `${X.unit} ${unit.id} · ${X.floor} ${unit.floor} · ${building}`, W - 140), 70, 182);

  const rows = [
    [X.landlord, brand.name],
    [X.tenant, [deal.client?.company, deal.client?.phone].filter(Boolean).join(' · ')],
    ...(partner ? [[X.broker, partner.name]] : []),
    [X.area, `${nf(unit.area, 1)} m² (${X.areaNote})`],
    [X.rent, `${nf(t.price)} ${X.per}`],
    [X.free, t.free ? `${t.free} ${X.first}` : X.none],
    [X.term, `${t.months} ${X.months}, ${monthText(t.start)} – ${monthText(t.start + t.months - 1)}`],
    [X.esc, `${nf(t.esc, 1)}%${X.year}`],
    [X.deposit, `${t.deposit} ${X.depositNote} (${X.m(nf((t.deposit * t.price * unit.area) / 1e6, 1))})`],
  ];
  let y = 236;
  for (const [k, v] of rows) {
    g.font = font(21, 600);
    g.fillStyle = '#5d6878';
    g.fillText(k, 70, y);
    g.font = font(22, 600);
    g.fillStyle = '#0f1b2d';
    for (const l of wrap(g, v, W - 140 - 270).slice(0, 2)) {
      g.fillText(l, 340, y);
      y += 30;
    }
    g.fillStyle = '#e8ebf0';
    g.fillRect(70, y - 14, W - 140, 1.5);
    y += 20;
  }
  y += 4;
  const tile = (x, w, k, v) => {
    rrect(g, x, y, w, 96, 14);
    g.fillStyle = '#f1f5fa';
    g.fill();
    g.fillStyle = '#5d6878';
    g.font = font(18, 600);
    g.fillText(ellipsize(g, k, w - 36), x + 18, y + 34);
    g.fillStyle = '#0f1b2d';
    fitFont(g, v, w - 36, 32, 800);
    g.fillText(v, x + 18, y + 76);
  };
  const half = (W - 160) / 2;
  tile(70, half, X.eff, `${nf(effective(t))} ${X.vnd}/m²`);
  tile(90 + half, half, X.total, X.m(nf(contractValue(t, unit.area) / 1e6, 0)));
  y += 140;

  // payments on the left, plan on the right
  const top = y;
  g.fillStyle = '#0f1b2d';
  g.font = font(21, 700);
  const cw = 560;
  for (const l of wrap(g, X.schedule, cw)) {
    g.fillText(l, 70, y);
    y += 28;
  }
  y += 10;
  const cols = [70, 370, 630];
  g.font = font(18, 600);
  g.fillStyle = '#5d6878';
  g.fillText(X.period, cols[0], y);
  g.textAlign = 'right';
  g.fillText(X.monthly, cols[1] + 90, y);
  g.fillText(X.sum, cols[2], y);
  g.textAlign = 'left';
  y += 14;
  for (const p of paymentYears(t, unit.area).slice(0, 10)) {
    g.fillStyle = '#e8ebf0';
    g.fillRect(70, y, cw, 1.5);
    y += 30;
    g.fillStyle = '#0f1b2d';
    g.font = font(20, 400);
    g.fillText(`${monthText(p.from)} – ${monthText(p.to)}`, cols[0], y);
    g.textAlign = 'right';
    g.fillText(nf(p.monthly / 1e6, 1), cols[1] + 90, y);
    g.font = font(20, 700);
    g.fillText(nf(p.sum / 1e6, 1), cols[2], y);
    g.textAlign = 'left';
    y += 12;
  }
  g.fillStyle = '#0f1b2d';
  g.font = font(21, 700);
  g.fillText(X.plan, 690, top);
  drawFloorPlan(g, plan, { x: 690, y: top + 14, w: W - 70 - 690, h: 330, units, highlight: unit.id, pad: 18, lang, labels: true });
  y = Math.max(y + 34, top + 390);
  const notes = [X.history(deal.rounds.length, new Date(deal.agreedAt || deal.closed || deal.ts).toLocaleDateString(lang === 'en' ? 'en-GB' : 'vi-VN')), ...deal.rounds.map((r) => r.note).filter(Boolean).slice(-2)];
  g.font = font(19, 700);
  g.fillText(X.note, 70, y);
  y += 30;
  g.font = font(19, 400);
  g.fillStyle = '#2b3a4f';
  for (const n of notes)
    for (const l of wrap(g, `• ${n}`, W - 140).slice(0, 2)) {
      g.fillText(l, 70, y);
      y += 27;
    }
  // signatures and disclaimer at the bottom of the page
  g.font = font(20, 700);
  g.fillStyle = '#0f1b2d';
  g.textAlign = 'center';
  g.fillText(X.signA, 330, H - 250);
  g.fillText(X.signB, W - 330, H - 250);
  g.fillStyle = '#c9ced6';
  g.fillRect(170, H - 140, 320, 2);
  g.fillRect(W - 490, H - 140, 320, 2);
  g.textAlign = 'left';
  g.font = font(17, 400);
  g.fillStyle = '#6a7585';
  wrap(g, X.foot, W - 140)
    .slice(0, 2)
    .forEach((l, i) => g.fillText(l, 70, H - 72 + i * 24));
  return c;
}

export async function termSheetPdf(data) {
  const c = await termSheetPage(data);
  const X = T[data.lang] || T.vi;
  return new Blob([pdfFromJpegs([{ jpeg: await toBytes(c, 0.92), wPx: c.width, hPx: c.height }], { title: `${X.title} · ${data.unit.id}` })], { type: 'application/pdf' });
}
