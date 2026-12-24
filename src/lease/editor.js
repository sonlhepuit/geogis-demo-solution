// 2D correction editor for a recognized floor plan: fix walls, doors, windows, columns, unit outlines and
// names, and the north angle before the plan is published. SVG board in plan metres (y up).
import './editor.css';
import { labelPoint, polygonArea } from './plan.js';
import {
  toEditable,
  applyEdits,
  snapPoint,
  openingAt,
  addOpening,
  removeOpening,
  resizeOpening,
  addWall,
  addColumn,
  addArea,
  removeItem,
  hitTest,
  bearingOf,
  createHistory,
  uniqueAreaName,
  dist,
  COLUMN_SIZE,
} from './editor-core.js';

export * from './editor-core.js';

const TOOLS = [
  ['select', 'Chọn', 'V', '<path d="M5 3l12 9-6 1 3 7-3 1-3-7-4 4z"/>'],
  ['wall', 'Tường', 'W', '<rect x="3" y="9" width="18" height="6" rx="1"/>'],
  ['door', 'Cửa đi', 'D', '<path d="M4 20h16M6 20V6a14 14 0 0 1 14 14" fill="none" stroke="currentColor" stroke-width="2"/>'],
  ['window', 'Cửa sổ', 'S', '<rect x="3" y="9" width="18" height="6" fill="none" stroke="currentColor" stroke-width="2"/><path d="M3 12h18" stroke="currentColor" stroke-width="2"/>'],
  ['column', 'Cột', 'C', '<rect x="7" y="7" width="10" height="10"/>'],
  ['area', 'Ô thuê', 'A', '<path d="M4 6l9-2 7 7-4 9-12-3z" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="3 2"/>'],
  ['north', 'Hướng Bắc', 'N', '<path d="M12 3l5 17-5-4-5 4z"/>'],
];
const HINT = {
  select: 'Bấm để chọn tường, cửa, cột hoặc ô. Kéo nền để di chuyển, lăn chuột để phóng to. Delete để xóa.',
  wall: 'Bấm điểm đầu rồi các điểm tiếp theo. Nhấp đúp, chuột phải hoặc Esc để kết thúc. Giữ Shift để vẽ xiên.',
  door: 'Bấm lên một bức tường để đặt cửa. Cửa mở về phía con trỏ.',
  window: 'Bấm lên một bức tường để đặt cửa sổ.',
  column: `Bấm để đặt cột ${COLUMN_SIZE * 100}×${COLUMN_SIZE * 100} cm.`,
  area: 'Bấm các đỉnh của ô thuê. Bấm lại điểm đầu hoặc nhấp đúp để khép ô.',
  north: 'Bấm vào bản vẽ để chỉ hướng Bắc (tính từ tâm), hoặc nhập góc bên phải.',
};
const KIND_LABEL = { wall: 'Tường', opening: 'Cửa', column: 'Cột', core: 'Lõi', area: 'Ô thuê' };
const SNAP_PX = 12;

const f2 = (v) => (Math.round(v * 100) / 100).toLocaleString('vi-VN');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const P = (p) => `${p[0].toFixed(3)},${p[1].toFixed(3)}`;
const polyPts = (poly) => poly.map(P).join(' ');

function wallPoly(a, b, t) {
  const L = dist(a, b) || 1;
  const n = [(-(b[1] - a[1]) / L) * (t / 2), ((b[0] - a[0]) / L) * (t / 2)];
  return [
    [a[0] + n[0], a[1] + n[1]],
    [b[0] + n[0], b[1] + n[1]],
    [b[0] - n[0], b[1] - n[1]],
    [a[0] - n[0], a[1] - n[1]],
  ];
}

function openingSvg(o, cls = '') {
  const e0 = [o.c[0] - (o.u[0] * o.w) / 2, o.c[1] - (o.u[1] * o.w) / 2];
  const e1 = [o.c[0] + (o.u[0] * o.w) / 2, o.c[1] + (o.u[1] * o.w) / 2];
  const body = `<polygon class="led-op-${o.kind} ${cls}" points="${polyPts(wallPoly(e0, e1, o.t))}"/>`;
  if (o.kind === 'window') return `${body}<line class="led-op-glass ${cls}" x1="${e0[0]}" y1="${e0[1]}" x2="${e1[0]}" y2="${e1[1]}"/>`;
  if (!o.swing) return body;
  // hinge at e0, leaf open 90° toward the swing side (same as the 3D scene)
  const r = o.w > 1 ? o.w / 2 : o.w;
  const leaf = [e0[0] + o.swing[0] * r, e0[1] + o.swing[1] * r];
  const tip = [e0[0] + o.u[0] * r, e0[1] + o.u[1] * r];
  // arc from the closed leaf (along u) to the open leaf (along swing); sweep is in plan space, before the y flip
  const sweep = o.u[0] * o.swing[1] - o.u[1] * o.swing[0] > 0 ? 1 : 0;
  return `${body}<path class="led-op-arc ${cls}" d="M${P(tip)} A${r.toFixed(3)} ${r.toFixed(3)} 0 0 ${sweep} ${P(leaf)}"/><line class="led-op-leaf ${cls}" x1="${e0[0]}" y1="${e0[1]}" x2="${leaf[0]}" y2="${leaf[1]}"/>`;
}

