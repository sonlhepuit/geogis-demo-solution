// js/drone-sim.js - Advanced UTM Simulation: 64 Drones, Airport FIDS Schedules, Obstacle Radar, and BQP Licenses

export const ORIGIN = [105.7900, 21.0380]; // Hanoi, Cau Giay / Xuan Thuy

const LA0 = (ORIGIN[1] * Math.PI) / 180;
const M_LAT = 111132.92 - 559.82 * Math.cos(2 * LA0) + 1.175 * Math.cos(4 * LA0);
const M_LON = 111412.84 * Math.cos(LA0) - 93.5 * Math.cos(3 * LA0);

export function toLL(x, y) {
  return [ORIGIN[0] + x / M_LON, ORIGIN[1] + y / M_LAT];
}

export function fromLL(lon, lat) {
  return [(lon - ORIGIN[0]) * M_LON, (lat - ORIGIN[1]) * M_LAT];
}

export function toC3(x, y, z = 0) {
  const [lon, lat] = toLL(x, y);
  return Cesium.Cartesian3.fromDegrees(lon, lat, z);
}

// ---------------------------------------------------- BỘ QUỐC PHÒNG / CỤC TÁC CHIẾN FLIGHT LICENSES
export const FLIGHT_LICENSES = [
  {
    id: "LIC-BQP-DEF",
    code: "GP-BQP/TC-001",
    name: "Giấy phép An Ninh Quốc Phòng & Công Vụ",
    authority: "Cục Tác Chiến - Bộ Tổng Tham Mưu (Bộ Quốc Phòng)",
    classType: "Class DEF (Đặc Biệt)",
    color: "#ff3b30",
    maxAltitude: 250,
    exemptZones: ["NFZ-01", "NFZ-02", "NFZ-03", "PFZ-01"],
    hash: "BQP-DEF-SEC-88219-VN",
    description: "Miễn trừ tuyệt đối mọi vùng cấm; quyền ưu tiên không phận khẩn cấp cao nhất.",
  },
  {
    id: "LIC-BQP-MED",
    code: "GP-BQP/QY-014",
    name: "Giấy phép Vận Chuyển Y Tế & Mẫu Máu Cấp Cứu",
    authority: "Cục Tác Chiến (BQP) & Cục Hàng Không Việt Nam",
    classType: "Class MED (Ưu Tiên Y Tế)",
    color: "#10b981",
    maxAltitude: 140,
    exemptZones: ["NFZ-02", "PFZ-01"],
    hash: "BQP-MED-AIR-99431-VN",
    description: "Cho phép bay xuyên qua Vùng hạn chế tiếng ồn bệnh viện (NFZ-02) và hành lang y tế khẩn cấp.",
  },
  {
    id: "LIC-BQP-LOG",
    code: "GP-BQP/HK-088",
    name: "Giấy phép Vận Tải Logistics Đô Thị Tiêu Chuẩn",
    authority: "Cục Hàng Không Việt Nam (CAAV)",
    classType: "Class LOG (Thương Mại Đô Thị)",
    color: "#3b82f6",
    maxAltitude: 95,
    exemptZones: ["PFZ-01"],
    hash: "CAAV-LOG-COMM-44120-VN",
    description: "Chỉ được bay trên hành lang cố định (Skyways FL-075/FL-095); cấm tiếp cận vùng cấm.",
  },
  {
    id: "LIC-BQP-URB",
    code: "GP-BQP/GT-152",
    name: "Giấy phép Giao Hàng Dân Dụng Tầng Thấp",
    authority: "Sở Giao Thông Vận Tải Hà Nội & BCH Quân Sự TP. Hà Nội",
    classType: "Class URB (Dân Dụng Tầng Thấp)",
    color: "#00f0ff",
    maxAltitude: 60,
    exemptZones: [],
    hash: "HN-URB-MICRO-10294-VN",
    description: "Chỉ hoạt động dưới 60m AGL (dưới đường chân trời tòa nhà); cấm bay quá trần.",
  },
  {
    id: "LIC-BQP-SURV",
    code: "GP-BQP/TN-043",
    name: "Giấy phép Đo Đạc & Khảo Sát Địa Chính 3D",
    authority: "Cục Tác Chiến BQP & Cục Đo Đạc Bản Đồ",
    classType: "Class SURV (Khảo Sát Địa Lý)",
    color: "#a855f7",
    maxAltitude: 120,
    exemptZones: ["PFZ-01", "NFZ-03"],
    hash: "BQP-SURV-GIS-77312-VN",
    description: "Được phép bay khảo sát vành đai trạm điện (NFZ-03) và khu đô thị mới.",
  },
];

// ---------------------------------------------------- AIRSPACE ZONES
export const AIRSPACE_ZONES = [
  {
    id: "NFZ-01",
    name: "Quảng Trường Ba Đình & Lăng Bác",
    typeLabel: "🔴 VÙNG CẤM TUYỆT ĐỐI (Class A)",
    x: 3950,
    y: 650,
    radius: 780,
    height: 350,
    color: "#ff3b30",
    requiredLicense: "LIC-BQP-DEF",
    authority: "Bộ Quốc Phòng · Cục Tác Chiến (Bộ Tổng Tham Mưu)",
    defenseStation: "Trạm Tác Chiến Điện Tử Nội Vùng Ba Đình (45 kW Đẳng Hướng BQP)",
    desc: "Khu vực trung tâm chính trị đặc biệt trọng yếu quốc gia. Cấm tuyệt đối mọi thiết bị bay không người lái dân dụng bay qua ở mọi độ cao (trừ nhiệm vụ quốc phòng đặc biệt có phép Class DEF).",
    legalBasis: "Nghị định 36/2008/NĐ-CP & Thông tư hướng dẫn Cục Tác Chiến BQP",
    securityLevel: "MỨC ĐỘ TỐI CAO · BẢO VỆ 24/7 BẰNG HỆ THỐNG C-UAS TỰ ĐỘNG",
  },
  {
    id: "NFZ-02",
    name: "Bệnh Viện Phụ Sản & Nhi TW",
    typeLabel: "🟡 VÙNG HẠN CHẾ TIẾNG ỒN (Class B)",
    x: 1450,
    y: -750,
    radius: 420,
    height: 120,
    color: "#ff9500",
    requiredLicense: "LIC-BQP-MED",
    authority: "Sở Y Tế Hà Nội & Cục Tác Chiến BQP",
    defenseStation: "Trạm Chế Áp Nội Bộ Viện Nhi & Phụ Sản (18 kW Định Hướng Vi Ba)",
    desc: "Vùng bảo vệ bệnh nhân nội trú và lồng ấp trẻ sơ sinh khỏi ô nhiễm tiếng ồn và sóng vô tuyến. Chỉ cho phép Drone vận chuyển tạng hiến ghép và máu cấp cứu mang mã xác thực BQP-MED.",
    legalBasis: "Quy chuẩn môi trường y tế & Giấy phép luồng bay cấp cứu khẩn cấp",
    securityLevel: "ƯU TIÊN Y TẾ CẤP CỨU · HẠN CHẾ TIẾNG ỒN < 55dB",
  },
  {
    id: "NFZ-03",
    name: "Trạm Biến Áp 220kV Cầu Giấy",
    typeLabel: "🟠 VÙNG NGUY HIỂM ĐIỆN TỪ (Class C)",
    x: -2100,
    y: 400,
    radius: 360,
    height: 90,
    color: "#ffcc00",
    requiredLicense: "LIC-BQP-SURV",
    authority: "Tổng Công Ty Điện Lực TP Hà Nội (EVNHANOI) & BQP",
    defenseStation: "Đài Chế Áp Trạm Biến Áp 220kV Cầu Giấy (25 kW Băng Tần GNSS/C2)",
    desc: "Khu vực điện từ trường cao áp cực mạnh, có nguy cơ gây mất lái la bàn từ tính, nhiễu sóng GPS và phóng điện hồ quang đối với UAV dân dụng thông thường.",
    legalBasis: "Hành lang bảo vệ an toàn lưới điện cao áp quốc gia 220kV",
    securityLevel: "NGUY HIỂM ĐIỆN TỪ · CẦN UAV BỌC VỎ FARADAY CHUYÊN DỤNG",
  },
  {
    id: "PFZ-01",
    name: "KĐT Ngoại Giao Đoàn - Tây Hồ Tây",
    typeLabel: "🟣 VÙNG CẦN GIẤY PHÉP ĐẶC BIỆT (Class D)",
    x: -500,
    y: 2200,
    radius: 600,
    height: 140,
    color: "#a855f7",
    requiredLicense: "LIC-BQP-LOG",
    authority: "Bộ Ngoại Giao & Công An TP Hà Nội & BQP",
    defenseStation: "Trạm Chế Áp Ngoại Giao Đoàn - Tây Hồ (30 kW Can Nhiễu Toàn Dải)",
    desc: "Khu vực tập trung các đại sứ quán và phái đoàn ngoại giao quốc tế. Yêu cầu giấy phép vận tải thương mại Class LOG được thẩm định nghiêm ngặt trước khi cất cánh.",
    legalBasis: "Công ước Viên về quan hệ ngoại giao & Quy chế an ninh ngoại giao đoàn",
    securityLevel: "AN NINH NGOẠI GIAO · KIỂM SOÁT LỘ TRÌNH TỪNG CHUYẾN",
  },
];

export const JAMMING_STATIONS = [
  {
    id: "CUAS-01",
    name: "Trạm Tác Chiến Điện Tử Ba Đình",
    zoneId: "NFZ-01",
    protectingZone: "NFZ-01",
    x: 4200,
    y: 860,
    z: 38,
    range: 780,
    type: "Phòng Không Đẳng Hướng C-UAS",
    power: "45 kW Đẳng Hướng BQP",
  },
  {
    id: "CUAS-02",
    name: "Trạm Chế Áp Viện Nhi & Phụ Sản",
    zoneId: "NFZ-02",
    protectingZone: "NFZ-02",
    x: 1620,
    y: -920,
    z: 32,
    range: 420,
    type: "Chế Áp Sóng Vi Ba Viện Y Học",
    power: "18 kW Định Hướng Vi Ba",
  },
  {
    id: "CUAS-03",
    name: "Đài Chế Áp Biến Áp Cầu Giấy",
    zoneId: "NFZ-03",
    protectingZone: "NFZ-03",
    x: -2280,
    y: 540,
    z: 30,
    range: 360,
    type: "Triệt Tiêu GNSS Điện Lực",
    power: "25 kW Băng Tần GNSS/C2",
  },
  {
    id: "CUAS-04",
    name: "Trạm Chế Áp Ngoại Giao Đoàn",
    zoneId: "PFZ-01",
    protectingZone: "PFZ-01",
    x: -280,
    y: 2400,
    z: 36,
    range: 600,
    type: "Hàng Rào Điện Từ Ngoại Giao",
    power: "30 kW Can Nhiễu Toàn Dải",
  },
];

// ---------------------------------------------------- MICRO-WEATHER & LIDAR SENSOR TOWERS
export const SENSOR_TOWERS = [
  {
    id: "TWR-01",
    name: "Cột Quan Trắc Cầu Giấy - ĐHQG",
    area: "Cầu Giấy · Xuân Thủy",
    x: -1720,
    y: 450,
    z: 42,
    windSpeedMs: 3.4,
    windDirDeg: 45,
    gustSpeedMs: 5.8,
    tempC: 28.5,
    humidity: 72,
    visibilityM: 12000,
    aqi: 68,
    status: "NORMAL",
    alertMsg: "Hành lang Cầu Giấy an toàn · Gió nhẹ",
  },
  {
    id: "TWR-02",
    name: "Cột Quan Trắc Kim Mã - Liễu Giai",
    area: "Ba Đình · Kim Mã",
    x: 950,
    y: -1180,
    z: 45,
    windSpeedMs: 4.1,
    windDirDeg: 55,
    gustSpeedMs: 7.2,
    tempC: 29.0,
    humidity: 70,
    visibilityM: 11500,
    aqi: 74,
    status: "NORMAL",
    alertMsg: "Hành lang Kim Mã thông thoáng",
  },
  {
    id: "TWR-03",
    name: "Cột Quan Trắc Nhổn - Depot Metro",
    area: "Bắc Từ Liêm · Ga Nhổn",
    x: -5800,
    y: 1680,
    z: 38,
    windSpeedMs: 4.8,
    windDirDeg: 40,
    gustSpeedMs: 8.5,
    tempC: 28.0,
    humidity: 75,
    visibilityM: 14000,
    aqi: 55,
    status: "NORMAL",
    alertMsg: "Cửa ngõ phía Tây tầm nhìn tốt",
  },
  {
    id: "TWR-04",
    name: "Cột Quan Trắc Hồ Tây - Lạc Long Quân",
    area: "Tây Hồ · Lạc Long Quân",
    x: 750,
    y: 2400,
    z: 48,
    windSpeedMs: 5.6,
    windDirDeg: 65,
    gustSpeedMs: 9.8,
    tempC: 27.8,
    humidity: 82,
    visibilityM: 10000,
    aqi: 60,
    status: "NORMAL",
    alertMsg: "Gió mặt nước Hồ Tây ổn định",
  },
  {
    id: "TWR-05",
    name: "Cột Quan Trắc Ga Hà Nội - Lê Duẩn",
    area: "Hoàn Kiếm · Ga Trung Tâm",
    x: 5050,
    y: -1500,
    z: 40,
    windSpeedMs: 3.9,
    windDirDeg: 50,
    gustSpeedMs: 6.5,
    tempC: 29.5,
    humidity: 68,
    visibilityM: 9500,
    aqi: 82,
    status: "NORMAL",
    alertMsg: "Hành lang trung tâm mật độ cao",
  },
  {
    id: "TWR-06",
    name: "Cột Quan Trắc Mỹ Đình - Lê Quang Đạo",
    area: "Nam Từ Liêm · SVĐ Mỹ Đình",
    x: -2900,
    y: -1100,
    z: 44,
    windSpeedMs: 4.2,
    windDirDeg: 35,
    gustSpeedMs: 7.0,
    tempC: 28.8,
    humidity: 71,
    visibilityM: 13000,
    aqi: 62,
    status: "NORMAL",
    alertMsg: "Không phận phía Nam ổn định",
  },
];

