import '../shared/styles.css';
import './odoo.css';
import { mountChrome, packagePanelHTML, wireTabs, toast, esc, lockedButton, downloadBlob } from '../shared/layout.js';
import { SAMPLE_INVOICES, invoiceXML, COMPANY, ACCOUNTS, buildBusiness } from './data.js';
import { parseXML, parsePdfText, runChecks, proposeEntry, odooPayload, vnd } from './invoice.js';
import { parse, run, SUGGESTIONS, short } from './copilot.js';

mountChrome({ active: 'odoo' });
const $ = (id) => document.getElementById(id);
const showTab = wireTabs(document.querySelector('.side'));
$('collapse').addEventListener('click', () => $('app').classList.toggle('side-collapsed'));

const S = { docs: [], sel: null, learned: {}, log: [], view: 'welcome', answer: null, chat: [], autoPost: true, biz: buildBusiness() };
window.__odoo = S;
const work = $('work');
const STATUS = {
  queued: ['Đang chờ', '#9aa5b5'],
  auto: ['Tự động, sẵn sàng ghi sổ', '#2f9e6b'],
  review: ['Cần xem nhanh', '#f2a93b'],
  exception: ['Ngoại lệ', '#ff3b3b'],
  blocked: ['Chặn: trùng', '#7a1f1f'],
  posted: ['Đã ghi sổ', '#5b6ee1'],
  returned: ['Trả lại NCC', '#a26bdb'],
  rejected: ['Đã từ chối', '#7a8699'],
  ocr: ['Cần OCR (PoC)', '#7a8699'],
  error: ['Lỗi đọc file', '#ff3b3b'],
};
const STEPS = ['Đọc file', 'Trích xuất', 'Kiểm tra', 'Đối chiếu', 'Hạch toán'];
const pill = (st) => `<span class="pill" style="--c:${STATUS[st][1]}">${STATUS[st][0]}</span>`;

// ---------- side panels ----------
$('p-docs').innerHTML = `
  <label class="drop" id="drop"><input type="file" id="file" accept=".xml,.pdf,image/*" multiple hidden>
    <b>Kéo thả hóa đơn vào đây</b><br>XML hóa đơn điện tử, PDF có lớp chữ, hoặc ảnh chụp<br><span class="small">Đọc ngay trên trình duyệt, không tải lên máy chủ</span></label>
  <div class="row gap-s wrap block"><button class="btn btn-primary btn-sm" id="run-samples">▶ Xử lý 6 hóa đơn mẫu</button>
    <label class="row gap-s small" style="flex-direction:row;align-items:center;font-weight:500"><input type="checkbox" id="auto-post" checked> Tự ghi sổ hóa đơn khớp hoàn toàn</label></div>
  <div class="block"><h3>Hóa đơn mẫu</h3><ul class="list" id="samples"></ul></div>
  <div class="block"><h3>Hộp chứng từ</h3><ul class="list" id="inbox"><li class="small muted">Chưa có chứng từ. Bấm "Xử lý 6 hóa đơn mẫu" hoặc chọn từng mẫu.</li></ul></div>
  <div class="block locked-stack" id="docs-locked"></div>`;
