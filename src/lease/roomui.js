// Leasing Twin: the details of every room, unit and floor for someone about to rent, tied to the 3D view.
import { downloadBlob, esc, fmt, toast } from '../shared/layout.js';
import { openDialog, dialogHead } from './money.js';
import { ROOM_KINDS, floorFacts, roomFacts, roomsOf, roomsSvg } from './rooms.js';
import { GROUPS, factsOf, fieldsOf } from './facts.js';
import { useLabel } from './towers.js';
import { compass8, labelPoint } from './plan.js';
import { areaPitch, unitPitch } from './pitch.js';
import { sheetPage } from './sheet.js';
import { placesOf } from './guide.js';
import { CATALOG as ITEMS } from './furnish-core.js';

// app: { state, scene, L, cmp, money, plan(key), ctx(), elev(n), floorOf(n), floorUnits(n), profile(), cost(u), selectUnit, ask(u, text), save(id, patch), busy() }
export function createRoomUI(app) {
  const { state, scene, L } = app;
  const m = (v, d = 1) => `${fmt(v, d)} m`;
  const side = (n) => `${app.cmp(compass8(n))} (${Math.round(n)}°)`;
  const size = (r) => `${r.plain ? '' : '≈ '}${fmt(r.w, 1)} × ${m(r.d)}`;

  const env = (n) => ({ day: state.day, obstacles: app.ctx()?.buildings, elev: app.elev(n) });
  const roomsFor = (u) => roomsOf(app.plan(u.key), u);
  const nameOf = (u, r) => (r.kind === 'main' && !r.text && !u.roomInfo?.[r.key]?.name && roomsFor(u).length === 1 ? L('Toàn bộ ô', 'The whole unit') : named(u, r));
  const named = (u, r) => u.roomInfo?.[r.key]?.name || (r.text && state.lang !== 'en' ? r.text.replace(/[\s·,(]*\d+([.,]\d+)?\s*m(2|²).*$/i, '') || r.text : L(...ROOM_KINDS[r.kind]) + (state.lang === 'en' ? (r.text.match(/\s\d+$/) || [''])[0] : ''));
  const guessed = (u, r) => r.guess && r.kind !== 'main' && !u.roomInfo?.[r.key]?.name;
  const cur = (u) => {
    const R = roomsFor(u);
    return R.find((r) => r.key === state.room) || (R.length === 1 ? R[0] : null);
  };
  const leads = (u, d) => {
    if (d.to.room) {
      const r = roomsFor(u).find((x) => x.id === d.to.room);
      return r ? nameOf(u, r) : L('khe nhỏ', 'a small gap');
    }
    return d.to.unit ? `${L('ô', 'unit')} ${d.to.unit}` : d.to.outside ? L('bên ngoài', 'outside') : L('hành lang chung', 'the shared corridor');
  };
  const hours = (times) => {
    const out = [];
    for (const t of times) out.at(-1)?.[1] === t ? (out.at(-1)[1] = t + 0.5) : out.push([t, t + 0.5]);
    const c = (v) => `${Math.floor(v)}:${v % 1 ? '30' : '00'}`;
    return out.map(([a, b]) => `${c(a)}–${c(b)}`).join(', ');
  };
  const doorText = (d) => `${m(d.w)} × ${m(d.h, 2)} · ${d.leaves === 2 ? L('hai cánh', 'double') : L('một cánh', 'single')}${d.opens ? `, ${d.opens === 'in' ? L('mở vào trong phòng', 'opens into the room') : L('mở ra ngoài phòng', 'opens out of the room')}` : ''}${d.hinge ? `, ${d.hinge === 'left' ? L('bản lề bên trái', 'hinges on the left') : L('bản lề bên phải', 'hinges on the right')} ${L('khi bước vào', 'as you enter')}` : ''}`;

  // windows of one size on one side go on one line
  const alike = (ws) => {
    const by = new Map();
    ws.forEach((w, i) => {
      if (w.leaf) return;
      const k = `${Math.round(w.bearing)}|${w.w.toFixed(1)}`;
      if (!by.has(k)) by.set(k, { w, ids: [] });
      by.get(k).ids.push(i);
    });
    return [...by.values()];
  };

  // ---------------------------------------------------------------- one room
  function roomTable(u, r) {
    const f = roomFacts(app.plan(u.key), r, env(u.floor));
    const row = (k, v, more = '') => `<tr${more}><td>${k}</td><td>${v}</td></tr>`;
    const head = (t) => `<tr class="rm-h"><th colspan="2">${t}</th></tr>`;
    const see = (id) => `<button type="button" class="rm-see" data-look="${id}">👁 ${L('Xem', 'Look')}</button>`;
    const note = u.roomInfo?.[r.key]?.note;
    const near = Object.entries(r.next.units).filter(([, v]) => v > 0.6).sort((a, b) => b[1] - a[1]);
    const main = Math.max(0, ...r.doors.map((d) => d.w));
    const S = f.sun;
    const pin = (id) => ` data-pinrow="${id}"${state.pin === id ? ' class="on"' : ''}`;
    return `<table class="kv rm-t">
      ${head(`📐 ${L('Kích thước', 'Size')}`)}
      ${row(L('Diện tích dùng được', 'Usable area'), `<b>${fmt(r.area, 1)} m²</b> <span class="small muted">${L('trong lòng tường', 'between the walls')}</span>`)}
      ${row(L('Ngang × sâu', 'Width × depth'), `${size(r)}${r.plain ? '' : ` <span class="small muted">${L('(phòng không vuông vắn)', '(not a plain rectangle)')}</span>`}`)}
      ${r.plain ? '' : row(L('Khoảng vuông vắn lớn nhất', 'Largest plain rectangle'), `${fmt(r.main[2] - r.main[0], 1)} × ${m(r.main[3] - r.main[1])} <span class="small muted">${L('(kích thước hiện trên 3D)', '(the lengths shown in 3D)')}</span>`)}
      ${row(L('Mảng tường trống dài nhất', 'Longest free wall'), `${m(r.wall)} <span class="small muted">${L('kê tủ, giường, bảng', 'for a wardrobe, bed or board')}</span>`)}
      ${r.columns ? row(L('Cột trong hoặc sát phòng', 'Columns in or beside it'), r.columns) : ''}
      ${r.kind === 'bed' || (r.kind === 'living' && roomsFor(u).every((x) => x.kind !== 'bed')) ? row(L('Giường lớn nhất kê vừa', 'Largest bed that fits'), f.bed ? `${m(f.bed)} × 2 m <span class="small muted">${L('còn lối đi 0,7 m', 'with a 0.7 m passage')}</span>` : L('Không kê vừa giường và lối đi', 'No room for a bed and a passage')) : ''}
      ${head(`🚪 ${L('Cửa đi', 'Doors')} (${r.doors.length})`)}
      ${r.doors.map((d, i) => row(`${L('Ra', 'To')} ${esc(leads(u, d))} ${see(`d${i}`)}`, `<b>${L('Hướng', 'Facing')} ${side(d.bearing)}</b><br>${doorText(d)}`, pin(`d${i}`))).join('') || row(L('Cửa', 'Door'), L('Bản vẽ không thấy cửa đi', 'None found in the drawing'))}
      ${main ? row(L('Đồ rộng nhất mang lọt', 'Widest item that gets in'), `≈ ${m(main - 0.05, 2)}`) : ''}
      ${head(`🪟 ${L('Cửa sổ, ánh sáng', 'Windows and light')} (${r.windows.filter((w) => !w.leaf).length})`)}
      ${alike(r.windows).map((g) => row(`${g.ids.length > 1 ? `${g.ids.length} ${L('cửa sổ giống nhau', 'windows alike')}` : L('Cửa sổ', 'Window')} ${see(`w${g.ids[0]}`)}`, `<b>${L('Hướng', 'Facing')} ${side(g.w.bearing)}</b><br>${g.ids.length > 1 ? L('mỗi cửa ', 'each ') : ''}${m(g.w.w)} × ${m(g.w.head - g.w.sill)}, ${L('bệ cao', 'sill at')} ${m(g.w.sill)}`, ` data-pinrow="${g.ids.map((k) => `w${k}`).join(' ')}"${g.ids.some((k) => state.pin === `w${k}`) ? ' class="on"' : ''}`)).join('')}
      ${r.windows.length ? row(L('Kính so với sàn', 'Glass to floor ratio'), `${fmt(f.daylight * 100)}% <span class="small muted">(${fmt(f.glass, 1)} m² ${L('kính', 'of glass')})</span>`) : row(L('Cửa sổ', 'Windows'), L('Không có, phải dùng đèn và thông gió cơ khí', 'None: relies on lamps and ventilation'))}
      ${r.windows.length ? row(`${L('Nắng trực tiếp', 'Direct sun')} ${esc(state.day.split('-').reverse().slice(0, 2).join('/'))}`, S.times.length ? `${hours(S.times)} <span class="small muted">(${fmt(S.times.length / 2, 1)} h)</span>${S.afternoon >= 2 ? `<br><span class="small">${L('Nắng chiều, nên có rèm', 'Afternoon sun: plan for blinds')}</span>` : ''}` : L('Không có', 'None')) : ''}
      ${f.view != null ? row(L('Nhìn ra', 'Outlook'), f.view === Infinity ? L('Thoáng trên 200 m', 'Clear for over 200 m') : `${L('Có nhà cao hơn cách khoảng', 'Taller building about')} ${m(f.view, 0)} ${L('', 'away')} <span class="small muted">(OSM)</span>`) : ''}
      ${head(`🌿 ${L('Ban công', 'Balcony')}`)}
      ${r.balconies.map((b, i) => row(`${L('Ban công', 'Balcony')} ${see(`b${i}`)}`, `<b>${L('Hướng', 'Facing')} ${side(b.bearing)}</b><br>${L('rộng', 'width')} ${m(b.wide)}, ${L('sâu', 'depth')} ${m(b.deep)} · ${fmt(b.area, 1)} m²<br>${b.door.slide ? L('cửa kính trượt', 'sliding glass door') : L('cửa kính mở', 'hinged glass door')} ${m(b.door.w)}`, pin(`b${i}`))).join('') || row(L('Ban công', 'Balcony'), L('Phòng này không có', 'Not in this room'))}
      ${head(`🤫 ${L('Xung quanh phòng', 'Around the room')}`)}
      ${row(L('Tường giáp', 'Walls shared with'), [...near.map(([n, v]) => `${L('ô', 'unit')} ${esc(n)} (${m(v)})`), r.next.corridor > 0.6 ? `${L('hành lang, lõi thang', 'corridor or lift core')} (${m(r.next.corridor)})` : '', r.next.outside > 0.6 ? `${L('mặt ngoài tòa nhà', 'outside')} (${m(r.next.outside)})` : ''].filter(Boolean).join(', ') || L('chỉ các phòng trong ô', 'only rooms of this unit'))}
      ${note ? row(L('Ghi chú của chủ tòa', 'Landlord’s note'), esc(note)) : ''}
    </table>`;
  }

  // ---------------------------------------------------------------- the cards of a unit
  function unitCard(u) {
    const R = roomsFor(u);
    if (!R.length) return '';
    const r = cur(u);
    const i = R.indexOf(r);
    const decks = R.flatMap((x) => x.balconies);
    const one = R.length === 1;
    return `<div class="block card-s rooms-card" id="rooms-card">
      <div class="row between gap-s wrap"><b>🚪 ${one ? L('Chi tiết không gian thuê', 'The space in detail') : `${L('Từng phòng', 'Room by room')} (${R.length})`}</b><span class="small muted">${L('đọc từ bản vẽ', 'read from the drawing')}${decks.length ? ` · ${decks.length} ${L('ban công', decks.length > 1 ? 'balconies' : 'balcony')}` : ''}</span></div>
      ${roomsSvg(app.plan(u.key), u, R, { sel: r?.key, label: L('Mặt bằng các phòng, bấm để chọn', 'Plan of the rooms, click to pick') })}
      ${one ? '' : `<div class="rm-list">${R.map((x, k) => `<button type="button" data-rm="${x.key}" aria-pressed="${x === r}"><i style="background:${ROOM_KINDS[x.kind][2]}">${k + 1}</i><span><b>${esc(nameOf(u, x))}${guessed(u, x) ? ' ?' : ''}</b><small>${fmt(x.area, 1)} m² · ${[...new Set(x.windows.map((w) => app.cmp(compass8(w.bearing))))].join(', ') || L('không cửa sổ', 'no window')}${x.balconies.length ? ` · ${L('có ban công', 'balcony')}` : ''}</small></span></button>`).join('')}</div>`}
      ${R.some((x) => guessed(u, x)) ? `<p class="small muted">${L('Dấu ? là máy đoán vì bản vẽ không ghi tên phòng.', 'A ? marks a guess: the drawing gives no name.')}</p>` : ''}
      ${r ? `<div class="rm-room">
        <div class="row between gap-s"><b class="rm-name">${one ? '' : `${i + 1}. `}${esc(nameOf(u, r))}</b>${one ? '' : `<span class="row gap-s"><button type="button" class="btn btn-ghost btn-sm" data-step="-1" aria-label="${L('Phòng trước', 'Previous room')}">◀</button><button type="button" class="btn btn-ghost btn-sm" data-step="1" aria-label="${L('Phòng sau', 'Next room')}">▶</button></span>`}</div>
        <div class="row gap-s wrap rm-go">
          <button type="button" class="btn btn-primary btn-sm" data-look="in">🚶 ${L('Đứng trong phòng', 'Stand inside')}</button>
          <button type="button" class="btn btn-ghost btn-sm" data-look="top">🔍 ${L('Nhìn từ trên', 'From above')}</button>
          ${r.balconies.length ? `<button type="button" class="btn btn-ghost btn-sm" data-look="b0">🌿 ${L('Ra ban công', 'Onto the balcony')}</button>` : ''}
        </div>
        ${roomTable(u, r)}
        ${state.role === 'owner' && !app.embed ? `<button type="button" class="btn btn-ghost btn-sm" data-room-edit>✏️ ${L('Sửa tên, ghi chú phòng', 'Edit name and note')}</button>` : ''}
      </div>` : `<p class="small muted">${L('Bấm một phòng trên hình, trong danh sách hoặc trên 3D để xem cửa, hướng, nắng, ban công.', 'Pick a room on the plan, in the list or in 3D for its doors, outlook, sun and balcony.')}</p>`}
      <p class="small muted">${L('Bản vẽ mặt bằng không ghi chiều cao: cửa đi 2,25 m, bệ cửa sổ 0,6 m và lan can trên 3D là giả định. Kích thước lệch khoảng 0,1 m, nên đo lại trước khi ký.', 'Plans carry no heights: doors of 2.25 m, sills of 0.6 m and the railing in 3D are assumptions. Sizes are within about 0.1 m; measure before signing.')}</p>
    </div>${pitchCard(pitchOf(u), 'unit')}${factsCard(u)}`;
  }

  // ---------------------------------------------------------------- what to tell a customer
  const pitchOf = (u) => {
    const R = roomsFor(u);
    return unitPitch({ L, cmp: app.cmp, unit: u, rooms: R.map((r) => ({ ...r, name: nameOf(u, r), facts: roomFacts(app.plan(u.key), r, env(u.floor)) })), info: factsOf(u, app.profile(), state.lang) });
  };
  const pitchCard = (p, scope) => `<div class="block card-s pitch-card">
      <b>📣 ${L('Điểm nổi bật', 'Highlights')}</b><ul>${p.good.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
      ${p.warn.length ? `<b>⚠️ ${state.role === 'tenant' ? L('Cần lưu ý', 'Keep in mind') : L('Nên nói trước với khách', 'Tell the customer up front')}</b><ul class="warn">${p.warn.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
      <div class="row gap-s wrap"><button type="button" class="btn btn-primary btn-sm" data-pitch="copy" data-scope="${scope}">📋 ${L('Chép nội dung gửi khách', 'Copy as a message')}</button><button type="button" class="btn btn-ghost btn-sm" data-pitch="sheet" data-scope="${scope}">📄 ${L('Phiếu thông tin để in', 'Printable sheet')}</button></div></div>`;

  // floors from..to seen as one space
  function zoneOf(from, to) {
    const floors = app.floors().filter((f) => f.n >= from && f.n <= to);
    const list = floors.map((f) => ({ f, units: app.floorUnits(f.n).slice().sort((a, b) => a.label.localeCompare(b.label)), facts: floorFacts(app.plan(f.key), app.floorUnits(f.n), env(f.n)) })).filter((x) => x.units.length);
    const units = list.flatMap((x) => x.units);
    return { from, to, list, units, info: commonInfo(units) };
  }
  // an answer that differs between the units is said to differ
  function commonInfo(units) {
    const by = units.map((u) => factsOf(u, app.profile(), state.lang).rows);
    const keys = new Map(by.flat().map((x) => [x.k, x]));
    const rows = [...keys.values()].map((x) => {
      const all = by.map((r) => r.find((y) => y.k === x.k)).filter(Boolean);
      const vals = [...new Set(all.map((y) => y.value))];
      return { ...x, value: vals.length === 1 ? vals[0] : L('Khác nhau theo từng ô', 'Differs by unit') };
    });
    return { rows, missing: rows.filter((x) => !x.value) };
  }
  const zonePitch = (z) => areaPitch({ L, cmp: app.cmp, ...z, rooms: (u) => roomsFor(u) });
  function share(what, scope) {
    const u = scope === 'unit' ? state.units.get(state.unit) : null;
    const z = u ? null : zoneOf(...zone());
    const p = u ? pitchOf(u) : zonePitch(z);
    const title = `${u ? `${L('Ô', 'Unit')} ${u.id}` : zoneName(z)} · ${state.building.name}`;
    if (what === 'copy') {
      const line = (h, l) => (l.length ? [`${h}:`, ...l.map((x) => `• ${x}`), ''] : []);
      return app.copy([title, p.lead, '', ...line(L('Điểm nổi bật', 'Highlights'), p.good), ...line(L('Lưu ý', 'Keep in mind'), p.warn)], u);
    }
    const html = sheetPage({ L, esc, fmt, lang: state.lang, title, lead: p.lead, pitch: p, sample: !!app.profile(), day: state.day, body: u ? unitSheet(u) : zoneSheet(z), info: u ? factsOf(u, app.profile(), state.lang) : z.info });
    downloadBlob(new Blob([html], { type: 'text/html' }), `phieu-thong-tin-${(u ? u.id : `tang-${z.from}-${z.to}`).replace(/[^\w.-]+/g, '-')}.html`);
    toast(L('Đã tải phiếu. Mở file rồi bấm In để ra PDF.', 'Sheet downloaded. Open it and print to get a PDF.'), 'ok', 4500);
  }
  const zone = () => (state.zone?.[0] <= state.floor && state.zone?.[1] >= state.floor ? state.zone : [state.floor, state.floor]);
  const zoneName = (z) => (z.from === z.to ? `${L('Tầng', 'Floor')} ${z.from}` : `${L('Tầng', 'Floors')} ${z.from}–${z.to}`);
  const clean = (html) => html.replace(/<button[\s\S]*?<\/button>/g, '');
  const planOf = (u) => roomsSvg(app.plan(u.key), u, roomsFor(u), { label: `${L('Mặt bằng ô', 'Plan of unit')} ${u.id}` });
  const unitSheet = (u) => {
    const R = roomsFor(u);
    return `<section class="pl">${planOf(u)}<ol>${R.map((r) => `<li><b>${esc(nameOf(u, r))}</b> ${fmt(r.area, 1)} m² · ${size(r)}</li>`).join('')}</ol></section>${R.map((r, i) => `<section class="rm"><h2>${i + 1}. ${esc(nameOf(u, r))}</h2>${clean(roomTable(u, r))}</section>`).join('')}`;
  };
  // floors drawn alike are shown once
  const zoneSheet = (z) => [...new Map(z.list.map((x) => [x.f.key, x])).values()].map((x) => {
    const same = z.list.filter((y) => y.f.key === x.f.key).map((y) => y.f.n);
    return `<section><h2>${L('Tầng', 'Floor')} ${same.join(', ')}</h2>${clean(sidesTable(x.facts))}
      <table class="kv"><tr class="rm-h"><th>${L('Ô', 'Unit')}</th><th>m²</th><th>${L('Phòng, hướng, cửa, ban công', 'Rooms, outlook, door, balcony')}</th></tr>${x.units.map((u) => `<tr><td><b>${esc(u.label)}</b></td><td>${fmt(u.area)}</td><td>${unitLine(u)}</td></tr>`).join('')}</table>
      <div class="plans">${x.units.map((u) => `<figure>${planOf(u)}<figcaption>${esc(u.label)}</figcaption></figure>`).join('')}</div></section>`;
  }).join('');

  const groupTables = (rows) => GROUPS.map(([g, vi, en]) => {
    const list = rows.filter((x) => x.g === g);
    return list.length ? `<details ${['kit', 'terms'].includes(g) || list.some((x) => !x.value) ? 'open' : ''}><summary>${L(vi, en)}</summary><table class="kv">${list.map((x) => `<tr><td>${L(...x.name)}</td><td>${x.value ? esc(x.value) : `<span class="fc-none">${L('Chưa có thông tin', 'Not given yet')}</span>`}</td></tr>`).join('')}</table></details>` : '';
  }).join('');
  const infoTables = ({ rows }) => `<div class="block card-s facts-card"><b>📋 ${L('Thông tin cần biết trước khi thuê', 'What to know before renting')}</b>${rows.some((x) => x.sample) ? ` <span class="small muted">${L('mô phỏng', 'simulated')}</span>` : ''}${groupTables(rows)}</div>`;
  function factsCard(u) {
    const { rows, missing } = factsOf(u, app.profile(), state.lang);
    const c = app.cost(u);
    const sample = rows.some((x) => x.sample);
    return `<div class="block card-s facts-card">
      <div class="row between gap-s wrap"><b>📋 ${L('Thông tin cần biết trước khi thuê', 'What to know before renting')}</b><span class="small muted">${rows.length - missing.length}/${rows.length} ${L('mục đã có', 'answered')}${sample ? ` · ${L('mô phỏng', 'simulated')}` : ''}</span></div>
      <div class="fc-sum"><span>${L('Cần chuẩn bị lúc dọn vào', 'Needed on moving in')}</span><b>${app.money(c.deposit + c.total)}</b><small>${L('cọc', 'deposit')} ${app.money(c.deposit)} + ${L('tháng đầu', 'first month')} ${app.money(c.total)}</small></div>
      ${groupTables(rows)}
      <div class="row gap-s wrap">
        ${missing.length ? `<button type="button" class="btn btn-ghost btn-sm" data-ask>❓ ${L(`Hỏi chủ tòa ${missing.length} mục còn thiếu`, `Ask about the ${missing.length} open points`)}</button>` : ''}
        ${state.role === 'owner' && !app.embed ? `<button type="button" class="btn btn-ghost btn-sm" data-facts-edit>✏️ ${L('Nhập thông tin ô này', 'Fill in')}</button>` : ''}
      </div></div>`;
  }

  // ---------------------------------------------------------------- a whole floor, or several
  const sidesTable = (F) => (F.sides.length ? `<table class="kv fl-sides"><tr class="rm-h"><th>${L('Mặt nhìn ra', 'Side')}</th><th>${L('Kính', 'Glass')}</th><th>${L('Nắng trực tiếp', 'Direct sun')}</th></tr>${F.sides.map((s) => `<tr><td><b>${side(s.bearing)}</b></td><td>${m(s.glass, 0)}</td><td>${hours(s.sun.times) || L('không', 'none')}</td></tr>`).join('')}</table>` : '');
  function unitLine(u) {
    const R = roomsFor(u);
    const door = R.flatMap((r) => r.doors.filter((d) => d.to.corridor))[0];
    const decks = R.flatMap((r) => r.balconies);
    const face = [...new Set(R.flatMap((r) => r.windows.map((w) => app.cmp(compass8(w.bearing)))))];
    return `${R.length} ${L('phòng', R.length > 1 ? 'rooms' : 'room')} · ${L('nhìn', 'looks')} ${face.join(', ') || '–'}${door ? ` · ${L('cửa hướng', 'door faces')} ${app.cmp(compass8(door.bearing))}` : ''}${decks.length ? ` · ${L('ban công', 'balcony')} ${fmt(decks.reduce((t, d) => t + d.area, 0), 1)} m²` : ''}`;
  }
  function floorCard(n) {
    if (n == null) return '';
    const f = app.floorOf(n);
    const plan = app.plan(f.key);
    const us = app.floorUnits(n).slice().sort((a, b) => a.label.localeCompare(b.label));
    const F = floorFacts(plan, us, env(n));
    const p = app.profile();
    const z = zoneOf(...zone());
    const zp = us.length ? zonePitch(z) : null;
    const opts = (v, ok) => app.floors().filter((x) => app.floorUnits(x.n).length && ok(x.n)).map((x) => `<option ${x.n === v ? 'selected' : ''}>${x.n}</option>`).join('');
    return `<div class="block card-s floor-card">
      <div class="row between gap-s"><b>🧭 ${L('Hồ sơ tầng', 'Floor')} ${n}</b><span class="small muted">${useLabel(f.use || 'office', state.lang)}</span></div>
      <table class="kv">
        <tr><td>${L('Mặt sàn', 'Floor plate')}</td><td>${fmt(F.size[0], 1)} × ${m(F.size[1])}</td></tr>
        <tr><td>${L('Diện tích cho thuê', 'Leasable area')}</td><td>${fmt(F.rented)} m² · ${us.length} ${L('ô', 'units')}</td></tr>
        <tr><td>${L('Chiều cao tầng', 'Storey height')}</td><td>${m(f.h)}${p?.ceiling && !['retail', 'parking', 'amenity'].includes(f.use) ? ` · ${L('trần', 'ceiling')} ${m(p.ceiling)} (${L('mô phỏng', 'simulated')})` : ''}</td></tr>
        ${p?.load ? `<tr><td>${L('Tải trọng sàn', 'Floor load')}</td><td>${p.load} kg/m² (${L('mô phỏng', 'simulated')})</td></tr>` : ''}
        <tr><td>${L('Cột, ban công', 'Columns, balconies')}</td><td>${F.columns} ${L('cột', 'columns')} · ${F.balconies || L('không có', 'no')} ${L('ban công', 'balconies')}</td></tr>
      </table>
      ${sidesTable(F)}
      ${us.length ? `<div class="fl-units">${us.map((u) => `<button type="button" data-fl-unit="${esc(u.id)}"><b>${esc(u.id)}</b><span>${fmt(u.area)} m²<br><small>${unitLine(u)}</small></span></button>`).join('')}</div>
      <div class="row gap-s wrap zone-pick"><b>${L('Thuê cả khu', 'As one space')}</b><label>${L('từ tầng', 'from floor')} <select data-zone="0">${opts(z.from, (k) => k <= n)}</select></label><label>${L('đến', 'to')} <select data-zone="1">${opts(z.to, (k) => k >= n)}</select></label></div>
      <p class="small"><b>${zoneName(z)}</b>: ${zp.lead}</p>` : ''}</div>${us.length ? pitchCard(zp, 'zone') + infoTables(z.info) : ''}`;
  }

  // ---------------------------------------------------------------- 3D
  function draw() {
    const u = state.units.get(state.unit);
    const labels = scene.labels.domElement;
    if (!u || u.floor !== state.floor || app.busy()) {
      labels.classList.remove('has-rooms');
      return scene.setRooms(null);
    }
    const R = roomsFor(u);
    const r = cur(u);
    labels.classList.toggle('has-rooms', R.length > 1 || !!r);
    const tags = R.length > 1 && R.length < 25 ? R.filter((x) => x !== r).map((x) => ({ key: x.key, p: x.at, html: `<b>${esc(nameOf(u, x))}</b><span>${fmt(x.area, 1)} m²</span>` })) : [];
    if (!r) return scene.setRooms({ tags });
    const [x0, y0, x1, y1] = r.main;
    scene.setRooms({
      tags,
      room: r,
      dims: [
        [[x0, y0 + 0.3], [x1, y0 + 0.3], m(x1 - x0)],
        [[x0 + 0.3, y0], [x0 + 0.3, y1], m(y1 - y0)],
      ],
      pins: [
        { id: 'room', p: r.at, y: 0.7, html: `<b>${esc(nameOf(u, r))}</b> ${fmt(r.area, 1)} m²` },
        ...r.doors.map((d, i) => ({ id: `d${i}`, p: d.c, y: 2.3, html: `🚪 ${m(d.w)} · ${app.cmp(compass8(d.bearing))}` })),
        ...(r.windows.length < 9 ? r.windows.map((w, i) => (w.leaf ? null : { id: `w${i}`, p: w.c, y: 1.8, html: `🪟 ${app.cmp(compass8(w.bearing))}` })).filter(Boolean) : []),
        ...r.balconies.map((b, i) => ({ id: `b${i}`, p: labelPoint(b.poly), y: 1.2, html: `🌿 ${fmt(b.wide, 1)} × ${m(b.deep)}` })),
      ].map((x) => ({ ...x, on: x.id === state.pin })),
    });
  }

  function look(u, r, what) {
    if (state.floor !== u.floor) app.selectUnit(u.id);
    if (what === 'top') return scene.focusRoom(r.box);
    const [k, i] = [what[0], Number(what.slice(1))];
    if (what === 'in') {
      // from beside the door towards the window, the way one walks in
      const w = r.windows.slice().sort((a, b) => b.w - a.w)[0];
      const d = r.doors.find((x) => !x.to.room) || r.doors[0];
      const from = d ? [d.c[0] - d.n[0] * 0.8, d.c[1] - d.n[1] * 0.8] : r.at;
      const to = w?.c || r.at;
      const v = [to[0] - from[0], to[1] - from[1]];
      const l = Math.hypot(...v);
      return scene.insideView(u, l > 0.5 ? [v[0] / l, v[1] / l] : [0, 1], from);
    }
    if (k === 'b') {
      const b = r.balconies[i];
      const c = labelPoint(b.poly);
      const back = Math.max(0, b.deep / 2 - 0.35);
      return scene.insideView(u, b.n, [c[0] - b.n[0] * back, c[1] - b.n[1] * back]);
    }
    const o = (k === 'd' ? r.doors : r.windows)[i];
    const deep = Math.abs(o.n[0]) > 0.5 ? r.w : r.d;
    const back = Math.max(0.9, Math.min(3, deep - 0.7));
    scene.insideView(u, o.n, [o.c[0] - o.n[0] * back, o.c[1] - o.n[1] * back]);
  }

  function pick(u, key, { fly = true } = {}) {
    state.room = key;
    state.pin = null;
    app.render();
    draw();
    const r = cur(u);
    if (r && fly) scene.inside ? look(u, r, 'in') : scene.focusRoom(r.box);
  }
  scene.onPickRoom = ({ room, pin }) => {
    const u = state.units.get(state.unit);
    if (!u) return;
    app.showTab('unit');
    if (room) {
      pick(u, room);
      return app.reveal(document.querySelector('.rm-room'));
    }
    state.pin = pin;
    app.render();
    draw();
    app.reveal(document.querySelector(pin === 'room' ? '.rm-room' : `[data-pinrow~="${pin}"]`));
  };

  // ---------------------------------------------------------------- landlord's input
  function editRoom(u, r) {
    const now = u.roomInfo?.[r.key] || {};
    openDialog(`<form class="contact-form">${dialogHead(L('Sửa phòng', 'Edit room'), `${L('Ô', 'Unit')} ${esc(u.id)}`)}
      <label>${L('Tên phòng', 'Room name')}<input name="name" maxlength="40" value="${esc(now.name || r.text || '')}"></label>
      <label>${L('Ghi chú cho khách', 'Note for tenants')}<textarea name="note" rows="3" maxlength="300" placeholder="${L('Ví dụ: cửa gỗ, có khóa trong; ổ điều hòa ở tường phía Đông', 'e.g. wooden door with inner lock; AC socket on the east wall')}">${esc(now.note || '')}</textarea></label>
      <div class="row gap-s end"><button type="submit" class="btn btn-primary">${L('Lưu', 'Save')}</button></div></form>`, (d) => {
      app.save(u.id, { roomInfo: { ...(u.roomInfo || {}), [r.key]: { name: String(d.name).trim(), note: String(d.note).trim() } } });
      toast(L('Đã lưu.', 'Saved.'), 'ok');
    });
  }
  function editFacts(u) {
    const now = Object.fromEntries(factsOf(u, app.profile(), state.lang).rows.map((x) => [x.k, x.value]));
    openDialog(`<form class="contact-form">${dialogHead(L('Thông tin cho người thuê', 'Information for tenants'), `${L('Ô', 'Unit')} ${esc(u.id)} · ${L('để trống nếu chưa rõ, khách sẽ thấy “chưa có thông tin”', 'leave empty when unknown')}`)}
      <div class="grid-2 fc-form">${fieldsOf(u.use || 'office').map(([k, , vi, en]) => `<label>${L(vi, en)}<input name="${k}" maxlength="160" value="${esc(now[k] || '')}"></label>`).join('')}</div>
      <label class="chk"><input type="checkbox" name="_all"><span>${L('Dùng cho mọi ô cùng công năng trong tòa', 'Use for every unit of this kind in the building')}</span></label>
      <div class="row gap-s end"><button type="submit" class="btn btn-primary">${L('Lưu', 'Save')}</button></div></form>`, (d) => {
      const info = Object.fromEntries(fieldsOf(u.use || 'office').map(([k]) => [k, String(d[k] || '').trim()]));
      const ids = d._all ? [...state.units.values()].filter((x) => (x.use || 'office') === (u.use || 'office')).map((x) => x.id) : [u.id];
      app.save(ids, { info });
      toast(L(`Đã lưu cho ${ids.length} ô.`, `Saved for ${ids.length} units.`), 'ok');
    });
  }

  function onClick(e) {
    const q = (s) => e.target.closest(s);
    const fl = q('[data-fl-unit]');
    if (fl) {
      app.selectUnit(fl.dataset.flUnit, { fly: true });
      return true;
    }
    const p = q('[data-pitch]');
    if (p) return share(p.dataset.pitch, p.dataset.scope), true;
    if (!q('.rooms-card, .facts-card')) return false;
    const u = state.units.get(state.unit);
    if (!u) return false;
    const r = cur(u);
    const rm = q('[data-rm]');
    if (rm) return pick(u, rm.dataset.rm), true;
    const st = q('[data-step]');
    if (st) {
      const R = roomsFor(u);
      return pick(u, R[(R.indexOf(r) + Number(st.dataset.step) + R.length) % R.length].key), true;
    }
    const l = q('[data-look]');
    if (l && r) {
      if (/^[dwb]\d/.test(l.dataset.look)) {
        state.pin = l.dataset.look;
        draw();
      }
      look(u, r, l.dataset.look);
      return true;
    }
    if (q('[data-room-edit]')) return editRoom(u, r), true;
    if (q('[data-facts-edit]')) return editFacts(u), true;
    if (q('[data-ask]')) {
      app.ask(u, `${L('Xin cho biết', 'Please tell me about')}: ${factsOf(u, app.profile(), state.lang).missing.map((x) => L(...x.name).toLowerCase()).join('; ')}.`);
      return true;
    }
    return false;
  }
  function onChange(e) {
    const s = e.target.closest?.('[data-zone]');
    if (!s) return false;
    const z = [...zone()];
    z[Number(s.dataset.zone)] = Number(s.value);
    state.zone = z;
    app.render();
    return true;
  }
  // where the guide takes a visitor, with one sentence of facts for each place
  function places(u) {
    const plan = app.plan(u.key);
    const R = roomsFor(u);
    const sun = (f) => (f.sun.times.length ? `${L('Nắng', 'Sun')} ${hours(f.sun.times)}.` : f.facing.length ? L('Không có nắng trực tiếp hôm nay.', 'No direct sun today.') : '');
    const view = (f) => (f.view === Infinity ? L('Nhìn thoáng trên 200 m.', 'Clear view for over 200 m.') : f.view != null ? L(`Có nhà cao hơn cách khoảng ${fmt(f.view)} m.`, `A taller building about ${fmt(f.view)} m away.`) : '');
    return placesOf(plan, R, { fit: scene.fit, poly: u.poly }).map((x) => {
      const r = x.room;
      const f = roomFacts(plan, r, env(u.floor));
      const face = app.cmp(compass8(x.windows?.[0].bearing ?? x.deck?.bearing ?? 0));
      if (x.kind === 'door') return { ...x, icon: '🚪', name: L('Cửa vào', 'Entrance'), say: `${L('Cửa chính hướng', 'The entrance faces')} ${app.cmp(compass8(x.door.bearing))}, ${doorText(x.door)}.` };
      if (x.kind === 'deck') return { ...x, icon: '🌿', name: L('Ban công', 'Balcony'), say: `${fmt(x.deck.wide, 1)} × ${m(x.deck.deep)}, ${L('nhìn', 'looks')} ${face}. ${view(f)}` };
      if (x.kind === 'side') return { ...x, icon: '🪟', name: `${L('Phía', 'Side')} ${face}`, say: `${x.windows.length} ${L('cửa sổ nhìn', 'windows looking')} ${face}. ${view(roomFacts(plan, { ...r, windows: x.windows }, env(u.floor)))}` };
      if (x.kind === 'fit') return { ...x, icon: ITEMS[x.fit.kind]?.icon || '👥', name: ITEMS[x.fit.kind]?.[state.lang === 'en' ? 'en' : 'vi'] || L('Phòng', 'Room'), say: L('Bố trí thử, chưa phải nội thất bàn giao.', 'A trial layout, not part of the handover.') };
      const dark = r.windows.length ? '' : L('Không có cửa sổ.', 'No window.');
      return { ...x, icon: { bed: '🛏', wc: '🚿', living: '🛋', kitchen: '🍳' }[r.kind] || '🚶', name: nameOf(u, r), say: `${fmt(r.area, 1)} m², ${size(r)}. ${f.bed && r.kind === 'bed' ? L(`Kê vừa giường ${fmt(f.bed, 1)} m. `, `A ${fmt(f.bed, 1)} m bed fits. `) : ''}${dark || `${view(f)} ${sun(f)}`}` };
    });
  }
  // the room one stands in, when the unit has several
  const roomAt = (u, p) => {
    const R = roomsFor(u);
    const r = R.length > 1 && R.find((x) => x.rects.some((q) => p[0] >= q[0] && p[0] <= q[2] && p[1] >= q[1] && p[1] <= q[3]));
    return r ? nameOf(u, r) : '';
  };
  return { places, roomAt, onChange, unitCard, floorCard, draw, onClick, pick, look: (what) => {
    const u = state.units.get(state.unit);
    const r = u && cur(u);
    if (r) look(u, r, what);
  }, rooms: roomsFor };
}
