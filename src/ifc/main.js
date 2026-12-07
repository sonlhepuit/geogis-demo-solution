import '../shared/styles.css';
import * as W from 'web-ifc';
import wasmUrl from 'web-ifc/web-ifc.wasm?url';
import { mountChrome, lockedButton, packagePanelHTML, wireTabs, toast, downloadBlob, esc, fmt } from '../shared/layout.js';
import { extractModel, CATEGORIES } from './extract.js';
import { parseQuestion, runQuery, SUGGESTIONS } from './query.js';
import { Viewer } from './viewer.js';

mountChrome({ active: 'ifc' });
const showTab = wireTabs(document.querySelector('.side'));
document.getElementById('collapse').addEventListener('click', () => document.getElementById('app').classList.toggle('side-collapsed'));

const MAX_MB = 60;
const SAMPLE_URL = new URL('../../samples/demo-tower.ifc', location.href).href;
const $ = (id) => document.getElementById(id);
const viewer = new Viewer($('viewer'));
let api;
let modelID = null;
let model = null;
let modelName = '';
let levelMode = 'all';

const setLoading = (text) => {
  $('loading').hidden = !text;
  if (text) $('loading-text').textContent = text;
};

async function init() {
  api = new W.IfcAPI();
  await api.Init((path) => (path.endsWith('.wasm') ? wasmUrl : path), true);
  await loadFromUrl(SAMPLE_URL, 'demo-tower.ifc (mẫu tổng hợp)');
}

async function loadFromUrl(url, name) {
  setLoading('Đang tải mô hình mẫu…');
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  await loadBytes(new Uint8Array(await res.arrayBuffer()), name);
}