// ---------------------------------------------------- 5G BVLOS CELLULAR TOWERS & C2 DATALINK
export const CELL_TOWERS_5G = [
  { id: "BTS-CG01", name: "BTS Viettel Cầu Giấy", operator: "Viettel 5G SA", x: -1600, y: 500, z: 55, rangeM: 1800, freq: "3.5 GHz (n78)" },
  { id: "BTS-CG02", name: "BTS VNPT Keangnam", operator: "VNPT 5G VinaPhone", x: -1850, y: -1400, z: 90, rangeM: 2200, freq: "2.6 GHz (n41)" },
  { id: "BTS-BD01", name: "BTS Viettel Kim Mã", operator: "Viettel 5G SA", x: 1200, y: -900, z: 60, rangeM: 1700, freq: "3.5 GHz (n78)" },
  { id: "BTS-TH01", name: "BTS MobiFone Hồ Tây", operator: "MobiFone 5G", x: 2600, y: 1600, z: 65, rangeM: 2000, freq: "3.5 GHz (n78)" },
  { id: "BTS-NTL01", name: "BTS Viettel Mỹ Đình", operator: "Viettel 5G SA", x: -3100, y: -900, z: 50, rangeM: 1900, freq: "2.6 GHz (n41)" },
  { id: "BTS-BTL01", name: "BTS VNPT Ga Nhổn", operator: "VNPT 5G VinaPhone", x: -5600, y: 1600, z: 45, rangeM: 1800, freq: "2.6 GHz (n41)" },
  { id: "BTS-HK01", name: "BTS Viettel Ga Hà Nội", operator: "Viettel 5G SA", x: 3800, y: -1200, z: 70, rangeM: 2100, freq: "3.5 GHz (n78)" },
  { id: "BTS-TH02", name: "BTS Viettel Ngoại Giao Đoàn", operator: "Viettel 5G SA", x: -400, y: 2400, z: 55, rangeM: 1900, freq: "3.5 GHz (n78)" },
];

// ---------------------------------------------------- WEATHER SCENARIOS
export const WEATHER_SCENARIOS = {
  clear: {
    id: "clear",
    name: "☀️ Nắng Ráo · Quang Đãng",
    badge: "BÌNH THƯỜNG",
    badgeClass: "enroute",
    windSpeedMs: 3.2,
    windGustMs: 5.5,
    windDirection: "Đông Bắc (NE 45°)",
    visibilityM: 12000,
    tempC: 29,
    description: "Thời tiết lý tưởng. Cả 3 tầng bay (30–140m) hoạt động tối đa định mức an toàn.",
    tier3Allowed: true,
    speedMultiplier: 1.0,
    batteryBurnMultiplier: 1.0,
    alertLevel: "SAFE",
    warningText: null,
  },
  rainstorm: {
    id: "rainstorm",
    name: "🌧️ Mưa Dông & Gió Giật Cấp 6",
    badge: "GIÓ GIẬT CẤP 6",
    badgeClass: "jammed",
    windSpeedMs: 14.8,
    windGustMs: 19.5,
    windDirection: "Bắc Tây Bắc (NNW 340°)",
    visibilityM: 850,
    tempC: 23,
    description: "Mưa to kèm gió giật mạnh. TẦNG 3 (>100m) TẠM ĐÓNG. Drone giảm tốc 30%, tiêu hao pin +25%.",
    tier3Allowed: false,
    speedMultiplier: 0.7,
    batteryBurnMultiplier: 1.25,
    alertLevel: "WARNING",
    warningText: "⚠️ CẢNH BÁO DÔNG GIẬT: TẠM ĐÓNG TẦNG 3 · KHUYẾN CÁO CÁC UAV HẠ CÁNH VỀ HUB HOẶC GIẢM TỐC",
  },
  fog: {
    id: "fog",
    name: "🌫️ Sương Mù Dày Đặc Tầm Nhìn Thấp",
    badge: "TẦM NHÌN THẤP (IFR)",
    badgeClass: "conflict",
    windSpeedMs: 1.4,
    windGustMs: 2.2,
    windDirection: "Đông Nam (SE 135°)",
    visibilityM: 140,
    tempC: 21,
    description: "Tầm nhìn dưới 150m, độ ẩm 98%. Kích hoạt bay thiết bị IFR & Radar chống va chạm 360° chủ động.",
    tier3Allowed: true,
    speedMultiplier: 0.85,
    batteryBurnMultiplier: 1.05,
    alertLevel: "CAUTION",
    warningText: "🌫️ QUY CHẾ IFR: BẬT ĐÈN STROBE · TĂNG KHOẢNG CÁCH AN TOÀN CD&R LÊN 180M",
  },
  windshear: {
    id: "windshear",
    name: "🌪️ Gió Đứt Tầng Cao (Microburst)",
    badge: "MICROBURST ALERT",
    badgeClass: "jammed",
    windSpeedMs: 18.2,
    windGustMs: 26.0,
    windDirection: "Xoáy Đổi Hướng (0° - 360°)",
    visibilityM: 4500,
    tempC: 26,
    description: "Hiện tượng gió đứt vi mô (Microburst) tại độ cao 80-140m. Lực nâng bất ổn, yêu cầu hạ tầng bay.",
    tier3Allowed: false,
    speedMultiplier: 0.65,
    batteryBurnMultiplier: 1.35,
    alertLevel: "CRITICAL",
    warningText: "🌪️ BÁO ĐỘNG GIÓ ĐỨT ĐỘ CAO >80M: YÊU CẦU DRONE HẠ XUỐNG TẦNG 1 (30-60M) HOẶC HOVER",
  },
};

// ---------------------------------------------------- HUBS & VERTIPORTS
export const HUBS = [
  {
    id: "HUB-01",
    name: "Hub 01 · Nhổn Logistics Center",
    code: "NHON",
    cityZone: "Bắc Từ Liêm",
    x: -5850,
    y: 1720,
    z: 22,
    pads: 8,
    activePads: 6,
    type: "Ground Logistics Mega Hub",
    capacityPerHour: 180,
    batteryStation: "16 Trạm sạc nhanh 15kW (Robotic Swap)",
    inventoryCount: 342,
    manager: "Trung tá QNCN Vũ Hoàng Long",
    address: "Khu Depot Nhổn, Minh Khai, Bắc Từ Liêm, Hà Nội",
  },
  {
    id: "HUB-02",
    name: "Hub 02 · Cầu Giấy Central Skyport",
    code: "CG-SKY",
    cityZone: "Cầu Giấy",
    x: -520,
    y: 220,
    z: 78,
    pads: 6,
    activePads: 5,
    type: "Rooftop Skyport & Swapping",
    capacityPerHour: 240,
    batteryStation: "24 Trạm sạc siêu tốc 25kW",
    inventoryCount: 520,
    manager: "Kỹ sư Trần Anh Dũng",
    address: "Tòa tháp Indochina Plaza, 241 Xuân Thủy, Cầu Giấy, Hà Nội",
  },
  {
    id: "HUB-03",
    name: "Hub 03 · Kim Mã Commercial Hub",
    code: "KM-HUB",
    cityZone: "Ba Đình",
    x: 1850,
    y: -210,
    z: 68,
    pads: 6,
    activePads: 4,
    type: "Commercial & Medical Depot",
    capacityPerHour: 160,
    batteryStation: "12 Khoang sạc lạnh bảo quản vaccine",
    inventoryCount: 290,
    manager: "Thạc sĩ Y tế Nguyễn Thu Hà",
    address: "Khu phức hợp Lotte Center Liễu Giai, Ba Đình, Hà Nội",
  },
  {
    id: "HUB-04",
    name: "Hub 04 · Ga Hà Nội Express Port",
    code: "HN-EXP",
    cityZone: "Hoàn Kiếm",
    x: 5050,
    y: -1550,
    z: 26,
    pads: 6,
    activePads: 5,
    type: "Railway Station Urban Port",
    capacityPerHour: 210,
    batteryStation: "18 Trạm sạc tự động",
    inventoryCount: 410,
    manager: "Kỹ sư Hoàng Minh Trí",
    address: "Khu quảng trường Ga Hà Nội, Lê Duẩn, Hoàn Kiếm, Hà Nội",
  },
];

export const DROP_PODS = [
  { id: "DP-01", name: "Keangnam Landmark 72 SkyPad", x: -1600, y: -1200, z: 280 },
  { id: "DP-02", name: "ĐH Quốc Gia Hà Nội Campus", x: -1100, y: 350, z: 28 },
  { id: "DP-03", name: "KĐT Ngoại Giao Đoàn - Tây Hồ", x: -500, y: 2200, z: 52 },
  { id: "DP-04", name: "Viện Huyết Học & Truyền Máu TW", x: -1800, y: -450, z: 38 },
  { id: "DP-05", name: "Vinhomes Metropolis Liễu Giai", x: 2150, y: 160, z: 125 },
  { id: "DP-06", name: "Khu Công Nghệ Duy Tân", x: -1350, y: -200, z: 55 },
  { id: "DP-07", name: "Sân Vận Động Quốc Gia Mỹ Đình", x: -2800, y: -1500, z: 20 },
  { id: "DP-08", name: "KĐT Cầu Diễn Plaza", x: -3600, y: 800, z: 35 },
  { id: "DP-09", name: "Công Viên Cầu Giấy Event Drop", x: -950, y: -400, z: 15 },
  { id: "DP-10", name: "Cát Linh Complex", x: 3500, y: -800, z: 62 },
  { id: "DP-11", name: "Bệnh Viện 19-8 Bộ Công An", x: -1400, y: 700, z: 42 },
  { id: "DP-12", name: "Tháp Khách Sạn Daewoo", x: 1650, y: -180, z: 75 },
  { id: "DP-13", name: "KĐT Splendora An Khánh", x: -4500, y: -800, z: 40 },
  { id: "DP-14", name: "Hồ Tây Sky Deck Trích Sài", x: 1200, y: 1600, z: 32 },
];

export const AIR_CORRIDORS = [
  {
    id: "COR-01",
    name: "Skyway Alpha (Eastbound · Nhổn → Ga Hà Nội)",
    level: "FL-075 (Tầng 2 · 75m AGL)",
    altitude: 75,
    color: "#00f0ff",
    points: [
      [-5850, 1720, 75],
      [-4200, 1100, 75],
      [-2600, 600, 75],
      [-520, 220, 75],
      [800, -80, 75],
      [1850, -210, 75],
      [3300, -650, 75],
      [4200, -1100, 75],
      [5050, -1550, 75],
    ],
  },
  {
    id: "COR-02",
    name: "Skyway Alpha (Westbound · Ga Hà Nội → Nhổn)",
    level: "FL-095 (Tầng 2 · 95m AGL)",
    altitude: 95,
    color: "#3b82f6",
    points: [
      [5050, -1550, 95],
      [4200, -1100, 95],
      [3300, -650, 95],
      [1850, -210, 95],
      [800, -80, 95],
      [-520, 220, 95],
      [-2600, 600, 95],
      [-4200, 1100, 95],
      [-5850, 1720, 95],
    ],
  },
  {
    id: "COR-03",
    name: "Skyway Beta (Tây Hồ → Mỹ Đình)",
    level: "FL-085 (Tầng 2 · 85m AGL)",
    altitude: 85,
    color: "#10b981",
    points: [
      [-500, 2200, 85],
      [-520, 1200, 85],
      [-520, 220, 85],
      [-1100, -300, 85],
      [-1600, -1200, 85],
      [-2800, -1500, 85],
    ],
  },
  {
    id: "COR-04",
    name: "Skyway Gamma (High-Priority Express VTOL)",
    level: "FL-120 (Tầng 3 · 120m AGL)",
    altitude: 120,
    color: "#f59e0b",
    points: [
      [-5850, 1720, 120],
      [-2800, -1500, 120],
      [-1600, -1200, 120],
      [1850, -210, 120],
      [5050, -1550, 120],
    ],
  },
];

