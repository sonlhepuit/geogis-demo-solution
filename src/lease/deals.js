// Leasing Twin: from offer to signed contract. Landlord writes an offer, the tenant answers from a link,
// both see every round; the system shows what each version is really worth and suggests answers of equal value.
// Signing updates the unit, the contract list and the cash flow. State changes live in store.js.
import { toast, esc, fmt, downloadBlob } from '../shared/layout.js';
import { leaseCost } from './plan.js';
import { DEAL_STATUS, OPEN_DEALS, partnerById } from './store.js';
import { cleanTerms, contractValue, counterIdeas, effective, lastEnd, monthOf, monthText, rentOf, rentRoll, termsOf } from './finance.js';
import { big, dialogHead, openDialog } from './money.js';

const COLOR = { approval: '#8b5cf6', sent: '#2a78d6', counter: '#c2570c', agreed: '#1f8a5b', signed: '#1f8a5b', lost: '#8d97a8' };
const dmy = (ts) => new Date(ts).toLocaleDateString('vi-VN');

export const encodeOffer = (t) => [Math.round(t.price), t.free, t.months, t.start, Math.round((t.esc || 0) * 10), t.deposit].join('.');
export function decodeOffer(s, asking) {
  const f = String(s || '').split('.').map(Number);
  if (f.length !== 6 || f.some((x) => !Number.isFinite(x))) return null;
  return cleanTerms({ price: f[0], free: f[1], months: f[2], start: f[3], esc: f[4] / 10, deposit: f[5] }, { now: monthOf(), asking });
}

