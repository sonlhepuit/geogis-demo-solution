// Offline checks for the Leasing Twin vector-PDF import (src/lease/pdfimport.js): the simulated sheet
// public/samples/mat-bang-tang-7-mo-phong.pdf (A1, 1:100, one PDF layer per CAD layer) must give the same
// plan as the DXF it was exported from.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { layerSummary, recognizePlan, analyzeUnit } from '../src/lease/plan.js';
import { pdfToDoc, symbolizeOpenings } from '../src/lease/pdfimport.js';

const data = readFileSync(new URL('../public/samples/mat-bang-tang-7-mo-phong.pdf', import.meta.url));
const { doc, info } = await pdfToDoc(pdfjs, data, { ratio: 100 });
assert.equal(info.pages, 1);
assert.ok(info.ocg, 'PDF layers (optional content) read');
assert.ok(info.textLayers, 'text matched to its PDF layer');
assert.ok(Math.abs(info.paperMm[0] - 841) < 1 && Math.abs(info.paperMm[1] - 594) < 1, `A1 sheet ${info.paperMm}`);
for (const l of ['TUONG-220', 'TUONG-110', 'Vách kính', 'CUA', 'CUA SO', 'COT', 'O THUE', 'TEN O THUE', 'KHUNG TEN']) assert.ok(info.layers.includes(l), `layer ${l}`);

const layers = layerSummary(doc);
const mapping = Object.fromEntries(layers.map((l) => [l.name, l.kind]));
assert.equal(mapping['TUONG-220'], 'wall');
assert.equal(mapping['Vách kính'], 'wall', 'UTF-16 layer name');
assert.equal(mapping.CUA, 'door');
assert.equal(mapping['CUA SO'], 'window');
assert.equal(mapping.COT, 'column');
assert.equal(mapping['O THUE'], 'area');
assert.equal(layers.find((l) => l.name === 'COT').POLY, 16, 'hatch fill under each column outline is merged');

const sym = symbolizeOpenings(doc, mapping);
assert.equal(sym.symbols, 37, 'one symbol per door / window');
const plan = recognizePlan(sym, mapping);
assert.equal(plan.scale, 0.001);
assert.ok(Math.abs(plan.deskew - 12) < 0.1, `deskew ${plan.deskew}`);
assert.equal(plan.stats.doors, 7);
assert.equal(plan.stats.windows, 30);
assert.equal(plan.stats.columns, 16);
assert.equal(plan.stats.singles, 3, 'glass partition lines');
assert.ok(plan.openings.every((o) => o.hosted), 'every opening sits on a wall');
assert.ok(plan.openings.filter((o) => o.kind === 'door').every((o) => o.swing), 'doors keep their swing side');
const widths = plan.openings.filter((o) => o.kind === 'door').map((o) => +o.w.toFixed(2)).sort();
assert.deepEqual(widths, [0.9, 0.9, 1.4, 1.4, 1.4, 1.4, 1.4]);
assert.deepEqual(plan.areas.map((a) => a.name).sort(), ['VP-701', 'VP-702', 'VP-703', 'VP-704', 'VP-705', 'VP-706']);
assert.ok(Math.abs(plan.bbox.maxX - plan.bbox.minX - 48) < 0.1 && Math.abs(plan.bbox.maxY - plan.bbox.minY - 34) < 0.1, 'deskewed footprint 48 x 34');
assert.ok(!plan.footprint.leaked && plan.footprint.area > 1150 && plan.footprint.area < 1300, `L footprint ${plan.footprint.area}`);
for (const a of plan.areas) assert.equal(analyzeUnit(plan, a).doors, 1, `${a.name} entrance`);
assert.ok(!plan.northFound, 'north arrow is plain geometry in a PDF: entered by hand');

// a different drawing scale entered by the user scales everything
const half = await pdfToDoc(pdfjs, data, { ratio: 50 });
const p50 = recognizePlan(symbolizeOpenings(half.doc, mapping), mapping);
assert.ok(Math.abs(p50.bbox.maxX - p50.bbox.minX - 24) < 0.1, '1:50 halves the size');

// a PDF without layers: primitives grouped by stroke width + colour (and fill colour), page /Rotate applied
function tinyPdf(content, extra = '') {
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 400]${extra} /Contents 4 0 R >>`, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`];
  let body = '%PDF-1.4\n';
  const off = [];
  objs.forEach((o, i) => {
    off.push(body.length);
    body += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const x = body.length;
  body += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${off.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return new TextEncoder().encode(body);
}
const flat = await pdfToDoc(pdfjs, tinyPdf('1.4173 w 0 0 0 RG 100 100 m 300 100 l S 0.51 w 1 0 0 RG 100 120 m 300 120 l S 0.5 0.5 0.5 rg 50 50 20 20 re f'), { ratio: 100 });
assert.ok(!flat.info.ocg);
assert.deepEqual(flat.info.layers, ['PDF nét 0,18 mm #ff0000', 'PDF nét 0,50 mm #000000', 'PDF tô #808080']);
const ln = flat.doc.entities.find((e) => e.layer === 'PDF nét 0,50 mm #000000');
assert.ok(Math.abs(ln.b[0] - ln.a[0] - 200 * (25.4 / 72) * 100) < 1e-6, '200 pt at 1:100 = 7.06 m');
const rot = await pdfToDoc(pdfjs, tinyPdf('1 w 100 100 m 300 100 l S', ' /Rotate 90'), { ratio: 1 });
const rl = rot.doc.entities[0];
assert.ok(Math.abs(rl.a[0] - rl.b[0]) < 1e-6 && Math.abs(rl.a[1] - rl.b[1]) > 70, 'a horizontal line on a page shown rotated 90° is vertical');
assert.deepEqual(rot.info.paperMm, [141.1, 211.7]);

console.log(
  `pdf: ${info.layers.length} layers, ${info.paths} paths → ${plan.stats.walls}+${plan.stats.singles} walls, ${plan.stats.doors} doors, ${plan.stats.windows} windows, ${plan.stats.columns} columns, ${plan.areas.length} units, footprint ${plan.footprint.area.toFixed(0)} m², deskew ${plan.deskew.toFixed(1)}°`,
);
console.log('lease pdf tests passed');