// ---------------------------------------------------- URBAN UTM AIRSPACE SECTORS (SUB-FIR HÀ NỘI)
export const URBAN_SECTORS = [
  {
    id: "SEC-WEST",
    code: "UTM-SEC-W",
    name: "Phân Khu Alpha (Tây Hà Nội)",
    subFir: "HN-UTM-SUB-01",
    center: [-3200, 300, 140],
    color: "#00f0ff",
    c2Freq: "5.825 GHz · Band 48 (Private 5G)",
    atcStation: "Trạm Quản Lưu Cầu Giấy - Mỹ Đình",
    coverage: "Cầu Giấy · Nam Từ Liêm · Bắc Từ Liêm",
    bounds: [
      [-6500, -2500, 0],
      [-500, -2500, 0],
      [-500, 2800, 0],
      [-6500, 2800, 0],
      [-6500, -2500, 0],
    ],
  },
  {
    id: "SEC-CENTRAL",
    code: "UTM-SEC-C",
    name: "Phân Khu Bravo (Trung Tâm Ba Đình - Hoàn Kiếm)",
    subFir: "HN-UTM-SUB-02 (VÙNG ĐẶC BIỆT BQP)",
    center: [2300, 1800, 140],
    color: "#ff3b30",
    c2Freq: "433 MHz Crypto Military / 5G SA L2",
    atcStation: "Trung Tâm Tác Chiến Phòng Không Ba Đình",
    coverage: "Ba Đình · Hoàn Kiếm · Tây Hồ",
    bounds: [
      [-500, 400, 0],
      [5200, 400, 0],
      [5200, 3800, 0],
      [-500, 3800, 0],
      [-500, 400, 0],
    ],
  },
  {
    id: "SEC-SOUTH",
    code: "UTM-SEC-S",
    name: "Phân Khu Charlie (Nam Hà Nội)",
    subFir: "HN-UTM-SUB-03",
    center: [2300, -1100, 140],
    color: "#f59e0b",
    c2Freq: "5.745 GHz · Band 77 (Viettel 5G)",
    atcStation: "Trạm Quản Lưu Ga Hà Nội - Đống Đa",
    coverage: "Đống Đa · Hai Bà Trưng · Thanh Xuân",
    bounds: [
      [-500, -2500, 0],
      [5200, -2500, 0],
      [5200, 400, 0],
      [-500, 400, 0],
      [-500, -2500, 0],
    ],
  },
  {
    id: "SEC-EAST",
    code: "UTM-SEC-E",
    name: "Phân Khu Delta (Khu Đô Thị Sông Hồng - Long Biên)",
    subFir: "HN-UTM-SUB-04",
    center: [6500, 600, 140],
    color: "#10b981",
    c2Freq: "5.785 GHz · C-Band 5G Logistics",
    atcStation: "Trạm Quản Lưu Logistics Long Biên",
    coverage: "Long Biên · Gia Lâm · Hành Lang Sông Hồng",
    bounds: [
      [5200, -2500, 0],
      [8200, -2500, 0],
      [8200, 3800, 0],
      [5200, 3800, 0],
      [5200, -2500, 0],
    ],
  },
];

export function dist3D(p1, p2) {
  return Math.hypot(p2[0] - p1[0], p2[1] - p1[1], p2[2] - p1[2]);
}

export function distToSegment(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function interpolatePath(points, d) {
  let accumulated = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const p1 = points[i];
    const p2 = points[i + 1];
    const segLen = dist3D(p1, p2);
    if (accumulated + segLen >= d || i === points.length - 2) {
      const t = Math.min(1, Math.max(0, (d - accumulated) / (segLen || 1)));
      const x = p1[0] + (p2[0] - p1[0]) * t;
      const y = p1[1] + (p2[1] - p1[1]) * t;
      const z = p1[2] + (p2[2] - p1[2]) * t;
      const heading = Math.atan2(p2[0] - p1[0], p2[1] - p1[1]);
      const pitch = Math.atan2(p2[2] - p1[2], Math.hypot(p2[0] - p1[0], p2[1] - p1[1]));
      return { x, y, z, heading, pitch, segIndex: i };
    }
    accumulated += segLen;
  }
  const last = points[points.length - 1];
  return { x: last[0], y: last[1], z: last[2], heading: 0, pitch: 0, segIndex: points.length - 1 };
}

function totalLength(points) {
  let len = 0;
  for (let i = 0; i < points.length - 1; i++) {
    len += dist3D(points[i], points[i + 1]);
  }
  return len;
}

export const DRONE_CLASSES = [
  {
    category: "VTOL Hybrid Wings",
    model: "AeroDrop Falcon V3",
    cruiseSpeed: 82,
    maxPayload: 4.0,
    tierLevel: "Tầng 3 (100–140m)",
    assignedLicense: "LIC-BQP-MED",
    color: "#f59e0b",
  },
  {
    category: "Heavy-Lift Hexacopter",
    model: "HexaLift Heavy Pro",
    cruiseSpeed: 50,
    maxPayload: 7.5,
    tierLevel: "Tầng 2 (65–95m)",
    assignedLicense: "LIC-BQP-LOG",
    color: "#3b82f6",
  },
  {
    category: "Agile Urban Courier",
    model: "SkyCourier X4",
    cruiseSpeed: 56,
    maxPayload: 2.8,
    tierLevel: "Tầng 1 (30–60m)",
    assignedLicense: "LIC-BQP-URB",
    color: "#00f0ff",
  },
  {
    category: "Medical ColdChain VTOL",
    model: "MedAir ColdCopter V2",
    cruiseSpeed: 76,
    maxPayload: 3.5,
    tierLevel: "Tầng 3 (95–135m)",
    assignedLicense: "LIC-BQP-MED",
    color: "#10b981",
  },
];

export const PARCEL_TYPES = [
  { name: "Mẫu sinh phẩm y tế khẩn", icon: "🩺", weight: 1.2, priority: "Khẩn cấp" },
  { name: "Thuốc đặc trị & Huyết thanh", icon: "💊", weight: 0.8, priority: "Khẩn cấp" },
  { name: "Linh kiện vi cơ bán dẫn", icon: "🔬", weight: 2.4, priority: "Cao" },
  { name: "Mẫu máu & Tế bào gốc lạnh", icon: "🩸", weight: 1.5, priority: "Khẩn cấp" },
  { name: "Bưu kiện hỏa tốc tài liệu", icon: "📁", weight: 0.6, priority: "Tiêu chuẩn" },
  { name: "Thiết bị y tế cấp cứu Defibrillator", icon: "⚡", weight: 3.2, priority: "Tối khẩn" },
];

export class DroneSimulation {
  constructor() {
    this.drones = [];
    this.conflicts = [];
    this.activeJammingEngagements = [];
    this.completedCount = 142;
    this.totalDistanceM = 582400;
    this.conflictsResolvedCount = 28;
    this.securityIntrusionsStopped = 9;

    this.currentWeather = WEATHER_SCENARIOS.clear;
    this.sensorTowers = JSON.parse(JSON.stringify(SENSOR_TOWERS));

    // 1. Digital Proof-of-Delivery (PoD) receipts archive
    this.deliveryReceipts = [
      {
        podId: "DP-04",
        podName: "Viện Huyết Học & Truyền Máu TW",
        flightNo: "VN-DR04",
        droneId: "DR-04",
        recipient: "BS. Nguyễn Văn A (Khoa Cấp Cứu)",
        phone: "0912.***.888",
        cargo: "Mẫu máu & Tế bào gốc lạnh (1.5 kg)",
        timestamp: "10:28:42",
        date: "18/11/2026",
        gpsCoord: "21.0185°N, 105.7892°E",
        cryptoSign: "SHA256:8f9b4c2e71d0e5a8f23491cba09e13f4b3a1",
        status: "BÀN GIAO THÀNH CÔNG (CÁP WINCH)",
        winchDescentTimeSec: 14,
      },
      {
        podId: "DP-01",
        podName: "Keangnam Landmark 72 SkyPad",
        flightNo: "VN-DR11",
        droneId: "DR-11",
        recipient: "Công ty Công Nghệ Vi Cơ Semiconductor",
        phone: "0988.***.654",
        cargo: "Linh kiện vi cơ bán dẫn (2.4 kg)",
        timestamp: "10:15:19",
        date: "18/11/2026",
        gpsCoord: "21.0172°N, 105.7839°E",
        cryptoSign: "SHA256:d4e12c8a99f1b40283e74bcf61208ea9f79e",
        status: "BÀN GIAO THÀNH CÔNG (CÁP WINCH)",
        winchDescentTimeSec: 18,
      },
    ];

    // 2. Automated 90s Robotic Battery Swapping Station
    this.batterySwap = {
      active: false,
      hubId: "HUB-02",
      droneId: "DR-02",
      timer: 90,
      countdown: 90,
      progress: 0,
      phase: "Sẵn sàng tiếp nhận",
      bays: Array.from({ length: 24 }, (_, i) => ({
        id: `BAY-${String(i + 1).padStart(2, "0")}`,
        soc: i === 7 ? 14 : Math.min(100, Math.floor(75 + (i * 3.7) % 26)),
        soh: +(97.5 + (i % 5) * 0.5).toFixed(1),
        tempC: +(26.5 + (i % 4) * 1.2).toFixed(1),
        status: i === 7 ? "DEPLETED" : (i % 6 === 0 ? "FAST_CHARGING" : "READY_100"),
        cycles: 120 + i * 14,
      })),
    };

    // 3. Urban SAR Emergency Rescue & Swarm Invasion State
    this.sarEmergencyActive = false;
    this.sarDrones = [];
    this.swarmIntrusionActive = false;
    this.swarmRogueDrones = [];

    // 4. UTM Blackbox Regulatory Violations Log
    this.violations = [
      {
        id: "VIO-2026-001",
        timestamp: "10:14:22",
        flightNo: "VN-DR07",
        droneId: "DR-07",
        operator: "AeroExpress Logistics Hà Nội",
        type: "Vượt trần cao độ đô thị",
        severity: "CRITICAL",
        details: "Bay ở độ cao 164m AGL (Vượt trần quy định 150m AGL)",
        location: "Khu vực Cầu Giấy (Gần ĐH Quốc Gia)",
        penaltyVND: "15.000.000 VNĐ",
        legalRef: "Khoản 3 Điều 19 Nghị định 162/2018/NĐ-CP",
        status: "ĐÃ PHÁT HÀNH BIÊN BẢN",
      },
      {
        id: "VIO-2026-002",
        timestamp: "09:48:10",
        flightNo: "VN-DR14",
        droneId: "DR-14",
        operator: "FastSky Delivery JSC",
        type: "Lệch tim hành lang an toàn",
        severity: "HIGH",
        details: "Lệch 38m khỏi tim hành lang Kim Mã - Liễu Giai",
        location: "Hành lang Cát Linh - Kim Mã",
        penaltyVND: "7.500.000 VNĐ",
        legalRef: "Khoản 2 Điều 14 Thông tư 19/2020/TT-BGTVT",
        status: "ĐÃ PHÁT HÀNH BIÊN BẢN",
      },
      {
        id: "VIO-2026-003",
        timestamp: "09:32:05",
        flightNo: "VN-DR22",
        droneId: "DR-22",
        operator: "UrbanDrop Vận Tải Xanh",
        type: "Pin cạn dưới ngưỡng an toàn",
        severity: "MEDIUM",
        details: "Cất cánh khi mức pin chỉ còn 16% (Ngưỡng an toàn tối thiểu 20%)",
        location: "Bãi đáp Mỹ Đình",
        penaltyVND: "10.000.000 VNĐ",
        legalRef: "Khoản 1 Điều 22 Quy chuẩn QCVN 115:2023/BGTVT",
        status: "ĐÃ PHÁT HÀNH BIÊN BẢN",
      },
      {
        id: "VIO-2026-004",
        timestamp: "09:15:30",
        flightNo: "VN-DR35",
        droneId: "DR-35",
        operator: "SkyCourier Hỏa Tốc",
        type: "Chạy quá tốc độ đô thị",
        severity: "HIGH",
        details: "Vận tốc đạt 108 km/h trong hành lang nội đô (Giới hạn 90 km/h)",
        location: "Hành lang Xuân Thủy - Cầu Giấy",
        penaltyVND: "12.000.000 VNĐ",
        legalRef: "Điều 18 Nghị định 36/2008/NĐ-CP",
        status: "ĐÃ PHÁT HÀNH BIÊN BẢN",
      },
      {
        id: "VIO-2026-005",
        timestamp: "08:50:12",
        flightNo: "VN-DR19",
        droneId: "DR-19",
        operator: "HeavyLift Freight VN",
        type: "Xâm phạm ngưỡng tiếng ồn nhạy cảm",
        severity: "MEDIUM",
        details: "Độ ồn cánh quạt 74 dBA trên khu vực Bệnh Viện Nhi TW",
        location: "Vùng hạn chế tiếng ồn BV Nhi TW",
        penaltyVND: "8.000.000 VNĐ",
        legalRef: "Quy chuẩn QCVN 26:2010/BTNMT về tiếng ồn đô thị",
        status: "ĐÃ PHÁT HÀNH BIÊN BẢN",
      },
    ];

    this.initFleet(60); // Scale up to 60 Drones!
  }

  setWeather(weatherKey) {
    this.currentWeather = WEATHER_SCENARIOS[weatherKey] || WEATHER_SCENARIOS.clear;
    const w = this.currentWeather;

    // Update dynamic telemetry for all 6 sensor towers based on active weather scenario
    this.sensorTowers.forEach((t, idx) => {
      const variation = (idx * 0.4) - 1.0;
      t.windSpeedMs = Math.max(1.0, +(w.windSpeedMs + variation * 0.3).toFixed(1));
      t.gustSpeedMs = Math.max(t.windSpeedMs + 1.5, +(w.windGustMs + variation * 0.5).toFixed(1));
      t.tempC = +(w.tempC + (idx % 3) * 0.4).toFixed(1);
      t.visibilityM = Math.max(50, Math.round(w.visibilityM + variation * 100));

      if (w.id === "rainstorm") {
        t.status = "WARNING";
        t.alertMsg = `⚠️ Dông giật ${t.gustSpeedMs} m/s · Mưa rào mạnh`;
      } else if (w.id === "windshear") {
        t.status = "CRITICAL";
        t.alertMsg = `🌪️ Microburst độ cao >80m · Gió xoáy mạnh`;
      } else if (w.id === "fog") {
        t.status = "CAUTION";
        t.alertMsg = `🌫️ Tầm nhìn thấp ${t.visibilityM}m · Quy chế IFR`;
      } else {
        t.status = "NORMAL";
        t.alertMsg = `Không lưu an toàn · Gió ${t.windSpeedMs} m/s`;
      }
    });

    return this.currentWeather;
  }

