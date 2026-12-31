// Leasing Twin: the card shown while someone stands inside a floor: little map, floor finish, way out, keyboard.
import { pointInPolygon } from './plan.js';
import { FINISHES } from './interior.js';

const KEYS = {
  ArrowUp: 'ahead', KeyW: 'ahead', ArrowDown: 'back', KeyS: 'back', ArrowLeft: 'turnLeft', KeyQ: 'turnLeft', ArrowRight: 'turnRight', KeyE: 'turnRight',
  KeyA: 'left', KeyD: 'right', ShiftLeft: 'fast', ShiftRight: 'fast',
};

// app: { L, esc, toast, plan(), units() on the floor, unit() selected, exit() }
export function createWalkUI({ scene, host, app }) {
  const { L, esc } = app;
  const card = document.createElement('div');
  card.className = 'overlay-card walk-card';
  card.hidden = true;
  host.append(card);
  let shown = null; // plan drawn on the little map
  let box = null;
  let me = null;
  let place = null;

  function map(plan) {
    const b = plan.bbox;
    const m = 0.8;
    const X = (x) => (x - b.minX + m).toFixed(2);
    const Y = (y) => (b.maxY - y + m).toFixed(2);
    const line = (pts) => pts.map((p, i) => `${i ? 'L' : 'M'}${X(p[0])} ${Y(p[1])}`).join('');
    const [W, H] = [b.maxX - b.minX + 2 * m, b.maxY - b.minY + 2 * m];
    box = { x: b.minX - m, y: b.maxY + m };
    const s = Math.max(W, H) / 30; // size of the marker in metres
    const walls = plan.walls.map((w) => line([w.a, w.b])).join('');
    const glass = plan.openings.filter((o) => o.kind === 'window').map((o) => line([-1, 1].map((k) => [o.c[0] + (o.u[0] * o.w * k) / 2, o.c[1] + (o.u[1] * o.w * k) / 2]))).join('');
    const cur = app.unit();
    return `<svg viewBox="0 0 ${W.toFixed(1)} ${H.toFixed(1)}" style="aspect-ratio:${(W / H).toFixed(3)}" role="img" aria-label="${L('Bản đồ nhỏ của tầng, bấm để đi tới', 'Little floor map, click to walk there')}">
      ${app.units().map((u) => `<path class="wm-unit${u.id === cur?.id ? ' on' : ''}" d="${line(u.poly)}Z"/>`).join('')}
      <path class="wm-core" d="${[...plan.cores, ...plan.columns].map((c) => `${line(c)}Z`).join('')}"/>
      <path class="wm-wall" style="stroke-width:${(s * 0.22).toFixed(2)}" d="${walls}"/><path class="wm-glass" style="stroke-width:${(s * 0.22).toFixed(2)}" d="${glass}"/>
      <g class="wm-me"><path d="M0 0L${(2.6 * s).toFixed(2)} ${(-1.5 * s).toFixed(2)}A${(3 * s).toFixed(2)} ${(3 * s).toFixed(2)} 0 0 1 ${(2.6 * s).toFixed(2)} ${(1.5 * s).toFixed(2)}Z"/><circle r="${(0.62 * s).toFixed(2)}" style="stroke-width:${(s * 0.2).toFixed(2)}"/></g></svg>`;
  }

  function build() {
    const plan = app.plan();
    shown = `${scene.current.n}|${scene.current.key}|${app.unit()?.id}`;
    card.innerHTML = `<div class="row between gap-s"><b class="wk-place"></b><button type="button" class="btn btn-ghost btn-sm" data-wk="out">✕ ${L('Ra ngoài', 'Leave')}</button></div>
      <div class="wk-map">${map(plan)}</div>
      <div class="seg wk-floor" role="group" aria-label="${L('Mặt sàn', 'Floor finish')}">${Object.entries(FINISHES).map(([k, [vi, en]]) => `<button type="button" data-finish="${k}" aria-pressed="${(scene.finishPicked || scene.current.use !== 'apartment' ? scene.finish : 'wood') === k}">${L(vi, en)}</button>`).join('')}</div>
      <p class="small muted wk-hint">${L('Bấm mũi tên, sàn hoặc bản đồ để đi, kéo để nhìn quanh. Bàn phím: mũi tên. Trần, đèn, rèm, mặt sàn là minh họa.', 'Click an arrow, the floor or the map to walk, drag to look around. Keyboard: arrows. Ceiling, lamps, curtains and finishes are illustrative.')}</p>`;
    me = card.querySelector('.wm-me');
    place = null;
  }

  function update() {
    if (!scene.inside || !scene.current) return;
    if (shown !== `${scene.current.n}|${scene.current.key}|${app.unit()?.id}`) build();
    const { p, dir } = scene.here();
    me.setAttribute('transform', `translate(${(p[0] - box.x).toFixed(2)} ${(box.y - p[1]).toFixed(2)}) rotate(${((-Math.atan2(dir[1], dir[0]) * 180) / Math.PI).toFixed(1)})`);
    const u = app.units().find((x) => pointInPolygon(p, x.poly));
    const deck = !u && app.plan().balconies?.some((b) => pointInPolygon(p, b.poly));
    const room = u && app.roomName?.(u, p);
    const name = u ? `${L('Ô', 'Unit')} ${u.id}${room ? ` · ${room}` : ''}` : deck ? L('Ban công', 'Balcony') : `${L('Tầng', 'Floor')} ${scene.current.n} · ${L('hành lang', 'corridor')}`;
    if (name !== place) card.querySelector('.wk-place').textContent = place = name;
  }

  card.addEventListener('click', (e) => {
    const f = e.target.closest('[data-finish]')?.dataset.finish;
    if (e.target.closest('[data-wk]')) return app.exit();
    if (f) {
      scene.setFinish(f);
      card.querySelectorAll('[data-finish]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.finish === f)));
      return;
    }
    const svg = e.target.closest('svg');
    if (!svg) return;
    const at = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM().inverse());
    if (!scene.walkTo([at.x + box.x, box.y - at.y], { face: true })) app.toast(L('Chỗ này không đứng được.', 'Nobody can stand there.'), 'info', 1800);
  });

  const typing = (e) => e.target.closest?.('input, select, textarea, [contenteditable], dialog');
  window.addEventListener('keydown', (e) => {
    if (!scene.inside || e.ctrlKey || e.metaKey || e.altKey || typing(e)) return;
    if (e.key === 'Escape') return app.exit();
    const k = KEYS[e.code];
    if (!k) return;
    if (k !== 'fast') e.preventDefault();
    app.onKey?.();
    scene.walkKey(k, true);
  });
  window.addEventListener('keyup', (e) => KEYS[e.code] && scene.walkKey(KEYS[e.code], false));
  window.addEventListener('blur', () => scene.held.clear());

  scene.controls.addEventListener('change', update);
  scene.onInside = (on) => {
    document.body.classList.toggle('inside', on);
    card.hidden = !on;
    if (on) {
      shown = null;
      update();
    }
    app.onInside?.(on);
  };
  return { update };
}
