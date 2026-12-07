// Right-hand detail drawer: light, cabinet, work order (with approval) and technician views.
import { esc, fmt, toast } from '../shared/layout.js';
import { ALARM_TYPES, SEVERITY, WO_STATUS, fmtStamp, fmtDate, hhmm } from './engine.js';
import { STATUS } from './mapview.js';

const SENSOR = { motion: 'Chuyển động (PIR/radar)', air: 'Chất lượng không khí', tilt: 'Nghiêng / va chạm' };

export function createDrawer(app) {
  const e = app.e;
  const el = document.getElementById('drawer');
  let view = null; // {kind, id, tab}

  const head = (title, sub, pill = '') => `<div class="drawer-head"><div class="row between"><div style="min-width:0"><div class="small muted">${sub}</div><h3 style="margin:0;text-transform:none;letter-spacing:0;font-size:17px">${title}</h3></div><div class="row gap-s">${pill}<button class="icon-btn" data-close aria-label="Đóng">✕</button></div></div>`;
  const tabs = (items, active) => `<div class="tabs">${items.map(([k, l]) => `<button data-dtab="${k}" aria-selected="${k === active}">${l}</button>`).join('')}</div></div>`;
  const row = (k, v, cls = '') => `<tr><td>${k}</td><td class="${cls}">${v}</td></tr>`;

  function render() {
    if (!view) return;
    if (el.contains(document.activeElement) && ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;
    const scroll = el.scrollTop;
    if (view.kind === 'light') renderLight();
    else if (view.kind === 'cabinet') renderCabinet();
    else if (view.kind === 'wo') renderWo();
    else if (view.kind === 'tech') renderTech();
    el.hidden = false;
    el.scrollTop = scroll;
  }

  // ---------- light ----------
  function renderLight() {
    const l = e.byId.get(view.id);
    if (!l) return close();
    const m = l.m || e.measure(l);
    const th = e.thresholds;
    const st = STATUS[m.status];
    const alarms = [...e.alarms.values()].filter((a) => a.assetKind === 'light' && a.assetId === l.id);
    const sched = e.scheduleFor(l);
    const tab = view.tab || 'live';
    let body = '';
    if (tab === 'live') {
      body = `${alarms.length ? alarms.map((a) => `<div class="notice" style="background:color-mix(in srgb,${SEVERITY[a.sev].color} 15%,var(--surface));color:var(--ink)"><b>${esc(a.label)}</b> · ${SEVERITY[a.sev].label} · từ ${hhmm(a.raisedAt)}${a.woId ? ` · ${esc(e.wo(a.woId).code)}` : ''}</div>`).join('') : ''}
        <table class="kv">
          ${row('Trạng thái', `<span style="color:${st.color === '#ffd166' ? '#b07a00' : st.color}">● ${st.label}</span>`)}
          ${row('Mức sáng', m.offline ? 'không rõ (mất kết nối)' : `${Math.round(m.level)}% <span class="muted">(lệnh ${Math.round(m.target)}%)</span>`)}
          ${row('Điện áp', m.offline ? '—' : `${fmt(m.V, 1)} V`, m.V > th.vMax || (m.V > 0 && m.V < th.vMin) ? 'bad' : '')}
          ${row('Dòng điện', m.offline ? '—' : `${fmt(m.A, 2)} A`)}
          ${row('Công suất', m.offline ? '—' : `${fmt(m.W, 1)} W <span class="muted">/ định mức ${l.nominal} W</span>`, m.W > l.nominal * 1.2 * (m.level / 100 || 1) && m.level > 0 ? 'bad' : '')}
          ${row('Hệ số công suất', m.offline || !m.PF ? '—' : fmt(m.PF, 2), m.PF && m.PF < th.pfMin ? 'bad' : '')}
          ${row('Nhiệt độ driver', m.offline ? '—' : `${fmt(m.T, 0)} °C`, m.T > th.tMax ? 'bad' : '')}
          ${l.sensors.includes('tilt') || l.tilt > 2 ? row('Độ nghiêng cột', `${fmt(l.tilt, 1)}°`, l.tilt > th.tiltMax ? 'bad' : 'ok') : ''}
          ${l.sensors.includes('motion') ? row('Chuyển động', l.motionUntil > e.t ? '<b style="color:var(--ok)">vừa phát hiện</b>' : 'không') : ''}
          ${l.sensors.includes('air') ? row('PM2.5 / AQI', `${Math.round(e.env.aqi * 0.42)} µg/m³ · AQI ${e.env.aqi}`) : ''}
          ${row('Giờ sáng tích lũy', `${fmt(l.burnHours, 0)} h`)}
          ${row('Lịch áp dụng', sched ? esc(sched.name) : 'mặc định')}
          ${l.override && (l.override.until === null || l.override.until > e.t) ? row('Ghi đè', `${l.override.level}% · ${esc(l.override.source)}${l.override.until ? ` đến ${hhmm(l.override.until)}` : ''}`) : ''}
        </table>
        <div class="small" style="margin:12px 0 4px;font-weight:600">Điều khiển đèn này</div>
        ${l.smart ? `<div class="btn-grid"><button class="btn btn-ghost btn-sm" data-lv="100">100%</button><button class="btn btn-ghost btn-sm" data-lv="50">50%</button><button class="btn btn-ghost btn-sm" data-lv="0">Tắt</button><button class="btn btn-ghost btn-sm" data-lv="auto">Theo lịch</button></div>` : '<p class="small muted">Đèn sodium chưa có bộ điều khiển: chỉ bật/tắt theo tủ.</p>'}
        <div class="row gap-s wrap" style="margin-top:6px"><button class="btn btn-ghost btn-sm" data-mkwo>🛠 Tạo lệnh sửa chữa</button><button class="btn btn-ghost btn-sm" data-scope="route">Chọn cả tuyến</button><button class="btn btn-ghost btn-sm" data-scope="cabinet">Chọn cả tủ</button></div>`;
    } else if (tab === 'asset') {
      body = `<table class="kv">
        ${row('Mã tài sản', esc(l.code))}${row('Tuyến', esc(l.routeName))}${row('Phường / xã', esc(e.zones[l.zone]?.name ?? ''))}${row('Tủ điện', `${esc(e.cabinets[l.cabinet].name)} · pha L${l.phase + 1}`)}
        ${row('Bộ đèn', esc(l.luminaire))}${row('Nhiệt độ màu', esc(l.cct))}${row('Bộ điều khiển', esc(l.controller))}${row('Firmware', esc(l.firmware))}
        ${row('Cảm biến', l.sensors.length ? l.sensors.map((s) => SENSOR[s]).join('<br>') : 'không')}
        ${row('Cột', `${l.poleHeight} m · ${esc(l.poleMaterial)}`)}${row('Loại đường', esc(l.roadLabel))}
        ${row('Ngày lắp đặt', fmtDate(l.installDate))}${row('Hết bảo hành', fmtDate(l.warrantyEnd), l.warrantyEnd < new Date(2026, 11, 12) ? 'bad' : 'ok')}
        ${row('Bảo dưỡng gần nhất', fmtDate(l.lastMaint))}${row('Tọa độ', `${l.coord[1].toFixed(6)}, ${l.coord[0].toFixed(6)}`)}</table>`;
    } else {
      const wos = e.workOrders.filter((w) => w.assetKind === 'light' && w.assetId === l.id);
      body = `${wos.length ? `<div class="small" style="font-weight:600;margin-bottom:6px">Lệnh công việc</div>${wos.map((w) => `<div class="card-s" style="cursor:pointer" data-wo="${w.id}"><div class="row between"><b>${esc(w.code)}</b><span class="pill" style="--c:${WO_STATUS[w.status].color}">${WO_STATUS[w.status].label}</span></div><div class="small">${esc(w.kind)} · ${fmtStamp(w.created)}</div></div>`).join('')}` : ''}
        <div class="small" style="font-weight:600;margin:10px 0 6px">Lịch sử bảo trì, sự cố</div>
        ${l.history.length ? `<ul class="timeline">${l.history.slice(0, 20).map((h) => `<li style="--c:${h.kind === 'Cảnh báo' ? '#ff8c42' : h.kind === 'Sửa chữa' || h.kind === 'Thay thế' ? '#5b6ee1' : '#2f9e6b'}"><div class="when">${fmtDate(h.date)}${h.t !== undefined ? ` ${hhmm(h.t)}` : ''} · ${esc(h.kind)}${h.wo ? ` · ${esc(h.wo)}` : ''}</div>${esc(h.note)}${h.team ? `<div class="when">${esc(h.team)}</div>` : ''}</li>`).join('')}</ul>` : '<p class="small muted">Chưa có ghi nhận.</p>'}`;
    }
    el.innerHTML = `${head(esc(l.code), `${esc(l.routeName)} · ${esc(e.zones[l.zone]?.name ?? '')}`, `<span class="pill" style="--c:${st.color === '#ffd166' ? '#b07a00' : st.color}">${st.label}</span>`)}${tabs([['live', 'Thông số'], ['asset', 'Thiết bị'], ['hist', 'Lịch sử']], tab)}<div class="drawer-body">${body}</div>`;
  }

  // ---------- cabinet ----------
  function renderCabinet() {
    const c = e.cabinets[view.id];
    const st = e.stats({ type: 'cabinet', id: c.id });
    const alarms = [...e.alarms.values()].filter((a) => a.assetKind === 'cabinet' && a.assetId === c.id);
    const down = c.fault === 'phase_loss';
    el.innerHTML = `${head(esc(c.name), `${esc(c.code)} · ${esc(e.zones[c.zone]?.name ?? '')}`, down ? '<span class="pill" style="--c:#ff3b3b">Mất nguồn</span>' : '<span class="pill" style="--c:#2f9e6b">Bình thường</span>')}</div>
      <div class="drawer-body">
        ${alarms.map((a) => `<div class="notice" style="background:color-mix(in srgb,${SEVERITY[a.sev].color} 15%,var(--surface));color:var(--ink)"><b>${esc(a.label)}</b> · từ ${hhmm(a.raisedAt)}${a.children ? ` · gom ${a.children} đèn` : ''}${a.woId ? ` · ${esc(e.wo(a.woId).code)}` : ''}</div>`).join('')}
        <div class="mini-kpis"><div><b>${st.total}</b>đèn</div><div><b>${st.lit}</b>đang sáng</div><div><b>${st.alarms}</b>cảnh báo</div><div><b>${fmt(st.kw, 2)}</b>kW</div></div>
        <table class="kv">
          ${['L1', 'L2', 'L3'].map((p, i) => row(`Điện áp ${p}`, down ? '0 V' : `${fmt(c.phaseV[i] + c.vOffset, 1)} V`, down ? 'bad' : '')).join('')}
          ${row('Cửa tủ', c.door === 'open' ? 'ĐANG MỞ' : 'Đóng', c.door === 'open' ? 'bad' : 'ok')}
          ${row('Khởi động từ', down ? 'Mất nguồn' : st.lit ? 'Đóng (cấp điện)' : 'Mở')}
          ${row('Bộ điều khiển tủ', esc(c.controller))}${row('Công tơ', esc(c.meter))}${row('Ngày lắp đặt', fmtDate(c.installDate))}
        </table>
        <div class="row gap-s wrap" style="margin-top:10px"><button class="btn btn-ghost btn-sm" data-cab-scope>Chọn đèn của tủ</button><button class="btn btn-ghost btn-sm" data-mkwo-cab>🛠 Tạo lệnh kiểm tra tủ</button></div>
        ${(c.history || []).length ? `<div class="small" style="font-weight:600;margin:12px 0 6px">Lịch sử</div><ul class="timeline">${c.history.map((h) => `<li><div class="when">${fmtDate(h.date)} · ${esc(h.kind)} · ${esc(h.wo || '')}</div>${esc(h.note)}</li>`).join('')}</ul>` : ''}
      </div>`;
  }

  // ---------- work order ----------
  function renderWo() {
    const w = e.wo(view.id);
    if (!w) return close();
    const t = w.techId ? e.tech(w.techId) : null;
    const sug = !t ? e.suggestTech(w) : null;
    const p = w.proposal;
    el.innerHTML = `${head(esc(w.code), `${esc(w.kind)} · ưu tiên ${esc(w.priority)}`, `<span class="pill" style="--c:${WO_STATUS[w.status].color}">${WO_STATUS[w.status].label}</span>`)}</div>
      <div class="drawer-body">
        <p style="margin:0 0 8px"><b>${esc(w.title)}</b></p>
        <table class="kv">${row('Tài sản', `<a href="#" data-asset>${esc(w.assetCode)}</a>`)}${row('Tạo lúc', fmtStamp(w.created))}${row('Thợ', t ? esc(t.name) : 'chưa giao')}${w.eta && w.status === 'enroute' ? row('Dự kiến tới', hhmm(w.eta)) : ''}${w.checkIn ? row('Check-in', `${fmtStamp(w.checkIn.t)} · cách ${fmt(w.checkIn.distance, 0)} m`) : ''}</table>
        ${!t ? `<div class="card-s" style="margin-top:10px"><div class="small">Gợi ý: <b>${esc(sug?.name ?? '')}</b> (gần nhất theo đường đi, ít việc nhất)</div><div class="row gap-s wrap" style="margin-top:6px">${e.techs.map((x) => `<button class="btn ${x.id === sug?.id ? 'btn-primary' : 'btn-ghost'} btn-sm" data-assign="${x.id}">Giao ${esc(x.name.split(' ').slice(-1)[0])}</button>`).join('')}</div></div>` : ''}
        ${t && ['assigned'].includes(w.status) ? `<div class="row gap-s" style="margin-top:10px"><button class="btn btn-primary btn-sm" data-route>🧭 Xem lộ trình & xuất phát</button><button class="btn btn-ghost btn-sm" data-app>📱 Mở app thợ</button></div>` : ''}
        ${t && ['enroute', 'onsite'].includes(w.status) ? `<div class="row gap-s" style="margin-top:10px"><button class="btn btn-ghost btn-sm" data-app>📱 Mở app thợ</button></div>` : ''}
        ${w.report ? `<div class="small" style="font-weight:600;margin:12px 0 4px">Báo cáo hiện trường</div><table class="kv">${row('Chẩn đoán', esc(w.report.diagnosis))}${row('Vật tư', (w.report.materials || []).map((m) => `${esc(e.inventory.find((i) => i.id === m.item)?.name ?? m.item)} × ${m.qty}`).join('<br>') || '—')}${row('Kiểm tra', (w.report.checklist || []).map(esc).join(', ') || '—')}${w.report.notes ? row('Ghi chú', esc(w.report.notes)) : ''}</table>${w.report.photos?.length ? `<div class="photo-row" style="margin-top:6px">${w.report.photos.map((u) => `<img src="${u}" alt="Ảnh hiện trường">`).join('')}</div>` : ''}` : ''}
        ${p ? `<div class="card-s" style="margin-top:12px;border-color:#c56cf0"><div class="small" style="font-weight:600">Đề xuất gửi trụ sở · ${fmtStamp(p.t)}</div>
          <p class="small" style="margin:4px 0">${esc(p.reason)}</p>
          <table class="data-table">${p.items.map((i) => `<tr><td>${esc(e.inventory.find((x) => x.id === i.item)?.name ?? i.item)}</td><td class="num">${i.qty}</td><td class="num">${fmt(i.qty * i.price)}</td></tr>`).join('')}<tr><td colspan="2"><b>Tổng dự toán</b></td><td class="num"><b>${fmt(p.total)} đ</b></td></tr></table>
          ${p.photos?.length ? `<div class="photo-row" style="margin-top:6px">${p.photos.map((u) => `<img src="${u}" alt="Ảnh hiện trạng">`).join('')}</div>` : ''}
          ${p.decision ? `<p class="small" style="margin:6px 0 0">Kết quả: <b>${p.decision === 'approved' ? 'Đã duyệt' : 'Từ chối'}</b> ${p.note ? `· ${esc(p.note)}` : ''}</p>` : `<textarea id="decision-note" rows="2" placeholder="Ý kiến của trụ sở (tùy chọn)" style="margin-top:8px"></textarea><div class="row gap-s" style="margin-top:6px"><button class="btn btn-primary btn-sm" data-decide="1">✔ Duyệt kế hoạch</button><button class="btn btn-ghost btn-sm" data-decide="0">✕ Từ chối, sửa tại chỗ</button></div>`}</div>` : ''}
        <div class="small" style="font-weight:600;margin:12px 0 6px">Diễn biến</div>
        <ul class="timeline">${[...w.log].reverse().map((x) => `<li><div class="when">${fmtStamp(x.t)}</div>${esc(x.text)}</li>`).join('')}</ul>
      </div>`;
  }

  // ---------- technician ----------
  function renderTech() {
    const t = e.tech(view.id);
    const jobs = e.workOrders.filter((w) => w.techId === t.id);
    el.innerHTML = `${head(esc(t.name), `${esc(t.team)} · ${esc(t.phone)}`, '')}</div>
      <div class="drawer-body">
        <table class="kv">${row('Kỹ năng', t.skills.map(esc).join(', '))}${row('Phương tiện', esc(t.vehicle))}${row('Vị trí', `${t.pos[1].toFixed(5)}, ${t.pos[0].toFixed(5)}`)}${t.plan ? row('Lộ trình đề xuất', `${t.plan.jobs.length} điểm · ${fmt(t.plan.length / 1000, 1)} km · ~${Math.round(t.plan.length / 300)} phút`) : ''}</table>
        <div class="row gap-s wrap" style="margin:10px 0"><button class="btn btn-ghost btn-sm" data-plan>🧭 Đề xuất lộ trình</button><button class="btn btn-ghost btn-sm" data-app>📱 App của thợ</button></div>
        ${t.plan?.jobs.length ? `<div class="small" style="font-weight:600;margin-bottom:4px">Thứ tự đề xuất</div><ol class="small" style="padding-left:18px;margin:0 0 10px">${t.plan.jobs.map((j, i) => `<li>${esc(e.wo(j).code)} · ${esc(e.wo(j).assetCode)} · ${fmt(t.plan.legs[i].length, 0)} m</li>`).join('')}</ol>` : ''}
        <div class="small" style="font-weight:600;margin-bottom:6px">Công việc (${jobs.length})</div>
        ${jobs.map((w) => `<div class="card-s" style="cursor:pointer" data-wo="${w.id}"><div class="row between"><b>${esc(w.code)}</b><span class="pill" style="--c:${WO_STATUS[w.status].color}">${WO_STATUS[w.status].label}</span></div><div class="small">${esc(w.title)}</div></div>`).join('') || '<p class="small muted">Chưa có việc.</p>'}
      </div>`;
  }

  el.addEventListener('click', (ev) => {
    const tgt = ev.target;
    if (tgt.closest('[data-close]')) return close();
    const dt = tgt.closest('[data-dtab]');
    if (dt) {
      view.tab = dt.dataset.dtab;
      return render();
    }
    const woEl = tgt.closest('[data-wo]');
    if (woEl) return open({ kind: 'wo', id: Number(woEl.dataset.wo) });
    if (view.kind === 'light') {
      const l = e.byId.get(view.id);
      const lv = tgt.closest('[data-lv]');
      if (lv) {
        e.setOverride({ type: 'light', id: l.id }, lv.dataset.lv === 'auto' ? null : Number(lv.dataset.lv), null, 'Điều khiển tay');
        render();
      }
      if (tgt.closest('[data-mkwo]')) {
        const a = [...e.alarms.values()].find((x) => x.assetKind === 'light' && x.assetId === l.id && !x.woId);
        const w = a ? e.createWorkOrder({ alarm: a, priority: a.sev === 'critical' ? 'Khẩn' : 'Cao' }) : e.createWorkOrder({ assetKind: 'light', assetId: l.id, kind: 'Kiểm tra', priority: 'Thường' });
        open({ kind: 'wo', id: w.id });
      }
      const sc = tgt.closest('[data-scope]');
      if (sc) app.selectScope(sc.dataset.scope === 'route' ? { type: 'route', id: l.route } : { type: 'cabinet', id: l.cabinet });
    }
    if (view.kind === 'cabinet') {
      if (tgt.closest('[data-cab-scope]')) app.selectScope({ type: 'cabinet', id: view.id });
      if (tgt.closest('[data-mkwo-cab]')) {
        const a = [...e.alarms.values()].find((x) => x.assetKind === 'cabinet' && x.assetId === view.id && !x.woId);
        const w = a ? e.createWorkOrder({ alarm: a, priority: 'Khẩn' }) : e.createWorkOrder({ assetKind: 'cabinet', assetId: view.id, kind: 'Kiểm tra', priority: 'Thường' });
        open({ kind: 'wo', id: w.id });
      }
    }
    if (view.kind === 'wo') {
      const w = e.wo(view.id);
      const as = tgt.closest('[data-asset]');
      if (as) {
        ev.preventDefault();
        app.flyTo(w.coord);
        if (w.assetKind === 'light') return app.openLight(w.assetId);
        if (w.assetKind === 'cabinet') return open({ kind: 'cabinet', id: w.assetId });
      }
      const asg = tgt.closest('[data-assign]');
      if (asg) {
        e.assign(w, Number(asg.dataset.assign));
        toast(`Đã giao ${w.code}.`, 'ok');
        render();
      }
      if (tgt.closest('[data-route]')) {
        const plan = e.planRoute(w.techId);
        app.focusTech = w.techId;
        app.mv.renderTechs(w.techId);
        app.mv.fitScope([], plan.legs.flatMap((l) => l.coords));
        const first = plan.jobs[0];
        const tech = e.tech(w.techId);
        if (tech.status === 'idle' && first) e.startTravel(w.techId, first);
        toast(`Lộ trình ${plan.jobs.length} điểm, ${fmt(plan.length / 1000, 1)} km. ${tech.name} xuất phát.`, 'ok', 4500);
        render();
      }
      if (tgt.closest('[data-app]')) app.field.open(w.techId, w.id);
      const dec = tgt.closest('[data-decide]');
      if (dec) {
        e.decide(w.id, dec.dataset.decide === '1', document.getElementById('decision-note')?.value || '');
        toast(dec.dataset.decide === '1' ? 'Đã duyệt. Lệnh chuyển lại cho thợ thực hiện thay thế.' : 'Đã từ chối đề xuất.', 'ok');
        render();
      }
    }
    if (view.kind === 'tech') {
      if (tgt.closest('[data-plan]')) {
        const plan = e.planRoute(view.id);
        app.focusTech = view.id;
        app.mv.renderTechs(view.id);
        if (plan.legs.length) app.mv.fitScope([], plan.legs.flatMap((l) => l.coords));
        render();
      }
      if (tgt.closest('[data-app]')) app.field.open(view.id);
    }
  });

  function open(v) {
    view = { tab: 'live', ...v };
    render();
  }
  function close() {
    view = null;
    el.hidden = true;
  }
  return {
    light: (id) => open({ kind: 'light', id }),
    cabinet: (id) => open({ kind: 'cabinet', id }),
    wo: (id) => open({ kind: 'wo', id }),
    tech: (id) => open({ kind: 'tech', id }),
    refresh: render,
    close,
  };
}

export { ALARM_TYPES };