  emergencyHover(droneId) {
    const d = this.drones.find((item) => item.id === droneId);
    if (!d) return { success: false, msg: "Không tìm thấy Drone" };

    if (d.state === "hover_emergency") {
      d.state = d.previousState || "enroute";
      d.speed = d.cruiseSpeed * this.currentWeather.speedMultiplier;
      return {
        success: true,
        mode: "resumed",
        msg: `Drone ${d.flightNo}: ĐÃ HỦY TREO KHẨN CẤP · Tiếp tục hành trình bay.`,
      };
    } else {
      d.previousState = d.state;
      d.state = "hover_emergency";
      d.speed = 0;
      return {
        success: true,
        mode: "hover",
        msg: `Drone ${d.flightNo}: KÍCH HOẠT DỪNG KHẨN CẤP! Giữ nguyên vị trí & cao độ ${Math.round(d.pos.z)}m an toàn.`,
      };
    }
  }

  emergencyLand(droneId) {
    const d = this.drones.find((item) => item.id === droneId);
    if (!d) return { success: false, msg: "Không tìm thấy Drone" };

    d.previousState = d.state;
    d.state = "emergency_landing";
    d.speed = 0;
    return {
      success: true,
      mode: "landing",
      msg: `Drone ${d.flightNo}: LỆNH HẠ CÁNH KHẨN CẤP TẠI CHỖ! Bắt đầu hạ cánh thẳng đứng có kiểm soát.`,
    };
  }

  returnToNearestHub(droneId) {
    const d = this.drones.find((item) => item.id === droneId);
    if (!d) return { success: false, msg: "Không tìm thấy Drone" };

    // Calculate nearest hub
    let nearestHub = HUBS[0];
    let minDist = Infinity;
    for (const hub of HUBS) {
      const dist = Math.hypot(d.pos.x - hub.x, d.pos.y - hub.y);
      if (dist < minDist) {
        minDist = dist;
        nearestHub = hub;
      }
    }

    d.previousState = d.state;
    d.state = "returning";
    d.targetPod = nearestHub;
    d.flightPath = this.createPath(d.pos, nearestHub, Math.min(d.pos.z, 75));
    d.currentDist = 0;
    d.speed = d.cruiseSpeed * 1.25 * this.currentWeather.speedMultiplier;
    d.parcel = { name: "Hủy nhiệm vụ - RTH Khẩn cấp", icon: "🏠", weight: 0.1, priority: "Khẩn cấp" };

    return {
      success: true,
      hub: nearestHub,
      distanceM: Math.round(minDist),
      msg: `Drone ${d.flightNo}: ĐÃ TÁI LẬP ĐƯỜNG BAY KHẨN CẤP VỀ ${nearestHub.name} (Cách ${Math.round(minDist)}m)!`,
    };
  }

  resumeFlight(droneId) {
    const d = this.drones.find((item) => item.id === droneId);
    if (!d) return { success: false, msg: "Không tìm thấy Drone" };

    if (d.state === "emergency_landed" || d.state === "emergency_landing") {
      d.state = "enroute";
      d.pos.z = d.classSpec.category === "VTOL Hybrid Wings" ? 110 : (d.classSpec.category === "Heavy-Lift Hexacopter" ? 80 : 50);
      d.speed = d.cruiseSpeed * this.currentWeather.speedMultiplier;
    } else if (d.state === "hover_emergency") {
      d.state = d.previousState || "enroute";
      d.speed = d.cruiseSpeed * this.currentWeather.speedMultiplier;
    }
    return {
      success: true,
      msg: `Drone ${d.flightNo}: ĐÃ KHÔI PHỤC HÀNH TRÌNH BAY THEO LỘ TRÌNH ĐĂNG KÝ.`,
    };
  }

  getDroneFlightItinerary(droneId) {
    const d = this.drones.find((item) => item.id === droneId);
    if (!d) return null;

    const totalLenM = d.flightPath.length;
    const flownM = Math.min(totalLenM, d.currentDist);
    const remainingM = Math.max(0, totalLenM - flownM);
    const progressPct = Math.round((flownM / totalLenM) * 100);

    const speedMs = (d.speed || d.cruiseSpeed) / 3.6;
    const remainingSec = speedMs > 0 ? Math.round(remainingM / speedMs) : 0;
    const remMin = Math.floor(remainingSec / 60);
    const remSec = remainingSec % 60;

    const pts = d.flightPath.points;
    const waypoints = [
      {
        name: `🛫 Xuất Phát: ${d.originHub.name}`,
        sub: `Bãi phóng: ${d.assignedPad} · Cao độ: 0m → ${Math.round(pts[1][2])}m`,
        pos: pts[0],
        status: progressPct > 5 ? "completed" : "active",
      },
      {
        name: `📍 WP-01: Điểm Vào Tầng Bay ${d.tierLevel.slice(0, 7)}`,
        sub: `Cao độ hành trình: ${Math.round(pts[1][2])}m · Tốc độ: ${Math.round(d.cruiseSpeed)} km/h`,
        pos: pts[1],
        status: progressPct > 20 ? "completed" : (progressPct >= 5 ? "active" : "upcoming"),
      },
      {
        name: `📍 WP-02: Điểm Chuyển Hướng Hành Lang Đô Thị`,
        sub: `Tọa độ: [${pts[2][0].toFixed(0)}, ${pts[2][1].toFixed(0)}] · Duy trì tầng bay`,
        pos: pts[2],
        status: progressPct > 65 ? "completed" : (progressPct >= 20 ? "active" : "upcoming"),
      },
      {
        name: `📍 WP-03: Điểm Bắt Đầu Tiếp Cận Hạ Độ Cao`,
        sub: `Chuẩn bị giảm tốc & tiếp đất có kiểm soát`,
        pos: pts[3],
        status: progressPct > 88 ? "completed" : (progressPct >= 65 ? "active" : "upcoming"),
      },
      {
        name: `🛬 Điểm Đến: ${d.targetPod.name}`,
        sub: `Bãi đáp: PAD-${d.id.slice(-2)} · Dự kiến: ${d.etaTime}`,
        pos: pts[5],
        status: progressPct >= 98 ? "completed" : "upcoming",
      },
    ];

    return {
      drone: d,
      totalLengthKm: (totalLenM / 1000).toFixed(2),
      flownKm: (flownM / 1000).toFixed(2),
      remainingKm: (remainingM / 1000).toFixed(2),
      progressPct,
      remainingTimeText: `${remMin}p ${String(remSec).padStart(2, "0")}s`,
      waypoints,
    };
  }

  createPath(origin, destination, cruiseAlt = 85) {
    const p0 = [origin.x, origin.y, origin.z];
    const p1 = [origin.x, origin.y, cruiseAlt];

    const offsetFactor = (origin.x * destination.y) % 2 === 0 ? 0.08 : -0.08;
    const mx = (origin.x + destination.x) / 2 + (destination.y - origin.y) * offsetFactor;
    const my = (origin.y + destination.y) / 2 - (destination.x - origin.x) * offsetFactor;
    const p2 = [mx, my, cruiseAlt];

    const p3 = [destination.x, destination.y, cruiseAlt];
    const p4 = [destination.x, destination.y, destination.z + 5];
    const p5 = [destination.x, destination.y, destination.z];

    const waypoints = [p0, p1, p2, p3, p4, p5];
    return {
      points: waypoints,
      length: totalLength(waypoints),
    };
  }

  createSmartAvoidancePath(origin, destination, cruiseAlt = 85, options = {}) {
    const exemptZones = options.exemptZones || [];
    const safetyBuffer = 200;

    const p0 = [origin.x, origin.y, origin.z];
    const p1 = [origin.x, origin.y, cruiseAlt];
    const pEndCruise = [destination.x, destination.y, cruiseAlt];
    const pEndLand = [destination.x, destination.y, destination.z + 5];
    const pEndTouch = [destination.x, destination.y, destination.z];

    const distToSeg = (px, py, x1, y1, x2, y2) => {
      const l2 = (x2 - x1) ** 2 + (y2 - y1) ** 2;
      if (l2 === 0) return { dist: Math.hypot(px - x1, py - y1), t: 0, cx: x1, cy: y1 };
      let t = ((px - x1) * (x2 - x1) + (py - y1) * (y2 - y1)) / l2;
      t = Math.max(0, Math.min(1, t));
      const cx = x1 + t * (x2 - x1);
      const cy = y1 + t * (y2 - y1);
      return { dist: Math.hypot(px - cx, py - cy), t, cx, cy };
    };

    let intermediateWaypoints = [];
    const avoidedZones = [];

    for (const z of AIRSPACE_ZONES) {
      if (exemptZones.includes(z.id)) continue;
      if (cruiseAlt > z.height) continue;
      const hit = distToSeg(z.x, z.y, origin.x, origin.y, destination.x, destination.y);
      if (hit.dist < z.radius + safetyBuffer) {
        avoidedZones.push(z);
        let dx = hit.cx - z.x;
        let dy = hit.cy - z.y;
        let len = Math.hypot(dx, dy);
        if (len < 1) {
          const ldx = destination.x - origin.x;
          const ldy = destination.y - origin.y;
          dx = -ldy;
          dy = ldx;
          len = Math.hypot(dx, dy);
        }
        const pushDist = z.radius + safetyBuffer + 120;
        const wx = z.x + (dx / len) * pushDist;
        const wy = z.y + (dy / len) * pushDist;

        // Tangent entry and exit points for smooth curved corridor
        const tangentFactor = 0.55;
        const ex = wx - (dy / len) * (z.radius * tangentFactor);
        const ey = wy + (dx / len) * (z.radius * tangentFactor);
        const lx = wx + (dy / len) * (z.radius * tangentFactor);
        const ly = wy - (dx / len) * (z.radius * tangentFactor);

        intermediateWaypoints.push([ex, ey, cruiseAlt]);
        intermediateWaypoints.push([wx, wy, cruiseAlt]);
        intermediateWaypoints.push([lx, ly, cruiseAlt]);
      }
    }

    if (intermediateWaypoints.length === 0) {
      const offsetFactor = (origin.x * destination.y) % 2 === 0 ? 0.08 : -0.08;
      const mx = (origin.x + destination.x) / 2 + (destination.y - origin.y) * offsetFactor;
      const my = (origin.y + destination.y) / 2 - (destination.x - origin.x) * offsetFactor;
      intermediateWaypoints.push([mx, my, cruiseAlt]);
    }

    const fullPoints = [p0, p1, ...intermediateWaypoints, pEndCruise, pEndLand, pEndTouch];
    const length = totalLength(fullPoints);

    return {
      points: fullPoints,
      length,
      avoidanceDetected: avoidedZones.length > 0,
      avoidedZones,
    };
  }

  initFleet(count = 60) {
    this.drones = [];
    for (let i = 0; i < count; i++) {
      const droneNum = String(i + 1).padStart(2, "0");
      const droneClass = DRONE_CLASSES[i % DRONE_CLASSES.length];
      const hub = HUBS[i % HUBS.length];
      const target = DROP_PODS[(i * 3 + 2) % DROP_PODS.length];
      const parcel = PARCEL_TYPES[i % PARCEL_TYPES.length];

      let cruiseAlt = 50;
      let licenseId = "LIC-BQP-URB";

      if (droneClass.category === "VTOL Hybrid Wings") {
        cruiseAlt = 110 + (i % 3) * 12;
        licenseId = i % 4 === 0 ? "LIC-BQP-DEF" : "LIC-BQP-MED";
      } else if (droneClass.category === "Heavy-Lift Hexacopter") {
        cruiseAlt = 75 + (i % 3) * 10;
        licenseId = "LIC-BQP-LOG";
      }

      const license = FLIGHT_LICENSES.find((l) => l.id === licenseId);
      const flightPath = this.createPath(hub, target, cruiseAlt);

      const initialProgress = ((i * 0.083 + 0.03) % 0.95);
      const currentDist = initialProgress * flightPath.length;

      // Realistic schedule times
      const depHour = 10 + Math.floor(i / 15);
      const depMin = (i * 7) % 60;
      const durationMin = Math.round((flightPath.length / (droneClass.cruiseSpeed * 1000 / 60)));
      const etaMin = (depMin + durationMin) % 60;
      const etaHour = depHour + Math.floor((depMin + durationMin) / 60);

      const d = {
        id: `DR-${droneNum}`,
        flightNo: `VN-DR${droneNum}`,
        name: `AeroDrone ${droneNum}`,
        classSpec: droneClass,
        model: droneClass.model,
        category: droneClass.category,
        tierLevel: droneClass.tierLevel,
        license,
        licenseId: license.id,
        licenseCode: license.code,
        cruiseSpeed: droneClass.cruiseSpeed,
        speed: droneClass.cruiseSpeed,
        battery: 96 - (i * 2.3) % 55,
        voltage: (24.2 - (100 - (96 - (i * 2.3) % 55)) * 0.03).toFixed(1),
        currentAmps: (26 + (i % 8) * 2).toFixed(1),
        energyKwhKm: (0.16 + (i % 5) * 0.02).toFixed(2),
        state: initialProgress > 0.88 ? "delivering" : (initialProgress < 0.06 ? "charging" : "enroute"),
        stateTimer: 0,
        tetherY: 0,
        rotorAngle: 0,
        originHub: hub,
        targetPod: target,
        parcel,
        trackingCode: `HN-${droneClass.category[0]}${i + 100}`,
        depTime: `${String(depHour).padStart(2, "0")}:${String(depMin).padStart(2, "0")}`,
        etaTime: `${String(etaHour).padStart(2, "0")}:${String(etaMin).padStart(2, "0")}`,
        assignedPad: `PAD-0${(i % hub.pads) + 1}`,
        flightPath,
        currentDist,
        pos: { x: hub.x, y: hub.y, z: hub.z, heading: 0, pitch: 0 },
        inConflict: false,
        resolutionAdvisory: null,
        isJammed: false,
        jammedBy: null,
        altitudeBreach: false,
        authorizedBypass: false,
        altitudeHistory: [],
        whisperMode: false,
        noiseDba: 58,
        winchActive: false,
        winchLength: 0,
        winchPhase: "idle",
        winchTargetLength: 0,
        aiResolved: false,
        deconfliction: null,
        operator: license.id === "LIC-BQP-DEF" ? "Cục Tác Chiến BQP" : (license.id === "LIC-BQP-MED" ? "MedAir Cấp Cứu Y Tế" : (i % 2 === 0 ? "Viettel Post Drone Logistics" : "VNPost Air Express")),
        pilot: `Cpt. ${["Vũ Thành Nam", "Nguyễn Tuấn Anh", "Trần Đình Khang", "Lê Hoàng Phúc", "Đỗ Quang Minh"][i % 5]} (BVLOS #${8800 + i})`,
        squawk: license.id === "LIC-BQP-DEF" ? "7777" : (license.id === "LIC-BQP-MED" ? "7700" : `70${String(10 + (i % 60)).padStart(2, "0")}`),
        icaoHex: (0x888000 + i + 1).toString(16).toUpperCase(),
        verticalSpeedFpm: 0,
        verticalSpeedMs: 0,
        posHistory: [],
      };

      const interp = interpolatePath(d.flightPath.points, d.currentDist);
      d.pos = interp;
      this.drones.push(d);
    }
  }

