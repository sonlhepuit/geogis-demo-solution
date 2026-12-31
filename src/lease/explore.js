// Leasing Twin, the side of someone looking for space: several buildings on a map, one search over all of them,
// units side by side, building facts, packages of several floors, rooms and seats by the hour or the day.
import { esc, fmt, toast, downloadBlob } from '../shared/layout.js';
import { distanceM } from '../shared/geo.js';
import { analyzeUnit, fitForNeed, fitOut, leaseCost } from './plan.js';
import { layoutSvg } from './furnish-core.js';
import { monthOf, monthText } from './finance.js';
import { openDialog, dialogHead } from './money.js';
import { addDays, dayText } from './desk.js';
import { BUILDINGS, USES, floorText, hasDesks, infoOf, useLabel, useOf } from './towers.js';

const MAX_CMP = 4;
// app: { state, L, money, peek(id) -> { id, b, units, store, desk }, open(bid, unit), refresh, unitsChanged, visit(u), session, desk() }
export function createExploreUI(app) {
  const { state, L } = app;
  const S = { use: 'office', people: 25, area: 0, budget: 0, km: 0, from: null, res: null, busy: false, sites: new Map(), ...JSON.parse(app.session.get('city') || '{}') };
  S.sites = new Map();
  S.res = null;
  const remember = () => app.session.set('city', JSON.stringify({ use: S.use, people: S.people, area: S.area, budget: S.budget, km: S.km, from: S.from }));
  let picks = JSON.parse(app.session.get('compare') || '[]').filter((x) => infoOf(x.b)).slice(0, MAX_CMP);
  const keep = () => {
    app.session.set('compare', JSON.stringify(picks));
    drawTray();
  };
  const nameOf = (id) => (infoOf(id)?.name || app.nameOf(id)).replace(' (mô phỏng)', '');
  const tariffOf = (id) => ({ car: infoOf(id)?.profile.carFee ?? 1500000, bike: infoOf(id)?.profile.bikeFee ?? 120000 });
  const mapsKm = (id) => (S.from && infoOf(id) ? distanceM(S.from, [infoOf(id).site.lon, infoOf(id).site.lat]) / 1000 : null);
  // roads are longer than the crow flies; about 18 km/h door to door in town
  const trip = (km) => ({ road: km * 1.35, min: Math.round(((km * 1.35) / 18) * 60) + 5 });

  // ---------------------------------------------------------------- several buildings
  async function sites() {
    for (const i of BUILDINGS) if (!S.sites.has(i.id) || i.id === state.bid) {
      S.sites.set(i.id, await app.peek(i.id));
      await new Promise((ok) => setTimeout(ok)); // let the page breathe between two buildings
    }
    return S.sites;
  }
  // the section of a building: one line per floor, coloured by use
  function sectionSvg(x) {
    const fl = x.b.floors;
    const top = fl.at(-1).elev + fl.at(-1).h;
    const low = Math.min(0, fl[0].elev);
    const k = 74 / Math.max(top - low, 60);
    const wide = (f) => {
      const b = x.b.plans[f.key].bbox;
      return ((b.maxX - b.minX) / 60) * 40;
    };
    return `<svg viewBox="0 0 44 78" width="44" height="78" aria-hidden="true">${fl.map((f) => `<rect x="${(22 - wide(f) / 2).toFixed(1)}" y="${(76 - (f.elev + f.h - low) * k).toFixed(2)}" width="${wide(f).toFixed(1)}" height="${Math.max(0.8, f.h * k - 0.4).toFixed(2)}" fill="${USES[f.use || (f.podium ? 'retail' : 'office')].color}"/>`).join('')}<line x1="0" x2="44" y1="${76 + low * k}" y2="${76 + low * k}" stroke="currentColor" stroke-width="0.7"/></svg>`;
  }
  function siteCard(i) {
    const x = S.sites.get(i.id);
    const us = x ? [...x.units.values()] : [];
    const free = us.filter((u) => u.status === 'vacant');
    const uses = [...new Set(us.map(useOf))];
    const km = mapsKm(i.id);
    return `<div class="site-card${i.id === state.bid ? ' on' : ''}">
      <div class="site-sec">${x ? sectionSvg(x) : ''}</div>
      <div><b>${esc(nameOf(i.id))}</b><span class="small muted">${esc(i.grade)} · ${esc(i.area)}</span>
      <span class="small">${esc(L(...i.blurb))}</span>
      <span class="small">${x ? `<b class="ok-t">${free.length}</b> ${L('ô trống', 'vacant')} / ${us.length} · ${uses.map((k) => `<i class="use-dot" style="background:${USES[k].color}"></i>${useLabel(k, state.lang)}`).join(' ')}` : L('Đang dựng…', 'Building…')}</span>
      ${km != null ? `<span class="small">📍 ${fmt(trip(km).road, 1)} km, ${L('khoảng', 'about')} ${trip(km).min} ${L('phút', 'min')}</span>` : ''}</div>
      <button class="btn btn-ghost btn-sm" data-x="site" data-id="${i.id}">${i.id === state.bid ? L('Đang xem', 'Open') : L('Mở 3D', 'Open 3D')}</button></div>`;
  }

  let map = null;
  let mapBox = null;
  let homeMark = null;
  async function drawMap(host) {
    if (!mapBox) {
      mapBox = document.createElement('div');
      mapBox.className = 'city-map';
    }
    host.replaceChildren(mapBox);
    if (map) return map.resize();
    if (mapBox.dataset.on) return;
    mapBox.dataset.on = '1';
    try {
      const { createMap, maplibregl } = await import('../shared/map.js');
      const lon = BUILDINGS.map((b) => b.site.lon);
      const lat = BUILDINGS.map((b) => b.site.lat);
      map = createMap(mapBox, { bounds: [[Math.min(...lon) - 0.01, Math.min(...lat) - 0.016], [Math.max(...lon) + 0.01, Math.max(...lat) + 0.012]], cooperativeGestures: true });
      for (const b of BUILDINGS) {
        const el = document.createElement('button');
        el.className = 'city-pin';
        el.textContent = b.id === 'technosoft' ? 'TECHNOSOFT' : b.id.toUpperCase();
        el.title = nameOf(b.id);
        el.onclick = (e) => {
          e.stopPropagation();
          app.open(b.id);
        };
        new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat([b.site.lon, b.site.lat]).addTo(map);
      }
      const pin = () => {
        if (!S.from) return;
        const el = document.createElement('div');
        el.className = 'city-home';
        el.textContent = '📍';
        homeMark ||= new maplibregl.Marker({ element: el, anchor: 'bottom' });
        homeMark.setLngLat(S.from).addTo(map);
      };
      pin();
      map.on('click', (e) => {
        S.from = [e.lngLat.lng, e.lngLat.lat];
        remember();
        pin();
        S.res = S.res && rank(S.res);
        app.refresh();
      });
    } catch (err) {
      console.warn('map unavailable', err);
      mapBox.textContent = L('Không tải được bản đồ. Danh sách bên dưới vẫn dùng được.', 'The map could not be loaded. The list below still works.');
    }
  }

  const fits = new Map();
  const needKey = () => `${S.people}|${state.need.meeting}|${state.need.pantry}`;
  function seatsOf(x, u, need = null) {
    if (!hasDesks(u)) return null;
    const k = `${x.id}|${u.key}|${u.label}|${need ? needKey() : ''}`;
    if (!fits.has(k)) fits.set(k, need ? fitForNeed(x.b.plans[u.key], u, need) : { rooms: [], props: [], ...fitOut(x.b.plans[u.key], u, 'std') });
    return fits.get(k);
  }
  const costFor = (x, u, people) => leaseCost(u, { people: hasDesks(u) ? people : 2, tariff: tariffOf(x.id) });
  function rank(list) {
    return list
      .map((r) => {
        const km = mapsKm(r.b);
        const flags = [r.seats != null && r.seats < S.people && L(`thiếu ${S.people - r.seats} chỗ`, `${S.people - r.seats} seats short`), S.area && r.area < S.area && L('nhỏ hơn yêu cầu', 'too small'), S.budget && r.total > S.budget * 1e6 && L('vượt ngân sách', 'over budget'), S.km && km != null && trip(km).road > S.km && L('xa hơn yêu cầu', 'too far')].filter(Boolean);
        return { ...r, km, flags, score: flags.length * 1000 + r.total / 1e6 + (r.seats != null ? Math.max(0, r.seats - S.people) * 0.8 : 0) + (km || 0) * 3 };
      })
      .sort((a, b) => a.score - b.score);
  }
  async function search(host) {
    const f = (k) => host.querySelector(`[data-c="${k}"]`)?.value;
    S.use = f('use') || S.use;
    S.people = Math.max(1, Math.min(400, Number(f('people')) || S.people));
    S.area = Math.max(0, Number(f('area')) || 0);
    S.budget = Number(f('budget')) || 0;
    S.km = Number(f('km')) || 0;
    remember();
    S.busy = true;
    app.refresh();
    await sites();
    const out = [];
    for (const x of S.sites.values()) {
      for (const u of x.units.values()) {
        if (u.status !== 'vacant' || useOf(u) !== S.use) continue;
        const need = { ...state.need, people: S.people };
        const fit = seatsOf(x, u, S.use === 'office' ? need : null);
        out.push({ b: x.id, u: u.id, area: u.area, seats: fit ? fit.seats : null, total: costFor(x, u, S.people).total, ready: u.ready });
      }
      await new Promise((ok) => setTimeout(ok));
    }
    S.busy = false;
    // a few of each building, not twelve twins of one floor
    const seen = {};
    S.res = rank(out).filter((r) => (seen[r.b] = (seen[r.b] || 0) + 1) <= 5);
    S.found = out.length;
    app.refresh();
  }
  function resultsHTML() {
    if (S.busy) return `<p class="small muted">${L('Đang xếp thử từng ô trống ở các tòa…', 'Test-fitting every vacant unit…')}</p>`;
    if (!S.res) return '';
    if (!S.res.length) return `<p class="small muted">${L('Hiện không có ô trống loại này.', 'Nothing vacant of this kind.')}</p>`;
    return `<p class="small" style="margin:8px 0 4px"><b>${S.res.filter((r) => !r.flags.length).length}</b> ${L('ô hợp nhất, mỗi tòa tối đa 5 ô', 'best matches, up to 5 per building')}</p><div class="city-res">${S.res
      .slice(0, 10)
      .map((r) => {
        const on = picks.some((p) => p.b === r.b && p.u === r.u);
        return `<div class="city-row"><button data-x="open" data-bid="${r.b}" data-u="${esc(r.u)}"><b>${esc(nameOf(r.b))} · ${esc(r.u)}</b><span class="small">${fmt(r.area)} m²${r.seats != null ? ` · ${r.seats} ${L('chỗ', 'seats')}` : ''} · ≈ ${app.money(r.total)}/${L('tháng', 'month')}</span><span class="small muted">${L('Bàn giao', 'Available')} ${esc(r.ready || '—')}${r.km != null ? ` · ${fmt(trip(r.km).road, 1)} km` : ''}${r.flags.length ? ` · <span class="warn-t">${r.flags.join(', ')}</span>` : ''}</span></button><button class="btn btn-ghost btn-sm" data-x="cmp" data-bid="${r.b}" data-u="${esc(r.u)}" aria-pressed="${on}">${on ? '✓' : '＋'} ${L('So sánh', 'Compare')}</button></div>`;
      })
      .join('')}</div>`;
  }
  const opt = (v, cur, text) => `<option value="${v}" ${String(v) === String(cur) ? 'selected' : ''}>${text}</option>`;
  function renderCity(host) {
    const desks = ['office', 'room'].includes(S.use);
    host.innerHTML = `
      <div class="block"><h3 style="margin:0">${L('Tìm ở nhiều tòa', 'Search all buildings')}</h3><p class="small muted" style="margin:4px 0 0">${L('Bốn tòa mẫu, vị trí và số liệu mô phỏng. Bấm lên bản đồ để đặt nơi ở hoặc nơi làm, hệ thống ước tính quãng đường.', 'Four sample buildings, simulated sites and data. Click the map to set where you live or work and see the distance.')}</p></div>
      <div class="block" id="city-map"></div>
      <div class="block card-s need-card">
        <div class="form-grid">
          <label class="small">${L('Loại mặt bằng', 'Kind of space')}<select data-c="use">${['office', 'room', 'retail', 'apartment'].map((k) => opt(k, S.use, useLabel(k, state.lang))).join('')}</select></label>
          ${desks ? `<label class="small">${L('Số người', 'Headcount')}<input type="number" data-c="people" min="1" max="400" value="${S.people}"></label>` : `<label class="small">${L('Diện tích từ (m²)', 'Area from (m²)')}<input type="number" data-c="area" min="0" max="5000" value="${S.area || ''}"></label>`}
          <label class="small">${L('Ngân sách / tháng, đã gồm phí', 'All-in budget / month')}<select data-c="budget">${[0, 15, 25, 50, 80, 120, 200, 400].map((v) => opt(v, S.budget, v ? `≤ ${v} ${L('triệu', 'M VND')}` : L('Không giới hạn', 'Any'))).join('')}</select></label>
          <label class="small">${L('Cách điểm đã đặt', 'Distance from the pin')}<select data-c="km" ${S.from ? '' : 'disabled'}>${[0, 3, 5, 8].map((v) => opt(v, S.km, v ? `≤ ${v} km` : S.from ? L('Bao xa cũng được', 'Any') : L('Chưa đặt điểm', 'No pin yet'))).join('')}</select></label>
        </div>
        <button class="btn btn-primary btn-sm" data-x="search" style="margin-top:8px" ${S.busy ? 'disabled' : ''}>${L('Tìm ở cả bốn tòa', 'Search all four')}</button>
        ${resultsHTML()}
      </div>
      <div class="block site-list">${BUILDINGS.map(siteCard).join('')}</div>`;
    drawMap(host.querySelector('#city-map'));
    host.querySelector('[data-c="use"]').onchange = (e) => {
      S.use = e.target.value;
      S.res = null;
      remember();
      renderCity(host);
    };
    if (BUILDINGS.some((b) => !S.sites.has(b.id)) && !S.loading) {
      S.loading = true;
      sites().finally(() => {
        S.loading = false;
        const el = host.querySelector('.site-list');
        if (el) el.innerHTML = BUILDINGS.map(siteCard).join('');
      });
    } else S.sites.set(state.bid, app.now());
  }

  // ---------------------------------------------------------------- side by side
  const tray = document.createElement('div');
  tray.className = 'overlay-card cmp-tray';
  tray.hidden = true;
  document.querySelector('.stage').append(tray);
  function drawTray() {
    tray.hidden = !picks.length;
    tray.innerHTML = `<span class="small">${picks.map((p, i) => `<span class="cmp-chip">${p.b === state.bid ? '' : `${esc(nameOf(p.b).split(':')[0])} · `}${esc(p.u)}<button data-x="cmp-del" data-i="${i}" aria-label="${L('Bỏ', 'Remove')} ${esc(p.u)}">✕</button></span>`).join('')}</span><button class="btn btn-primary btn-sm" data-x="cmp-open" ${picks.length < 2 ? 'disabled' : ''}>⚖ ${picks.length < 2 ? L('Thêm 1 ô để so sánh', 'Add one more') : `${L('So sánh', 'Compare')} ${picks.length} ${L('ô', 'units')}`}</button>`;
  }
  tray.addEventListener('click', (e) => onClick(e));
  const picked = (b, u) => picks.some((p) => p.b === b && p.u === u);
  function toggle(b, u) {
    if (picked(b, u)) picks = picks.filter((p) => !(p.b === b && p.u === u));
    else if (picks.length >= MAX_CMP) return toast(L('So sánh tối đa 4 ô.', 'Up to 4 units.'), 'warn');
    else picks.push({ b, u });
    keep();
    app.refresh();
  }
  async function compareRows() {
    const cols = [];
    for (const p of picks) {
      const x = p.b === state.bid ? app.now() : await app.peek(p.b);
      const u = x.units.get(p.u);
      if (!u) continue;
      const fit = seatsOf(x, u);
      const f = x.b.floors.find((g) => g.n === u.floor);
      const a = analyzeUnit(x.b.plans[u.key], u, { day: state.day, obstacles: state.ctx.get(x.id)?.buildings, elev: f.elev });
      const people = hasDesks(u) ? S.people : 2;
      const c = costFor(x, u, people);
      const P = infoOf(p.b)?.profile;
      const km = mapsKm(p.b);
      cols.push({ p, x, u, fit, a, c, P, km, people });
    }
    // seats missing for the headcount asked for; such a unit cannot win on cost
    const short = (k) => (k.fit ? Math.max(0, S.people - k.fit.seats) : 0);
    // [label, text per column, value for "best", -1 = lower is better]
    const rows = [
      [L('Công năng', 'Use'), (k) => useLabel(useOf(k.u), state.lang)],
      [L('Diện tích', 'Area'), (k) => `${fmt(k.u.area)} m²`],
      [L('Chỗ ngồi (xếp chuẩn)', 'Seats (standard)'), (k) => (k.fit ? `${k.fit.seats}${short(k) ? ` <span class="warn-t">${L(`thiếu ${short(k)}`, `${short(k)} short`)}</span>` : ''}` : '—'), (k) => k.fit?.seats, 1],
      [L('Tổng chi phí / tháng', 'All-in / month'), (k) => `<b>${app.money(k.c.total)}</b>`, (k) => (short(k) ? null : k.c.total), -1],
      [L('Tính trên 1 m²', 'Per m²'), (k) => `${fmt(k.c.total / k.u.area)} đ`, (k) => k.c.total / k.u.area, -1],
      [L(`Bình quân / người (${S.people} người)`, `Per person (${S.people})`), (k) => (hasDesks(k.u) ? app.money(k.c.total / k.people) : '—'), (k) => (hasDesks(k.u) && !short(k) ? k.c.total / k.people : null), -1],
      [L('Đặt cọc', 'Deposit'), (k) => app.money(k.c.deposit), (k) => k.c.deposit, -1],
      [L('Bàn giao', 'Available'), (k) => (k.u.status === 'vacant' ? esc(k.u.ready || '—') : L('Chưa trống', 'Not vacant'))],
      [L('Hướng nhìn', 'Outlook'), (k) => esc(k.a.facing.map(([d]) => app.cmp(d)).join(', ') || '—')],
      [L('Nắng chiều vào ô', 'Afternoon sun'), (k) => `${fmt(k.a.sunHours.afternoon, 1)} h`, (k) => k.a.sunHours.afternoon, -1],
      [L('Gửi ô tô / tháng', 'Car parking / month'), (k) => (k.P ? app.money(k.P.carFee) : '—'), (k) => k.P?.carFee, -1],
      [L('Quãng đường', 'Distance'), (k) => (k.km != null ? `${fmt(trip(k.km).road, 1)} km` : L('chưa đặt điểm', 'no pin')), (k) => k.km, -1],
    ].map(([label, text, val, dir]) => {
      const v = val ? cols.map(val) : [];
      const good = v.filter((q) => q != null);
      const best = good.length > 1 && Math.min(...good) !== Math.max(...good) ? (dir < 0 ? Math.min(...good) : Math.max(...good)) : null;
      return { label, cells: cols.map((k, i) => ({ html: text(k), best: best != null && v[i] === best })) };
    });
    return { cols, rows };
  }
  async function openCompare() {
    const { cols, rows } = await compareRows();
    if (cols.length < 2) return toast(L('Có ô không còn trong tòa nhà.', 'A unit no longer exists.'), 'warn');
    const table = (links) => `<div class="map-table cmp-wrap"><table class="data-table cmp-table"><thead><tr><th></th>${cols.map((k) => `<th>${esc(nameOf(k.p.b))}<br><b>${esc(k.u.id)}</b></th>`).join('')}</tr></thead><tbody>
      ${links ? `<tr><td></td>${cols.map((k) => `<td>${layoutSvg(k.x.b.plans[k.u.key], k.u, k.fit || k.x.b.plans[k.u.key].decor?.[k.u.label], { width: 150, height: 105, labels: false })}</td>`).join('')}</tr>` : ''}
      ${rows.map((r) => `<tr><td>${esc(r.label)}</td>${r.cells.map((c) => `<td class="${c.best ? 'best' : ''}">${c.html}${c.best ? ' <span class="ok-t" title="tốt nhất">✓</span>' : ''}</td>`).join('')}</tr>`).join('')}
      ${links ? `<tr><td></td>${cols.map((k, i) => `<td><button type="button" class="btn btn-primary btn-sm" data-go="${i}">${L('Mở 3D', 'Open 3D')}</button></td>`).join('')}</tr>` : ''}</tbody></table></div>`;
    const { dlg, close } = openDialog(
      `<div class="contact-form">${dialogHead(L('So sánh các ô', 'Compare units'), L('Chi phí đã gồm thuê, phí dịch vụ, gửi xe, VAT. ✓ là số tốt nhất trong hàng. Số liệu mô phỏng.', 'Rent, service charge, parking and VAT included. ✓ = best in the row. Simulated data.'), L('Đóng', 'Close'))}${table(true)}
      <div class="row gap-s end wrap"><button type="button" class="btn btn-ghost" data-save>⬇ ${L('Tải bảng trình sếp duyệt', 'Download for approval')}</button></div></div>`,
      null,
      'wide-dialog',
    );
    dlg.addEventListener('click', (e) => {
      const i = e.target.closest('[data-go]')?.dataset.go;
      if (i != null) {
        close();
        app.open(cols[i].p.b, cols[i].u.id);
      }
      if (e.target.closest('[data-save]')) {
        const css = 'body{font:14px/1.5 Arial,sans-serif;margin:28px;color:#1c2430}table{border-collapse:collapse;width:100%}td,th{border:1px solid #c9d0da;padding:7px 9px;text-align:left}.best{background:#e6f5ec}.sg td{height:70px;vertical-align:top}';
        downloadBlob(`<!doctype html><html lang="vi"><meta charset="utf-8"><title>So sánh mặt bằng</title><style>${css}</style><h1 style="font-size:20px">${L('Bảng so sánh mặt bằng thuê', 'Comparison of rental space')}</h1><p>${dayText(app.desk().today())} · ${L('số liệu mô phỏng từ bản demo Leasing Twin', 'simulated data from the Leasing Twin demo')}</p>${table(false)}<table class="sg" style="margin-top:20px"><tr><td>${L('Người đề xuất', 'Proposed by')}</td><td>${L('Kế toán', 'Finance')}</td><td>${L('Người duyệt', 'Approved by')}</td></tr></table></html>`, 'so-sanh-mat-bang.html', 'text/html;charset=utf-8');
      }
    });
  }

  // ---------------------------------------------------------------- facts about the building
  function profileCard() {
    const i = infoOf(state.bid);
    if (!i) return '';
    const P = i.profile;
    const park = app.desk().parking();
    const row = (k, v) => `<tr><td>${k}</td><td>${v}</td></tr>`;
    return `<details class="block card-s facts" data-facts ${S.facts ? 'open' : ''}><summary><b>🏢 ${L('Hồ sơ tòa nhà', 'Building facts')}</b><span class="small muted">${esc(i.grade)} · ${L('mô phỏng', 'simulated')}</span></summary>
      <table class="kv">
        ${row(L('Đưa vào sử dụng', 'Completed'), P.year)}${row(L('Thang máy', 'Lifts'), P.lifts)}
        ${row(L('Để xe', 'Parking'), `${fmt(park.cars)} ${L('ô tô, còn', 'cars, free')} <b>${fmt(park.free)}</b> · ${fmt(park.bikes)} ${L('xe máy', 'motorbikes')}`)}
        ${row(L('Phí gửi xe / tháng', 'Parking fee / month'), `${fmt(P.carFee)} đ ${L('ô tô', 'car')} · ${fmt(P.bikeFee)} đ ${L('xe máy', 'motorbike')}`)}
        ${row(L('Điện, nước', 'Power, water'), `${fmt(P.power)} đ/kWh · ${fmt(P.water)} đ/m³`)}
        ${row(L('Điều hòa ngoài giờ', 'After-hours cooling'), `${fmt(P.acHour)} đ/${L('giờ', 'hour')}`)}
        ${row(L('Giờ hoạt động', 'Hours'), `${L('Văn phòng', 'Offices')} ${P.hours.office.join('–')} · ${L('cửa hàng', 'shops')} ${P.hours.retail.join('–')}`)}
        ${row(L('Trần, tải trọng sàn', 'Ceiling, floor load'), `${fmt(P.ceiling, 1)} m · ${P.load} kg/m²`)}
        ${row(L('Điện dự phòng', 'Backup power'), esc(P.backup))}
      </table>
      <p class="small" style="margin:8px 0 2px"><b>${L('PCCC', 'Fire safety')}</b></p><ul class="small tight">${P.pccc.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
      <p class="small" style="margin:8px 0 2px"><b>${L('Quy định fit-out', 'Fit-out rules')}</b></p><ul class="small tight">${P.rules.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></details>`;
  }

  // ---------------------------------------------------------------- package of floors
  function openPackage(floors = null) {
    const D = app.desk();
    const all = [...state.units.values()];
    const levels = [...new Set(all.map((u) => u.floor))].sort((a, b) => b - a);
    const kinds = [...new Set(all.map(useOf))];
    const lead = floors || [];
    const F = { use: kinds.includes('office') ? 'office' : kinds[0], on: new Set(lead), start: monthOf() + 2, months: 60, esc: 5, naming: false };
    const { dlg, close } = openDialog(
      `<form class="contact-form">${dialogHead(L('Thuê nhiều tầng hoặc cả tòa', 'Several floors or the whole building'), `${esc(state.building.name)} · ${L('một hợp đồng, một ngày kết thúc', 'one contract, one end date')}`, L('Đóng', 'Close'))}
      <div class="pack-grid"><div><div class="row between gap-s wrap"><span class="small"><b>${L('Chọn tầng', 'Pick floors')}</b></span><span class="row gap-s">${kinds.length > 1 ? `<button type="button" class="btn btn-ghost btn-sm" data-all="use">${L('Mọi tầng văn phòng', 'All office floors')}</button>` : ''}<button type="button" class="btn btn-ghost btn-sm" data-all="all">${L('Cả tòa', 'Whole building')}</button></span></div><div class="pack-floors">${levels
        .map((n) => {
          const us = all.filter((u) => u.floor === n);
          const v = us.filter((u) => u.status === 'vacant').length;
          return `<label class="pack-fl" style="--use:${USES[useOf(us[0])].color}"><input type="checkbox" value="${n}" ${F.on.has(n) ? 'checked' : ''}><b>${esc(floorText(n, state.lang))}</b><span class="small muted">${fmt(us.reduce((s, u) => s + u.area, 0))} m² · ${v}/${us.length} ${L('trống', 'vacant')}</span></label>`;
        })
        .join('')}</div></div>
      <div><div class="grid-2"><label>${L('Bắt đầu', 'Start')}<select name="start">${Array.from({ length: 12 }, (_, i) => opt(monthOf() + 1 + i, F.start, monthText(monthOf() + 1 + i))).join('')}</select></label><label>${L('Thời hạn', 'Term')}<select name="months">${[24, 36, 60, 84].map((m) => opt(m, F.months, `${m} ${L('tháng', 'months')}`)).join('')}</select></label></div>
        <label class="chk small"><input type="checkbox" name="naming"> <span>${L('Quyền đặt tên, biển hiệu mặt tiền', 'Naming and signage rights')}</span></label>
        <div class="pack-out"></div>
        <div class="grid-2"><label>${L('Công ty', 'Company')}<input name="client" required maxlength="80"></label><label>${L('Điện thoại', 'Phone')}<input name="phone" type="tel" maxlength="30"></label></div>
        <div class="row gap-s end"><button type="button" class="btn btn-ghost" data-close>${L('Để sau', 'Later')}</button><button type="submit" class="btn btn-primary">${L('Gửi đề nghị', 'Send request')}</button></div></div></div></form>`,
      (f) => {
        const r = D.askPackage({ picked: picksNow().map((u) => u.id), start: F.start, months: F.months, esc: F.esc, naming: F.naming, client: `${f.client.trim()}`, phone: f.phone });
        if (!r.ok) {
          toast(r.text, 'warn', 5000);
          return false;
        }
        toast(L('Đã gửi đề nghị thuê gói. Chủ tòa duyệt ở tab Vận hành (mô phỏng).', 'Request sent (simulated).'), 'ok', 5000);
        app.refresh();
      },
      'wide-dialog',
    );
    const picksNow = () => all.filter((u) => F.on.has(u.floor));
    const out = dlg.querySelector('.pack-out');
    const draw = () => {
      const P = D.plan({ picked: picksNow(), start: F.start, months: F.months, esc: F.esc, naming: F.naming });
      if (!P.items.length) return (out.innerHTML = `<div class="notice small">${L('Chọn ít nhất một tầng.', 'Pick at least one floor.')}</div>`);
      const skip = P.items.filter((x) => ['hold', 'late'].includes(x.state));
      const maxA = Math.max(...P.rows.map((r) => r.area), 1);
      const W = 280;
      const step = W / P.rows.length;
      out.innerHTML = `<div class="kpis"><div class="kpi"><b>${fmt(P.area)} m²</b><span>${P.floors.length} ${L('tầng trọn', 'full floors')} · ${fmt(P.share * 100)}% ${L('tòa', 'of building')}</span></div><div class="kpi"><b>−${P.off}%</b><span>${L('Giảm so với giá thuê lẻ', 'Off the single-unit price')}</span></div><div class="kpi"><b>${app.money(P.monthly)}</b><span>${L('Tiền thuê / tháng khi nhận đủ', 'Rent / month once complete')}</span></div><div class="kpi"><b>${app.money(P.saved)}</b><span>${L('Tiết kiệm cả kỳ', 'Saved over the term')}</span></div></div>
        ${P.next ? `<p class="small" style="margin:6px 0">${L(`Thêm ${P.next.floors - P.floors.length} tầng trọn nữa thì mức giảm lên ${P.next.off + (F.months >= 60 ? 2 : 0)}%.`, `${P.next.floors - P.floors.length} more full floor(s) bring ${P.next.off + (F.months >= 60 ? 2 : 0)}% off.`)}</p>` : ''}
        <b class="small">${L('Bàn giao theo đợt', 'Phased handover')}</b>
        <svg viewBox="0 0 ${W} 46" class="pack-chart" preserveAspectRatio="none" role="img" aria-label="${L('Diện tích đang thuê theo tháng', 'Area let by month')}">${P.rows.map((r, i) => `<rect x="${(i * step).toFixed(2)}" width="${Math.max(0.5, step - 0.6).toFixed(2)}" y="${(44 - (r.area / maxA) * 42).toFixed(1)}" height="${((r.area / maxA) * 42).toFixed(1)}"><title>${monthText(r.m)}: ${fmt(r.area)} m²</title></rect>`).join('')}</svg>
        <ul class="small tight">${P.phases.slice(0, 5).map((p) => `<li><b>${monthText(p.m)}</b>: ${fmt(p.area)} m², ${p.units.length} ${L('ô', 'units')}${p.m > F.start ? ` (${L('sau khi khách cũ hết hạn', 'after the current lease ends')})` : ''}</li>`).join('')}${P.phases.length > 5 ? `<li>… ${P.phases.length - 5} ${L('đợt nữa', 'more')}</li>` : ''}</ul>
        ${skip.length ? `<p class="small warn-t" style="margin:4px 0">${L(`${skip.length} ô chưa đưa vào gói: đang có khách giữ hoặc hợp đồng còn trên 12 tháng.`, `${skip.length} units left out: on hold, or let for more than 12 months.`)}</p>` : ''}
        <p class="small muted" style="margin:4px 0">${L(`Đặt cọc ${app.money(P.deposit)}. Chưa gồm phí dịch vụ và VAT. Mức giảm, phí đặt tên là mô phỏng.`, `Deposit ${app.money(P.deposit)}. Excluding service charge and VAT. Simulated terms.`)}${F.naming ? ` ${P.nameFee ? L(`Quyền đặt tên ${app.money(P.nameFee)}/tháng.`, `Naming ${app.money(P.nameFee)}/month.`) : L('Quyền đặt tên miễn phí từ nửa tòa.', 'Naming is free from half of the building.')}` : ''}</p>`;
    };
    dlg.addEventListener('change', (e) => {
      if (e.target.closest('.pack-floors')) F.on = new Set([...dlg.querySelectorAll('.pack-floors input:checked')].map((x) => Number(x.value)));
      F.start = Number(dlg.querySelector('[name=start]').value);
      F.months = Number(dlg.querySelector('[name=months]').value);
      F.naming = dlg.querySelector('[name=naming]').checked;
      draw();
    });
    dlg.addEventListener('click', (e) => {
      const k = e.target.closest('[data-all]')?.dataset.all;
      if (!k) return;
      const want = levels.filter((n) => k === 'all' || useOf(all.find((u) => u.floor === n)) === F.use);
      const off = want.every((n) => F.on.has(n));
      F.on = new Set(off ? [] : want);
      dlg.querySelectorAll('.pack-floors input').forEach((x) => (x.checked = F.on.has(Number(x.value))));
      draw();
    });
    draw();
    return close;
  }

  // ---------------------------------------------------------------- rooms by the hour, seats by the day
  function flexCard() {
    const D = app.desk();
    const R = D.resources;
    if (!R.rooms.length && !R.zones.length) return '';
    const T = D.today();
    const free = R.zones.reduce((s, z) => s + D.seatsFree(z.id, T), 0);
    return `<div class="block card-s"><b>🪑 ${L('Thuê theo phòng, theo chỗ', 'By the room or the seat')}</b>
      <div class="flex-list">${R.zones.map((z) => `<div><span><b>${esc(z.name)}</b><span class="small muted">${L('Còn', 'Free')} ${D.seatsFree(z.id, T)}/${z.total} · ${fmt(z.day)} đ/${L('ngày', 'day')} · ${app.money(z.month)}/${L('tháng', 'month')}</span></span><button class="btn btn-ghost btn-sm" data-x="seat" data-id="${z.id}">${L('Thuê chỗ', 'Rent')}</button></div>`).join('')}
      <div><span><b>${R.rooms.length} ${L('phòng họp và tiện ích', 'rooms and amenities')}</b><span class="small muted">${L('từ', 'from')} ${fmt(Math.min(...R.rooms.map((r) => r.hour)))} đ/${L('giờ', 'hour')}</span></span><button class="btn btn-ghost btn-sm" data-x="book">${L('Đặt giờ', 'Book')}</button></div></div>
      ${R.zones.length && !free ? `<p class="small warn-t">${L('Hôm nay đã kín chỗ.', 'Fully taken today.')}</p>` : ''}</div>`;
  }
  function openSeats(id) {
    const D = app.desk();
    const z = D.resources.zones.find((x) => x.id === id);
    if (!z) return;
    const T = D.today();
    const { dlg } = openDialog(
      `<form class="contact-form">${dialogHead(L('Thuê chỗ ngồi', 'Rent seats'), esc(z.name), L('Đóng', 'Close'))}
      <div class="grid-2"><label>${L('Cách thuê', 'By')}<select name="kind"><option value="day">${L('Theo ngày', 'Day')} · ${fmt(z.day)} đ</option><option value="month">${L('Theo tháng', 'Month')} · ${fmt(z.month)} đ</option></select></label><label>${L('Ngày', 'Date')}<input type="date" name="day" value="${T}" min="${T}" required></label><label>${L('Số chỗ', 'Seats')}<input type="number" name="n" min="1" max="${z.total}" value="1" required></label><label>${L('Tên người đặt', 'Name')}<input name="name" required maxlength="80"></label></div>
      <p class="small" data-sum></p><div class="row gap-s end"><button type="submit" class="btn btn-primary">${L('Giữ chỗ', 'Reserve')}</button></div></form>`,
      (f) => done(D.rentSeats({ zone: z.id, ...f }), L('Đã giữ chỗ (mô phỏng).', 'Reserved (simulated).')),
    );
    const sum = () => {
      const f = Object.fromEntries(new FormData(dlg.querySelector('form')));
      dlg.querySelector('[data-sum]').innerHTML = `${L('Còn', 'Free')} <b>${f.day ? D.seatsFree(z.id, f.day) : 0}</b> ${L('chỗ', 'seats')} · ${L('thành tiền', 'total')} <b>${fmt((Number(f.n) || 0) * z[f.kind])} đ</b>${f.kind === 'month' ? `/${L('tháng', 'month')}` : ''}`;
    };
    dlg.addEventListener('input', sum);
    sum();
  }
  function done(r, msg) {
    if (!r.ok) {
      toast(r.text || L('Chưa thực hiện được.', 'Could not be done.'), 'warn', 5000);
      return false;
    }
    toast(msg, 'ok');
    app.refresh();
    return true;
  }
  // unit: the tenant's unit when booked from the tenant's page (goes on the invoice)
  function openBooking({ res = null, unit = null } = {}) {
    const D = app.desk();
    const R = D.resources.rooms;
    if (!R.length) return;
    const B = { res: res || R[0].id, day: D.today(), from: null, to: null };
    const { dlg, close } = openDialog(
      `<form class="contact-form">${dialogHead(L('Đặt phòng họp, tiện ích', 'Book a room'), L('Bấm giờ bắt đầu rồi giờ kết thúc.', 'Click the first and the last hour.'), L('Đóng', 'Close'))}
      <div class="grid-2"><label>${L('Phòng', 'Room')}<select name="res">${R.map((r) => opt(r.id, B.res, `${esc(r.name)} · ${fmt(r.hour)} đ/${L('giờ', 'h')}`)).join('')}</select></label><label>${L('Ngày', 'Date')}<input type="date" name="day" value="${B.day}" min="${B.day}" max="${addDays(B.day, 60)}" required></label></div>
      <div class="hours"></div><p class="small" data-sum></p>
      ${unit ? '' : `<label>${L('Tên người đặt', 'Name')}<input name="name" required maxlength="80"></label>`}
      <div class="row gap-s end"><button type="submit" class="btn btn-primary">${L('Đặt', 'Book')}</button></div></form>`,
      (f) => {
        if (B.from == null) {
          toast(L('Chọn giờ trước.', 'Pick the hours first.'), 'warn');
          return false;
        }
        return done(D.book({ res: B.res, day: B.day, from: B.from, to: B.to, name: unit ? state.units.get(unit)?.tenant : f.name, unit }), unit ? L('Đã đặt, tiền tính vào hóa đơn tháng.', 'Booked; it goes on the monthly invoice.') : L('Đã đặt phòng (mô phỏng).', 'Booked (simulated).'));
      },
    );
    const draw = () => {
      const r = R.find((x) => x.id === B.res);
      const taken = D.bookings(B.res, B.day);
      const busy = (h) => taken.some((b) => b.from <= h && b.to > h);
      dlg.querySelector('.hours').innerHTML = Array.from({ length: r.close - r.open }, (_, i) => r.open + i)
        .map((h) => `<button type="button" data-h="${h}" ${busy(h) ? 'disabled' : ''} aria-pressed="${B.from != null && h >= B.from && h < B.to}">${h}:00</button>`)
        .join('');
      dlg.querySelector('[data-sum]').innerHTML = B.from == null ? L('Ô xám là giờ đã có người đặt.', 'Grey hours are taken.') : `${B.from}:00 – ${B.to}:00 · <b>${fmt((B.to - B.from) * r.hour)} đ</b>`;
    };
    dlg.addEventListener('change', (e) => {
      if (!['res', 'day'].includes(e.target.name)) return;
      B[e.target.name] = e.target.value;
      B.from = B.to = null;
      draw();
    });
    dlg.addEventListener('click', (e) => {
      const b = e.target.closest('[data-h]');
      if (!b) return;
      const h = Number(b.dataset.h);
      const clash = D.bookings(B.res, B.day).some((x) => x.from < h + 1 && x.to > (B.from ?? h));
      if (B.from == null || h < B.from || B.to - B.from > 1 || clash) [B.from, B.to] = [h, h + 1];
      else B.to = h + 1;
      draw();
    });
    draw();
    return close;
  }

  // ---------------------------------------------------------------- clicks
  function onClick(e) {
    const f = e.target.closest('[data-facts] > summary');
    if (f) S.facts = !f.parentElement.open;
    const b = e.target.closest('[data-x]');
    if (!b) return false;
    const k = b.dataset.x;
    if (k === 'search') search(document.getElementById('p-city'));
    else if (k === 'site') app.open(b.dataset.id);
    else if (k === 'open') app.open(b.dataset.bid, b.dataset.u);
    else if (k === 'cmp') toggle(b.dataset.bid, b.dataset.u);
    else if (k === 'cmp-del') {
      picks.splice(Number(b.dataset.i), 1);
      keep();
      app.refresh();
    } else if (k === 'cmp-open') openCompare();
    else if (k === 'pack') openPackage(b.dataset.floor ? [Number(b.dataset.floor)] : null);
    else if (k === 'seat') openSeats(b.dataset.id);
    else if (k === 'book') openBooking({ unit: b.dataset.unit || null });
    else return false;
    return true;
  }
  drawTray();
  const setPicks = (list) => {
    picks = list;
    keep();
  };
  return { picks: () => [...picks], setPicks, renderCity, onClick, profileCard, flexCard, openPackage, openBooking, picked, drawTray };
}