const PDF_SAMPLE = { file: 'HD_C26TDD_00000905.pdf', tag: 'PDF có lớp chữ (dịch vụ vận chuyển)' };
$('samples').innerHTML = `${SAMPLE_INVOICES.map((s, i) => `<li class="clickable" data-sample="${i}"><span class="doc-ic">XML</span><div style="min-width:0;flex:1"><div class="small" style="font-weight:600;word-break:break-all">${esc(s.file)}</div><div class="small muted">${esc(s.tag)}</div></div></li>`).join('')}<li class="clickable" data-pdfsample><span class="doc-ic pdf">PDF</span><div style="min-width:0;flex:1"><div class="small" style="font-weight:600;word-break:break-all">${PDF_SAMPLE.file}</div><div class="small muted">${PDF_SAMPLE.tag}</div></div></li>`;
$('docs-locked').innerHTML = '<h3 class="small muted" style="margin:14px 0 4px">CÓ TRONG PoC / TRIỂN KHAI</h3>';
$('docs-locked').append(
  lockedButton('AI đọc ảnh chụp / bản scan hóa đơn, phiếu chi, hợp đồng', { solution: 'odoo' }),
  lockedButton('Tự lấy hóa đơn từ email và cổng hóa đơn điện tử, tra cứu trạng thái', { solution: 'odoo' }),
  lockedButton('Kết nối Odoo thật (JSON-RPC), đối soát sao kê ngân hàng', { solution: 'odoo', tier: 'enterprise' }),
);
$('p-ask').innerHTML = `<div class="notice small">Hỏi bằng tiếng Việt về doanh thu, lợi nhuận, công nợ, tồn kho. Bản demo hiểu theo mẫu câu và luôn cho xem truy vấn Odoo tương đương; bản PoC dùng LLM trên dữ liệu Odoo thật, theo đúng quyền của người hỏi.</div>
  <div class="chips block" id="sugg">${SUGGESTIONS.map((q) => `<button class="chip" data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div>
  <div class="chat" id="chat"></div>
  <form class="ask-bar" id="ask"><input id="question" placeholder="VD: doanh thu kênh đại lý tháng 11" autocomplete="off"><button class="btn btn-primary btn-sm">Hỏi</button></form>
  <div class="block locked-stack" id="ask-locked"></div>`;
$('ask-locked').innerHTML = '<h3 class="small muted" style="margin:14px 0 4px">CÓ TRONG PoC / TRIỂN KHAI</h3>';
$('ask-locked').append(
  lockedButton('LLM hỏi đáp tự do trên dữ liệu Odoo thật, phân quyền theo vai trò', { solution: 'odoo' }),
  lockedButton('Báo cáo tự động hằng ngày qua Zalo / email cho giám đốc', { solution: 'odoo', tier: 'enterprise' }),
);
$('pkg').innerHTML = packagePanelHTML('odoo');

// ---------- documents ----------
let seq = 0;
function addDoc({ file, kind, text = '', blob = null }) {
  const d = { id: ++seq, file, kind, text, blob, status: 'queued', step: 0, at: Date.now() };
  S.docs.unshift(d);
  renderInbox();
  return d;
}
async function process(d, { quick = false } = {}) {
  S.sel = d.id;
  S.view = 'doc';
  const wait = (ms) => new Promise((r) => setTimeout(r, quick ? ms / 3 : ms));
  d.ms = 0;
  try {
    for (d.step = 1; d.step <= STEPS.length; d.step++) {
      const t0 = performance.now();
      if (d.step === 1) {
        if (d.kind === 'pdf') d.text = await pdfText(d.blob, d);
        if (d.kind === 'img' || (d.kind === 'pdf' && d.text.replace(/\s/g, '').length < 40)) {
          d.status = 'ocr';
          d.step = 6;
          break;
        }
      }
      if (d.step === 2) d.inv = d.kind === 'xml' ? parseXML(d.text) : parsePdfText(d.text);
      if (d.step === 3) ({ checks: d.checks, status: d.pending } = runChecks(d.inv, S.docs.filter((x) => x !== d && x.key && ['posted', 'auto', 'review', 'exception'].includes(x.status)).map((x) => ({ key: x.key, file: x.file, status: x.status }))));
      if (d.step === 3) d.key = d.inv.key;
      if (d.step === 5) d.entry = proposeEntry(d.inv, S.learned);
      d.ms += performance.now() - t0;
      if (S.sel === d.id) renderWork();
      await wait(260);
    }
  } catch (e) {
    d.status = 'error';
    d.err = e.message;
  }
  if (d.status === 'queued') d.status = d.pending;
  renderInbox();
  if (S.sel === d.id) renderWork();
  if (d.status === 'auto' && S.autoPost) {
    await wait(350);
    post(d, 'Tự động (khớp hoàn toàn)');
  }
}
async function pdfText(blob, d) {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
  let out = '';
  for (let i = 1; i <= Math.min(pdf.numPages, 3); i++) {
    const page = await pdf.getPage(i);
    const c = await page.getTextContent();
    out += `${c.items.map((x) => x.str).join(' ')}\n`;
    if (i === 1) {
      const viewport = page.getViewport({ scale: 1.4 });
      const canvas = document.createElement('canvas');
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      await page.render({ canvas, viewport }).promise;
      d.preview = canvas.toDataURL('image/png');
    }
  }
  return out;
}
function odoo(model, method, args) {
  S.log.unshift({ at: new Date().toLocaleTimeString('vi-VN'), model, method, args });
}
function post(d, by = 'Kế toán', note = '') {
  if (!d.entry) return;
  let edits = 0;
  for (const l of d.entry.lines) if (l.kind === 'line' && l.changed) {
    edits++;
    if (l.remember) S.learned[l.src.code || l.src.name] = l.acc;
  }
  d.edits = edits;
  if (!d.inv.vendor) odoo('res.partner', 'create', { name: d.inv.fields.sellerName.v, vat: d.inv.fields.sellerMst.v, street: d.inv.fields.sellerAddr.v, supplier_rank: 1, company_type: 'company' });
  odoo('account.move', 'create', odooPayload(d.inv, d.entry));
  odoo('account.move', 'action_post', { ref: d.entry.ref, ...(note ? { narration: note } : {}) });
  d.status = 'posted';
  d.postedBy = by;
  d.note = note;
  d.postedAt = new Date();
  if (!S.batch) toast(`Đã ghi sổ ${d.entry.ref} · ${vnd(d.inv.fields.total.v)} và đẩy sang Odoo (mô phỏng).`, 'ok');
  renderInbox();
  if (S.sel === d.id && S.view === 'doc') renderWork();
  if (S.view === 'books') renderBooks();
}

function renderInbox() {
  const box = $('inbox');
  if (!S.docs.length) return;
  box.innerHTML = S.docs.map((d) => `<li class="clickable ${S.sel === d.id && S.view === 'doc' ? 'active' : ''}" data-doc="${d.id}"><span class="doc-ic ${d.kind}">${d.kind.toUpperCase()}</span><div style="min-width:0;flex:1"><div class="small" style="font-weight:600;word-break:break-all">${esc(d.file)}</div><div class="small muted">${d.inv?.fields?.sellerName?.v ? esc(d.inv.fields.sellerName.v) : d.status === 'queued' ? `Đang xử lý: ${STEPS[Math.max(0, d.step - 1)]}…` : ''}${d.inv?.fields?.total?.v ? ` · ${vnd(d.inv.fields.total.v)}` : ''}</div></div>${pill(d.status)}</li>`).join('');
  const n = S.docs.filter((d) => ['review', 'exception', 'blocked'].includes(d.status)).length;
  $('badge-docs').textContent = n || '';
}

// ---------- invoice paper ----------
function paper(d) {
  const f = Object.fromEntries(Object.entries(d.inv.fields).map(([k, v]) => [k, v.v]));
  const dt = f.date ? f.date.split('-') : ['', '', ''];
  return `<div class="paper">
    <div class="paper-h"><div><div class="small muted">Mẫu số 1 · Ký hiệu <b data-f="khh">${esc(f.khh)}</b></div><div class="small muted">Số <b data-f="number">${esc(f.number)}</b></div></div>
      <div style="text-align:center"><div class="paper-title">${esc(f.type || 'HÓA ĐƠN')}</div><div class="small" data-f="date">Ngày ${dt[2]} tháng ${dt[1]} năm ${dt[0]}</div>${f.mccqt ? `<div class="tiny muted" data-f="mccqt">Mã của CQT: ${esc(f.mccqt)}</div>` : ''}</div><div></div></div>
    <div class="paper-party"><div>Đơn vị bán hàng: <b data-f="sellerName">${esc(f.sellerName)}</b></div><div>Mã số thuế: <b data-f="sellerMst">${esc(f.sellerMst)}</b></div><div>Địa chỉ: ${esc(f.sellerAddr)}</div></div>
    <div class="paper-party"><div>Tên đơn vị mua: <b>${esc(f.buyerName)}</b></div><div>Mã số thuế: <b data-f="buyerMst">${esc(f.buyerMst)}</b></div><div>Hình thức thanh toán: ${esc(f.pay)}</div></div>
    <table class="paper-t"><thead><tr><th>STT</th><th>Tên hàng hóa, dịch vụ</th><th>ĐVT</th><th class="num">SL</th><th class="num">Đơn giá</th><th class="num">Thành tiền</th><th class="num">TS</th></tr></thead>
      <tbody>${d.inv.lines.map((l, i) => `<tr data-line="${i}"><td>${i + 1}</td><td>${esc(l.name)}${l.code ? `<div class="tiny muted">${esc(l.code)}</div>` : ''}</td><td>${esc(l.uom)}</td><td class="num">${l.qty.toLocaleString('vi-VN')}</td><td class="num">${l.price.toLocaleString('vi-VN')}</td><td class="num">${l.amount.toLocaleString('vi-VN')}</td><td class="num">${l.vat}%</td></tr>`).join('')}</tbody></table>
    <table class="paper-sum"><tr><td>Cộng tiền hàng</td><td class="num" data-f="subtotal">${f.subtotal.toLocaleString('vi-VN')}</td></tr><tr><td>Tiền thuế GTGT</td><td class="num" data-f="tax">${f.tax.toLocaleString('vi-VN')}</td></tr><tr><td><b>Tổng tiền thanh toán</b></td><td class="num" data-f="total"><b>${f.total.toLocaleString('vi-VN')}</b></td></tr></table>
    <div class="small" data-f="words">Số tiền viết bằng chữ: <i>${esc(f.words)}</i></div>
    <div class="paper-sign"><div>Người mua hàng</div><div>Người bán hàng<div class="sig">Đã ký số (lược bỏ trong mẫu)</div></div></div>
  </div>`;
}

const FIELD_LABELS = { khh: 'Ký hiệu', number: 'Số hóa đơn', date: 'Ngày lập', sellerName: 'Người bán', sellerMst: 'MST người bán', buyerMst: 'MST người mua', subtotal: 'Tiền hàng', tax: 'Thuế GTGT', total: 'Tổng thanh toán', mccqt: 'Mã CQT' };
const CHK = { ok: ['✓', '#2f9e6b'], warn: ['!', '#f2a93b'], fail: ['✕', '#ff3b3b'] };
const accOptions = (sel) => Object.entries(ACCOUNTS).map(([k, v]) => `<option value="${k}" ${Number(k) === sel ? 'selected' : ''}>${k} · ${esc(v)}</option>`).join('');

function renderWork() {
  if (S.view === 'answer') return renderAnswer();
  if (S.view === 'books') return renderBooks();
  const d = S.docs.find((x) => x.id === S.sel);
  if (S.view !== 'doc' || !d) return renderWelcome();
  const scroll = work.scrollTop;
  const steps = `<ol class="pipe">${STEPS.map((s, i) => `<li class="${d.step > i + 1 || d.step > 5 ? 'done' : d.step === i + 1 ? 'now' : ''}">${s}</li>`).join('')}</ol>`;
  let body = '';
  if (d.status === 'ocr') {
    body = `<div class="card-s"><b>Đây là ảnh / bản scan, không có lớp chữ để đọc.</b><p class="small">Bản demo chỉ đọc XML hóa đơn điện tử và PDF có lớp chữ. Đọc ảnh chụp, bản scan (kể cả chữ viết tay, con dấu) dùng mô hình AI thị giác trong gói PoC.</p>${d.blob && d.kind === 'img' ? `<img src="${URL.createObjectURL(d.blob)}" alt="" style="max-width:100%;max-height:360px;border-radius:8px">` : ''}</div>`;
    body += `<div style="margin-top:10px"></div>`;
  } else if (d.status === 'error') {
    body = `<div class="notice warn">Không đọc được file: ${esc(d.err)}</div>`;
  } else if (d.inv) {
    const F = d.inv.fields;
    const left = d.kind === 'xml' ? `<div class="row between" style="margin-bottom:6px"><b class="small">Hóa đơn (dựng lại từ XML)</b><button class="btn btn-ghost btn-sm" data-raw>${d.showRaw ? 'Xem hóa đơn' : 'Xem XML gốc'}</button></div>${d.showRaw ? `<pre class="code xml">${esc(d.text)}</pre>` : paper(d)}` : `${d.preview ? `<img class="pdf-prev" src="${d.preview}" alt="Trang 1 của PDF">` : ''}<details class="block"><summary class="small"><b>Lớp chữ đọc được từ PDF</b></summary><pre class="code wrap">${esc(d.text.slice(0, 3000))}</pre></details>`;
    const fields = `<table class="data-table fields">${Object.entries(FIELD_LABELS).map(([k, lab]) => F[k] ? `<tr data-f="${k}"><td class="muted">${lab}</td><td><b>${esc(typeof F[k].v === 'number' ? (Number.isFinite(F[k].v) ? F[k].v.toLocaleString('vi-VN') : '–') : F[k].v || '–')}</b></td><td class="num"><span class="conf" style="--p:${Math.round(F[k].conf * 100)}%">${Math.round(F[k].conf * 100)}%</span></td></tr>` : '').join('')}</table>`;
    const checks = d.checks ? `<ul class="checks-l">${d.checks.map((c) => `<li><span class="ck" style="--c:${CHK[c.status][1]}">${CHK[c.status][0]}</span><div><b>${esc(c.label)}</b><div class="small muted">${esc(c.detail)}</div></div></li>`).join('')}</ul>` : '<p class="small muted">Đang kiểm tra…</p>';
    const match = d.inv.match?.length ? `<h3>Đối chiếu ${esc(d.inv.po.name)}</h3><table class="data-table"><thead><tr><th>Mặt hàng</th><th class="num">PO</th><th class="num">Đã nhập</th><th class="num">Hóa đơn</th><th class="num">Giá PO</th><th class="num">Giá HĐ</th><th></th></tr></thead><tbody>${d.inv.match.map((m) => `<tr class="${m.status === 'fail' ? 'bad-row' : ''}"><td>${esc(m.line.name)}</td><td class="num">${m.pl?.qty ?? '–'}</td><td class="num">${m.pl?.received ?? '–'}</td><td class="num">${m.line.qty}</td><td class="num">${m.pl ? m.pl.price.toLocaleString('vi-VN') : '–'}</td><td class="num">${m.line.price.toLocaleString('vi-VN')}</td><td><span class="ck" style="--c:${CHK[m.status][1]}">${CHK[m.status][0]}</span></td></tr>`).join('')}</tbody></table>${d.inv.match.filter((m) => m.status === 'fail').map((m) => `<div class="small" style="color:var(--danger)">• ${esc(m.line.name)}: ${esc(m.note)}</div>`).join('')}` : '';
    let entry = '';
    if (d.entry) {
      const dr = d.entry.lines.reduce((a, l) => a + l.debit, 0);
      const cr = d.entry.lines.reduce((a, l) => a + l.credit, 0);
      const lock = ['posted', 'rejected', 'returned', 'blocked'].includes(d.status);
      entry = `<h3>Bút toán đề xuất <span class="muted" style="text-transform:none;font-weight:500">· ${esc(d.entry.ref)} · ${esc(d.entry.date)}</span></h3>
        <table class="data-table entry"><thead><tr><th>Tài khoản</th><th>Diễn giải</th><th class="num">Nợ</th><th class="num">Có</th></tr></thead><tbody>
        ${d.entry.lines.map((l, i) => `<tr><td>${l.kind === 'line' && !lock ? `<select data-acc="${i}">${accOptions(l.acc)}</select>` : `<b>${l.acc}</b> <span class="small muted">${esc(ACCOUNTS[l.acc])}</span>`}
          ${l.kind === 'line' ? `<div class="tiny ${l.conf < 0.6 ? 'warn-t' : 'muted'}">🤖 ${Math.round(l.conf * 100)}% · ${esc(l.why)}</div>${l.changed && !lock ? `<label class="tiny remember"><input type="checkbox" data-rem="${i}" ${l.remember ? 'checked' : ''}> Ghi nhớ cho ${esc(l.src.code || 'mặt hàng này')}</label>` : ''}` : ''}</td>
          <td class="small">${esc(l.label.slice(0, 70))}</td><td class="num">${l.debit ? l.debit.toLocaleString('vi-VN') : ''}</td><td class="num">${l.credit ? l.credit.toLocaleString('vi-VN') : ''}</td></tr>`).join('')}
        <tr class="tot"><td colspan="2">Cộng ${dr === cr ? '<span class="ck" style="--c:#2f9e6b">✓</span> cân' : '<span style="color:var(--danger)">lệch</span>'}</td><td class="num">${dr.toLocaleString('vi-VN')}</td><td class="num">${cr.toLocaleString('vi-VN')}</td></tr></tbody></table>
        ${d.entry.lines.some((l) => l.acc === 153) ? '<div class="small muted">CCDC: Odoo tạo thêm bút toán phân bổ qua 242 trong 12 tháng (mô hình tài sản trả trước).</div>' : ''}
        ${d.entry.lines.some((l) => l.acc === 2114) ? '<div class="small muted">Tài sản cố định: Odoo tạo thẻ tài sản (account.asset), khấu hao đường thẳng 36 tháng.</div>' : ''}`;
      entry += actions(d);
      entry += `<details class="block" ${d.status === 'posted' ? 'open' : ''}><summary class="small"><b>Lệnh gửi sang Odoo</b> (JSON-RPC, mô phỏng)</summary><pre class="code">${esc(`env['account.move'].create(${JSON.stringify(odooPayload(d.inv, d.entry), null, 2)})`)}</pre></details>`;
    }
    body = `<div class="doc-grid"><div class="doc-left">${left}</div><div class="doc-right">
      <h3>Trường trích xuất <span class="muted" style="text-transform:none;font-weight:500">· ${esc(d.inv.format)}</span></h3>${fields}
      <h3>Kiểm tra tự động</h3>${checks}${match}${entry}</div></div>`;
  }
  work.innerHTML = `<div class="work-head"><div><div class="small muted">Chứng từ #${d.id} · ${d.ms ? `máy xử lý ${d.ms.toLocaleString('vi-VN', { maximumFractionDigits: 1 })} ms` : ''}</div><h2>${esc(d.file)}</h2></div>${pill(d.status)}</div>${steps}${body}`;
  work.scrollTop = scroll;
}
function actions(d) {
  if (d.status === 'posted') return `<div class="notice small" style="margin-top:10px">✓ Đã ghi sổ bởi <b>${esc(d.postedBy)}</b>${d.edits ? ` · kế toán sửa ${d.edits} dòng` : ''}${d.note ? ` · ghi chú: ${esc(d.note)}` : ''}.</div>`;
  if (d.status === 'rejected') return '<div class="notice small" style="margin-top:10px">Đã từ chối chứng từ trùng; không ghi sổ.</div>';
  if (d.status === 'returned') return '<div class="notice small" style="margin-top:10px">Đã gửi NCC đề nghị xuất hóa đơn điều chỉnh. Chứng từ chờ hóa đơn mới.</div>';
  if (d.status === 'blocked') return `<div class="row gap-s wrap" style="margin-top:10px"><button class="btn btn-primary btn-sm" data-act="reject">Từ chối chứng từ trùng</button></div>`;
  if (d.status === 'exception')
    return `<div class="card-s" style="margin-top:10px"><b>Xử lý ngoại lệ</b><textarea id="ex-note" rows="2" placeholder="Lý do duyệt (bắt buộc), VD: NCC báo tăng giá LED từ 01/12, đã có phụ lục"></textarea>
      <div class="row gap-s wrap" style="margin-top:6px"><button class="btn btn-primary btn-sm" data-act="approve">Duyệt có ghi chú & ghi sổ</button><button class="btn btn-ghost btn-sm" data-act="return">Trả lại NCC: đề nghị hóa đơn điều chỉnh</button></div></div>`;
  return `<div class="row gap-s wrap" style="margin-top:10px"><button class="btn btn-primary btn-sm" data-act="post">✓ Ghi sổ & đẩy sang Odoo</button>${d.inv.vendor ? '' : '<span class="small muted">Sẽ tạo đối tác mới từ MST trên hóa đơn</span>'}</div>`;
}

