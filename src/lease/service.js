// Leasing Twin, after the signature. Landlord: the operations tab (viewings, contracts, handover, invoices, meters,
// repairs, services, messages, log). Tenant: "Của tôi", everything about the space they rent.
// What happens to the data is in desk.js; this file draws it and passes clicks on.
import { esc, fmt, toast, downloadBlob, lockedButton } from '../shared/layout.js';
import { leaseEnd, monthOf, monthText, monthsLeft, rentOf } from './finance.js';
import { openDialog, dialogHead, big } from './money.js';
import { CHECKLIST, INV_STATE, PACK_STATE, RIGHTS, SERVICES, BUNDLES, STAFF, TICKET, VISIT_STATE, contractHtml, csv, dayText, addDays, invoiceHtml, invoiceState, invoicesCsv, may, paidOf, serviceById, servicePrice, visitIcs } from './desk.js';
import { USES, useOf } from './towers.js';
import { partnerById } from './store.js';

const HTML = 'text/html;charset=utf-8';
const SECTIONS = [
  ['today', 'Hôm nay'],
  ['visits', 'Lịch xem'],
  ['contracts', 'Hợp đồng, cọc'],
  ['hand', 'Bàn giao'],
  ['bills', 'Hóa đơn'],
  ['meters', 'Điện nước'],
  ['fix', 'Sự cố'],
  ['serv', 'Dịch vụ'],
  ['rooms', 'Phòng, chỗ ngồi'],
  ['log', 'Tin nhắn, nhật ký'],
];
const chip = (text, tone = '') => `<span class="tag ${tone}">${text}</span>`;
const INV_TONE = { paid: 'ok', due: '', part: 'warn', overdue: 'bad' };
const clockText = (ts) => new Date(ts).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' });

