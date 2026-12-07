import './shared/styles.css';
import { mountChrome, esc } from './shared/layout.js';
import { SOLUTIONS } from './shared/solutions.js';
import { CONFIG } from './shared/config.js';

mountChrome();

const THUMBS = {
  lighting: `<svg viewBox="0 0 320 150" preserveAspectRatio="xMidYMid slice"><rect width="320" height="150" fill="#101a2b"/>
    <path d="M-10 110 C60 90 120 120 200 80 S300 60 340 70" stroke="#2c3b52" stroke-width="10" fill="none"/>
    <path d="M40 -10 L90 160 M200 -10 L170 160" stroke="#2c3b52" stroke-width="8"/>
    ${[...Array(18)].map((_, i) => {
      const x = 10 + i * 18, y = 104 - Math.sin(i / 2.6) * 14 + (i > 10 ? -10 : 0);
      const c = i === 6 ? '#d64545' : i === 13 ? '#7b8595' : '#f2a93b';
      return `<circle cx="${x}" cy="${y}" r="9" fill="${c}" opacity=".18"/><circle cx="${x}" cy="${y}" r="3" fill="${c}"/>`;
    }).join('')}
    <rect x="214" y="14" width="92" height="40" rx="8" fill="#1b2940"/><text x="224" y="31" fill="#9fb0c6" font-size="9" font-family="sans-serif">Tiết kiệm điện</text><text x="224" y="47" fill="#f2a93b" font-size="15" font-weight="700" font-family="sans-serif">kWh · ROI</text></svg>`,
  ifc: `<svg viewBox="0 0 320 150" preserveAspectRatio="xMidYMid slice"><rect width="320" height="150" fill="#e9f2f3"/>
    ${[0, 1, 2, 3, 4].map((l) => `<path d="M70 ${120 - l * 18} l80 -22 l80 22 l-80 22z" fill="${l === 2 ? '#0e7c86' : '#cfd9dc'}" stroke="#9fb1b6" opacity="${l === 2 ? 0.85 : 1}"/>`).join('')}
    <rect x="196" y="18" width="112" height="44" rx="10" fill="#fff" stroke="#cfd9dc"/><text x="206" y="35" font-size="9" fill="#5d6878" font-family="sans-serif">Tầng 3 có bao nhiêu</text><text x="206" y="49" font-size="9" fill="#5d6878" font-family="sans-serif">cửa chống cháy?</text>
    <rect x="22" y="18" width="70" height="26" rx="13" fill="#0e7c86"/><text x="34" y="35" font-size="11" fill="#fff" font-weight="700" font-family="sans-serif">2 cửa</text></svg>`,
  georef: `<svg viewBox="0 0 320 150" preserveAspectRatio="xMidYMid slice"><rect width="320" height="150" fill="#eef0fb"/>
    <g transform="rotate(-7 90 75)"><rect x="24" y="22" width="132" height="106" fill="#f4ead2" stroke="#c9b98f"/><path d="M30 100 L150 60 M60 30 L95 125 M30 60 L150 92" stroke="#8a7a55" stroke-width="2"/></g>
    <rect x="176" y="22" width="124" height="106" rx="6" fill="#fff" stroke="#cdd3f0"/><path d="M180 100 L296 64 M210 26 L240 124 M180 62 L296 94" stroke="#a7b1e8" stroke-width="3"/>
    <path d="M200 50 l40 -10 l20 30 l-36 18z" fill="#5b6ee1" opacity=".35" stroke="#5b6ee1"/>
    <path d="M150 60 C165 40 170 40 196 58" stroke="#5b6ee1" stroke-dasharray="4 3" fill="none"/><circle cx="150" cy="60" r="4" fill="#d64545"/><circle cx="196" cy="58" r="4" fill="#d64545"/></svg>`,
};

document.getElementById('solution-cards').innerHTML = SOLUTIONS.map(
  (s) => `
  <article class="card solution-card" style="--accent:${s.accent}">
    <div class="thumb">${THUMBS[s.id]}</div>
    <div class="row gap-s"><div class="code-badge">${s.code}</div><div><h3 style="margin:0">${esc(s.name)}</h3><span class="muted small">${esc(s.short)}</span></div></div>
    <dl>
      <dt>Vấn đề</dt><dd>${esc(s.problem)}</dd>
      <dt>Kết quả</dt><dd>${esc(s.outcome)}</dd>
      <dt>Dành cho</dt><dd>${esc(s.audience)}</dd>
    </dl>
    <div class="row gap-s wrap">
      <a class="btn btn-primary" href="${s.href}">Mở demo</a>
      <a class="btn btn-ghost" href="packages.html#${s.id}">Gói & tính năng</a>
    </div>
  </article>`,
).join('');

const related = document.getElementById('related-link');
if (CONFIG.relatedShowcase) {
  related.hidden = false;
  related.href = CONFIG.relatedShowcase.url;
  related.textContent = `${CONFIG.relatedShowcase.label} ↗`;
}
