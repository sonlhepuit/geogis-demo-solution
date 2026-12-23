// Leasing Twin: broker / distribution channel screens and the matching part of the landlord's admin tab.
// Logins are simulated: whoever opens the demo can play any partner. Data live in store.js (this browser).
import { toast, esc, fmt, downloadBlob } from '../shared/layout.js';
import { partners, partnerById, addPartner, setPartner, HOLD_STATUS, SOURCES, feedRows, feedCsv } from './store.js';
import { decodeLayout, toFit, layoutSvg } from './furnish-core.js';
import { canShare } from './links.js';

const DAY = 86400000;
const dmy = (ts) => new Date(ts).toLocaleDateString('vi-VN');
const daysLeft = (ts) => Math.max(0, Math.ceil((ts - Date.now()) / DAY));
const HOLD_COLOR = { pending: '#c27a12', approved: '#2e7dd1', rejected: '#8d97a8', released: '#8d97a8', expired: '#8d97a8', won: '#2f9e6b' };
const pill = (t, c) => `<span class="pill" style="--c:${c}">${esc(t)}</span>`;

// app: { state, money, linkFor({unit, layout, name, set, ref}), copy(text, msg), unitChanged(id, patch), refresh(), openUnit(id, code, name), embedCode(ref) }
export function createPartnerUI(app) {
  const { state } = app;
  const store = () => state.store;
  const settings = () => store().settings();
  const unitOf = (id) => state.units.get(id);
  const rent = (u) => (u ? u.price * u.area : 0);
  const commission = (u) => rent(u) * settings().commission;
  const thumb = (id, code, size = {}) => {
    const u = unitOf(id);
    const items = u && code && decodeLayout(code, u);
    return items ? layoutSvg(state.building.plans[u.key], u, toFit(items), size) : '';
  };

  function dialog(html, onSubmit) {
    const dlg = document.createElement('dialog');
    dlg.className = 'contact-dialog lead-dialog';
    dlg.innerHTML = html;
    document.body.append(dlg);
    const close = () => {
      dlg.close();
      dlg.remove();
    };
    dlg.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
    dlg.addEventListener('click', (e) => e.target === dlg && close());
    dlg.addEventListener('close', () => dlg.remove());
    dlg.querySelector('form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      if (onSubmit(Object.fromEntries(new FormData(e.target)), dlg) !== false) close();
    });
    dlg.showModal();
    return { dlg, close };
  }
  const head = (title, sub) => `<div class="dialog-head"><div><h3>${title}</h3><p class="muted small">${sub}</p></div><button type="button" class="icon-btn" data-close aria-label="Đóng">✕</button></div>`;
  const foot = (label) => `<p class="dlg-err small" role="alert" hidden></p><div class="row gap-s end"><button type="button" class="btn btn-ghost" data-close>Hủy</button><button type="submit" class="btn btn-primary">${label}</button></div>`;
  const fail = (dlg, msg) => {
    const p = dlg.querySelector('.dlg-err');
    p.textContent = msg;
    p.hidden = false;
    return false;
  };

  // ------------------------------------------------------------ broker: register a client
  function openClientForm(unitId = null) {
    const S = settings();
    dialog(
      `<form class="contact-form">${head('Đăng ký khách', `Ai đăng ký trước được bảo vệ ${S.protectDays} ngày. So trùng theo số điện thoại hoặc tên công ty.`)}
        <div class="grid-2">
          <label>Công ty<input name="company" required></label>
          <label>Người liên hệ<input name="name" required></label>
          <label>Điện thoại<input name="phone" type="tel" required></label>
          <label>Số người<input name="people" type="number" min="1" value="${state.needOn ? state.need.people : ''}"></label>
        </div>
        <label>Nhu cầu<textarea name="need" rows="2" placeholder="Diện tích, ngân sách, thời gian dọn vào…"></textarea></label>
        <p class="muted small">Bản demo chỉ lưu trên trình duyệt này. Nên nhập dữ liệu giả.</p>
        ${foot('Đăng ký')}</form>`,
      (f, dlg) => {
        if (f.phone.replace(/\D/g, '').length < 9) return fail(dlg, 'Số điện thoại cần ít nhất 9 chữ số để so trùng.');
        const r = store().registerClient({ partner: state.me, company: f.company.trim(), name: f.name.trim(), phone: f.phone.trim(), people: Number(f.people) || null, need: f.need.trim(), units: unitId ? [unitId] : [], source: 'manual' });
        if (!r.ok) return fail(dlg, `Khách này đã có đơn vị khác đăng ký, được bảo vệ đến ${dmy(r.until)}. Liên hệ chủ tòa nếu cần đối chiếu.`);
        toast(r.again ? 'Khách này đã nằm trong danh sách của bạn, đã cập nhật.' : `Đã đăng ký, bảo vệ đến ${dmy(r.client.until)}.`, 'ok', 4000);
        app.refresh();
      },
    );
  }

  // ------------------------------------------------------------ broker: ask for a hold
  function openHoldForm(unitId) {
    const u = unitOf(unitId);
    const mine = store().clients(state.me).filter((c) => c.live);
    const S = settings();
    if (!mine.length) {
      toast('Cần đăng ký khách trước khi xin giữ chỗ.', 'info', 3500);
      return openClientForm(unitId);
    }
    const lay = state.custom.get(unitId);
    dialog(
      `<form class="contact-form">${head(`Xin giữ chỗ ô ${esc(u.id)}`, `${fmt(u.area)} m² · tầng ${u.floor} · chủ tòa duyệt rồi ô mới chuyển sang “Đang đàm phán”`)}
        <label>Giữ cho khách<select name="client">${mine.map((c) => `<option value="${esc(c.id)}">${esc(c.company || c.name)}${c.people ? ` · ${c.people} người` : ''}</option>`).join('')}</select></label>
        <label>Số ngày giữ<select name="days">${[3, 5, 7, 14].map((d) => `<option ${d === S.holdDays ? 'selected' : ''}>${d}</option>`).join('')}</select></label>
        <label>Ghi chú cho chủ tòa<textarea name="note" rows="2" placeholder="Khách đã xem thực tế, đang chờ duyệt ngân sách…"></textarea></label>
        ${lay ? `<label class="chk"><input type="checkbox" name="lay" checked> Gửi kèm ${esc(lay.name || 'phương án nội thất đang mở')}</label>` : ''}
        ${foot('Gửi yêu cầu')}</form>`,
      (f, dlg) => {
        const c = mine.find((x) => x.id === f.client);
        const r = store().requestHold({ partner: state.me, unit: u.id, unitStatus: u.status, clientId: c.id, client: c.company || c.name, people: c.people, days: Number(f.days), note: f.note.trim(), ...(f.lay && lay ? app.layoutFields(u, lay) : {}) });
        if (!r.ok) return fail(dlg, r.reason === 'dup' ? 'Bạn đã có yêu cầu cho ô này.' : 'Ô này không còn trống.');
        toast('Đã gửi yêu cầu. Chuyển sang vai Chủ tòa để duyệt.', 'ok', 4500);
        app.refresh();
      },
    );
  }

  // ------------------------------------------------------------ broker: card in the unit panel
  function unitCard(u) {
    const p = partnerById(state.me);
    if (!p || p.type !== 'broker') return '';
    const holds = store().holds({ unit: u.id });
    const mine = holds.find((h) => h.partner === p.id && ['pending', 'approved'].includes(h.status));
    const other = holds.some((h) => h.partner !== p.id && ['pending', 'approved'].includes(h.status));
    const inSet = state.shortlist.some((x) => x.unit === u.id);
    return `<div class="block card-s broker-card">
      <div class="row between"><b>🤝 Dành cho môi giới</b><span class="small muted">khách không thấy phần này</span></div>
      <table class="kv">
        <tr><td>Hoa hồng</td><td><b>${app.money(commission(u))}</b> <span class="small muted">(${fmt(settings().commission, 1)} tháng tiền thuê · mô phỏng)</span></td></tr>
        <tr><td>Giữ chỗ</td><td>${mine ? `${pill(HOLD_STATUS[mine.status], HOLD_COLOR[mine.status])} ${esc(mine.client)}${mine.until ? ` · còn ${daysLeft(mine.until)} ngày` : ''}` : other ? 'Đơn vị khác đang xin hoặc giữ ô này' : 'Chưa ai giữ'}</td></tr>
      </table>
      <div class="row gap-s wrap" style="margin-top:8px">
        <button class="btn btn-primary btn-sm" data-b="hold" data-id="${esc(u.id)}" ${mine || u.status !== 'vacant' ? 'disabled' : ''}>🔒 Xin giữ chỗ</button>
        <button class="btn btn-ghost btn-sm" data-b="client" data-id="${esc(u.id)}">＋ Đăng ký khách</button>
        <button class="btn btn-ghost btn-sm" data-b="short" data-id="${esc(u.id)}" aria-pressed="${inSet}">${inSet ? '✓ Trong bộ đề xuất' : '＋ Đưa vào bộ đề xuất'}</button>
      </div>
    </div>`;
  }
  // the contact a visitor sees when they came through a broker's link
  function contactCard() {
    const p = partnerById(state.ref);
    if (state.role !== 'tenant' || !state.ref || p?.type === 'channel' || p?.active === false) return '';
    return `<div class="block card-s contact-card"><span aria-hidden="true">🤝</span><div><b>${p ? esc(p.name) : `Đơn vị giới thiệu ${esc(state.ref)}`}</b><span class="small muted">${app.L('Người tư vấn của anh/chị', 'Your adviser')}${p?.phone ? ` · ${esc(p.phone)}` : ''}</span></div></div>`;
  }

  function toggleShort(id) {
    const i = state.shortlist.findIndex((x) => x.unit === id);
    if (i >= 0) state.shortlist.splice(i, 1);
    else if (state.shortlist.length >= 8) return toast('Bộ đề xuất tối đa 8 ô.', 'warn');
    else state.shortlist.push({ unit: id });
    app.refresh();
  }
  const shortItems = () =>
    state.shortlist
      .filter((x) => unitOf(x.unit))
      .map((x) => {
        const u = unitOf(x.unit);
        const lay = state.custom.get(x.unit);
        return { u, unit: x.unit, layout: lay ? app.layoutFields(u, lay).layout : null, name: lay?.name };
      });

  // proposal shown to the visitor on the Building tab
  function proposalCard() {
    if (state.role !== 'tenant' || !state.proposal?.length) return '';
    const p = partnerById(state.ref);
    return `<div class="block card-s proposal"><b>⭐ ${app.L('Đề xuất cho anh/chị', 'Selected for you')}${p?.type === 'broker' ? ` · ${esc(p.name)}` : ''}</b>
      <div class="prop-grid">${state.proposal
        .map((x) => {
          const u = unitOf(x.unit);
          return `<button type="button" class="prop-item" data-prop="${esc(x.unit)}">${layoutSvg(state.building.plans[u.key], u, app.fitFor(u, x.layout))}<span><b>${esc(u.id)}</b> · ${fmt(u.area)} m² · ${fmt(app.fitFor(u, x.layout).seats)} ${app.L('chỗ', 'seats')}</span><span class="small muted">${app.money(rent(u))}/${app.L('tháng, chưa phí', 'month, rent only')}</span></button>`;
        })
        .join('')}</div></div>`;
  }

  // ------------------------------------------------------------ broker / channel tab
  function renderBroker(host) {
    const all = partners();
    const p = partnerById(state.me) || all[0];
    const S = settings();
    const rep = store().partnerReport(30).find((r) => r.partner.id === p.id);
    const isCh = p.type === 'channel';
    const holds = store().holds({ partner: p.id });
    const active = holds.filter((h) => ['approved', 'pending'].includes(h.status));
    const clients = store().clients(p.id);
    const est = active.reduce((s, h) => s + commission(unitOf(h.unit)), 0);
    const share = canShare(state.bid);
    const link = share ? app.linkFor({ ref: p.id }) : '';
    const set = shortItems();
    host.innerHTML = `
      <div class="notice small">Màn hình của <b>môi giới / kênh phân phối</b>, không thấy dữ liệu của đơn vị khác. Bản demo cho chọn vai tự do; bản thật mỗi đơn vị đăng nhập riêng.</div>
      <label class="small block">Đang đóng vai<select id="brk-me">${all.map((x) => `<option value="${x.id}" ${x.id === p.id ? 'selected' : ''}>${x.id} · ${esc(x.name)}</option>`).join('')}</select></label>
      ${p.active === false ? '<div class="notice warn small block">Chủ tòa đang tạm khóa mã này: lượt xem và khách từ link sẽ không được ghi nhận.</div>' : ''}
      <div class="block kpis">
        <div class="kpi"><b>${fmt(rep?.views || 0)}</b><span>Lượt xem từ link của tôi · 30 ngày</span></div>
        <div class="kpi"><b>${fmt(rep?.leads || 0)}</b><span>Khách để lại thông tin</span></div>
        ${isCh ? '' : `<div class="kpi"><b>${clients.filter((c) => c.live).length}</b><span>Khách đang được bảo vệ</span></div>
        <div class="kpi"><b>${app.money(est)}</b><span>Hoa hồng nếu chốt ${active.length} ô đang xin / giữ</span></div>`}
      </div>
      <div class="block card-s">
        <b>🔗 Link có mã ${p.id}</b>
        <p class="small muted" style="margin:4px 0 8px">${isCh ? 'Mọi lượt xem và khách từ link hoặc khung nhúng này được tính cho kênh.' : 'Khách mở link sẽ thấy tên và số của bạn, không thấy hoa hồng. Khách gửi form được tự đăng ký cho bạn.'}</p>
        ${share ? `<div class="row gap-s wrap"><button class="btn btn-ghost btn-sm" data-b="copy" data-v="${esc(link)}">📋 Sao chép link tòa nhà</button><a class="btn btn-ghost btn-sm" href="${esc(link)}" target="_blank" rel="noopener">↗ Mở như khách</a></div>` : '<p class="small warn-t">Tòa này dựng từ bản vẽ tải lên, chỉ có trên trình duyệt này nên chưa gửi link được. Bản có máy chủ thì gửi được.</p>'}
        ${isCh && share ? `<label class="small" style="margin-top:8px">Mã nhúng cho website của kênh<textarea rows="3" readonly class="code-box">${esc(app.embedCode(p.id))}</textarea></label>
          <div class="row gap-s wrap" style="margin-top:6px"><button class="btn btn-ghost btn-sm" data-b="copy" data-v="${esc(app.embedCode(p.id))}">📋 Sao chép mã nhúng</button><button class="btn btn-ghost btn-sm" data-b="feed" data-v="csv">⬇ Danh sách ô trống (CSV)</button><button class="btn btn-ghost btn-sm" data-b="feed" data-v="json">⬇ JSON</button></div>
          <p class="small muted" style="margin:6px 0 0">File chỉ có ô còn trống, mỗi ô kèm link 3D có mã kênh. Bản thật cung cấp qua API để sàn tự cập nhật.</p>` : ''}
      </div>
      ${isCh ? '' : `
      <div class="block card-s">
        <div class="row between"><b>⭐ Bộ đề xuất cho khách (${set.length})</b>${set.length ? '<button class="btn btn-ghost btn-sm" data-b="short-clear">Xóa bộ</button>' : ''}</div>
        ${set.length ? `<div class="prop-grid">${set.map((x) => `<div class="prop-item"><button type="button" class="prop-x" data-b="short" data-id="${esc(x.unit)}" aria-label="Bỏ ô ${esc(x.unit)}">✕</button><a href="#" data-unit="${esc(x.unit)}">${layoutSvg(state.building.plans[x.u.key], x.u, app.fitFor(x.u, x.layout))}</a><span><b>${esc(x.unit)}</b> · ${fmt(x.u.area)} m²</span><span class="small muted">${x.layout ? esc(x.name || 'phương án riêng') : 'bố trí tự động'}</span></div>`).join('')}</div>
          ${share ? `<button class="btn btn-primary btn-sm" style="margin-top:8px" data-b="short-link">📋 Sao chép link bộ đề xuất</button>` : ''}` : '<p class="small muted" style="margin:6px 0 0">Mở một ô, bấm “Đưa vào bộ đề xuất”. Khách nhận một link gồm các ô đã chọn, kèm phương án nội thất bạn đã sắp.</p>'}
      </div>
      <div class="block">
        <div class="row between wrap gap-s"><h3 style="margin:0">Khách của tôi (${clients.length})</h3><button class="btn btn-ghost btn-sm" data-b="client">＋ Đăng ký khách</button></div>
        <div class="adm-list" style="max-height:260px">${clients
          .map((c) => `<div class="adm-item"><div class="row between gap-s"><b>${esc(c.company || c.name)}</b>${c.live ? pill(`còn ${daysLeft(c.until)} ngày`, '#2f9e6b') : pill('hết bảo vệ', '#8d97a8')}</div><div class="small muted">${esc([c.name, c.phone, c.people ? `${c.people} người` : '', c.need].filter(Boolean).join(' · '))}${c.units?.length ? ` · ô ${c.units.map((x) => `<a href="#" data-unit="${esc(x)}">${esc(x)}</a>`).join(', ')}` : ''}</div></div>`)
          .join('') || '<p class="muted small">Chưa có khách.</p>'}</div>
      </div>
      ${app.brokerDeals?.() || ''}
      <div class="block">
        <h3>Yêu cầu giữ chỗ (${holds.length})</h3>
        <div class="adm-list" style="max-height:260px">${holds
          .map((h) => `<div class="adm-item"><div class="row between gap-s"><span><a href="#" data-unit="${esc(h.unit)}"><b>${esc(h.unit)}</b></a> · ${esc(h.client)}</span>${pill(HOLD_STATUS[h.status], HOLD_COLOR[h.status])}</div><div class="small muted">Gửi ${dmy(h.ts)} · ${h.days} ngày${h.status === 'approved' ? ` · còn ${daysLeft(h.until)} ngày` : ''}${h.layoutName ? ` · kèm ${esc(h.layoutName)}` : ''}${h.note ? ` · ${esc(h.note)}` : ''}</div>${h.status === 'approved' ? `<button class="btn btn-ghost btn-sm" style="margin-top:4px" data-b="release" data-id="${esc(h.id)}">Nhả chỗ</button>` : ''}</div>`)
          .join('') || '<p class="muted small">Chưa có. Mở một ô trống rồi bấm “Xin giữ chỗ”.</p>'}</div>
        <p class="small muted">Giữ tối đa theo số ngày chủ tòa duyệt; hết hạn ô tự trống lại. Hoa hồng ${fmt(S.commission, 1)} tháng tiền thuê là số mô phỏng.</p>
      </div>`}`;
    host.querySelector('#brk-me').onchange = (e) => app.setMe(e.target.value);
  }

  // ------------------------------------------------------------ landlord: holds, partners, clients
  function adminHTML() {
    const S = settings();
    const holds = store().holds();
    const pend = holds.filter((h) => h.status === 'pending');
    const act = holds.filter((h) => h.status === 'approved');
    const rep = store().partnerReport(30).sort((a, b) => b.views - a.views);
    const clients = store().clients().filter((c) => c.live);
    const holdItem = (h) => {
      const p = partnerById(h.partner);
      const u = unitOf(h.unit);
      const busy = u && u.status !== 'vacant';
      return `<div class="adm-item hold-item"><div class="row between gap-s"><span>Ô <a href="#" data-lay-unit="${esc(h.unit)}" data-code="${esc(h.layout || '')}" data-name="${esc(h.layoutName || '')}"><b>${esc(h.unit)}</b></a> · ${esc(h.client)}${h.people ? ` · ${h.people} người` : ''}</span>${pill(HOLD_STATUS[h.status], HOLD_COLOR[h.status])}</div>
        ${h.layout ? `<div class="lead-lay">${thumb(h.unit, h.layout)}<span class="small muted">${esc(h.layoutText || '')}</span></div>` : ''}
        <div class="small muted">${esc(p?.name || h.partner)} · xin ${h.days} ngày${h.status === 'approved' ? ` · còn ${daysLeft(h.until)} ngày` : ''}${h.note ? ` · “${esc(h.note)}”` : ''}</div>
        <div class="row gap-s" style="margin-top:6px">${h.status === 'pending' ? `<button class="btn btn-primary btn-sm" data-b="approve" data-id="${esc(h.id)}" ${busy ? 'disabled title="Ô không còn trống"' : ''}>Duyệt</button><button class="btn btn-ghost btn-sm" data-b="reject" data-id="${esc(h.id)}">Từ chối</button>` : `<button class="btn btn-primary btn-sm" data-b="win" data-id="${esc(h.id)}">Chốt thuê</button><button class="btn btn-ghost btn-sm" data-b="release" data-id="${esc(h.id)}">Nhả chỗ</button>`}</div></div>`;
    };
    return `
      <div class="block" id="adm-holds">
        <h3>Giữ chỗ: ${pend.length} chờ duyệt, ${act.length} đang giữ</h3>
        <div class="adm-list" style="max-height:360px">${[...pend, ...act].map(holdItem).join('') || '<p class="muted small">Chưa có yêu cầu nào.</p>'}</div>
      </div>
      <div class="block">
        <div class="row between wrap gap-s"><h3 style="margin:0">Môi giới và kênh phân phối</h3><button class="btn btn-ghost btn-sm" data-b="add-partner">＋ Thêm</button></div>
        <div class="map-table" style="max-height:280px"><table class="data-table partner-t"><thead><tr><th>Đơn vị</th><th class="num">Xem</th><th class="num">Lead</th><th class="num">Giữ</th><th class="num">Chốt</th><th></th></tr></thead><tbody>${rep
          .map((r) => `<tr class="${r.partner.active === false ? 'off' : ''}"><td><b>${r.partner.id}</b><br><span class="small muted">${esc(r.partner.name)}</span></td><td class="num">${fmt(r.views)}</td><td class="num">${fmt(r.leads)}</td><td class="num">${r.partner.type === 'channel' ? '–' : r.held + r.pending}</td><td class="num">${r.partner.type === 'channel' ? '–' : r.won}</td><td class="num"><button class="link-b" data-b="copy-ref" data-id="${r.partner.id}" title="Sao chép link có mã">📋</button> <button class="link-b" data-b="toggle" data-id="${r.partner.id}" title="${r.partner.active === false ? 'Mở lại' : 'Tạm khóa'}">${r.partner.active === false ? '▶' : '⏸'}</button></td></tr>`)
          .join('')}</tbody></table></div>
        <div class="form-grid" style="margin-top:8px">
          <label class="small">Bảo vệ khách (ngày)<input type="number" min="1" max="365" data-set="protectDays" value="${S.protectDays}"></label>
          <label class="small">Giữ chỗ mặc định (ngày)<select data-set="holdDays">${[3, 5, 7, 14].map((d) => `<option ${d === S.holdDays ? 'selected' : ''}>${d}</option>`).join('')}</select></label>
          <label class="small">Hoa hồng (tháng tiền thuê)<input type="number" min="0" max="6" step="0.5" data-set="commission" value="${S.commission}"></label>
        </div>
      </div>
      <details class="block"><summary><b>Khách đang được bảo vệ (${clients.length})</b></summary>
        <div class="adm-list" style="max-height:240px">${clients.map((c) => `<div class="adm-item"><div class="row between gap-s"><b>${esc(c.company || c.name)}</b><span class="small muted">${esc(c.partner)} · đến ${dmy(c.until)}</span></div><div class="small muted">${esc([c.name, c.phone, c.need].filter(Boolean).join(' · '))}</div></div>`).join('') || '<p class="muted small">Chưa có.</p>'}</div>
      </details>`;
  }
  function wireAdmin(host) {
    host.querySelectorAll('[data-set]').forEach((el) =>
      el.addEventListener('change', () => {
        const v = Number(el.value);
        const [lo, hi] = { protectDays: [1, 365], holdDays: [1, 30], commission: [0, 6] }[el.dataset.set];
        store().setSettings({ [el.dataset.set]: Math.max(lo, Math.min(hi, Number.isFinite(v) ? v : lo)) });
        app.refresh();
      }),
    );
  }
  // which partner and layout a request came with (lead list)
  function leadExtra(l) {
    const p = partnerById(l.partner);
    const bits = [];
    if (l.protectedBy) bits.push(`<span class="warn-t">Khách đã đăng ký của ${esc(partnerById(l.protectedBy)?.name || l.protectedBy)}</span>`);
    else if (l.partner) bits.push(`qua ${esc(p?.name || l.partner)}`);
    return { who: bits.join(' · '), lay: l.layout ? `<div class="lead-lay"><a href="#" data-lay-unit="${esc(l.unit)}" data-code="${esc(l.layout)}" data-name="${esc(l.layoutName || '')}" title="Mở phương án của khách trên 3D">${thumb(l.unit, l.layout)}</a><span class="small muted">${esc(l.layoutName || 'Phương án của khách')}<br>${esc(l.layoutText || '')}</span></div>` : '' };
  }

  function openPartnerForm() {
    dialog(
      `<form class="contact-form">${head('Thêm môi giới / kênh', 'Hệ thống cấp mã để gắn vào link và khung nhúng')}
        <label>Loại<select name="type"><option value="broker">Môi giới</option><option value="channel">Kênh phân phối (sàn tin, website)</option></select></label>
        <label>Tên hiển thị cho khách<input name="name" required maxlength="60"></label>
        <label>Điện thoại<input name="phone" type="tel" maxlength="30"></label>
        <p class="muted small">Mã mới chỉ có trên trình duyệt này; máy khác mở link sẽ thấy mã thay cho tên.</p>
        ${foot('Tạo mã')}</form>`,
      (f, dlg) => {
        if (!f.name.trim()) return fail(dlg, 'Cần nhập tên.');
        const p = addPartner(f);
        toast(`Đã tạo mã ${p.id}.`, 'ok');
        app.refresh();
      },
    );
  }

  // one click handler for every partner button in the side panel
  function onClick(e) {
    const lay = e.target.closest('[data-lay-unit]');
    if (lay) {
      e.preventDefault();
      app.openUnit(lay.dataset.layUnit, lay.dataset.code || null, lay.dataset.name || null);
      return true;
    }
    const pr = e.target.closest('[data-prop]');
    if (pr) {
      const x = state.proposal.find((q) => q.unit === pr.dataset.prop);
      app.openUnit(x.unit, x.layout, app.L('Phương án đề xuất', 'Proposed layout'));
      return true;
    }
    const b = e.target.closest('[data-b]');
    if (!b) return false;
    const { b: act, id, v } = b.dataset;
    const st = store();
    if (act === 'client') openClientForm(id || null);
    if (act === 'hold') openHoldForm(id);
    if (act === 'short') toggleShort(id);
    if (act === 'short-clear') {
      state.shortlist = [];
      app.refresh();
    }
    if (act === 'short-link') app.copy(app.linkFor({ ref: state.me, set: shortItems() }), 'Đã sao chép link bộ đề xuất.');
    if (act === 'copy') app.copy(v, 'Đã sao chép.');
    if (act === 'copy-ref') {
      if (canShare(state.bid)) app.copy(app.linkFor({ ref: id }), `Đã sao chép link có mã ${id}.`);
      else toast('Tòa dựng từ bản vẽ tải lên chưa gửi link được.', 'warn');
    }
    if (act === 'toggle') {
      setPartner(id, { active: partnerById(id)?.active === false });
      app.refresh();
    }
    if (act === 'add-partner') openPartnerForm();
    if (act === 'feed') {
      const rows = feedRows(state.units.values(), (u) => app.linkFor({ unit: u.id, ref: state.me }));
      if (v === 'json') downloadBlob(JSON.stringify({ building: state.building.name, simulated: true, updated: new Date().toISOString(), units: rows }, null, 2), `o-trong-${state.bid}.json`, 'application/json');
      else downloadBlob(feedCsv(rows), `o-trong-${state.bid}.csv`, 'text/csv;charset=utf-8');
    }
    if (['approve', 'reject', 'release', 'win'].includes(act)) {
      const h = st.holds().find((x) => x.id === id);
      const patch = h && st.decideHold(id, act, { unitStatus: unitOf(h.unit)?.status });
      if (h && patch) app.unitChanged(h.unit, patch);
      if (act === 'approve' && !patch) toast('Không duyệt được: ô không còn trống.', 'warn');
      else toast({ approve: `Đã giữ ô ${h.unit} cho ${h.client}.`, reject: 'Đã từ chối.', release: `Ô ${h.unit} trống trở lại.`, win: `Đã chốt thuê ô ${h.unit}.` }[act], 'ok');
      app.refresh();
    }
    return true;
  }

  return { renderBroker, adminHTML, wireAdmin, leadExtra, unitCard, contactCard, proposalCard, onClick, sourceLabel: (s) => SOURCES[s] || s };
}
