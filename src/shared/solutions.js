// One source of truth for solutions, packages and the demo / PoC / enterprise feature split.
// Used by the home page, the packages page and the in-demo "Gói" panels.

export const TIERS = [
  {
    id: 'demo',
    name: 'Trải nghiệm',
    price: 'Miễn phí',
    summary: 'Dùng ngay trên trình duyệt với dữ liệu mẫu hoặc file của bạn (trong giới hạn).',
    points: [
      'Chạy hoàn toàn trên trình duyệt, file của bạn không rời máy',
      'Dữ liệu mẫu tổng hợp hoặc OpenStreetMap',
      'Tính năng lõi ở mức giới thiệu',
    ],
    cta: 'Mở demo',
  },
  {
    id: 'poc',
    name: 'Khảo sát & PoC',
    price: 'Theo phạm vi',
    summary: 'Workshop 1–2 tuần, sau đó PoC 4–6 tuần trên dữ liệu thật của bạn, có số đo kết quả.',
    points: [
      'Workshop xác định bài toán, dữ liệu và chỉ số thành công',
      'PoC đầy đủ tính năng lõi trên dữ liệu của bạn',
      'Báo cáo kết quả, chi phí và lộ trình triển khai',
    ],
    highlight: true,
    cta: 'Đặt lịch workshop',
  },
  {
    id: 'enterprise',
    name: 'Triển khai doanh nghiệp',
    price: 'Theo dự án',
    summary: 'Đưa vào vận hành: tích hợp hệ thống, bảo mật, đào tạo và hỗ trợ dài hạn.',
    points: [
      'Cloud riêng hoặc on-premise, kể cả môi trường không kết nối internet',
      'Tích hợp ERP/GIS/IoT sẵn có, SSO, phân quyền đa đơn vị',
      'SLA, vận hành và cải tiến liên tục',
    ],
    cta: 'Trao đổi với sale',
  },
];