function renderWelcome() {
  work.innerHTML = `<div class="welcome">
    <h2>Từ hóa đơn đến bút toán trong vài giây</h2>
    <p class="muted">Kế toán thường mất 5–8 phút cho một hóa đơn đầu vào: gõ lại, dò PO, kiểm tra thuế, chọn tài khoản. Demo này làm các bước đó tự động; kế toán chỉ xem những gì bất thường.</p>
    <div class="flow">${[['📥', 'Nhận', 'XML hóa đơn điện tử, PDF, ảnh (PoC)'], ['🔎', 'Trích xuất', 'Ký hiệu, số, MST, dòng hàng, thuế'], ['✅', 'Kiểm tra', 'Thuế, cộng dòng, số tiền bằng chữ, trùng, kỳ'], ['🔗', 'Đối chiếu', 'PO · phiếu nhập · hóa đơn (3 bên)'], ['📒', 'Hạch toán', 'Tài khoản TT200 học từ lịch sử → Odoo']].map(([i, t, s]) => `<div class="flow-s"><div class="ic">${i}</div><b>${t}</b><span>${s}</span></div>`).join('')}</div>
    <div class="row gap-s wrap" style="justify-content:center;margin:18px 0"><button class="btn btn-primary" data-run>▶ Xử lý 6 hóa đơn mẫu</button><button class="btn btn-ghost" data-goask>💬 Hỏi số liệu</button></div>
    <div class="grid-2">
      <div class="card-s"><b>Hóa đơn mẫu bao gồm</b><ul class="small">${SAMPLE_INVOICES.map((s) => `<li>${esc(s.tag)}</li>`).join('')}</ul></div>
      <div class="card-s"><b>Công ty demo</b><div class="small">${esc(COMPANY.name)}<br>MST ${COMPANY.mst} · phân phối thiết bị chiếu sáng, cảm biến IoT, vật tư điện.</div><div class="small muted" style="margin-top:6px">Dữ liệu năm 2026: ${S.biz.orders.length.toLocaleString('vi-VN')} đơn bán, ${S.biz.customers.length} khách hàng, 12 sản phẩm.</div></div>
    </div></div>`;
}

