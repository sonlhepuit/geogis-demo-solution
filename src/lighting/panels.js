import { esc, fmt, toast, lockedButton, interactionGuard } from '../shared/layout.js';
import { openContact } from '../shared/contact.js';
import { distanceM } from '../shared/map.js';
import {
  ALARM_TYPES, SEVERITY, THRESHOLD_META, WO_STATUS, hhmm, fmtStamp, fmtDate, dateOf, isNight, parseHM,
} from './engine.js';
import { SCENARIOS, TOUR } from './scenarios.js';
import { LUMINAIRES } from './network.js';

const $ = (id) => document.getElementById(id);
const visible = (id) => !document.querySelector(`[data-panel="${id}"]`).hidden;
const DOW = [['T2', 1], ['T3', 2], ['T4', 3], ['T5', 4], ['T6', 5], ['T7', 6], ['CN', 0]];
const lockHead = (t = 'CÓ TRONG PoC / TRIỂN KHAI') => `<h3 class="small muted" style="margin:14px 0 4px">${t}</h3>`;

export function createPanels(app) {
  const e = app.e;
  const expanded = new Set(['city']);
  let woFilter = 'open';
  let alarmFilter = { sev: '', zone: '' };

  // ======================= OVERVIEW =======================
  $('p-overview').innerHTML = `
    <div class="block" id="ov-env"></div>
    <div class="block kpis" id="ov-kpis"></div>
    <div class="block"><h3>Phụ tải 24 giờ (kW)</h3><svg id="ov-chart" viewBox="0 0 360 120" style="width:100%;height:auto;display:block"></svg>
      <div class="row gap-m small muted" style="margin-top:4px"><span class="row gap-s"><span class="dot" style="background:#f2a93b;margin:0"></span>Thực tế</span><span class="row gap-s"><span class="dot" style="background:#8e9aab;margin:0"></span>Đèn cũ bật cố định</span></div></div>
    <div class="block"><h3>Cảnh báo đang mở theo loại</h3><div id="ov-alarms"></div></div>
    <div class="block"><h3>Theo phường / xã</h3><div id="ov-zones"></div></div>
    <div class="block"><h3>Nhật ký vận hành</h3><ul class="list" id="ov-log"></ul></div>`;

  function updateOverview() {
    const s = e.stats();
    const en = e.energy24();
    const openWo = e.workOrders.filter((w) => w.status !== 'done').length;
    const pend = e.workOrders.filter((w) => w.status === 'pending_approval').length;
    $('ov-env').innerHTML = `<div class="row between wrap gap-s small">
      <span>🌫 Tầm nhìn <b>${e.env.visibility >= 1000 ? `${fmt(e.env.visibility / 1000, 1)} km` : `${e.env.visibility} m`}</b></span>
      <span>🌡 <b>${e.env.temp} °C</b></span><span>AQI <b>${e.env.aqi}</b></span>
      <span>${isNight(e.t) ? '🌙 Đêm' : '☀ Ngày'}</span></div>`;
    $('ov-kpis').innerHTML = `
      <div class="kpi"><b>${fmt(s.total)}</b><span>Đèn · ${e.cabinets.length} tủ · ${e.routes.length} tuyến</span></div>
      <div class="kpi"><b style="color:${s.availability > 97 ? 'var(--ok)' : 'var(--warn)'}">${fmt(s.availability, 1)}%</b><span>Tỷ lệ hoạt động</span></div>
      <div class="kpi"><b>${fmt(s.lit)}</b><span>Đang sáng / giảm sáng</span></div>
      <div class="kpi"><b style="color:var(--danger)">${fmt(e.alarms.size)}</b><span>Cảnh báo đang mở</span></div>
      <div class="kpi"><b>${fmt(s.kw, 1)}</b><span>Công suất hiện tại (kW)</span></div>
      <div class="kpi"><b>${fmt(en.kwh, 0)}</b><span>Điện năng 24h (kWh)</span></div>
      <div class="kpi"><b style="color:var(--ok)">${en.saving === null ? '–' : `${fmt(en.saving, 0)}%`}</b><span>Tiết kiệm so với đèn cũ</span></div>
      <div class="kpi"><b>${openWo}</b><span>Lệnh bảo trì mở${pend ? ` · ${pend} chờ duyệt` : ''}</span></div>`;
    drawChart();
    const byType = {};
    for (const a of e.alarms.values()) byType[a.type] = (byType[a.type] || 0) + 1;
    const max = Math.max(1, ...Object.values(byType));
    $('ov-alarms').innerHTML = Object.keys(byType).length
      ? Object.entries(byType)
          .sort((a, b) => SEVERITY[ALARM_TYPES[b[0]].sev].rank - SEVERITY[ALARM_TYPES[a[0]].sev].rank || b[1] - a[1])
          .map(([t, n]) => `<div class="row gap-s" style="margin:5px 0;cursor:pointer" data-goalarm="${t}"><span class="small" style="width:150px">${esc(ALARM_TYPES[t].label)}</span><div class="bar" style="flex:1;--c:${SEVERITY[ALARM_TYPES[t].sev].color}"><span style="width:${(n / max) * 100}%"></span></div><b class="small" style="width:28px;text-align:right">${n}</b></div>`)
          .join('')
      : '<p class="small muted">Không có cảnh báo.</p>';
    $('ov-zones').innerHTML = `<table class="data-table"><thead><tr><th>Phường/xã</th><th class="num">Đèn</th><th class="num">Hoạt động</th><th class="num">CB</th><th class="num">kW</th></tr></thead><tbody>${e.zones
      .map((z) => {
        const st = e.stats({ type: 'zone', id: z.id });
        return `<tr class="clickable" data-zone="${z.id}"><td>${esc(z.name)}${z.gatewayDown ? ' <span class="pill" style="--c:#ff8c42">gateway</span>' : ''}</td><td class="num">${st.total}</td><td class="num">${fmt(st.availability, 1)}%</td><td class="num" style="color:${st.alarms ? 'var(--danger)' : ''}">${st.alarms}</td><td class="num">${fmt(st.kw, 1)}</td></tr>`;
      })
      .join('')}</tbody></table>`;
    $('ov-log').innerHTML = e.events.slice(0, 14).map(logItem).join('') || '<li class="muted">Chưa có sự kiện.</li>';
  }
  const LOG_COLOR = { control: '#1f9aa6', rule: '#c56cf0', wo: '#5b6ee1', tech: '#22c3e6', approval: '#f2a93b', scenario: '#ff4d4d', asset: '#2f9e6b', info: '#8e9aab' };
  const logItem = (ev) => `<li class="${ev.ref?.wo ? 'clickable' : ''}" ${ev.ref?.wo ? `data-wo="${ev.ref.wo}"` : ''}><span class="dot" style="background:${LOG_COLOR[ev.kind] || '#8e9aab'}"></span><div><div class="small muted">${fmtStamp(ev.t)}</div>${esc(ev.text)}</div></li>`;
  function drawChart() {
    const svg = $('ov-chart');
    const { actual, baseline } = e.history();
    const W = 360, H = 120, P = 24;
    const max = Math.max(1, ...baseline, ...actual) * 1.1;
    const x = (i) => P + (i / (actual.length - 1)) * (W - P - 4);
    const y = (v) => H - 16 - (v / max) * (H - 26);
    const path = (arr) => arr.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
    const ticks = [0, 6, 12, 18, 24].map((h) => `<text x="${x((h / 24) * (actual.length - 1))}" y="${H - 3}" font-size="9" fill="var(--muted)" text-anchor="middle">${hhmm(e.t - (24 - h) * 60)}</text>`);
    svg.innerHTML = `<line x1="${P}" x2="${W - 4}" y1="${y(0)}" y2="${y(0)}" stroke="var(--line)"/>
      <text x="2" y="${y(max / 1.1) + 3}" font-size="9" fill="var(--muted)">${fmt(max / 1.1, 0)}</text>
      <path d="${path(baseline)}" fill="none" stroke="#8e9aab" stroke-width="1.5" stroke-dasharray="3 3"/>
      <path d="${path(actual)}L${x(actual.length - 1)},${y(0)}L${x(0)},${y(0)}Z" fill="#f2a93b" opacity=".18"/>
      <path d="${path(actual)}" fill="none" stroke="#f2a93b" stroke-width="2"/>${ticks.join('')}`;
  }
  $('p-overview').addEventListener('click', (ev) => {
    const z = ev.target.closest('[data-zone]');
    const wo = ev.target.closest('[data-wo]');
    const ga = ev.target.closest('[data-goalarm]');
    if (z) app.selectScope({ type: 'zone', id: Number(z.dataset.zone) });
    else if (wo) app.drawer.wo(Number(wo.dataset.wo));
    else if (ga) {
      app.showTab('alarms');
      update();
    }
  });

  // ======================= MANAGE =======================
  $('p-manage').innerHTML = `
    <div class="block"><input id="search" placeholder="Tìm mã đèn, tủ, tuyến, phường…" autocomplete="off"><ul class="list" id="search-res"></ul></div>
    <div id="scope-card"></div>
    <div class="block"><div class="row between"><h3 style="margin:0">Cây quản lý</h3><span class="small muted">Thành phố › Phường/xã › Tuyến · Tủ</span></div><ul class="tree" id="tree" style="margin-top:8px"></ul></div>
    <details class="block card-s" id="add-box"><summary><b>＋ Thêm đèn trên bản đồ</b></summary>
      <form id="add-form" class="form-grid" style="margin-top:10px">
        <label>Cách thêm<select name="mode"><option value="line">Vẽ tuyến: rải đèn theo khoảng cách</option><option value="point">Từng điểm</option></select></label>
        <label>Khoảng cách (m)<input name="spacing" type="number" value="30" min="10" max="80"></label>
        <label>Bố trí<select name="sides"><option value="1">Một bên</option><option value="2">Hai bên so le</option></select></label>
        <label>Loại đèn<select name="type"><option value="led">LED thông minh</option><option value="sodium">Sodium (không điều khiển)</option></select></label>
        <label>Công suất<select name="watt">${Object.keys(LUMINAIRES).map((w) => `<option value="${w}" ${w === '90' ? 'selected' : ''}>${w} W</option>`).join('')}</select></label>
        <label>Nhiệt độ màu<select name="cct"><option>3000 K</option><option selected>4000 K</option><option>5000 K</option></select></label>
        <label>Bộ điều khiển<select name="controller"><option>Zhaga D4i · NB-IoT</option><option>NEMA 7 chân · LoRaWAN</option><option>DALI-2 · có dây</option></select></label>
        <label>Cột cao (m)<input name="poleHeight" type="number" value="9" min="4" max="14"></label>
        <label>Tủ điện<select name="cabinet" id="add-cab"></select></label>
        <label>Tên tuyến<input name="routeName" placeholder="Tự lấy theo đèn gần nhất"></label>
        <div class="full checks"><label><input type="checkbox" name="s_motion"> Cảm biến chuyển động</label><label><input type="checkbox" name="s_tilt" checked> Cảm biến nghiêng</label><label><input type="checkbox" name="s_air"> Cảm biến không khí</label></div>
        <div class="full row gap-s"><button class="btn btn-primary btn-sm" type="submit">Bắt đầu vẽ trên bản đồ</button><span class="small muted" id="add-info"></span></div>
      </form></details>
    <details class="block card-s" id="bulk-box"><summary><b>✎ Sửa hàng loạt cho phạm vi đang chọn</b></summary>
      <form id="bulk-form" class="form-grid" style="margin-top:10px">
        <div class="full small muted" id="bulk-scope"></div>
        <label>Đổi công suất LED<select name="watt"><option value="">— giữ nguyên —</option>${Object.keys(LUMINAIRES).map((w) => `<option value="${w}">${w} W</option>`).join('')}</select></label>
        <label>Bộ điều khiển<select name="controller"><option value="">— giữ nguyên —</option><option>Zhaga D4i · NB-IoT</option><option>NEMA 7 chân · LoRaWAN</option><option>DALI-2 · có dây</option></select></label>
        <label>Thêm cảm biến<select name="addSensor"><option value="">— không —</option><option value="motion">Chuyển động</option><option value="tilt">Nghiêng</option><option value="air">Không khí</option></select></label>
        <label>Chuyển về tủ<select name="cabinet" id="bulk-cab"><option value="">— giữ nguyên —</option></select></label>
        <label>Firmware OTA<select name="firmware"><option value="">— giữ nguyên —</option><option>v2.7.0</option><option>v2.8.0-beta</option></select></label>
        <div class="checks" style="align-self:end"><label><input type="checkbox" name="convertLed"> Chuyển sodium → LED</label></div>
        <div class="full row gap-s wrap"><button class="btn btn-primary btn-sm" type="submit">Áp dụng</button><button class="btn btn-ghost btn-sm" type="button" id="bulk-delete">Gỡ đèn đã chọn</button></div>
      </form></details>
    <div class="block locked-stack" id="manage-locked"></div>`;
  const cabOptions = () => e.cabinets.map((c) => `<option value="${c.id}">${esc(c.name)} · ${esc(e.zones[c.zone]?.name ?? '')}</option>`).join('');
  $('add-cab').innerHTML = `<option value="auto">Tự chọn tủ gần nhất</option>${cabOptions()}`;
  $('bulk-cab').innerHTML += cabOptions();
  $('manage-locked').innerHTML = lockHead();
  $('manage-locked').append(
    lockedButton('Kết nối thiết bị thật qua chuẩn TALQ / MQTT / API hãng', { solution: 'lighting' }),
    lockedButton('Nhập kho tài sản từ Excel / GIS hiện có, mã QR trên cột', { solution: 'lighting' }),
    lockedButton('Phân quyền đa cấp: thành phố, phường, nhà thầu', { solution: 'lighting', tier: 'enterprise' }),
  );

  function scopeCard() {
    const s = app.scope;
    const st = e.stats(s);
    const label = e.scopeLabel(s);
    const sched = s.type === 'light' ? e.scheduleFor(e.byId.get(s.id)) : null;
    const typeName = { city: 'Toàn khu', zone: 'Phường / xã', route: 'Tuyến đường', cabinet: 'Tủ điện', light: 'Đèn', lights: 'Nhóm đèn' }[s.type];
    $('scope-card').innerHTML = `<div class="scope-card">
      <div class="row between"><div><div class="small muted">${typeName} đang chọn</div><h3>${esc(label)}</h3></div>${s.type !== 'city' ? '<button class="btn btn-ghost btn-sm" data-scope-clear>Bỏ chọn</button>' : ''}</div>
      <div class="mini-kpis"><div><b>${st.total}</b>đèn</div><div><b>${st.lit}</b>đang sáng</div><div><b style="color:${st.alarms ? 'var(--danger)' : ''}">${st.alarms}</b>cảnh báo</div><div><b>${fmt(st.kw, 1)}</b>kW</div></div>
      ${sched ? `<div class="small muted">Lịch áp dụng: ${esc(sched.name)}</div>` : ''}
      <div class="small" style="margin-top:6px"><b>Điều khiển ngay</b> <select id="ovr-dur" style="width:auto;display:inline-block;padding:3px 6px;font-size:12px;margin-left:6px"><option value="">vô thời hạn</option><option value="60">trong 1 giờ</option><option value="240" selected>trong 4 giờ</option><option value="dawn">đến bình minh</option></select></div>
      <div class="btn-grid"><button class="btn btn-ghost btn-sm" data-lv="100">Bật 100%</button><button class="btn btn-ghost btn-sm" data-lv="70">70%</button><button class="btn btn-ghost btn-sm" data-lv="50">50%</button><button class="btn btn-ghost btn-sm" data-lv="0">Tắt</button></div>
      <div class="row gap-s wrap"><button class="btn btn-ghost btn-sm" data-lv="auto">↺ Theo lịch</button><button class="btn btn-ghost btn-sm" data-act="schedule">🗓 Lập lịch cho phạm vi này</button><button class="btn btn-ghost btn-sm" data-act="alarms">⚠ Cảnh báo</button><button class="btn btn-ghost btn-sm" data-act="wo">🛠 Tạo lệnh kiểm tra</button></div>
    </div>`;
    $('bulk-scope').textContent = `Áp dụng cho: ${label} (${st.total} đèn)`;
  }
  $('scope-card').addEventListener('click', (ev) => {
    const lv = ev.target.closest('[data-lv]');
    const act = ev.target.closest('[data-act]');
    if (ev.target.closest('[data-scope-clear]')) return app.selectScope({ type: 'city' }, { fly: false });
    if (lv) {
      const d = $('ovr-dur').value;
      const dur = d === 'dawn' ? Math.max(30, ((parseHM('06:25') - (e.t % 1440) + 1440) % 1440)) : d ? Number(d) : null;
      const n = e.setOverride(app.scope, lv.dataset.lv === 'auto' ? null : Number(lv.dataset.lv), dur);
      if (lv.dataset.lv !== 'auto') toast(`Đã gửi lệnh tới ${n} đèn (${e.scopeLabel(app.scope)}).`, 'ok');
      update();
    } else if (act?.dataset.act === 'schedule') {
      app.showTab('schedule');
      prefillSchedule();
    } else if (act?.dataset.act === 'alarms') {
      const sc = app.scope;
      if (sc.type === 'zone') alarmFilter.zone = String(sc.id);
      app.showTab('alarms');
      update();
    } else if (act?.dataset.act === 'wo') {
      const s = app.scope;
      const target = s.type === 'cabinet' ? { assetKind: 'cabinet', assetId: s.id } : s.type === 'light' ? { assetKind: 'light', assetId: s.id } : null;
      if (!target) return toast('Chọn một đèn hoặc một tủ để tạo lệnh kiểm tra.', 'warn');
      const wo = e.createWorkOrder({ ...target, kind: 'Kiểm tra', priority: 'Thường' });
      app.drawer.wo(wo.id);
    }
  });

  function tree() {
    const city = e.stats();
    const node = (key, depth, label, st, extra = '', hasKids = false) => `<div class="node ${isActive(key) ? 'active' : ''}" data-node="${key}">
      <span class="tw" data-toggle="${hasKids ? key : ''}">${hasKids ? (expanded.has(key) ? '▾' : '▸') : '·'}</span>
      <span class="nm">${label}</span>${extra}${st.alarms ? `<span class="al">${st.alarms}</span>` : ''}<span class="ct">${st.total} đèn · ${fmt(st.kw, 1)} kW</span></div>`;
    let html = `<li>${node('city', 0, `<b>${esc(app.site.kind === 'Đô thị' ? 'TP. Hà Nội' : app.site.short)}</b> · ${esc(app.site.short)}`, city, '', true)}`;
    if (expanded.has('city')) {
      html += '<ul>';
      for (const z of e.zones) {
        const zk = `zone:${z.id}`;
        const zst = e.stats({ type: 'zone', id: z.id });
        html += `<li>${node(zk, 1, esc(z.name), zst, z.gatewayDown ? '<span class="pill" style="--c:#ff8c42">mất gateway</span>' : '', true)}`;
        if (expanded.has(zk)) {
          const routes = new Map();
          for (const l of e.lights) if (l.zone === z.id) routes.set(l.route, (routes.get(l.route) || 0) + 1);
          html += '<ul>';
          for (const c of e.cabinets.filter((c) => c.zone === z.id)) {
            const cst = e.stats({ type: 'cabinet', id: c.id });
            html += `<li>${node(`cabinet:${c.id}`, 2, `🗄 ${esc(c.name)}`, cst, c.fault === 'phase_loss' ? '<span class="pill" style="--c:#ff3b3b">mất nguồn</span>' : '')}</li>`;
          }
          for (const [rid] of [...routes].sort((a, b) => b[1] - a[1])) {
            const rst = e.stats({ type: 'route', id: rid });
            html += `<li>${node(`route:${rid}`, 2, `🛣 ${esc(e.routes[rid].name)}`, rst)}</li>`;
          }
          html += '</ul>';
        }
        html += '</li>';
      }
      html += '</ul>';
    }
    $('tree').innerHTML = `${html}</li>`;
  }
  const isActive = (key) => {
    const s = app.scope;
    return key === (s.type === 'city' ? 'city' : `${s.type}:${s.id}`);
  };
  $('tree').addEventListener('click', (ev) => {
    const tg = ev.target.closest('[data-toggle]');
    if (tg && tg.dataset.toggle) {
      const k = tg.dataset.toggle;
      if (expanded.has(k)) expanded.delete(k);
      else expanded.add(k);
      tree();
      return;
    }
    const n = ev.target.closest('[data-node]');
    if (!n) return;
    const [type, id] = n.dataset.node.split(':');
    if (type === 'zone') expanded.add(n.dataset.node);
    app.selectScope(type === 'city' ? { type: 'city' } : { type, id: Number(id) });
  });

  $('search').addEventListener('input', (ev) => {
    const q = ev.target.value.trim().toLowerCase();
    const res = $('search-res');
    if (q.length < 2) return (res.innerHTML = '');
    const out = [];
    for (const z of e.zones) if (z.name.toLowerCase().includes(q)) out.push({ t: 'zone', id: z.id, label: z.name, sub: 'Phường/xã' });
    for (const r of e.routes) if (r.name.toLowerCase().includes(q)) out.push({ t: 'route', id: r.id, label: r.name, sub: 'Tuyến' });
    for (const c of e.cabinets) if (`${c.name} ${c.code}`.toLowerCase().includes(q)) out.push({ t: 'cabinet', id: c.id, label: c.name, sub: c.code });
    for (const l of e.lights) if (l.code.toLowerCase().includes(q)) out.push({ t: 'light', id: l.id, label: l.code, sub: l.routeName });
    res.innerHTML = out.slice(0, 8).map((o) => `<li class="clickable" data-res="${o.t}:${o.id}"><div><b>${esc(o.label)}</b><div class="small muted">${esc(o.sub)}</div></div></li>`).join('') || '<li class="muted small">Không tìm thấy.</li>';
  });
  $('search-res').addEventListener('click', (ev) => {
    const li = ev.target.closest('[data-res]');
    if (!li) return;
    const [t, id] = li.dataset.res.split(':');
    if (t === 'light') {
      app.flyTo(e.byId.get(Number(id)).coord);
      app.openLight(Number(id));
    } else app.selectScope({ type: t, id: Number(id) });
    $('search-res').innerHTML = '';
    $('search').value = '';
  });

  // add lights
  function openAddLights() {
    $('add-box').open = true;
    $('add-box').scrollIntoView({ behavior: 'smooth' });
  }
  $('add-form').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const d = Object.fromEntries(new FormData(ev.target));
    const tpl = { ...d, sensors: ['motion', 'tilt', 'air'].filter((s) => d[`s_${s}`]) };
    const spacing = Math.max(10, Number(d.spacing) || 30);
    if (d.mode === 'point') {
      app.showHint('Bấm lên bản đồ để đặt từng đèn. Esc để kết thúc.');
      const placeOne = () =>
        app.mv.startDraw('point', (pts) => {
          if (!pts.length) return;
          e.addLights(pts, tpl);
          toast('Đã thêm 1 đèn. Bấm tiếp để thêm, Esc để kết thúc.', 'ok', 2000);
          placeOne();
        });
      placeOne();
      return;
    }
    app.showHint(`Vẽ tuyến đèn: bấm từng điểm dọc đường, bấm đúp để kết thúc. Đèn rải mỗi ${spacing} m.`);
    const sample = (pts) => spreadAlong(pts, spacing, Number(d.sides) === 2);
    app.mv.startDraw(
      'line',
      (pts) => {
        app.hideHint();
        const coords = sample(pts);
        app.mv.clearDraw();
        if (!coords.length) return toast('Tuyến quá ngắn.', 'warn');
        const added = e.addLights(coords, tpl);
        app.selectScope({ type: 'lights', ids: added.map((l) => l.id), label: `${added.length} đèn vừa thêm` }, { fly: false });
        toast(`Đã thêm ${added.length} đèn với cùng cấu hình (${d.type === 'led' ? `LED ${d.watt} W` : 'sodium'}).`, 'ok', 4000);
      },
      (pts) => {
        const prev = sample(pts);
        app.mv.showPreview(prev);
        $('add-info').textContent = `${prev.length} đèn sẽ được thêm`;
      },
    );
  });
  $('bulk-form').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const d = Object.fromEntries(new FormData(ev.target));
    if (app.scope.type === 'city' && !confirm(`Áp dụng cho toàn bộ ${e.lights.length} đèn?`)) return;
    const n = e.bulkUpdate(app.scope, { ...d, convertLed: !!d.convertLed });
    toast(`Đã cập nhật ${n} đèn.`, 'ok');
    ev.target.reset();
  });
  $('bulk-delete').addEventListener('click', () => {
    const ls = e.scopeLights(app.scope);
    if (app.scope.type === 'city') return toast('Hãy chọn một nhóm đèn trước khi gỡ.', 'warn');
    if (!confirm(`Gỡ ${ls.length} đèn (${e.scopeLabel(app.scope)}) khỏi hệ thống?`)) return;
    e.removeLights(ls.map((l) => l.id));
    app.selectScope({ type: 'city' }, { fly: false });
    app.drawer.close();
  });

  // ======================= SCHEDULES =======================
  $('p-schedule').innerHTML = `
    <div class="notice">Lịch được áp theo mức ưu tiên: đèn &gt; tủ &gt; tuyến &gt; phường/xã &gt; toàn khu. Điều khiển tay và luật tự động ghi đè lịch trong thời gian đặt.</div>
    <div class="block" id="sch-list"></div>
    <form class="block card-s" id="sch-form">
      <h3 style="margin-top:0">Tạo lịch mới</h3>
      <div class="form-grid">
        <label class="full">Tên lịch<input name="name" required placeholder="Ví dụ: Tuyến chính giảm sáng đêm khuya"></label>
        <div class="full small" id="sch-scope"></div>
        <label>Kiểu<select name="mode"><option value="astro">Thiên văn (hoàng hôn → bình minh)</option><option value="fixed">Giờ cố định</option></select></label>
        <label>Mức sáng ban đầu (%)<input name="base" type="number" value="100" min="0" max="100"></label>
        <label data-astro>Bật lệch hoàng hôn (phút)<input name="onOffset" type="number" value="0"></label>
        <label data-astro>Tắt lệch bình minh (phút)<input name="offOffset" type="number" value="0"></label>
        <label data-fixed hidden>Giờ bật<input name="on" type="time" value="18:00"></label>
        <label data-fixed hidden>Giờ tắt<input name="off" type="time" value="06:00"></label>
        <div class="full"><div class="small" style="font-weight:600;margin-bottom:4px">Các mốc giảm sáng</div>
          ${[0, 1, 2].map((i) => `<div class="field-row" style="grid-template-columns:1fr 1fr"><input name="at${i}" type="time" ${i === 0 ? 'value="23:00"' : i === 1 ? 'value="05:00"' : ''}><input name="lv${i}" type="number" min="0" max="100" placeholder="% sáng" ${i === 0 ? 'value="50"' : i === 1 ? 'value="100"' : ''}></div>`).join('')}</div>
        <div class="full"><div class="small" style="font-weight:600;margin-bottom:4px">Ngày áp dụng</div><div class="days">${DOW.map(([n, v]) => `<label><input type="checkbox" name="d${v}" checked><span>${n}</span></label>`).join('')}</div></div>
        <div class="full checks"><label><input type="checkbox" name="adaptive"> Thích ứng cảm biến chuyển động, mức nền</label><input name="adaptiveMin" type="number" value="30" min="0" max="100" style="width:70px;padding:4px 6px">%</div>
        <svg id="sch-preview" class="full" viewBox="0 0 340 70" style="width:100%;height:auto"></svg>
        <div class="full"><button class="btn btn-primary btn-sm" type="submit">Lưu lịch</button></div>
      </div>
    </form>
    <div class="block locked-stack" id="sch-locked"></div>`;
  $('sch-locked').innerHTML = lockHead();
  $('sch-locked').append(
    lockedButton('Lịch theo ngày lễ, mùa, sự kiện định kỳ (Tết, 2/9…)', { solution: 'lighting' }),
    lockedButton('Nạp lịch xuống bộ điều khiển (chạy cả khi mất mạng)', { solution: 'lighting' }),
  );
  const schForm = $('sch-form');
  function formSchedule() {
    const d = Object.fromEntries(new FormData(schForm));
    const steps = [0, 1, 2].filter((i) => d[`at${i}`] && d[`lv${i}`] !== '').map((i) => ({ at: d[`at${i}`], level: Number(d[`lv${i}`]) }));
    const days = DOW.map(([, v]) => v).filter((v) => d[`d${v}`]);
    return { name: d.name, mode: d.mode, base: Number(d.base), onOffset: Number(d.onOffset) || 0, offOffset: Number(d.offOffset) || 0, on: d.on, off: d.off, steps, days: days.length === 7 ? [] : days, adaptive: !!d.adaptive, adaptiveMin: Number(d.adaptiveMin) || 30 };
  }
  function previewSchedule() {
    const s = formSchedule();
    schForm.querySelectorAll('[data-astro]').forEach((el) => (el.hidden = s.mode !== 'astro'));
    schForm.querySelectorAll('[data-fixed]').forEach((el) => (el.hidden = s.mode !== 'fixed'));
    const W = 340, H = 70;
    const pts = [];
    for (let i = 0; i <= 96; i++) {
      const t = 12 * 60 + i * 15;
      pts.push([10 + (i / 96) * (W - 20), H - 14 - (e.scheduleLevel(s, t) / 100) * (H - 24)]);
    }
    $('sch-preview').innerHTML = `<rect x="10" y="10" width="${W - 20}" height="${H - 24}" fill="var(--surface-2)" rx="4"/><path d="M${pts.map((p) => p.join(',')).join('L')}" fill="none" stroke="#f2a93b" stroke-width="2"/>${['12:00', '18:00', '00:00', '06:00', '12:00'].map((l, i) => `<text x="${10 + (i / 4) * (W - 20)}" y="${H - 2}" font-size="9" text-anchor="middle" fill="var(--muted)">${l}</text>`).join('')}`;
    $('sch-scope').innerHTML = `Áp dụng cho: <b>${esc(e.scopeLabel(app.scope))}</b> <span class="muted">(chọn phạm vi khác ở tab Quản lý hoặc trên bản đồ)</span>`;
  }
  schForm.addEventListener('input', previewSchedule);
  schForm.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const s = formSchedule();
    const scope = app.scope.type === 'lights' ? { ...app.scope, set: undefined } : { ...app.scope };
    e.schedules.push({ id: Math.max(0, ...e.schedules.map((x) => x.id)) + 1, enabled: true, scope, ...s });
    e.log(`Tạo lịch “${s.name}” cho ${e.scopeLabel(scope)}.`, 'control');
    e.evaluate();
    toast('Đã lưu lịch.', 'ok');
    schForm.reset();
    previewSchedule();
    renderSchedules();
  });
  function prefillSchedule() {
    schForm.elements.namedItem('name').value = `Lịch cho ${e.scopeLabel(app.scope)}`;
    previewSchedule();
    schForm.scrollIntoView({ behavior: 'smooth' });
  }
  function renderSchedules() {
    $('sch-list').innerHTML = `<h3>Lịch đang có (${e.schedules.length})</h3>${e.schedules
      .map((s) => {
        const n = e.scopeLights(s.scope).length;
        const days = !s.days?.length ? 'mọi ngày' : DOW.filter(([, v]) => s.days.includes(v)).map(([nm]) => nm).join(', ');
        const win = s.mode === 'astro' ? `hoàng hôn${s.onOffset ? ` ${s.onOffset > 0 ? '+' : ''}${s.onOffset}′` : ''} → bình minh${s.offOffset ? ` ${s.offOffset > 0 ? '+' : ''}${s.offOffset}′` : ''}` : `${s.on} → ${s.off}`;
        return `<div class="card-s"><div class="row between"><b style="flex:1">${esc(s.name)}</b><label class="switch"><input type="checkbox" data-sch="${s.id}" ${s.enabled ? 'checked' : ''}><span></span></label></div>
          <div class="small muted">${esc(e.scopeLabel(s.scope))} · ${n} đèn · ${days}</div>
          <div class="small">${win} · ${s.base}%${(s.steps || []).map((st) => ` → ${st.at} ${st.level}%`).join('')}${s.adaptive ? ` · thích ứng (nền ${s.adaptiveMin}%)` : ''}</div>
          <div class="row gap-s" style="margin-top:6px"><button class="btn btn-ghost btn-sm" data-sch-show="${s.id}">Xem trên bản đồ</button>${s.id > 1 ? `<button class="btn btn-ghost btn-sm" data-sch-del="${s.id}">Xóa</button>` : ''}</div></div>`;
      })
      .join('')}`;
  }
  $('sch-list').addEventListener('change', (ev) => {
    const id = ev.target.dataset.sch;
    if (!id) return;
    const s = e.schedules.find((x) => x.id === Number(id));
    s.enabled = ev.target.checked;
    e.log(`${s.enabled ? 'Bật' : 'Tắt'} lịch “${s.name}”.`, 'control');
    e.evaluate();
  });
  $('sch-list').addEventListener('click', (ev) => {
    const show = ev.target.closest('[data-sch-show]');
    const del = ev.target.closest('[data-sch-del]');
    if (show) app.selectScope(e.schedules.find((x) => x.id === Number(show.dataset.schShow)).scope, { open: false });
    if (del) {
      e.schedules = e.schedules.filter((x) => x.id !== Number(del.dataset.schDel));
      e.evaluate();
      renderSchedules();
    }
  });

  // ======================= ALARMS =======================
  $('p-alarms').innerHTML = `
    <div class="row gap-s block">
      <select id="al-sev"><option value="">Mọi mức độ</option>${Object.entries(SEVERITY).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')}</select>
      <select id="al-zone"><option value="">Mọi phường/xã</option>${e.zones.map((z) => `<option value="${z.id}">${esc(z.name)}</option>`).join('')}</select>
    </div>
    <div class="row between block"><span class="small muted" id="al-sum"></span><button class="btn btn-ghost btn-sm" id="al-ack">Xác nhận tất cả</button></div>
    <ul class="list block" id="al-list"></ul>
    <details class="block card-s" id="th-box"><summary><b>⚙ Ngưỡng tham số tiêu chuẩn</b></summary>
      <form id="th-form" class="form-grid" style="margin-top:10px"></form>
      <p class="small muted" style="margin:6px 0 0">Ngưỡng điện áp theo lưới hạ áp 230 V ±5–10%. Thay đổi áp dụng ngay cho toàn bộ đèn.</p></details>
    <div class="block"><h3>Lịch sử cảnh báo đã đóng</h3><ul class="list" id="al-hist"></ul></div>
    <div class="block locked-stack" id="al-locked"></div>`;
  $('al-locked').innerHTML = lockHead();
  $('al-locked').append(
    lockedButton('Gửi cảnh báo qua SMS / Zalo OA / email theo ca trực', { solution: 'lighting' }),
    lockedButton('Dự báo hỏng hóc 30 ngày bằng machine learning', { solution: 'lighting' }),
  );
  $('th-form').innerHTML = Object.entries(THRESHOLD_META).map(([k, [label, unit]]) => `<label>${label}${unit ? ` (${unit})` : ''}<input type="number" step="any" name="${k}" value="${e.thresholds[k]}"></label>`).join('');
  $('th-form').addEventListener('change', (ev) => {
    const k = ev.target.name;
    e.thresholds[k] = Number(ev.target.value);
    e.log(`Đổi ngưỡng ${THRESHOLD_META[k][0]} = ${ev.target.value}${THRESHOLD_META[k][1]}.`, 'control');
    e.evaluate();
    toast('Đã áp dụng ngưỡng mới.', 'ok');
  });
  $('al-sev').addEventListener('change', (ev) => {
    alarmFilter.sev = ev.target.value;
    updateAlarms();
  });
  $('al-zone').addEventListener('change', (ev) => {
    alarmFilter.zone = ev.target.value;
    updateAlarms();
  });
  $('al-ack').addEventListener('click', () => {
    for (const a of e.alarms.values()) a.ack = true;
    updateAlarms();
  });
  function updateAlarms() {
    $('al-sev').value = alarmFilter.sev;
    $('al-zone').value = alarmFilter.zone;
    const list = [...e.alarms.values()]
      .filter((a) => (!alarmFilter.sev || a.sev === alarmFilter.sev) && (alarmFilter.zone === '' || e.alarmScope(a).zone === Number(alarmFilter.zone)))
      .sort((a, b) => SEVERITY[b.sev].rank - SEVERITY[a.sev].rank || b.raisedAt - a.raisedAt);
    $('al-sum').textContent = `${list.length} cảnh báo · ${list.filter((a) => !a.ack).length} chưa xác nhận`;
    $('al-list').innerHTML = list.slice(0, 60).map(alarmRow).join('') || '<li class="muted">Không có cảnh báo.</li>';
    $('al-hist').innerHTML = e.alarmHistory.filter((a) => a.clearedAt).slice(0, 15).map((a) => `<li><span class="dot" style="background:${SEVERITY[a.sev].color}"></span><div><b>${esc(a.label)}</b> · ${esc(assetName(a))}<div class="small muted">${fmtStamp(a.raisedAt)} → ${fmtStamp(a.clearedAt)}</div></div></li>`).join('') || '<li class="muted small">Chưa có.</li>';
  }
  const assetName = (a) => {
    const as = e.alarmAsset(a);
    return as?.code || as?.name || '';
  };
  const alarmRow = (a) => {
    const as = e.alarmAsset(a);
    const sc = e.alarmScope(a);
    const where = a.assetKind === 'light' ? `${as?.routeName ?? ''} · ${e.zones[sc.zone]?.name ?? ''}` : a.assetKind === 'cabinet' ? e.zones[sc.zone]?.name : 'Toàn phường/xã';
    const wo = a.woId ? e.wo(a.woId) : null;
    return `<li style="${a.ack ? '' : 'background:color-mix(in srgb,' + SEVERITY[a.sev].color + ' 7%,transparent)'}"><span class="dot" style="background:${SEVERITY[a.sev].color}"></span>
      <div style="flex:1;min-width:0"><div class="row between"><b>${esc(a.label)}</b><span class="pill" style="--c:${SEVERITY[a.sev].color}">${SEVERITY[a.sev].label}</span></div>
      <div class="small">${esc(assetName(a))} · ${esc(where || '')}</div>
      <div class="small muted">${fmtStamp(a.raisedAt)}${a.children ? ` · gom ${a.children} đèn bị ảnh hưởng` : ''}${wo ? ` · ${wo.code}: ${WO_STATUS[wo.status].label}` : ''}</div>
      <div class="row gap-s" style="margin-top:5px"><button class="btn btn-ghost btn-sm" data-al-go="${a.key}">Xem</button>${a.ack ? '' : `<button class="btn btn-ghost btn-sm" data-al-ack="${a.key}">Xác nhận</button>`}${wo ? `<button class="btn btn-ghost btn-sm" data-wo="${wo.id}">Mở lệnh</button>` : `<button class="btn btn-ghost btn-sm" data-al-wo="${a.key}">Tạo lệnh</button>`}</div></div></li>`;
  };
  $('al-list').addEventListener('click', (ev) => {
    const go = ev.target.closest('[data-al-go]');
    const ack = ev.target.closest('[data-al-ack]');
    const mk = ev.target.closest('[data-al-wo]');
    const wo = ev.target.closest('[data-wo]');
    if (go) app.openAlarm(e.alarms.get(go.dataset.alGo));
    if (ack) {
      e.alarms.get(ack.dataset.alAck).ack = true;
      updateAlarms();
    }
    if (mk) {
      const a = e.alarms.get(mk.dataset.alWo);
      const w = e.createWorkOrder({ alarm: a, priority: a.sev === 'critical' ? 'Khẩn' : a.sev === 'major' ? 'Cao' : 'Thường' });
      app.drawer.wo(w.id);
    }
    if (wo) app.drawer.wo(Number(wo.dataset.wo));
  });

  // ======================= MAINTENANCE & TECHNICIANS =======================
  $('p-maint').innerHTML = `
    <div class="block"><h3>Thợ hiện trường</h3><div id="mt-techs"></div></div>
    <div class="block" id="mt-approvals"></div>
    <div class="block"><div class="row between"><h3 style="margin:0">Lệnh công việc</h3>
      <div class="seg" id="wo-filter"><button data-f="open">Đang mở</button><button data-f="done">Hoàn thành</button><button data-f="all">Tất cả</button></div></div>
      <ul class="list" id="mt-wos" style="margin-top:8px"></ul></div>
    <div class="block" id="mt-due"></div>
    <details class="block card-s"><summary><b>📦 Kho vật tư</b></summary><div id="mt-inv" style="margin-top:8px"></div></details>
    <div class="block locked-stack" id="mt-locked"></div>`;
  $('mt-locked').innerHTML = lockHead();
  $('mt-locked').append(
    lockedButton('App thợ thật (Android/iOS), chạy offline, chụp ảnh có GPS', { solution: 'lighting', tier: 'enterprise' }),
    lockedButton('Tối ưu lộ trình nhiều thợ theo ca, kỹ năng, phương tiện', { solution: 'lighting' }),
    lockedButton('Kết nối kho vật tư / ERP (Odoo), đề xuất mua sắm', { solution: 'lighting', tier: 'enterprise' }),
  );
  $('wo-filter').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-f]');
    if (!b) return;
    woFilter = b.dataset.f;
    updateMaint();
  });
  function updateMaint() {
    document.querySelectorAll('#wo-filter button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.f === woFilter)));
    const TS = { idle: 'Sẵn sàng', enroute: 'Đang di chuyển', arrived: 'Đã tới nơi', onsite: 'Tại hiện trường' };
    $('mt-techs').innerHTML = e.techs
      .map((t) => {
        const jobs = e.workOrders.filter((w) => w.techId === t.id && !['done', 'pending_approval'].includes(w.status));
        return `<div class="card-s"><div class="row between"><div class="row gap-s"><span class="tech-marker" style="--c:${t.color};width:26px;height:26px;font-size:12px;border-width:2px">${esc(t.name.split(' ').pop()[0])}</span><div><b>${esc(t.name)}</b><div class="small muted">${esc(t.team)} · ${esc(t.vehicle)}</div></div></div><span class="pill" style="--c:${t.status === 'idle' ? '#2f9e6b' : '#1f9aa6'}">${TS[t.status] || t.status}</span></div>
          <div class="small" style="margin:6px 0">${jobs.length ? `${jobs.length} việc: ${jobs.map((j) => esc(j.code)).join(', ')}` : 'Chưa có việc'}${t.plan?.length ? ` · lộ trình ${fmt(t.plan.length / 1000, 1)} km` : ''}</div>
          <div class="row gap-s wrap"><button class="btn btn-ghost btn-sm" data-tech-plan="${t.id}" ${jobs.length ? '' : 'disabled'}>🧭 Đề xuất lộ trình</button><button class="btn btn-ghost btn-sm" data-tech-go="${t.id}" ${jobs.some((j) => j.status === 'assigned') && t.status === 'idle' ? '' : 'disabled'}>▶ Xuất phát</button><button class="btn btn-ghost btn-sm" data-tech-app="${t.id}">📱 App</button><button class="btn btn-ghost btn-sm" data-tech-view="${t.id}">Chi tiết</button></div></div>`;
      })
      .join('');
    const pend = e.workOrders.filter((w) => w.status === 'pending_approval');
    $('mt-approvals').innerHTML = pend.length
      ? `<h3>Chờ trụ sở duyệt (${pend.length})</h3>${pend.map((w) => `<div class="card-s" style="border-color:#c56cf0"><div class="row between"><b>${esc(w.code)}</b><span class="small">${fmt(w.proposal.total)} đ</span></div><div class="small">${esc(w.title)}</div><div class="small muted">${esc(w.proposal.reason)}</div><div class="row gap-s" style="margin-top:6px"><button class="btn btn-primary btn-sm" data-wo="${w.id}">Xem & duyệt</button></div></div>`).join('')}`
      : '';
    const list = e.workOrders.filter((w) => (woFilter === 'all' ? true : woFilter === 'done' ? w.status === 'done' : w.status !== 'done'));
    $('mt-wos').innerHTML = list.slice(0, 40).map((w) => `<li class="clickable" data-wo="${w.id}"><span class="dot" style="background:${WO_STATUS[w.status].color}"></span><div style="flex:1"><div class="row between"><b>${esc(w.code)}</b><span class="pill" style="--c:${WO_STATUS[w.status].color}">${WO_STATUS[w.status].label}</span></div><div class="small">${esc(w.title)}</div><div class="small muted">${esc(w.kind)} · ${esc(w.priority)} · ${w.techId ? esc(e.tech(w.techId).name) : 'chưa giao'} · ${fmtStamp(w.created)}</div></div></li>`).join('') || '<li class="muted small">Chưa có lệnh. Chạy một kịch bản sự cố hoặc tạo lệnh từ cảnh báo.</li>';
    const due = e.dueMaintenance();
    $('mt-due').innerHTML = `<div class="row between"><h3 style="margin:0">Đến hạn bảo dưỡng định kỳ</h3><button class="btn btn-ghost btn-sm" id="due-batch" ${due.length ? '' : 'disabled'}>Tạo lệnh cho 10 đèn</button></div>
      <p class="small muted" style="margin:6px 0">${due.length} đèn quá 12 tháng chưa bảo dưỡng hoặc trên 45.000 giờ sáng.</p>`;
    $('mt-inv').innerHTML = `<table class="data-table"><thead><tr><th>Vật tư</th><th class="num">Tồn</th><th class="num">Đơn giá (giả định)</th></tr></thead><tbody>${e.inventory.map((i) => `<tr><td>${esc(i.name)}</td><td class="num" style="color:${i.stock < 3 ? 'var(--danger)' : ''}">${i.stock} ${esc(i.unit)}</td><td class="num">${fmt(i.price)}</td></tr>`).join('')}</tbody></table>`;
  }
  $('p-maint').addEventListener('click', (ev) => {
    const wo = ev.target.closest('[data-wo]');
    const plan = ev.target.closest('[data-tech-plan]');
    const go = ev.target.closest('[data-tech-go]');
    const appb = ev.target.closest('[data-tech-app]');
    const view = ev.target.closest('[data-tech-view]');
    if (wo) app.drawer.wo(Number(wo.dataset.wo));
    if (plan) {
      const id = Number(plan.dataset.techPlan);
      const p = e.planRoute(id);
      app.focusTech = id;
      app.mv.renderTechs(id);
      const coords = p.legs.flatMap((l) => l.coords);
      if (coords.length) app.mv.fitScope([], coords);
      toast(`Lộ trình đề xuất: ${p.jobs.length} điểm, ${fmt(p.length / 1000, 1)} km (ưu tiên việc khẩn, rồi đường ngắn nhất).`, 'ok', 5000);
      updateMaint();
    }
    if (go) {
      const id = Number(go.dataset.techGo);
      const t = e.tech(id);
      const p = t.plan || e.planRoute(id);
      const next = p.jobs.map((j) => e.wo(j)).find((w) => w.status === 'assigned');
      if (next) {
        e.startTravel(id, next.id);
        app.focusTech = id;
        toast(`${t.name} xuất phát tới ${next.assetCode}.`, 'ok');
      }
    }
    if (appb) app.field.open(Number(appb.dataset.techApp));
    if (view) app.drawer.tech(Number(view.dataset.techView));
    if (ev.target.id === 'due-batch') {
      const due = e.dueMaintenance().sort((a, b) => a.lastMaint - b.lastMaint).slice(0, 10);
      due.forEach((l) => e.createWorkOrder({ assetKind: 'light', assetId: l.id, kind: 'Bảo dưỡng định kỳ', priority: 'Thường', techId: e.techs[0].id }));
      toast(`Đã tạo ${due.length} lệnh bảo dưỡng và giao cho ${e.techs[0].name}.`, 'ok');
      updateMaint();
    }
  });

  // ======================= SCENARIOS & RULES =======================
  $('p-scenario').innerHTML = `
    <div class="notice">Kịch bản tạo ra sự cố mô phỏng để xem hệ thống phát hiện, gom cảnh báo, chạy luật tự động, giao việc và điều thợ. Dùng “Khôi phục” để trở lại bình thường.</div>
    <div class="row gap-s block"><button class="btn btn-primary btn-sm" id="tour">▶ Trình diễn tự động (${TOUR.length} kịch bản)</button><button class="btn btn-ghost btn-sm" id="tour-stop" hidden>Dừng</button></div>
    <div class="scen-grid block" id="scen-grid">${SCENARIOS.map((s) => `<button class="scen" data-scen="${s.id}"><span class="ic">${s.icon}</span><b>${esc(s.name)}</b><span>${esc(s.desc)}</span></button>`).join('')}</div>
    <div class="block"><h3>Luật tự động (khi … thì …)</h3><div id="rule-list"></div></div>
    <form class="block card-s" id="rule-form"><h3 style="margin-top:0">Tạo luật mới</h3><div class="form-grid">
      <label class="full">Tên luật<input name="name" required placeholder="Ví dụ: Quá nhiệt → giảm sáng tuyến 30%"></label>
      <label>Khi<select name="trigger">${Object.entries(ALARM_TYPES).map(([k, v]) => `<option value="alarm:${k}">Cảnh báo: ${v.label}</option>`).join('')}<option value="env:visibility:<">Tầm nhìn nhỏ hơn…</option><option value="env:aqi:>">AQI lớn hơn…</option></select></label>
      <label>Giá trị (với điều kiện môi trường)<input name="value" type="number" value="300"></label>
      <label>Chỉ trong<select name="zone"><option value="">Mọi phường/xã</option>${e.zones.map((z) => `<option value="${z.id}">${esc(z.name)}</option>`).join('')}</select></label>
      <label>Tạo lệnh bảo trì<select name="wo"><option value="">Không</option><option>Khẩn</option><option>Cao</option><option>Thường</option></select></label>
      <label>Gửi thông báo tới<select name="notify"><option value="">Không</option><option>đội trực ca</option><option>Trung tâm điều hành (IOC)</option><option>trưởng phòng hạ tầng</option></select></label>
      <label>Đặt mức sáng<select name="setLevel"><option value="">Không</option><option value="100">100%</option><option value="70">70%</option><option value="30">30%</option><option value="0">Tắt</option></select></label>
      <label>Phạm vi đặt sáng<select name="lvScope"><option value="route">Cùng tuyến</option><option value="cabinet">Cùng tủ</option><option value="zone">Cùng phường/xã</option><option value="city">Toàn khu</option></select></label>
      <label>Trong (phút)<input name="duration" type="number" value="60"></label>
      <div class="full"><button class="btn btn-primary btn-sm" type="submit">Lưu luật</button></div></div></form>
    <div class="block"><h3>Nhật ký kịch bản & luật</h3><ul class="list" id="rule-log"></ul></div>
    <div class="block locked-stack" id="scen-locked"></div>`;
  $('scen-locked').innerHTML = lockHead();
  $('scen-locked').append(
    lockedButton('Trình soạn luật kéo-thả, nhiều điều kiện, lịch hiệu lực', { solution: 'lighting' }),
    lockedButton('Tích hợp camera AI, đo lưu lượng, trạm môi trường thật', { solution: 'lighting', tier: 'enterprise' }),
  );
  let tourTimer = null;
  function runScenario(id) {
    const s = SCENARIOS.find((x) => x.id === id);
    const res = s.run(e);
    e.evaluate();
    toast(`${s.icon} ${s.name}`, 'warn', 3500);
    if (res?.focus) app.selectScope(res.focus, { open: false });
    if (res?.coord) app.flyTo(res.coord, 16.8);
    update();
  }
  $('scen-grid').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-scen]');
    if (b) runScenario(b.dataset.scen);
  });
  $('tour').addEventListener('click', () => {
    let i = 0;
    $('tour').hidden = true;
    $('tour-stop').hidden = false;
    const next = () => {
      if (i >= TOUR.length) return stopTour();
      runScenario(TOUR[i++]);
      tourTimer = setTimeout(next, 9000);
    };
    next();
  });
  const stopTour = () => {
    clearTimeout(tourTimer);
    $('tour').hidden = false;
    $('tour-stop').hidden = true;
  };
  $('tour-stop').addEventListener('click', stopTour);
  function renderRules() {
    $('rule-list').innerHTML = e.rules
      .map((r) => `<div class="card-s"><div class="row between"><b style="flex:1">${esc(r.name)}</b><label class="switch"><input type="checkbox" data-rule="${r.id}" ${r.enabled ? 'checked' : ''}><span></span></label></div><div class="small muted">Đã chạy ${r.count || 0} lần</div></div>`)
      .join('');
  }
  $('rule-list').addEventListener('change', (ev) => {
    const r = e.rules.find((x) => x.id === Number(ev.target.dataset.rule));
    if (!r) return;
    r.enabled = ev.target.checked;
    e.log(`${r.enabled ? 'Bật' : 'Tắt'} luật “${r.name}”.`, 'rule');
  });
  $('rule-form').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const d = Object.fromEntries(new FormData(ev.target));
    const [kind, a, b] = d.trigger.split(':');
    const trigger = kind === 'alarm' ? { kind: 'alarm', types: [a], zone: d.zone } : { kind: 'env', metric: a, op: b, value: Number(d.value) };
    const actions = [];
    if (d.wo) actions.push({ type: 'workorder', priority: d.wo, autoAssign: true });
    if (d.notify) actions.push({ type: 'notify', channel: 'thông báo', to: d.notify });
    if (d.setLevel !== '') actions.push({ type: 'setLevel', level: Number(d.setLevel), scope: d.lvScope, duration: Number(d.duration) || 60 });
    if (!actions.length) return toast('Chọn ít nhất một hành động.', 'warn');
    e.rules.push({ id: Math.max(...e.rules.map((r) => r.id)) + 1, name: d.name, enabled: true, trigger, actions });
    e.log(`Tạo luật “${d.name}”.`, 'rule');
    ev.target.reset();
    renderRules();
    toast('Đã lưu luật.', 'ok');
  });

  // ======================= ROI =======================
  const ROI_FIELDS = [
    ['lights', 'Số đèn', 'đèn'], ['oldW', 'Công suất đèn cũ (TB)', 'W'], ['newW', 'Công suất LED mới (TB)', 'W'], ['hours', 'Số giờ chiếu sáng / đêm', 'giờ'],
    ['dimSaving', 'Tiết kiệm thêm nhờ giảm sáng (theo lịch toàn khu)', '%'], ['price', 'Giá điện (giả định)', 'đ/kWh'], ['capex', 'Đầu tư mỗi đèn: LED + bộ điều khiển (giả định)', 'đ'], ['co2', 'Hệ số phát thải (giả định)', 'kg CO₂/kWh'],
  ];
  $('p-roi').innerHTML = `<div class="notice">Số liệu điền sẵn từ khu vực đang quản lý. Giá điện, suất đầu tư và hệ số phát thải là giả định, hãy sửa theo số liệu của bạn.</div>
    <form id="roi" class="block"></form><div class="block kpis" id="roi-out"></div>
    <p class="small muted">Ước tính sơ bộ, chưa gồm chi phí bảo trì giảm và tuổi thọ đèn. PoC sẽ đo trên dữ liệu tiêu thụ thật.</p>
    <button class="btn btn-primary btn-sm" id="roi-send">Gửi kết quả cho sale</button>`;
  let lastRoi = null;
  const rd = e.roiDefaults();
  $('roi').innerHTML = ROI_FIELDS.map(([k, l, u]) => `<label style="margin-bottom:8px"><span>${l} <span class="muted small">(${u})</span></span><input type="number" step="any" min="0" name="${k}" value="${rd[k]}"></label>`).join('');
  const computeRoi = () => {
    const v = Object.fromEntries([...new FormData($('roi'))].map(([k, x]) => [k, Number(x) || 0]));
    const oldKwh = (v.lights * v.oldW * v.hours * 365) / 1000;
    const newKwh = ((v.lights * v.newW * v.hours * 365) / 1000) * (1 - v.dimSaving / 100);
    const saveKwh = Math.max(0, oldKwh - newKwh);
    const saveMoney = saveKwh * v.price;
    const capex = v.lights * v.capex;
    const payback = saveMoney > 0 ? capex / saveMoney : Infinity;
    lastRoi = { v, saveKwh, saveMoney, payback };
    $('roi-out').innerHTML = `<div class="kpi"><b>${fmt(saveKwh / 1000, 0)}</b><span>MWh tiết kiệm / năm</span></div><div class="kpi"><b style="color:var(--ok)">${oldKwh ? fmt((saveKwh / oldKwh) * 100, 0) : 0}%</b><span>Giảm điện năng</span></div><div class="kpi"><b>${fmt(saveMoney / 1e6, 0)}</b><span>Triệu đồng / năm</span></div><div class="kpi"><b>${Number.isFinite(payback) ? fmt(payback, 1) : '–'}</b><span>Năm hoàn vốn</span></div><div class="kpi"><b>${fmt((saveKwh * v.co2) / 1000, 0)}</b><span>Tấn CO₂ giảm / năm</span></div><div class="kpi"><b>${fmt(capex / 1e9, 2)}</b><span>Tỷ đồng đầu tư</span></div>`;
  };
  $('roi').addEventListener('input', computeRoi);
  computeRoi();
  $('roi-send').addEventListener('click', () => {
    const r = lastRoi;
    openContact({ solution: 'lighting', tier: 'poc', note: `Kết quả tính nhanh: ${fmt(r.v.lights)} đèn, ${fmt(r.v.oldW)}W → ${fmt(r.v.newW)}W, tiết kiệm ~${fmt(r.saveKwh / 1000, 0)} MWh/năm (~${fmt(r.saveMoney / 1e6, 0)} triệu đồng), hoàn vốn ~${Number.isFinite(r.payback) ? fmt(r.payback, 1) : '–'} năm. Tôi muốn đánh giá trên số liệu thật.` });
  });

  // ======================= update loop =======================
  function badges() {
    const unack = [...e.alarms.values()].filter((a) => !a.ack).length;
    $('badge-alarms').textContent = unack || '';
    const pend = e.workOrders.filter((w) => w.status === 'pending_approval' || w.status === 'new').length;
    $('badge-wo').textContent = pend || '';
  }
  const busy = interactionGuard(document.querySelector('.side'));
  function update(fromTimer = false) {
    badges();
    if (fromTimer && busy()) return;
    if (visible('overview')) updateOverview();
    if (visible('manage')) {
      scopeCard();
      tree();
    }
    if (visible('alarms')) updateAlarms();
    if (visible('maint')) updateMaint();
    if (visible('scenario')) $('rule-log').innerHTML = e.events.filter((x) => ['rule', 'scenario'].includes(x.kind)).slice(0, 20).map(logItem).join('') || '<li class="muted small">Chưa có.</li>';
    if (visible('scenario')) renderRules();
    if (visible('schedule')) previewSchedule();
  }
  function updateAll() {
    renderSchedules();
    renderRules();
    previewSchedule();
    $('add-cab').innerHTML = `<option value="auto">Tự chọn tủ gần nhất</option>${cabOptions()}`;
    update();
  }
  document.querySelectorAll('.side [data-tab]').forEach((b) => b.addEventListener('click', () => setTimeout(update, 0)));
  return { update, updateAll, openAddLights };
}

// Points every `spacing` m along a polyline; optional staggered second side (~10 m offset).
function spreadAlong(pts, spacing, both) {
  const out = [];
  if (pts.length < 2) return out;
  let carry = 0;
  let k = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const len = distanceM(a, b);
    if (!len) continue;
    // unit normal in degrees (approx)
    const mx = 111320 * Math.cos((a[1] * Math.PI) / 180);
    const dx = ((b[0] - a[0]) * mx) / len;
    const dy = ((b[1] - a[1]) * 110540) / len;
    let d = carry;
    while (d <= len) {
      const t = d / len;
      let p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      if (both) {
        const side = k % 2 ? 1 : -1;
        p = [p[0] + (-dy * 6 * side) / mx, p[1] + (dx * 6 * side) / 110540];
      }
      out.push(p);
      k++;
      d += both ? spacing / 2 : spacing;
    }
    carry = d - len;
  }
  return out.slice(0, 200);
}

export { fmtDate, dateOf, ALARM_TYPES };
