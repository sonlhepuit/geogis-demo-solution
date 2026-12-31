// Leasing Twin, landlord's side: cash flow of the building, what to do today, and "what should we do with
// this empty space" (wait, cut the price, rent-free months, split, join) compared in money.
// The calculations are in finance.js, the geometry in space.js; this file only draws and wires.
import { toast, esc, fmt, downloadBlob } from '../shared/layout.js';
import { fitOut, fitForNeed } from './plan.js';
import { splitOptions, splitMany, bestSplit, applySplit, applyMerge, neighbours, sharedEdges, undoable } from './space.js';
import { isOffice } from './towers.js';
import { ASSUME, EXPIRY, breakEven, demand, evaluate, expiryKey, forecast, lastEnd, leaseEnd, monthOf, monthText, monthsLeft, parseDate, readRentRoll, rentOf, rentRoll, rentRollCsv, suits, tasks, waitMonths } from './finance.js';

const PART_COLORS = ['#2a78d6', '#d9731a', '#0a9a7c', '#6a4ce2', '#c98500', '#d0457a'];
const SERIES = [
  ['signed', 'Đã ký hợp đồng', 'var(--c-signed)'],
  ['renew', 'Gia hạn, cho thuê lại (dự kiến)', 'var(--c-renew)'],
  ['deals', 'Thương vụ đang đàm phán (theo xác suất)', 'var(--c-deals)'],
  ['gap', 'Không thu được', 'var(--c-gap)'],
];
export const big = (v) => (Math.abs(v) < 5e4 ? '0 đ' : Math.abs(v) >= 1e9 ? `${fmt(v / 1e9, 2)} tỷ đ` : `${fmt(v / 1e6, Math.abs(v) < 1e8 ? 1 : 0)} triệu đ`);
const months = (v) => (v < 1.05 ? 'dưới 1 tháng' : v >= 24 ? 'trên 24 tháng' : `${fmt(v, v < 10 ? 1 : 0)} tháng`);

export function openDialog(html, onSubmit, cls = '') {
  const dlg = document.createElement('dialog');
  dlg.className = `contact-dialog lead-dialog ${cls}`;
  dlg.innerHTML = html;
  document.body.append(dlg);
  const close = () => {
    dlg.close();
    dlg.remove();
  };
  dlg.addEventListener('click', (e) => (e.target === dlg || e.target.closest('[data-close]')) && close());
  dlg.addEventListener('close', () => dlg.remove());
  dlg.querySelector('form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    if (onSubmit?.(Object.fromEntries(new FormData(e.target)), dlg) !== false) close();
  });
  dlg.showModal();
  return { dlg, close };
}
export const dialogHead = (title, sub, closeLabel = 'Đóng') => `<div class="dialog-head"><div><h3>${title}</h3><p class="muted small">${sub}</p></div><button type="button" class="icon-btn" data-close aria-label="${closeLabel}">✕</button></div>`;