async function loadBytes(bytes, name) {
  setLoading('Đang đọc IFC và dựng hình học…');
  await new Promise((r) => setTimeout(r, 30)); // let the overlay paint
  if (modelID !== null) api.CloseModel(modelID);
  viewer.clear();
  modelID = api.OpenModel(bytes, { COORDINATE_TO_ORIGIN: true });
  const t0 = performance.now();
  const add = (mesh, isSpace) => {
    const geoms = mesh.geometries;
    for (let i = 0; i < geoms.size(); i++) {
      const pg = geoms.get(i);
      if (pg.geomType !== undefined && pg.geomType !== 0) continue;
      const g = api.GetGeometry(modelID, pg.geometryExpressID);
      const v = api.GetVertexArray(g.GetVertexData(), g.GetVertexDataSize());
      const idx = api.GetIndexArray(g.GetIndexData(), g.GetIndexDataSize());
      const m = pg.flatTransformation;
      const n = v.length / 6;
      const pos = new Float32Array(n * 3);
      const nor = new Float32Array(n * 3);
      for (let k = 0; k < n; k++) {
        const x = v[k * 6], y = v[k * 6 + 1], z = v[k * 6 + 2];
        const nx = v[k * 6 + 3], ny = v[k * 6 + 4], nz = v[k * 6 + 5];
        pos[k * 3] = m[0] * x + m[4] * y + m[8] * z + m[12];
        pos[k * 3 + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
        pos[k * 3 + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
        nor[k * 3] = m[0] * nx + m[4] * ny + m[8] * nz;
        nor[k * 3 + 1] = m[1] * nx + m[5] * ny + m[9] * nz;
        nor[k * 3 + 2] = m[2] * nx + m[6] * ny + m[10] * nz;
      }
      viewer.addMesh(mesh.expressID, pos, nor, new Uint32Array(idx), pg.color, isSpace);
      g.delete();
    }
  };
  api.StreamAllMeshes(modelID, (mesh) => add(mesh, false));
  try {
    api.StreamAllMeshesWithTypes(modelID, [W.IFCSPACE], (mesh) => add(mesh, true));
  } catch {
    /* some files have no spaces */
  }
  setLoading('Đang đọc thuộc tính và khối lượng…');
  await new Promise((r) => setTimeout(r, 30));
  model = extractModel(api, modelID);
  modelName = name;
  const secs = ((performance.now() - t0) / 1000).toFixed(1);
  const counts = {};
  for (const e of model.elements.values()) counts[e.category] = (counts[e.category] || 0) + 1;
  $('model-info').innerHTML = `<b>${esc(name)}</b> · ${fmt(model.elements.size)} cấu kiện, ${model.storeys.length} tầng · đọc trong ${secs}s<br>${Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([c, n]) => `${n} ${CATEGORIES[c].vi}`)
    .join(' · ')}`;
  $('level-filter').innerHTML = `<option value="all">Tất cả tầng</option>${model.storeys
    .map((s) => `<option value="upto:${s.id}">Đến ${esc(s.name)}</option><option value="only:${s.id}">Chỉ ${esc(s.name)}</option>`)
    .join('')}`;
  levelMode = 'all';
  applyLevelFilter();
  viewer.setHighlight([]);
  viewer.fit();
  $('chat').innerHTML = '';
  $('hl-count').textContent = '';
  setLoading(null);
}

// ---------- level filter ----------
function applyLevelFilter() {
  const order = (id) => model.storeys.findIndex((s) => s.id === id);
  if (levelMode === 'all') viewer.visibleFilter = () => true;
  else {
    const [kind, sid] = levelMode.split(':');
    const limit = order(Number(sid));
    viewer.visibleFilter = (id) => {
      const el = model.elements.get(id);
      if (!el || el.storeyId === null) return kind === 'upto';
      const o = order(el.storeyId);
      return kind === 'only' ? o === limit : o <= limit;
    };
  }
  viewer.refresh();
}
$('level-filter').addEventListener('change', (e) => {
  levelMode = e.target.value;
  applyLevelFilter();
});
$('show-spaces').addEventListener('change', (e) => {
  viewer.showSpaces = e.target.checked;
  viewer.refresh();
});
$('clear-hl').addEventListener('click', () => {
  viewer.setHighlight([]);
  viewer.select(null);
  $('hl-count').textContent = '';
});
$('fit').addEventListener('click', () => viewer.fit());

// ---------- picking / properties ----------
viewer.onPick = (id) => {
  viewer.select(id);
  if (id !== null) {
    showProps(id);
    showTab('props');
  }
};

function showProps(id) {
  const el = model.elements.get(id);
  if (!el) {
    $('props').innerHTML = '<p class="muted">Không có dữ liệu thuộc tính cho đối tượng này.</p>';
    return;
  }
  const storey = model.storeys.find((s) => s.id === el.storeyId);
  const row = (k, v) => `<tr><td>${esc(k)}</td><td>${esc(typeof v === 'boolean' ? (v ? 'Có' : 'Không') : typeof v === 'number' ? fmt(v, 3) : v === '' ? '—' : v)}</td></tr>`;
  $('props').innerHTML = `
    <h3 style="margin-bottom:2px">${esc(el.longName || el.name)}</h3>
    <div class="small muted">${esc(el.ifcType)} · ${esc(storey?.name || 'không gắn tầng')}</div>
    <table class="data-table props-table" style="margin-top:8px">
      ${row('GlobalId', el.globalId)}${row('Express ID', String(el.id))}${el.objectType ? row('Kiểu', el.objectType) : ''}
    </table>
    ${Object.entries(el.props)
      .map(([name, bag]) => `<div class="pset-name">${esc(name)}</div><table class="data-table props-table">${Object.entries(bag).map(([k, v]) => row(k, v)).join('')}</table>`)
      .join('')}
    <div class="row gap-s" style="margin-top:12px"><button class="btn btn-ghost btn-sm" id="zoom-el">Phóng tới</button></div>`;
  $('zoom-el').onclick = () => viewer.fit([id]);
}

// ---------- chat ----------
$('suggestions').innerHTML = SUGGESTIONS.map((s) => `<button class="chip" type="button">${esc(s)}</button>`).join('');
$('suggestions').addEventListener('click', (e) => {
  const b = e.target.closest('.chip');
  if (b) ask(b.textContent);
});
$('ask').addEventListener('submit', (e) => {
  e.preventDefault();
  const q = $('question').value.trim();
  if (q) ask(q);
  $('question').value = '';
});

const md = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
let resultSeq = 0;
const results = new Map();

function ask(q) {
  if (!model) return;
  const chat = $('chat');
  chat.insertAdjacentHTML('beforeend', `<div class="msg-q">${esc(q)}</div>`);
  const p = parseQuestion(q, model);
  const box = document.createElement('div');
  box.className = 'msg-a';
  if (!p.ok) {
    const vi = p.lang === 'vi';
    box.innerHTML =
      p.reason === 'storey'
        ? `<p style="margin:0">${vi ? `Mô hình chỉ có ${model.storeys.length} tầng, không có tầng ${p.missing}.` : `The model has ${model.storeys.length} levels; level ${p.missing} does not exist.`}</p>`
        : `<p style="margin:0 0 8px">${vi ? 'Bản demo chưa hiểu câu hỏi này. Hãy thử nêu loại cấu kiện (tường, cửa, cột, sàn, phòng…), tầng hoặc thuộc tính (chống cháy, chịu lực, ngoài nhà…).' : 'The demo could not understand this question. Try naming an element type (walls, doors, columns, slabs, rooms…), a level or a property.'}</p>`;
    if (p.reason !== 'storey') box.append(lockedButton(vi ? 'Hỏi tự do bằng LLM (chạy on-premise được)' : 'Free-form questions with an LLM', { solution: 'ifc', feature: `Câu hỏi tự do bằng LLM, ví dụ: “${q}”` }));
    chat.append(box);
    scrollChat();
    return;
  }
  const r = runQuery(p, model);
  const id = ++resultSeq;
  results.set(id, { p, r, q });
  const t = r.table;
  box.innerHTML = `
    <div>${md(r.answer)}</div>
    <div class="chips">${p.chips.map((c) => `<span class="chip">${esc(c)}</span>`).join('')}</div>
    ${
      t.rows.length
        ? `<div class="table-wrap"><table class="data-table"><thead><tr>${t.columns
            .map((c, i) => `<th class="${t.numeric[i] ? 'num' : ''}">${esc(c)}</th>`)
            .join('')}</tr></thead><tbody>${t.rows
            .map((row, ri) => `<tr class="clickable" data-res="${id}" data-row="${ri}">${row.map((c, i) => `<td class="${t.numeric[i] ? 'num' : ''}">${esc(c)}</td>`).join('')}</tr>`)
            .join('')}</tbody></table></div>${t.rowIds && r.rows.length > t.rows.length ? `<div class="small muted">Hiển thị ${t.rows.length}/${r.rows.length} dòng.</div>` : ''}`
        : ''
    }
    <div class="row gap-s wrap">
      ${r.rows.length ? `<button class="btn btn-ghost btn-sm" data-hl="${id}">Tô sáng ${r.rows.length} cấu kiện</button><button class="btn btn-ghost btn-sm" data-csv="${id}">Xuất CSV</button>` : ''}
    </div>`;
  chat.append(box);
  scrollChat();
  if (r.rows.length) highlight(id);
}

function highlight(id) {
  const { p, r } = results.get(id);
  viewer.setHighlight(r.ids);
  viewer.select(null);
  $('hl-count').textContent = `${r.ids.length} cấu kiện được tô sáng`;
  if (p.storeyIds?.length === 1 && model.storeys.findIndex((s) => s.id === p.storeyIds[0]) < model.storeys.length - 1) {
    // reveal the storey by hiding the ones above it
    levelMode = `upto:${p.storeyIds[0]}`;
    $('level-filter').value = levelMode;
    applyLevelFilter();
  }
}

function scrollChat() {
  const s = $('chat-scroll');
  s.scrollTop = s.scrollHeight;
}

$('chat').addEventListener('click', (e) => {
  const hl = e.target.closest('[data-hl]');
  const csv = e.target.closest('[data-csv]');
  const tr = e.target.closest('tr[data-res]');
  if (hl) highlight(Number(hl.dataset.hl));
  else if (csv) exportCsv(Number(csv.dataset.csv));
  else if (tr) {
    const { r } = results.get(Number(tr.dataset.res));
    const ri = Number(tr.dataset.row);
    if (r.table.rowIds) {
      const id = r.table.rowIds[ri];
      viewer.setHighlight(r.ids);
      viewer.select(id);
      viewer.fit([id]);
      showProps(id);
    } else if (r.table.groupIds) {
      viewer.setHighlight(r.table.groupIds[ri]);
      $('hl-count').textContent = `${r.table.groupIds[ri].length} cấu kiện được tô sáng`;
    }
  }
});

function exportCsv(id) {
  const { r, q } = results.get(id);
  const storeyName = (sid) => model.storeys.find((s) => s.id === sid)?.name ?? '';
  const qtyKeys = [...new Set(r.rows.flatMap((e) => Object.keys(e.qty)))].sort();
  const head = ['GlobalId', 'Name', 'IfcType', 'Storey', 'FireRating', 'IsExternal', 'LoadBearing', 'Status', ...qtyKeys];
  const cell = (v) => {
    const s = v === undefined || v === null ? '' : String(v);
    return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [
    `# ${q}`,
    head.join(','),
    ...r.rows.map((e) =>
      [e.globalId, e.longName || e.name, e.ifcType, storeyName(e.storeyId), e.flat.firerating, e.flat.isexternal, e.flat.loadbearing, e.flat.status, ...qtyKeys.map((k) => e.qty[k])]
        .map(cell)
        .join(','),
    ),
  ];
  downloadBlob(`﻿${lines.join('\n')}`, `ifc-copilot-${id}.csv`, 'text/csv;charset=utf-8');
  toast('Đã xuất CSV (mở được bằng Excel).', 'ok');
}

// ---------- own file ----------
const drop = $('drop');
$('file').addEventListener('change', (e) => e.target.files[0] && openFile(e.target.files[0]));
['dragenter', 'dragover'].forEach((ev) =>
  drop.addEventListener(ev, (e) => {
    e.preventDefault();
    drop.classList.add('over');
  }),
);
['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, () => drop.classList.remove('over')));
drop.addEventListener('drop', (e) => {
  e.preventDefault();
  const f = e.dataTransfer.files[0];
  if (f) openFile(f);
});
$('reload-sample').addEventListener('click', () => loadFromUrl(SAMPLE_URL, 'demo-tower.ifc (mẫu tổng hợp)').then(() => showTab('chat')));

async function openFile(file) {
  if (!/\.ifc$/i.test(file.name)) {
    toast('Vui lòng chọn file .ifc', 'warn');
    return;
  }
  if (file.size > MAX_MB * 1024 * 1024) {
    toast(`File ${fmt(file.size / 1048576, 0)} MB vượt giới hạn ${MAX_MB} MB của bản demo.`, 'warn', 5000);
    $('file-locked').prepend(lockedButton(`Mô hình lớn ${fmt(file.size / 1048576, 0)} MB: xử lý qua streaming`, { solution: 'ifc', tier: 'enterprise' }));
    return;
  }
  try {
    await loadBytes(new Uint8Array(await file.arrayBuffer()), file.name);
    showTab('chat');
    toast('Đã mở mô hình. Hãy thử một câu hỏi mẫu.', 'ok');
  } catch (err) {
    console.error(err);
    setLoading(null);
    toast('Không đọc được file này. Bản PoC hỗ trợ thêm nhiều biến thể IFC.', 'error', 5000);
  }
}

$('file-locked').append(
  Object.assign(document.createElement('h3'), { className: 'small muted', textContent: 'CÓ TRONG PoC / TRIỂN KHAI', style: 'margin:0 0 4px' }),
  lockedButton('Bóc khối lượng theo mẫu BOQ / định mức của bạn', { solution: 'ifc' }),
  lockedButton('Kiểm tra mô hình theo yêu cầu thông tin (IDS)', { solution: 'ifc' }),
  lockedButton('So sánh hai phiên bản mô hình', { solution: 'ifc', tier: 'enterprise' }),
  lockedButton('Kết nối CDE (ACC, Trimble Connect, SharePoint…)', { solution: 'ifc', tier: 'enterprise' }),
);
$('pkg').innerHTML = packagePanelHTML('ifc');

init().catch((err) => {
  console.error(err);
  setLoading('Không khởi tạo được bộ đọc IFC. Trình duyệt cần hỗ trợ WebAssembly và WebGL.');
});