// app: { state, L, money, desk(), refresh, unitsChanged, selectUnit, session, openBooking, openPackage, floorsBy(ids) }
export function createServiceUI(app) {
  const { state, L } = app;
  const O = { tab: 'today', staff: app.session.get('staff') || 'manager', inv: 'overdue', more: 12, sure: null, meter: '' };
  const unitOf = (id) => state.units.get(id);
  const unitLink = (id) => (id ? `<a href="#" data-unit="${esc(id)}"><b>${esc(id)}</b></a>` : '');
  const brand = () => state.store.settings().brandName;
  const staff = () => O.staff;
  const btn = (act, text, attrs = '', right = '', main = false) => {
    const ok = !right || may(app.desk().actor, right);
    return `<button class="btn ${main ? 'btn-primary' : 'btn-ghost'} btn-sm" data-s="${act}" ${attrs} ${ok ? '' : `disabled title="Vai này không có quyền: ${RIGHTS[right.split('-')[0]]}"`}>${text}</button>`;
  };
  const done = (r, ok = 'Đã lưu.') => {
    if (!r.ok) {
      if (r.text) toast(r.text, 'warn', 5500);
      return false;
    }
    if (ok) toast(ok, 'ok');
    r.patches ? app.unitsChanged() : app.refresh();
    return true;
  };

  // ================================================================ landlord
  function renderOps(host) {
    const D = app.desk();
    const A = D.agenda();
    const badge = { visits: A.asks.length, contracts: A.packs.length, hand: A.handovers.length + D.toHandover().length, bills: A.overdue.length, meters: A.unread.length, fix: A.tickets.length };
    host.innerHTML = `
      <div class="notice small">Vận hành tòa nhà sau khi cho thuê. Dữ liệu ban đầu là <b>mô phỏng</b> và nằm trên trình duyệt này; <b>không có tin nhắn hay hóa đơn nào được gửi đi thật</b>.</div>
      <div class="block row between gap-s"><label class="small staff-sel">Đang đăng nhập với vai (mô phỏng)<select data-staff>${STAFF.map((s) => `<option value="${s.id}" ${s.id === O.staff ? 'selected' : ''}>${s.name}</option>`).join('')}</select></label></div>
      <div class="block chips" role="group" aria-label="Mục vận hành">${SECTIONS.map(([k, t]) => `<button data-s="tab" data-k="${k}" aria-pressed="${O.tab === k}">${t}${badge[k] ? ` <i>${badge[k]}</i>` : ''}</button>`).join('')}</div>
      ${{ today, visits, contracts, hand, bills, meters, fix, serv, rooms, log }[O.tab](D, A)}`;
    host.querySelector('[data-staff]').onchange = (e) => {
      O.staff = e.target.value;
      app.session.set('staff', O.staff);
      app.refresh();
    };
    if (O.tab === 'today') host.append(lockedStack());
    host.querySelector('[data-mfile]')?.addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      if (file.size > 2e6) return toast('File quá lớn.', 'warn');
      const r = D.importMeters(await file.text());
      toast(`Đã ghi ${r.done.length} ô${r.errors.length ? `, ${r.errors.length} dòng lỗi. ${r.errors[0]}` : ''}.`, r.errors.length ? 'warn' : 'ok', 7000);
      app.refresh();
    });
    host.querySelector('[data-mfind]')?.addEventListener('change', (e) => {
      O.meter = e.target.value;
      app.refresh();
    });
  }
  function lockedStack() {
    const d = document.createElement('div');
    d.className = 'block locked-stack';
    d.innerHTML = '<h3 class="small muted" style="margin:14px 0 4px">CÓ TRONG PoC / TRIỂN KHAI</h3>';
    d.append(
      lockedButton('Đăng nhập, phân quyền trên máy chủ, nhiều người dùng cùng lúc', { solution: 'lease' }),
      lockedButton('Gửi thật qua Zalo OA, e-mail, SMS', { solution: 'lease' }),
      lockedButton('Hóa đơn điện tử, đối soát ngân hàng, kế toán', { solution: 'lease', tier: 'enterprise' }),
      lockedButton('Nối công tơ thông minh, thẻ ra vào, phần mềm quản lý tòa nhà (BMS)', { solution: 'lease', tier: 'enterprise' }),
    );
    return d;
  }

  function today(D, A) {
    const s = D.serviceIncome();
    const f = D.flexIncome();
    const T = D.ticketStats();
    const park = D.parking();
    const line = (n, text, tab, tone = '') => (n ? `<button class="agenda" data-s="tab" data-k="${tab}"><b class="${tone}">${n}</b><span>${text}</span><span aria-hidden="true">→</span></button>` : '');
    const work = [
      line(A.visits.length, `lịch xem hôm nay, ${A.asks.length} lịch chờ xác nhận`, 'visits'),
      line(A.late.length, 'phiếu sự cố quá hạn xử lý', 'fix', 'bad-t'),
      line(A.tickets.length - A.late.length, 'phiếu sự cố đang mở, còn trong hạn', 'fix'),
      line(A.notes.length, 'khách báo đã chuyển khoản, chờ kế toán đối chiếu', 'bills'),
      line(A.overdue.length, `hóa đơn quá hạn, tổng ${big(A.debt)}`, 'bills', 'bad-t'),
      line(A.packs.length, 'đề nghị thuê nhiều tầng chờ duyệt', 'contracts'),
      line(A.handovers.length + D.toHandover().length, 'ô cần bàn giao', 'hand'),
      line(A.deposits.length, 'hợp đồng chưa đủ tiền cọc', 'contracts'),
      line(A.unread.length, 'ô chưa ghi chỉ số điện nước tháng này', 'meters'),
    ].join('');
    const rent = D.revenueByUse();
    const max = Math.max(...rent.map((r) => r.rent), 1);
    const flex = f.seats + f.rooms;
    return `<div class="block"><h3>Việc hôm nay</h3><div class="agenda-list">${work || '<p class="small muted">Không có việc chờ.</p>'}</div></div>
      <div class="block kpis"><div class="kpi"><b>${big(s.total)}</b><span>Doanh thu dịch vụ thêm mỗi tháng · ${s.clients}/${s.of} khách dùng</span></div>
        ${flex ? `<div class="kpi"><b>${big(flex)}</b><span>Chỗ ngồi và phòng theo giờ, tháng này</span></div>` : ''}
        <div class="kpi"><b>${T.onTime == null ? '—' : `${fmt(T.onTime * 100)}%`}</b><span>Sự cố xử lý đúng hạn${T.stars ? ` · khách chấm ${fmt(T.stars, 1)}/5` : ''}</span></div>
        <div class="kpi"><b>${fmt(park.used)}/${fmt(park.cars)}</b><span>Ô tô khách đăng ký / chỗ trong hầm${park.used > park.cars ? ` · <b class="warn-t">${fmt(park.used - park.cars)} xe phải gửi bãi ngoài</b>` : ''}</span></div></div>
      <div class="block card-s"><b>Tiền thuê theo công năng</b>${rent
        .map((r) => `<div class="use-row"><span><i class="use-dot" style="background:${USES[r.use].color}"></i>${r.name}</span><div class="opt-bar"><i style="width:${((r.rent / max) * 100).toFixed(1)}%;background:${USES[r.use].color}"></i></div><b>${big(r.rent)}</b><span class="small muted">${r.leased}/${r.units} ô · lấp ${fmt((r.leasedArea / r.area) * 100)}% diện tích</span></div>`)
        .join('')}</div>`;
  }

  function visits(D) {
    const T = D.today();
    const L1 = D.visits().filter((v) => v.day >= addDays(T, -2));
    const days = [...new Set(L1.map((v) => v.day))];
    const names = { [T]: 'Hôm nay', [addDays(T, 1)]: 'Ngày mai', [addDays(T, -1)]: 'Hôm qua' };
    return `<div class="block"><div class="row between"><h3 style="margin:0">Lịch xem mặt bằng</h3></div><p class="small muted">Mỗi lượt 45 phút, tối đa hai nhóm cùng giờ, nghỉ Chủ nhật. Khách chọn giờ trên trang của ô, bấm xác nhận thì tin báo vào hộp thư gửi (mô phỏng).</p></div>
      ${days
        .map(
          (d) => `<div class="block"><b class="small">${names[d] ? `${names[d]}, ` : ''}${dayText(d)}</b>${L1.filter((v) => v.day === d)
            .map(
              (v) => `<div class="item"><div class="row between gap-s"><span><b>${v.time}</b> · ${unitLink(v.unit)}</span>${chip(VISIT_STATE[v.status], { ask: 'warn', ok: 'ok', no: 'mute', done: '' }[v.status])}</div>
            <span class="small">${esc(v.name)}${v.people ? ` · ${v.people} người` : ''}${v.phone ? ` · ${esc(v.phone)}` : ''}${v.partner ? ` · qua ${esc(partnerById(v.partner)?.name || v.partner)}` : ''}</span>
            <div class="row gap-s wrap">${v.status === 'ask' ? btn('v-ok', 'Xác nhận', `data-id="${v.id}"`, 'visit', true) : ''}${v.status === 'ok' ? btn('v-done', 'Đã xem xong', `data-id="${v.id}"`, 'visit', true) : ''}${['ask', 'ok'].includes(v.status) ? btn('v-move', 'Đổi giờ', `data-id="${v.id}"`, 'visit') + btn('v-no', 'Hủy', `data-id="${v.id}"`, 'visit') : ''}${v.status !== 'no' ? btn('v-ics', '📅 Lưu vào lịch', `data-id="${v.id}"`) : ''}</div></div>`,
            )
            .join('')}</div>`,
        )
        .join('') || '<p class="small muted">Chưa có lịch xem.</p>'}`;
  }

  function packCard(x, D) {
    const rest = x.units.filter((i) => !x.signed.includes(i.unit));
    return `<div class="item"><div class="row between gap-s"><b>${esc(x.client)}</b>${chip(PACK_STATE[x.status], { ask: 'warn', ok: 'ok', signed: 'ok', no: 'mute' }[x.status])}</div>
      <span class="small">${fmt(x.area)} m², ${x.units.length} ô, ${app.floorsBy(x.units.map((i) => i.unit))} · ${x.months} tháng từ ${monthText(x.start)} · giảm ${x.off}%${x.naming ? ' · có quyền đặt tên' : ''}</span>
      <span class="small"><b>${big(x.monthly)}</b>/tháng khi nhận đủ · cả kỳ ${big(x.sum)}</span>
      ${x.status === 'signed' && rest.length ? `<span class="small warn-t">Còn ${rest.length} ô bàn giao đợt sau, sớm nhất ${monthText(Math.min(...rest.map((i) => i.from)))}</span>` : ''}
      <div class="row gap-s wrap">${x.status === 'ask' ? btn('p-ok', 'Duyệt và giữ chỗ', `data-id="${x.id}"`, 'package', true) + btn('p-no', 'Từ chối', `data-id="${x.id}"`, 'package') : ''}${x.status === 'ok' ? btn('p-sign', 'Ký hợp đồng gói', `data-id="${x.id}"`, 'package', true) + btn('p-no', 'Hủy giữ chỗ', `data-id="${x.id}"`, 'package') : ''}${x.status === 'signed' && rest.length ? btn('p-next', 'Bàn giao đợt tiếp', `data-id="${x.id}"`, 'package') : ''}</div></div>`;
  }
  function contracts(D) {
    const C = D.contracts().sort((a, b) => b.due - b.paid - (a.due - a.paid) || b.lease.start - a.lease.start);
    const owe = C.filter((c) => c.paid < c.due);
    const held = C.reduce((s, c) => s + c.paid, 0);
    const com = D.commissions();
    const owed = com.filter((x) => !x.paid);
    return `<div class="block"><div class="row between gap-s"><h3 style="margin:0">Gói nhiều tầng</h3><button class="btn btn-ghost btn-sm" data-x="pack">＋ Lập gói</button></div>${D.packages().map((x) => packCard(x, D)).join('') || '<p class="small muted">Chưa có đề nghị. Khách gửi từ nút “Thuê nhiều tầng” ở tab Tòa nhà.</p>'}</div>
      <div class="block kpis"><div class="kpi"><b>${big(held)}</b><span>Tiền cọc đang giữ (khoản phải trả lại khách)</span></div><div class="kpi${owe.length ? ' loss' : ''}"><b>${big(owe.reduce((s, c) => s + c.due - c.paid, 0))}</b><span>Cọc còn thiếu · ${owe.length} hợp đồng</span></div></div>
      <div class="block"><h3>Hợp đồng (${C.length})</h3>${C.slice(0, O.more)
        .map(
          (c) => `<div class="item"><div class="row between gap-s"><span>${unitLink(c.unit)} <span class="small muted">${esc(c.no)}</span></span>${c.paid < c.due ? chip('Thiếu cọc', 'warn') : chip('Đủ cọc', 'ok')}</div>
          <span class="small">${esc(c.tenant)} · ${monthText(c.lease.start)} – ${monthText(leaseEnd(c.lease))}</span><span class="small">Cọc ${big(c.paid)} / ${big(c.due)}</span>
          <div class="row gap-s wrap">${btn('c-doc', '📄 Hợp đồng mẫu', `data-id="${esc(c.unit)}"`, 'contract')}${c.paid < c.due ? btn('c-pay', 'Ghi nhận cọc', `data-id="${esc(c.unit)}"`, 'deposit', true) : ''}</div></div>`,
        )
        .join('')}${C.length > O.more ? btn('more', `Xem thêm ${C.length - O.more} hợp đồng`) : ''}</div>
      <div class="block"><h3>Hoa hồng môi giới</h3><p class="small muted">Tính theo ${fmt(state.store.settings().commission, 1)} tháng tiền thuê (đổi ở tab Khách và giá). Chưa chi: <b>${big(owed.reduce((s, x) => s + x.amount, 0))}</b>.</p>${com.map((x) => `<div class="item row between gap-s"><span>${unitLink(x.unit)} · ${esc(partnerById(x.partner)?.name || x.partner)}<br><span class="small">${big(x.amount)}${x.sim ? ' · mô phỏng' : ''}</span></span>${x.paid ? chip('Đã chi', 'ok') : btn('com', 'Đánh dấu đã chi', `data-id="${esc(x.key)}"`, 'commission')}</div>`).join('') || '<p class="small muted">Chưa có thương vụ qua môi giới.</p>'}</div>`;
  }

  function handItem(h, D, side) {
    const lock = h.status === 'done';
    const ok = may(D.actor, 'handover');
    return `<div class="item"><div class="row between gap-s"><span>Ô ${unitLink(h.unit)} <span class="small muted">${esc(unitOf(h.unit)?.tenant || '')}</span></span>${chip(lock ? 'Đã bàn giao' : 'Đang kiểm tra', lock ? 'ok' : 'warn')}</div>
      ${lock ? `<span class="small">${h.items.filter((x) => x).length}/${CHECKLIST.length} mục đạt${h.items.includes(false) ? ', mục chưa đạt đã chuyển thành phiếu sửa' : ''}. Hai bên đã ký.</span>` : `<ul class="check">${CHECKLIST.map((t, i) => `<li><span class="small">${t}</span><span class="seg"><button data-s="h-set" data-id="${h.id}" data-i="${i}" data-v="1" aria-pressed="${h.items[i] === true}" ${ok ? '' : 'disabled'} aria-label="Đạt: ${t}">Đạt</button><button data-s="h-set" data-id="${h.id}" data-i="${i}" data-v="0" aria-pressed="${h.items[i] === false}" ${ok ? '' : 'disabled'} aria-label="Chưa đạt: ${t}">Chưa</button></span></li>`).join('')}</ul>
      <div class="row gap-s wrap">${side === 'owner' ? (h.owner ? chip('Ban quản lý đã ký', 'ok') : btn('h-own', 'Ban quản lý ký', `data-id="${h.id}"`, 'handover', true)) : ''}${h.tenant ? chip('Khách đã ký', 'ok') : side === 'tenant' ? btn('h-ten', 'Tôi xác nhận nhận mặt bằng', `data-id="${h.id}"`, 'handover-sign', true) : chip('Chờ khách ký ở “Của tôi”')}</div>`}</div>`;
  }
  function hand(D) {
    const wait = D.toHandover();
    return `<div class="block"><h3>Biên bản bàn giao</h3><p class="small muted">Kiểm từng mục cùng khách. Đủ các mục mới ký được; mục chưa đạt tự thành phiếu sửa.</p>
      ${wait.map((c) => `<div class="item row between gap-s"><span>Ô ${unitLink(c.unit)}<br><span class="small">${esc(c.tenant)}, nhận từ ${monthText(c.lease.start)}</span></span>${btn('h-new', 'Lập biên bản', `data-id="${esc(c.unit)}"`, 'handover', true)}</div>`).join('')}
      ${D.handovers().map((h) => handItem(h, D, 'owner')).join('') || (wait.length ? '' : '<p class="small muted">Chưa có.</p>')}</div>`;
  }

  function bills(D) {
    const T = D.today();
    const all = D.invoices();
    const n = (k) => all.filter((x) => invoiceState(x, T) === k).length;
    const list = O.inv === 'note' ? all.filter((x) => x.note && paidOf(x) < x.total) : O.inv ? D.invoices({ state: O.inv }) : all;
    const g = D.aging();
    const notes = all.filter((x) => x.note && paidOf(x) < x.total).length;
    const m = monthOf();
    const parts = [['Chưa tới hạn', g.due, 'var(--c-signed)'], ['Quá hạn tới 30 ngày', g.d30, '#eda100'], ['31 đến 60 ngày', g.d60, '#e8743b'], ['Trên 60 ngày', g.more, 'var(--c-gap)']].filter((p) => p[1]);
    return `<div class="block"><div class="row between gap-s wrap"><h3 style="margin:0">Hóa đơn và công nợ</h3>${btn('i-make', `Lập hóa đơn tháng ${monthText(m)}`, '', 'invoice', true)}</div>
        <p class="small muted">Cộng tiền thuê, phí dịch vụ, gửi xe, điện nước theo chỉ số, dịch vụ thêm và phòng đã đặt. Chỉ là thông báo thu phí mô phỏng, không phải hóa đơn điện tử.</p>
        ${parts.length ? `<div class="exp-bar">${parts.map((p) => `<i style="flex-grow:${p[1]};background:${p[2]}" title="${p[0]}: ${big(p[1])}"></i>`).join('')}</div>${parts.map((p) => `<div class="exp-row small"><i style="background:${p[2]}"></i><span>${p[0]}</span><b>${big(p[1])}</b></div>`).join('')}` : '<p class="small">Không còn công nợ.</p>'}</div>
      <div class="block row gap-s wrap"><select data-ifilter style="width:auto">${[['overdue', `Quá hạn (${n('overdue')})`], ['note', `Khách báo đã trả (${notes})`], ['due', `Chưa tới hạn (${n('due')})`], ['part', `Thu một phần (${n('part')})`], ['paid', `Đã thu (${n('paid')})`], ['', `Tất cả (${all.length})`]].map(([k, t]) => `<option value="${k}" ${k === O.inv ? 'selected' : ''}>${t}</option>`).join('')}</select>${btn('i-remind', 'Nhắc các hóa đơn quá hạn', '', 'invoice')}${btn('i-csv', '⬇ Xuất Excel')}</div>
      <div class="block">${list
        .slice(0, O.more)
        .map((x) => {
          const st = invoiceState(x, T);
          return `<div class="item"><div class="row between gap-s"><span>${unitLink(x.unit)} <span class="small muted">${esc(x.id)}</span></span>${chip(INV_STATE[st], INV_TONE[st])}</div><span class="small">${esc(unitOf(x.unit)?.tenant || '')}</span><span class="small"><b>${fmt(x.total)} đ</b>${paidOf(x) && st !== 'paid' ? `, còn ${fmt(x.total - paidOf(x))} đ` : ''} · hạn ${dayText(x.due)}${x.reminded ? ' · đã nhắc' : ''}${x.note ? ' · <span class="warn-t">khách báo đã chuyển</span>' : ''}</span>
          <div class="row gap-s wrap">${btn('i-doc', 'Xem', `data-id="${esc(x.id)}"`)}${st === 'paid' ? '' : btn('i-pay', 'Ghi nhận đã thu', `data-id="${esc(x.id)}"`, 'invoice', true)}</div></div>`;
        })
        .join('') || '<p class="small muted">Không có hóa đơn nào.</p>'}${list.length > O.more ? btn('more', `Xem thêm ${list.length - O.more}`) : ''}</div>`;
  }

  function meters(D) {
    const wait = D.unread();
    const u = unitOf(O.meter) && D.meter(O.meter) ? unitOf(O.meter) : wait[0];
    const cur = u && D.meter(u.id);
    const base = cur && (cur.m === monthOf() ? { p: cur.p[0], w: cur.w[0] } : { p: cur.p[1], w: cur.w[1] });
    const ids = [...state.units.values()].filter((x) => x.status === 'leased');
    return `<div class="block"><h3>Chỉ số điện nước tháng ${monthText(monthOf())}</h3><p class="small muted">Đã ghi ${ids.length - wait.length}/${ids.length} ô. Chỉ số lùi bị chặn, tăng bất thường được hỏi lại.</p>
      ${
        u
          ? `<form class="item" data-form="meter"><label class="small">Ô<select data-mfind>${ids.map((x) => `<option ${x.id === u.id ? 'selected' : ''}>${esc(x.id)}</option>`).join('')}</select></label>
        <span class="small">${esc(u.tenant || '')} · kỳ trước: điện <b>${fmt(base?.p ?? 0)}</b>, nước <b>${fmt(base?.w ?? 0)}</b></span>
        <div class="grid-2"><label class="small">Điện (kWh)<input name="power" type="number" min="0" required value="${cur?.m === monthOf() ? cur.p[1] : ''}"></label><label class="small">Nước (m³)<input name="water" type="number" min="0" required value="${cur?.m === monthOf() ? cur.w[1] : ''}"></label></div>
        <button class="btn btn-primary btn-sm" ${may(D.actor, 'meter') ? '' : 'disabled title="Vai này không có quyền"'}>Lưu và sang ô kế</button></form>`
          : '<p class="small">Tháng này đã ghi đủ.</p>'
      }</div>
      <div class="block card-s"><b>Nhập từ file</b><p class="small muted" style="margin:4px 0 8px">Mỗi dòng: ô, điện, nước. Tải file mẫu có sẵn danh sách ô, điền rồi nạp lại.</p><div class="row gap-s wrap">${btn('m-tpl', '⬇ File mẫu')}<label class="btn btn-ghost btn-sm ${may(D.actor, 'meter') ? '' : 'off'}">⬆ Nạp file CSV<input type="file" accept=".csv,.txt" data-mfile class="vh" ${may(D.actor, 'meter') ? '' : 'disabled'}></label></div></div>`;
  }

  function ticketItem(t, D, side) {
    const late = D.late(t);
    return `<div class="item"><div class="row between gap-s"><span>${side === 'owner' ? `${unitLink(t.unit)} · ` : ''}${TICKET.kinds[t.kind]}</span>${chip(late ? 'Quá hạn' : TICKET.status[t.status], late ? 'bad' : { new: 'warn', doing: '', done: 'ok' }[t.status])}</div>
      <b class="small">${esc(t.text)}</b><span class="small muted">${TICKET.level[t.level].name} · báo lúc ${clockText(t.ts)} · ${t.status === 'done' ? `xong lúc ${clockText(t.closed)}` : `hạn ${clockText(t.due)}`}${t.by ? ` · ${esc(t.by)}` : ''}${t.stars ? ` · ${'★'.repeat(t.stars)}` : ''}</span>
      ${side === 'owner' && t.status !== 'done' ? `<div class="row gap-s wrap">${t.status === 'new' ? btn('t-do', 'Nhận xử lý', `data-id="${t.id}"`, 'ticket', true) : ''}${btn('t-done', 'Đã xong', `data-id="${t.id}"`, 'ticket', t.status === 'doing')}</div>` : ''}
      ${side === 'tenant' && t.status === 'done' && !t.stars ? `<div class="row gap-s">${L('Đánh giá', 'Rate')}: ${[1, 2, 3, 4, 5].map((n) => `<button class="star" data-s="t-rate" data-id="${t.id}" data-v="${n}" aria-label="${n}/5">☆</button>`).join('')}</div>` : ''}</div>`;
  }
  function fix(D) {
    const T = D.tickets();
    const by = {};
    T.forEach((t) => (by[t.kind] = (by[t.kind] || 0) + 1));
    return `<div class="block"><h3>Phiếu sự cố</h3><p class="small muted">Hạn xử lý: khẩn 4 giờ, bình thường 24 giờ, không gấp 72 giờ. Hay gặp: ${Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, n]) => `${TICKET.kinds[k].toLowerCase()} (${n})`).join(', ') || 'chưa có'}.</p>${T.slice(0, O.more).map((t) => ticketItem(t, D, 'owner')).join('') || '<p class="small muted">Chưa có phiếu.</p>'}${T.length > O.more ? btn('more', `Xem thêm ${T.length - O.more}`) : ''}</div>`;
  }

  function serv(D) {
    const s = D.serviceIncome();
    const rows = [...SERVICES, ...BUNDLES].map((x) => ({ x, v: s.by[x.id] || 0, n: D.subs().filter((q) => q.service === x.id).length })).sort((a, b) => b.v - a.v);
    const max = Math.max(...rows.map((r) => r.v), 1);
    // who could take more: leased units without any service, largest first
    const none = [...state.units.values()].filter((u) => u.status === 'leased' && !D.subs(u.id).length).sort((a, b) => b.area - a.area).slice(0, 5);
    const offer = (u) => BUNDLES.find((b) => b.uses.includes(useOf(u))) || SERVICES.find((q) => q.uses.includes(useOf(u)));
    return `<div class="block"><h3>Doanh thu dịch vụ thêm: ${big(s.total)}/tháng</h3><p class="small muted">${s.clients}/${s.of} khách đang dùng. Khách tự đăng ký ở “Của tôi”, tiền vào hóa đơn kỳ tới.</p>${rows
      .filter((r) => r.n)
      .map((r) => `<div class="use-row"><span>${esc(r.x.name)}</span><div class="opt-bar"><i style="width:${((r.v / max) * 100).toFixed(1)}%"></i></div><b>${big(r.v)}</b><span class="small muted">${r.n} khách</span></div>`)
      .join('') || '<p class="small muted">Chưa có ai đăng ký.</p>'}</div>
      <div class="block"><h3>Nên chào thêm</h3><p class="small muted">Khách thuê lớn nhất chưa dùng dịch vụ nào.</p>${none
        .map((u) => {
          const o = offer(u);
          return `<div class="item row between gap-s"><span>${unitLink(u.id)} · ${fmt(u.area)} m²<br><span class="small">${esc(o.name)}: ${big(servicePrice(o.id, u))}/tháng</span></span>${btn('s-add', 'Khách đồng ý, thêm', `data-id="${esc(u.id)}" data-v="${o.id}"`, 'service')}</div>`;
        })
        .join('') || '<p class="small muted">Mọi khách đều đã có dịch vụ.</p>'}</div>`;
  }

  function rooms(D) {
    const R = D.resources;
    const T = D.today();
    if (!R.rooms.length && !R.zones.length) return '<div class="block notice small">Tòa này không có phòng họp dùng chung hay khu chỗ ngồi. Mở <b>Tổ hợp M1</b> hoặc <b>Tòa F3</b> ở tab Các tòa để xem.</div>';
    const name = (id) => R.rooms.find((r) => r.id === id)?.name || id;
    const next = D.bookings().filter((b) => b.day >= T).slice(0, O.more);
    return `${R.zones.length ? `<div class="block"><h3>Chỗ ngồi linh hoạt</h3>${R.zones
      .map((z) => {
        const free = D.seatsFree(z.id, T);
        return `<div class="use-row"><span>${esc(z.name)}</span><div class="opt-bar"><i style="width:${(((z.total - free) / z.total) * 100).toFixed(1)}%"></i></div><b>${z.total - free}/${z.total}</b><span class="small muted">hôm nay</span></div>`;
      })
      .join('')}${D.seats().filter((s) => s.kind === 'month' || s.day >= T).map((s) => `<div class="item row between gap-s"><span class="small"><b>${s.n} chỗ</b> · ${esc(s.name)}<br>${s.kind === 'month' ? `theo tháng, từ ${dayText(s.day)}` : `ngày ${dayText(s.day)}`}</span>${btn('c-end', 'Kết thúc', `data-id="${s.id}"`, 'booking')}</div>`).join('')}</div>` : ''}
      <div class="block"><div class="row between gap-s"><h3 style="margin:0">Phòng đã đặt</h3><button class="btn btn-ghost btn-sm" data-x="book">＋ Đặt giúp khách</button></div>${next.map((b) => `<div class="item row between gap-s"><span class="small"><b>${dayText(b.day)}, ${b.from}:00 – ${b.to}:00</b><br>${esc(name(b.res))} · ${esc(b.name)} · ${fmt(b.cost)} đ</span>${btn('b-del', 'Hủy', `data-id="${b.id}"`, 'booking')}</div>`).join('') || '<p class="small muted">Chưa có.</p>'}</div>`;
  }

  function log(D) {
    return `<div class="block"><h3>Tin nhắn đã soạn</h3><p class="small muted">Bản demo chỉ soạn, <b>không gửi đi</b>. Bản thật gửi qua Zalo OA hoặc e-mail của tòa nhà.</p>${D.outbox().slice(0, O.more).map((m) => `<div class="item"><div class="row between gap-s"><span class="small"><b>${esc(m.to || '')}</b></span>${chip(`${esc(m.channel)} · chưa gửi`)}</div><span class="small">${esc(m.text)}</span></div>`).join('') || '<p class="small muted">Chưa có tin nào.</p>'}</div>
      <div class="block"><h3>Nhật ký thay đổi</h3>${D.log().slice(0, O.more * 2).map((x) => `<div class="log-row small"><span class="muted">${clockText(x.ts)}</span><span><b>${esc(x.who)}</b>${x.unit ? ` · ${unitLink(x.unit)}` : ''}<br>${esc(x.text)}</span></div>`).join('')}</div>
      <div class="block card-s"><b>Quyền theo vai</b><div class="map-table"><table class="data-table rights"><thead><tr><th></th>${STAFF.map((s) => `<th>${s.name}</th>`).join('')}</tr></thead><tbody>${Object.entries(RIGHTS).map(([k, t]) => `<tr><td>${t}</td>${STAFF.map((s) => `<td>${may(s.id, k) ? '✓' : '–'}</td>`).join('')}</tr>`).join('')}</tbody></table></div></div>`;
  }

  // ================================================================ tenant: "Của tôi"
  const homeUnit = () => {
    const all = [...state.units.values()].filter((u) => u.status === 'leased' && u.lease);
    const want = app.session.get(`home.${state.bid}`);
    return all.find((u) => u.id === want) || all.find((u) => u.sign) || all[0] || null;
  };
  function renderHome(host) {
    const D = app.desk();
    const all = [...state.units.values()].filter((u) => u.status === 'leased' && u.lease);
    const u = homeUnit();
    if (!u) return (host.innerHTML = `<div class="notice">${L('Tòa này chưa có hợp đồng nào.', 'No lease in this building yet.')}</div>`);
    const l = u.lease;
    const T = D.today();
    const inv = D.invoices({ unit: u.id });
    const open = inv.filter((x) => paidOf(x) < x.total);
    const subs = D.subs(u.id);
    const tick = D.tickets({ unit: u.id });
    const hands = D.handovers().filter((h) => h.unit === u.id && h.status !== 'done');
    const c = D.contracts().find((x) => x.unit === u.id);
    const uses = (x) => x.uses.includes(useOf(u)) && !subs.some((s) => s.service === x.id);
    const mine = D.bookings().filter((b) => b.unit === u.id && b.day >= T);
    const nm = (x) => (state.lang === 'en' ? x.en : x.name);
    host.innerHTML = `
      <div class="notice small">${L('Khu dành cho khách đang thuê. Bản thật có đăng nhập; ở đây anh/chị chọn thử một hợp đồng <b>mô phỏng</b>.', 'For current tenants. The real product has a login; here you pick a <b>simulated</b> contract.')}</div>
      <div class="block"><label class="small">${L('Hợp đồng của tôi', 'My contract')}<select data-home>${all.map((x) => `<option value="${esc(x.id)}" ${x === u ? 'selected' : ''}>${esc(x.id)} · ${esc(x.tenant || '')}</option>`).join('')}</select></label></div>
      <div class="block card-s"><div class="row between gap-s"><b>${L('Ô', 'Unit')} ${esc(u.id)}</b><button class="btn btn-ghost btn-sm" data-unit="${esc(u.id)}">${L('Xem 3D', 'See in 3D')}</button></div><table class="kv"><tr><td>${L('Thời hạn', 'Term')}</td><td>${monthText(l.start)} – ${monthText(leaseEnd(l))}, ${L('còn', '')} ${Math.max(0, monthsLeft(l, monthOf()))} ${L('tháng', 'months left')}</td></tr><tr><td>${L('Tiền thuê', 'Rent')}</td><td>${fmt(rentOf(l, Math.max(monthOf(), l.start + (l.free || 0))) || l.rent)} đ/m²</td></tr><tr><td>${L('Tiền cọc', 'Deposit')}</td><td>${app.money(c.paid)} / ${app.money(c.due)}</td></tr></table>
        <div class="row gap-s wrap">${btn('c-doc', `📄 ${L('Hợp đồng mẫu', 'Sample contract')}`, `data-id="${esc(u.id)}"`)}</div></div>
      ${hands.map((h) => handItem(h, D, 'tenant')).join('')}
      <div class="block"><h3>${L('Hóa đơn', 'Bills')}</h3>${(open.length ? open : inv.slice(0, 2))
        .map((x) => {
          const st = invoiceState(x, T);
          return `<div class="item"><div class="row between gap-s"><b>${L('Tháng', 'Month')} ${monthText(x.m)}</b>${chip(state.lang === 'en' ? { paid: 'Paid', due: 'Due', part: 'Part paid', overdue: 'Overdue' }[st] : INV_STATE[st], INV_TONE[st])}</div><span class="small">${fmt(x.total)} đ · ${L('hạn', 'due')} ${dayText(x.due)}</span><details class="small"><summary>${L('Chi tiết', 'Details')}</summary><table class="kv cost-t">${x.lines.map((q) => `<tr><td>${esc(q[1])}</td><td class="num">${fmt(q[2])}</td></tr>`).join('')}<tr><td>VAT</td><td class="num">${fmt(x.vat)}</td></tr></table></details><div class="row gap-s wrap">${btn('i-doc', L('Tải bản in', 'Printable'), `data-id="${esc(x.id)}"`)}${st === 'paid' ? '' : x.note ? chip(L('Đã báo, chờ đối chiếu', 'Reported, being checked')) : btn('i-note', L('Báo đã chuyển khoản', 'I have paid'), `data-id="${esc(x.id)}"`, 'pay-note', true)}</div></div>`;
        })
        .join('') || `<p class="small muted">${L('Chưa có hóa đơn.', 'No bills yet.')}</p>`}</div>
      <div class="block"><h3>${L('Báo sự cố', 'Report a problem')}</h3><form class="item" data-form="ticket"><div class="grid-2"><label class="small">${L('Loại', 'Kind')}<select name="kind">${Object.entries(TICKET.kinds).map(([k, t]) => `<option value="${k}">${t}</option>`).join('')}</select></label><label class="small">${L('Mức độ', 'Urgency')}<select name="level"><option value="mid">${TICKET.level.mid.name}</option><option value="high">${TICKET.level.high.name}</option><option value="low">${TICKET.level.low.name}</option></select></label></div><label class="small">${L('Mô tả', 'Description')}<input name="text" maxlength="200" required placeholder="${L('Ví dụ: điều hòa phòng họp không mát', 'e.g. meeting room not cooling')}"></label><button class="btn btn-primary btn-sm">${L('Gửi phiếu', 'Send')}</button></form>${tick.slice(0, 4).map((t) => ticketItem(t, D, 'tenant')).join('')}</div>
      <div class="block"><h3>${L('Dịch vụ thêm', 'Extra services')}</h3>${subs.map((s) => `<div class="item row between gap-s"><span class="small"><b>${esc(nm(serviceById(s.service)))}${s.qty > 1 ? ` × ${s.qty}` : ''}</b><br>${fmt(servicePrice(s.service, u, s.qty))} đ/${L('tháng', 'month')}</span>${btn('s-del', L('Ngừng', 'Stop'), `data-id="${s.id}"`, 'service')}</div>`).join('')}
        ${BUNDLES.filter(uses).map((b) => `<div class="item bundle"><div class="row between gap-s"><b>${esc(nm(b))}</b>${chip(`−${b.off}%`, 'ok')}</div><span class="small">${Object.entries(b.items).map(([k, n]) => `${esc(nm(serviceById(k)))}${n > 1 ? ` × ${n}` : ''}`).join(', ')}</span><div class="row between gap-s"><b class="small">${fmt(servicePrice(b.id, u))} đ/${L('tháng', 'month')}</b>${btn('s-add', L('Đăng ký gói', 'Subscribe'), `data-id="${esc(u.id)}" data-v="${b.id}"`, 'service', true)}</div></div>`).join('')}
        <details class="small"><summary>${L('Từng dịch vụ lẻ', 'Single services')}</summary>${SERVICES.filter(uses).map((s) => `<div class="item row between gap-s"><span class="small"><b>${esc(nm(s))}</b><br>${fmt(s.price)} đ/${s.unit}</span><span class="row gap-s">${s.by === 'qty' ? `<input type="number" min="1" max="200" value="1" class="qty" aria-label="${L('Số lượng', 'Quantity')}">` : ''}${btn('s-add', L('Đăng ký', 'Add'), `data-id="${esc(u.id)}" data-v="${s.id}"`, 'service')}</span></div>`).join('')}</details></div>
      ${D.resources.rooms.length ? `<div class="block"><div class="row between gap-s"><h3 style="margin:0">${L('Phòng họp, tiện ích', 'Rooms, amenities')}</h3><button class="btn btn-ghost btn-sm" data-x="book" data-unit="${esc(u.id)}">＋ ${L('Đặt giờ', 'Book')}</button></div>${mine.map((b) => `<div class="item row between gap-s"><span class="small"><b>${dayText(b.day)}, ${b.from}:00 – ${b.to}:00</b><br>${esc(D.resources.rooms.find((r) => r.id === b.res)?.name || '')}</span>${btn('b-del', L('Hủy', 'Cancel'), `data-id="${b.id}"`, 'booking')}</div>`).join('')}</div>` : ''}`;
    host.querySelector('[data-home]').onchange = (e) => {
      app.session.set(`home.${state.bid}`, e.target.value);
      app.refresh();
    };
  }

  // ================================================================ actions
  // choose another time for a viewing
  function moveVisit(id) {
    const D = app.desk();
    const v = D.visits().find((x) => x.id === id);
    const { dlg } = openDialog(`<form class="contact-form">${dialogHead('Đổi giờ xem', `Ô ${esc(v.unit)} · ${esc(v.name)}`)}<div class="grid-2"><label>Ngày<input type="date" name="day" min="${D.today()}" value="${v.day < D.today() ? D.today() : v.day}" required></label><label>Giờ<select name="time" required></select></label></div><div class="row gap-s end"><button class="btn btn-primary">Đổi và xác nhận</button></div></form>`, (f) => done(D.setVisit(id, 'ok', f), 'Đã đổi giờ, tin báo đã soạn (mô phỏng).'));
    fillSlots(dlg, D);
  }
  // free times of the chosen day in a <select name="time">
  function fillSlots(dlg, D, blank = '') {
    const day = dlg.querySelector('[name="day"], [name="date"]');
    const sel = dlg.querySelector('[name="time"]');
    const fill = () => {
      const S = day.value ? D.slots(day.value).filter((x) => x.free) : [];
      sel.innerHTML = (blank ? `<option value="">${blank}</option>` : '') + (S.map((x) => `<option>${x.time}</option>`).join('') || (blank ? '' : `<option value="">${L('Hết giờ trống', 'No free time')}</option>`));
      sel.disabled = !S.length;
    };
    day.addEventListener('change', fill);
    fill();
  }
  function askAmount(title, sub, left, fn) {
    openDialog(`<form class="contact-form">${dialogHead(title, sub)}<label>Số tiền (đ)<input name="amount" type="number" min="1" max="${Math.ceil(left)}" value="${Math.ceil(left)}" required></label><p class="small muted">Chỉ ghi sổ mô phỏng, không có giao dịch thật.</p><div class="row gap-s end"><button type="button" class="btn btn-ghost" data-close>Hủy</button><button class="btn btn-primary">Ghi nhận</button></div></form>`, (f) => done(fn(f.amount), 'Đã ghi nhận.'));
  }
  function onClick(e) {
    const b = e.target.closest('[data-s]');
    if (!b) return false;
    const D = app.desk();
    const { s: k, id, v } = b.dataset;
    const A = {
      tab() {
        O.tab = b.dataset.k;
        O.more = 12;
        app.refresh();
      },
      more() {
        O.more += 24;
        app.refresh();
      },
      'v-ok': () => done(D.setVisit(id, 'ok'), 'Đã xác nhận, tin báo đã soạn (mô phỏng).'),
      'v-done': () => done(D.setVisit(id, 'done')),
      'v-no': () => done(D.setVisit(id, 'no'), 'Đã hủy lịch.'),
      'v-move': () => moveVisit(id),
      'v-ics': () => downloadBlob(visitIcs(D.visits().find((x) => x.id === id), state.building.name), `lich-xem-${id}.ics`, 'text/calendar;charset=utf-8'),
      'p-ok': () => done(D.setPackage(id, 'ok'), 'Đã duyệt, các ô trống trong gói chuyển sang giữ chỗ.'),
      'p-no': () => done(D.setPackage(id, 'no'), 'Đã đóng đề nghị.'),
      'p-sign': () => done(D.setPackage(id, 'signed'), 'Đã ký. Mô hình, dòng tiền và danh sách bàn giao đã đổi theo.'),
      'p-next': () => done(D.nextPart(id), 'Đã bàn giao đợt tiếp.'),
      'c-doc'() {
        const c = D.contracts().find((x) => x.unit === id);
        downloadBlob(contractHtml({ building: state.building.name, contract: c, unit: unitOf(id), brand: brand(), rules: D.profile.rules }), `${c.no}.html`.replace(/[^\w.Đ-]/g, '-'), HTML);
      },
      'c-pay'() {
        const c = D.contracts().find((x) => x.unit === id);
        askAmount('Ghi nhận tiền cọc', `Ô ${esc(id)} · còn thiếu ${fmt(c.due - c.paid)} đ`, c.due - c.paid, (n) => D.payDeposit(id, n));
      },
      com: () => done(D.payCommission(id)),
      'h-new': () => done(D.openHandover(id), 'Đã lập biên bản.'),
      'h-set': () => done(D.checkHandover(id, Number(b.dataset.i), v === '1'), ''),
      'h-own': () => done(D.signHandover(id, 'owner'), 'Ban quản lý đã ký.'),
      'h-ten': () => done(D.signHandover(id, 'tenant'), L('Đã xác nhận.', 'Confirmed.')),
      'i-make'() {
        const r = D.makeInvoices();
        done(r, r.ok ? `Đã lập ${r.n} hóa đơn.${r.miss ? ` ${r.miss} ô chưa ghi chỉ số nên chưa có tiền điện nước.` : ''}` : '');
      },
      'i-pay'() {
        const x = D.invoice(id);
        askAmount('Ghi nhận đã thu', `${esc(x.id)} · còn ${fmt(x.total - paidOf(x))} đ`, x.total - paidOf(x), (n) => D.payInvoice(id, n));
      },
      'i-note': () => done(D.notePaid(id), L('Đã báo kế toán đối chiếu (mô phỏng).', 'Accounts will check it (simulated).')),
      'i-remind'() {
        const r = D.remind(D.invoices({ state: 'overdue' }).map((x) => x.id));
        done(r, `Đã soạn ${r.n} tin nhắc nợ (mô phỏng, chưa gửi).`);
      },
      'i-csv': () => downloadBlob(invoicesCsv(D.invoices(), state.units, D.today()), `hoa-don-${state.bid}.csv`, 'text/csv;charset=utf-8'),
      'i-doc'() {
        const x = D.invoice(id);
        downloadBlob(invoiceHtml({ inv: x, unit: unitOf(x.unit), building: state.building.name, brand: brand() }), `${x.id}.html`, HTML);
      },
      'm-tpl': () => downloadBlob(csv([['Ô', 'Điện (kWh)', 'Nước (m3)', 'Kỳ trước'], ...D.unread().map((u) => [u.id, '', '', D.meter(u.id) ? `${D.meter(u.id).p[1]} / ${D.meter(u.id).w[1]}` : ''])]), 'chi-so-dien-nuoc.csv', 'text/csv;charset=utf-8'),
      't-do': () => done(D.moveTicket(id, 'doing', 'Kỹ thuật ca hiện tại'), 'Đã nhận phiếu.'),
      't-done': () => done(D.moveTicket(id, 'done'), 'Đã đóng phiếu.'),
      't-rate': () => done(D.rateTicket(id, Number(v)), L('Cảm ơn anh/chị.', 'Thank you.')),
      's-add': () => done(D.subscribe(id, v, b.parentElement.querySelector('.qty')?.value || 1), L('Đã đăng ký, tính vào hóa đơn kỳ tới.', 'Added; it goes on the next bill.')),
      's-del': () => done(D.unsubscribe(id), L('Đã ngừng.', 'Stopped.')),
      'b-del': () => done(D.unbook(id), L('Đã hủy.', 'Cancelled.')),
      'c-end': () => done(D.endSeat(id), 'Đã kết thúc.'),
    }[k];
    if (!A) return false;
    A();
    return true;
  }
  function onSubmit(e) {
    const kind = e.target.dataset?.form;
    if (!kind) return false;
    e.preventDefault();
    const D = app.desk();
    const f = Object.fromEntries(new FormData(e.target));
    if (kind === 'ticket') done(D.addTicket({ unit: homeUnit().id, ...f }), L('Đã gửi phiếu tới đội kỹ thuật (mô phỏng).', 'Sent to the technicians (simulated).'));
    if (kind === 'meter') {
      const id = e.target.querySelector('[data-mfind]').value;
      const key = `${id}|${f.power}|${f.water}`;
      const r = D.readMeter(id, f, { sure: O.sure === key });
      O.sure = r.reason === 'jump' ? key : null; // pressing save again confirms the same numbers
      if (r.ok) O.meter = '';
      done(r, `Đã ghi ô ${id}.`);
    }
    return true;
  }
  function onChange(e) {
    if (!e.target.matches('[data-ifilter]')) return;
    O.inv = e.target.value;
    O.more = 12;
    app.refresh();
  }
  return { renderOps, renderHome, onClick, onSubmit, onChange, staff, fillSlots,
    // the tour works as the manager; the visitor's choice comes back afterwards
    actAs(id) {
      const old = O.staff;
      O.staff = id;
      return old;
    },
    openTab: (k) => (O.tab = k) };
}