// app: { state, scene, selectUnit, showTab, refresh, floorOf, changeFloor(n, op), undoFloor(unit), unitChanged, showPreview(p), openQuote(o), openDeal(id), leadForm(u, need) }
export function createMoneyUI(app) {
  const { state } = app;
  const store = () => state.store;
  const now = () => monthOf();
  const units = () => [...state.units.values()];
  const A = () => store().assume();
  const planOf = (u) => state.building.plans[u.key];
  const leadsNow = () => store().leads().filter((l) => l.ts > Date.now() - 30 * 86400000 && l.people);
  const ui = { open: new Set(), plan: null, whatIf: null }; // whatIf: a let unit looked at as if the tenant had left

  // ------------------------------------------------------------ first thing the landlord sees
  function hero() {
    const r = rentRoll(units(), now());
    return `<div class="block money-hero">
      <div><span class="small">Mỗi tháng chưa thu được vì ô trống</span><b>${big(r.loss)}</b><span class="small">${r.vacant} ô chưa có hợp đồng · đang thu ${big(r.collect)}/tháng · mô phỏng</span></div>
      <button class="btn btn-primary btn-sm" data-m="money">Xem việc nên làm</button>
    </div>`;
  }

  // ------------------------------------------------------------ cash-flow chart
  function chart(rows) {
    const [W, H, L, B, T] = [340, 168, 34, 18, 8];
    const max = Math.max(...rows.map((r) => r.signed + r.renew + r.deals + r.gap), 1);
    const step = [0.5, 1, 2, 5, 10, 20, 50].find((s) => max / 1e9 / s <= 4) || 100;
    const top = Math.max(max, step * 1e9);
    const y = (v) => T + (H - T - B) * (1 - v / top);
    const bw = (W - L) / rows.length;
    const grid = [];
    for (let v = 0; v <= top / 1e9 + 1e-9; v += step) grid.push(`<line x1="${L}" x2="${W}" y1="${y(v * 1e9).toFixed(1)}" y2="${y(v * 1e9).toFixed(1)}" class="gl"/><text x="${L - 5}" y="${(y(v * 1e9) + 3).toFixed(1)}" text-anchor="end" class="tick">${fmt(v, step < 1 ? 1 : 0)}</text>`);
    const bars = rows
      .map((r, i) => {
        let base = 0;
        const x = L + i * bw + bw * 0.14;
        const segs = SERIES.map(([k, , c]) => {
          const v = r[k];
          const h = y(base) - y(base + v);
          base += v;
          return h < 0.6 ? '' : `<rect x="${x.toFixed(1)}" y="${y(base).toFixed(1)}" width="${(bw * 0.72).toFixed(1)}" height="${Math.max(0.5, h - 1.5).toFixed(1)}" rx="1.5" style="fill:${c}"/>`;
        }).join('');
        const lab = i % 3 === 0 ? `<text x="${(x + bw * 0.36).toFixed(1)}" y="${H - 5}" text-anchor="middle" class="tick">${monthText(r.m).replace('/20', '/')}</text>` : '';
        return `<g class="cf-col" data-i="${i}"><rect x="${(L + i * bw).toFixed(1)}" y="${T}" width="${bw.toFixed(1)}" height="${H - T - B}" class="hit"/>${segs}${lab}</g>`;
      })
      .join('');
    return `<div class="cf-wrap"><svg viewBox="0 0 ${W} ${H}" class="cf-chart" role="img" aria-label="Dòng tiền 12 tháng tới, tỷ đồng mỗi tháng">${grid.join('')}${bars}</svg></div><div class="cf-legend" aria-live="polite">${readout(rows, 0)}</div>`;
  }

  // legend that doubles as the values of the month under the pointer
  const readout = (rows, i) => `<b>Tháng ${monthText(rows[i].m)}</b>${SERIES.map(([k, n, c]) => `<span><i style="background:${c}"></i>${n}<b>${big(rows[i][k])}</b></span>`).join('')}`;

  const TASK = {
    renew: (t, u) => [`Gọi gia hạn ô ${u.id}`, `Hết hạn ${monthText(t.end)}${t.left <= 0 ? ' (tháng này)' : `, còn ${t.left} tháng`}${t.gapPct > 0.04 ? ` · giá đang thấp hơn giá chào ${fmt(t.gapPct * 100)}%` : ''}`, 'Đề nghị gia hạn'],
    overdue: (t, u) => [`Cập nhật hợp đồng ô ${u.id}`, `Hợp đồng đã hết từ ${monthText(t.end)} mà ô vẫn ghi đã thuê`, 'Sửa hợp đồng'],
    fill: (t, u) => [`Tìm cách lấp ô ${u.id}`, `${fmt(u.area)} m², trống ${t.since} tháng, đã mất khoảng ${big(t.lost)}`, 'So phương án'],
    reply: (t, u) => [`Trả lời khách ô ${u.id}`, 'Khách đã trả giá, đang chờ chủ tòa', 'Mở thương vụ'],
    approve: (t, u) => [`Duyệt giá ô ${u.id}`, 'Điều khoản dưới mức sàn, cần người có quyền duyệt', 'Mở thương vụ'],
    sign: (t, u) => [`Ký hợp đồng ô ${u.id}`, 'Hai bên đã thống nhất điều khoản', 'Mở thương vụ'],
    hold: (t, u) => [`Duyệt giữ chỗ ô ${u.id}`, 'Môi giới đang xin giữ cho khách', 'Mở Khách và giá'],
    quote: (t, u) => [`Báo giá cho khách hỏi ô ${u.id}`, 'Khách đã hẹn xem hoặc đang đàm phán, chưa có báo giá', 'Lập báo giá'],
  };
  const todo = () => tasks({ units: units(), deals: store().deals(), holds: store().holds(), leads: leadsNow(), now: now() });

  function renderMoney(host) {
    const list = units();
    const r = rentRoll(list, now());
    const f = forecast(list, store().deals({ open: true }), { now: now(), assume: A() });
    const year = f.reduce((s, x) => s + x.gap, 0);
    const T = todo();
    const roll = list.filter((u) => u.lease).sort((a, b) => lastEnd(a.lease) - lastEnd(b.lease));
    const a = A();
    const num = (k, label, unit, attrs = '') => `<label class="small">${label}<span class="unit-in"><input type="number" data-as="${k}" value="${a[k]}" ${attrs}><em>${unit}</em></span></label>`;
    host.innerHTML = `
      <div class="notice small">Dòng tiền của <b>chủ tòa</b>. Hợp đồng và giá ban đầu là <b>mô phỏng</b>; nhập danh sách hợp đồng của tòa nhà thật để xem số thật (file chỉ đọc trên trình duyệt này).</div>
      <div class="block kpis money-kpis">
        <div class="kpi"><b>${big(r.collect)}</b><span>Đang thu mỗi tháng</span></div>
        <div class="kpi loss"><b>${big(r.loss)}</b><span>Chưa thu được mỗi tháng · ${r.vacant} ô</span></div>
        <div class="kpi"><b>${fmt(r.occMoney * 100)}%</b><span>Tỷ lệ lấp đầy tính theo tiền</span></div>
        <div class="kpi"><b>${fmt(r.wale, 1)} năm</b><span>Thời hạn hợp đồng còn lại, bình quân</span></div>
      </div>
      <div class="block"><h3>Việc nên làm trước</h3>
        <p class="small muted" style="margin:2px 0 6px">Xếp theo số tiền thuê mỗi tháng bị ảnh hưởng và độ gấp.</p>
        <div class="todo">${
          T.map((t, i) => {
            const u = state.units.get(t.unit);
            const [title, why, btn] = TASK[t.kind](t, u);
            return `<div class="todo-item"><span class="todo-n">${i + 1}</span><div><a href="#" data-unit="${esc(u.id)}"><b>${esc(title)}</b></a><span class="small muted">${esc(why)}</span></div><div class="todo-r"><b>${big(t.value)}</b><span class="small muted">/tháng</span><button class="btn btn-ghost btn-sm" data-m="task" data-kind="${t.kind}" data-id="${esc(t.unit)}" data-ref="${esc(t.deal || t.lead || '')}">${btn}</button></div></div>`;
          }).join('') || '<p class="small muted">Không có việc gấp.</p>'
        }</div>
      </div>
      <div class="block card-s"><div class="row between wrap gap-s"><b>Dòng tiền 12 tháng tới</b><span class="small muted">tỷ đồng / tháng</span></div>
        ${chart(f)}
        <p class="small" style="margin:6px 0 0">Nếu không có thêm khách mới, 12 tháng tới còn <b>${big(year)}</b> tiền thuê chưa thu được. Các ô trống chưa có thương vụ không được tính là sẽ có khách.</p>
        <details data-d="table" ${ui.open.has('table') ? 'open' : ''}><summary class="small">Xem bảng số</summary><div class="map-table"><table class="data-table num-t"><thead><tr><th>Tháng</th><th>Đã ký</th><th>Gia hạn</th><th>Đàm phán</th><th>Không thu được</th></tr></thead><tbody>${f.map((x) => `<tr><td>${monthText(x.m)}</td>${SERIES.map(([k]) => `<td>${fmt(x[k] / 1e6)}</td>`).join('')}</tr>`).join('')}</tbody></table></div><span class="small muted">triệu đồng</span></details>
      </div>
      <div class="block card-s"><b>Hợp đồng hết hạn khi nào</b>
        <div class="exp-bar">${EXPIRY.map((e) => (r.buckets[e.key].area ? `<i style="flex-grow:${r.buckets[e.key].area};background:${e.color}" title="${e.label}: ${r.buckets[e.key].n} ô, ${fmt(r.buckets[e.key].area)} m²"></i>` : '')).join('')}</div>
        ${EXPIRY.map((e) => `<div class="exp-row small"><i style="background:${e.color}"></i><span>${e.label}</span><span class="muted">${r.buckets[e.key].n} ô · ${fmt(r.buckets[e.key].area)} m²</span><b>${big(r.buckets[e.key].rent)}</b></div>`).join('')}
        <p class="small muted" style="margin:6px 0 0">Mô hình 3D đang tô đúng các màu này. Bấm vào từng khối để mở ô. Số tiền là tiền thuê mỗi tháng.</p>
      </div>
      <div class="block">
        <div class="row between wrap gap-s"><h3 style="margin:0">Danh sách hợp đồng (${roll.length})</h3><div class="row gap-s"><button class="btn btn-ghost btn-sm" data-m="export">⬇ Xuất Excel (CSV)</button><label class="btn btn-ghost btn-sm" for="roll-file">⬆ Nhập</label><input type="file" id="roll-file" accept=".csv,text/csv" class="vh"></div></div>
        <div class="adm-list" style="max-height:300px">${roll
          .map((u) => {
            const e = EXPIRY.find((x) => x.key === expiryKey(u, now()));
            const cur = rentOf({ ...u.lease, free: 0 }, Math.min(now(), leaseEnd(u.lease))) || u.lease.rent;
            return `<div class="adm-item lease-row"><i style="background:${e.color}"></i><div><a href="#" data-unit="${esc(u.id)}"><b>${esc(u.id)}</b></a> <span class="small muted">${esc(u.tenant || 'Chưa ghi tên')}</span><br><span class="small">đến ${monthText(leaseEnd(u.lease))}${u.lease.next ? `, gia hạn tới ${monthText(leaseEnd(u.lease.next))}` : ''} · ${fmt(cur)} đ/m²${u.lease.assumed ? ' · <span class="warn-t">chưa nhập hợp đồng</span>' : ''}</span></div><button class="btn btn-ghost btn-sm" data-m="lease" data-id="${esc(u.id)}">Sửa</button></div>`;
          })
          .join('')}</div>
      </div>
      <details class="block card-s" data-d="assume" ${ui.open.has('assume') ? 'open' : ''}><summary><b>Giả định đang dùng</b> <span class="small muted">sửa theo tòa nhà của anh/chị</span></summary>
        <div class="form-grid" style="margin-top:8px">
          ${num('renew', 'Khách hết hạn sẽ ở lại', '%', 'min="0" max="100"')}
          ${num('gap', 'Nếu khách đi, trống thêm', 'tháng', 'min="0" max="24"')}
          ${num('conv', 'Khách hỏi phù hợp sẽ ký', '%', 'min="1" max="100"')}
          ${num('m2pp', 'Diện tích mỗi người', 'm²', 'min="4" max="20" step="0.5"')}
          ${num('elastic', 'Rẻ hơn 1% thì dễ ký hơn', '%', 'min="0" max="20" step="0.5"')}
          ${num('discount', 'Lãi suất quy đổi', '%/năm', 'min="0" max="40"')}
          ${num('horizon', 'So sánh trong', 'tháng', 'min="12" max="120" step="12"')}
          ${num('floor', 'Mức sàn được tự chốt', '% giá chào', 'min="50" max="100"')}
        </div>
        <p class="small muted">Chi phí chia ô: vách ${fmt(a.wall / 1e6, 1)} triệu/m, cửa ${fmt(a.door / 1e6)} triệu, tách điện lạnh và báo cháy ${fmt(a.fit / 1e3)} nghìn/m² (mô phỏng). Các tỷ lệ là giả định, cần thay bằng số liệu cho thuê thật của tòa nhà.</p>
        <button class="btn btn-ghost btn-sm" data-m="assume-reset">Về giá trị ban đầu</button>
      </details>`;
    host.querySelectorAll('details[data-d]').forEach((d) => d.addEventListener('toggle', () => ui.open[d.open ? 'add' : 'delete'](d.dataset.d)));
    host.querySelectorAll('[data-as]').forEach((i) =>
      i.addEventListener('change', () => {
        const v = Number(i.value);
        const lo = Number(i.min || 0);
        const hi = Number(i.max || 1e9);
        if (i.value === '' || !Number.isFinite(v)) return (i.value = a[i.dataset.as]);
        store().setSettings({ assume: { ...(store().settings().assume || {}), [i.dataset.as]: Math.max(lo, Math.min(hi, v)) } });
        app.refresh();
      }),
    );
    host.querySelector('#roll-file').addEventListener('change', importRoll);
    const wrap = host.querySelector('.cf-wrap');
    const show = (e) => {
      const g = e.target.closest?.('.cf-col');
      wrap.querySelectorAll('.cf-col.on').forEach((x) => x.classList.remove('on'));
      (g || wrap.querySelector('.cf-col')).classList.add('on');
      host.querySelector('.cf-legend').innerHTML = readout(f, Number(g?.dataset.i || 0));
    };
    show({ target: wrap });
    wrap.addEventListener('pointermove', show);
    wrap.addEventListener('pointerdown', show);
    wrap.addEventListener('pointerleave', () => show({ target: wrap }));
  }

  async function importRoll(e) {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 5e6) return toast('File quá lớn cho danh sách hợp đồng (trên 5 MB).', 'warn');
    if (/\.xlsx?$/i.test(file.name)) return toast('Trong Excel, chọn Save As → CSV UTF-8 rồi nhập lại file đó.', 'warn', 6000);
    const { changes, errors } = readRentRoll(await file.text(), units());
    if (!changes.length) return toast(errors[0] || 'File không có hợp đồng nào khớp với tòa nhà.', 'warn', 7000);
    const n = changes.filter((c) => c.status === 'leased').length;
    openDialog(
      `<form class="contact-form">${dialogHead('Nhập danh sách hợp đồng', esc(file.name))}
        <p>Sẽ cập nhật <b>${changes.length}</b> ô: ${n} ô có hợp đồng, ${changes.length - n} ô chuyển thành trống. Các ô không có trong file giữ nguyên.</p>
        ${errors.length ? `<div class="notice warn small"><b>${errors.length} dòng bị bỏ qua:</b><br>${errors.slice(0, 6).map(esc).join('<br>')}${errors.length > 6 ? `<br>… và ${errors.length - 6} dòng nữa` : ''}</div>` : ''}
        <div class="row gap-s end"><button type="button" class="btn btn-ghost" data-close>Hủy</button><button type="submit" class="btn btn-primary">Cập nhật</button></div></form>`,
      () => {
        for (const { id, ...patch } of changes) store().setUnit(id, { ...patch, ready: patch.status === 'leased' ? null : (state.units.get(id).ready ?? null), heldBy: null });
        app.unitsChanged();
        toast(`Đã cập nhật ${changes.length} ô từ file.`, 'ok', 4000);
      },
    );
  }

  function leaseForm(u) {
    const l = u.lease || { start: now(), months: 36, rent: u.price, esc: 0 };
    openDialog(
      `<form class="contact-form">${dialogHead(`Hợp đồng ô ${esc(u.id)}`, `${fmt(u.area)} m² · giá chào ${fmt(u.price)} đ/m²/tháng`)}
        <label>Khách thuê<input name="tenant" value="${esc(u.tenant || '')}"></label>
        <div class="grid-2">
          <label>Bắt đầu<input name="start" value="${monthText(l.start)}" placeholder="mm/yyyy" required></label>
          <label>Kết thúc<input name="end" value="${monthText(leaseEnd(l))}" placeholder="mm/yyyy" required></label>
          <label>Giá thuê (đ/m²/tháng)<input name="rent" type="number" min="0" step="1000" value="${l.rent}" required></label>
          <label>Tăng giá (%/năm)<input name="esc" type="number" min="0" max="30" step="0.5" value="${l.esc || 0}"></label>
        </div>
        <p class="dlg-err small" role="alert" hidden></p>
        <div class="row gap-s end"><button type="button" class="btn btn-ghost" data-close>Hủy</button><button type="submit" class="btn btn-primary">Lưu</button></div></form>`,
      (f, dlg) => {
        const s = parseDate(f.start);
        const e = parseDate(f.end);
        const err = !s || !e ? 'Ngày cần dạng mm/yyyy.' : e.m < s.m ? 'Ngày kết thúc trước ngày bắt đầu.' : '';
        if (err) {
          Object.assign(dlg.querySelector('.dlg-err'), { textContent: err, hidden: false });
          return false;
        }
        const { next, assumed, ...rest } = l;
        store().setUnit(u.id, { status: 'leased', tenant: f.tenant.trim(), ready: null, lease: { free: 0, deposit: 3, ...rest, start: s.m, months: e.m - s.m + 1, rent: Math.max(0, Number(f.rent) || 0), esc: Math.max(0, Number(f.esc) || 0), ...(next && next.start > e.m ? { next } : {}) } });
        app.unitsChanged();
        toast(`Đã lưu hợp đồng ô ${u.id}.`, 'ok');
      },
    );
  }

  // ------------------------------------------------------------ what to do with an empty space
  const geo = new Map(); // workable partitions per plan and unit
  const optionsFor = (u) => {
    const k = `${state.bid}|${u.key}|${u.label}|${planOf(u).walls.length}`;
    if (!geo.has(k)) geo.set(k, splitOptions(planOf(u), u.label));
    return geo.get(k);
  };
  const many = new Map(); // the same space in 3 to 6 units
  const manyFor = (u) => {
    const k = `${state.bid}|${u.key}|${u.label}|${planOf(u).walls.length}`;
    if (!many.has(k)) many.set(k, [3, 4, 5, 6].map((n) => splitMany(planOf(u), u.label, n)).filter(Boolean));
    return many.get(k);
  };
  const others = (...ids) => units().filter((x) => isOffice(x) && x.status === 'vacant' && !ids.includes(x.id)).map((x) => x.area);
  const works = (s, area, a) => s.wall * a.wall + (s.newDoors + s.moved.length) * a.door + area * a.fit;

  // every way to fill the space, valued over the same period
  function compare(u, P) {
    const a = A();
    const leads = leadsNow();
    const commission = store().settings().commission;
    // how long this size has been standing empty: the unit's own history, or that of similar units for a new size
    const age = (x) => Math.max(0, now() - (x.vacantSince ?? now()));
    const similar = (area) => {
      const free = units().filter((x) => isOffice(x) && x.status === 'vacant' && !x.parents);
      const near = free.filter((x) => x.area > area * 0.75 && x.area < area * 1.33);
      const s = (near.length ? near : free).map(age); // no unit of that size on offer: the building's average
      return s.length ? s.reduce((p, q) => p + q, 0) / s.length : 0;
    };
    const own = u.parents ? similar(u.area) : age(u);
    const at = (area, stock, price, free = 0, extra = 0, since = own) => {
      const d = demand(area, leads, stock, { assume: a });
      return { area, price, free, asks: d.asks, wait: waitMonths(d.rate, { price, asking: u.price, free, since }, a) + extra };
    };
    const rest = others(u.id);
    const opts = [];
    const push = (key, name, note, option) => opts.push({ key, name, note, option: { commission, ...option }, r: evaluate({ commission, ...option }, a) });
    push('wait', 'Giữ nguyên, chờ khách thuê cả ô', '', { parts: [at(u.area, rest, u.price)] });
    push('cut', `Giảm giá ${fmt(P.cut)}%`, `còn ${fmt(u.price * (1 - P.cut / 100))} đ/m²`, { parts: [at(u.area, rest, Math.round(u.price * (1 - P.cut / 100)))] });
    push('free', `Miễn phí ${P.free} tháng đầu`, 'giá niêm yết giữ nguyên', { parts: [at(u.area, rest, u.price, P.free)] });
    if (P.split) {
      const ps = P.split.parts;
      const sizes = ps.map((p) => p.area);
      const name = ps.length === 2 ? `Chia thành ${fmt(sizes[0])} m² + ${fmt(sizes[1])} m²` : `Chia thành ${ps.length} ô, ${fmt(Math.min(...sizes))}–${fmt(Math.max(...sizes))} m²`;
      push('split', name, `chi phí khoảng ${big(works(P.split, u.area, a))}, thi công 1 tháng`, { parts: sizes.map((x, i) => at(x, [...rest, ...sizes.filter((_, j) => j !== i)], u.price, 0, 1, similar(x))), capex: works(P.split, u.area, a) });
    }
    if (P.merge) {
      const v = state.units.get(P.merge);
      const area = u.area + v.area;
      const r2 = others(u.id, v.id);
      const price = Math.round((u.price * u.area + v.price * v.area) / area);
      const cut = sharedEdges(u.poly, v.poly).reduce((s, e) => s + Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]), 0);
      const option = { parts: [at(area, r2, price, 0, 0.5, similar(area))], capex: cut * a.strip + area * a.fit * 0.4, commission };
      const alone = evaluate({ parts: [at(v.area, others(v.id), v.price, 0, 0, v.parents ? similar(v.area) : age(v))], commission }, a);
      const r = evaluate(option, a);
      // comparable with the others: what this space adds on top of its neighbour being let alone
      opts.push({ key: 'merge', name: `Gộp với ô ${v.id} thành ${fmt(area)} m²`, note: `chi phí khoảng ${big(option.capex)}; đã trừ phần ô ${v.id} tự cho thuê`, option, r: { ...r, npv: r.npv - alone.npv } });
    }
    // an enquiry that suits both halves is still one enquiry
    const either = P.split ? leads.reduce((s, l) => s + Math.max(...P.split.parts.map((p) => suits(p.area, l.people * a.m2pp))), 0) : 0;
    const wait = opts[0];
    opts.forEach((o) => (o.gain = o.r.npv - wait.r.npv));
    const best = opts.reduce((m, o) => (o.r.npv > m.r.npv ? o : m));
    return { opts: [wait, ...opts.slice(1).sort((x, y) => y.r.npv - x.r.npv)], best, even: best === wait ? null : breakEven(wait.option, best.r.npv, a), a, own, either };
  }

  function planState(u) {
    if (ui.plan?.unit !== u.id || ui.plan.key !== u.key) {
      const splits = optionsFor(u);
      const more = manyFor(u);
      const near = neighbours(planOf(u), u.label)
        .map((label) => units().find((x) => x.floor === u.floor && x.label === label))
        .filter((x) => x?.status === 'vacant' && applyMergeOk(u, x));
      ui.plan = { unit: u.id, key: u.key, cut: 8, free: 2, splits, more, two: null, split: null, near, merge: null, show: null };
      // try every partition and every neighbour, keep what brings in the most
      const top = (list, key, field) => {
        let v = -Infinity;
        for (const x of list) {
          const o = compare(u, { ...ui.plan, split: null, merge: null, [key]: x }).opts.find((q) => q.key === key);
          if (o && o.r.npv > v) {
            v = o.r.npv;
            ui.plan[field] = x;
          }
        }
      };
      top(splits, 'split', 'two');
      top([ui.plan.two, ...more].filter(Boolean), 'split', 'split');
      ui.plan.best = ui.plan.split?.parts.length;
      top(near.map((x) => x.id), 'merge', 'merge');
    }
    return ui.plan;
  }
  const mergeOk = new Map();
  function applyMergeOk(u, v) {
    const k = `${state.bid}|${u.key}|${[u.label, v.label].sort().join('|')}`;
    if (!mergeOk.has(k)) mergeOk.set(k, !!applyMerge(planOf(u), [u.label, v.label]));
    return mergeOk.get(k);
  }

  function planCard(u) {
    const P = planState(u);
    const c = compare(u, P);
    const max = Math.max(...c.opts.map((o) => o.r.npv), 1);
    const w = c.opts[0];
    const asks = w.option.parts[0].asks;
    const btn = (o) =>
      o.key === 'split' || o.key === 'merge'
        ? `<button class="btn btn-ghost btn-sm" data-m="show" data-k="${o.key}" aria-pressed="${P.show === o.key}">${P.show === o.key ? 'Đang xem trên 3D' : 'Xem trên 3D'}</button>`
        : o.key === 'cut'
          ? `<label class="small opt-in">giảm <input type="number" data-pl="cut" min="1" max="40" value="${P.cut}"> %</label>`
          : o.key === 'free'
            ? `<label class="small opt-in">tặng <input type="number" data-pl="free" min="1" max="12" value="${P.free}"> tháng</label>`
            : '';
    const letNow = u.status === 'leased';
    const waits = (o) => {
      const ws = o.option.parts.map((p) => p.wait);
      return ws.length > 2 ? `ô đầu có khách sau khoảng ${months(Math.min(...ws))}, kín hết sau ${months(Math.max(...ws))}` : `có khách sau khoảng ${ws.map(months).join(' và ')}`;
    };
    return `<div class="block card-s plan-card">
      <div class="row between gap-s"><b>📈 ${letNow ? 'Nếu khách trả mặt bằng này' : 'Phương án lấp ô này'}</b><span class="small muted">sau ${c.a.horizon} tháng</span></div>
      <p class="small" style="margin:6px 0">${
        c.best.key === 'wait'
          ? `Với nhu cầu hiện tại, <b>giữ nguyên và chờ</b> là phương án thu được nhiều nhất.`
          : c.best.gain < Math.abs(w.r.npv) * 0.03
            ? `Các phương án <b>gần ngang nhau</b>; ${esc(c.best.name.charAt(0).toLowerCase() + c.best.name.slice(1))} nhỉnh hơn chờ khoảng <b>${big(c.best.gain)}</b>.`
            : `Nên <b>${esc(c.best.name.charAt(0).toLowerCase() + c.best.name.slice(1))}</b>: thu thêm khoảng <b>${big(c.best.gain)}</b> so với chờ. ${c.even == null ? 'Kể cả có khách thuê cả ô ngay, chờ vẫn không lợi hơn.' : `Chờ chỉ lợi hơn nếu ký được khách thuê cả ô <b>trong ${months(c.even)}</b> tới.`}`
      }</p>
      <div class="opts">${c.opts
        .map(
          (o) => `<div class="opt${o === c.best ? ' best' : ''}">
          <div class="row between gap-s"><span><b>${esc(o.name)}</b>${o === c.best ? ` <span class="pill" style="--c:#237a52">${c.best.gain > 0 && c.best.gain < Math.abs(w.r.npv) * 0.03 ? 'Nhỉnh hơn' : 'Nên làm'}</span>` : ''}</span><b class="opt-v">${big(o.r.npv)}</b></div>
          <div class="opt-bar"><i style="width:${Math.max(0, (o.r.npv / max) * 100).toFixed(1)}%"></i></div>
          <div class="row between gap-s wrap"><span class="small muted">${waits(o)}${o.note ? ` · ${esc(o.note)}` : ''}</span>${btn(o)}</div>
        </div>`,
        )
        .join('')}</div>
      <div id="plan-show">${showHTML(u, P)}</div>
      ${!P.splits.length ? '<p class="small muted" style="margin:6px 0 0">Ô này không chia được: mỗi phần cần tối thiểu 40 m², có cửa sổ và cửa riêng ra hành lang.</p>' : ''}
      <p class="small muted" style="margin:6px 0 0">Căn cứ: 30 ngày qua có khoảng <b>${fmt(asks, 1)}</b> khách hỏi hợp cỡ ${fmt(u.area)} m²${c.opts.find((o) => o.key === 'split') ? `, và <b>${fmt(c.either, 1)}</b> khách hợp cỡ một trong ${P.split.parts.length > 2 ? 'các' : 'hai'} ô sau khi chia` : ''} (dữ liệu mô phỏng)${c.own >= 1 ? `; ${u.parents ? 'các ô cỡ này' : 'ô này'} đã trống ${fmt(c.own)} tháng nên thời gian chờ được tính dài thêm` : ''}. Số tiền là giá trị quy về hiện tại, đã trừ chi phí cải tạo và hoa hồng. Đây là ước tính để so sánh, không phải cam kết.</p>
      <div class="row gap-s wrap" style="margin-top:8px">${letNow ? `<button class="btn btn-primary btn-sm" data-m="leave" data-id="${esc(u.id)}">Ghi nhận khách trả mặt bằng</button><button class="btn btn-ghost btn-sm" data-m="whatif" data-id="${esc(u.id)}">Đóng</button>` : `<button class="btn btn-primary btn-sm" data-m="quote" data-id="${esc(u.id)}">📝 Lập báo giá</button>`}</div>
    </div>`;
  }

  function showHTML(u, P) {
    if (P.show === 'split' && P.split) {
      const s = P.split;
      const i = P.splits.findIndex((x) => x.axis === s.axis && x.at === s.at);
      const seats = P.seats || [];
      const counts = [...(P.two ? [2] : []), ...P.more.map((x) => x.n)];
      return `<div class="split-box">
        ${counts.length > 1 ? `<div class="row between gap-s"><span class="small">Số ô sau khi chia</span><div class="seg" role="group" aria-label="Số ô sau khi chia">${counts.map((n) => `<button data-m="split-n" data-n="${n}" aria-pressed="${n === s.parts.length}"${n === P.best ? ' title="Máy đề xuất"' : ''}>${n}${n === P.best ? ' ★' : ''}</button>`).join('')}</div></div>` : ''}
        ${s.n ? '' : `<label class="small">Vị trí vách ngăn<input type="range" data-pl="at" min="0" max="${P.splits.length - 1}" value="${i}" ${P.splits.length < 2 ? 'disabled' : ''}></label>`}
        <div class="split-parts">${s.parts.map((p, k) => `<div style="--c:${PART_COLORS[k]}"><b>${fmt(p.area)} m²</b><span class="small">${seats[k] ?? '…'} chỗ · ${p.windows} cửa sổ<br>${p.door.isNew ? 'mở cửa mới ra hành lang' : 'giữ cửa hiện có'}</span></div>`).join('')}</div>
        <p class="small muted" style="margin:0">Vách ${fmt(s.wall, 1)} m, ${s.newDoors} cửa mới${s.moved.length ? `, bịt ${s.moved.length} cửa cũ` : ''}. ${counts.length > 1 ? '★ là số ô thu được nhiều nhất. ' : ''}${s.n ? 'Máy chia gần đều; ô nào cũng có cửa sổ và cửa riêng ra hành lang, vách không cắt vào kính. Muốn tự chọn chỗ đặt vách: chọn 2, kéo vách, rồi chia tiếp từng nửa.' : `Máy đã thử ${P.splits.length} vị trí vách hợp lệ (không cắt vào kính, không cắt phòng có sẵn) và chọn vị trí thu được nhiều nhất; kéo để tự chọn.`} Lối thoát nạn và PCCC cần đơn vị thiết kế xác nhận.</p>
        ${u.status === 'leased' ? '<p class="small" style="margin:0"><b>Đang xem thử.</b> Khách vẫn thuê, chưa có gì thay đổi.</p>' : `<button class="btn btn-primary btn-sm" data-m="do-split" data-id="${esc(u.id)}">${s.n ? `Chia thành ${s.n} ô` : 'Chia ô này'}</button>`}
      </div>`;
    }
    if (P.show === 'merge' && P.merge) {
      const v = state.units.get(P.merge);
      return `<div class="split-box">
        ${P.near.length > 1 ? `<label class="small">Gộp với<select data-pl="merge">${P.near.map((x) => `<option value="${esc(x.id)}" ${x.id === P.merge ? 'selected' : ''}>${esc(x.id)} · ${fmt(x.area)} m²</option>`).join('')}</select></label>` : ''}
        <p class="small muted" style="margin:0">Bỏ đoạn vách đỏ giữa hai ô, giữ cả hai cửa vào. ${fmt(u.area + v.area)} m²${P.seats ? `, khoảng ${P.seats[0]} chỗ` : ''}.</p>
        <button class="btn btn-primary btn-sm" data-m="do-merge" data-id="${esc(u.id)}">Gộp hai ô</button>
      </div>`;
    }
    return '';
  }

  // draw the choice on the open floor: tinted halves, new wall and doors, desks for both
  function drawPreview(u) {
    const P = ui.plan;
    if (!P?.show || P.unit !== u.id) return app.showPreview(null);
    const plan = planOf(u);
    if (P.show === 'split') {
      const r = P.split.n ? { plan: P.split.plan, names: P.split.parts.map((p) => p.name) } : applySplit(plan, P.split);
      if (!r) return app.showPreview(null);
      const by = P.split.parts.map((p) => (p.name && r.plan.areas.find((x) => x.name === p.name)) || r.names.map((n) => r.plan.areas.find((x) => x.name === n)).find((x) => Math.abs(x.area - p.area) < 0.5 && samePlace(x.poly, p.poly)) || r.plan.areas.find((x) => x.name === r.names[0]));
      const fits = by.map((x) => fitOut(r.plan, x, state.density));
      P.seats = fits.map((f) => f.seats);
      app.showPreview({ parts: P.split.parts.map((p, k) => ({ poly: p.poly, color: PART_COLORS[k], title: `${fmt(p.area)} m²`, sub: `${P.seats[k]} chỗ`, door: p.door })), walls: P.split.walls, hide: [u.id], fit: { pairs: fits.flatMap((f) => f.pairs), rooms: [] } });
    } else {
      const v = state.units.get(P.merge);
      const r = applyMerge(plan, [u.label, v.label]);
      if (!r) return app.showPreview(null);
      const m = r.plan.areas.find((x) => x.name === r.names[0]);
      const f = fitOut(r.plan, m, state.density);
      P.seats = [f.seats];
      app.showPreview({ parts: [{ poly: m.poly, color: PART_COLORS[0], title: `${fmt(m.area)} m²`, sub: `${f.seats} chỗ` }], gone: sharedEdges(u.poly, v.poly), hide: [u.id, v.id], fit: { pairs: f.pairs, rooms: [] } });
    }
  }
  const samePlace = (a, b) => {
    const c = (p) => p.reduce((s, q) => [s[0] + q[0] / p.length, s[1] + q[1] / p.length], [0, 0]);
    const [x, y] = [c(a), c(b)];
    return Math.hypot(x[0] - y[0], x[1] - y[1]) < 0.5;
  };

  // a space somebody asked for that is not on offer: cut a bigger one or join two
  function findSpace(need) {
    const out = [];
    const seen = new Set();
    const free = units().filter((u) => isOffice(u) && u.status === 'vacant');
    const want = need.people * A().m2pp;
    for (const u of free.filter((x) => x.area > want * 1.35).sort((a, b) => a.area - b.area)) {
      const k = `${u.key}|${u.label}`;
      if (seen.has(k) || out.length >= 2) continue;
      seen.add(k);
      const list = optionsFor(u);
      for (const share of [want / u.area, (want / u.area) * 1.2]) {
        const s = bestSplit(list, share);
        const r = s && applySplit(planOf(u), s);
        if (!r) continue;
        const hit = r.names.map((n) => r.plan.areas.find((x) => x.name === n)).map((x) => ({ x, fit: fitForNeed(r.plan, { ...x, label: x.name }, need) })).filter((h) => h.fit.fits).sort((p, q) => p.x.area - q.x.area)[0];
        if (!hit || hit.x.area > u.area * 0.8) continue;
        out.push({ kind: 'split', unit: u.id, area: hit.x.area, seats: hit.fit.seats, axis: s.axis, at: s.at });
        break;
      }
    }
    if (!free.some((u) => u.area >= want)) {
      for (const u of free) {
        for (const label of neighbours(planOf(u), u.label)) {
          const v = free.find((x) => x.floor === u.floor && x.label === label && x.id > u.id);
          const k = v && `${u.key}|${u.label}|${v.label}`;
          if (!v || seen.has(k) || out.length >= 3 || !applyMergeOk(u, v)) continue;
          seen.add(k);
          const r = applyMerge(planOf(u), [u.label, v.label]);
          const x = r.plan.areas.find((q) => q.name === r.names[0]);
          const fit = fitForNeed(r.plan, { ...x, label: x.name }, need);
          if (fit.fits) out.push({ kind: 'merge', unit: u.id, other: v.id, area: x.area, seats: fit.seats });
        }
      }
    }
    return out;
  }
  function spaceHTML(list) {
    if (!list?.length) return '';
    const own = state.role === 'owner';
    return `<div class="space-sug"><b class="small">${app.L(own ? 'Hoặc tạo ô đúng cỡ khách cần' : 'Chủ tòa có thể làm ô đúng cỡ bạn cần', own ? 'Or make a unit of the right size' : 'The landlord can make a unit of your size')}</b>${list
      .map((s, i) => `<button data-m="space" data-i="${i}"><span>${s.kind === 'split' ? app.L(`Chia ô ${esc(s.unit)}`, `Split unit ${esc(s.unit)}`) : app.L(`Gộp ô ${esc(s.unit)} và ${esc(s.other)}`, `Join units ${esc(s.unit)} and ${esc(s.other)}`)}</span><span class="small muted">≈ ${fmt(s.area)} m² · ${s.seats} ${app.L('chỗ', 'seats')}</span></button>`)
      .join('')}</div>`;
  }

  // ------------------------------------------------------------ card in the unit panel
  function unitCard(u) {
    if (state.role !== 'owner') return '';
    const f = app.floorOf(u.floor);
    const made = undoable(f.done || [], u.label);
    const undo = made ? `<div class="lay-draft small"><span>${u.parents?.length > 1 ? 'Ô này được gộp' : 'Ô này được chia ra'} từ ${esc((u.parents || []).join(', '))}</span><button class="btn btn-ghost btn-sm" data-m="undo" data-id="${esc(u.id)}">↶ Trả lại như cũ</button></div>` : '';
    if (u.status === 'leased' && u.lease) {
      const l = u.lease;
      const cur = rentOf({ ...l, free: 0 }, Math.min(now(), leaseEnd(l))) || l.rent;
      const left = monthsLeft(l, now());
      const e = EXPIRY.find((x) => x.key === expiryKey(u, now()));
      const open = store().deals({ unit: u.id, open: true })[0];
      return `${undo}<div class="block card-s"><div class="row between"><b>📑 Hợp đồng đang chạy</b><span class="pill" style="--c:${e.color}">còn ${Math.max(0, left)} tháng</span></div>
        <table class="kv">
          <tr><td>Khách thuê</td><td>${esc(u.tenant || '—')}</td></tr>
          <tr><td>Thời hạn</td><td>${monthText(l.start)} – ${monthText(leaseEnd(l))}${l.next ? `<br><span class="small">đã gia hạn tới <b>${monthText(leaseEnd(l.next))}</b>, ${fmt(l.next.rent)} đ/m²</span>` : ''}</td></tr>
          <tr><td>Giá đang trả</td><td>${fmt(cur)} đ/m² · ${cur < u.price ? `thấp hơn giá chào ${fmt((1 - cur / u.price) * 100)}%` : 'bằng hoặc cao hơn giá chào'}</td></tr>
          <tr><td>Mỗi tháng</td><td><b>${big(cur * u.area)}</b>${l.assumed ? ' <span class="warn-t small">chưa nhập hợp đồng</span>' : ''}</td></tr>
        </table>
        <div class="row gap-s wrap" style="margin-top:8px">${open ? `<button class="btn btn-primary btn-sm" data-m="deal" data-id="${esc(open.id)}">Mở đề nghị gia hạn</button>` : l.next ? '' : `<button class="btn ${left <= 12 ? 'btn-primary' : 'btn-ghost'} btn-sm" data-m="renew" data-id="${esc(u.id)}">Đề nghị gia hạn</button>`}<button class="btn btn-ghost btn-sm" data-m="lease" data-id="${esc(u.id)}">Sửa hợp đồng</button><button class="btn btn-ghost btn-sm" data-m="whatif" data-id="${esc(u.id)}" aria-pressed="${ui.whatIf === u.id}">Nếu khách trả sàn?</button></div></div>${ui.whatIf === u.id ? planCard(u) : ''}`;
    }
    const left = u.was && u.status === 'vacant' ? `<div class="lay-draft small"><span>${esc(u.was.tenant || 'Khách cũ')} đã trả mặt bằng, mỗi tháng hụt <b>${big(u.was.monthly)}</b></span><button class="btn btn-ghost btn-sm" data-m="stay" data-id="${esc(u.id)}">↶ Hoàn tác</button></div>` : '';
    const open = store().deals({ unit: u.id, open: true });
    const deals = open.length ? `<div class="block card-s row between gap-s"><span class="small">Có ${open.length} thương vụ đang chạy cho ô này</span><button class="btn btn-primary btn-sm" data-m="deal" data-id="${esc(open[0].id)}">Mở</button></div>` : '';
    return undo + left + deals + (u.status === 'vacant' && isOffice(u) ? planCard(u) : '');
  }
  function wireUnit(host, u) {
    if (ui.whatIf && ui.whatIf !== u.id) ui.whatIf = null;
    if (state.role !== 'owner' || (u.status !== 'vacant' && ui.whatIf !== u.id)) return app.showPreview(null);
    const card = host.querySelector('.plan-card');
    if (!card) return;
    drawPreview(u);
    if (ui.plan.show) card.querySelector('#plan-show').innerHTML = showHTML(u, ui.plan);
    const redraw = () => {
      const c = document.createElement('div');
      c.innerHTML = planCard(u);
      card.querySelector('.opts').replaceWith(c.querySelector('.opts'));
      card.querySelector('p').replaceWith(c.querySelector('p'));
    };
    let raf = 0;
    card.addEventListener('input', (e) => {
      const k = e.target.dataset.pl;
      if (k !== 'at') return;
      ui.plan.split = ui.plan.two = ui.plan.splits[Number(e.target.value)];
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        drawPreview(u);
        const c = document.createElement('div');
        c.innerHTML = showHTML(u, ui.plan);
        card.querySelector('.split-parts').replaceWith(c.querySelector('.split-parts'));
        card.querySelector('.split-box p').replaceWith(c.querySelector('.split-box p'));
        redraw();
      });
    });
    card.addEventListener('change', (e) => {
      const k = e.target.dataset.pl;
      if (k === 'cut' || k === 'free') {
        ui.plan[k] = Math.max(1, Math.min(k === 'cut' ? 40 : 12, Math.round(Number(e.target.value) || 1)));
        redraw();
      }
      if (k === 'merge') {
        ui.plan.merge = e.target.value;
        app.refreshUnit();
      }
    });
  }

  // the tenant leaves: the space goes back on offer, the old contract is kept so that this can be taken back
  function leave(u) {
    if (store().deals({ unit: u.id, open: true }).length) return toast(`Ô ${u.id} đang có thương vụ, hãy kết thúc trước.`, 'warn', 5000);
    const l = u.lease;
    const cur = rentOf({ ...l, free: 0 }, Math.min(now(), leaseEnd(l))) || l.rent;
    const left = Math.max(0, monthsLeft(l, now()));
    openDialog(
      `<form class="contact-form">${dialogHead('Khách trả mặt bằng', `Ô ${esc(u.id)} · ${fmt(u.area)} m² · ${esc(u.tenant || 'khách thuê')}`)}
        <p>Ô chuyển thành <b>đang trống</b>, chào thuê lại từ ${monthText(now() + 1)}. Mỗi tháng hụt <b>${big(cur * u.area)}</b>${left ? `; hợp đồng còn ${left} tháng, tiền cọc và phạt trả sớm xử lý theo hợp đồng` : ''}.</p>
        <p class="small muted">Có thể hoàn tác ngay trong ô này. Dữ liệu là mô phỏng.</p>
        <div class="row gap-s end"><button type="button" class="btn btn-ghost" data-close>Hủy</button><button type="submit" class="btn btn-primary">Ghi nhận</button></div></form>`,
      () => {
        store().setUnit(u.id, { status: 'vacant', tenant: '', ready: monthText(now() + 1), heldBy: null, was: { tenant: u.tenant, lease: l, monthly: cur * u.area } });
        const show = ui.plan?.unit === u.id ? ui.plan.show : null;
        ui.whatIf = null;
        ui.plan = null;
        app.unitsChanged();
        openPlan(u.id, show || (planState(u).split ? 'split' : null));
        toast(`Đã ghi nhận trả mặt bằng ô ${u.id}. Dòng tiền và mô hình đã đổi theo.`, 'ok', 5000);
      },
    );
  }

  function openPlan(id, show = null, at = null) {
    const u = state.units.get(id);
    if (!u) return;
    app.selectUnit(id, { fly: true });
    if (!isOffice(u)) return; // splitting and desk counts only make sense for offices
    ui.whatIf = u.status === 'leased' ? id : null;
    const P = planState(u);
    if (at?.axis != null) P.split = P.splits.find((s) => s.axis === at.axis && s.at === at.at) || P.split;
    if (show === 'merge' && at?.other) P.merge = at.other;
    P.show = show;
    app.refreshUnit();
    app.reveal(document.querySelector('.plan-card'));
  }

  // ------------------------------------------------------------ clicks (delegated from the side panel)
  function onClick(e) {
    const b = e.target.closest('[data-m]');
    if (!b) return false;
    const { m, id } = b.dataset;
    const u = id && state.units.get(id);
    if (m === 'money') app.showTab('money');
    if (m === 'export') downloadBlob(rentRollCsv(units().sort((a, c) => a.floor - c.floor || a.label.localeCompare(c.label))), `hop-dong-${state.bid}.csv`.replace(/[^\w.-]+/g, '-'), 'text/csv;charset=utf-8');
    if (m === 'assume-reset') {
      store().setSettings({ assume: { ...ASSUME } });
      app.refresh();
    }
    if (m === 'lease' && u) leaseForm(u);
    if (m === 'renew' && u) app.openQuote({ unit: u, kind: 'renew' });
    if (m === 'quote' && u) app.openQuote({ unit: u });
    if (m === 'deal') app.openDeal(id);
    if (m === 'show' && ui.plan) {
      ui.plan.show = ui.plan.show === b.dataset.k ? null : b.dataset.k;
      app.refreshUnit();
    }
    if (m === 'split-n' && ui.plan) {
      const n = Number(b.dataset.n);
      ui.plan.split = n === 2 ? ui.plan.two : ui.plan.more.find((x) => x.n === n);
      app.refreshUnit();
    }
    if (m === 'whatif' && u) {
      if (ui.whatIf === u.id) {
        ui.whatIf = null;
        if (ui.plan) ui.plan.show = null;
        app.refreshUnit();
      } else openPlan(u.id, planState(u).split ? 'split' : null);
    }
    if (m === 'leave' && u) leave(u);
    if (m === 'stay' && u?.was) {
      store().setUnit(u.id, { status: 'leased', tenant: u.was.tenant, lease: u.was.lease, ready: null, was: null });
      ui.plan = null;
      app.unitsChanged();
      toast('Đã hoàn tác: khách tiếp tục thuê theo hợp đồng cũ.', 'ok');
    }
    if (m === 'do-split') {
      const p = state.units.get(ui.plan.unit);
      const s = ui.plan.split;
      // operations made together carry one mark, so that they are taken back together
      const g = Date.now();
      app.changeFloor(p, s.n ? s.ops.map((o) => ({ ...o, g })) : { op: 'split', unit: p.label, axis: s.axis, at: s.at });
    }
    if (m === 'do-merge') {
      const p = state.units.get(ui.plan.unit);
      app.changeFloor(p, { op: 'merge', units: [p.label, state.units.get(ui.plan.merge).label] }, [state.units.get(ui.plan.merge)]);
    }
    if (m === 'undo' && u) app.undoFloor(u);
    if (m === 'space') {
      const s = state.spaces?.[Number(b.dataset.i)];
      if (s && state.role === 'owner') openPlan(s.unit, s.kind, s);
      else if (s) app.leadForm(state.units.get(s.unit), s);
    }
    if (m === 'task') {
      const k = b.dataset.kind;
      if (k === 'renew') app.openQuote({ unit: u, kind: 'renew' });
      if (k === 'overdue') leaseForm(u);
      if (k === 'fill') openPlan(id, planState(u).split ? 'split' : null);
      if (['reply', 'approve', 'sign'].includes(k)) app.openDeal(b.dataset.ref);
      if (k === 'hold') app.showTab('admin');
      if (k === 'quote') app.openQuote({ unit: u, lead: store().leads().find((l) => l.id === b.dataset.ref) });
    }
    return true;
  }

  // the unit where splitting helps most, for the guided tour
  function showcase() {
    const list = units()
      .filter((u) => isOffice(u) && u.status === 'vacant' && !store().deals({ unit: u.id, open: true }).length)
      .sort((a, b) => b.area - a.area)
      .slice(0, 8)
      .map((u) => ({ u, o: compare(u, planState(u)).opts.find((x) => x.key === 'split') }))
      .filter((x) => x.o)
      .sort((a, b) => b.o.gain - a.o.gain);
    ui.plan = null;
    return list[0]?.u || null;
  }

  // hovering a coloured unit inside the building
  function tip(u) {
    if (u.status !== 'leased' || !u.lease) return `<b>${esc(u.id)}</b> · ${fmt(u.area)} m²<br>${u.status === 'hold' ? 'Đang giữ chỗ' : 'Đang trống'}, chưa thu được ${big(u.price * u.area)}/tháng`;
    const l = u.lease;
    const cur = rentOf({ ...l, free: 0 }, Math.min(now(), leaseEnd(l))) || l.rent;
    return `<b>${esc(u.id)}</b> · ${esc(u.tenant || '')}<br>Hết hạn ${monthText(lastEnd(l))} · ${big(cur * u.area)}/tháng`;
  }

  const closePreview = () => {
    ui.whatIf = null;
    if (ui.plan) ui.plan.show = null;
  };
  return { hero, tip, showcase, renderMoney, unitCard, wireUnit, onClick, findSpace, spaceHTML, openPlan, closePreview, compare: (u) => compare(u, planState(u)), forget: () => (ui.plan = ui.whatIf = null), color: (u) => EXPIRY.find((e) => e.key === expiryKey(u, now())).color };
}
