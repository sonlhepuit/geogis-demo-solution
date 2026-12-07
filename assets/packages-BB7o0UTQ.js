import{a as e,d as t,f as n,n as r}from"./layout-9pm_Nv4z.js";e({active:`packages`}),document.getElementById(`tiers`).innerHTML=n.map(e=>`
  <div class="card tier-card ${e.highlight?`highlight`:``}">
    <span class="tier-pill tier-${e.id}" style="align-self:flex-start">${r(e.name)}</span>
    <div class="price">${r(e.price)}</div>
    <p class="muted">${r(e.summary)}</p>
    <ul class="ul-check">${e.points.map(e=>`<li>${r(e)}</li>`).join(``)}</ul>
    ${e.id===`demo`?`<a class="btn btn-ghost" href="#matrices">${r(e.cta)}</a>`:`<button class="btn ${e.highlight?`btn-primary`:`btn-ghost`}" data-contact data-tier="${e.id}">${r(e.cta)}</button>`}
  </div>`).join(``);var i={demo:0,poc:1,enterprise:2};document.getElementById(`matrices`).innerHTML=t.map(e=>`
  <div id="${e.id}" style="scroll-margin-top:80px;margin-bottom:40px">
    <div class="row between wrap gap-s" style="margin-bottom:12px">
      <div>
        <h2 style="margin:0">${e.code}. ${r(e.name)}</h2>
        <p class="muted" style="margin:4px 0 0">${r(e.short)} · ${r(e.proof)}</p>
      </div>
      <div class="row gap-s">
        <a class="btn btn-ghost btn-sm" href="${e.href}">Mở demo</a>
        <button class="btn btn-primary btn-sm" data-contact data-solution="${e.id}" data-tier="poc">Đặt lịch PoC</button>
      </div>
    </div>
    <div class="matrix-wrap">
      <table class="matrix">
        <thead><tr><th>Tính năng</th>${n.map(e=>`<th class="c">${r(e.name)}</th>`).join(``)}</tr></thead>
        <tbody>
          ${e.features.map(([e,t])=>`<tr><td>${r(e)}</td>${n.map(e=>i[e.id]>=i[t]?`<td class="c yes">✓</td>`:`<td class="c no">–</td>`).join(``)}</tr>`).join(``)}
        </tbody>
      </table>
    </div>
  </div>`).join(``),location.hash&&document.querySelector(location.hash)?.scrollIntoView();