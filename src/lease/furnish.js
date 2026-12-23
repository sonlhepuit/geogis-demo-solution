// Leasing Twin furniture editor: drag blocks directly on the 3D floor. The logic (snapping, conflicts,
// automatic placement) is in furnish-core.js; this file is the toolbar, the pointer handling and undo.
import './furnish.css';
import { CATALOG, createSpace, itemRect, itemLabel, toFit, newId, DESK_W, DESK_MAX } from './furnish-core.js';
import { createHistory } from './editor-core.js';

const ISSUE = {
  vi: { out: 'ra ngoài ô thuê', wall: 'chạm tường hoặc kính', solid: 'đè cột / lõi', door: 'chặn cửa vào', overlap: 'đè lên khối khác' },
  en: { out: 'outside the unit', wall: 'touches a wall or glass', solid: 'on a column / core', door: 'blocks the entrance', overlap: 'overlaps another block' },
};
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function openFurnish({ scene, host, plan, unit, items: initial, lang = 'vi', need = null, density = 'std', onChange, onSave, onClose, notify = () => {} }) {
  const L = (vi, en) => (lang === 'en' ? en : vi);
  const space = createSpace(plan, unit);
  let items = initial.map((i) => ({ ...i }));
  const hist = createHistory(items);
  let sel = null;
  let bad = space.issues(items);
  let drag = null; // { item, from, p0, moved, isNew }
  let raf = 0;
  let closed = false;

  const root = document.createElement('div');
  root.className = 'fur';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', L('Sắp xếp nội thất', 'Arrange furniture'));
  root.innerHTML = `
    <div class="fur-sel" hidden></div>
    <div class="fur-pal" role="toolbar" aria-label="${L('Thêm khối', 'Add a block')}">${Object.keys(CATALOG)
      .map((k) => `<button type="button" data-k="${k}" title="${L('Bấm để tự đặt, hoặc kéo vào mặt bằng', 'Click to place automatically, or drag onto the floor')}"><i aria-hidden="true">${CATALOG[k].icon}</i><span>${itemLabel(k, lang)}</span></button>`)
      .join('')}</div>
    <div class="fur-bar">
      <div class="fur-kpi"></div>
      <div class="fur-act">
        <button type="button" class="led-ib" data-a="undo" title="${L('Hoàn tác (Ctrl+Z)', 'Undo (Ctrl+Z)')}" aria-label="${L('Hoàn tác', 'Undo')}">↶</button>
        <button type="button" class="led-ib" data-a="redo" title="${L('Làm lại (Ctrl+Y)', 'Redo (Ctrl+Y)')}" aria-label="${L('Làm lại', 'Redo')}">↷</button>
        <button type="button" class="btn btn-ghost btn-sm" data-a="view" aria-pressed="false">👁 ${L('Xem nghiêng', '3D view')}</button>
        <button type="button" class="btn btn-ghost btn-sm" data-a="refill" title="${L('Giữ nguyên các phòng, máy xếp lại bàn vào chỗ còn trống', 'Keep the rooms, lay out desks again in the free space')}">🪄 ${L('Tự xếp lại bàn', 'Auto desks')}</button>
        <button type="button" class="btn btn-ghost btn-sm" data-a="clear">${L('Xóa hết', 'Clear')}</button>
        <button type="button" class="btn btn-ghost btn-sm" data-a="cancel">${L('Bỏ thay đổi', 'Discard')}</button>
        <button type="button" class="btn btn-primary btn-sm" data-a="save">💾 ${L('Lưu phương án', 'Save layout')}</button>
      </div>
    </div>`;
  host.append(root);
  document.body.classList.add('furnishing');
  const $ = (s) => root.querySelector(s);
  const get = (id) => items.find((i) => i.id === id);

  // ------------------------------------------------------------ drawing
  const COL = { sel: 0x0fd3e0, bad: 0xe0352b };
  function marks() {
    const list = [];
    for (const it of items) {
      const isSel = it.id === sel;
      const isBad = bad.has(it.id);
      if (isSel || isBad) list.push({ rect: itemRect(it), h: CATALOG[it.k].h, color: isBad ? COL.bad : COL.sel, fill: isBad ? 0.35 : 0.14 });
    }
    scene.setMarks(list);
  }
  const fitOf = (list) => toFit(list, { lang, need });
  function draw() {
    bad = space.issues(items);
    scene.setDesks(fitOf(drag ? items.filter((i) => i.id !== drag.item.id) : items));
    if (!drag) scene.setMoving(null);
    marks();
    panel();
  }
  function panel() {
    const f = fitOf(items);
    const parts = [`<b>${f.seats}</b> ${L('chỗ ngồi', 'seats')}`, `<b>${f.meets}</b> ${L('phòng họp', 'meeting rooms')}`, f.seats ? `${(unit.area / f.seats).toFixed(1).replace('.', lang === 'en' ? '.' : ',')} m²/${L('người', 'person')}` : ''].filter(Boolean);
    const needTxt = need ? (f.fits ? `<span class="fur-ok">✓ ${L('Đạt nhu cầu', 'Fits the brief')}</span>` : `<span class="fur-warn">${L('Chưa đủ', 'Short')}: ${[f.seats < need.people && L(`thiếu ${need.people - f.seats} chỗ`, `${need.people - f.seats} seats`), f.missing && L(`thiếu ${f.missing} phòng`, `${f.missing} room(s)`)].filter(Boolean).join(', ')}</span>`) : '';
    $('.fur-kpi').innerHTML = `${parts.join(' · ')} ${needTxt}${bad.size ? ` <span class="fur-bad">⚠ ${L(`${bad.size} khối đặt sai`, `${bad.size} conflict(s)`)}</span>` : ''}`;
    root.querySelector('[data-a="undo"]').disabled = !hist.canUndo;
    root.querySelector('[data-a="redo"]').disabled = !hist.canRedo;
    const s = $('.fur-sel');
    const it = sel && get(sel);
    s.hidden = !it;
    if (!it) return;
    const e = bad.get(it.id);
    s.innerHTML = `<b>${CATALOG[it.k].icon} ${esc(itemLabel(it.k, lang))}${it.k === 'desk' ? ` · ${it.n * 2} ${L('chỗ', 'seats')}` : ''}</b>
      ${it.k === 'desk' ? `<button type="button" data-s="less" ${it.n <= 1 ? 'disabled' : ''} title="${L('Bớt 2 chỗ', '2 fewer seats')}">−</button><button type="button" data-s="more" ${it.n >= DESK_MAX ? 'disabled' : ''} title="${L('Thêm 2 chỗ', '2 more seats')}">＋</button>` : ''}
      <button type="button" data-s="rot" title="${L('Xoay 90° (R)', 'Rotate 90° (R)')}">⟳ ${L('Xoay', 'Rotate')}</button>
      <button type="button" data-s="dup" title="${L('Nhân bản (Ctrl+D)', 'Duplicate (Ctrl+D)')}">⧉ ${L('Nhân bản', 'Duplicate')}</button>
      <span class="fur-nudge">${[['left', '←'], ['up', '↑'], ['down', '↓'], ['right', '→']].map(([k, t]) => `<button type="button" data-n="${k}" aria-label="${k}">${t}</button>`).join('')}</span>
      <button type="button" data-s="del" class="danger" title="Delete">🗑 ${L('Xóa', 'Delete')}</button>
      ${e ? `<span class="fur-bad">⚠ ${esc(e.map((c) => ISSUE[lang === 'en' ? 'en' : 'vi'][c]).join(', '))}</span>${e.includes('overlap') && it.k !== 'desk' ? `<button type="button" data-s="under">${L('Dọn bàn bị đè', 'Remove desks under it')}</button>` : ''}` : ''}`;
  }
  const commit = () => {
    hist.push(items);
    draw();
    onChange?.(items, bad.size);
  };

  // ------------------------------------------------------------ actions
  function add(kind) {
    const r = space.place(kind, items);
    if (!r) return notify(L('Không còn chỗ cho khối này. Hãy xóa bớt hoặc chọn khối nhỏ hơn.', 'No room for this block. Remove something or pick a smaller one.'), 'warn');
    let lost = 0;
    if (r.lost) {
      const c = space.clearUnder(items, [itemRect(r.item)]);
      items = c.items;
      lost = c.seats;
    }
    items = [...items, r.item];
    sel = r.item.id;
    commit();
    if (lost) notify(L(`Đã bỏ ${lost} chỗ ngồi để đặt ${itemLabel(kind, lang).toLowerCase()}. Bấm ↶ nếu không muốn.`, `Removed ${lost} seats to make room. Undo with ↶.`), 'info');
    return r.item;
  }
  const change = (id, patch) => {
    items = items.map((i) => (i.id === id ? { ...i, ...patch } : i));
  };
  function rotate(id) {
    const it = get(id);
    if (!it) return;
    const t = { ...it, r: (it.r + 1) % CATALOG[it.k].rots };
    const s = space.snap(t, items);
    // keep the snapped position only when it is clean, otherwise turn in place
    const u = { ...t, x: s.x, y: s.y };
    change(id, space.check(u, items).length ? t : u);
    commit();
  }
  function remove(id) {
    items = items.filter((i) => i.id !== id);
    if (sel === id) sel = null;
    commit();
  }
  function duplicate(id) {
    const it = get(id);
    if (!it) return;
    const [x0, y0, x1, y1] = itemRect(it);
    const w = x1 - x0;
    const h = y1 - y0;
    for (const [dx, dy] of [[w, 0], [-w, 0], [0, h], [0, -h], [w + 1.2, 0], [-w - 1.2, 0], [0, h + 1.2], [0, -h - 1.2]]) {
      const c = { ...it, id: newId(), x: it.x + dx, y: it.y + dy };
      if (space.check(c, items).length) continue;
      items = [...items, c];
      sel = c.id;
      return commit();
    }
    if (it.k === 'desk') {
      const r = space.place('desk', items, { n: it.n });
      if (r) {
        items = [...items, r.item];
        sel = r.item.id;
        return commit();
      }
    }
    notify(L('Không còn chỗ trống bên cạnh.', 'No free space next to it.'), 'warn');
  }
  function nudge(dir, step = 0.1) {
    const it = get(sel);
    if (!it) return;
    const [dx, dy] = { left: [-1, 0], right: [1, 0], up: [0, 1], down: [0, -1] }[dir];
    change(sel, { x: it.x + dx * step, y: it.y + dy * step });
    commit();
  }
  function restore(next) {
    items = next;
    if (!get(sel)) sel = null;
    draw();
    onChange?.(items, bad.size);
  }

  // ------------------------------------------------------------ dragging on the floor
  function beginDrag(item, p, isNew) {
    drag = { item, from: { x: item.x, y: item.y }, p0: p, moved: isNew, isNew };
    sel = item.id;
    scene.setMoving(fitOf([item]));
    draw();
  }
  function moveDrag(p) {
    if (!drag || !p) return;
    const raw = { ...drag.item, x: drag.from.x + p[0] - drag.p0[0], y: drag.from.y + p[1] - drag.p0[1] };
    if (!drag.moved && Math.hypot(raw.x - drag.from.x, raw.y - drag.from.y) < 0.08) return;
    drag.moved = true;
    const s = space.snap(raw, items);
    change(drag.item.id, { x: s.x, y: s.y });
    if (!raf)
      raf = requestAnimationFrame(() => {
        raf = 0;
        if (!drag) return;
        const it = get(drag.item.id);
        scene.shiftMoving(it.x - drag.item.x, it.y - drag.item.y);
        bad = space.issues(items);
        marks();
        panel();
      });
  }
  function endDrag() {
    const moved = drag?.moved;
    drag = null;
    if (moved) commit();
    else draw();
  }
  scene.furnish = {
    boxes: () => items.map((i) => ({ id: i.id, rect: itemRect(i), h: CATALOG[i.k].h })),
    onDown: (id, p) => beginDrag(get(id), p, false),
    onMove: moveDrag,
    onUp: endDrag,
    onEmpty() {
      sel = null;
      draw();
    },
  };

  // press a palette button: a short press places automatically, dragging onto the floor carries a new block
  let press = null;
  const over = (e) => {
    const r = scene.renderer.domElement.getBoundingClientRect();
    const b = root.getBoundingClientRect();
    return e.clientX > r.left && e.clientX < r.right && e.clientY > r.top && e.clientY < Math.min(r.bottom, b.top);
  };
  const onPalDown = (e) => {
    const b = e.target.closest('[data-k]');
    if (!b || e.button) return;
    press = { k: b.dataset.k, pid: e.pointerId, x: e.clientX, y: e.clientY, item: null };
    if (e.pointerType !== 'touch') e.preventDefault();
  };
  const onWinMove = (e) => {
    if (!press || e.pointerId !== press.pid) return;
    if (!press.item) {
      if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < 8 || !over(e)) return;
      const p = scene.planPoint(e);
      if (!p) return;
      const it = { id: newId(), k: press.k, x: p[0], y: p[1], r: 0, ...(press.k === 'desk' ? { n: 2, w: DESK_W } : {}) };
      press.item = it;
      items = [...items, it];
      beginDrag(it, p, true);
      return;
    }
    moveDrag(scene.planPoint(e));
  };
  const onWinUp = (e) => {
    if (!press || e.pointerId !== press.pid) return;
    const p = press;
    press = null;
    if (p.item) {
      if (e.type === 'pointercancel' || !over(e)) {
        drag = null;
        items = items.filter((i) => i.id !== p.item.id);
        sel = null;
        draw();
      } else endDrag();
    }
  };
  let suppressClick = false;
  $('.fur-pal').addEventListener('pointerdown', onPalDown);
  $('.fur-pal').addEventListener('click', (e) => {
    const b = e.target.closest('[data-k]');
    if (b && !suppressClick) add(b.dataset.k);
  });
  const onUpAll = (e) => {
    suppressClick = !!press?.item;
    onWinUp(e);
    setTimeout(() => (suppressClick = false), 0);
  };
  window.addEventListener('pointermove', onWinMove);
  window.addEventListener('pointerup', onUpAll);
  window.addEventListener('pointercancel', onUpAll);

  $('.fur-sel').addEventListener('click', (e) => {
    const n = e.target.closest('[data-n]')?.dataset.n;
    if (n) return nudge(n);
    const a = e.target.closest('[data-s]')?.dataset.s;
    const it = get(sel);
    if (!a || !it) return;
    if (a === 'rot') rotate(sel);
    if (a === 'dup') duplicate(sel);
    if (a === 'del') remove(sel);
    if (a === 'less' || a === 'more') {
      change(sel, { n: Math.max(1, Math.min(DESK_MAX, it.n + (a === 'more' ? 1 : -1))) });
      commit();
    }
    if (a === 'under') {
      const c = space.clearUnder(items, [itemRect(it)]);
      items = c.items;
      commit();
    }
  });
  $('.fur-act').addEventListener('click', (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (a === 'undo') restore(hist.undo());
    if (a === 'redo') restore(hist.redo());
    if (a === 'clear') {
      items = [];
      sel = null;
      commit();
    }
    if (a === 'refill') {
      const before = fitOf(items).seats;
      items = space.refill(items, density);
      sel = null;
      commit();
      const now = fitOf(items).seats;
      notify(L(`Đã xếp lại bàn quanh các phòng: ${before} → ${now} chỗ.`, `Desks laid out again: ${before} → ${now} seats.`), 'info');
    }
    if (a === 'view') {
      tilted = !tilted;
      view();
    }
    if (a === 'cancel') close('cancel');
    if (a === 'save') {
      if (bad.size && !root.dataset.warned) {
        root.dataset.warned = '1';
        return notify(L(`Còn ${bad.size} khối đặt sai (viền đỏ). Sửa lại, hoặc bấm Lưu lần nữa để vẫn lưu.`, `${bad.size} block(s) still conflict (red). Fix them, or press Save again to save anyway.`), 'warn');
      }
      onSave?.(items, bad.size);
      close('save');
    }
  });
  const onKey = (e) => {
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || document.querySelector('dialog[open]')) return;
    const k = e.key.toLowerCase();
    const mod = e.ctrlKey || e.metaKey;
    let hit = true;
    if (mod && k === 'z' && !e.shiftKey) restore(hist.undo());
    else if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) restore(hist.redo());
    else if (mod && k === 'd' && sel) duplicate(sel);
    else if (mod) hit = false;
    else if (k === 'r' && sel) rotate(sel);
    else if ((k === 'delete' || k === 'backspace') && sel) remove(sel);
    else if (k === 'escape') {
      sel = null;
      draw();
    } else if (k.startsWith('arrow') && sel) nudge(k.slice(5), e.shiftKey ? 0.5 : 0.1);
    else hit = false;
    if (hit) e.preventDefault();
  };
  window.addEventListener('keydown', onKey);

  // reason: 'save' | 'cancel' | 'keep' (navigated away: the draft stays active)
  function close(reason = 'keep') {
    if (closed) return;
    closed = true;
    cancelAnimationFrame(raf);
    window.removeEventListener('pointermove', onWinMove);
    window.removeEventListener('pointerup', onUpAll);
    window.removeEventListener('pointercancel', onUpAll);
    window.removeEventListener('keydown', onKey);
    scene.furnish = null;
    scene.drag = null;
    scene.setMarks(null);
    scene.setMoving(null);
    root.remove();
    document.body.classList.remove('furnishing');
    onClose?.(reason, items, hist.dirty);
  }

  // from above for arranging, tilted for a look at the result (the selection bar needs ~50 px too)
  let tilted = false;
  function view() {
    scene.resize(); // the stage may have just grown (phones hide the side panel)
    const H = Math.max(1, host.clientHeight);
    if (tilted) scene.focusUnit(unit);
    else scene.planView(unit, { low: Math.min(0.5, (root.offsetHeight + 62) / H), top: 0.02 });
    const b = root.querySelector('[data-a="view"]');
    b.setAttribute('aria-pressed', String(tilted));
    b.textContent = `👁 ${tilted ? L('Nhìn từ trên', 'From above') : L('Xem nghiêng', '3D view')}`;
  }
  view();
  draw();
  return { add, close, rotate, get items() { return items; }, get dirty() { return hist.dirty; } };
}
