import './shared/styles.css';
import { mountChrome, esc } from './shared/layout.js';
import { SOLUTIONS, TIERS } from './shared/solutions.js';

mountChrome({ active: 'packages' });

document.getElementById('tiers').innerHTML = TIERS.map(
  (t) => `
  <div class="card tier-card ${t.highlight ? 'highlight' : ''}">
    <span class="tier-pill tier-${t.id}" style="align-self:flex-start">${esc(t.name)}</span>
    <div class="price">${esc(t.price)}</div>
    <p class="muted">${esc(t.summary)}</p>
    <ul class="ul-check">${t.points.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>
    ${
      t.id === 'demo'
        ? `<a class="btn btn-ghost" href="#matrices">${esc(t.cta)}</a>`
        : `<button class="btn ${t.highlight ? 'btn-primary' : 'btn-ghost'}" data-contact data-tier="${t.id}">${esc(t.cta)}</button>`
    }
  </div>`,
).join('');

// A feature available in a lower tier is also available in the higher ones.
const RANK = { demo: 0, poc: 1, enterprise: 2 };
document.getElementById('matrices').innerHTML = SOLUTIONS.map(
  (s) => `
  <div id="${s.id}" style="scroll-margin-top:80px;margin-bottom:40px">
    <div class="row between wrap gap-s" style="margin-bottom:12px">
      <div>
        <h2 style="margin:0">${s.code}. ${esc(s.name)}</h2>
        <p class="muted" style="margin:4px 0 0">${esc(s.short)} · ${esc(s.proof)}</p>
      </div>
      <div class="row gap-s">
        <a class="btn btn-ghost btn-sm" href="${s.href}">Mở demo</a>
        <button class="btn btn-primary btn-sm" data-contact data-solution="${s.id}" data-tier="poc">Đặt lịch PoC</button>
      </div>
    </div>
    <div class="matrix-wrap">
      <table class="matrix">
        <thead><tr><th>Tính năng</th>${TIERS.map((t) => `<th class="c">${esc(t.name)}</th>`).join('')}</tr></thead>
        <tbody>
          ${s.features
            .map(
              ([f, tier]) =>
                `<tr><td>${esc(f)}</td>${TIERS.map((t) =>
                  RANK[t.id] >= RANK[tier] ? '<td class="c yes">✓</td>' : '<td class="c no">–</td>',
                ).join('')}</tr>`,
            )
            .join('')}
        </tbody>
      </table>
    </div>
  </div>`,
).join('');

if (location.hash) document.querySelector(location.hash)?.scrollIntoView();