  update(dt = 0.016, timeScale = 1.0) {
    const effectiveDt = dt * timeScale;
    this.activeJammingEngagements = [];

    for (const d of this.drones) {
      d.rotorAngle = (d.rotorAngle + effectiveDt * 35) % (Math.PI * 2);

      // Handle Emergency Hover State
      if (d.state === "hover_emergency") {
        d.speed = 0;
        d.battery = Math.max(5, d.battery - 0.005 * effectiveDt);
        continue;
      }

      // Handle Emergency Landing State
      if (d.state === "emergency_landing") {
        d.speed = 0;
        d.pos.z = Math.max(2, d.pos.z - 4.5 * effectiveDt);
        d.battery = Math.max(5, d.battery - 0.005 * effectiveDt);
        if (d.pos.z <= 2.2) {
          d.state = "emergency_landed";
        }
        continue;
      }

      // Handle Emergency Landed State
      if (d.state === "emergency_landed") {
        d.speed = 0;
        d.pos.z = 2;
        continue;
      }

      // Handle Tether Winch Drop State
      if (d.winchActive) {
        d.speed = 0;
        if (d.winchPhase === "lowering") {
          d.winchLength = Math.min(d.winchTargetLength, d.winchLength + 12.0 * effectiveDt);
          if (d.winchLength >= d.winchTargetLength) {
            d.winchPhase = "touchdown";
            d.winchTimer = 2.0;
            this.generateProofOfDelivery(d);
          }
        } else if (d.winchPhase === "touchdown") {
          d.winchTimer -= effectiveDt;
          if (d.winchTimer <= 0) {
            d.winchPhase = "raising";
          }
        } else if (d.winchPhase === "raising") {
          d.winchLength = Math.max(0, d.winchLength - 14.0 * effectiveDt);
          if (d.winchLength <= 0) {
            d.winchActive = false;
            d.winchPhase = "idle";
            d.state = "returning";
            d.flightPath = this.createPath(d.targetPod, d.originHub, d.pos.z);
            d.currentDist = 0;
            d.speed = d.cruiseSpeed * 1.1;
            d.parcel = { name: "Thùng rỗng (Return)", icon: "🔄", weight: 0.1, priority: "Hồi quy" };
          }
        }
        continue;
      }

      d.noiseDba = this.calculateDroneNoise(d);
      d.c2 = this.calculateC2Datalink(d);

      if (d.isJammed) {
        d.speed = Math.max(10, d.speed - 15 * effectiveDt);
        d.pos.z = Math.max(5, d.pos.z - 8.0 * effectiveDt);
        d.battery = Math.max(5, d.battery - 0.02 * effectiveDt);
        continue;
      }

      const weatherSpeedMult = this.currentWeather ? this.currentWeather.speedMultiplier : 1.0;
      const weatherBurnMult = this.currentWeather ? this.currentWeather.batteryBurnMultiplier : 1.0;

      if (d.state === "enroute") {
        d.currentDist += ((d.speed * weatherSpeedMult) / 3.6) * effectiveDt;
        this.totalDistanceM += ((d.speed * weatherSpeedMult) / 3.6) * effectiveDt;
        d.battery = Math.max(5, d.battery - 0.007 * weatherBurnMult * effectiveDt);

        if (d.currentDist >= d.flightPath.length) {
          d.currentDist = d.flightPath.length;
          d.state = "delivering";
          d.stateTimer = 5.0;
          d.speed = 0;
        }
      } else if (d.state === "delivering") {
        d.stateTimer -= effectiveDt;
        const t = Math.max(0, d.stateTimer / 5.0);
        d.tetherY = Math.sin((1 - t) * Math.PI) * 4.5;
        d.battery = Math.max(5, d.battery - 0.003 * effectiveDt);

        if (d.stateTimer <= 0) {
          this.completedCount++;
          d.state = "returning";
          d.flightPath = this.createPath(d.targetPod, d.originHub, d.pos.z);
          d.currentDist = 0;
          d.speed = d.cruiseSpeed * 1.1;
          d.parcel = { name: "Thùng rỗng (Return)", icon: "🔄", weight: 0.1, priority: "Hồi quy" };
        }
      } else if (d.state === "returning") {
        d.currentDist += ((d.speed * weatherSpeedMult) / 3.6) * effectiveDt;
        this.totalDistanceM += ((d.speed * weatherSpeedMult) / 3.6) * effectiveDt;
        d.battery = Math.max(5, d.battery - 0.006 * weatherBurnMult * effectiveDt);

        if (d.currentDist >= d.flightPath.length) {
          d.currentDist = d.flightPath.length;
          d.state = "charging";
          d.stateTimer = 6.0;
          d.speed = 0;
        }
      } else if (d.state === "charging") {
        d.battery = Math.min(100, d.battery + 8.0 * effectiveDt);
        d.stateTimer -= effectiveDt;
        if (d.stateTimer <= 0) {
          const nextTarget = DROP_PODS[Math.floor(Math.random() * DROP_PODS.length)];
          const nextParcel = PARCEL_TYPES[Math.floor(Math.random() * PARCEL_TYPES.length)];
          d.targetPod = nextTarget;
          d.parcel = nextParcel;
          d.trackingCode = `HN-${Math.floor(1000 + Math.random() * 9000)}`;
          d.flightPath = this.createPath(d.originHub, nextTarget, d.pos.z);
          d.currentDist = 0;
          d.speed = d.cruiseSpeed;
          d.state = "enroute";
        }
      }

      const interp = interpolatePath(d.flightPath.points, d.currentDist);
      d.pos = interp;

      if (Math.random() < 0.1) {
        d.altitudeHistory.push(Math.round(interp.z));
        if (d.altitudeHistory.length > 25) d.altitudeHistory.shift();
      }
    }

    // Advance 90s Robotic Battery Swapping Station
    if (this.batterySwap && this.batterySwap.active) {
      this.batterySwap.countdown = Math.max(0, +(this.batterySwap.countdown - effectiveDt * 3.5).toFixed(1));
      this.batterySwap.progress = Math.min(100, Math.round(((90 - this.batterySwap.countdown) / 90) * 100));
      const cd = this.batterySwap.countdown;
      if (cd > 75) this.batterySwap.phase = "Khóa ngàm & Mở nắp khoang pin UAV";
      else if (cd > 55) this.batterySwap.phase = "Robot rút Pack pin cạn (14%) chuyển khay ni-tơ";
      else if (cd > 35) this.batterySwap.phase = "Gắp Pack pin mới 100% (Slot BAY-03) từ buồng sạc";
      else if (cd > 15) this.batterySwap.phase = "Lắp khít chốt pin & Khóa ngàm cơ học đa điểm";
      else if (cd > 0) this.batterySwap.phase = "Kiểm tra thông mạch 24.8V & Hiệu chuẩn BMS";
      else {
        this.batterySwap.phase = "HOÀN TẤT ĐỔI PIN (100% SẴN SÀNG)";
        this.batterySwap.active = false;
        const targetDrone = this.drones.find((x) => x.id === this.batterySwap.droneId);
        if (targetDrone) targetDrone.battery = 100;
      }
    }

    this.verifyAirspaceCompliance();
    this.detectAndResolveConflicts();
  }

  verifyAirspaceCompliance() {
    for (const d of this.drones) {
      d.altitudeBreach = false;
      d.authorizedBypass = false;

      if (d.pos.z > d.license.maxAltitude + 5) {
        d.altitudeBreach = true;
      }

      for (const zone of AIRSPACE_ZONES) {
        const horizDist = Math.hypot(d.pos.x - zone.x, d.pos.y - zone.y);
        const insideCylinder = horizDist < zone.radius && d.pos.z < zone.height;

        if (insideCylinder) {
          const isExempt = d.license.exemptZones.includes(zone.id);
          if (isExempt) {
            d.authorizedBypass = true;
          } else {
            d.isJammed = true;
            // STRICTLY the jamming station located INSIDE this specific zone!
            const jammer = JAMMING_STATIONS.find((s) => s.protectingZone === zone.id);
            if (jammer) {
              d.jammedBy = jammer;
              this.activeJammingEngagements.push({ drone: d, station: jammer, zone });
            }
          }
        }
      }
    }
  }

  detectAndResolveConflicts() {
    this.conflicts = [];
    const thresholdSeparation = 135;

    for (let i = 0; i < this.drones.length; i++) {
      for (let j = i + 1; j < this.drones.length; j++) {
        const d1 = this.drones[i];
        const d2 = this.drones[j];

        if ((d1.state !== "enroute" && d1.state !== "returning") ||
            (d2.state !== "enroute" && d2.state !== "returning") ||
            d1.isJammed || d2.isJammed) {
          continue;
        }

        const dist = dist3D(
          [d1.pos.x, d1.pos.y, d1.pos.z],
          [d2.pos.x, d2.pos.y, d2.pos.z]
        );

        if (dist < thresholdSeparation) {
          d1.inConflict = true;
          d2.inConflict = true;
          d1.aiResolved = true;
          d2.aiResolved = true;

          if (d1.pos.z >= d2.pos.z) {
            d1.pos.z += 0.45;
            d1.resolutionAdvisory = "AI 4D: TÁCH CAO ĐỘ +25M (CLIMB)";
            d1.deconfliction = {
              active: true,
              altOffset: 25,
              reason: "AI 4D Vertical Separation (+25m)",
              conflictPt: [d1.pos.x, d1.pos.y, d1.pos.z],
              detourPt: [d1.pos.x + 35, d1.pos.y + 20, d1.pos.z + 25],
            };
            d2.pos.z = Math.max(40, d2.pos.z - 0.35);
            d2.resolutionAdvisory = "AI 4D: DUY TRÌ HÀNH LANG (HOLD)";
          } else {
            d2.pos.z += 0.45;
            d2.resolutionAdvisory = "AI 4D: TÁCH CAO ĐỘ +25M (CLIMB)";
            d2.deconfliction = {
              active: true,
              altOffset: 25,
              reason: "AI 4D Vertical Separation (+25m)",
              conflictPt: [d2.pos.x, d2.pos.y, d2.pos.z],
              detourPt: [d2.pos.x + 35, d2.pos.y + 20, d2.pos.z + 25],
            };
            d1.pos.z = Math.max(40, d1.pos.z - 0.35);
            d1.resolutionAdvisory = "AI 4D: DUY TRÌ HÀNH LANG (HOLD)";
          }

          this.conflicts.push({ d1, d2, distance: Math.round(dist) });
        } else {
          if (dist > thresholdSeparation + 50) {
            if (d1.aiResolved && !this.conflicts.some((c) => c.d1 === d1 || c.d2 === d1)) d1.aiResolved = false;
            if (d2.aiResolved && !this.conflicts.some((c) => c.d1 === d2 || c.d2 === d2)) d2.aiResolved = false;
          }
        }
      }
    }
  }

  // Helper: Get nearby obstacles (other drones, tall buildings, and NFZ boundaries) for Obstacle Radar
  getNearbyObstacles(drone, maxRadius = 350) {
    const obstacles = [];

    // 1. Nearby drones
    for (const other of this.drones) {
      if (other === drone) continue;
      const d = dist3D([drone.pos.x, drone.pos.y, drone.pos.z], [other.pos.x, other.pos.y, other.pos.z]);
      if (d <= maxRadius) {
        const dx = other.pos.x - drone.pos.x;
        const dy = other.pos.y - drone.pos.y;
        const dz = other.pos.z - drone.pos.z;
        obstacles.push({
          type: "drone",
          id: other.id,
          dist: Math.round(d),
          dx, dy, dz,
          isDanger: d < 120,
        });
      }
    }

    // 2. Nearby NFZ boundaries
    for (const zone of AIRSPACE_ZONES) {
      const d = Math.hypot(drone.pos.x - zone.x, drone.pos.y - zone.y) - zone.radius;
      if (d < maxRadius && d > -zone.radius) {
        obstacles.push({
          type: "nfz",
          id: zone.id,
          name: zone.name,
          dist: Math.max(0, Math.round(d)),
          isDanger: d < 150,
        });
      }
    }

    return obstacles;
  }

