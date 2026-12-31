// Leasing Twin: three guided tours of about three minutes, one per role, for sales meetings.
// A tour presses the real buttons of the product (send a package, approve, sign, ask for a hold ...) on a draft
// copy of the data (see beginDraft in store.js), so what it shows is what the product does, and nothing is left behind.
import { esc, fmt } from '../shared/layout.js';
import { beginDraft, endDraft, partnerById } from './store.js';
import { hasDesks, isOffice, useLabel } from './towers.js';

const $$ = (s, root = document) => [...root.querySelectorAll(s)];
const q = (s, root = document) => root.querySelector(s);
class Stop extends Error {}

// app: see `createTours(...)` in main.js
export function createTours(app) {
  const { state, scene, L } = app;
  const cap = q('#caption');
  const stage = cap.parentElement;
  let T = null; // the running tour

  // ---------------------------------------------------------------- small tools the scripts use
  const alive = (t) => {
    if (T !== t) throw new Stop();
  };
  async function sleep(ms, { skip = false } = {}) {
    const t = T;
    let left = ms;
    let last = performance.now();
    while (left > 0) {
      await new Promise((r) => setTimeout(r, Math.min(100, left)));
      alive(t);
      const now = performance.now();
      if (!t.paused) left -= now - last;
      last = now;
      if (skip) {
        if (t.next) break;
        const bar = q('.cap-bar i', cap);
        if (bar) bar.style.width = `${Math.min(100, 100 - (left / ms) * 100)}%`;
      }
    }
  }
  async function until(fn, ms = 9000) {
    const t0 = performance.now();
    while (!fn() && performance.now() - t0 < ms) {
      await new Promise((r) => setTimeout(r, 80));
      alive(T);
    }
    return fn();
  }
  const click = (s) => {
    const el = typeof s === 'string' ? q(s) : s;
    if (!el || el.disabled) return false;
    el.click();
    return true;
  };
  const fill = (dlg, values) => {
    for (const [k, v] of Object.entries(values)) {
      const el = q(`[name="${k}"]`, dlg);
      if (!el) continue;
      el.value = v;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
  };
  const dialog = () => $$('dialog[open]').at(-1) || null;
  const send = () => q('form', dialog() || document.createElement('i'))?.requestSubmit();
  function closeDialogs() {
    stage.append(cap); // the caption may sit inside the dialog
    for (const d of $$('dialog[open]')) {
      d.close();
      d.remove();
    }
  }
  // ring around the part of the screen the caption talks about
  function spot(el) {
    $$('.tour-spot').forEach((x) => x.classList.remove('tour-spot'));
    if (typeof el === 'string') el = q(el);
    if (!el) return;
    el.classList.add('tour-spot');
    if (el.closest('.side-body')) app.reveal(el);
  }
  // the block of a panel whose heading contains the text
  const block = (panel, text) => $$(`${panel} .block, ${panel} .card-s`).find((b) => q('h3, b', b)?.textContent.includes(text));
  const ops = (k) => {
    app.openOps(k);
    app.showTab('ops');
  };
  const spin = (on) => (scene.controls.autoRotate = on);
  const units = () => [...state.units.values()];
  const filled = () => {
    const all = units();
    return all.filter((u) => u.status === 'leased').reduce((s, u) => s + u.area, 0) / all.reduce((s, u) => s + u.area, 0);
  };
  const say = (vi, en = vi) => L(vi, en);

  function caption(step, i, n) {
    (dialog() || stage).append(cap);
    cap.hidden = false;
    cap.innerHTML = `<div class="cap-bar"><i></i></div><b>${step.title}</b><span>${step.text}</span>
      <div class="cap-ctl"><em>${i + 1}/${n}</em><button type="button" data-tour="pause" aria-pressed="${T.paused}">${T.paused ? `▶ ${say('Tiếp tục', 'Resume')}` : `⏸ ${say('Tạm dừng', 'Pause')}`}</button><button type="button" data-tour="next">⏭ ${say('Bước tiếp', 'Next')}</button><button type="button" data-tour="stop">✕ ${say('Dừng', 'Stop')}</button></div>`;
  }
  cap.addEventListener('click', (e) => {
    const k = e.target.closest('[data-tour]')?.dataset.tour;
    if (!k || !T) return;
    e.preventDefault();
    if (k === 'stop') return stop();
    if (k === 'next') {
      T.next = true;
      T.paused = false;
    } else T.paused = !T.paused;
    const b = q('[data-tour="pause"]', cap);
    b.setAttribute('aria-pressed', String(T.paused));
    b.textContent = T.paused ? `▶ ${say('Tiếp tục', 'Resume')}` : `⏸ ${say('Tạm dừng', 'Pause')}`;
  });
  // a presenter's remote sends Page Down
  document.addEventListener('keydown', (e) => {
    if (!T || e.key !== 'PageDown') return;
    e.preventDefault();
    T.next = true;
    T.paused = false;
  });

  // ---------------------------------------------------------------- shared pieces
  const X = {}; // what earlier steps found out
  async function findBest(people) {
    state.need = { ...state.need, people, meeting: 1, pantry: true, budget: 0, facing: '' };
    app.goBuilding();
    app.showTab('overview');
    state.needResults = null;
    app.search();
    await until(() => state.needResults);
    const R = state.needResults || [];
    X.fits = R.filter((r) => r.fits);
    X.second = X.fits.find((r) => r.u.status === 'vacant' && r.u.id !== X.fits[0].u.id)?.u;
    X.unit = (X.fits.find((r) => r.u.status === 'vacant') || R.find((r) => r.u.status === 'vacant') || {}).u || X.unit;
  }
  async function furnish() {
    app.showTab('unit');
    await app.openFurniture();
    alive(T);
    T.furnishing = !!app.furnish();
    for (const k of ['reception', 'sofa', 'phone']) {
      await sleep(900);
      app.furnish()?.add(k);
    }
  }
  function unfurnish() {
    if (T?.furnishing) app.furnish()?.close('cancel');
    if (T) T.furnishing = false;
  }
  async function searchCity(people) {
    app.showTab('city');
    const P = '#p-city';
    q(`${P} [data-c="use"]`).value = 'office';
    q(`${P} [data-c="use"]`).dispatchEvent(new Event('change'));
    q(`${P} [data-c="people"]`).value = people;
    click(`${P} [data-x="search"]`);
    await until(() => q(`${P} .city-row`), 15000);
    spot(`${P} .city-res`);
  }
  const vacantOffice = () => units().some((u) => u.status === 'vacant' && isOffice(u));
  const anyVacant = () => units().find((u) => u.status === 'vacant');

  // ---------------------------------------------------------------- the three scripts
  // { t: title, s: text, ms, run, when } ; title and text may be functions, read after `run`
  const owner = () => [
    {
      ms: 10000,
      run() {
        app.goBuilding();
        app.showTab('overview');
        spin(true);
      },
      t: esc(state.building.name),
      s: 'Kịch bản cho <b>chủ tòa</b>: từ ô trống đến hợp đồng, rồi vận hành và bán thêm dịch vụ. Mỗi tầng dựng từ bản vẽ 2D, không cần mô hình BIM. Số liệu là mô phỏng.',
    },
    {
      ms: 13000,
      run() {
        spin(false);
        app.showTab('money');
        spot('.money-kpis');
      },
      t: 'Mỗi tháng đang mất bao nhiêu tiền?',
      s: 'Mỗi khối tô theo ngày hết hợp đồng, đỏ là ô chưa có khách. Chủ tòa thấy ngay tiền đang thu, tiền bỏ lỡ và tầng nào sắp trống.',
    },
    {
      ms: 15000,
      when: vacantOffice,
      run() {
        X.big = units().find((u) => u.floor === state.building.demoFloor && u.sign && isOffice(u)) || app.money.showcase();
        if (!X.big) return;
        app.money.openPlan(X.big.id, 'split');
        X.plan = app.money.compare(X.big).best;
        spot('.plan-card');
      },
      t: () => (X.big?.sign ? `Nếu ${esc(X.big.sign)} trả lại cả tầng ${X.big.floor} thì sao?` : 'Ô lớn khó cho thuê: chờ, giảm giá hay chia nhỏ?'),
      s: () => `Vách, cửa, chỗ ngồi của từng ô mới hiện ngay trên 3D. So bằng tiền sau 3 năm, máy đề xuất <b>${esc((X.plan?.name || 'chia nhỏ').toLowerCase())}</b>. PCCC và thoát nạn vẫn cần đơn vị thiết kế xác nhận.`,
    },
    {
      ms: 12000,
      run() {
        app.money.closePreview();
        app.goBuilding();
        app.showTab('admin');
      },
      t: 'Khách nào đang quan tâm ô nào?',
      s: 'Lượt xem, thời gian xem, khách để lại thông tin và yêu cầu giữ chỗ của môi giới nằm một chỗ. Sửa giá, trạng thái là mô hình đổi theo.',
    },
    {
      ms: 12000,
      run() {
        app.showTab('deals');
        spot('#p-deals .deals');
      },
      t: 'Trả giá có tính toán, không trả theo cảm tính',
      s: 'Khách xin giảm giá, hệ thống gợi ý cách trả lời có giá trị tương đương như thêm tháng miễn phí hay kéo dài hợp đồng. Dưới mức sàn thì phải duyệt.',
    },
    {
      ms: 16000,
      when: vacantOffice,
      async run() {
        spot(null);
        app.goBuilding();
        X.before = filled();
        app.showTab('overview');
        click('#p-overview [data-x="pack"]');
        await sleep(900);
        click('dialog [data-all="use"]') || click('dialog [data-all="all"]');
        fill(dialog(), { client: 'Doanh nghiệp DN-88 (mô phỏng)' });
      },
      t: 'Khách lớn muốn thuê nhiều tầng',
      s: 'Chọn tầng là có giá theo gói, diện tích, tiền thuê mỗi tháng và lịch bàn giao từng đợt khi khách cũ hết hạn. Mức giảm do chủ tòa đặt.',
    },
    {
      keep: true, // sends the form the last step filled in
      ms: 14000,
      when: vacantOffice,
      async run() {
        X.sent = state.desk.packages().length;
        send();
        await sleep(300);
        closeDialogs();
        ops('contracts');
        X.pack = state.desk.packages().length > X.sent ? state.desk.packages()[0].id : null;
        spot('#p-ops .item');
        await sleep(2500);
        T.dirty = true;
        click(`[data-s="p-ok"][data-id="${X.pack}"]`);
        spot('#p-ops .item');
        await sleep(2500);
        click(`[data-s="p-sign"][data-id="${X.pack}"]`);
        spot('#p-ops .item');
      },
      t: () => `Duyệt, ký: lấp đầy từ ${fmt(X.before * 100)}% lên ${fmt(filled() * 100)}%`,
      s: 'Vừa ký xong, các tầng trên mô hình đổi màu, dòng tiền và danh sách bàn giao cập nhật theo. Không ai phải nhập lại vào Excel.',
    },
    {
      ms: 12000,
      run() {
        app.goBuilding();
        ops('today');
        spot('.agenda-list');
      },
      t: 'Sáng mở máy là biết phải làm gì',
      s: 'Lịch xem, sự cố quá hạn, hóa đơn chưa thu, ô cần bàn giao gom thành một danh sách. Bấm vào dòng nào thì mở đúng phần đó.',
    },
    {
      ms: 11000,
      run() {
        ops('hand');
        spot('#p-ops .item');
      },
      t: 'Bàn giao có biên bản, có chữ ký hai bên',
      s: 'Kiểm từng mục cùng khách. Mục chưa đạt tự thành phiếu sửa cho kỹ thuật, không bị quên.',
    },
    {
      ms: 13000,
      run() {
        ops('bills');
        click('[data-s="i-make"]');
        spot('#p-ops .exp-bar');
      },
      t: 'Lập hóa đơn cả tòa trong một lần bấm',
      s: 'Tiền thuê, phí dịch vụ, gửi xe, điện nước, dịch vụ thêm được cộng tự động; công nợ chia theo số ngày quá hạn. Đây là thông báo thu phí, chưa phải hóa đơn điện tử.',
    },
    {
      ms: 11000,
      run() {
        ops('fix');
        spot('#p-ops .item');
      },
      t: 'Sự cố có hạn xử lý',
      s: 'Khách báo từ trang của họ, kỹ thuật nhận việc, quá hạn thì báo đỏ. Xử lý xong khách chấm điểm.',
    },
    {
      ms: 14000,
      run() {
        ops('serv');
        spot('#p-ops .block:nth-of-type(4)');
      },
      t: () => `Bán thêm dịch vụ: ${app.big(state.desk.serviceIncome().total)}/tháng`,
      s: 'Vệ sinh, internet, chỗ đỗ xe, sạc điện, lễ tân. Hệ thống chỉ ra khách lớn nào chưa dùng dịch vụ nào để đội cho thuê chào thêm.',
    },
    {
      ms: 12000,
      run() {
        spot(null);
        app.goBuilding();
        app.showTab('overview');
        spin(true);
      },
      t: 'Phần nào chạy thật, phần nào cần triển khai?',
      s: 'Dựng 3D từ bản vẽ, chia ô, tính tiền và quy trình là phần mềm chạy thật. Đăng nhập, dữ liệu dùng chung, gửi tin và hóa đơn điện tử cần máy chủ, làm ở bước PoC.',
    },
  ];

  const tenant = () => [
    {
      ms: 9000,
      run() {
        app.goBuilding();
        app.showTab('overview');
        spin(true);
      },
      t: say('Tìm văn phòng mà chưa phải đi xem', 'Find an office before visiting'),
      s: say('Kịch bản cho <b>khách thuê</b>: tìm, so sánh, đi thử trong ô, đặt lịch, rồi dùng dịch vụ sau khi dọn vào. Giá và hợp đồng là mô phỏng.', 'The <b>tenant</b> story: search, compare, walk inside, book a visit, then live in the building. Prices and contracts are simulated.'),
    },
    {
      ms: 14000,
      when: () => app.allowed('city'),
      async run() {
        spin(false);
        await searchCity(25);
      },
      t: say('25 người thì thuê ở đâu?', 'Where do 25 people fit?'),
      s: say('Máy xếp thử bàn ghế vào từng ô trống của bốn tòa rồi xếp hạng theo số chỗ và tổng chi phí mỗi tháng, đã gồm phí, gửi xe và VAT.', 'Every vacant unit in four buildings is test-fitted, then ranked by seats and all-in monthly cost.'),
    },
    {
      ms: 15000,
      when: () => app.allowed('city'),
      async run() {
        app.setPicks([]);
        const seen = new Set();
        for (const b of $$('#p-city .city-row [data-x="cmp"]')) {
          if (seen.has(b.dataset.bid) || seen.size >= 3) continue;
          seen.add(b.dataset.bid);
        }
        for (const id of seen) click(`#p-city .city-row [data-x="cmp"][data-bid="${id}"]`);
        await sleep(700);
        click('.cmp-tray [data-x="cmp-open"]');
        await until(() => q('dialog .cmp-table'), 6000);
      },
      t: say('Đặt cạnh nhau, tải về trình sếp duyệt', 'Side by side, ready for approval'),
      s: say('Chi phí mỗi người, tiền cọc, hướng nhìn, nắng chiều, phí gửi xe. Bảng tải về có sẵn chỗ ký cho kế toán và người duyệt.', 'Cost per person, deposit, outlook, afternoon sun and parking. The download has room for signatures.'),
    },
    {
      ms: 12000,
      when: vacantOffice,
      async run() {
        closeDialogs();
        app.setPicks([]);
        spot(null);
        await findBest(30);
        spot('.need-card');
      },
      t: say('Nhập nhu cầu, tầng phù hợp sáng lên', 'State your needs, matching floors light up'),
      s: () => say(`30 người, 1 phòng họp, có pantry. Trong tòa này có <b>${X.fits?.length || 0} ô</b> xếp vừa.`, `30 people, a meeting room and a pantry. Units that fit in this building: <b>${X.fits?.length || 0}</b>.`),
    },
    {
      ms: 14000,
      when: () => !!anyVacant(),
      run() {
        X.unit ||= anyVacant();
        state.needOn = hasDesks(X.unit);
        app.selectUnit(X.unit.id);
        spot('#p-unit .cost-t');
      },
      t: () => `${say('Ô', 'Unit')} ${esc(X.unit.id)} · ${fmt(X.unit.area)} m² · ${useLabel(X.unit.use, state.lang)}`,
      s: say('Diện tích, hướng cửa, số chỗ và chi phí trọn gói mỗi tháng. Không phải gọi điện hỏi từng khoản.', 'Area, orientation, seats and the full monthly cost, without a phone call for each figure.'),
    },
    {
      ms: 12000,
      when: vacantOffice,
      run: furnish,
      t: say('Tự kê thử nội thất', 'Try your own layout'),
      s: say('Kéo thả bàn, phòng họp, pantry. Số chỗ được tính lại ngay và máy báo khi đặt sai. Gửi phương án cho đồng nghiệp bằng một link.', 'Drag desks, rooms and a pantry. Seats update at once, wrong placements are flagged, and the layout travels in a link.'),
    },
    {
      ms: 13000,
      when: () => !!anyVacant(),
      run() {
        unfurnish();
        app.sun(true);
        app.playDay({ from: 7, to: 17.5, ms: 11000 });
      },
      t: say('Chiều có bị nắng gắt không?', 'Will the afternoon sun be harsh?'),
      s: say('Màu trên sàn là số giờ nắng trực tiếp, đã tính bóng của nhà xung quanh lấy từ OpenStreetMap.', 'Floor colour is hours of direct sun, including shade from neighbouring buildings in OpenStreetMap.'),
    },
    {
      ms: 15000,
      when: () => !!anyVacant(),
      async run() {
        state.playing = false;
        app.sun(false);
        app.hour(15);
        app.lookOut(X.unit);
        await sleep(3500);
        scene.walkAhead(5);
      },
      t: say('Bước vào trong, đi tới cửa sổ', 'Step inside and walk to the window'),
      s: say('Bấm vào sàn để đi, kéo để nhìn quanh. Trần, đèn và mặt sàn là minh họa, không phải ảnh chụp thật.', 'Click the floor to walk, drag to look around. Ceiling, lamps and finishes are illustrative.'),
    },
    {
      ms: 14000,
      when: () => !!anyVacant(),
      async run() {
        app.selectUnit(X.unit.id);
        await sleep(600);
        click('#btn-lead');
        const d = new Date(Date.now() + 86400000 * 2);
        if (!d.getDay()) d.setDate(d.getDate() + 1); // no viewings on Sunday
        const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        fill(dialog(), { name: 'Khách K (mô phỏng)', company: 'Doanh nghiệp DN-88 (mô phỏng)', phone: '0900 000 088', people: 30, date: iso });
        const time = q('dialog [name="time"]');
        if (time?.options[2]) time.selectedIndex = 2;
      },
      t: say('Ưng thì chọn giờ xem ngay', 'Like it? Pick a viewing time'),
      s: say('Chỉ hiện các giờ còn trống. Đội cho thuê xác nhận là hai bên có lịch, khỏi nhắn qua nhắn lại.', 'Only free times are offered. Once the leasing team confirms, both sides have it in the calendar.'),
    },
    {
      keep: true, // sends the form the last step filled in
      ms: 14000,
      when: () => app.allowed('home'),
      async run() {
        send();
        closeDialogs();
        app.hour(15);
        app.goBuilding();
        app.showTab('home');
        await sleep(300);
        spot(block('#p-home', 'Hóa đơn') || block('#p-home', 'Bills'));
      },
      t: say('Dọn vào rồi: mọi thứ ở mục “Của tôi”', 'After moving in: everything under “My space”'),
      s: say('Xem hợp đồng, tiền cọc, từng dòng trong hóa đơn và báo đã chuyển khoản. Bản thật mỗi khách có tài khoản riêng.', 'Contract, deposit, each line of the bill, and a button to report a transfer. The real product has a login per tenant.'),
    },
    {
      ms: 12000,
      when: () => app.allowed('home'),
      async run() {
        const f = q('#p-home [data-form="ticket"]');
        if (!f) return;
        spot(f);
        fill(f, { text: 'Điều hòa phòng họp không mát' });
        await sleep(1800);
        f.requestSubmit();
        spot(block('#p-home', 'Báo sự cố') || block('#p-home', 'Report'));
      },
      t: say('Điều hòa hỏng? Báo một lần, có hạn xử lý', 'Air conditioning down? Report once'),
      s: say('Phiếu tới thẳng đội kỹ thuật, kèm giờ phải xong. Khách theo dõi được và chấm điểm sau khi xử lý.', 'The ticket goes to the technicians with a deadline. Tenants follow it and rate the result.'),
    },
    {
      ms: 13000,
      when: () => app.allowed('home'),
      run() {
        spot(block('#p-home', 'Dịch vụ thêm') || block('#p-home', 'Extra services'));
      },
      t: say('Cần thêm dịch vụ thì tự đăng ký', 'Need more? Subscribe yourself'),
      s: say('Vệ sinh, internet, chỗ đỗ xe, phòng họp theo giờ. Tiền vào hóa đơn kỳ tới, không cần làm thêm hợp đồng.', 'Cleaning, internet, parking, rooms by the hour. It goes on the next bill, no extra contract.'),
    },
    {
      ms: 10000,
      run() {
        spot(null);
        closeDialogs();
        app.goBuilding();
        app.showTab('overview');
        spin(true);
      },
      t: say('Mở bằng một link, không cần cài đặt', 'One link, nothing to install'),
      s: say('Chạy trên điện thoại và máy tính, tiếng Việt và tiếng Anh, nhúng được vào website tòa nhà.', 'Runs on phones and computers, in Vietnamese and English, and embeds in the building website.'),
    },
  ];

  const broker = () => [
    {
      ms: 11000,
      run() {
        app.goBuilding();
        app.showTab('broker');
        spot('#p-broker .kpis');
      },
      t: 'Bàn làm việc riêng của môi giới',
      s: 'Kịch bản cho <b>môi giới</b>: đăng ký khách, chọn ô, gửi đề xuất, giữ chỗ, nhận hoa hồng. Mỗi đơn vị chỉ thấy số liệu của mình. Dữ liệu là mô phỏng.',
    },
    {
      ms: 14000,
      async run() {
        click('#p-broker [data-b="client"]');
        await sleep(500);
        fill(dialog(), { company: 'Doanh nghiệp DN-88 (mô phỏng)', name: 'Khách K (mô phỏng)', phone: '0900 000 088', people: 30, need: 'Cần 30 chỗ, 1 phòng họp, dọn vào trong quý tới' });
      },
      t: 'Đăng ký khách trước để không bị mất khách',
      s: () => `Ai đăng ký trước được bảo vệ ${state.store.settings().protectDays} ngày. Hệ thống so trùng theo số điện thoại và tên công ty, kể cả khi gõ khác nhau.`,
    },
    {
      keep: true, // sends the form the last step filled in
      ms: 13000,
      when: () => app.allowed('city'),
      async run() {
        send();
        closeDialogs();
        await searchCity(30);
      },
      t: 'Tìm một lần ở cả bốn tòa',
      s: 'Nhập số người và ngân sách của khách, ra ngay các ô xếp vừa kèm tổng chi phí. Không phải mở từng file Excel của từng tòa.',
    },
    {
      ms: 13000,
      when: vacantOffice,
      async run() {
        await findBest(30);
        app.selectUnit(X.unit.id);
        await sleep(300);
        spot('.broker-card');
      },
      t: () => `Ô ${esc(X.unit.id)}: biết ngay hoa hồng và ai đang giữ`,
      s: 'Phần này chỉ môi giới thấy. Khách mở cùng ô đó sẽ không thấy hoa hồng.',
    },
    {
      ms: 12000,
      when: vacantOffice,
      run: furnish,
      t: 'Kê thử đúng ý khách ngay lúc gọi điện',
      s: 'Thêm lễ tân, sofa, buồng gọi; số chỗ tính lại tức thì. Khách hình dung được chỗ ngồi trước khi đi xem.',
    },
    {
      ms: 13000,
      when: vacantOffice,
      async run() {
        unfurnish();
        state.shortlist = [];
        for (const u of [X.unit, X.second].filter(Boolean)) {
          app.selectUnit(u.id);
          await sleep(500);
          click(`.broker-card [data-b="short"]`);
          await sleep(900);
        }
        app.showTab('broker');
        spot(block('#p-broker', 'Bộ đề xuất'));
      },
      t: 'Gom vài ô thành một bộ đề xuất',
      s: 'Gửi khách một link duy nhất, trong đó có các ô đã chọn, mặt bằng và phương án nội thất. Dán được vào Zalo.',
    },
    {
      ms: 14000,
      when: vacantOffice,
      async run() {
        state.ref = state.me;
        state.proposal = state.shortlist.map((x) => ({ unit: x.unit, layout: null }));
        app.role('tenant');
        app.goBuilding();
        app.showTab('overview');
        await sleep(200);
        spot('.proposal');
      },
      t: 'Khách mở link sẽ thấy thế này',
      s: () => `Đề xuất kèm tên và số của <b>${esc(partnerById(state.me)?.name || state.me)}</b>. Khách để lại thông tin thì được tính cho môi giới gửi link.`,
    },
    {
      ms: 13000,
      when: vacantOffice,
      async run() {
        state.ref = T.keep.ref;
        state.proposal = T.keep.proposal;
        app.role('broker');
        app.selectUnit(X.unit.id);
        await sleep(400);
        click('.broker-card [data-b="hold"]');
        await sleep(300);
        fill(dialog(), { note: 'Khách đã xem 3D, chờ duyệt ngân sách' });
      },
      t: 'Khách ưng: xin giữ chỗ',
      s: 'Gửi yêu cầu kèm tên khách và số ngày. Ô chưa đổi trạng thái cho tới khi chủ tòa duyệt, nên không có chuyện giữ chỗ miệng.',
    },
    {
      keep: true, // sends the form the last step filled in
      ms: 14000,
      when: vacantOffice,
      async run() {
        send();
        closeDialogs();
        app.role('owner');
        app.showTab('admin');
        const h = state.store.holds({ unit: X.unit.id }).find((x) => x.partner === state.me && x.status === 'pending');
        const b = h && q(`[data-b="approve"][data-id="${h.id}"]`);
        spot(b?.closest('.adm-item') || '#adm-holds');
        await sleep(3500);
        T.dirty = true;
        X.held = click(b);
        spot('#adm-holds');
      },
      t: () => (X.held ? `Chủ tòa duyệt, ô ${esc(X.unit.id)} chuyển sang đang giữ` : 'Chủ tòa duyệt yêu cầu ở màn hình của họ'),
      s: 'Đơn vị khác nhìn thấy ô đã có người giữ. Hết hạn mà chưa ký thì ô tự trống trở lại.',
    },
    {
      ms: 12000,
      run() {
        app.role('owner');
        ops('visits');
        spot('#p-ops .item');
      },
      t: 'Lịch xem không bị chồng nhau',
      s: 'Khách của môi giới và khách tự tìm đến dùng chung một lịch. Đổi giờ hay xác nhận thì tin báo được soạn sẵn; bản demo không gửi tin thật.',
    },
    {
      ms: 12000,
      run() {
        ops('contracts');
        spot(block('#p-ops', 'Hoa hồng'));
      },
      t: 'Ký xong, hoa hồng có trong sổ',
      s: 'Chủ tòa thấy khoản nào chưa chi, tính theo tỷ lệ đã thỏa thuận. Môi giới khỏi phải nhắc.',
    },
    {
      ms: 13000,
      run() {
        app.role('broker');
        T.me = state.me;
        state.me = 'KENH01';
        app.showTab('broker');
        spot(block('#p-broker', 'Link có mã'));
      },
      t: 'Sàn tin đăng cũng là một kênh',
      s: 'Kênh nhận mã nhúng và danh sách ô trống dạng CSV hoặc JSON, mỗi ô kèm link 3D. Biết kênh nào thật sự mang khách về.',
    },
    {
      ms: 11000,
      run() {
        spot(null);
        app.goBuilding();
        state.me = T.keep.me;
        app.showTab('broker');
        spin(true);
      },
      t: 'Môi giới bán nhanh hơn, chủ tòa kiểm soát được',
      s: 'Link, bộ đề xuất và phương án nội thất chạy thật. Nhiều đơn vị dùng chung dữ liệu trên các máy khác nhau cần máy chủ, làm ở bước PoC.',
    },
  ];

  const SCRIPTS = { owner, tenant, broker };
  const steps = (role) => SCRIPTS[role]().filter((s) => !s.when || s.when());
  const seconds = (role) => Math.round(steps(role).reduce((s, x) => s + x.ms, 0) / 1000);

  // ---------------------------------------------------------------- running and stopping
  async function run(role) {
    if (T) stop();
    app.furnish()?.close();
    closeDialogs();
    for (const k of Object.keys(X)) delete X[k];
    const t = (T = { paused: false, next: false, furnishing: false, dirty: false });
    t.keep = { role: state.role, me: state.me, ref: state.ref, proposal: state.proposal, shortlist: [...state.shortlist], need: { ...state.need }, needOn: state.needOn, hour: state.hour, picks: app.picks(), staff: app.staff('manager'), floor: state.floor, unit: state.unit };
    beginDraft();
    state.tour = t;
    document.body.classList.add('touring');
    app.sun(false);
    state.needOn = false;
    app.hour(15);
    if (role === 'broker' && partnerById(state.me)?.type !== 'broker') state.me = 'MG01';
    app.role(role);
    app.toolbar();
    try {
      const list = steps(role);
      for (const [i, s] of list.entries()) {
        t.next = false;
        const read = (x) => {
          try {
            return typeof x === 'function' ? x() : x;
          } catch {
            return '';
          }
        };
        const t0 = performance.now();
        // the step before this one may have been left out, so never count on it to tidy up
        if (!s.keep) closeDialogs();
        app.setPicks([]);
        // the words come first when they do not depend on what the step finds out
        if (typeof s.t === 'string' && typeof s.s === 'string') {
          caption({ title: s.t, text: s.s }, i, list.length);
        }
        await s.run();
        alive(t);
        caption({ title: read(s.t), text: read(s.s) }, i, list.length);
        // preparing the screen counts, but leave time to read
        await sleep(Math.max(s.ms - (performance.now() - t0), 6000), { skip: true });
      }
      stop();
    } catch (err) {
      if (err instanceof Stop) return; // stopped by the user
      console.error('tour', err);
      if (T === t) stop();
    }
  }
  function stop() {
    const t = T;
    if (!t) return;
    unfurnish();
    T = null;
    state.tour = null;
    state.playing = false;
    spin(false);
    spot(null);
    closeDialogs();
    cap.hidden = true;
    cap.innerHTML = '';
    document.body.classList.remove('touring');
    app.money.closePreview();
    const K = t.keep;
    Object.assign(state, { me: K.me, ref: K.ref, proposal: K.proposal, shortlist: K.shortlist, need: K.need, needOn: K.needOn, needResults: null });
    app.setPicks(K.picks);
    app.staff(K.staff);
    app.sun(false);
    app.hour(K.hour);
    endDraft();
    app.restore(K, t.dirty);
  }
  return { run, stop, seconds, count: (role) => steps(role).length, running: () => !!T };
}
