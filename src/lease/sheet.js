// Leasing Twin: the printable information sheet of a unit, a floor or several floors. One file, no scripts, no links.
import { GROUPS } from './facts.js';

const CSS = `body{font:14px/1.5 system-ui,sans-serif;color:#16202c;max-width:900px;margin:24px auto;padding:0 18px}h1{font-size:23px;margin:0}h2{font-size:16px;margin:20px 0 6px}
table{width:100%;border-collapse:collapse}td,th{text-align:left;vertical-align:top;padding:5px 8px;border-bottom:1px solid #e1e6ec}td:first-child{width:34%;color:#4c5a6a}.rm-h th{background:#eef3f7;color:#16202c}
.two{display:grid;grid-template-columns:1fr 1fr;gap:0 26px}ul,ol{margin:4px 0;padding-left:20px}.note,.muted{color:#667486}.small{font-size:12px}.pl{display:grid;grid-template-columns:3fr 2fr;gap:18px;align-items:center}
.room-plan{width:100%;max-height:420px}.plans{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}figure{margin:0;text-align:center}.plans .room-plan{max-height:200px}
.rp-room path{fill:var(--c);fill-opacity:.3}.rp-room text{font-weight:700;text-anchor:middle;dominant-baseline:central;fill:#16202c}.rp-deck{fill:#cfe6cf;stroke:#5d9160;stroke-width:.06}.rp-wall{stroke:#2b3644;fill:none}.rp-glass{stroke:#3d9ad6;fill:none}.rp-door{stroke:#9a5a1e;stroke-width:.09;fill:none}.rp-arc{stroke:#9a5a1e;stroke-width:.04;stroke-dasharray:.12 .1;fill:none}.rp-north circle{fill:#fff;stroke:#8a97a6;stroke-width:.05}.rp-north path{fill:#c8372d}
@media print{body{margin:0}section{break-inside:avoid}}@media(max-width:640px){.two,.pl{grid-template-columns:1fr}.plans{grid-template-columns:1fr 1fr}}`;

export function sheetPage({ L, esc, lang, title, lead, pitch, sample, day, body, info }) {
  const list = (l) => `<ul>${l.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
  return `<!doctype html><html lang="${lang === 'en' ? 'en' : 'vi'}"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(title)}</title><style>${CSS}</style>
<h1>${esc(title)}</h1><p>${esc(lead)}</p>${sample ? `<p class="note">${L('Tòa nhà, giá và các điều kiện trong phiếu này là mô phỏng.', 'The building, prices and terms on this sheet are simulated.')}</p>` : ''}
<div class="two"><div><h2>${L('Điểm nổi bật', 'Highlights')}</h2>${list(pitch.good)}</div><div><h2>${L('Cần lưu ý', 'Keep in mind')}</h2>${list(pitch.warn)}</div></div>
${body}
<h2>${L('Thông tin cần biết trước khi thuê', 'What to know before renting')}</h2>
${GROUPS.map(([g, vi, en]) => {
  const rows = info.rows.filter((x) => x.g === g);
  return rows.length ? `<section><table><tr class="rm-h"><th colspan="2">${L(vi, en)}</th></tr>${rows.map((x) => `<tr><td>${L(...x.name)}</td><td>${x.value ? esc(x.value) : `<span class="note">${L('Chưa có thông tin, hỏi chủ tòa', 'Not given yet, ask the landlord')}</span>`}</td></tr>`).join('')}</table></section>` : '';
}).join('')}
<p class="note small">${L(`Kích thước đọc từ bản vẽ mặt bằng, lệch khoảng 0,1 m. Chiều cao cửa và bệ cửa sổ là giả định. Nắng tính cho ngày ${day.split('-').reverse().join('/')}, trời quang. Đo lại tại chỗ trước khi ký hợp đồng.`, `Sizes are read from the floor plan, within about 0.1 m. Door and sill heights are assumptions. Sun is worked out for ${day}, clear sky. Measure on site before signing.`)}</p></html>`;
}