// app: { state, L, money, linkFor, copy, unitsChanged, refresh, showTab, selectUnit, setRole, analysis, getFit }
export function createDealUI(app) {
  const { state, L } = app;
  const store = () => state.store;
  const unitOf = (id) => state.units.get(id);
  const S = () => store().settings();
  const pill = (d) => `<span class="pill" style="--c:${COLOR[d.status]}">${DEAL_STATUS[d.status]}</span>`;
  const line = (t) => `${fmt(t.price)} đ/m² · ${t.free ? `miễn phí ${t.free} tháng` : 'không miễn phí'} · ${t.months} tháng · tăng ${fmt(t.esc || 0, t.esc % 1 ? 1 : 0)}%/năm`;
  const pct = (t, asking) => (effective(t) / asking) * 100;
  let focus = null; // deal to show opened

  // ------------------------------------------------------------ the form everybody writes terms in
  function termFields(t, { renew = false, from = monthOf() + 1 } = {}) {
    const starts = renew ? [t.start] : [...new Set([t.start, ...Array.from({ length: 12 }, (_, i) => from + i)])].sort((a, b) => a - b);
    return `<div class="grid-2 terms">
      <label>${L('Giá thuê (đ/m²/tháng)', 'Rent (VND/m²/month)')}<input name="price" type="number" min="0" step="5000" value="${t.price}" required></label>
      <label>${L('Miễn phí (tháng đầu)', 'Rent-free (first months)')}<input name="free" type="number" min="0" max="24" value="${t.free}"></label>
      <label>${L('Thời hạn (tháng)', 'Term (months)')}<select name="months">${[...new Set([12, 24, 36, 48, 60, 84, 120, t.months])].sort((a, b) => a - b).map((m) => `<option ${m === t.months ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
      <label>${L('Bắt đầu', 'Start')}<select name="start">${starts.map((m) => `<option value="${m}" ${m === t.start ? 'selected' : ''}>${monthText(m)}</option>`).join('')}</select></label>
      <label>${L('Tăng giá (%/năm)', 'Yearly increase (%)')}<input name="esc" type="number" min="0" max="30" step="0.5" value="${t.esc}"></label>
      <label>${L('Đặt cọc (tháng)', 'Deposit (months)')}<input name="deposit" type="number" min="0" max="12" value="${t.deposit}"></label>
    </div>`;
  }
  const readTerms = (form, asking) => cleanTerms(Object.fromEntries(new FormData(form)), { now: monthOf(), asking });

  function ownerSummary(u, t, asking, base = null) {
    const e = effective(t);
    const low = store().belowFloor(t, asking);
    return `<div class="deal-sum"><div><span class="small muted">Giá thực nhận bình quân</span><b>${fmt(e)} đ/m²</b><span class="small">${fmt(pct(t, asking))}% giá chào${base ? ` · ${e >= base ? '+' : '−'}${fmt(Math.abs(e - base))} đ so với lần trước` : ''}</span></div>
      <div><span class="small muted">Tổng tiền thuê ${t.months} tháng</span><b>${big(contractValue(t, u.area))}</b><span class="small">${fmt(u.area)} m²</span></div></div>
      <p class="small ${low ? 'warn-t' : 'ok-t'}" style="margin:6px 0 0">${low ? `Dưới mức sàn ${fmt(store().assume().floor)}% giá chào: cần người có quyền duyệt trước khi gửi khách.` : `Trên mức sàn ${fmt(store().assume().floor)}% giá chào: đội cho thuê tự chốt được.`}</p>`;
  }
  function tenantSummary(u, t, base = null) {
    const c = leaseCost({ ...u, price: t.price }, { people: 0 });
    const e = effective(t);
    return `<div class="deal-sum"><div><span class="small muted">${L('Tiền thuê bình quân cả kỳ', 'Average rent over the term')}</span><b>${fmt(e)} ${L('đ/m²', 'VND/m²')}</b><span class="small">${base ? L(`${e <= base ? 'thấp hơn' : 'cao hơn'} đề nghị của chủ tòa ${fmt(Math.abs(1 - e / base) * 100, 1)}%`, `${fmt(Math.abs(1 - e / base) * 100, 1)}% ${e <= base ? 'below' : 'above'} the landlord's offer`) : ''}</span></div>
      <div><span class="small muted">${L('Mỗi tháng, gồm phí và VAT', 'Per month, all-in')}</span><b>${app.money(c.total)}</b><span class="small">${L('sau thời gian miễn phí', 'after the rent-free period')}</span></div></div>`;
  }

  // ------------------------------------------------------------ landlord: new offer or renewal
  function openQuote({ unit: u, kind = 'new', lead = null, client = null } = {}) {
    if (!u) return pickUnit();
    const open = store().deals({ unit: u.id, open: true });
    const mine = open.find((d) => kind === 'renew' || (lead && d.leadId === lead.id));
    if (mine) return openDeal(mine.id);
    if (kind === 'new' && u.status === 'leased') return toast('Ô này đang có khách thuê.', 'warn');
    if (open.some((d) => d.status === 'agreed')) return toast('Ô này đã thống nhất với một khách khác, chờ ký.', 'warn', 4500);
    const renew = kind === 'renew';
    const start = renew ? lastEnd(u.lease) + 1 : monthOf() + 1;
    const old = renew ? rentOf({ ...(u.lease.next || u.lease), free: 0 }, lastEnd(u.lease)) : 0;
    // a renewal starts from the middle between what is paid now and what the market is asked
    const price = renew ? Math.round((old + Math.max(old, u.price)) / 2 / 5000) * 5000 : u.price;
    const t = { price, free: renew ? 0 : 1, months: 36, start, esc: 3, deposit: 3 };
    const who = lead ? { company: lead.company || lead.name, name: lead.name, phone: lead.phone } : client || { company: renew ? u.tenant : '', name: '', phone: '' };
    const { dlg } = openDialog(
      `<form class="contact-form">${dialogHead(renew ? `Đề nghị gia hạn ô ${esc(u.id)}` : `Báo giá ô ${esc(u.id)}`, renew ? `Hợp đồng hiện tại hết ${monthText(lastEnd(u.lease))}, khách đang trả ${fmt(old)} đ/m² · giá chào ${fmt(u.price)} đ/m²` : `${fmt(u.area)} m² · tầng ${u.floor} · giá chào ${fmt(u.price)} đ/m²/tháng`)}
        <div class="grid-2"><label>Khách / công ty<input name="company" value="${esc(who.company || '')}" required></label><label>Điện thoại<input name="phone" value="${esc(who.phone || '')}"></label></div>
        ${termFields(t, { renew })}
        <label>Lời nhắn cho khách<textarea name="note" rows="2" placeholder="Điều kiện bàn giao, chỗ đậu xe…"></textarea></label>
        <div class="live"></div>
        <div class="row gap-s end"><button type="button" class="btn btn-ghost" data-close>Hủy</button><button type="submit" class="btn btn-primary">Tạo ${renew ? 'đề nghị' : 'báo giá'}</button></div></form>`,
      (f, d) => {
        const terms = readTerms(d.querySelector('form'), u.price);
        const r = store().createDeal({ kind, unit: u.id, client: { company: f.company.trim(), name: who.name || '', phone: f.phone.trim() }, leadId: lead?.id, partner: lead?.partner || lead?.protectedBy || undefined, terms, asking: u.price, note: f.note.trim() });
        if (!r.ok) return toast('Ô này đã thống nhất với khách khác.', 'warn');
        focus = r.deal.id;
        app.showTab('deals');
        app.refresh();
        toast(r.deal.status === 'approval' ? 'Đã lập, đang chờ duyệt giá vì dưới mức sàn.' : 'Đã lập. Sao chép link gửi khách, hoặc bấm “Xem như khách” để thử trả lời.', 'ok', 5000);
      },
      'deal-dialog',
    );
    live(dlg, (x) => ownerSummary(u, x, u.price), u.price);
  }
  function live(dlg, html, asking) {
    const form = dlg.querySelector('form');
    const draw = () => (dlg.querySelector('.live').innerHTML = html(readTerms(form, asking)));
    form.addEventListener('input', draw);
    draw();
    return draw;
  }
  function pickUnit() {
    const list = [...state.units.values()].filter((u) => u.status !== 'leased').sort((a, b) => a.floor - b.floor || a.label.localeCompare(b.label));
    if (!list.length) return toast('Không còn ô trống để báo giá.', 'info');
    openDialog(`<form class="contact-form">${dialogHead('Báo giá cho ô nào?', 'Chọn ô chưa có khách thuê')}<label>Ô<select name="unit">${list.map((u) => `<option value="${esc(u.id)}">${esc(u.id)} · ${fmt(u.area)} m² · ${fmt(u.price)} đ/m²</option>`).join('')}</select></label><div class="row gap-s end"><button type="submit" class="btn btn-primary">Tiếp</button></div></form>`, (f) => {
      setTimeout(() => openQuote({ unit: unitOf(f.unit) }));
    });
  }

  // ------------------------------------------------------------ landlord answers a counter-offer
  const IDEA = {
    headline: ['Giữ giá, tặng tháng miễn phí', 'Giá niêm yết của tòa không bị kéo xuống'],
    growth: ['Theo giá khách, tăng dần hằng năm', 'Khách nhẹ ngân sách năm đầu'],
    middle: ['Gặp nhau ở giữa', 'Giữ các điều kiện khách nêu'],
  };
  function ownerCounter(d) {
    const u = unitOf(d.unit);
    const mine = [...d.rounds].reverse().find((r) => r.by === 'owner').terms;
    const theirs = termsOf(d);
    // an offer already approved below the floor price is the new lower bound for this deal
    const floor = Math.min((d.asking * store().assume().floor) / 100, effective(mine) * 0.98);
    const ideas = counterIdeas(mine, theirs, { floor });
    const { dlg } = openDialog(
      `<form class="contact-form">${dialogHead(`Trả lời khách ô ${esc(u.id)}`, `${esc(d.client.company)} đề nghị ${line(theirs)}`)}
        ${ideas.length ? `<div><b class="small">Gợi ý: các cách trả lời có giá trị gần như nhau</b><div class="ideas">${ideas.map((x, i) => `<button type="button" data-idea="${i}"><b>${IDEA[x.key][0]}</b><span class="small">${line(x.terms)}</span><span class="small muted">${IDEA[x.key][1]} · thực nhận ${fmt(x.eff)} đ/m²</span></button>`).join('')}</div></div>` : '<p class="small muted" style="margin:0">Khách trả quá xa mức sàn nên không có cách trả lời nào giữ được giá trị; nhập điều khoản của anh/chị bên dưới.</p>'}
        ${termFields({ ...theirs, price: ideas.at(-1)?.terms.price ?? mine.price }, { renew: d.kind === 'renew' })}
        <label>Lời nhắn<textarea name="note" rows="2"></textarea></label>
        <div class="live"></div>
        <div class="row gap-s end"><button type="button" class="btn btn-ghost" data-close>Hủy</button><button type="submit" class="btn btn-primary">Gửi phản đề</button></div></form>`,
      (f, x) => act(d.id, { by: 'owner', action: 'counter', terms: readTerms(x.querySelector('form'), d.asking), note: f.note.trim() }),
      'deal-dialog',
    );
    const draw = live(dlg, (t) => ownerSummary(u, t, d.asking, effective(theirs)).replace('lần trước', 'khách trả'), d.asking);
    dlg.querySelector('.ideas')?.addEventListener('click', (e) => {
      const b = e.target.closest('[data-idea]');
      if (!b) return;
      const t = ideas[Number(b.dataset.idea)].terms;
      const form = dlg.querySelector('form');
      const sel = form.elements.months;
      if (![...sel.options].some((o) => Number(o.value) === t.months)) sel.add(new Option(t.months, t.months));
      for (const k of ['price', 'free', 'months', 'start', 'esc', 'deposit']) form.elements[k].value = t[k];
      dlg.querySelectorAll('[data-idea]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      draw();
    });
  }

  function act(id, answer) {
    const r = store().answerDeal(id, answer);
    if (!r.ok) {
      toast(L('Thương vụ đã thay đổi, hãy xem lại.', 'This offer has changed, please check again.'), 'warn');
      return app.refresh();
    }
    app.unitsChanged();
    const msg = {
      'owner counter': r.deal.status === 'approval' ? 'Phản đề dưới mức sàn, đang chờ duyệt.' : 'Đã gửi phản đề cho khách.',
      'owner accept': r.deal.status === 'approval' ? 'Điều khoản dưới mức sàn, đang chờ duyệt.' : 'Đã thống nhất. Tạo bản ghi nhớ rồi ký hợp đồng.',
      'owner stop': 'Đã dừng thương vụ.',
      'tenant counter': L('Đã gửi đề nghị cho chủ tòa.', 'Your proposal was sent to the landlord.'),
      'tenant accept': L('Đã đồng ý. Chủ tòa sẽ chuẩn bị hợp đồng.', 'Accepted. The landlord will prepare the contract.'),
      'tenant stop': L('Đã báo chủ tòa là bạn không thuê ô này.', 'The landlord was told you are not going ahead.'),
    }[`${answer.by} ${answer.action}`];
    toast(msg, 'ok', 4500);
  }

  function sign(id) {
    const d = store().deal(id);
    const u = unitOf(d.unit);
    const before = rentRoll(state.units.values(), monthOf());
    const t = termsOf(d);
    openDialog(
      `<form class="contact-form">${dialogHead(`Xác nhận đã ký hợp đồng ô ${esc(u.id)}`, esc(d.client.company))}
        <p>${line(t)}, bắt đầu ${monthText(t.start)}. Tổng tiền thuê <b>${big(contractValue(t, u.area))}</b>.</p>
        <p class="small muted">Hợp đồng ký ngoài hệ thống; bước này chỉ ghi nhận. ${d.kind === 'renew' ? 'Hợp đồng hiện tại chạy tới hết hạn rồi nối sang kỳ mới.' : 'Ô sẽ chuyển sang “Đã thuê”, các thương vụ khác của ô này tự dừng.'}</p>
        <div class="row gap-s end"><button type="button" class="btn btn-ghost" data-close>Chưa ký</button><button type="submit" class="btn btn-primary">Đã ký</button></div></form>`,
      () => {
        const r = store().signDeal(id, { current: u.lease });
        if (!r.ok) return toast('Không ghi nhận được, thương vụ đã thay đổi.', 'warn');
        app.unitsChanged();
        const after = rentRoll(state.units.values(), monthOf());
        toast(d.kind === 'renew' ? `Đã gia hạn ô ${u.id} tới ${monthText(lastEnd(u.lease))}.` : `Đã cho thuê ô ${u.id}. Tiền chưa thu được mỗi tháng giảm từ ${big(before.loss)} xuống ${big(after.loss)}.`, 'ok', 7000);
      },
    );
  }

  // ------------------------------------------------------------ deal desk
  function card(d) {
    const u = unitOf(d.unit);
    const t = termsOf(d);
    const p = partnerById(d.partner);
    const last = d.rounds[d.rounds.length - 1];
    const link = u && !['approval', 'lost'].includes(d.status);
    const btn = (m, label, cls = 'btn-ghost') => `<button class="btn ${cls} btn-sm" data-deal="${m}" data-id="${esc(d.id)}">${label}</button>`;
    const buttons = {
      approval: btn('approve', 'Duyệt ngoại lệ', 'btn-primary') + btn('refuse', 'Không duyệt'),
      sent: btn('link', '🔗 Sao chép link gửi khách', 'btn-primary') + btn('as-tenant', 'Xem như khách') + btn('stop', 'Dừng'),
      counter: btn('counter', 'Phản đề', 'btn-primary') + btn('accept', 'Đồng ý với khách') + btn('stop', 'Dừng'),
      agreed: btn('sign', '✍ Ghi nhận đã ký', 'btn-primary') + btn('sheet', '📄 Bản ghi nhớ (PDF)') + btn('stop', 'Dừng'),
      signed: btn('sheet', '📄 Bản ghi nhớ (PDF)'),
      lost: '',
    }[d.status];
    return `<article class="deal${focus === d.id ? ' focus' : ''}" id="deal-${esc(d.id)}" style="--c:${COLOR[d.status]}">
      <div class="row between gap-s"><span><a href="#" data-unit="${esc(d.unit)}"><b>Ô ${esc(d.unit)}</b></a> · ${esc(d.client?.company || '')}</span>${pill(d)}</div>
      <div class="small muted">${d.kind === 'renew' ? 'Gia hạn · ' : ''}${u ? `${fmt(u.area)} m² · ` : ''}${p ? `qua ${esc(p.name)} · ` : ''}cập nhật ${dmy(d.updated || d.ts)}${d.sim ? ' · mô phỏng' : ''}</div>
      <div class="deal-terms"><span class="small muted">${last.by === 'tenant' ? 'Khách đề nghị' : 'Chủ tòa đề nghị'}</span><b>${line(t)}</b><span class="small">bắt đầu ${monthText(t.start)} · thực nhận ${fmt(effective(t))} đ/m² (${fmt(pct(t, d.asking))}% giá chào)${u ? ` · tổng ${big(contractValue(t, u.area))}` : ''}</span>${last.note ? `<span class="small">“${esc(last.note)}”</span>` : ''}</div>
      ${d.rounds.length > 1 ? `<details class="small"><summary>${d.rounds.length} lượt trao đổi</summary><ol class="rounds">${d.rounds.map((r) => `<li><b>${r.by === 'tenant' ? 'Khách' : 'Chủ tòa'}</b> ${dmy(r.ts)}: ${line(r.terms)} <span class="muted">(thực nhận ${fmt(effective(r.terms))})</span>${r.note ? `<br>“${esc(r.note)}”` : ''}</li>`).join('')}</ol></details>` : ''}
      ${d.status === 'approval' ? '<p class="small warn-t" style="margin:0">Giá thực nhận dưới mức sàn. Khách chưa thấy đề nghị này.</p>' : ''}
      ${d.reason ? `<p class="small muted" style="margin:0">${esc(d.reason)}</p>` : ''}
      ${buttons && (link || d.status === 'approval') ? `<div class="row gap-s wrap">${buttons}</div>` : ''}
    </article>`;
  }
  function renderDeals(host) {
    const all = store().deals();
    const open = all.filter((d) => OPEN_DEALS.includes(d.status));
    const done = all.filter((d) => !OPEN_DEALS.includes(d.status)).slice(0, 12);
    const turn = (d) => ({ agreed: 0, counter: 1, approval: 2, sent: 3 })[d.status];
    open.sort((a, b) => (b.id === focus) - (a.id === focus) || turn(a) - turn(b));
    const has = new Set(all.map((d) => d.leadId).filter(Boolean));
    const wait = store()
      .leads()
      .filter((l) => ['new', 'called', 'visit', 'nego'].includes(l.status) && !has.has(l.id) && unitOf(l.unit) && unitOf(l.unit).status !== 'leased')
      .sort((a, b) => ['nego', 'visit', 'called', 'new'].indexOf(a.status) - ['nego', 'visit', 'called', 'new'].indexOf(b.status) || b.ts - a.ts)
      .slice(0, 5);
    const value = open.reduce((s, d) => s + (unitOf(d.unit) ? termsOf(d).price * unitOf(d.unit).area : 0), 0);
    const mine = open.filter((d) => d.status !== 'sent').length;
    host.innerHTML = `
      <div class="notice small">Từ báo giá tới ghi nhận đã ký. Trao đổi giữa hai bên là <b>mô phỏng</b> trên trình duyệt này; bản thật có máy chủ thì khách trả lời từ máy của họ.</div>
      <div class="block kpis"><div class="kpi"><b>${open.length}</b><span>Thương vụ đang chạy</span></div><div class="kpi"><b>${mine}</b><span>Đang chờ chủ tòa xử lý</span></div><div class="kpi" style="grid-column:1/-1"><b>${big(value)}</b><span>Tiền thuê mỗi tháng nếu chốt hết</span></div></div>
      <div class="block row between"><h3 style="margin:0">Đang chạy</h3><button class="btn btn-primary btn-sm" data-deal="new">＋ Lập báo giá</button></div>
      <div class="deals">${open.map(card).join('') || '<p class="small muted">Chưa có thương vụ nào. Lập báo giá từ một ô trống hoặc từ khách đang hỏi.</p>'}</div>
      ${wait.length ? `<div class="block"><h3>Khách đang chờ báo giá</h3><div class="adm-list">${wait.map((l) => `<div class="adm-item row between gap-s"><span><b>${esc(l.name)}</b><br><span class="small muted">Ô ${esc(l.unit)} · ${esc([l.people && `${l.people} người`, l.need].filter(Boolean).join(' · '))}</span></span><button class="btn btn-ghost btn-sm" data-deal="lead" data-id="${esc(l.id)}">Báo giá</button></div>`).join('')}</div></div>` : ''}
      ${done.length ? `<div class="block"><h3>Đã xong</h3><div class="deals">${done.map(card).join('')}</div></div>` : ''}`;
    if (focus) app.reveal(host.querySelector(`#deal-${CSS.escape(focus)}`));
  }
  function openDeal(id) {
    focus = id;
    app.showTab('deals');
  }

  // ------------------------------------------------------------ tenant: the offer that came with the link
  function current(u) {
    const o = state.offer;
    if (!o || o.unit !== u.id) return null;
    const d = store().deal(o.id);
    if (d && d.status === 'approval' && d.rounds.length === 1) return null; // not released yet
    if (d && d.unit === u.id) return { d, t: [...d.rounds].reverse().find((r) => d.status !== 'approval' || r.by === 'tenant')?.terms || termsOf(d) };
    const t = decodeOffer(o.code, u.price);
    return t ? { d: null, t } : null;
  }
  function offerCard(u) {
    if (state.role !== 'tenant') return '';
    const c = current(u);
    if (!c) return '';
    const { d, t } = c;
    const st = d?.status;
    const rows = [
      [L('Giá thuê', 'Rent'), `<b>${fmt(t.price)} ${L('đ/m²/tháng', 'VND/m²/month')}</b>`],
      [L('Miễn phí', 'Rent-free'), t.free ? `${t.free} ${L('tháng đầu', 'first month(s)')}` : '—'],
      [L('Thời hạn', 'Term'), `${t.months} ${L('tháng, từ', 'months from')} ${monthText(t.start)}`],
      [L('Tăng giá', 'Yearly increase'), `${fmt(t.esc, t.esc % 1 ? 1 : 0)}%`],
      [L('Đặt cọc', 'Deposit'), `${t.deposit} ${L('tháng', 'months')}`],
    ];
    const note = d?.rounds[d.rounds.length - 1];
    const say = !d
      ? L('Bạn đang xem báo giá trên máy khác máy của chủ tòa. Bản demo chưa có máy chủ nên chưa gửi trả lời được.', 'You are viewing this offer on another computer. The demo has no server, so replies cannot be sent yet.')
      : { counter: L('Đã gửi đề nghị của bạn, đang chờ chủ tòa trả lời.', 'Your proposal was sent. Waiting for the landlord.'), approval: L('Chủ tòa đang xem xét nội bộ.', 'The landlord is reviewing internally.'), agreed: L('Hai bên đã thống nhất. Chủ tòa đang chuẩn bị hợp đồng.', 'Agreed. The landlord is preparing the contract.'), signed: L('Đã ký hợp đồng.', 'Contract signed.'), lost: L('Báo giá này đã dừng.', 'This offer is closed.') }[st];
    return `<div class="block card-s offer-card"><div class="row between"><b>📝 ${st === 'counter' ? L('Đề nghị của bạn', 'Your proposal') : L('Báo giá dành cho bạn', 'Your offer')}</b><span class="small muted">${esc(d?.client?.company || '')}</span></div>
      <table class="kv">${rows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('')}</table>
      ${note?.by === 'owner' && note.note ? `<p class="small" style="margin:4px 0">“${esc(note.note)}”</p>` : ''}
      ${tenantSummary(u, t)}
      ${say ? `<p class="small" style="margin:8px 0 0"><b>${say}</b></p>` : ''}
      ${st === 'sent' ? `<div class="row gap-s wrap" style="margin-top:8px"><button class="btn btn-primary btn-sm" data-deal="t-accept" data-id="${esc(d.id)}">${L('Đồng ý', 'Accept')}</button><button class="btn btn-ghost btn-sm" data-deal="t-counter" data-id="${esc(d.id)}">${L('Đề nghị khác', 'Propose other terms')}</button><button class="btn btn-ghost btn-sm" data-deal="t-stop" data-id="${esc(d.id)}">${L('Không thuê ô này', 'Not interested')}</button></div>` : ''}
      ${d && ['agreed', 'signed'].includes(st) ? `<div class="row gap-s" style="margin-top:8px"><button class="btn btn-ghost btn-sm" data-deal="sheet" data-id="${esc(d.id)}">📄 ${L('Bản ghi nhớ điều khoản', 'Term sheet')}</button></div>` : ''}
    </div>`;
  }
  function tenantCounter(d) {
    const u = unitOf(d.unit);
    const t = termsOf(d);
    const { dlg } = openDialog(
      `<form class="contact-form">${dialogHead(L(`Đề nghị của bạn cho ô ${esc(u.id)}`, `Your terms for unit ${esc(u.id)}`), L('Chủ tòa sẽ đồng ý hoặc trả lời lại', 'The landlord will accept or answer'), L('Đóng', 'Close'))}
        ${termFields(t, { renew: d.kind === 'renew' })}
        <label>${L('Lý do hoặc yêu cầu thêm', 'Reason or other requests')}<textarea name="note" rows="2"></textarea></label>
        <div class="live"></div>
        <div class="row gap-s end"><button type="button" class="btn btn-ghost" data-close>${L('Hủy', 'Cancel')}</button><button type="submit" class="btn btn-primary">${L('Gửi chủ tòa', 'Send')}</button></div></form>`,
      (f, x) => act(d.id, { by: 'tenant', action: 'counter', terms: readTerms(x.querySelector('form'), d.asking), note: f.note.trim().slice(0, 400) }),
      'deal-dialog',
    );
    live(dlg, (x) => tenantSummary(u, x, effective(t)), d.asking);
  }

  // broker: deals of their own clients, read only
  function brokerList() {
    const list = store().deals({ partner: state.me }).slice(0, 8);
    if (!list.length) return '';
    return `<div class="block"><h3>Thương vụ của khách tôi giới thiệu</h3><div class="adm-list">${list
      .map((d) => `<div class="adm-item"><div class="row between gap-s"><span><a href="#" data-unit="${esc(d.unit)}"><b>${esc(d.unit)}</b></a> · ${esc(d.client?.company || '')}</span>${pill(d)}</div><div class="small muted">${d.status === 'approval' ? 'Chủ tòa đang duyệt giá' : line(termsOf(d))}</div></div>`)
      .join('')}</div></div>`;
  }

  const offerLink = (d) => app.linkFor({ unit: d.unit, deal: d.id, offer: encodeOffer(termsOf(d)), ref: d.partner || null });
  async function sheet(d) {
    toast(L('Đang tạo…', 'Generating…'), 'info', 1500);
    try {
      const { termSheetPdf } = await import('./termsheet.js');
      const u = unitOf(d.unit);
      const s = S();
      downloadBlob(await termSheetPdf({ lang: state.lang, brand: { name: s.brandName, color: s.brandColor, hotline: s.hotline }, building: state.building.name, unit: u, plan: state.building.plans[u.key], units: [...state.units.values()].filter((x) => x.floor === u.floor), deal: d, partner: partnerById(d.partner), service: leaseCost({ ...u, price: termsOf(d).price }, { people: 0 }) }), `ghi-nho-${u.id}.pdf`.replace(/[^\w.-]+/g, '-'));
    } catch (err) {
      console.error(err);
      toast(L('Không tạo được file.', 'Could not generate the file.'), 'error');
    }
  }

  function onClick(e) {
    const b = e.target.closest('[data-deal]');
    if (!b) return false;
    const m = b.dataset.deal;
    const d = b.dataset.id && store().deal(b.dataset.id);
    if (m === 'new') pickUnit();
    if (m === 'lead') {
      const l = store().leads().find((x) => x.id === b.dataset.id);
      if (l) openQuote({ unit: unitOf(l.unit), lead: l });
    }
    if (!d) return true;
    if (m === 'link') app.copy(offerLink(d), 'Đã sao chép link báo giá. Khách mở link sẽ thấy ô, bố trí và điều khoản.');
    if (m === 'as-tenant') {
      state.offer = { id: d.id, unit: d.unit, code: encodeOffer(termsOf(d)) };
      app.selectUnit(d.unit, { fly: true });
      app.setRole('tenant');
      toast('Đang xem như khách. Bấm “Đề nghị khác” để thử trả giá, rồi quay lại vai Chủ tòa.', 'info', 6000);
    }
    if (m === 'counter') ownerCounter(d);
    if (m === 'accept') act(d.id, { by: 'owner', action: 'accept' });
    if (m === 'stop') act(d.id, { by: 'owner', action: 'stop' });
    if (m === 'approve' || m === 'refuse') {
      const r = store().approveDeal(d.id, m === 'approve');
      app.unitsChanged();
      if (r.ok) toast(m === 'approve' ? (r.deal.status === 'agreed' ? 'Đã duyệt, hai bên thống nhất.' : 'Đã duyệt, khách xem được đề nghị.') : 'Không duyệt.', 'ok');
    }
    if (m === 'sign') sign(d.id);
    if (m === 'sheet') sheet(d);
    if (m === 't-accept') act(d.id, { by: 'tenant', action: 'accept' });
    if (m === 't-counter') tenantCounter(d);
    if (m === 't-stop') act(d.id, { by: 'tenant', action: 'stop' });
    return true;
  }

  return { renderDeals, openQuote, openDeal, offerCard, brokerList, onClick };
}
