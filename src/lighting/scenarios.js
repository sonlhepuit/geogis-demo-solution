// Scripted demo scenarios: each injects a realistic situation into the engine so the
// presenter can show detection, correlation, rules, work orders and field work.
import { distanceM } from '../shared/map.js';
import { isNight } from './engine.js';

const pick = (arr, rand) => arr[Math.floor(rand() * arr.length)];
const mainRoute = (e) => {
  const counts = new Map();
  for (const l of e.lights) if (['primary', 'secondary', 'trunk', 'tertiary'].includes(l.cls) && l.smart) counts.set(l.route, (counts.get(l.route) || 0) + 1);
  const sorted = [...counts.entries()].filter(([r]) => !e.routes[r].name.startsWith('Phố nội bộ')).sort((a, b) => b[1] - a[1]);
  return sorted.length ? sorted[Math.floor(e.rand() * Math.min(4, sorted.length))][0] : 0;
};

export const SCENARIOS = [
  {
    id: 'phase',
    icon: '⚡',
    name: 'Tủ điện mất pha',
    desc: 'Một tủ mất nguồn: cả nhóm đèn tắt. Hệ thống gom các đèn vào một sự cố gốc, luật tạo lệnh khẩn và giao thợ gần nhất.',
    run(e) {
      const c = pick(e.cabinets.filter((x) => !x.fault), e.rand);
      c.fault = 'phase_loss';
      e.log(`[Kịch bản] ${c.name} mất pha L1–L3.`, 'scenario');
      return { focus: { type: 'cabinet', id: c.id }, coord: c.coord };
    },
  },
  {
    id: 'storm',
    icon: '⛈',
    name: 'Giông sét: hỏng đèn hàng loạt',
    desc: '6–10 đèn trong một phường hỏng driver sau giông. Đèn trục chính tự tạo lệnh ưu tiên cao.',
    run(e) {
      const z = Math.floor(e.rand() * e.zones.length);
      const ls = e.lights.filter((l) => l.zone === z && !l.fault);
      const n = 6 + Math.floor(e.rand() * 5);
      for (let i = 0; i < n && ls.length; i++) ls.splice(Math.floor(e.rand() * ls.length), 1)[0].fault = 'lamp_fail';
      e.log(`[Kịch bản] Giông sét tại ${e.zones[z].name}: ${n} đèn hỏng driver.`, 'scenario');
      return { focus: { type: 'zone', id: z } };
    },
  },
  {
    id: 'overvolt',
    icon: '📈',
    name: 'Quá áp trên tuyến',
    desc: 'Điện áp lưới tăng lên ~255 V trên một tuyến: hàng loạt cảnh báo quá áp theo ngưỡng tiêu chuẩn.',
    run(e) {
      const r = mainRoute(e);
      e.routes[r].vOffset = 25;
      e.log(`[Kịch bản] Điện áp tuyến ${e.routes[r].name} tăng lên ~255 V.`, 'scenario');
      return { focus: { type: 'route', id: r } };
    },
  },
  {
    id: 'gateway',
    icon: '📡',
    name: 'Mất kết nối gateway khu vực',
    desc: 'Gateway NB-IoT/LoRaWAN của một phường mất kết nối: đèn vẫn chạy lịch đã nạp, nhưng mất giám sát.',
    run(e) {
      const z = pick(e.zones.filter((x) => !x.gatewayDown), e.rand);
      z.gatewayDown = true;
      e.log(`[Kịch bản] Gateway ${z.name} mất kết nối.`, 'scenario');
      return { focus: { type: 'zone', id: z.id } };
    },
  },
  {
    id: 'tilt',
    icon: '🚗',
    name: 'Va chạm: cột đèn nghiêng',
    desc: 'Cảm biến nghiêng báo cột lệch 14°: cảnh báo nghiêm trọng, báo IOC và giao thợ khẩn.',
    run(e) {
      const l = pick(e.lights.filter((x) => x.sensors.includes('tilt') && !x.fault), e.rand) || pick(e.lights, e.rand);
      l.tilt = 14;
      l.fault = 'tilt';
      e.log(`[Kịch bản] Cột ${l.code} trên ${l.routeName} bị xe va chạm, nghiêng 14°.`, 'scenario');
      return { focus: { type: 'light', id: l.id }, coord: l.coord };
    },
  },
  {
    id: 'door',
    icon: '🔓',
    name: 'Mở cửa tủ trái phép',
    desc: 'Cảm biến cửa tủ báo mở ngoài lịch bảo trì: cảnh báo an ninh tới bảo vệ và đội trực.',
    run(e) {
      const c = pick(e.cabinets.filter((x) => x.door !== 'open'), e.rand);
      c.door = 'open';
      e.log(`[Kịch bản] Cửa ${c.name} bị mở lúc không có lệnh bảo trì.`, 'scenario');
      return { focus: { type: 'cabinet', id: c.id }, coord: c.coord };
    },
  },
  {
    id: 'thermal',
    icon: '🌡',
    name: 'Quá nhiệt & hệ số công suất thấp',
    desc: 'Vài driver xuống cấp: nhiệt độ > 75 °C, PF < 0,85, công suất vượt định mức. Bắt được nhờ ngưỡng tham số.',
    run(e) {
      const ls = e.lights.filter((l) => l.smart && !l.fault);
      const kinds = ['over_temp', 'over_temp', 'low_pf', 'low_pf', 'over_power'];
      const hit = [];
      for (const k of kinds) {
        const l = ls.splice(Math.floor(e.rand() * ls.length), 1)[0];
        l.fault = k;
        hit.push(l);
      }
      e.log(`[Kịch bản] ${hit.length} driver xuống cấp: quá nhiệt, PF thấp, vượt công suất.`, 'scenario');
      return { focus: { type: 'lights', ids: hit.map((l) => l.id), label: 'Đèn có thông số bất thường' } };
    },
  },
  {
    id: 'dayburn',
    icon: '☀',
    name: 'Đèn sáng ban ngày',
    desc: 'Cảm biến quang/rơ-le kẹt: đèn sáng sau bình minh. Tua tới 07:30 để thấy cảnh báo.',
    run(e) {
      const ls = e.lights.filter((l) => !l.fault);
      const hit = [];
      for (let i = 0; i < 4; i++) {
        const l = ls.splice(Math.floor(e.rand() * ls.length), 1)[0];
        l.fault = 'day_burn';
        hit.push(l);
      }
      if (isNight(e.t)) e.jumpTo('07:30');
      e.log('[Kịch bản] 4 đèn kẹt rơ-le, vẫn sáng sau bình minh.', 'scenario');
      return { focus: { type: 'lights', ids: hit.map((l) => l.id), label: 'Đèn sáng ban ngày' } };
    },
  },
  {
    id: 'fog',
    icon: '🌫',
    name: 'Sương mù / mưa lớn',
    desc: 'Cảm biến môi trường báo tầm nhìn 150 m: luật tự tăng sáng 100% toàn khu trong 2 giờ.',
    run(e) {
      if (!isNight(e.t)) e.jumpTo('19:00');
      e.setEnv({ visibility: 150 });
      e.log('[Kịch bản] Sương mù dày, tầm nhìn còn 150 m.', 'scenario');
      return { focus: { type: 'city' } };
    },
  },
  {
    id: 'festival',
    icon: '🎉',
    name: 'Sự kiện: phố đi bộ / lễ hội',
    desc: 'Tăng sáng 100% một phường trong 3 giờ cho sự kiện, rồi tự trả về lịch.',
    run(e) {
      if (!isNight(e.t)) e.jumpTo('19:00');
      const z = Math.min(e.site.eventZone, e.zones.length - 1);
      e.setOverride({ type: 'zone', id: z }, 100, 180, 'Sự kiện lễ hội');
      return { focus: { type: 'zone', id: z } };
    },
  },
  {
    id: 'motion',
    icon: '🚶',
    name: 'Chiếu sáng thích ứng',
    desc: 'Tua tới 01:00 (đèn giảm sáng). Cảm biến phát hiện người/xe: đèn phía trước tự sáng lên rồi giảm lại.',
    run(e) {
      if (!(e.t % 1440 >= 0 && e.t % 1440 < 240)) e.jumpTo('01:00');
      const withSensor = e.lights.filter((l) => l.sensors.includes('motion'));
      const l = pick(withSensor, e.rand);
      if (l) {
        for (const o of e.lights) if (o.route === l.route && o.smart && distanceM(o.coord, l.coord) < 160) o.motionUntil = e.t + 20;
        e.log(`[Kịch bản] Phát hiện chuyển động trên ${l.routeName}: đèn trong 160 m sáng lên 20 phút.`, 'scenario');
      }
      return { focus: l ? { type: 'route', id: l.route } : { type: 'city' }, coord: l?.coord };
    },
  },
  {
    id: 'reset',
    icon: '↺',
    name: 'Khôi phục bình thường',
    desc: 'Xóa mọi sự cố mô phỏng, trả đèn về lịch, đóng tủ, khôi phục điện áp và thời tiết.',
    run(e) {
      for (const l of e.lights) {
        l.fault = null;
        l.override = null;
        l.vOffset = 0;
        l.dayOnMinutes = 0;
        if (l.tilt > 2) l.tilt = 0.4;
      }
      e.cabinets.forEach((c) => {
        c.fault = null;
        c.door = 'closed';
        c.vOffset = 0;
      });
      e.routes.forEach((r) => (r.vOffset = 0));
      e.zones.forEach((z) => (z.gatewayDown = false));
      e.setEnv({ visibility: 8000, aqi: 72 });
      e.log('[Kịch bản] Khôi phục toàn bộ về trạng thái bình thường.', 'scenario');
      return { focus: { type: 'city' } };
    },
  },
];

// Guided tour for presentations: a sequence of scenarios with pauses.
export const TOUR = ['phase', 'tilt', 'storm', 'overvolt', 'gateway', 'fog', 'motion'];