export const SOLUTIONS = [
  {
    id: 'lighting',
    code: 'A',
    name: 'Smart Lighting Twin',
    short: 'Vận hành chiếu sáng đô thị',
    href: 'demos/lighting/',
    accent: '#f2a93b',
    problem:
      'Hàng nghìn đèn đường bật tắt theo giờ cố định, hỏng chỉ biết khi dân phản ánh, thợ đi sửa không có lộ trình, tiền điện không đo được theo tuyến.',
    outcome:
      'Một nền tảng duy nhất: điều khiển và lập lịch theo đèn/tuyến/phường, cảnh báo theo ngưỡng, luật tự động, giao việc và lộ trình cho thợ, duyệt kế hoạch thay thế.',
    audience: 'UBND phường/xã, ban quản lý đô thị, khu công nghiệp, nhà máy, đơn vị duy tu chiếu sáng',
    proof: 'Dựa trên kinh nghiệm 3 dự án Smart Lighting / Smart Pole đã triển khai.',
    features: [
      ['Quản lý theo thành phố › phường/xã › tuyến › tủ › đèn, ranh giới hành chính OSM', 'demo'],
      ['Bật/tắt/giảm sáng từng đèn, tuyến, tủ, phường hoặc vùng khoanh trên bản đồ', 'demo'],
      ['Lịch thiên văn / giờ cố định, mốc giảm sáng, theo ngày, thích ứng cảm biến', 'demo'],
      ['Cảnh báo theo ngưỡng tham số (V, PF, nhiệt độ, công suất, nghiêng…), gom theo sự cố gốc', 'demo'],
      ['Kịch bản sự cố và luật tự động khi … thì …, cảnh báo realtime nhấp nháy trên bản đồ', 'demo'],
      ['Giao việc, đề xuất lộ trình, app thợ check-in, báo cáo, gửi đề xuất cho trụ sở duyệt', 'demo'],
      ['Thêm đèn bằng cách vẽ trên bản đồ, sửa hàng loạt, bản đồ 3D, bảng tính tiết kiệm', 'demo'],
      ['Kết nối tủ điện / bộ điều khiển thật (TALQ, MQTT, NB-IoT, LoRaWAN, DALI-2)', 'poc'],
      ['Lịch ngày lễ / sự kiện, nạp lịch xuống thiết bị, cập nhật firmware OTA', 'poc'],
      ['Dự báo hỏng hóc bằng machine learning, tối ưu lộ trình nhiều thợ', 'poc'],
      ['App thợ Android/iOS chạy offline, SMS/Zalo OA, kết nối kho vật tư / ERP', 'enterprise'],
      ['Phân quyền đa cấp, đa đơn vị, tích hợp IOC / hệ thống đô thị thông minh', 'enterprise'],
    ],
  },
  {
    id: 'ifc',
    code: 'B',
    name: 'IFC Copilot',
    short: 'Hỏi đáp mô hình BIM',
    href: 'demos/ifc-copilot/',
    accent: '#0e7c86',
    problem:
      'Chủ đầu tư và quản lý dự án cần số liệu từ mô hình BIM nhưng phải chờ kỹ sư mở phần mềm chuyên dụng để tra cứu, bóc tách.',
    outcome:
      'Hỏi bằng tiếng Việt hoặc tiếng Anh, nhận câu trả lời kèm cấu kiện được tô sáng trên mô hình 3D và bảng xuất Excel.',
    audience: 'Chủ đầu tư, ban QLDA, tư vấn giám sát, nhà thầu, đơn vị vận hành tòa nhà',
    proof: 'Đúc kết từ kinh nghiệm xử lý IFC, mô hình 4D và dữ liệu thuộc tính trong các dự án BIM.',
    features: [
      ['Mở file IFC ngay trên trình duyệt (IFC2x3 / IFC4)', 'demo'],
      ['Câu hỏi mẫu: đếm, lọc, tổng diện tích/khối lượng, theo tầng', 'demo'],
      ['Tô sáng kết quả trên mô hình 3D, xem thuộc tính, xuất CSV', 'demo'],
      ['Câu hỏi tự do bằng LLM (chạy on-premise được)', 'poc'],
      ['Bóc khối lượng theo mẫu BOQ / định mức của bạn', 'poc'],
      ['Kiểm tra mô hình theo yêu cầu thông tin (IDS) và quy chuẩn', 'poc'],
      ['So sánh hai phiên bản mô hình, theo dõi thay đổi', 'enterprise'],
      ['Mô hình lớn (hàng GB) qua streaming, kết nối CDE của doanh nghiệp', 'enterprise'],
    ],
  },
  {
    id: 'georef',
    code: 'C',
    name: 'Map Scan → GIS',
    short: 'Số hóa bản đồ, bản vẽ PDF',
    href: 'demos/georef/',
    accent: '#5b6ee1',
    problem:
      'Bản đồ địa chính, quy hoạch, hiện trạng vẫn nằm trong PDF hoặc giấy scan: không chồng lên bản đồ số được, không đo đạc, không truy vấn.',
    outcome:
      'Gắn tọa độ (WGS84 hoặc VN-2000) cho bản scan trong vài phút, chồng lên nền bản đồ, số hóa thửa/ranh giới và xuất GeoJSON.',
    audience: 'Sở/phòng TN&MT, quy hoạch, chủ đầu tư BĐS, tư vấn khảo sát, doanh nghiệp hạ tầng',
    proof: 'Đúc kết từ kinh nghiệm xây dựng quy trình georeferencing tài liệu PDF trong các dự án GIS.',
    features: [
      ['Nạp PDF / PNG / JPG, chọn điểm khống chế ảnh ↔ bản đồ', 'demo'],
      ['Nhập tọa độ VN-2000 (kinh tuyến trục theo tỉnh) hoặc WGS84', 'demo'],
      ['Biến đổi Helmert / Affine, sai số từng điểm (RMS)', 'demo'],
      ['Chồng lớp, số hóa vùng/đường/điểm, xuất GeoJSON + world file', 'demo'],
      ['AI tự gợi ý điểm khống chế và đọc lưới tọa độ trên bản vẽ', 'poc'],
      ['Biến đổi đa thức / TPS cho bản scan bị méo', 'poc'],
      ['AI vector hóa thửa đất, ranh giới tự động', 'poc'],
      ['Xử lý hàng loạt nhiều tờ bản đồ, xuất GeoTIFF / Shapefile / DXF', 'enterprise'],
      ['Đưa thẳng lên GeoServer / ArcGIS / hệ thống GIS nội bộ', 'enterprise'],
    ],
  },
];

export const tierName = (id) => TIERS.find((t) => t.id === id)?.name ?? id;
export const solutionById = (id) => SOLUTIONS.find((s) => s.id === id);
