// Brochure PDF writer: two JPEG pages wrapped into an A4 PDF that pdf.js can open.
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { pdfFromJpegs } from '../src/lease/brochure.js';

let failed = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${msg}`);
  if (!cond) failed++;
};

// 8 x 8 px JPEG (solid colour), as produced by canvas.toDataURL('image/jpeg')
const JPEG = Uint8Array.from(Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/4gHYSUNDX1BST0ZJTEUAAQEAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADb/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/2wBDARESEhgVGC8aGi9jQjhCY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2P/wAARCAAIAAgDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAT/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAABf/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AJgDQl//2Q==', 'base64'));

const bytes = pdfFromJpegs(
  [
    { jpeg: JPEG, wPx: 8, hPx: 8 },
    { jpeg: JPEG, wPx: 1240, hPx: 1754, links: [{ x: 124, y: 1579, w: 620, h: 100, url: 'https://example.test/?brand=A%23B#u=12.01&n=PA (1) ô&src=pdf' }] },
  ],
  { title: 'Ô VP-701 · Tầng 7 (mô phỏng)' },
);
const head = Buffer.from(bytes.slice(0, 8)).toString('latin1');
ok(head === '%PDF-1.4', 'PDF header');
const tail = Buffer.from(bytes.slice(-200)).toString('latin1');
const sx = Number(tail.match(/startxref\n(\d+)/)?.[1]);
ok(Buffer.from(bytes.slice(sx, sx + 4)).toString('latin1') === 'xref', 'startxref points at the xref table');

// every xref offset must land on "<n> 0 obj"
const text = Buffer.from(bytes).toString('latin1');
const xref = text.slice(sx).split('\n');
const count = Number(xref[1].split(' ')[1]);
let offsetsOk = true;
for (let k = 1; k < count; k++) {
  const off = Number(xref[2 + k].slice(0, 10));
  if (!text.startsWith(`${k} 0 obj`, off)) offsetsOk = false;
}
ok(offsetsOk, `all ${count - 1} xref offsets are exact`);

const pdf = await getDocument({ data: bytes, verbosity: 0, isEvalSupported: false }).promise;
ok(pdf.numPages === 2, `2 pages (got ${pdf.numPages})`);
for (let i = 1; i <= pdf.numPages; i++) {
  const page = await pdf.getPage(i);
  const [, , w, h] = page.view;
  ok(Math.abs(w - 595.28) < 1 && Math.abs(h - 841.89) < 1, `page ${i} is A4 (${w.toFixed(1)} x ${h.toFixed(1)} pt)`);
  const ops = await page.getOperatorList();
  ok(ops.fnArray.includes(OPS.paintImageXObject), `page ${i} paints its image`);
}
const [link] = await (await pdf.getPage(2)).getAnnotations();
ok(link?.url === 'https://example.test/?brand=A%23B#u=12.01&n=PA%20%281%29%20%C3%B4&src=pdf', `the brochure link is clickable and keeps its encoding (${link?.url})`);
ok(link && Math.abs(link.rect[0] - 59.5) < 1 && Math.abs(link.rect[3] - 84) < 1, `the clickable area sits on the link (${link?.rect.map((v) => v.toFixed(0))})`);
ok((await (await pdf.getPage(1)).getAnnotations()).length === 0, 'no stray link on page 1');
const meta = await pdf.getMetadata();
ok(meta.info?.Title === 'Ô VP-701 · Tầng 7 (mô phỏng)', `Unicode title survives (${meta.info?.Title})`);

if (failed) {
  console.error(`${failed} brochure check(s) failed`);
  process.exit(1);
}
console.log('brochure PDF writer OK');
