// Citizen app (phone frame): file a report with location, photo and text; live AI
// suggestion and duplicate check; track progress; rate the fix.
import { esc, fmt, toast } from '../shared/layout.js';
import { maplibregl, distanceM } from '../shared/map.js';
import { CATS, STATUS, PRIO, UNITS, classify, slaMinutes, SAMPLE_TEXTS, stamp, dur, hhmm, photoSVG } from './model.js';

const ME = { name: 'Nguyễn Thu Hà', phone: '0912345678' };

export function createCitizenApp(app) {
  const { map, hub } = app;
  const phone = document.getElementById('phone');
  const screen = document.getElementById('phone-screen');
  const hint = document.getElementById('pick-hint');
  const st = { view: 'home', id: null, draft: null, sample: 0 };
  let pin = null;

  const top = (title, back) =>
    `<div class="row between" style="margin-bottom:10px">${back ? `<button class="btn btn-ghost btn-sm" data-go="${back}">‹</button>` : '<span style="width:30px"></span>'}<b style="font-size:14px">${title}</b><button class="btn btn-ghost btn-sm" data-close>✕</button></div>`;

  function render(fromTimer = false) {
    if (phone.hidden) return;
    const a = document.activeElement;
    if (fromTimer && (phone.contains(a) && ['INPUT', 'TEXTAREA', 'SELECT'].includes(a.tagName))) return;
    if (fromTimer && st.view === 'new') return; // the form updates itself
    const scroll = screen.scrollTop;
    screen.innerHTML = st.view === 'new' ? formView() : st.view === 'detail' ? detailView() : st.view === 'sent' ? sentView() : homeView();
    screen.scrollTop = scroll;
    if (st.view === 'new') updateAI();
  }

  function homeView() {
    const mine = hub.reports.filter((r) => r.mine).sort((a, b) => b.created - a.created);
    const c = map.getCenter();
    const here = [c.lng, c.lat];
    const near = hub.reports
      .filter((r) => !r.mine && ['assigned', 'enroute', 'working'].includes(r.status) && distanceM(r.coord, here) < 700)
      .sort((a, b) => distanceM(a.coord, here) - distanceM(b.coord, here))
      .slice(0, 4);
    return `${top('Phản ánh hiện trường')}
      <div class="small muted" style="margin-bottom:8px">Xin chào, <b>${ME.name}</b> (tài khoản mô phỏng)</div>
      <button class="btn btn-primary btn-block" data-go="new" style="padding:12px">📸 Gửi phản ánh mới</button>
      <h4 style="margin-top:14px">Phản ánh của tôi</h4>
      ${mine.map((r) => card(r)).join('') || '<p class="small muted">Chưa có. Gửi thử một phản ánh: chọn vị trí, chụp ảnh, mô tả, AI sẽ gợi ý lĩnh vực.</p>'}
      <h4 style="margin-top:14px">Đang xử lý quanh đây</h4>
      ${near.map((r) => `<div class="job" data-open="${r.id}"><div class="row between"><b>${CATS[r.cat].icon} ${CATS[r.cat].short}</b><span class="pill" style="--c:${STATUS[r.status].color}">${STATUS[r.status].label}</span></div><div class="small muted">${esc(r.addr)} · ${fmt(distanceM(r.coord, here), 0)} m</div><button class="btn btn-ghost btn-sm" data-follow="${r.id}" style="margin-top:6px">👍 Tôi cũng gặp (${r.reporters})</button></div>`).join('') || '<p class="small muted">Không có sự việc đang xử lý trong bán kính 700 m quanh tâm bản đồ.</p>'}`;
  }
  function card(r) {
    return `<div class="job" data-open="${r.id}"><div class="row between"><b>${CATS[r.cat].icon} ${esc(r.code)}</b><span class="pill" style="--c:${STATUS[r.status].color}">${STATUS[r.status].label}</span></div><div class="small">${esc(r.text)}</div><div class="small muted">${stamp(r.created)}${r.status === 'done' ? ' · <b style="color:var(--ok)">mời đánh giá</b>' : ''}</div></div>`;
  }

  // ---------- new report ----------
  function newDraft() {
    const c = map.getCenter();
    return { p: [c.lng, c.lat], text: '', photo: null, cat: '', addr: hub.address([c.lng, c.lat]).text };
  }
  function formView() {
    const d = st.draft;
    return `${top('Gửi phản ánh', 'home')}
      <div class="step"><b>1. Vị trí</b><div class="small" style="margin:4px 0">📍 ${esc(d.addr)}</div><button class="btn btn-ghost btn-sm" data-pick>Chọn lại trên bản đồ</button> <span class="small muted">hoặc kéo ghim đỏ</span></div>
      <div class="step"><b>2. Ảnh hiện trường</b><div class="row gap-s" style="margin-top:6px;align-items:center">${d.photo ? `<img src="${d.photo}" alt="" class="thumb">` : ''}<label class="btn btn-ghost btn-sm" style="cursor:pointer">📷 ${d.photo ? 'Đổi ảnh' : 'Chụp / chọn ảnh'}<input type="file" accept="image/*" capture="environment" id="c-photo" hidden></label></div><div class="small muted" style="margin-top:4px">Ảnh chỉ hiển thị trên máy bạn, không tải lên đâu cả.</div></div>
      <div class="step"><b>3. Mô tả</b><textarea id="c-text" rows="3" placeholder="VD: Ổ gà lớn giữa đường, xe máy đi qua rất nguy hiểm">${esc(d.text)}</textarea><button class="btn btn-ghost btn-sm" data-sample style="margin-top:4px">✨ Điền câu mẫu</button></div>
      <div id="c-ai"></div>
      <div class="step"><b>4. Lĩnh vực</b><select id="c-cat"><option value="">Theo gợi ý AI</option>${Object.entries(CATS).map(([k, c]) => `<option value="${k}" ${d.cat === k ? 'selected' : ''}>${c.icon} ${c.short}</option>`).join('')}</select></div>
      <div id="c-dup"></div>
      <button class="btn btn-primary btn-block" data-submit style="margin-top:8px">Gửi phản ánh</button>`;
  }
  function updateAI() {
    const d = st.draft;
    const box = screen.querySelector('#c-ai');
    if (!box) return;
    if (d.text.trim().length < 6) {
      box.innerHTML = '<div class="ai-box small muted">🤖 Gõ mô tả, AI sẽ gợi ý lĩnh vực, mức ưu tiên và đơn vị xử lý.</div>';
      screen.querySelector('#c-dup').innerHTML = '';
      return;
    }
    const ai = classify(d.text);
    const cat = d.cat || ai.cat;
    const prio = ai.prio;
    box.innerHTML = `<div class="ai-box"><div class="row between"><b>🤖 AI gợi ý</b><span class="small muted">${ai.invalid ? 'có thể ngoài thẩm quyền' : `tin cậy ${Math.round(ai.conf * 100)}%`}</span></div>
      ${ai.top.map(([k, v]) => `<div class="row gap-s" style="margin-top:3px"><span class="small" style="width:80px">${CATS[k].short}</span><div class="bar" style="flex:1;--c:${CATS[k].color}"><span style="width:${Math.round(v * 100)}%"></span></div></div>`).join('')}
      <div class="small" style="margin-top:5px">Ưu tiên <b style="color:${PRIO[prio].color}">${PRIO[prio].label}</b>${ai.urgentWords.length ? ` (từ khóa "${esc(ai.urgentWords[0])}")` : ''} · chuyển <b>${esc(UNITS[CATS[cat].unit].name)}</b> · hạn ${dur(slaMinutes(cat, prio))}</div></div>`;
    const dup = hub.reports.find((r) => r.cat === cat && STATUS[r.status].open && r.status !== 'new' && distanceM(r.coord, d.p) < 120);
    screen.querySelector('#c-dup').innerHTML = dup
      ? `<div class="notice small">🔁 Đã có <b>${esc(dup.code)}</b> cùng loại cách ${fmt(distanceM(dup.coord, d.p), 0)} m (${STATUS[dup.status].label.toLowerCase()}). Bạn có thể theo dõi chung thay vì gửi mới.<div class="row gap-s" style="margin-top:6px"><button class="btn btn-primary btn-sm" data-follow="${dup.id}">👍 Theo dõi chung</button><button class="btn btn-ghost btn-sm" data-open="${dup.id}">Xem</button></div></div>`
      : '';
  }
  function setPin(p) {
    st.draft.p = p;
    st.draft.addr = hub.address(p).text;
    if (!pin) {
      pin = new maplibregl.Marker({ color: '#ff5a5f', draggable: true }).setLngLat(p).addTo(map);
      pin.on('dragend', () => {
        const l = pin.getLngLat();
        setPin([l.lng, l.lat]);
        render();
      });
    } else pin.setLngLat(p);
  }
  function clearPin() {
    pin?.remove();
    pin = null;
  }
  function submit() {
    const d = st.draft;
    if (d.text.trim().length < 6) return toast('Hãy mô tả ngắn sự việc (ít nhất vài từ).', 'warn');
    const r = hub.create({ text: d.text.trim(), p: d.p, cat: d.cat || null, channel: 'app', mine: true, photo: d.photo, citizen: ME });
    app.markDirty();
    clearPin();
    st.id = r.id;
    st.view = 'sent';
    render();
    app.changed();
  }
  function sentView() {
    const r = hub.reports[st.id];
    const auto = hub.autoApprove && !hub.needsHuman(r) && r.dupOf === null;
    return `${top('Đã gửi', 'home')}<div style="text-align:center;padding:10px 0"><div style="font-size:42px">✅</div><b style="font-size:16px">${esc(r.code)}</b>
      <p class="small">Cảm ơn bạn! Phản ánh đã được tiếp nhận lúc ${hhmm(r.created)}.</p></div>
      <table class="kv"><tr><td>Lĩnh vực</td><td>${CATS[r.cat].icon} ${CATS[r.cat].short}</td></tr><tr><td>Ưu tiên</td><td>${PRIO[r.prio].label}</td></tr><tr><td>Đơn vị</td><td>${esc(UNITS[r.unit].name)}</td></tr><tr><td>Hạn xử lý</td><td>${stamp(r.deadline)}</td></tr></table>
      <div class="notice small" style="margin-top:8px">${r.dupOf !== null ? `Hệ thống thấy sự việc tương tự ${esc(hub.reports[r.dupOf].code)}, cán bộ sẽ xem để gộp.` : auto ? 'AI đủ tin cậy: phản ánh tự chuyển đơn vị trong ít phút.' : 'Cán bộ phường sẽ xem và chuyển đơn vị phù hợp.'} Bạn sẽ nhận thông báo khi có tiến triển.</div>
      <button class="btn btn-primary btn-block" data-open="${r.id}" style="margin-top:8px">Theo dõi tiến độ</button>`;
  }

  // ---------- detail / rating ----------
  function detailView() {
    const r = hub.reports[st.id];
    const show = r.status === 'merged' ? hub.reports[r.mergedInto] : r;
    const crew = show.crew !== null ? hub.crews[show.crew] : null;
    const steps = ['new', 'assigned', 'enroute', 'working', 'done', 'closed'];
    const idx = steps.indexOf(show.status);
    return `${top(esc(r.code), 'home')}
      ${r.status === 'merged' ? `<div class="notice small">Đã gộp vào ${esc(show.code)}: cùng sự việc, ${show.reporters} người báo.</div>` : ''}
      <div class="small">“${esc(r.text)}”</div><div class="small muted" style="margin:4px 0 8px">${esc(r.addr)}</div>
      ${show.status === 'rejected' ? `<div class="notice small">${esc(show.events[show.events.length - 1].note)}</div>` : `<ol class="track-steps">${['Tiếp nhận', 'Chuyển đơn vị', 'Đang đến', 'Đang xử lý', 'Đã xử lý', 'Đã đóng'].map((s, i) => `<li class="${i < idx ? 'done' : i === idx ? 'now' : ''}">${s}</li>`).join('')}</ol>`}
      ${show.status === 'enroute' && crew ? `<div class="notice small">🚗 Tổ ${esc(crew.name)} đang đến, dự kiến ${hhmm(show.eta)}</div>` : ''}
      ${show.status === 'working' ? '<div class="notice small">🔧 Đội đã có mặt và đang xử lý</div>' : ''}
      <div class="photo-row" style="margin:8px 0">${r.photo ? `<img src="${r.photo}" alt="Ảnh bạn gửi">` : ''}${show.after ? `<img src="${photoSVG(show.cat, true)}" alt="Ảnh sau xử lý">` : ''}</div>
      ${show.status === 'done' && show === r ? `<div class="step"><b>Bạn hài lòng với kết quả?</b><div class="stars" id="c-stars">${[1, 2, 3, 4, 5].map((n) => `<button data-star="${n}" aria-label="${n} sao">☆</button>`).join('')}</div><input id="c-comment" placeholder="Góp ý thêm (không bắt buộc)"></div>` : ''}
      ${show.rating && show === r ? `<div class="small">Bạn đã đánh giá ${'★'.repeat(show.rating)}${'☆'.repeat(5 - show.rating)}</div>` : ''}
      <h4 style="margin-top:10px">Diễn biến</h4>
      <ul class="timeline">${show.events.filter((e) => e.status !== 'new' || e === show.events[0]).map((e) => `<li style="--c:${STATUS[e.status].color}"><div class="when">${stamp(e.t)}</div>${esc(publicNote(e.note))}</li>`).join('')}</ul>
      <button class="btn btn-ghost btn-sm btn-block" data-locate="${show.id}">Xem trên bản đồ</button>`;
  }
  // Citizens see progress, not internal routing details.
  const publicNote = (n) => n.replace(/AI gợi ý:.*$/, 'Đang phân loại.').replace(/ · tổ .*\)\./, '.');

  // ---------- events ----------
  screen.addEventListener('click', (e) => {
    const t = e.target;
    if (t.closest('[data-close]')) return toggle(false);
    const go = t.closest('[data-go]');
    if (go) {
      st.view = go.dataset.go;
      if (st.view === 'new') {
        st.draft = newDraft();
        setPin(st.draft.p);
      } else clearPin();
      return render();
    }
    if (t.closest('[data-pick]')) {
      phone.classList.add('picking');
      hint.hidden = false;
      if (window.matchMedia('(max-width: 860px)').matches) document.querySelector('.stage').scrollIntoView({ block: 'start' });
      map.getCanvas().style.cursor = 'crosshair';
      map.once('click', (ev) => {
        if (hint.hidden) return;
        setPin([ev.lngLat.lng, ev.lngLat.lat]);
        endPick();
        render();
      });
      return;
    }
    if (t.closest('[data-sample]')) {
      st.draft.text = SAMPLE_TEXTS[st.sample++ % SAMPLE_TEXTS.length];
      screen.querySelector('#c-text').value = st.draft.text;
      return updateAI();
    }
    if (t.closest('[data-submit]')) return submit();
    const fo = t.closest('[data-follow]');
    if (fo) {
      e.stopPropagation();
      const r = hub.reports[Number(fo.dataset.follow)];
      hub.follow(r);
      clearPin();
      toast(`Đã theo dõi chung ${r.code}. Bạn sẽ nhận thông báo khi có tiến triển (${r.reporters} người).`, 'ok');
      st.view = 'home';
      app.markDirty();
      app.changed();
      return render();
    }
    const op = t.closest('[data-open]');
    if (op) {
      st.id = Number(op.dataset.open);
      st.view = 'detail';
      clearPin();
      return render();
    }
    const star = t.closest('[data-star]');
    if (star) {
      const r = hub.reports[st.id];
      const n = Number(star.dataset.star);
      hub.close(r, n, screen.querySelector('#c-comment')?.value.trim() || '');
      toast(n <= 2 ? 'Cảm ơn góp ý. Phản ánh được đánh dấu "chưa hài lòng" để phường xem lại.' : 'Cảm ơn bạn đã đánh giá!', n <= 2 ? 'warn' : 'ok');
      app.markDirty();
      app.changed();
      return render();
    }
    const loc = t.closest('[data-locate]');
    if (loc) app.select(Number(loc.dataset.locate), true);
  });
  screen.addEventListener('mouseover', (e) => {
    const s = e.target.closest('[data-star]');
    if (!s) return;
    const n = Number(s.dataset.star);
    screen.querySelectorAll('[data-star]').forEach((b) => (b.textContent = Number(b.dataset.star) <= n ? '★' : '☆'));
  });
  screen.addEventListener('input', (e) => {
    if (e.target.id === 'c-text') {
      st.draft.text = e.target.value;
      updateAI();
    }
  });
  screen.addEventListener('change', (e) => {
    if (e.target.id === 'c-cat') {
      st.draft.cat = e.target.value;
      updateAI();
    }
    if (e.target.id === 'c-photo' && e.target.files[0]) {
      if (st.draft.photo?.startsWith('blob:')) URL.revokeObjectURL(st.draft.photo);
      st.draft.photo = URL.createObjectURL(e.target.files[0]);
      render();
    }
  });
  function endPick() {
    phone.classList.remove('picking');
    hint.hidden = true;
    map.getCanvas().style.cursor = '';
  }
  document.getElementById('pick-cancel').addEventListener('click', endPick);

  function toggle(on = phone.hidden) {
    phone.hidden = !on;
    document.getElementById('btn-phone').setAttribute('aria-pressed', String(on));
    if (!on) {
      clearPin();
      endPick();
      if (st.view === 'new') st.view = 'home';
    } else if (st.view === 'new' && st.draft) setPin(st.draft.p);
    render();
  }
  return { render, toggle, state: st };
}