  // Helper: Get Vertiport Flight Schedule (Departures, Inbound Arrivals, and Landed History)
  getHubFlightSchedule(hubId) {
    const hub = HUBS.find((h) => h.id === hubId) || HUBS[0];
    const departures = [];
    const arrivals = [];

    this.drones.forEach((d) => {
      if (d.originHub.id === hub.id) {
        departures.push({
          flightNo: d.flightNo,
          droneId: d.id,
          droneRef: d,
          type: "departure",
          typeLabel: "Sắp Xuất Phát / Cất Cánh",
          model: d.model,
          category: d.category,
          tierLevel: d.tierLevel,
          origin: hub.name,
          destination: d.targetPod.name,
          depTime: d.depTime,
          etaTime: d.etaTime,
          actualLandTime: "--:--",
          status: d.state === "charging" ? "CHỜ CẤT CÁNH (BOARDING)" : (d.state === "delivering" ? "ĐANG TIẾP ĐẤT" : "ĐANG BAY (EN ROUTE)"),
          statusClass: d.state === "charging" ? "warn" : "ok",
          gate: d.assignedPad,
          cargo: d.parcel.name,
          parcel: d.parcel,
          license: d.license,
          batteryRemaining: `${Math.round(d.battery)}%`,
          avgSpeed: `${Math.round(d.speed || d.cruiseSpeed)} km/h`,
          totalDistKm: `${(d.flightPath.length / 1000).toFixed(1)} km`,
        });
      }
      if (d.targetPod.id === hub.id || (d.state === "returning" && d.originHub.id === hub.id)) {
        arrivals.push({
          flightNo: d.flightNo,
          droneId: d.id,
          droneRef: d,
          type: "arrival",
          typeLabel: "Đang Bay Tới Tiếp Nhận (Inbound)",
          model: d.model,
          category: d.category,
          tierLevel: d.tierLevel,
          origin: d.targetPod.name,
          destination: hub.name,
          depTime: d.depTime,
          etaTime: d.etaTime,
          actualLandTime: "--:--",
          status: d.state === "returning" ? "ĐANG VỀ TRẠM (INBOUND)" : "ĐÚNG GIỜ (ON SCHEDULE)",
          statusClass: "info",
          gate: d.assignedPad,
          cargo: d.parcel.name,
          parcel: d.parcel,
          license: d.license,
          batteryRemaining: `${Math.round(d.battery)}%`,
          avgSpeed: `${Math.round(d.speed || d.cruiseSpeed)} km/h`,
          totalDistKm: `${(d.flightPath.length / 1000).toFixed(1)} km`,
        });
      }
    });

    const history = [
      {
        flightNo: "VN-DR08",
        droneId: "DR-08",
        droneRef: this.drones.find((d) => d.id === "DR-08"),
        type: "history",
        typeLabel: "Lịch Sử Đã Tiếp Nhận Thành Công",
        model: "AeroDrop Falcon V3",
        category: "VTOL Hybrid Wings",
        tierLevel: "Tầng 3 (100–140m)",
        origin: "Ga Hà Nội Express Port",
        destination: hub.name,
        depTime: "09:15",
        etaTime: "09:28",
        actualLandTime: "09:28",
        gate: "PAD-02",
        status: "ĐÃ TIẾP NHẬN",
        statusClass: "ok",
        cargo: "Mẫu máu & Tế bào gốc lạnh (1.5 kg)",
        parcel: { name: "Mẫu máu & Tế bào gốc lạnh", icon: "🩸", weight: 1.5, priority: "Khẩn cấp" },
        license: { code: "LIC-BQP-MED", name: "Giấy Phép Y Tế Khẩn Cấp BQP", authority: "Cục Tác Chiến BQP & Bộ Y Tế" },
        batteryRemaining: "82%",
        avgSpeed: "82 km/h",
        totalDistKm: "5.4 km",
        durationMin: "13 phút",
      },
      {
        flightNo: "VN-DR15",
        droneId: "DR-15",
        droneRef: this.drones.find((d) => d.id === "DR-15"),
        type: "history",
        typeLabel: "Lịch Sử Đã Tiếp Nhận Thành Công",
        model: "HexaLift Heavy Pro",
        category: "Heavy-Lift Hexacopter",
        tierLevel: "Tầng 2 (65–95m)",
        origin: "Depot Metro Nhổn",
        destination: hub.name,
        depTime: "09:30",
        etaTime: "09:47",
        actualLandTime: "09:47",
        gate: "PAD-04",
        status: "ĐÃ TIẾP NHẬN",
        statusClass: "ok",
        cargo: "Linh kiện vi cơ bán dẫn (3.8 kg)",
        parcel: { name: "Linh kiện vi cơ bán dẫn", icon: "🔬", weight: 3.8, priority: "Cao" },
        license: { code: "LIC-BQP-LOG", name: "Giấy Phép Vận Tải Logistics Hạng Nặng", authority: "Cục Hàng Không Việt Nam (CAAV)" },
        batteryRemaining: "74%",
        avgSpeed: "52 km/h",
        totalDistKm: "6.8 km",
        durationMin: "17 phút",
      },
      {
        flightNo: "VN-DR22",
        droneId: "DR-22",
        droneRef: this.drones.find((d) => d.id === "DR-22"),
        type: "history",
        typeLabel: "Lịch Sử Đã Tiếp Nhận Thành Công",
        model: "SkyCourier X4",
        category: "Agile Urban Courier",
        tierLevel: "Tầng 1 (30–60m)",
        origin: "Drop Pod 08 Mỹ Đình",
        destination: hub.name,
        depTime: "09:45",
        etaTime: "09:54",
        actualLandTime: "09:54",
        gate: "PAD-01",
        status: "ĐÃ TIẾP NHẬN",
        statusClass: "ok",
        cargo: "Bưu kiện hỏa tốc tài liệu (0.8 kg)",
        parcel: { name: "Bưu kiện hỏa tốc tài liệu", icon: "📁", weight: 0.8, priority: "Tiêu chuẩn" },
        license: { code: "LIC-BQP-URB", name: "Giấy Phép Đô Thị Thương Mại CAAV/BQP", authority: "Cục Hàng Không & UBND TP Hà Nội" },
        batteryRemaining: "89%",
        avgSpeed: "58 km/h",
        totalDistKm: "3.2 km",
        durationMin: "9 phút",
      },
      {
        flightNo: "VN-DR03",
        droneId: "DR-03",
        droneRef: this.drones.find((d) => d.id === "DR-03"),
        type: "history",
        typeLabel: "Lịch Sử Đã Tiếp Nhận Thành Công",
        model: "AeroDrop Falcon V3",
        category: "VTOL Hybrid Wings",
        tierLevel: "Tầng 3 (100–140m)",
        origin: "Bệnh Viện Nhi TW",
        destination: hub.name,
        depTime: "10:02",
        etaTime: "10:14",
        actualLandTime: "10:14",
        gate: "PAD-03",
        status: "ĐÃ TIẾP NHẬN",
        statusClass: "ok",
        cargo: "Thuốc đặc trị & Huyết thanh (1.2 kg)",
        parcel: { name: "Thuốc đặc trị & Huyết thanh", icon: "💊", weight: 1.2, priority: "Khẩn cấp" },
        license: { code: "LIC-BQP-MED", name: "Giấy Phép Y Tế Khẩn Cấp BQP", authority: "Cục Tác Chiến BQP & Bộ Y Tế" },
        batteryRemaining: "86%",
        avgSpeed: "85 km/h",
        totalDistKm: "4.9 km",
        durationMin: "12 phút",
      },
      {
        flightNo: "VN-DR31",
        droneId: "DR-31",
        droneRef: this.drones.find((d) => d.id === "DR-31"),
        type: "history",
        typeLabel: "Lịch Sử Đã Tiếp Nhận Thành Công",
        model: "SkyCourier X4",
        category: "Agile Urban Courier",
        tierLevel: "Tầng 1 (30–60m)",
        origin: "Drop Pod 03 Indochina",
        destination: hub.name,
        depTime: "10:10",
        etaTime: "10:18",
        actualLandTime: "10:18",
        gate: "PAD-05",
        status: "ĐÃ TIẾP NHẬN",
        statusClass: "ok",
        cargo: "Thiết bị y tế cấp cứu Defibrillator (2.9 kg)",
        parcel: { name: "Thiết bị y tế cấp cứu Defibrillator", icon: "⚡", weight: 2.9, priority: "Tối khẩn" },
        license: { code: "LIC-BQP-MED", name: "Giấy Phép Y Tế Khẩn Cấp BQP", authority: "Cục Tác Chiến BQP & Bộ Y Tế" },
        batteryRemaining: "80%",
        avgSpeed: "60 km/h",
        totalDistKm: "2.7 km",
        durationMin: "8 phút",
      },
      {
        flightNo: "VN-DR19",
        droneId: "DR-19",
        droneRef: this.drones.find((d) => d.id === "DR-19"),
        type: "history",
        typeLabel: "Lịch Sử Đã Tiếp Nhận Thành Công",
        model: "HexaLift Heavy Pro",
        category: "Heavy-Lift Hexacopter",
        tierLevel: "Tầng 2 (65–95m)",
        origin: "Kim Mã Commercial Hub",
        destination: hub.name,
        depTime: "10:15",
        etaTime: "10:29",
        actualLandTime: "10:29",
        gate: "PAD-06",
        status: "ĐÃ TIẾP NHẬN",
        statusClass: "ok",
        cargo: "Mẫu sinh phẩm y tế khẩn (2.1 kg)",
        parcel: { name: "Mẫu sinh phẩm y tế khẩn", icon: "🩺", weight: 2.1, priority: "Khẩn cấp" },
        license: { code: "LIC-BQP-LOG", name: "Giấy Phép Vận Tải Logistics Hạng Nặng", authority: "Cục Hàng Không Việt Nam (CAAV)" },
        batteryRemaining: "78%",
        avgSpeed: "54 km/h",
        totalDistKm: "4.5 km",
        durationMin: "14 phút",
      },
    ];

    return {
      hub,
      departures: departures.slice(0, 8),
      arrivals: arrivals.slice(0, 6),
      history,
    };
  }

  triggerRogueIntrusion() {
    let rogue = this.drones.find((d) => d.id === "DR-ROGUE");
    if (!rogue) {
      rogue = {
        id: "DR-ROGUE",
        flightNo: "UNREG-X99",
        name: "UAV Xâm Phạm Không Phép (Rogue Drone)",
        model: "DJI Matrice 350 RTK (Unregistered)",
        category: "Mục Tiêu Không Xác Định",
        tierLevel: "Xâm Phạm Trái Phép",
        classSpec: {
          category: "Mục Tiêu Không Xác Định",
          model: "DJI Matrice 350 RTK",
          cruiseSpeed: 65,
          hasFixedWings: false,
          color: "#ff0055",
        },
        license: {
          id: "NONE",
          code: "KHÔNG CÓ GIẤY PHÉP",
          name: "Không Có Giấy Phép Cục Tác Chiến BQP",
          classType: "BẤT HỢP PHÁP (UNLICENSED)",
          authority: "Chưa Đăng Ký Định Danh",
          color: "#ff0055",
          maxAltitude: 0,
          exemptZones: [],
          hash: "INVALID-UNVERIFIED",
        },
        licenseId: "NONE",
        licenseCode: "UNLICENSED",
        cruiseSpeed: 65,
        speed: 65,
        battery: 80,
        voltage: "22.4",
        currentAmps: "34.0",
        energyKwhKm: "0.22",
        state: "enroute",
        stateTimer: 0,
        tetherY: 0,
        rotorAngle: 0,
        originHub: HUBS[1],
        targetPod: DROP_PODS[4],
        parcel: { name: "Hàng cấm / Không khai báo", icon: "⚠️", weight: 3.0, priority: "Bất hợp pháp" },
        trackingCode: "INTRUDER-99",
        depTime: "10:55",
        etaTime: "11:05",
        assignedPad: "UNAUTH",
        flightPath: {
          points: [
            [2500, 300, 110],
            [3500, 600, 110],
            [4100, 750, 110],
          ],
          length: 1650,
        },
        currentDist: 0,
        pos: { x: 2600, y: 350, z: 110, heading: 1.2, pitch: 0 },
        inConflict: false,
        resolutionAdvisory: null,
        isJammed: false,
        jammedBy: null,
        altitudeBreach: false,
        authorizedBypass: false,
        altitudeHistory: [],
        whisperMode: false,
        noiseDba: 58,
        winchActive: false,
        winchLength: 0,
        winchPhase: "idle",
        winchTargetLength: 0,
        aiResolved: false,
        deconfliction: null,
        operator: license.id === "LIC-BQP-DEF" ? "Cục Tác Chiến BQP" : (license.id === "LIC-BQP-MED" ? "MedAir Cấp Cứu Y Tế" : (i % 2 === 0 ? "Viettel Post Drone Logistics" : "VNPost Air Express")),
        pilot: `Cpt. ${["Vũ Thành Nam", "Nguyễn Tuấn Anh", "Trần Đình Khang", "Lê Hoàng Phúc", "Đỗ Quang Minh"][i % 5]} (BVLOS #${8800 + i})`,
        squawk: license.id === "LIC-BQP-DEF" ? "7777" : (license.id === "LIC-BQP-MED" ? "7700" : `70${String(10 + (i % 60)).padStart(2, "0")}`),
        icaoHex: (0x888000 + i + 1).toString(16).toUpperCase(),
        verticalSpeedFpm: 0,
        verticalSpeedMs: 0,
        posHistory: [],
      };
      this.drones.push(rogue);
    } else {
      rogue.currentDist = 0;
      rogue.pos = { x: 2600, y: 350, z: 110, heading: 1.2, pitch: 0 };
      rogue.isJammed = false;
      rogue.speed = 65;
    }

    this.securityIntrusionsStopped++;
    return rogue;
  }

