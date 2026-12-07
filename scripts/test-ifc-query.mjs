// Offline check of the IFC Copilot extraction and question parser against the sample model.
import { readFileSync } from 'node:fs';
import * as W from 'web-ifc';
import { extractModel } from '../src/ifc/extract.js';
import { parseQuestion, runQuery, SUGGESTIONS } from '../src/ifc/query.js';

const api = new W.IfcAPI();
await api.Init();
const id = api.OpenModel(new Uint8Array(readFileSync('public/samples/demo-tower.ifc')));
const model = extractModel(api, id);
console.log('elements', model.elements.size, 'storeys', model.storeys.map((s) => `${s.number}:${s.name}`).join(' '));
const extra = ['Có bao nhiêu cửa phòng cháy?', 'Tường chịu lực tầng 2', 'Diện tích phòng máy chủ', 'Cửa sổ tầng 9', 'xin chào', 'Tổng diện tích sàn theo tầng', 'Cửa EI30 ở tầng 1'];
let fail = 0;
for (const q of [...SUGGESTIONS, ...extra]) {
  const p = parseQuestion(q, model);
  if (!p.ok) { console.log(`✗ ${q} -> ${p.reason}`); continue; }
  const r = runQuery(p, model);
  console.log(`✓ ${q}\n    [${p.chips.join(' | ')}]\n    ${r.answer}${r.table.rows.length && p.groupBy ? '\n    ' + r.table.rows.map((x) => x.join(':')).join('  ') : ''}`);
  if (!r.rows.length && !/9|chào/.test(q)) fail++;
}
if (fail) { console.error(`${fail} questions returned no rows`); process.exit(1); }