export function openEditor({ host, plan, title = '', onApply, onClose }) {
  let data = toEditable(plan);
  const hist = createHistory(data);
  const st = {
    tool: 'select',
    sel: null,
    hover: null,
    chain: [],
    wallT: 0.2,
    openW: { door: 0.9, window: 1.5 },
    view: { s: 10, ox: 0, oy: 0 },
    cursor: null,
    snap: null,
    msg: '',
    confirmCancel: 0,
  };

  const root = document.createElement('div');
  root.className = 'led';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', 'Sửa kết quả nhận dạng bản vẽ');
  root.innerHTML = `
    <div class="led-bar">
      <div class="led-title"><b>Sửa nhận dạng</b>${title ? `<span>${esc(title)}</span>` : ''}</div>
      <div class="led-tools" role="toolbar" aria-label="Công cụ">${TOOLS.map(
        ([k, label, key, icon]) => `<button type="button" data-tool="${k}" title="${label} (${key})" aria-pressed="${k === 'select'}"><svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">${icon}</svg><span>${label}</span></button>`,
      ).join('')}</div>
      <div class="led-act">
        <button type="button" class="led-ib" data-act="undo" title="Hoàn tác (Ctrl+Z)" aria-label="Hoàn tác">↶</button>
        <button type="button" class="led-ib" data-act="redo" title="Làm lại (Ctrl+Y)" aria-label="Làm lại">↷</button>
        <button type="button" class="led-ib" data-act="fit" title="Vừa khung" aria-label="Vừa khung">⤢</button>
        <button type="button" class="btn btn-ghost btn-sm" data-act="cancel">Hủy</button>
        <button type="button" class="btn btn-primary btn-sm" data-act="apply">Áp dụng</button>
      </div>
    </div>
    <div class="led-body">
      <div class="led-board">
        <svg class="led-svg" tabindex="0">
          <g class="led-world">
            <path class="led-bg"/>
            <g class="led-areas"></g><g class="led-walls"></g><g class="led-solids"></g><g class="led-open"></g>
            <g class="led-hov"></g><g class="led-sel"></g><g class="led-preview"></g>
          </g>
          <g class="led-labels"></g>
          <g class="led-hud"></g>
        </svg>
        <button type="button" class="led-north" title="Hướng Bắc" aria-label="Hướng Bắc"><svg viewBox="0 0 40 40" width="40" height="40"><g class="led-north-g"><path d="M20 4l6 20-6-4-6 4z" fill="#d64545"/><text x="20" y="35" text-anchor="middle" font-size="9" font-weight="800">B</text></g></svg></button>
        <div class="led-status"></div>
      </div>
      <aside class="led-insp"></aside>
    </div>`;
  host.appendChild(root);
  const $ = (s) => root.querySelector(s);
  const svg = $('.led-svg');
  const world = $('.led-world');
  const G = {
    bg: $('.led-bg'),
    areas: $('.led-areas'),
    walls: $('.led-walls'),
    solids: $('.led-solids'),
    open: $('.led-open'),
    hov: $('.led-hov'),
    sel: $('.led-sel'),
    preview: $('.led-preview'),
    labels: $('.led-labels'),
    hud: $('.led-hud'),
  };

  // the original drawing as one faint path
  if (plan.picture) {
    const { url, x0, y0, x1, y1 } = plan.picture;
    G.bg.insertAdjacentHTML('beforebegin', `<image class="led-photo" href="${url}" x="${x0}" y="${-y1}" width="${x1 - x0}" height="${y1 - y0}" transform="scale(1,-1)" preserveAspectRatio="none"/>`);
  } else G.bg.setAttribute('d', (plan.lines2d || []).map(([p, q]) => `M${P(p)}L${P(q)}`).join(''));

  // ------------------------------------------------------------ view
  const size = () => {
    const r = svg.getBoundingClientRect();
    return [r.width || 1, r.height || 1];
  };
  const toScreen = (p) => [(p[0] - st.view.ox) * st.view.s, (st.view.oy - p[1]) * st.view.s];
  const toWorld = (e) => {
    const r = svg.getBoundingClientRect();
    return [(e.clientX - r.left) / st.view.s + st.view.ox, st.view.oy - (e.clientY - r.top) / st.view.s];
  };
  const tolM = () => SNAP_PX / st.view.s;
  function applyView() {
    const { s, ox, oy } = st.view;
    world.setAttribute('transform', `matrix(${s} 0 0 ${-s} ${-ox * s} ${oy * s})`);
    drawLabels();
    drawHud();
  }
  function fit() {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    const put = (p) => {
      minX = Math.min(minX, p[0]);
      maxX = Math.max(maxX, p[0]);
      minY = Math.min(minY, p[1]);
      maxY = Math.max(maxY, p[1]);
    };
    data.walls.forEach((w) => [w.a, w.b].forEach(put));
    data.areas.forEach((a) => a.poly.forEach(put));
    data.columns.forEach((c) => c.forEach(put));
    if (!Number.isFinite(minX)) (plan.lines2d || []).forEach(([p, q]) => [p, q].forEach(put));
    if (!Number.isFinite(minX)) [minX, maxX, minY, maxY] = [0, 10, 0, 10];
    const [W, H] = size();
    const pad = Math.min(48, W * 0.08);
    const s = Math.max(0.5, Math.min((W - 2 * pad) / Math.max(1, maxX - minX), (H - 2 * pad) / Math.max(1, maxY - minY)));
    st.view = { s, ox: (minX + maxX) / 2 - W / (2 * s), oy: (minY + maxY) / 2 + H / (2 * s) };
    applyView();
  }
  function zoomAt(sx, sy, k) {
    const { s, ox, oy } = st.view;
    const s2 = Math.max(0.5, Math.min(400, s * k));
    const wx = sx / s + ox;
    const wy = oy - sy / s;
    st.view = { s: s2, ox: wx - sx / s2, oy: wy + sy / s2 };
    applyView();
  }

  // ------------------------------------------------------------ drawing
  function drawData() {
    G.areas.innerHTML = data.areas.map((a, i) => `<polygon class="led-area" data-i="${i}" points="${polyPts(a.poly)}"/>`).join('');
    G.walls.innerHTML = data.walls.map((w) => `<polygon class="led-wall${w.single ? ' single' : ''}" points="${polyPts(wallPoly(w.a, w.b, w.t))}"/>`).join('');
    G.solids.innerHTML =
      data.cores.map((c) => `<polygon class="led-core" points="${polyPts(c)}"/>`).join('') + data.columns.map((c) => `<polygon class="led-col" points="${polyPts(c)}"/>`).join('');
    G.open.innerHTML = data.openings.map((o) => openingSvg(o)).join('');
    drawSel();
    drawLabels();
    $('.led-north-g').setAttribute('transform', `rotate(${data.north || 0} 20 20)`);
  }
  const itemSvg = (it, cls) => {
    if (!it) return '';
    if (it.type === 'wall') {
      const w = data.walls[it.i];
      return w ? `<polygon class="${cls}" points="${polyPts(wallPoly(w.a, w.b, Math.max(w.t, 0.12)))}"/>` : '';
    }
    if (it.type === 'opening') {
      const o = data.openings[it.i];
      return o ? `<polygon class="${cls}" points="${polyPts(wallPoly([o.c[0] - (o.u[0] * o.w) / 2, o.c[1] - (o.u[1] * o.w) / 2], [o.c[0] + (o.u[0] * o.w) / 2, o.c[1] + (o.u[1] * o.w) / 2], Math.max(o.t, 0.15)))}"/>` : '';
    }
    const poly = it.type === 'column' ? data.columns[it.i] : it.type === 'core' ? data.cores[it.i] : data.areas[it.i]?.poly;
    return poly ? `<polygon class="${cls}" points="${polyPts(poly)}"/>` : '';
  };
  function drawSel() {
    G.sel.innerHTML = itemSvg(st.sel, 'led-hl');
    G.hov.innerHTML = st.hover && !(st.sel && st.hover.type === st.sel.type && st.hover.i === st.sel.i) ? itemSvg(st.hover, 'led-hov-i') : '';
  }
  function drawLabels() {
    G.labels.innerHTML = data.areas
      .map((a, i) => {
        const [x, y] = toScreen(labelPoint(a.poly));
        const sel = st.sel?.type === 'area' && st.sel.i === i;
        return `<text class="led-lbl${sel ? ' sel' : ''}" x="${x.toFixed(1)}" y="${y.toFixed(1)}"><tspan x="${x.toFixed(1)}">${esc(a.name)}</tspan><tspan class="led-lbl-s" x="${x.toFixed(1)}" dy="1.25em">${f2(polygonArea(a.poly))} m²</tspan></text>`;
      })
      .join('');
  }
  function drawPreview() {
    let html = '';
    const c = st.snap?.p || st.cursor;
    if (st.tool === 'wall' && st.chain.length && c) {
      html = `<polygon class="led-ghost" points="${polyPts(wallPoly(st.chain.at(-1), c, st.wallT))}"/>`;
    } else if (st.tool === 'area' && st.chain.length) {
      const pts = c ? [...st.chain, c] : st.chain;
      html = `<polygon class="led-ghost-area" points="${polyPts(pts)}"/>${st.chain.map((p) => `<circle class="led-vtx" cx="${p[0]}" cy="${p[1]}" r="${(4 / st.view.s).toFixed(3)}"/>`).join('')}`;
    } else if ((st.tool === 'door' || st.tool === 'window') && st.cursor) {
      const r = openingAt(data, { kind: st.tool, p: st.cursor, w: st.openW[st.tool], tol: tolM() });
      if (r) html = openingSvg(r.opening, 'led-ghost-op');
    } else if (st.tool === 'column' && c) {
      const h = COLUMN_SIZE / 2;
      html = `<polygon class="led-ghost" points="${polyPts([[c[0] - h, c[1] - h], [c[0] + h, c[1] - h], [c[0] + h, c[1] + h], [c[0] - h, c[1] + h]])}"/>`;
    } else if (st.tool === 'north' && st.cursor) {
      const ctr = centre();
      html = `<line class="led-north-line" x1="${ctr[0]}" y1="${ctr[1]}" x2="${st.cursor[0]}" y2="${st.cursor[1]}"/>`;
    }
    G.preview.innerHTML = html;
    drawHud();
  }
  function drawHud() {
    let html = '';
    if (st.snap && st.tool !== 'select' && st.tool !== 'north' && st.snap.kind !== 'grid') {
      const [x, y] = toScreen(st.snap.p);
      html += st.snap.kind === 'end' ? `<rect class="led-snap" x="${x - 5}" y="${y - 5}" width="10" height="10"/>` : `<circle class="led-snap" cx="${x}" cy="${y}" r="5"/>`;
    }
    const c = st.snap?.p || st.cursor;
    if (st.tool === 'wall' && st.chain.length && c) {
      const a = st.chain.at(-1);
      const [x, y] = toScreen([(a[0] + c[0]) / 2, (a[1] + c[1]) / 2]);
      html += `<text class="led-len" x="${x.toFixed(1)}" y="${(y - 10).toFixed(1)}">${f2(dist(a, c))} m</text>`;
    }
    if (st.tool === 'area' && st.chain.length >= 2 && c) {
      const [x, y] = toScreen(c);
      html += `<text class="led-len" x="${(x + 12).toFixed(1)}" y="${(y - 12).toFixed(1)}">${f2(polygonArea([...st.chain, c]))} m²</text>`;
    }
    G.hud.innerHTML = html;
  }
  function status() {
    const c = st.cursor;
    $('.led-status').innerHTML = `<span>${esc(st.msg || HINT[st.tool])}</span>${c ? `<b>x ${f2(c[0])} · y ${f2(c[1])}${st.snap && st.snap.kind !== 'grid' ? ` · bắt ${{ end: 'điểm đầu mút', axis: 'trục tường', ortho: 'vuông góc' }[st.snap.kind] || ''}` : ''}</b>` : ''}`;
  }

  // ------------------------------------------------------------ inspector
  const num = (id, val, step, min, max) => `<input type="number" id="${id}" value="${val}" step="${step}" min="${min}" max="${max}" inputmode="decimal">`;
  function renderInsp() {
    const t = st.tool;
    let tool = '';
    if (t === 'wall')
      tool = `<label>Bề dày tường (m)${num('led-wt', st.wallT, 0.05, 0.05, 1)}</label><div class="led-chips">${[0.1, 0.2, 0.3]
        .map((v) => `<button type="button" data-wt="${v}" aria-pressed="${v === st.wallT}">${v * 100} cm</button>`)
        .join('')}</div>`;
    else if (t === 'door' || t === 'window')
      tool = `<label>Bề rộng ${t === 'door' ? 'cửa đi' : 'cửa sổ'} (m)${num('led-ow', st.openW[t], 0.05, 0.4, 6)}</label><div class="led-chips">${(t === 'door' ? [0.9, 1.2, 1.8] : [1.2, 1.5, 2.4])
        .map((v) => `<button type="button" data-ow="${v}" aria-pressed="${v === st.openW[t]}">${f2(v)} m</button>`)
        .join('')}</div>`;
    else if (t === 'north')
      tool = `<label>Hướng Bắc (độ, theo chiều kim đồng hồ từ trục dọc bản vẽ)${num('led-north', Math.round((data.north || 0) * 10) / 10, 1, -360, 360)}</label><div class="led-chips"><button type="button" data-nd="-5">−5°</button><button type="button" data-nd="5">+5°</button><button type="button" data-nd="reset">0°</button></div>`;
    else if (t === 'area' && st.chain.length) tool = `<p class="led-muted">${st.chain.length} đỉnh. <button type="button" class="led-link" data-act="close-area" ${st.chain.length < 3 ? 'disabled' : ''}>Khép ô</button> · <button type="button" class="led-link" data-act="cancel-chain">Bỏ</button></p>`;

    let sel = '';
    const s = st.sel;
    if (s) {
      let props = '';
      if (s.type === 'wall') {
        const w = data.walls[s.i];
        props = `<div class="led-kv"><span>Dài</span><b>${f2(dist(w.a, w.b))} m</b></div><label>Bề dày (m)${num('led-sel-t', w.t, 0.05, 0.05, 1)}</label>`;
      } else if (s.type === 'opening') {
        const o = data.openings[s.i];
        props = `<label>Loại<select id="led-sel-kind"><option value="door" ${o.kind === 'door' ? 'selected' : ''}>Cửa đi</option><option value="window" ${o.kind === 'window' ? 'selected' : ''}>Cửa sổ</option></select></label>
          <label>Bề rộng (m)${num('led-sel-w', o.w, 0.05, 0.4, 6)}</label>
          ${o.kind === 'door' ? '<div class="led-chips"><button type="button" data-act="flip-swing">Đảo chiều mở</button><button type="button" data-act="flip-hinge">Đổi bên bản lề</button></div>' : ''}`;
      } else if (s.type === 'area') {
        const a = data.areas[s.i];
        props = `<label>Tên ô${`<input type="text" id="led-sel-name" value="${esc(a.name)}" maxlength="24" autocomplete="off">`}</label><div class="led-kv"><span>Diện tích</span><b>${f2(polygonArea(a.poly))} m²</b></div><div class="led-kv"><span>Số đỉnh</span><b>${a.poly.length}</b></div>`;
      } else props = `<div class="led-kv"><span>Kích thước</span><b>${(() => {
        const poly = s.type === 'column' ? data.columns[s.i] : data.cores[s.i];
        const xs = poly.map((p) => p[0]);
        const ys = poly.map((p) => p[1]);
        return `${f2(Math.max(...xs) - Math.min(...xs))} × ${f2(Math.max(...ys) - Math.min(...ys))} m`;
      })()}</b></div>`;
      sel = `<div class="led-sec"><div class="led-sec-h"><b>${KIND_LABEL[s.type]}${s.type === 'opening' ? ` (${data.openings[s.i].kind === 'door' ? 'cửa đi' : 'cửa sổ'})` : ''}</b><button type="button" class="btn btn-ghost btn-sm led-del" data-act="delete">Xóa</button></div>${props}</div>`;
    }
    const n = (k) => data.openings.filter((o) => o.kind === k).length;
    $('.led-insp').innerHTML = `
      ${tool ? `<div class="led-sec"><div class="led-sec-h"><b>${TOOLS.find((x) => x[0] === t)[1]}</b></div>${tool}</div>` : ''}
      ${sel}
      <div class="led-sec led-sum"><div class="led-sec-h"><b>Tổng</b>${hist.dirty ? '<span class="led-dirty">đã sửa</span>' : ''}</div>
        <div class="led-kv"><span>Tường</span><b>${data.walls.length}</b></div>
        <div class="led-kv"><span>Cửa đi / cửa sổ</span><b>${n('door')} / ${n('window')}</b></div>
        <div class="led-kv"><span>Cột / lõi</span><b>${data.columns.length} / ${data.cores.length}</b></div>
        <div class="led-kv"><span>Ô thuê</span><b>${data.areas.length} ô · ${f2(data.areas.reduce((acc, a) => acc + polygonArea(a.poly), 0))} m²</b></div>
        <div class="led-kv"><span>Hướng Bắc</span><b>${f2(data.north || 0)}°</b></div>
      </div>`;
    wireInsp();
    $('[data-act="undo"]').disabled = !hist.canUndo;
    $('[data-act="redo"]').disabled = !hist.canRedo;
  }
  function wireInsp() {
    const ins = $('.led-insp');
    const val = (id) => Number(String(ins.querySelector(`#${id}`)?.value).replace(',', '.'));
    ins.querySelector('#led-wt')?.addEventListener('change', () => {
      const v = val('led-wt');
      if (v > 0) st.wallT = Math.min(1, v);
      renderInsp();
    });
    ins.querySelector('#led-ow')?.addEventListener('change', () => {
      const v = val('led-ow');
      if (v > 0) st.openW[st.tool] = Math.max(0.4, Math.min(6, v));
      renderInsp();
    });
    ins.querySelector('#led-north')?.addEventListener('change', () => {
      const v = val('led-north');
      if (Number.isFinite(v)) commit({ ...data, north: ((v % 360) + 360) % 360 });
    });
    ins.querySelector('#led-sel-t')?.addEventListener('change', () => {
      const v = val('led-sel-t');
      if (!(v > 0)) return;
      const walls = data.walls.slice();
      walls[st.sel.i] = { ...walls[st.sel.i], t: Math.min(1, v), single: v < 0.12 };
      commit({ ...data, walls });
    });
    ins.querySelector('#led-sel-w')?.addEventListener('change', () => {
      const v = val('led-sel-w');
      if (!(v > 0)) return;
      const r = resizeOpening(data, st.sel.i, Math.max(0.4, Math.min(6, v)));
      if (r) commit(r);
      else flash('Tường không đủ dài cho bề rộng này.');
    });
    ins.querySelector('#led-sel-kind')?.addEventListener('change', (e) => {
      const openings = data.openings.slice();
      const o = openings[st.sel.i];
      const kind = e.target.value;
      openings[st.sel.i] = { ...o, kind, swing: kind === 'door' ? o.swing || [-o.u[1], o.u[0]] : null };
      commit({ ...data, openings });
    });
    const name = ins.querySelector('#led-sel-name');
    if (name) {
      const save = () => {
        const v = name.value.trim();
        if (!v || v === data.areas[st.sel.i]?.name) return;
        const areas = data.areas.slice();
        areas[st.sel.i] = { ...areas[st.sel.i], name: v };
        commit({ ...data, areas });
      };
      name.addEventListener('change', save);
      name.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          save();
          svg.focus();
        }
      });
    }
    ins.querySelectorAll('[data-wt]').forEach((b) =>
      b.addEventListener('click', () => {
        st.wallT = Number(b.dataset.wt);
        renderInsp();
      }),
    );
    ins.querySelectorAll('[data-ow]').forEach((b) =>
      b.addEventListener('click', () => {
        st.openW[st.tool] = Number(b.dataset.ow);
        renderInsp();
      }),
    );
    ins.querySelectorAll('[data-nd]').forEach((b) =>
      b.addEventListener('click', () => {
        const v = b.dataset.nd === 'reset' ? 0 : (data.north || 0) + Number(b.dataset.nd);
        commit({ ...data, north: ((v % 360) + 360) % 360 });
      }),
    );
  }

  // ------------------------------------------------------------ editing
  let flashT = 0;
  function flash(msg) {
    st.msg = msg;
    status();
    clearTimeout(flashT);
    flashT = setTimeout(() => {
      st.msg = '';
      status();
    }, 2600);
  }
  function commit(next, { keepSel = true } = {}) {
    data = next;
    hist.push(data);
    if (!keepSel) st.sel = null;
    if (st.sel && !itemExists(st.sel)) st.sel = null;
    st.hover = null;
    drawData();
    drawPreview();
    renderInsp();
  }
  function itemExists(it) {
    const arr = { wall: data.walls, opening: data.openings, column: data.columns, core: data.cores, area: data.areas }[it.type];
    return !!arr && it.i < arr.length;
  }
  function restore(d) {
    data = d;
    st.sel = null;
    st.hover = null;
    st.chain = [];
    drawData();
    drawPreview();
    renderInsp();
  }
  const undo = () => hist.canUndo && restore(hist.undo());
  const redo = () => hist.canRedo && restore(hist.redo());
  function deleteSel() {
    if (!st.sel) return;
    const label = KIND_LABEL[st.sel.type];
    commit(removeItem(data, st.sel), { keepSel: false });
    flash(`Đã xóa ${label.toLowerCase()}. Ctrl+Z để hoàn tác.`);
  }
  function setTool(t) {
    st.tool = t;
    st.chain = [];
    st.snap = null;
    st.msg = '';
    if (t !== 'select') st.hover = null;
    root.querySelectorAll('[data-tool]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tool === t)));
    svg.dataset.tool = t;
    drawSel();
    drawPreview();
    renderInsp();
    status();
  }
  const centre = () => {
    const xs = data.walls.flatMap((w) => [w.a[0], w.b[0]]);
    const ys = data.walls.flatMap((w) => [w.a[1], w.b[1]]);
    return xs.length ? [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2] : [0, 0];
  };
  function endChain() {
    if (st.tool === 'area' && st.chain.length >= 3) return closeArea();
    const had = st.chain.length;
    st.chain = [];
    drawPreview();
    renderInsp();
    return had;
  }
  function closeArea() {
    const poly = st.chain.slice();
    st.chain = [];
    const next = addArea(data, poly, uniqueAreaName(data.areas));
    if (!next) {
      flash('Ô quá nhỏ hoặc chưa đủ 3 đỉnh.');
      drawPreview();
      renderInsp();
      return;
    }
    st.sel = { type: 'area', i: next.areas.length - 1 };
    commit(next);
    flash('Đã thêm ô. Đặt tên ô ở bảng bên cạnh.');
    const name = $('#led-sel-name');
    if (name) {
      name.focus();
      name.select();
    }
  }
  function snapFor(p, shift) {
    const extra = st.tool === 'area' ? [...st.chain, ...data.areas.flatMap((a) => a.poly)] : st.tool === 'wall' ? st.chain : [];
    const prev = (st.tool === 'wall' || st.tool === 'area') && st.chain.length ? st.chain.at(-1) : null;
    return snapPoint(p, { walls: data.walls, extra, prev, tol: tolM(), ortho: !shift });
  }
  function clickAt(p, e) {
    const t = st.tool;
    if (t === 'select') {
      st.sel = hitTest(data, p, tolM());
      drawSel();
      drawLabels();
      renderInsp();
      return;
    }
    if (t === 'north') {
      const c = centre();
      if (dist(c, p) < 0.5) return;
      commit({ ...data, north: Math.round(bearingOf(c, p) * 10) / 10 });
      flash(`Hướng Bắc: ${f2(data.north)}°`);
      return;
    }
    const sp = snapFor(p, e.shiftKey).p;
    if (t === 'wall') {
      if (!st.chain.length) st.chain = [sp];
      else {
        const prev = st.chain.at(-1);
        if (dist(prev, sp) < 0.05) return;
        commit(addWall(data, prev, sp, st.wallT));
        if (st.chain.length > 1 && dist(sp, st.chain[0]) < 1e-6) st.chain = [];
        else st.chain.push(sp);
      }
      drawPreview();
      renderInsp();
      return;
    }
    if (t === 'door' || t === 'window') {
      const next = addOpening(data, { kind: t, p, w: st.openW[t], tol: tolM() });
      if (!next) return flash('Bấm lên một bức tường đủ dài để đặt cửa.');
      st.sel = { type: 'opening', i: next.openings.length - 1 };
      commit(next);
      return;
    }
    if (t === 'column') {
      commit(addColumn(data, sp));
      return;
    }
    if (t === 'area') {
      if (st.chain.length >= 3 && dist(sp, st.chain[0]) <= tolM()) return closeArea();
      if (st.chain.length && dist(sp, st.chain.at(-1)) < 0.05) return;
      st.chain.push(sp);
      drawPreview();
      renderInsp();
    }
  }

  // ------------------------------------------------------------ pointer
  const pointers = new Map();
  let down = null; // { x, y, button, pan, view }
  let pinch = null;
  svg.addEventListener('contextmenu', (e) => e.preventDefault());
  svg.addEventListener('pointerdown', (e) => {
    svg.focus({ preventScroll: true });
    try {
      svg.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic events */
    }
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], view: { ...st.view } };
      down = null;
      return;
    }
    if (e.button === 2) {
      endChain();
      return;
    }
    down = { x: e.clientX, y: e.clientY, button: e.button, pan: e.button === 1, view: { ...st.view } };
  });
  svg.addEventListener('pointermove', (e) => {
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, [e.clientX, e.clientY]);
    if (pinch && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const r = svg.getBoundingClientRect();
      const v = pinch.view;
      const s2 = Math.max(0.5, Math.min(400, v.s * (d / (pinch.d || 1))));
      const wx = (pinch.m[0] - r.left) / v.s + v.ox;
      const wy = v.oy - (pinch.m[1] - r.top) / v.s;
      st.view = { s: s2, ox: wx - (m[0] - r.left) / s2, oy: wy + (m[1] - r.top) / s2 };
      applyView();
      return;
    }
    if (down && !down.pan && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) down.pan = true;
    if (down?.pan) {
      const v = down.view;
      st.view = { s: v.s, ox: v.ox - (e.clientX - down.x) / v.s, oy: v.oy + (e.clientY - down.y) / v.s };
      svg.classList.add('panning');
      applyView();
      return;
    }
    st.cursor = toWorld(e);
    st.snap = st.tool === 'select' || st.tool === 'north' || st.tool === 'door' || st.tool === 'window' ? null : snapFor(st.cursor, e.shiftKey);
    if (st.tool === 'select') {
      const h = hitTest(data, st.cursor, tolM());
      if (JSON.stringify(h) !== JSON.stringify(st.hover)) {
        st.hover = h;
        drawSel();
      }
    }
    drawPreview();
    status();
  });
  const up = (e) => {
    pointers.delete(e.pointerId);
    if (pinch) {
      if (pointers.size < 2) pinch = null;
      down = null;
      return;
    }
    const d = down;
    down = null;
    svg.classList.remove('panning');
    if (!d || d.pan || e.type === 'pointercancel' || d.button !== 0) return;
    clickAt(toWorld(e), e);
  };
  svg.addEventListener('pointerup', up);
  svg.addEventListener('pointercancel', up);
  svg.addEventListener('pointerleave', () => {
    if (down) return;
    st.cursor = null;
    st.snap = null;
    st.hover = null;
    drawSel();
    drawPreview();
    status();
  });
  svg.addEventListener('dblclick', (e) => {
    e.preventDefault();
    if (st.tool === 'wall' || st.tool === 'area') endChain();
  });
  svg.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const r = svg.getBoundingClientRect();
      zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015)));
    },
    { passive: false },
  );

  // ------------------------------------------------------------ toolbar & keys
  root.querySelector('.led-tools').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tool]');
    if (b) setTool(b.dataset.tool);
  });
  $('.led-north').addEventListener('click', () => setTool('north'));
  root.addEventListener('click', (e) => {
    const a = e.target.closest('[data-act]')?.dataset.act;
    if (!a) return;
    if (a === 'undo') undo();
    else if (a === 'redo') redo();
    else if (a === 'fit') fit();
    else if (a === 'delete') deleteSel();
    else if (a === 'close-area') closeArea();
    else if (a === 'cancel-chain') endChain();
    else if (a === 'flip-swing' || a === 'flip-hinge') {
      const openings = data.openings.slice();
      const o = openings[st.sel.i];
      openings[st.sel.i] = a === 'flip-swing' ? { ...o, swing: [-o.swing[0], -o.swing[1]] } : { ...o, u: [-o.u[0], -o.u[1]] };
      commit({ ...data, openings });
    } else if (a === 'cancel') {
      if (hist.dirty && Date.now() - st.confirmCancel > 3000) {
        st.confirmCancel = Date.now();
        e.target.textContent = 'Bỏ thay đổi?';
        setTimeout(() => {
          if (root.isConnected) e.target.textContent = 'Hủy';
        }, 3000);
        return;
      }
      close();
      onClose?.();
    } else if (a === 'apply') {
      const out = applyEdits(plan, data);
      close();
      onApply?.(out);
    }
  });
  const KEYS = Object.fromEntries(TOOLS.map(([k, , key]) => [key.toLowerCase(), k]));
  function onKey(e) {
    if (!root.isConnected) return;
    const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName);
    if (e.key === 'Escape') {
      if (typing) return e.target.blur();
      if (st.chain.length) endChain();
      else if (st.tool !== 'select') setTool('select');
      else if (st.sel) {
        st.sel = null;
        drawSel();
        drawLabels();
        renderInsp();
      }
      e.stopPropagation();
      return;
    }
    if (typing) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod && k === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    } else if (mod && k === 'y') {
      e.preventDefault();
      redo();
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      if (st.sel) {
        e.preventDefault();
        deleteSel();
      }
    } else if (e.key === 'Enter') {
      if (st.chain.length) endChain();
    } else if (!mod && !e.altKey && KEYS[k]) setTool(KEYS[k]);
    else if (!mod && (k === '+' || k === '=' || k === '-')) {
      const [W, H] = size();
      zoomAt(W / 2, H / 2, k === '-' ? 1 / 1.25 : 1.25);
    }
  }
  document.addEventListener('keydown', onKey, true);
  const ro = new ResizeObserver(() => applyView());
  ro.observe(svg);

  function close() {
    document.removeEventListener('keydown', onKey, true);
    ro.disconnect();
    clearTimeout(flashT);
    root.remove();
  }

  drawData();
  renderInsp();
  setTool('select');
  requestAnimationFrame(fit);
  return { close, get data() { return data; } };
}
