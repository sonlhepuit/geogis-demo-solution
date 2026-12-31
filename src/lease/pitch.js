// Leasing Twin: what a salesperson can truthfully say about a unit, a floor or several floors, and what to say up front.
// Every sentence comes from the drawing, the sun and neighbour calculation or the landlord's answers. Runs in Node.
import { compass8 } from './plan.js';

const nf = (v, d = 0) => v.toLocaleString('vi-VN', { maximumFractionDigits: d });
const sum = (l, f) => l.reduce((s, x) => s + f(x), 0);

export function unitPitch({ L, cmp, unit, rooms, info }) {
  const good = [];
  const warn = [];
  const wins = rooms.flatMap((r) => r.windows);
  const face = [...new Set(wins.map((w) => cmp(compass8(w.bearing))))];
  const decks = rooms.flatMap((r) => r.balconies);
  const beds = rooms.filter((r) => r.kind === 'bed');
  const live = rooms.filter((r) => !['wc', 'store'].includes(r.kind));
  const door = rooms.flatMap((r) => r.doors).find((d) => !d.to.room);
  const lead = `${nf(unit.area)} m²${beds.length ? `, ${beds.length} ${L('phòng ngủ', beds.length > 1 ? 'bedrooms' : 'bedroom')}` : ''}${rooms.length > 1 ? `, ${rooms.length} ${L('phòng', 'rooms')}` : ''}, ${L('tầng', 'floor')} ${unit.floor}${door ? `, ${L('cửa chính hướng', 'entrance faces')} ${cmp(compass8(door.bearing))}` : ''}${unit.ready ? `, ${L('nhận từ', 'available from')} ${unit.ready}` : ''}`;
  if (face.length > 1) good.push(L(`Nhìn ${face.length} hướng: ${face.join(', ')}`, `Looks ${face.length} ways: ${face.join(', ')}`));
  else if (face.length) good.push(L(`Cửa sổ hướng ${face[0]}`, `Windows face ${face[0]}`));
  if (decks.length) good.push(L(`Ban công ${nf(sum(decks, (d) => d.area), 1)} m² hướng ${[...new Set(decks.map((d) => cmp(compass8(d.bearing))))].join(', ')}, ra từ ${rooms.filter((r) => r.balconies.length).map((r) => r.name.toLowerCase()).join(', ')}`, `Balcony of ${nf(sum(decks, (d) => d.area), 1)} m² facing ${[...new Set(decks.map((d) => cmp(compass8(d.bearing))))].join(', ')}, off the ${rooms.filter((r) => r.balconies.length).map((r) => r.name.toLowerCase()).join(', ')}`));
  if (beds.length && beds.every((r) => r.windows.length)) good.push(L('Phòng ngủ nào cũng có cửa sổ', 'Every bedroom has a window'));
  const biggest = rooms.reduce((a, b) => (b.wall > a.wall ? b : a), rooms[0]);
  if (biggest?.wall >= 3) good.push(L(`Có mảng tường trống dài ${nf(biggest.wall, 1)} m để kê đồ`, `A free wall of ${nf(biggest.wall, 1)} m for furniture`));
  const sun = (k) => Math.max(0, ...live.map((r) => r.facts.sun[k]));
  if (sun('morning') >= 1.5) good.push(L(`Có nắng sáng khoảng ${nf(sun('morning'), 1)} giờ`, `About ${nf(sun('morning'), 1)} h of morning sun`));
  if (wins.length && sun('afternoon') < 1) good.push(L('Gần như không bị nắng chiều', 'Hardly any afternoon sun'));
  const views = live.map((r) => r.facts.view).filter((v) => v != null);
  if (views.length && Math.max(...views) === Infinity) good.push(L('Có phòng nhìn thoáng trên 200 m', 'A clear view of over 200 m from at least one room'));
  for (const k of ['furniture', 'net', 'term']) {
    const x = info.rows.find((y) => y.k === k);
    if (x?.value) good.push(`${L(...x.name)}: ${x.value}`);
  }
  if (sun('afternoon') >= 2) warn.push(L(`Nắng chiều khoảng ${nf(sun('afternoon'), 1)} giờ, cần rèm`, `About ${nf(sun('afternoon'), 1)} h of afternoon sun: blinds needed`));
  const dark = live.filter((r) => !r.windows.length);
  if (dark.length) warn.push(L(`Không có cửa sổ: ${dark.map((r) => r.name).join(', ')}`, `No window: ${dark.map((r) => r.name).join(', ')}`));
  if (views.length && Math.min(...views) < 25) warn.push(L(`Có phòng nhìn vào nhà khác cách khoảng ${nf(Math.min(...views))} m`, `One room faces another building about ${nf(Math.min(...views))} m away`));
  const cols = sum(rooms, (r) => r.columns);
  if (cols) warn.push(L(`Có ${cols} cột trong hoặc sát phòng`, `${cols} columns in or beside the rooms`));
  if (rooms.some((r) => r.guess && r.kind !== 'main')) warn.push(L('Tên vài phòng do máy đoán, nên kiểm lại', 'Some room names are guesses, check them'));
  if (info.missing.length) warn.push(L(`Chưa có thông tin: ${info.missing.map((x) => x.name[0].toLowerCase()).join('; ')}`, `Not known yet: ${info.missing.map((x) => x.name[1].toLowerCase()).join('; ')}`));
  return { lead, good, warn };
}

