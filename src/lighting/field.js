// Simulated technician app (phone frame): job list, navigation, geofenced check-in,
// repair report with checklist/materials/photos, or a replacement proposal sent to HQ.
import { esc, fmt, toast } from '../shared/layout.js';
import { distanceM } from '../shared/map.js';
import { WO_STATUS, hhmm, fmtStamp } from './engine.js';

const CHECKLIST = ['Cắt điện, treo biển an toàn', 'Đo điện áp tại cột', 'Kiểm tra driver / bóng', 'Kiểm tra bộ điều khiển & kết nối', 'Vệ sinh chóa, kiểm tra kín nước', 'Thử bật/tắt từ trung tâm'];
const DIAG = ['Hỏng driver LED', 'Hỏng bóng', 'Hỏng bộ điều khiển', 'Lỏng đầu cốt / tiếp xúc kém', 'Đứt cáp nguồn trong cột', 'Aptomat nhảy', 'Mất pha tại tủ', 'Cột bị va chạm, nghiêng', 'Cửa tủ hỏng khóa', 'Không phát hiện lỗi, đèn hoạt động bình thường'];

export function createField(app) {
  const e = app.e;
  const phone = document.getElementById('phone');
  const screen = document.getElementById('phone-screen');
  const st = { techId: null, woId: null, draft: null, mode: 'report' };

  const newDraft = (w) => ({
    checklist: new Set(),
    materials: (w?.approvedMaterials || []).map((m) => ({ ...m })),
    photos: [],
    diagnosis: '',
    notes: '',
  });

  function render() {
    if (phone.hidden) return;
    if (phone.contains(document.activeElement) && ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;
    const scroll = screen.scrollTop;
    if (!st.techId) screen.innerHTML = pickTech();
    else if (!st.woId) screen.innerHTML = jobList();
    else screen.innerHTML = jobView();
    screen.scrollTop = scroll;
  }

  const top = (title, back) => `<div class="row between" style="margin-bottom:10px">${back ? `<button class="btn btn-ghost btn-sm" data-back="${back}">‹</button>` : '<span></span>'}<b style="font-size:14px">${title}</b><button class="btn btn-ghost btn-sm" data-close>✕</button></div>`;

  function pickTech() {
    return `${top('App hiện trường')}<p class="small muted">Đăng nhập với vai trò thợ (mô phỏng):</p>${e.techs.map((t) => `<div class="job" data-tech="${t.id}"><b>${esc(t.name)}</b><div class="small muted">${esc(t.team)}</div></div>`).join('')}`;
  }

  function jobList() {
    const t = e.tech(st.techId);
    const jobs = e.workOrders.filter((w) => w.techId === t.id && w.status !== 'done');
    const done = e.workOrders.filter((w) => w.techId === t.id && w.status === 'done').length;
    return `${top(esc(t.name.split(' ').slice(-2).join(' ')), 'techs')}
      <div class="small muted" style="margin-bottom:8px">${hhmm(e.t)} · ${jobs.length} việc đang mở · ${done} đã xong hôm nay</div>
      ${t.plan?.jobs?.length ? `<div class="notice small">Lộ trình đề xuất: ${t.plan.jobs.length} điểm, ${fmt(t.plan.length / 1000, 1)} km</div>` : ''}
      ${jobs.map((w) => `<div class="job" data-job="${w.id}"><div class="row between"><b>${esc(w.code)}</b><span class="pill" style="--c:${WO_STATUS[w.status].color}">${WO_STATUS[w.status].label}</span></div><div class="small">${esc(w.title)}</div><div class="small muted">Ưu tiên ${esc(w.priority)} · cách ${fmt(distanceM(t.pos, w.coord) / 1000, 2)} km</div></div>`).join('') || '<p class="small muted">Chưa có việc được giao. Trên bảng điều khiển, chạy một kịch bản sự cố rồi giao việc cho thợ này.</p>'}
      <button class="btn btn-ghost btn-sm btn-block" data-plan style="margin-top:6px" ${jobs.length ? '' : 'disabled'}>🧭 Sắp xếp lộ trình</button>`;
  }

  function jobView() {
    const w = e.wo(st.woId);
    const t = e.tech(st.techId);
    if (!w) {
      st.woId = null;
      return jobList();
    }
    const d = distanceM(t.pos, w.coord);
    let action = '';
    if (w.status === 'assigned') {
      action = `${w.approvedMaterials ? `<div class="notice small">Trụ sở đã duyệt kế hoạch: ${w.approvedMaterials.map((m) => `${esc(inv(m.item).name)} × ${m.qty}`).join(', ')}</div>` : ''}
        ${d <= 40 ? '<button class="btn btn-primary btn-block" data-checkin>📍 Check-in tại hiện trường</button>' : '<button class="btn btn-primary btn-block" data-go>🧭 Dẫn đường & bắt đầu di chuyển</button>'}
        <p class="small muted" style="text-align:center">Cách ${fmt(d, 0)} m</p>`;
    } else if (w.status === 'enroute') {
      const trip = t.trip;
      const left = trip ? Math.max(0, trip.length - (e.t - trip.start) * 300) : d;
      action = `<div class="notice small">Đang di chuyển · còn ${fmt(left, 0)} m · dự kiến ${hhmm(w.eta)}</div>
        <div class="bar" style="--c:#1f9aa6;margin-bottom:8px"><span style="width:${trip ? Math.min(100, (1 - left / trip.length) * 100) : 0}%"></span></div>
        <button class="btn btn-ghost btn-block btn-sm" data-arrive>⏩ Mô phỏng: tới nơi ngay</button>
        <button class="btn btn-primary btn-block" data-checkin style="margin-top:6px">📍 Check-in</button>`;
    } else if (w.status === 'onsite') {
      action = st.mode === 'proposal' ? proposalForm(w) : reportForm(w);
    } else if (w.status === 'pending_approval') {
      action = `<div class="notice small" style="background:color-mix(in srgb,#c56cf0 15%,var(--surface))">Đã gửi đề xuất về trụ sở lúc ${hhmm(w.proposal.t)}. Đang chờ duyệt (${fmt(w.proposal.total)} đ).</div>`;
    } else if (w.status === 'done') {
      action = `<div class="notice small" style="background:color-mix(in srgb,#2f9e6b 15%,var(--surface))">Hoàn thành lúc ${hhmm(w.closed)}. ${esc(w.report?.diagnosis || '')}</div>`;
    }
    return `${top(esc(w.code), 'jobs')}
      <div class="job" style="cursor:default"><b>${esc(w.title)}</b><div class="small muted">${esc(w.kind)} · ưu tiên ${esc(w.priority)} · tạo ${fmtStamp(w.created)}</div>
      <div class="small" style="margin-top:4px">📍 ${w.coord[1].toFixed(5)}, ${w.coord[0].toFixed(5)}</div></div>
      ${action}`;
  }

  const inv = (id) => e.inventory.find((i) => i.id === id) || { name: id, price: 0, unit: '' };
  const matRows = () =>
    st.draft.materials
      .map((m, i) => `<div class="mat-row"><select data-mat="${i}">${e.inventory.map((it) => `<option value="${it.id}" ${it.id === m.item ? 'selected' : ''}>${esc(it.name)}</option>`).join('')}</select><input type="number" min="1" value="${m.qty}" data-qty="${i}"><button class="icon-btn" data-delmat="${i}" aria-label="Xóa">✕</button></div>`)
      .join('');
  const photos = () => `<div class="photo-row">${st.draft.photos.map((u) => `<img src="${u}" alt="Ảnh hiện trường">`).join('')}</div>
      <div class="row gap-s" style="margin-top:6px"><label class="btn btn-ghost btn-sm" style="font-weight:600">📷 Chọn ảnh<input type="file" accept="image/*" multiple data-photo hidden></label><button class="btn btn-ghost btn-sm" data-fakephoto>Ảnh mẫu</button></div>`;

  function reportForm(w) {
    const d = st.draft;
    return `<div class="notice small">Đã check-in ${hhmm(w.checkIn.t)} · cách tài sản ${fmt(w.checkIn.distance, 0)} m</div>
      <h4>Kiểm tra</h4><div style="margin-bottom:8px">${CHECKLIST.map((c, i) => `<label style="flex-direction:row;align-items:center;gap:6px;font-weight:500;margin:3px 0"><input type="checkbox" data-check="${i}" ${d.checklist.has(i) ? 'checked' : ''}>${esc(c)}</label>`).join('')}</div>
      <h4>Chẩn đoán</h4><select data-diag style="margin-bottom:8px"><option value="">— chọn —</option>${DIAG.map((x) => `<option ${x === d.diagnosis ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>
      <h4>Vật tư sử dụng</h4>${matRows()}<button class="btn btn-ghost btn-sm" data-addmat>＋ Thêm vật tư</button>
      <h4 style="margin-top:10px">Ảnh trước / sau</h4>${photos()}
      <h4 style="margin-top:10px">Ghi chú</h4><textarea data-notes rows="2">${esc(d.notes)}</textarea>
      <button class="btn btn-primary btn-block" data-complete style="margin-top:10px">✔ Hoàn thành sửa chữa</button>
      <button class="btn btn-ghost btn-block btn-sm" data-toproposal style="margin-top:6px">⇪ Cần thay thế / sửa lớn: gửi đề xuất về trụ sở</button>`;
  }
  function proposalForm(w) {
    const total = st.draft.materials.reduce((s, m) => s + m.qty * inv(m.item).price, 0);
    return `<div class="notice small">Đề xuất kế hoạch sửa chữa / thay thế gửi trụ sở duyệt.</div>
      <h4>Lý do</h4><textarea data-reason rows="3" placeholder="Ví dụ: Cột bị va chạm, chân đế nứt, cần thay cột và bộ đèn">${esc(st.draft.reason || '')}</textarea>
      <h4 style="margin-top:8px">Vật tư dự kiến</h4>${matRows()}<button class="btn btn-ghost btn-sm" data-addmat>＋ Thêm vật tư</button>
      <p class="small" style="margin:8px 0">Dự toán vật tư: <b>${fmt(total)} đ</b> <span class="muted">(đơn giá giả định)</span></p>
      <h4>Ảnh hiện trạng</h4>${photos()}
      <button class="btn btn-primary btn-block" data-submit style="margin-top:10px">Gửi đề xuất</button>
      <button class="btn btn-ghost btn-block btn-sm" data-toreport style="margin-top:6px">‹ Quay lại báo cáo sửa chữa</button>`;
  }

  function fakePhoto() {
    const c = document.createElement('canvas');
    c.width = 160;
    c.height = 160;
    const g = c.getContext('2d');
    const grd = g.createLinearGradient(0, 0, 0, 160);
    grd.addColorStop(0, '#1b2a44');
    grd.addColorStop(1, '#3d4a5c');
    g.fillStyle = grd;
    g.fillRect(0, 0, 160, 160);
    g.fillStyle = '#8c96a5';
    g.fillRect(74, 40, 10, 120);
    g.fillRect(60, 36, 50, 8);
    g.fillStyle = '#ffd166';
    g.fillRect(96, 44, 18, 6);
    g.fillStyle = '#fff';
    g.font = '11px sans-serif';
    g.fillText(`${hhmm(e.t)} GPS ✓`, 8, 152);
    return c.toDataURL('image/jpeg', 0.7);
  }

  screen.addEventListener('input', (ev) => {
    const d = st.draft;
    if (!d) return;
    const x = ev.target;
    if (x.dataset.check !== undefined) x.checked ? d.checklist.add(Number(x.dataset.check)) : d.checklist.delete(Number(x.dataset.check));
    if (x.dataset.diag !== undefined) d.diagnosis = x.value;
    if (x.dataset.notes !== undefined) d.notes = x.value;
    if (x.dataset.reason !== undefined) d.reason = x.value;
    if (x.dataset.mat !== undefined) d.materials[Number(x.dataset.mat)].item = x.value;
    if (x.dataset.qty !== undefined) d.materials[Number(x.dataset.qty)].qty = Math.max(1, Number(x.value) || 1);
  });
  screen.addEventListener('change', (ev) => {
    if (ev.target.dataset.photo !== undefined) {
      for (const f of ev.target.files) st.draft.photos.push(URL.createObjectURL(f));
      render();
    }
    if (ev.target.dataset.mat !== undefined || ev.target.dataset.qty !== undefined) {
      ev.target.blur();
      render();
    }
  });
  screen.addEventListener('click', (ev) => {
    const tg = ev.target;
    if (tg.closest('[data-close]')) return close();
    const back = tg.closest('[data-back]');
    if (back) {
      if (back.dataset.back === 'techs') st.techId = null;
      st.woId = null;
      return render();
    }
    const tech = tg.closest('[data-tech]');
    if (tech) {
      st.techId = Number(tech.dataset.tech);
      app.focusTech = st.techId;
      return render();
    }
    const job = tg.closest('[data-job]');
    if (job) {
      st.woId = Number(job.dataset.job);
      st.draft = newDraft(e.wo(st.woId));
      st.mode = 'report';
      app.flyTo(e.wo(st.woId).coord, 16.5);
      return render();
    }
    if (tg.closest('[data-plan]')) {
      const p = e.planRoute(st.techId);
      app.focusTech = st.techId;
      app.mv.renderTechs(st.techId);
      if (p.legs.length) app.mv.fitScope([], p.legs.flatMap((l) => l.coords));
      return render();
    }
    const w = st.woId ? e.wo(st.woId) : null;
    if (!w) return;
    if (tg.closest('[data-go]')) {
      e.startTravel(st.techId, w.id);
      app.focusTech = st.techId;
      toast('Đã bắt đầu dẫn đường (mô phỏng).', 'ok');
    }
    if (tg.closest('[data-arrive]')) {
      const t = e.tech(st.techId);
      t.pos = [...w.coord];
      t.trip = null;
      t.status = 'arrived';
      w.log.push({ t: e.t, text: `${t.name} đã tới nơi` });
    }
    if (tg.closest('[data-checkin]')) {
      const r = e.checkIn(w.id);
      if (!r.ok) toast(`Chưa thể check-in: bạn đang cách tài sản ${fmt(r.distance, 0)} m (yêu cầu ≤ 40 m).`, 'warn', 4500);
      else toast('Check-in thành công, đã ghi nhận vị trí GPS và thời gian.', 'ok');
    }
    if (tg.closest('[data-addmat]')) st.draft.materials.push({ item: e.inventory[0].id, qty: 1 });
    const dm = tg.closest('[data-delmat]');
    if (dm) st.draft.materials.splice(Number(dm.dataset.delmat), 1);
    if (tg.closest('[data-fakephoto]')) st.draft.photos.push(fakePhoto());
    if (tg.closest('[data-toproposal]')) {
      st.mode = 'proposal';
      if (!st.draft.materials.length) {
        const pole = w.title.includes('nghiêng');
        st.draft.materials = pole ? [{ item: 'pole', qty: 1 }, { item: 'led120', qty: 1 }, { item: 'cable', qty: 15 }] : [{ item: w.assetKind === 'cabinet' ? 'contactor' : 'led60', qty: 1 }];
      }
    }
    if (tg.closest('[data-toreport]')) st.mode = 'report';
    if (tg.closest('[data-complete]')) {
      if (!st.draft.diagnosis) return toast('Hãy chọn chẩn đoán trước khi hoàn thành.', 'warn');
      e.completeWorkOrder(w.id, {
        diagnosis: st.draft.diagnosis,
        checklist: [...st.draft.checklist].map((i) => CHECKLIST[i]),
        materials: st.draft.materials,
        photos: st.draft.photos,
        notes: st.draft.notes,
      });
      toast(`${w.code} hoàn thành. Tài sản đã trở lại hoạt động, lịch sử bảo trì được cập nhật.`, 'ok', 4500);
      st.woId = null;
    }
    if (tg.closest('[data-submit]')) {
      if (!st.draft.reason) return toast('Hãy nhập lý do đề xuất.', 'warn');
      const items = st.draft.materials.map((m) => ({ ...m, price: inv(m.item).price }));
      e.submitProposal(w.id, { reason: st.draft.reason, items, total: items.reduce((s, i) => s + i.qty * i.price, 0), photos: st.draft.photos, kind: 'Thay thế' });
      toast('Đã gửi đề xuất về trụ sở. Mở tab Bảo trì & thợ để duyệt.', 'ok', 4500);
    }
    render();
  });

  function open(techId = null, woId = null) {
    phone.hidden = false;
    if (techId) {
      st.techId = techId;
      app.focusTech = techId;
    }
    if (woId) {
      st.woId = woId;
      st.draft = newDraft(e.wo(woId));
      st.mode = 'report';
    }
    render();
  }
  function close() {
    phone.hidden = true;
  }
  return { open, close, toggle: () => (phone.hidden ? open() : close()), refresh: render };
}