  triggerLicensedMedicalFlight() {
    const medDrone = this.drones.find((d) => d.license.id === "LIC-BQP-MED") || this.drones[0];
    medDrone.license = FLIGHT_LICENSES.find((l) => l.id === "LIC-BQP-MED");
    medDrone.licenseId = "LIC-BQP-MED";
    medDrone.licenseCode = medDrone.license.code;
    medDrone.parcel = { name: "Trái Tim Cứu Người (Organ Transplant)", icon: "❤️", weight: 2.5, priority: "Tối khẩn" };
    medDrone.trackingCode = "BQP-EMERGENCY-ORGAN";

    medDrone.flightPath = {
      points: [
        [-520, 220, 120],
        [1450, -750, 120],
        [3500, -800, 80],
        [5050, -1550, 26],
      ],
      length: 5800,
    };
    medDrone.currentDist = 0;
    medDrone.state = "enroute";
    medDrone.speed = 88;
    medDrone.isJammed = false;

    return medDrone;
  }

  // -------------------------------------------------- 1. NOISE PROFILE & WHISPER MODE
  calculateDroneNoise(d) {
    if (!d || !d.pos) return 55;
    let base = 58 + ((d.speed || 60) / 100) * 12 + ((d.parcel?.weight || 1.5) / 5) * 6 - ((d.pos.z || 80) / 150) * 8;
    if (d.whisperMode) base -= 14;
    return Math.max(42, Math.min(85, +base.toFixed(1)));
  }

  calculateC2Datalink(d) {
    if (!d || !d.pos) return null;
    let nearestTower = CELL_TOWERS_5G[0];
    let minDist = Infinity;
    for (const twr of CELL_TOWERS_5G) {
      const dist = Math.hypot(d.pos.x - twr.x, d.pos.y - twr.y);
      if (dist < minDist) {
        minDist = dist;
        nearestTower = twr;
      }
    }
    const distM = Math.round(minDist);
    let rsrp = -60 - Math.round((distM / 2200) * 42);
    rsrp = Math.max(-108, Math.min(-58, rsrp));
    const pingMs = Math.round(8 + (distM / 2000) * 24);
    const isSatcom = distM > 1850;
    return {
      tower: nearestTower,
      distanceM: distM,
      rsrpDbm: rsrp,
      pingMs: pingMs,
      bandwidthMbps: isSatcom ? 15 : Math.max(45, 140 - Math.round(distM / 22)),
      type: isSatcom ? "🛰️ SATCOM Iridium Backup" : "📶 5G Standalone (URLLC)",
      status: rsrp > -85 ? "EXCELLENT" : (rsrp > -98 ? "GOOD" : "DEGRADED"),
    };
  }

  toggleWhisperMode(droneId) {
    const d = this.drones.find((x) => x.id === droneId);
    if (!d) return null;
    d.whisperMode = !d.whisperMode;
    d.noiseDba = this.calculateDroneNoise(d);
    return {
      drone: d,
      whisperMode: d.whisperMode,
      noiseDba: d.noiseDba,
      msg: d.whisperMode
        ? `🔇 Đã kích hoạt Whisper Mode: Giảm ồn -14dB (Hiện tại: ${d.noiseDba} dBA · Vòng tua êm ái)`
        : `🔊 Trở về chế độ bay tiêu chuẩn (Hiện tại: ${d.noiseDba} dBA · Tối đa hiệu suất động cơ)`,
    };
  }

  // -------------------------------------------------- 2. TETHER WINCH DROP & PROOF-OF-DELIVERY
  triggerWinchDrop(droneId) {
    const d = this.drones.find((x) => x.id === droneId);
    if (!d) return null;
    d.winchActive = true;
    d.winchPhase = "lowering";
    d.winchLength = 0;
    d.winchTargetLength = Math.max(15, (d.pos.z || 40) - 2.5);
    d.speed = 0;
    return { drone: d, msg: `🪢 Bắt đầu hạ cáp Winch (${Math.round(d.winchTargetLength)}m) tiếp đất an toàn!` };
  }

