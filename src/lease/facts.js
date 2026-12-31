// Leasing Twin: what a tenant wants to know and no drawing can tell: fittings, prices, rules, safety.
// The landlord fills it in per unit. Sample buildings come with simulated answers, own buildings start empty,
// and an empty answer is shown as "not given yet" with a way to ask.
export const GROUPS = [
  ['kit', '🔌 Trang thiết bị, bàn giao', '🔌 Fittings and handover'],
  ['cost', '💵 Các khoản phải trả thêm', '💵 Running costs'],
  ['terms', '📝 Điều kiện thuê', '📝 Terms'],
  ['rules', '🕒 Quy định sử dụng', '🕒 House rules'],
  ['safe', '🧯 An toàn', '🧯 Safety'],
  ['feel', '👂 Phải đo hoặc xem tận nơi', '👂 To check on site'],
];
const HOME = ['apartment'];
const WORK = ['office', 'room', 'retail'];
// [key, group, Vietnamese, English, uses (all when left out)]
export const FIELDS = [
  ['furniture', 'kit', 'Nội thất bàn giao', 'Furniture included'],
  ['ac', 'kit', 'Điều hòa', 'Air conditioning'],
  ['hot', 'kit', 'Nước nóng, thiết bị vệ sinh', 'Hot water, sanitary ware', HOME],
  ['kitchen', 'kit', 'Bếp, hút mùi, tủ lạnh', 'Kitchen, hood, fridge', HOME],
  ['laundry', 'kit', 'Chỗ giặt, phơi', 'Laundry', HOME],
  ['wc', 'kit', 'WC', 'Toilets', WORK],
  ['sockets', 'kit', 'Ổ cắm, công suất điện', 'Sockets, power supply'],
  ['net', 'kit', 'Internet', 'Internet'],
  ['floor', 'kit', 'Mặt sàn, tường, trần', 'Floor, walls, ceiling'],
  ['doors', 'kit', 'Loại cửa và khóa', 'Door type and lock'],
  ['glass', 'kit', 'Loại kính, rèm, cửa sổ mở được không', 'Glazing, blinds, opening windows'],
  ['rail', 'kit', 'Lan can, lưới an toàn ban công', 'Balcony railing, safety net', HOME],
  ['front', 'kit', 'Biển hiệu, mặt tiền', 'Signage, shop front', ['retail']],
  ['power', 'cost', 'Giá điện', 'Electricity'],
  ['water', 'cost', 'Giá nước', 'Water'],
  ['parking', 'cost', 'Gửi xe', 'Parking'],
  ['late', 'cost', 'Điều hòa ngoài giờ', 'After-hours cooling', WORK],
  ['deposit', 'terms', 'Đặt cọc', 'Deposit'],
  ['term', 'terms', 'Thời hạn thuê tối thiểu', 'Minimum term'],
  ['notice', 'terms', 'Báo trước khi trả', 'Notice period'],
  ['raise', 'terms', 'Tăng giá hằng năm', 'Yearly increase'],
  ['register', 'terms', 'Đăng ký tạm trú, đăng ký địa chỉ công ty', 'Residence or company address registration'],
  ['hours', 'rules', 'Giờ ra vào', 'Access hours'],
  ['guests', 'rules', 'Khách đến, ở lại', 'Visitors, overnight guests'],
  ['pets', 'rules', 'Thú nuôi', 'Pets', HOME],
  ['cooking', 'rules', 'Nấu ăn', 'Cooking'],
  ['changes', 'rules', 'Khoan tường, sửa chữa', 'Drilling and alterations'],
  ['exit', 'safe', 'Lối thoát hiểm', 'Escape routes'],
  ['fire', 'safe', 'Báo cháy, chữa cháy', 'Fire alarm and sprinklers'],
  ['guard', 'safe', 'Bảo vệ, camera, thẻ', 'Security, cameras, access cards'],
  ['noise', 'feel', 'Độ ồn ban ngày, ban đêm', 'Noise by day and night'],
  ['signal', 'feel', 'Sóng di động trong phòng', 'Mobile signal indoors'],
  ['state', 'feel', 'Tình trạng thực tế, ảnh chụp mới nhất', 'Actual condition, latest photos'],
];
export const fieldsOf = (use = 'office') => FIELDS.filter((f) => !f[4] || f[4].includes(use));