// ---------- copilot ----------
function ask(q) {
  const P = parse(q);
  const r = run(P, S.biz);
  S.answer = { q, P, r };
  S.chat.push(S.answer);
  $('chat').insertAdjacentHTML('beforeend', `<div class="msg-q">${esc(q)}</div><div class="msg-a"><div class="chips">${P.chips.map((c) => `<span class="chip">${esc(c)}</span>`).join('')}</div>${r.text}${r.rows.length ? `<div class="small" style="margin-top:6px"><a href="#" data-show="${S.chat.length - 1}">Xem bảng, biểu đồ, truy vấn Odoo →</a></div>` : ''}</div>`);
  $('side-body').scrollTop = $('side-body').scrollHeight;
  S.view = 'answer';
  renderWork();
}
function renderAnswer() {
  const { q, P, r } = S.answer;
  work.scrollTop = 0;
  work.innerHTML = `<div class="work-head"><div><div class="small muted">Trợ lý số liệu</div><h2>${esc(q)}</h2></div></div>
    <div class="chips" style="margin-bottom:8px">${P.chips.map((c) => `<span class="chip">${esc(c)}</span>`).join('')}</div>
    <p class="answer">${r.text}</p>
    ${r.chart ? `<div class="card-s chart-card">${chart(r.chart)}</div>` : ''}
    ${r.action ? `<div class="row gap-s" style="margin:8px 0"><button class="btn btn-primary btn-sm" data-action>${esc(r.action.label)}</button><span class="small muted">tạo bản nháp trong Odoo, chờ người duyệt</span></div>` : ''}
    ${r.rows.length ? `<div class="table-wrap"><table class="data-table"><thead><tr>${r.cols.map((c, i) => `<th class="${i ? 'num' : ''}">${esc(c)}</th>`).join('')}</tr></thead><tbody>${r.rows.map((row) => `<tr>${row.map((c, i) => `<td class="${i ? 'num' : ''}">${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : ''}
    ${r.odoo ? `<h3 style="margin-top:14px">Truy vấn Odoo tương đương</h3><pre class="code">${esc(r.odoo)}</pre><p class="small muted">Trợ lý không tự bịa số: mỗi câu trả lời là một truy vấn đọc dữ liệu, kiểm tra được và chạy theo quyền của người hỏi.</p>` : ''}
    <div class="row gap-s"><button class="btn btn-ghost btn-sm" data-csv>⬇ Tải CSV</button></div>`;
}
function chart(c) {
  const W = 640;
  const fm = (v) => (c.money ? short(v) : Math.round(v).toLocaleString('vi-VN'));
  const colors = ['#8e5bd6', '#22a6c3'];
  if (c.type === 'line') {
    const H = 220;
    const vals = c.series[0].values;
    const mx = Math.max(...vals) * 1.1 || 1;
    const x = (i) => 40 + (i / Math.max(1, vals.length - 1)) * (W - 70);
    const y = (v) => H - 28 - (v / mx) * (H - 50);
    const last = vals.length - 1;
    const solid = c.lastDashed ? vals.slice(0, last) : vals;
    return `<svg viewBox="0 0 ${W} ${H}" class="chart">${[0, 0.5, 1].map((f) => `<line x1="40" x2="${W - 20}" y1="${y(mx * f)}" y2="${y(mx * f)}" class="grid"/><text x="36" y="${y(mx * f) + 3}" text-anchor="end" class="ax">${fm(mx * f)}</text>`).join('')}
      <path d="${solid.map((v, i) => `${i ? 'L' : 'M'}${x(i)},${y(v)}`).join('')}" fill="none" stroke="${colors[0]}" stroke-width="2.5"/>
      ${c.lastDashed ? `<path d="M${x(last - 1)},${y(vals[last - 1])}L${x(last)},${y(vals[last])}" stroke="${colors[0]}" stroke-width="2.5" stroke-dasharray="5 4"/>` : ''}
      ${vals.map((v, i) => `<circle cx="${x(i)}" cy="${y(v)}" r="3.5" fill="${colors[0]}"><title>${esc(c.labels[i])}: ${fm(v)}</title></circle><text x="${x(i)}" y="${H - 10}" text-anchor="middle" class="ax">${esc(c.labels[i])}</text>`).join('')}</svg>`;
  }
  if (c.type === 'bar2') {
    const H = 230;
    const n = c.labels.length;
    const mx = Math.max(...c.series.flatMap((s) => s.values)) * 1.12 || 1;
    const bw = (W - 60) / n;
    const y = (v) => H - 40 - (v / mx) * (H - 60);
    return `<svg viewBox="0 0 ${W} ${H}" class="chart">${c.labels.map((l, i) => c.series.map((s, k) => `<rect x="${50 + i * bw + 6 + k * ((bw - 12) / 2)}" y="${y(s.values[i])}" width="${(bw - 12) / 2 - 2}" height="${H - 40 - y(s.values[i])}" rx="3" fill="${colors[k]}"><title>${esc(s.name)} · ${esc(l)}: ${fm(s.values[i])}</title></rect>`).join('') + `<text x="${50 + i * bw + bw / 2}" y="${H - 24}" text-anchor="middle" class="ax">${esc(l.length > 16 ? `${l.slice(0, 15)}…` : l)}</text>`).join('')}
      ${c.series.map((s, k) => `<rect x="${50 + k * 150}" y="${H - 12}" width="10" height="10" fill="${colors[k]}"/><text x="${64 + k * 150}" y="${H - 3}" text-anchor="start" class="ax">${esc(s.name)}</text>`).join('')}</svg>`;
  }
  const vals = c.series[0].values;
  const rowH = 24;
  const H = vals.length * rowH + 16;
  const mx = Math.max(...vals, c.ref || 0) || 1;
  const LW = 210;
  return `<svg viewBox="0 0 ${W} ${H}" class="chart">${vals.map((v, i) => `<text x="${LW - 8}" y="${i * rowH + 20}" text-anchor="end" class="ax">${esc(c.labels[i].length > 30 ? `${c.labels[i].slice(0, 29)}…` : c.labels[i])}</text><rect x="${LW}" y="${i * rowH + 8}" width="${Math.max(2, (v / mx) * (W - LW - 80))}" height="16" rx="3" fill="${colors[0]}" opacity="${0.55 + 0.45 * (1 - i / vals.length)}"/><text x="${LW + Math.max(2, (v / mx) * (W - LW - 80)) + 6}" y="${i * rowH + 20}" text-anchor="start" class="ax">${fm(v)}</text>`).join('')}
    ${c.ref ? `<line x1="${LW + (c.ref / mx) * (W - LW - 80)}" x2="${LW + (c.ref / mx) * (W - LW - 80)}" y1="4" y2="${H - 4}" stroke="#ff3b3b" stroke-dasharray="4 3"/>` : ''}</svg>`;
}

// ---------- books & ROI ----------
function renderBooks() {
  const done = S.docs.filter((d) => d.inv && !['error', 'ocr'].includes(d.status));
  const posted = S.docs.filter((d) => d.status === 'posted');
  const straight = posted.filter((d) => d.postedBy.startsWith('Tự động')).length;
  const avgMs = done.length ? done.reduce((a, d) => a + d.ms, 0) / done.length : 0;
  const caught = S.docs.filter((d) => ['exception', 'blocked', 'returned', 'rejected'].includes(d.status) || d.note).length;
  const value = posted.reduce((a, d) => a + d.inv.fields.total.v, 0);
  const roi = S.roi || (S.roi = { n: 600, manual: 6, ai: 1, rate: 120000 });
  const hours = (roi.n * (roi.manual - roi.ai)) / 60;
  work.innerHTML = `<div class="work-head"><div><div class="small muted">Sổ & hiệu quả</div><h2>Kết quả xử lý chứng từ</h2></div></div>
    <div class="kpis kpi-6">
      <div class="kpi"><b>${done.length}</b><span>Chứng từ đã đọc</span></div>
      <div class="kpi"><b style="color:var(--ok)">${posted.length ? Math.round((straight / posted.length) * 100) : 0}%</b><span>Ghi sổ không cần chạm tay</span></div>
      <div class="kpi"><b>${avgMs.toLocaleString('vi-VN', { maximumFractionDigits: 1 })} ms</b><span>Máy xử lý / chứng từ</span></div>
      <div class="kpi"><b style="color:var(--danger)">${caught}</b><span>Sai lệch / trùng bị chặn</span></div>
      <div class="kpi"><b>${short(value)}</b><span>Giá trị đã ghi sổ (đ)</span></div>
      <div class="kpi"><b>${Object.keys(S.learned).length}</b><span>Quy tắc hạch toán học thêm</span></div>
    </div>
    <div class="grid-2" style="margin-top:14px">
      <div class="card-s"><b>Ước tính tiết kiệm</b><div class="form-grid" style="margin-top:8px">
        <label>Hóa đơn đầu vào / tháng<input type="number" data-roi="n" value="${roi.n}"></label>
        <label>Chi phí giờ công (đ)<input type="number" data-roi="rate" value="${roi.rate}" step="10000"></label>
        <label>Phút / hóa đơn hiện nay<input type="number" data-roi="manual" value="${roi.manual}" step="0.5"></label>
        <label>Phút / hóa đơn khi có AI<input type="number" data-roi="ai" value="${roi.ai}" step="0.5"></label></div>
        <div class="roi"><div><b>${Math.round(hours).toLocaleString('vi-VN')} giờ</b><span>tiết kiệm mỗi tháng</span></div><div><b>${short(hours * roi.rate * 12)} đ</b><span>mỗi năm</span></div><div><b>${(hours / 168).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}</b><span>nhân sự toàn thời gian</span></div></div>
        <p class="tiny muted">Ước tính theo số bạn nhập; chưa tính lợi ích từ việc chặn hóa đơn trùng, sai giá.</p></div>
      <div class="card-s"><b>Nhật ký gửi Odoo (mô phỏng)</b><ul class="list odoo-log">${S.log.slice(0, 12).map((l) => `<li><span class="dot" style="background:#8e5bd6"></span><div style="min-width:0"><div class="tiny muted">${l.at} · ✓ 200</div><code>${esc(l.model)}.${esc(l.method)}(${esc(JSON.stringify(l.args).slice(0, 140))}${JSON.stringify(l.args).length > 140 ? '…' : ''})</code></div></li>`).join('') || '<li class="small muted">Chưa có. Ghi sổ một hóa đơn để thấy lệnh gửi sang Odoo.</li>'}</ul></div>
    </div>
    <h3 style="margin-top:14px">Bút toán đã ghi sổ</h3>
    <div class="table-wrap"><table class="data-table"><thead><tr><th>Chứng từ</th><th>Nhà cung cấp</th><th>Ngày</th><th>Tài khoản Nợ</th><th class="num">Tổng</th><th>Ghi sổ bởi</th></tr></thead><tbody>
      ${posted.map((d) => `<tr class="clickable" data-doc="${d.id}"><td><b>${esc(d.entry.ref)}</b></td><td>${esc(d.entry.partner)}</td><td>${esc(d.entry.date)}</td><td>${[...new Set(d.entry.lines.filter((l) => l.debit).map((l) => l.acc))].join(', ')}</td><td class="num">${d.inv.fields.total.v.toLocaleString('vi-VN')}</td><td class="small">${esc(d.postedBy)}${d.edits ? ` · sửa ${d.edits}` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="small muted">Chưa có bút toán.</td></tr>'}</tbody></table></div>
    <div class="row gap-s" style="margin-top:10px"><button class="btn btn-ghost btn-sm" data-export ${posted.length ? '' : 'disabled'}>⬇ Xuất sổ nhật ký (CSV)</button></div>`;
}
$('p-books').innerHTML = `<p class="small muted">Bảng kết quả hiển thị ở khung bên phải: tỷ lệ tự động, sai lệch bị chặn, nhật ký Odoo và bảng tính tiết kiệm.</p><button class="btn btn-primary btn-sm" data-gobooks>Mở bảng kết quả</button>`;

// ---------- events ----------
async function loadSample(i, quick = false) {
  const s = SAMPLE_INVOICES[i];
  const d = addDoc({ file: s.file, kind: 'xml', text: invoiceXML(s) });
  await process(d, { quick });
}
async function runAll() {
  showTab('docs');
  S.batch = true;
  for (let i = 0; i < SAMPLE_INVOICES.length; i++) await loadSample(i, true);
  S.batch = false;
  S.view = 'books';
  renderBooks();
  renderInbox();
  toast(`Đã xử lý 6 hóa đơn mẫu: ${S.docs.filter((d) => d.status === 'posted').length} tự ghi sổ, ${S.docs.filter((d) => ['review', 'exception', 'blocked'].includes(d.status)).length} cần kế toán xem. Mở từng chứng từ ở Hộp chứng từ.`, 'ok', 6000);
}
document.addEventListener('click', async (e) => {
  const t = e.target;
  const sm = t.closest('[data-sample]');
  if (sm) return loadSample(Number(sm.dataset.sample));
  if (t.closest('#run-samples') || t.closest('[data-run]')) return runAll();
  if (t.closest('[data-pdfsample]')) {
    const res = await fetch(new URL(`../../samples/${PDF_SAMPLE.file}`, location.href));
    const blob = await res.blob();
    return process(addDoc({ file: PDF_SAMPLE.file, kind: 'pdf', blob }));
  }
  const dc = t.closest('[data-doc]');
  if (dc) {
    S.sel = Number(dc.dataset.doc);
    S.view = 'doc';
    showTab('docs');
    renderInbox();
    return renderWork();
  }
  if (t.closest('[data-goask]')) {
    showTab('ask');
    return $('question').focus();
  }
  if (t.closest('[data-gobooks]') || t.closest('.tabs [data-tab="books"]')) {
    S.view = 'books';
    return renderBooks();
  }
  const q = t.closest('[data-q]');
  if (q) return ask(q.dataset.q);
  const sh = t.closest('[data-show]');
  if (sh) {
    e.preventDefault();
    S.answer = S.chat[Number(sh.dataset.show)];
    S.view = 'answer';
    return renderAnswer();
  }
  const d = S.docs.find((x) => x.id === S.sel);
  if (t.closest('[data-raw]') && d) {
    d.showRaw = !d.showRaw;
    return renderWork();
  }
  const act = t.closest('[data-act]');
  if (act && d) {
    const a = act.dataset.act;
    if (a === 'post') post(d);
    if (a === 'approve') {
      const note = $('ex-note').value.trim();
      if (note.length < 8) return toast('Nhập lý do duyệt ngoại lệ (ít nhất vài từ) để lưu vết kiểm toán.', 'warn');
      post(d, 'Kế toán trưởng (duyệt ngoại lệ)', note);
    }
    if (a === 'return') {
      d.status = 'returned';
      odoo('mail.message', 'message_post', { model: 'purchase.order', res_id: d.inv.po?.name, subject: `Đề nghị xuất hóa đơn điều chỉnh ${d.entry.ref}`, body: d.inv.match.filter((m) => m.status === 'fail').map((m) => `${m.line.name}: ${m.note}`).join('; ') });
      toast('Đã gửi NCC đề nghị điều chỉnh, gắn vào PO (mô phỏng).', 'ok');
      renderInbox();
      renderWork();
    }
    if (a === 'reject') {
      d.status = 'rejected';
      toast('Đã từ chối chứng từ trùng.', 'ok');
      renderInbox();
      renderWork();
    }
  }
  if (t.closest('[data-action]') && S.answer?.r.action) {
    const A = S.answer.r.action;
    const model = { rfq: 'purchase.order', dunning: 'mail.mail', payrun: 'account.batch.payment' }[A.kind];
    odoo(model, 'create', { draft: true, items: A.items.map(([n, v]) => ({ name: n, value: v })) });
    toast(`${A.label}: đã tạo bản nháp trong Odoo (mô phỏng), chờ người duyệt.`, 'ok', 4500);
  }
  if (t.closest('[data-csv]') && S.answer) {
    const { r } = S.answer;
    const cell = (v) => (/[",;\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
    downloadBlob(`﻿${[r.cols, ...r.rows].map((row) => row.map(cell).join(',')).join('\n')}`, 'tro-ly-so-lieu.csv', 'text/csv;charset=utf-8');
  }
  if (t.closest('[data-export]')) {
    const rows = [['so_ct', 'ngay', 'doi_tac', 'tai_khoan', 'dien_giai', 'no', 'co']];
    for (const x of S.docs.filter((y) => y.status === 'posted')) for (const l of x.entry.lines) rows.push([x.entry.ref, x.entry.date, x.entry.partner, l.acc, l.label.slice(0, 80), l.debit, l.credit]);
    const cell = (v) => (/[",;\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
    downloadBlob(`﻿${rows.map((r) => r.map(cell).join(',')).join('\n')}`, 'so-nhat-ky.csv', 'text/csv;charset=utf-8');
  }
});
work.addEventListener('change', (e) => {
  const d = S.docs.find((x) => x.id === S.sel);
  const acc = e.target.closest('[data-acc]');
  if (acc && d) {
    const l = d.entry.lines[Number(acc.dataset.acc)];
    l.acc = Number(acc.value);
    l.changed = true;
    l.remember = true;
    l.conf = 1;
    l.why = 'Kế toán chọn';
    renderWork();
  }
  const rem = e.target.closest('[data-rem]');
  if (rem && d) d.entry.lines[Number(rem.dataset.rem)].remember = rem.checked;
  const r = e.target.closest('[data-roi]');
  if (r) {
    S.roi[r.dataset.roi] = Math.max(0, Number(r.value) || 0);
    renderBooks();
  }
});
work.addEventListener('mouseover', (e) => {
  const f = e.target.closest('[data-f]')?.dataset.f;
  work.querySelectorAll('.hl').forEach((x) => x.classList.remove('hl'));
  if (f) work.querySelectorAll(`[data-f="${f}"]`).forEach((x) => x.classList.add('hl'));
});
$('ask').addEventListener('submit', (e) => {
  e.preventDefault();
  const q = $('question').value.trim();
  if (q) ask(q);
  $('question').value = '';
});
$('auto-post').addEventListener('change', (e) => (S.autoPost = e.target.checked));
document.querySelectorAll('.tabs [data-tab]').forEach((b) =>
  b.addEventListener('click', () => {
    if (b.dataset.tab === 'ask' && S.answer) {
      S.view = 'answer';
      renderAnswer();
    }
    if (b.dataset.tab === 'docs' && S.view !== 'doc') {
      S.view = S.sel ? 'doc' : 'welcome';
      renderWork();
    }
  }),
);
const drop = $('drop');
const onFiles = async (files) => {
  for (const f of files) {
    const kind = /\.xml$/i.test(f.name) ? 'xml' : /\.pdf$/i.test(f.name) ? 'pdf' : f.type.startsWith('image/') ? 'img' : null;
    if (!kind) {
      toast(`${f.name}: chỉ nhận XML, PDF hoặc ảnh.`, 'warn');
      continue;
    }
    if (f.size > 15e6) {
      toast(`${f.name}: file quá 15 MB.`, 'warn');
      continue;
    }
    const d = addDoc({ file: f.name, kind, text: kind === 'xml' ? await f.text() : '', blob: f });
    await process(d);
  }
};
$('file').addEventListener('change', (e) => onFiles([...e.target.files]));
drop.addEventListener('dragover', (e) => {
  e.preventDefault();
  drop.classList.add('over');
});
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => {
  e.preventDefault();
  drop.classList.remove('over');
  onFiles([...e.dataTransfer.files]);
});
renderWelcome();