  generateProofOfDelivery(d) {
    const pod = d.targetPod || DROP_PODS[0];
    const hash = "SHA256:" + Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
    const now = new Date();
    const timeStr = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}:${String(now.getSeconds()).padStart(2, "0")}`;
    const dateStr = `${String(now.getDate()).padStart(2, "0")}/${String(now.getMonth() + 1).padStart(2, "0")}/${now.getFullYear()}`;

    const receipt = {
      podId: pod.id,
      podName: pod.name,
      flightNo: d.flightNo,
      droneId: d.id,
      recipient: d.parcel?.priority === "Tối khẩn" ? "BS. Trưởng Kíp Trực Cấp Cứu" : "Bộ phận Tiếp nhận Bưu chính Đô thị",
      phone: "09" + Math.floor(10000000 + Math.random() * 90000000),
      cargo: `${d.parcel?.name || "Kiện hàng bưu điện"} (${d.parcel?.weight || 1.5} kg)`,
      timestamp: timeStr,
      date: dateStr,
      gpsCoord: `${toLL(d.pos.x, d.pos.y)[1].toFixed(4)}°N, ${toLL(d.pos.x, d.pos.y)[0].toFixed(4)}°E`,
      cryptoSign: hash,
      status: "BÀN GIAO THÀNH CÔNG (CÁP WINCH)",
      winchDescentTimeSec: 15,
    };

    this.deliveryReceipts.unshift(receipt);
    if (this.deliveryReceipts.length > 20) this.deliveryReceipts.pop();
    this.completedCount++;
    return receipt;
  }

  // -------------------------------------------------- 3. AUTOMATED 90S ROBOTIC BATTERY SWAP
  startBatterySwap(hubId = "HUB-02", droneId = "DR-02") {
    this.batterySwap.active = true;
    this.batterySwap.hubId = hubId;
    this.batterySwap.droneId = droneId;
    this.batterySwap.countdown = 90;
    this.batterySwap.progress = 0;
    this.batterySwap.phase = "Khóa ngàm & Mở nắp khoang pin UAV";
    return this.batterySwap;
  }

  // -------------------------------------------------- 4. URBAN SAR RESCUE SWARM SCENARIO
  triggerUrbanRescueScenario() {
    this.sarEmergencyActive = true;

    // Put commercial drones into lane holding / slow cruise
    this.drones.forEach((d) => {
      if (!d.id.startsWith("SAR-")) {
        d.speed = Math.max(25, d.speed * 0.6);
        d.resolutionAdvisory = "🚨 GIỮ HÀNH LANG: NHƯỜNG KHÔNG PHẬN CỨU HỘ SAR";
      }
    });

    // Create or locate 4 SAR drones
    const sarConfigs = [
      { id: "SAR-01", flightNo: "SAR-FIRE01", name: "UAV Cứu Hỏa & FLIR Camera", target: DROP_PODS[1], cargo: "Camera Ảnh Nhiệt FLIR & Cảm Biến Khói Độc (5.2 kg)" },
      { id: "SAR-02", flightNo: "SAR-FLOOD02", name: "UAV Cứu Hộ Bão Lũ Sông Hồng", target: DROP_PODS[6], cargo: "Phao Cứu Sinh Tự Phồng & Dây Thoát Hiểm (4.8 kg)" },
      { id: "SAR-03", flightNo: "SAR-MED03", name: "UAV Cấp Cứu Máu & Oxy", target: DROP_PODS[3], cargo: "Bình Oxy Vi Cơ & Túi Máu Cấp Cứu (3.5 kg)" },
      { id: "SAR-04", flightNo: "SAR-COMS04", name: "Trạm Phát Sóng 5G Trên Không", target: DROP_PODS[0], cargo: "Trạm Repeater Viễn Thông Khẩn Cấp (6.0 kg)" },
    ];

    sarConfigs.forEach((cfg) => {
      let sar = this.drones.find((d) => d.id === cfg.id);
      if (!sar) {
        sar = {
          id: cfg.id,
          flightNo: cfg.flightNo,
          name: cfg.name,
          classSpec: { category: "SAR Emergency Swarm", model: "HexaRescue Pro", cruiseSpeed: 95, hasFixedWings: false, color: "#ff2200" },
          model: "HexaRescue Pro",
          category: "Cứu Hộ Khẩn Cấp (SAR)",
          tierLevel: "Ưu Tiên Tối Cao Tầng 3",
          license: FLIGHT_LICENSES.find((l) => l.id === "LIC-BQP-MED") || FLIGHT_LICENSES[0],
          licenseId: "LIC-BQP-MED",
          licenseCode: "LIC-BQP-MED-SAR",
          cruiseSpeed: 95,
          speed: 95,
          battery: 98,
          voltage: "25.2",
          currentAmps: "38.0",
          energyKwhKm: "0.24",
          state: "enroute",
          stateTimer: 0,
          tetherY: 0,
          rotorAngle: 0,
          originHub: HUBS[1],
          targetPod: cfg.target,
          parcel: { name: cfg.cargo, icon: "🚨", weight: 4.5, priority: "TỐI KHẨN SAR" },
          trackingCode: `SAR-${cfg.id}`,
          depTime: "11:20",
          etaTime: "11:28",
          assignedPad: "PAD-SAR",
          flightPath: this.createPath(HUBS[1], cfg.target, 125),
          currentDist: 0,
          pos: { x: HUBS[1].x, y: HUBS[1].y, z: 125, heading: 0, pitch: 0 },
          inConflict: false,
          resolutionAdvisory: "🚨 ƯU TIÊN TUYỆT ĐỐI KHÔNG LƯU",
          isJammed: false,
          altitudeBreach: false,
          authorizedBypass: true,
          altitudeHistory: [],
          whisperMode: false,
          noiseDba: 65,
          winchActive: false,
          winchLength: 0,
          winchPhase: "idle",
          winchTargetLength: 0,
          aiResolved: true,
          deconfliction: null,
          isSar: true,
        };
        this.drones.unshift(sar);
      } else {
        sar.currentDist = 0;
        sar.speed = 95;
        sar.state = "enroute";
      }
    });

    return { msg: "🚨 Đã kích hoạt Phi đội cứu hộ khẩn cấp SAR! Không phận thương mại chuyển sang chế độ nhường đường!" };
  }

  resetUrbanRescueScenario() {
    this.sarEmergencyActive = false;
    this.drones.forEach((d) => {
      d.speed = d.cruiseSpeed || 65;
      d.resolutionAdvisory = null;
    });
    return { msg: "Đã khôi phục không phận thương mại về trạng thái bình thường." };
  }

  // -------------------------------------------------- 5. MULTI-TARGET SWARM INTRUSION & C-UAS DEFENSE
  triggerSwarmIntrusion() {
    this.swarmIntrusionActive = true;
    const zone = AIRSPACE_ZONES[0]; // Ba Đình NFZ-01

    const swarmSpawns = [
      { id: "ROGUE-ALPHA", name: "UAV Xâm Phạm Bắc (Tây Hồ)", x: zone.x, y: zone.y + 1100, z: 110, heading: -Math.PI / 2 },
      { id: "ROGUE-BRAVO", name: "UAV Xâm Phạm Nam (Đống Đa)", x: zone.x, y: zone.y - 1100, z: 95, heading: Math.PI / 2 },
      { id: "ROGUE-CHARLIE", name: "UAV Xâm Phạm Tây (Cầu Giấy)", x: zone.x - 1100, y: zone.y, z: 120, heading: 0 },
      { id: "ROGUE-DELTA", name: "UAV Xâm Phạm Đông (Hoàn Kiếm)", x: zone.x + 1100, y: zone.y, z: 105, heading: Math.PI },
    ];

    this.swarmRogueDrones = [];

    swarmSpawns.forEach((cfg) => {
      let r = this.drones.find((d) => d.id === cfg.id);
      if (!r) {
        r = {
          id: cfg.id,
          flightNo: `SWARM-${cfg.id.slice(-1)}`,
          name: cfg.name,
          classSpec: { category: "Mục Tiêu Tấn Công Bầy Đàn", model: "FPV Attack Drone", cruiseSpeed: 78, hasFixedWings: false, color: "#ff0055" },
          model: "FPV Swarm Drone",
          category: "Bầy Drone Xâm Phạm",
          tierLevel: "Bất Hợp Pháp",
          license: { id: "NONE", code: "UNLICENSED", name: "Không Giấy Phép", authority: "Mục Tiêu Thù Địch", color: "#ff0055", maxAltitude: 0, exemptZones: [] },
          licenseId: "NONE",
          licenseCode: "UNLICENSED",
          cruiseSpeed: 78,
          speed: 78,
          battery: 85,
          voltage: "22.2",
          currentAmps: "36.0",
          energyKwhKm: "0.22",
          state: "enroute",
          stateTimer: 0,
          tetherY: 0,
          rotorAngle: 0,
          originHub: HUBS[1],
          targetPod: DROP_PODS[4],
          parcel: { name: "Thiết bị gây nhiễu / Chất cấm", icon: "💣", weight: 3.5, priority: "Bất hợp pháp" },
          trackingCode: `SWARM-${cfg.id}`,
          depTime: "11:30",
          etaTime: "11:35",
          assignedPad: "UNAUTH",
          flightPath: {
            points: [
              [cfg.x, cfg.y, cfg.z],
              [zone.x + (cfg.x - zone.x) * 0.3, zone.y + (cfg.y - zone.y) * 0.3, cfg.z],
              [zone.x, zone.y, cfg.z],
            ],
            length: 1100,
          },
          currentDist: 0,
          pos: { x: cfg.x, y: cfg.y, z: cfg.z, heading: cfg.heading, pitch: 0 },
          inConflict: false,
          resolutionAdvisory: null,
          isJammed: false,
          jammedBy: null,
          altitudeBreach: true,
          authorizedBypass: false,
          altitudeHistory: [],
          whisperMode: false,
          noiseDba: 78,
          winchActive: false,
          winchLength: 0,
          winchPhase: "idle",
          winchTargetLength: 0,
          aiResolved: false,
          deconfliction: null,
          isSwarmRogue: true,
        };
        this.drones.push(r);
      } else {
        r.pos = { x: cfg.x, y: cfg.y, z: cfg.z, heading: cfg.heading, pitch: 0 };
        r.currentDist = 0;
        r.isJammed = false;
        r.speed = 78;
      }
      this.swarmRogueDrones.push(r);
    });

    this.securityIntrusionsStopped += 4;
    return {
      swarm: this.swarmRogueDrones,
      zone,
      msg: `🚨 BÁO ĐỘNG QUỐC PHÒNG: 4 UAV Lạ xâm phạm đồng thời từ 4 hướng vào ${zone.name}! Trạm C-UAS kích hoạt chế độ tác chiến đa mục tiêu!`,
    };
  }

  // -------------------------------------------------- 6. UTM BLACKBOX VIOLATION LOGGER
  logViolation(v) {
    const ticketId = `VIO-2026-${String(this.violations.length + 1).padStart(3, "0")}`;
    const now = new Date();
    const timeStr = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}:${String(now.getSeconds()).padStart(2, "0")}`;
    const newRecord = {
      id: ticketId,
      timestamp: timeStr,
      flightNo: v.flightNo || "VN-DR00",
      droneId: v.droneId || "DR-00",
      operator: v.operator || "Đơn Vị Vận Tải Đô Thị",
      type: v.type || "Vi phạm quy chế không phận",
      severity: v.severity || "HIGH",
      details: v.details || "Chi tiết vi phạm ghi nhận tự động",
      location: v.location || "Không phận Hà Nội",
      penaltyVND: v.penaltyVND || "10.000.000 VNĐ",
      legalRef: v.legalRef || "Nghị định 162/2018/NĐ-CP",
      status: "ĐÃ PHÁT HÀNH BIÊN BẢN",
    };
    this.violations.unshift(newRecord);
    return newRecord;
  }

  // -------------------------------------------------- 7. BQP AUTOMATED FLIGHT CLEARANCE & APPROVAL WORKFLOW
  verifyFlightPlan(fpl = {}) {
    const originHub = HUBS.find((h) => h.id === fpl.originHubId) || HUBS[0];
    const targetPod = DROP_PODS.find((p) => p.id === fpl.targetPodId) || DROP_PODS[3];
    const cruiseAlt = Number(fpl.altitude) || 110;

    // 1. Geofence & NFZ Penetration Check
    const nfzChecks = AIRSPACE_ZONES.map((z) => {
      const d = distToSegment({ x: z.x, y: z.y }, originHub, targetPod);
      const isInside = d < z.radius;
      const isNear = d < z.radius + 350;
      let status = "PASS";
      let note = `Phân cách an toàn: ${Math.round(d)}m > ${z.radius}m`;

      if (isInside) {
        if (z.id === "badinh") {
          status = "CRITICAL";
          note = `CẤM TUYỆT ĐỐI: Tuyến bay cắt vào Vùng Cấm Ba Đình (NFZ-01). Yêu cầu nắn hành lang vòng tránh!`;
        } else if (z.id === "phusan") {
          status = "CONDITIONAL";
          note = `Qua Vùng Hạn Chế BV Phụ Sản & Nhi TW: Miễn trừ theo Giấy Phép Cấp Cứu Y Tế (LIC-BQP-MED)`;
        } else if (z.id === "caugiay") {
          status = "WARN";
          note = `Gần trạm biến áp 220kV Cầu Giấy: Duy trì cao độ ≥ 100m để loại bỏ nhiễu điện từ EMI`;
        } else {
          status = "WARN";
          note = `Cắt qua vùng cần giấy phép đặc biệt ${z.name}`;
        }
      } else if (isNear) {
        status = "WARN";
        note = `Hành lang bay tiếp cận rìa vùng bảo vệ (${Math.round(d)}m). Khuyến nghị duy trì tim đường`;
      }
      return { zone: z, distance: Math.round(d), isInside, isNear, status, note };
    });

    const hasBadinhViolation = nfzChecks.some((c) => c.status === "CRITICAL");

    // 2. 4D Traffic Separation Matrix Check
    let minSepHorizontal = 999;
    let minSepVertical = 999;
    for (const d of this.drones) {
      const distH = Math.hypot(d.pos.x - (originHub.x + targetPod.x) / 2, d.pos.y - (originHub.y + targetPod.y) / 2);
      if (distH < minSepHorizontal) minSepHorizontal = distH;
      const distV = Math.abs(d.pos.z - cruiseAlt);
      if (distV < minSepVertical) minSepVertical = distV;
    }
    const sepHorizPass = minSepHorizontal >= 60;
    const sepVertPass = minSepVertical >= 20;

    // 3. Micro-Climate Sensor Check along corridor
    const activeWeather = this.currentWeather;
    const weatherPass = activeWeather.windSpeedMs <= 12.0 && activeWeather.visibilityM >= 1000;

    // 4. 5G BVLOS C2 Link & GNSS Dilution
    const c2LatencyMs = 11 + Math.floor(Math.random() * 5);
    const c2RsrpDbm = -75 - Math.floor(Math.random() * 6);
    const gnssPdop = +(1.32 + Math.random() * 0.25).toFixed(2);
    const c2Pass = c2LatencyMs < 25 && gnssPdop < 2.0;

    const overallPass = !hasBadinhViolation && weatherPass && c2Pass;

    return {
      overallPass,
      hasBadinhViolation,
      nfzChecks,
      separation: {
        minHorizontalM: Math.round(minSepHorizontal),
        minVerticalM: Math.round(minSepVertical),
        pass: sepHorizPass && sepVertPass,
        slotRecommendation: "Slot #01 (Cất cánh tức thì · Không lưu thông thoáng)",
      },
      weather: {
        name: activeWeather.name,
        windSpeedMs: activeWeather.windSpeedMs,
        windGustMs: activeWeather.windGustMs,
        visibilityM: activeWeather.visibilityM,
        pass: weatherPass,
        status: weatherPass ? "ĐỦ ĐIỀU KIỆN AN TOÀN (VMC/IFR)" : "CẢNH BÁO THỜI TIẾT ĐÔ THỊ",
      },
      c2Link: {
        latencyMs: c2LatencyMs,
        rsrpDbm: c2RsrpDbm,
        gnssPdop,
        pass: c2Pass,
        status: c2Pass ? "KẾT NỐI 5G SA BVLOS HOÀN HẢO" : "SUY GIẢM TÍN HIỆU ĐƯỜNG TRUYỀN",
      },
    };
  }

  createApprovedSortie(options = {}) {
    const sortieIndex = this.drones.length + 1;
    const droneNum = String(sortieIndex).padStart(2, "0");
    const callsign = options.callsign || `VN-QY${droneNum}`;
    const id = `DR-QY${droneNum}`;

    const originHub = options.originHub || HUBS.find((h) => h.id === options.originHubId) || HUBS[0];
    const targetPod = options.targetPod || DROP_PODS.find((p) => p.id === options.targetPodId) || DROP_PODS[3];
    const cruiseAlt = Number(options.altitude) || 110;

    let droneClass = options.droneClass;
    if (!droneClass && options.droneModel) {
      droneClass = DRONE_CLASSES.find((c) => c.model.includes(options.droneModel) || options.droneModel.includes(c.model));
    }
    if (!droneClass) {
      droneClass = DRONE_CLASSES.find((c) => c.category === "VTOL Hybrid Wings") || DRONE_CLASSES[0];
    }

    const missionText = options.missionType || "Mẫu máu & Tế bào gốc lạnh";
    const parcelIcon = missionText.includes("máu") ? "🩸" : (missionText.includes("sốc tim") || missionText.includes("Defibrillator") ? "⚡" : (missionText.includes("vi cơ") ? "🔬" : "📦"));
    const parcel = {
      name: missionText,
      icon: parcelIcon,
      weight: Number(options.payloadWeight) || 1.5,
      priority: options.priority || "Tối khẩn",
    };

    let licenseId = options.licenseId;
    if (!licenseId) {
      if (parcel.priority.includes("khẩn") || missionText.includes("máu") || missionText.includes("Cấp cứu")) {
        licenseId = "LIC-BQP-MED";
      } else {
        licenseId = "LIC-BQP-LOG";
      }
    }
    const license = FLIGHT_LICENSES.find((l) => l.id === licenseId) || FLIGHT_LICENSES[1];

    const flightPath = options.flightPath || this.createSmartAvoidancePath(originHub, targetPod, cruiseAlt, { exemptZones: license ? license.exemptZones : [] });

    const now = new Date();
    const depTime = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    const estDurationMin = Math.max(3, Math.round(flightPath.length / ((droneClass.cruiseSpeed * 1000) / 60)));
    const etaMin = (now.getMinutes() + estDurationMin) % 60;
    const etaHour = (now.getHours() + Math.floor((now.getMinutes() + estDurationMin) / 60)) % 24;
    const etaTime = `${String(etaHour).padStart(2, "0")}:${String(etaMin).padStart(2, "0")}`;

    const permitNo = options.permitNo || `GP-BQP/2026/HN-${Math.floor(1000 + Math.random() * 9000)}`;
    const cryptoToken = options.cryptoToken || ("SHA256:" + Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join(""));
    const transponder = options.transponder || `C2-BVLOS-5G-${Math.floor(10000 + Math.random() * 90000)}`;
    const squawk = options.squawk || (parcel.priority.includes("khẩn") ? "7700" : `70${String((sortieIndex % 70) + 10).padStart(2, "0")}`);
    const icaoHex = options.icaoHex || `888A${String((sortieIndex % 90) + 10).padStart(2, "0")}`;

    const newDrone = {
      id,
      flightNo: callsign,
      name: `${droneClass.model} (BQP Sortie)`,
      classSpec: droneClass,
      model: droneClass.model,
      category: droneClass.category,
      tierLevel: droneClass.tierLevel,
      license,
      licenseId: license.id,
      licenseCode: license.code,
      cruiseSpeed: droneClass.cruiseSpeed,
      speed: droneClass.cruiseSpeed,
      battery: 100,
      voltage: "24.8",
      currentAmps: "28.5",
      energyKwhKm: "0.18",
      state: "enroute",
      stateTimer: 0,
      tetherY: 0,
      rotorAngle: 0,
      originHub,
      targetPod,
      parcel,
      trackingCode: options.orderId ? options.orderId : `HN-BQP-${Math.floor(1000 + Math.random() * 9000)}`,
      orderId: options.orderId || null,
      customer: options.customer || null,
      customDestination: options.customDestination || false,
      depTime,
      etaTime,
      assignedPad: "PAD-01",
      flightPath,
      currentDist: 2,
      pos: { x: originHub.x, y: originHub.y, z: originHub.z + 4, heading: 0, pitch: 0 },
      inConflict: false,
      resolutionAdvisory: null,
      isJammed: false,
      jammedBy: null,
      altitudeBreach: false,
      authorizedBypass: true,
      isBqpApproved: true,
      bqpPermit: permitNo,
      bqpToken: cryptoToken,
      transponder,
      squawk,
      icaoHex,
      verticalSpeedFpm: 0,
      verticalSpeedMs: 0,
      posHistory: [],
      operator: options.operator || "Viettel Post Drone Logistics",
      pilot: options.pilot || "Cpt. Vũ Thành Nam (BVLOS #BQP-8824)",
      altitudeHistory: [],
      whisperMode: false,
      noiseDba: 56,
      winchActive: false,
      winchLength: 0,
      winchPhase: "idle",
      winchTargetLength: 0,
      aiResolved: false,
      deconfliction: null,
    };

    const interp = interpolatePath(newDrone.flightPath.points, newDrone.currentDist);
    newDrone.pos = interp;

    // Add to the front of drones list
    this.drones.unshift(newDrone);

    return newDrone;
  }

  // -------------------------------------------------- 8. URBAN SECTORS (SUB-FIR) & PLAYBACK ENGINE
  getSectorForPos(x, y) {
    for (const sec of URBAN_SECTORS) {
      const b = sec.bounds;
      const minX = Math.min(b[0][0], b[1][0], b[2][0], b[3][0]);
      const maxX = Math.max(b[0][0], b[1][0], b[2][0], b[3][0]);
      const minY = Math.min(b[0][1], b[1][1], b[2][1], b[3][1]);
      const maxY = Math.max(b[0][1], b[1][1], b[2][1], b[3][1]);
      if (x >= minX && x <= maxX && y >= minY && y <= maxY) {
        return sec;
      }
    }
    return URBAN_SECTORS[0];
  }

  getSectorStats() {
    const stats = {};
    URBAN_SECTORS.forEach((s) => (stats[s.id] = { sector: s, count: 0, drones: [] }));
    for (const d of this.drones) {
      const sec = this.getSectorForPos(d.pos.x, d.pos.y);
      if (sec && stats[sec.id]) {
        stats[sec.id].count++;
        stats[sec.id].drones.push(d);
      }
    }
    return stats;
  }

  getPlaybackDronePosition(drone, offsetSec) {
    if (offsetSec <= 0) return drone.pos;
    const speedMs = (drone.speed * 1000) / 3600;
    const distBack = speedMs * offsetSec;
    const prevDist = Math.max(0, drone.currentDist - distBack);
    return interpolatePath(drone.flightPath.points, prevDist);
  }
}