const money = (v) => `${Math.round(v).toLocaleString('vi-VN')} đ`;
// simulated answers of the sample buildings; what has to be measured on site stays empty on purpose
export function sampleFacts(use = 'office', p = {}) {
  const home = use === 'apartment';
  const both = {
    power: p.power && `${money(p.power)}/kWh, theo công tơ riêng`,
    water: p.water && `${money(p.water)}/m³`,
    parking: p.carFee && `Ô tô ${money(p.carFee)}/tháng, xe máy ${money(p.bikeFee || 0)}/tháng`,
    hours: home ? 'Ra vào 24/24 bằng thẻ' : (p.hours?.[use === 'retail' ? 'retail' : 'office'] || []).join(' đến ') || '',
    exit: 'Hai thang thoát hiểm có tăng áp trong lõi',
    fire: p.pccc?.[0] || '',
    guard: 'Bảo vệ 24/24, camera hành lang và sảnh, thẻ từ',
  };
  const by = {
    apartment: { furniture: 'Giường, tủ áo, sofa, bàn ăn', ac: 'Mỗi phòng ngủ và phòng khách một máy', hot: 'Bình nóng lạnh, vòi sen, bồn cầu, chậu rửa', kitchen: 'Bếp từ đôi, hút mùi, tủ lạnh', laundry: 'Chờ sẵn máy giặt ở WC, phơi ngoài ban công', sockets: 'Ổ đôi mỗi tường, aptomat riêng', net: 'Chờ sẵn cáp quang, khách tự chọn nhà mạng', floor: 'Sàn gỗ, WC lát gạch chống trơn', doors: 'Cửa chính chống cháy, khóa vân tay; cửa phòng gỗ công nghiệp', glass: 'Kính hộp hai lớp, cửa sổ mở hất, có rèm', rail: 'Kính cường lực, chưa có lưới', deposit: '2 tháng tiền thuê', term: '12 tháng', notice: '30 ngày', raise: 'Theo thỏa thuận khi gia hạn', register: 'Hỗ trợ đăng ký tạm trú', guests: 'Khách ở lại phải báo lễ tân', pets: 'Dưới 10 kg, có sổ tiêm', cooking: 'Được, dùng bếp từ', changes: 'Khoan tường phải báo trước' },
    room: { furniture: 'Bàn, ghế, tủ tài liệu', ac: 'Điều hòa trung tâm, chỉnh theo phòng', wc: 'WC chung cùng tầng, cạnh lõi thang', sockets: 'Hai ổ đôi mỗi chỗ ngồi', net: 'Wi-Fi và một cổng mạng dây mỗi bàn, đã gồm trong giá', floor: 'Thảm tấm, trần thả', doors: 'Cửa kính khung nhôm, khóa thẻ', glass: 'Kính cố định, rèm cuốn', deposit: '1 tháng tiền thuê', term: '1 tháng', notice: '15 ngày', raise: 'Không tăng trong kỳ hợp đồng', register: 'Được đăng ký địa chỉ công ty', guests: 'Khách ghi tên ở lễ tân', cooking: 'Không, có pantry chung', changes: 'Không khoan tường' },
    office: { furniture: 'Bàn giao trống, chưa có bàn ghế', ac: 'Điều hòa trung tâm tới từng khu', wc: 'WC chung cùng tầng, cạnh lõi thang', sockets: 'Tủ điện riêng, đi dây sàn nâng', net: 'Hai nhà mạng có sẵn ở phòng kỹ thuật tầng', floor: 'Sàn nâng, trần thả', doors: 'Cửa kính hai cánh, chờ lắp khóa từ', glass: 'Kính hộp Low-E cố định, khách lắp rèm', deposit: '3 tháng tiền thuê và phí', term: '24 tháng', notice: '90 ngày', raise: 'Theo hợp đồng', register: 'Được đăng ký địa chỉ công ty', guests: 'Khách lấy thẻ ở sảnh', cooking: 'Chỉ hâm nóng ở pantry', changes: 'Nộp bản vẽ, chờ duyệt' },
    retail: { furniture: 'Bàn giao thô', ac: 'Chờ sẵn đường nước lạnh', wc: 'WC chung khối thương mại', sockets: 'Tủ điện riêng ba pha', net: 'Khách tự đăng ký nhà mạng', floor: 'Sàn bê tông phẳng, trần hở', doors: 'Cửa kính hai cánh ra hành lang', glass: 'Kính cố định mặt ngoài', front: 'Một biển trên cửa, một ô ở bảng chỉ dẫn', deposit: '3 tháng tiền thuê và phí', term: '36 tháng', notice: '90 ngày', raise: 'Theo hợp đồng', register: 'Được đăng ký địa điểm kinh doanh', guests: 'Mở cửa cho khách theo giờ khối thương mại', cooking: 'Chỉ ô có đường hút mùi', changes: 'Nộp bản vẽ, chờ duyệt' },
  }[use] || {};
  if (!home && p.acHour) both.late = `${money(p.acHour)}/giờ`;
  return Object.fromEntries(Object.entries({ ...both, ...by }).filter(([, v]) => v));
}