// several floors, or one: list = [{ f, units, facts }]
export function areaPitch({ L, cmp, list, units, info, rooms }) {
  const good = [];
  const warn = [];
  const area = sum(units, (u) => u.area);
  const free = units.filter((u) => u.status === 'vacant');
  const lead = `${nf(area)} m², ${list.length} ${L('tầng', list.length > 1 ? 'floors' : 'floor')}, ${units.length} ${L('ô', 'units')}, ${L('đang trống', 'vacant')} ${nf(sum(free, (u) => u.area))} m²`;
  const sides = [...new Set(list.flatMap((x) => x.facts.sides.map((s) => s.side)))];
  if (sides.length) good.push(L(`Mặt kính ${sides.length} phía: ${sides.map(cmp).join(', ')}`, `Glass on ${sides.length} sides: ${sides.map(cmp).join(', ')}`));
  const big = list.reduce((a, b) => (b.facts.rented > a.facts.rented ? b : a), list[0]);
  if (big) good.push(L(`Mặt sàn ${nf(big.facts.size[0], 1)} × ${nf(big.facts.size[1], 1)} m, tầng cao ${nf(big.f.h, 1)} m`, `Floor plate ${nf(big.facts.size[0], 1)} × ${nf(big.facts.size[1], 1)} m, storey height ${nf(big.f.h, 1)} m`));
  const decks = sum(list, (x) => x.facts.balconies);
  if (decks) good.push(L(`${decks} ban công`, `${decks} balconies`));
  const whole = list.filter((x) => x.units.every((u) => u.status === 'vacant'));
  if (whole.length) good.push(L(`Trống trọn tầng: ${whole.map((x) => x.f.n).join(', ')}`, `Entirely vacant: floor ${whole.map((x) => x.f.n).join(', ')}`));
  const sizes = units.map((u) => u.area);
  if (units.length > 1) good.push(L(`Ô từ ${nf(Math.min(...sizes))} đến ${nf(Math.max(...sizes))} m²`, `Units from ${nf(Math.min(...sizes))} to ${nf(Math.max(...sizes))} m²`));
  for (const k of ['power', 'fire', 'guard', 'term']) {
    const x = info.rows.find((y) => y.k === k);
    if (x?.value) good.push(`${L(...x.name)}: ${x.value}`);
  }
  const hot = [...new Set(list.flatMap((x) => x.facts.sides.filter((s) => s.sun.afternoon >= 2).map((s) => s.side)))];
  if (hot.length) warn.push(L(`Nắng chiều ở mặt ${hot.map(cmp).join(', ')}`, `Afternoon sun on the ${hot.map(cmp).join(', ')} side`));
  const taken = units.length - free.length;
  if (taken) warn.push(L(`${taken} ô chưa trống, muốn thuê trọn phải nhận theo đợt`, `${taken} units are not vacant: a full letting comes in stages`));
  const dark = units.filter((u) => rooms(u).every((r) => !r.windows.length));
  if (dark.length) warn.push(L(`${dark.length} ô không có cửa sổ`, `${dark.length} units have no window`));
  if (info.missing.length) warn.push(L(`Chưa có thông tin: ${info.missing.map((x) => x.name[0].toLowerCase()).join('; ')}`, `Not known yet: ${info.missing.map((x) => x.name[1].toLowerCase()).join('; ')}`));
  return { lead, good, warn };
}
