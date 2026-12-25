// Leasing Twin: the visitor's own buildings. Everything built from an upload is saved in this browser, can be
// renamed, given more floors or other drawings for some floors, and written to one file for another computer.
import { library, packBuilding, unpackBuilding, packPlan, unpackPlan, shareData, alignPlan, stack, assignFloors, resizeFloors, floorRange, nextKey, MAX_FLOORS } from './library.js';
import { createStore, dropStore } from './store.js';

const FILE = /\.(json|leasing)$/i;
export const isBuildingFile = (name) => FILE.test(name);
const range = (a, b) => (a === b ? `tầng ${a}` : `tầng ${a}–${b}`);

// app: { state, registry, make(spec), show(building, id, floor), open(id), toast, esc, fmt, download, render(), home }
export function createBuildings(app) {
  const { state, registry, toast, esc, fmt } = app;
  let infos = [];
  let warned = false;

  const mine = (id = state.bid) => infos.some((x) => x.id === id);
  const plansOf = (b) => Object.fromEntries(Object.entries(b.plans).filter(([k]) => !k.includes('@')));
  const areaOf = (b) => [...b.units.values()].reduce((s, u) => s + u.area, 0);
  const fromRecord = (rec) => {
    const { name, plans, floors } = unpackBuilding(rec);
    return app.make({ name, plans, floors, sample: false });
  };
  function register(id, name, building) {
    let r = registry.find((x) => x.id === id);
    if (!r) registry.push((r = { id, make: async () => fromRecord(await library.get(id)) }));
    r.name = `${name} (tải lên)`;
    if (building) r.building = building;
  }
  const fresh = (base) => {
    let id = base;
    for (let i = 2; mine(id); i++) id = `${base} (${i})`;
    return id;
  };
  const idFor = (name) => `up:${name.replace(/[<>"`]/g, '').slice(0, 100)}`;

  async function save(b, id) {
    const rec = packBuilding({ id, b });
    const info = { id, name: b.name, saved: rec.saved, floors: b.floors.length, area: areaOf(b) };
    infos = [info, ...infos.filter((x) => x.id !== id)];
    register(id, b.name, b);
    try {
      await library.put(rec, info);
    } catch (err) {
      console.warn('building not saved', err);
      if (!warned) toast('Trình duyệt này không cho lưu nên tòa nhà sẽ mất khi đóng trang. Hãy xuất ra file để giữ lại.', 'warn', 7000);
      warned = true;
    }
  }

  // the next drawing goes to these floors of the open building instead of becoming a new one
  const target = () => (state.addTo?.id === state.bid && mine() ? state.addTo : null);

  const idsOn = (n, b = state.building) => [...[...b.units.values()].filter((u) => u.floor === n).map((u) => u.id), ...[...b.gone].filter(([, g]) => g.floor === n).map(([id]) => id)];
  // Another drawing for these floors, or taking them away, throws away what was entered there: ask first.
  function mayForget(floors, what) {
    const sum = { units: 0, split: 0, layouts: 0 };
    const hit = floors.filter((n) => {
      const d = state.store.floorData(n, idsOn(n));
      sum.units += d.units;
      sum.split += d.split ? 1 : 0;
      sum.layouts += d.layouts;
      return d.units || d.split || d.layouts;
    });
    if (!hit.length) return true;
    const list = [sum.units && `${sum.units} ô đã nhập giá, trạng thái hoặc hợp đồng`, sum.split && `${sum.split} tầng đã chia hoặc gộp ô`, sum.layouts && `${sum.layouts} bố trí nội thất đã lưu`].filter(Boolean);
    return confirm(`${what} sẽ xóa dữ liệu đã nhập ở tầng ${hit.join(', ')}:\n\n- ${list.join('\n- ')}\n\nKhông lấy lại được, trừ khi đã xuất tòa nhà ra file. Tiếp tục?`);
  }

  // New plans or floors for the open building. Floors that got another drawing start afresh, the others keep their data.
  function reshape({ plans = plansOf(state.building), floors = state.building.floors, name = state.building.name }, goTo = null) {
    const b = state.building;
    const now = new Map(floors.map((f) => [f.n, f.base ?? f.key]));
    const reset = new Set(b.floors.filter((f) => now.get(f.n) !== f.base).map((f) => f.n));
    for (const n of reset) state.store.forgetFloor(n, idsOn(n, b));
    const nb = app.make({ name, plans, floors, sample: false, keep: new Map([...b.units].filter(([, u]) => !reset.has(u.floor))) });
    save(nb, state.bid);
    app.show(nb, state.bid, goTo);
  }

  // A plan read from a file or a picture. `again`: the same upload was read before with other settings.
  // Returns the key of the plan in the building.
  function build(raw, name, nFloors, { sample = false, again = null } = {}) {
    const plan = unpackPlan(packPlan(raw)); // exactly what a reload brings back
    const b = state.building;
    const to = target();
    if (to) {
      const plans = plansOf(b);
      const key = nextKey(plans);
      const fit = alignPlan(plan, Object.values(plans)[0]);
      state.addTo = null;
      reshape({ plans: { ...plans, [key]: fit.plan }, floors: assignFloors(b.floors, to.from, to.to, key) }, to.from);
      toast(fit.columns ? `Đã dùng bản vẽ mới cho ${range(to.from, to.to)}, khớp theo ${fit.columns} cột.` : `Đã dùng bản vẽ mới cho ${range(to.from, to.to)}. Không đủ cột trùng nhau nên hai mặt bằng được canh theo tâm sàn, hãy nhìn lại vị trí.`, fit.columns ? 'ok' : 'warn', 6500);
      return key;
    }
    if (again?.id === state.bid && mine() && b.plans[again.key]) {
      const plans = plansOf(b);
      const [first] = Object.keys(plans);
      const alone = Object.keys(plans).length === 1;
      plans[again.key] = again.key === first ? plan : alignPlan(plan, plans[first]).plan;
      let floors = alone ? resizeFloors(b.floors, nFloors) : b.floors;
      if (!mayForget(b.floors.filter((f) => f.n > floors.length).map((f) => f.n), `Bớt còn ${floors.length} tầng`)) floors = b.floors;
      reshape({ plans, floors }, b.floors.find((f) => f.base === again.key)?.n);
      return again.key;
    }
    const base = idFor(name);
    const id = sample ? base : fresh(base);
    const n = Math.max(1, Math.min(MAX_FLOORS, Math.round(nFloors) || 1));
    const nb = app.make({ name: name.replace(/\.(dxf|pdf|jpe?g|png|webp|heic|heif|bmp|gif)$/i, '').slice(0, 80), plans: { U: plan }, floors: stack(Array.from({ length: n }, () => ({ key: 'U' }))), sample: false });
    save(nb, id);
    app.show(nb, id, 1);
    return 'U';
  }

  async function exportFile(id) {
    try {
      const rec = await library.get(id);
      const text = JSON.stringify({ ...rec, saved: Date.now(), data: shareData(createStore(id).dump()) });
      const safe = rec.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'toa-nha';
      app.download(text, `${safe}.leasing.json`, 'application/json');
      toast(`Đã xuất file (${fmt(text.length / 1048576, 1)} MB): bản vẽ, giá, hợp đồng, bố trí. Danh sách khách và thương vụ không nằm trong file.`, 'ok', 6500);
    } catch (err) {
      console.error(err);
      toast('Không xuất được file này.', 'error');
    }
  }

  async function openFile(file) {
    let rec;
    try {
      rec = unpackBuilding(JSON.parse(await file.text()));
    } catch (err) {
      return toast(err instanceof SyntaxError ? 'File này không đọc được, có thể tải về chưa trọn.' : err.message, 'error', 6000);
    }
    let id = rec.id;
    if (mine(id) && !confirm(`Trên máy này đã có tòa “${infos.find((x) => x.id === id).name}”.\n\nOK: thay bằng bản trong file.\nCancel: giữ cả hai.`)) id = fresh(id);
    const b = app.make({ name: rec.name, plans: rec.plans, floors: rec.floors, sample: false });
    if (rec.data) createStore(id).load(rec.data);
    await save(b, id);
    app.show(b, id);
    toast(`Đã mở “${rec.name}”: ${b.floors.length} tầng, ${b.units.size} ô.`, 'ok', 4500);
  }

  async function remove(id) {
    const x = infos.find((i) => i.id === id);
    if (!x || !confirm(`Xóa “${x.name}” khỏi trình duyệt này, kể cả giá, hợp đồng và khách đã nhập?\n\nKhông lấy lại được, trừ khi đã xuất ra file.`)) return;
    infos = infos.filter((i) => i !== x);
    registry.splice(registry.findIndex((r) => r.id === id), 1);
    dropStore(id);
    if (state.bid === id) await app.open(app.home);
    await library.remove(id).catch((err) => console.warn(err));
    app.render();
    toast(`Đã xóa “${x.name}”.`, 'info');
  }

  // ---------------------------------------------------------------- cards
  const when = (ts) => new Date(ts).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const listCard = () => `
    <div class="block card-s" id="mine">
      <div class="row between wrap gap-s"><b>Tòa nhà của bạn</b><label class="btn btn-ghost btn-sm" style="display:inline-flex">📥 Mở file tòa nhà<input type="file" id="mine-file" accept=".json,application/json" hidden></label></div>
      ${
        infos.length
          ? `<div class="mine-list">${infos
              .map(
                (x) => `<div class="mine-row${x.id === state.bid ? ' on' : ''}" data-id="${esc(x.id)}">
          <button type="button" class="mine-open" data-mine="open"><b>${esc(x.name)}</b><span>${x.floors} tầng · ${fmt(x.area)} m² · ${x.id === state.bid ? 'đang mở' : `lưu ${when(x.saved)}`}</span></button>
          <button type="button" class="btn btn-ghost btn-sm" data-mine="export" title="Xuất ra một file để mở trên máy khác">⬇ Xuất file</button>
          <button type="button" class="btn btn-ghost btn-sm" data-mine="remove" aria-label="Xóa ${esc(x.name)}" title="Xóa khỏi trình duyệt này">🗑</button></div>`,
              )
              .join('')}</div>`
          : ''
      }
      <p class="small muted" style="margin:8px 0 0">${infos.length ? 'Tự lưu trên trình duyệt này. Muốn mở ở máy khác, xuất ra file rồi mở lại ở đó.' : 'Chưa có tòa nào. Tòa nhà dựng từ ảnh hoặc bản vẽ sẽ tự lưu ở đây, mở lại lúc nào cũng được.'}</p>
    </div>`;
  const floorsCard = () => {
    if (!mine()) return '';
    const b = state.building;
    const plans = Object.keys(plansOf(b));
    const n = b.floors.length;
    return `
    <div class="block card-s" id="mine-floors">
      <b>Các tầng của tòa này</b>
      <div class="form-grid" style="margin-top:8px"><label class="small">Tên tòa nhà<input id="mine-name" maxlength="80" value="${esc(b.name)}"></label><label class="small">Số tầng<input id="mine-n" type="number" min="1" max="${MAX_FLOORS}" value="${n}"></label></div>
      <table class="kv" style="margin-top:6px">${plans
        .map((k) => {
          const p = b.plans[k];
          const on = floorRange(b.floors, k);
          return `<tr><td><b>Kiểu ${k}</b></td><td>${on ? `tầng ${on}` : 'chưa dùng'} · ${p.areas.length} ô · ${fmt(p.areas.reduce((s, a) => s + a.area, 0))} m²${on || plans.length < 2 ? '' : ` <button type="button" class="link-btn" data-drop="${k}">bỏ</button>`}</td></tr>`;
        })
        .join('')}</table>
      <div class="mine-assign small">Tầng <input id="as-from" type="number" min="1" max="${MAX_FLOORS}" value="1" aria-label="Từ tầng"> đến <input id="as-to" type="number" min="1" max="${MAX_FLOORS}" value="1" aria-label="Đến tầng"> dùng
        <select id="as-key" aria-label="Bản vẽ"><option value="">bản vẽ khác…</option>${plans.map((k) => `<option value="${k}">kiểu ${k}</option>`).join('')}</select>
        <button type="button" class="btn btn-primary btn-sm" id="as-go">Áp dụng</button></div>
      <p class="small muted" style="margin:6px 0 0">Tầng trệt hay tầng thương mại khác mặt bằng thì nạp thêm bản vẽ cho riêng các tầng đó. Máy tự khớp hai bản vẽ theo hàng cột.</p>
    </div>`;
  };
  const banner = () => {
    const t = target();
    return t ? `<div class="notice block mine-target" id="mine-target"><span>Chọn ảnh hoặc bản vẽ bên dưới cho <b>${range(t.from, t.to)}</b> của “${esc(state.building.name)}”.</span><button type="button" class="btn btn-ghost btn-sm" data-mine-stop>Thôi</button></div>` : '';
  };

  function wire(host) {
    host.querySelector('#mine-file').onchange = (e) => {
      const f = e.target.files[0];
      e.target.value = '';
      if (f) openFile(f);
    };
    host.querySelector('#mine').addEventListener('click', (e) => {
      const act = e.target.closest('[data-mine]')?.dataset.mine;
      const id = e.target.closest('[data-id]')?.dataset.id;
      if (act === 'open' && id !== state.bid) app.open(id);
      if (act === 'export') exportFile(id);
      if (act === 'remove') remove(id);
    });
    host.querySelector('[data-mine-stop]')?.addEventListener('click', () => {
      state.addTo = null;
      app.render();
    });
    const box = host.querySelector('#mine-floors');
    if (!box) return;
    const num = (id) => Number(box.querySelector(id).value);
    box.querySelector('#mine-name').onchange = (e) => {
      const name = e.target.value.replace(/[<>"`]/g, '').trim().slice(0, 80);
      if (!name) return (e.target.value = state.building.name);
      state.building.name = name;
      save(state.building, state.bid);
      app.render();
    };
    box.querySelector('#mine-n').onchange = (e) => {
      const floors = resizeFloors(state.building.floors, Number(e.target.value));
      const had = state.building.floors;
      const gone = had.filter((f) => f.n > floors.length).map((f) => f.n);
      if (gone.length && !mayForget(gone, `Bớt còn ${floors.length} tầng`)) return (e.target.value = had.length);
      if (floors.length !== had.length) reshape({ floors });
    };
    for (const x of box.querySelectorAll('input[type=number]')) x.onfocus = () => setTimeout(() => x.select()); // typing replaces the number
    box.querySelector('#as-from').onchange = () => {
      if (num('#as-to') < num('#as-from')) box.querySelector('#as-to').value = num('#as-from');
    };
    box.querySelector('#as-go').onclick = () => {
      const [from, to] = [num('#as-from'), num('#as-to')].sort((a, b) => a - b);
      const top = state.building.floors.length;
      if (![from, to].every((x) => Number.isInteger(x) && x >= 1 && x <= MAX_FLOORS)) return toast(`Số tầng phải từ 1 đến ${MAX_FLOORS}.`, 'warn');
      if (to > top && !confirm(`Tòa này đang có ${top} tầng. Thêm lên ${to} tầng?`)) return;
      const key = box.querySelector('#as-key').value;
      const changed = state.building.floors.filter((f) => f.n >= from && f.n <= to && f.base !== key).map((f) => f.n);
      if (!mayForget(changed, 'Đổi bản vẽ')) return;
      if (key) return reshape({ floors: assignFloors(state.building.floors, from, to, key) }, from);
      state.addTo = { id: state.bid, from, to };
      app.render();
      document.getElementById('mine-target')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    };
    box.querySelectorAll('[data-drop]').forEach((x) => (x.onclick = () => reshape({ plans: Object.fromEntries(Object.entries(plansOf(state.building)).filter(([k]) => k !== x.dataset.drop)) })));
  }

  return {
    mine,
    build,
    save,
    openFile,
    target,
    targetText: () => (target() ? range(target().from, target().to) : null),
    cards: { list: listCard, floors: floorsCard, banner },
    wire,
    // buildings saved on earlier visits
    async start() {
      try {
        infos = [...infos, ...(await library.list()).filter((x) => !mine(x.id))];
      } catch (err) {
        console.warn('saved buildings unavailable', err);
      }
      infos.forEach((x) => register(x.id, x.name));
    },
  };
}
