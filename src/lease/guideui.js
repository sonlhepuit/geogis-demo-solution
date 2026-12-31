// Leasing Twin: being shown round. A guide walks through the unit, arrows on the floor lead on, eyes or third person.
import { arrowsFrom } from './guide.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// app: { L, esc, unit(), places(u) → [{ id, kind, p, look, name, icon, say }], hidden() }
export function createGuide({ scene, host, app }) {
  const { L, esc } = app;
  const bar = document.createElement('div');
  bar.className = 'overlay-card guide-bar';
  bar.hidden = true;
  host.append(bar);
  let run = 0; // changes whenever something else takes over
  let on = false; // the guide is walking
  let at = null; // id of the place one was taken to
  let list = [];
  let shownFor = null;

  const angle = (d) => Math.atan2(d[1], d[0]);
  const still = async (t) => {
    await wait(60);
    while (t === run && (scene.anims.has('cam') || scene.anims.has('walk'))) await wait(60);
    return t === run;
  };

  async function visit(x, t, { guided = false } = {}) {
    const u = app.unit();
    if (!u) return false;
    at = x.id;
    draw(x);
    scene.setArrows([]);
    if (!scene.inside) scene.insideView(u, x.look, x.p);
    else if (!scene.walkTo(x.p, { face: true, then: angle(x.look), pace: guided ? 2 : 2.8 })) scene.insideView(u, x.look, x.p);
    if (!(await still(t))) return false;
    scene.face(angle(x.look));
    if (!(await still(t))) return false;
    if (!guided) arrows();
    return true;
  }

  async function guide() {
    const u = app.unit();
    if (!u) return;
    list = app.places(u);
    const t = ++run;
    on = true;
    let eyes = false; // changed by the guide for a view, to be changed back
    if (!scene.inside) scene.third = true;
    for (const x of list) {
      if (eyes && scene.inside) {
        scene.setThird(true);
        eyes = false;
        if (!(await still(t))) return;
      }
      if (!(await visit(x, t, { guided: true }))) return;
      // a view is seen with one's own eyes
      if (['deck', 'side'].includes(x.kind) && scene.third) {
        await wait(500);
        if (t !== run) return;
        scene.setThird(false);
        eyes = true;
        draw(x);
        if (!(await still(t))) return;
      }
      const a = angle(x.look);
      for (const by of x.kind === 'door' ? [] : x.kind === 'fit' ? [0.35, 0] : [0.6, -0.6, 0]) {
        scene.face(a + by, 1500);
        if (!(await still(t))) return;
      }
      await wait(Math.max(900, x.say.length * 38 - (x.kind === 'door' ? 0 : 3200)));
      if (t !== run) return;
    }
    stop();
  }

  function stop() {
    if (!on) {
      run++;
      return;
    }
    run++;
    on = false;
    draw();
    arrows();
  }

  function go(id) {
    const x = list.find((y) => y.id === id);
    if (!x) return;
    on = false;
    return visit(x, ++run);
  }

  function arrows() {
    if (!scene.inside || on || app.hidden()) return scene.setArrows([]);
    const { p } = scene.here();
    scene.setArrows(arrowsFrom(scene.ground(), p, list, { reach: scene.third ? 1.2 : 3 }).map((a) => ({ ...a, name: list.find((x) => x.id === a.id).name })));
  }

  function draw(x = list.find((y) => y.id === at)) {
    const u = app.unit();
    bar.hidden = !u || app.hidden();
    if (bar.hidden) return;
    if (shownFor !== u.id) at = null;
    shownFor = u.id;
    if (!scene.inside && !on) {
      bar.innerHTML = `<div class="gb-row"><button type="button" class="btn btn-primary btn-sm" data-g="play">▶ ${L('Dẫn đi xem', 'Show me round')}</button><button type="button" class="btn btn-ghost btn-sm" data-g="eyes">👁 ${L('Vào xem', 'Walk in')}</button><button type="button" class="btn btn-ghost btn-sm" data-g="third">🧍 ${L('Góc thứ 3', 'Third person')}</button></div>`;
      return;
    }
    bar.innerHTML = `${x && at ? `<p class="gb-say" aria-live="polite"><b>${x.icon} ${esc(x.name)}</b> ${esc(x.say)}</p>` : ''}
      <div class="gb-row"><button type="button" class="btn btn-primary btn-sm" data-g="${on ? 'stop' : 'play'}">${on ? `⏸ ${L('Dừng', 'Pause')}` : `▶ ${L('Dẫn đi xem', 'Show me round')}`}</button>
      <div class="seg" role="group" aria-label="${L('Góc nhìn', 'Point of view')}"><button type="button" data-g="eyes" aria-pressed="${!scene.third}">👁 ${L('Mắt mình', 'My eyes')}</button><button type="button" data-g="third" aria-pressed="${scene.third}">🧍 ${L('Góc thứ 3', 'Third person')}</button></div></div>
      <div class="gb-places">${list.map((y) => `<button type="button" data-place="${esc(y.id)}" aria-pressed="${y.id === at}">${y.icon} ${esc(y.name)}</button>`).join('')}</div>`;
    const cur = bar.querySelector('.gb-places [aria-pressed=true]');
    if (cur) cur.parentElement.scrollLeft = cur.offsetLeft - cur.parentElement.clientWidth / 2 + cur.offsetWidth / 2;
  }

  bar.addEventListener('click', async (e) => {
    const g = e.target.closest('[data-g]')?.dataset.g;
    const pl = e.target.closest('[data-place]')?.dataset.place;
    if (!g && !pl) return;
    app.onUse?.();
    if (pl) return go(pl);
    if (g === 'play') return guide();
    if (g === 'stop') return stop();
    const third = g === 'third';
    if (!scene.inside) {
      list = app.places(app.unit());
      scene.third = third;
      return go((list.find((x) => x.kind !== 'door') || list[0])?.id);
    }
    if (scene.third === third) return;
    stop();
    const t = ++run;
    scene.setArrows([]);
    scene.setThird(third);
    draw();
    if (await still(t)) arrows();
  });
  scene.onArrow = go;
  // the visitor walked or turned by hand: what the caption says no longer holds
  scene.onSettled = () => {
    if (on || !scene.inside) return;
    arrows();
  };

  return {
    stop() {
      stop();
    },
    // someone took hold of the view
    interrupt() {
      if (on) stop();
      else run++;
    },
    refresh() {
      const u = app.unit();
      if (on && shownFor !== u?.id) stop();
      if (u && !app.hidden()) list = app.places(u);
      draw();
      if (!on && !scene.anims.has('cam') && !scene.anims.has('walk')) arrows();
    },
    get running() {
      return on;
    },
  };
}