// own answers win over the samples; an answer the landlord cleared stays empty
export function factsOf(unit, profile = null, lang = 'vi') {
  const use = unit.use || 'office';
  const base = profile ? sampleFacts(use, profile) : {};
  const own = unit.info || {};
  const rows = fieldsOf(use).map(([k, g, vi, en]) => ({ k, g, name: [vi, en], value: String(k in own ? own[k] : lang === 'en' ? inEnglish(base[k] || '') : base[k] || ''), sample: !(k in own) && !!base[k] }));
  return { rows, missing: rows.filter((r) => !r.value) };
}

// the simulated answers in English
const EN = {
  "Hai thang thoát hiểm có tăng áp trong lõi": "Two pressurised escape stairs in the core",
  "Bảo vệ 24/24, camera hành lang và sảnh, thẻ từ": "Guards 24/7, cameras in lobby and corridors, access cards",
  "Ra vào 24/24 bằng thẻ": "24/7 with a card",
  "Giường, tủ áo, sofa, bàn ăn": "Beds, wardrobe, sofa, dining table",
  "Mỗi phòng ngủ và phòng khách một máy": "One unit in each bedroom and the living room",
  "Bình nóng lạnh, vòi sen, bồn cầu, chậu rửa": "Water heater, shower, toilet, basin",
  "Bếp từ đôi, hút mùi, tủ lạnh": "Two-zone induction hob, hood, fridge",
  "Chờ sẵn máy giặt ở WC, phơi ngoài ban công": "Washer connection in the bathroom, drying on the balcony",
  "Ổ đôi mỗi tường, aptomat riêng": "Double socket on every wall, own breaker",
  "Chờ sẵn cáp quang, khách tự chọn nhà mạng": "Fibre ready, choose your own provider",
  "Sàn gỗ, WC lát gạch chống trơn": "Wood floor, non-slip tiles in the bathroom",
  "Cửa chính chống cháy, khóa vân tay; cửa phòng gỗ công nghiệp": "Fire-rated entrance with fingerprint lock; engineered-wood room doors",
  "Kính hộp hai lớp, cửa sổ mở hất, có rèm": "Double glazing, top-hung windows, blinds",
  "Kính cường lực, chưa có lưới": "Tempered glass, no safety net",
  "2 tháng tiền thuê": "2 months’ rent",
  "12 tháng": "12 months",
  "30 ngày": "30 days",
  "Theo thỏa thuận khi gia hạn": "Agreed on renewal",
  "Hỗ trợ đăng ký tạm trú": "Help with residence registration",
  "Khách ở lại phải báo lễ tân": "Overnight guests are reported to reception",
  "Dưới 10 kg, có sổ tiêm": "Under 10 kg, vaccinated",
  "Được, dùng bếp từ": "Yes, induction only",
  "Khoan tường phải báo trước": "Ask before drilling",
  "Bàn, ghế, tủ tài liệu": "Desks, chairs, cabinets",
  "Điều hòa trung tâm, chỉnh theo phòng": "Central, set per room",
  "WC chung cùng tầng, cạnh lõi thang": "Shared on the floor, by the lift core",
  "Hai ổ đôi mỗi chỗ ngồi": "Two double sockets per seat",
  "Wi-Fi và một cổng mạng dây mỗi bàn, đã gồm trong giá": "Wi-Fi and one wired port per desk, included",
  "Thảm tấm, trần thả": "Carpet tiles, suspended ceiling",
  "Cửa kính khung nhôm, khóa thẻ": "Aluminium-framed glass door, card lock",
  "Kính cố định, rèm cuốn": "Fixed glazing, roller blinds",
  "1 tháng tiền thuê": "1 month’s rent",
  "1 tháng": "1 month",
  "15 ngày": "15 days",
  "Không tăng trong kỳ hợp đồng": "None during the contract",
  "Được đăng ký địa chỉ công ty": "Company address registration allowed",
  "Khách ghi tên ở lễ tân": "Visitors sign in at reception",
  "Không, có pantry chung": "No, shared pantry",
  "Không khoan tường": "No drilling",
  "Bàn giao trống, chưa có bàn ghế": "Handed over empty",
  "Điều hòa trung tâm tới từng khu": "Central, supplied to each zone",
  "Tủ điện riêng, đi dây sàn nâng": "Own distribution board, cabling under raised floor",
  "Hai nhà mạng có sẵn ở phòng kỹ thuật tầng": "Two providers in the floor’s service room",
  "Sàn nâng, trần thả": "Raised floor, suspended ceiling",
  "Cửa kính hai cánh, chờ lắp khóa từ": "Double glass door, ready for a magnetic lock",
  "Kính hộp Low-E cố định, khách lắp rèm": "Fixed Low-E double glazing, tenant fits blinds",
  "3 tháng tiền thuê và phí": "3 months’ rent and charges",
  "24 tháng": "24 months",
  "90 ngày": "90 days",
  "Theo hợp đồng": "As per contract",
  "Khách lấy thẻ ở sảnh": "Visitors collect a card in the lobby",
  "Chỉ hâm nóng ở pantry": "Reheating in the pantry only",
  "Nộp bản vẽ, chờ duyệt": "Submit drawings for approval",
  "Bàn giao thô": "Bare shell",
  "Chờ sẵn đường nước lạnh": "Chilled water connection ready",
  "WC chung khối thương mại": "Shared in the retail block",
  "Tủ điện riêng ba pha": "Own three-phase board",
  "Khách tự đăng ký nhà mạng": "Tenant signs up with a provider",
  "Sàn bê tông phẳng, trần hở": "Level concrete floor, open ceiling",
  "Cửa kính hai cánh ra hành lang": "Double glass door to the corridor",
  "Kính cố định mặt ngoài": "Fixed glazing on the outside",
  "Một biển trên cửa, một ô ở bảng chỉ dẫn": "One sign above the door, one slot on the directory",
  "36 tháng": "36 months",
  "Được đăng ký địa điểm kinh doanh": "Business location registration allowed",
  "Mở cửa cho khách theo giờ khối thương mại": "Open to customers during retail hours",
  "Chỉ ô có đường hút mùi": "Only units with an exhaust duct"
};
const inEnglish = (v) => EN[v] || v.replace('Ô tô ', 'Car ').replace('xe máy ', 'motorbike ').replaceAll('/tháng', '/month').replace('/giờ', '/hour').replace(', theo công tơ riêng', ', own meter').replace(' đến ', ' to ').replace('Báo cháy địa chỉ, chữa cháy tự động từng tầng', 'Addressable fire alarm, sprinklers on every floor');
