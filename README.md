# GeoGIS Solution Lab

Trang showcase giải pháp GEO/GIS · BIM · Digital Twin. Mỗi demo bắt đầu từ một bài toán nghiệp vụ, chạy trực tiếp trên trình duyệt và chỉ rõ phần nào có trong bản demo, phần nào cần PoC hoặc triển khai.

| Demo | Bài toán | Có trong bản demo | Để dành cho PoC / triển khai |
| --- | --- | --- | --- |
| **A. Smart Lighting Twin** (`demos/lighting/`) | Vận hành chiếu sáng thông minh cho đô thị, khu công nghiệp | 2 site mẫu (Hoàn Kiếm, KCN mẫu), đèn sinh từ đường OSM, cây quản lý thành phố › phường/xã › tuyến › tủ › đèn, ranh giới hành chính OSM, điều khiển và lập lịch theo đèn/tuyến/tủ/phường/vùng khoanh, cảnh báo theo ngưỡng tham số có nhấp nháy realtime và gom theo sự cố gốc, 12 kịch bản sự cố + trình diễn tự động, luật tự động, lệnh công việc, gợi ý thợ và lộ trình trên mạng đường, app thợ (check-in, báo cáo, vật tư, ảnh, đề xuất gửi trụ sở duyệt), kho vật tư, thêm đèn bằng cách vẽ, sửa hàng loạt, bản đồ 3D, bảng tính tiết kiệm | Kết nối thiết bị thật (TALQ, MQTT, NB-IoT, LoRaWAN, DALI-2), lịch ngày lễ, OTA, dự báo hỏng hóc ML, app thợ Android/iOS offline, SMS/Zalo OA, ERP, phân quyền đa cấp |
| **B. IFC Copilot** (`demos/ifc-copilot/`) | Hỏi đáp mô hình BIM | Đọc IFC trên trình duyệt (web-ifc), câu hỏi tiếng Việt/Anh theo mẫu (đếm, lọc, tổng diện tích/khối lượng, nhóm theo tầng/loại/trạng thái), tô sáng 3D, xem thuộc tính, xuất CSV, mở file IFC riêng tới 60 MB | Câu hỏi tự do bằng LLM (chạy on-premise được), BOQ theo mẫu, kiểm tra IDS, so sánh phiên bản, mô hình lớn |
| **C. Map Scan → GIS** (`demos/georef/`) | Số hóa bản đồ, bản vẽ PDF | Bản scan mẫu có lưới VN-2000, nạp PDF/PNG/JPG, điểm khống chế từ bản đồ hoặc nhập VN-2000/WGS84, Helmert/Affine và sai số RMS, chồng lớp, số hóa vùng/đường/điểm, xuất GeoJSON + world file + CSV | AI gợi ý điểm khống chế, đa thức/TPS, AI vector hóa, xử lý hàng loạt, GeoTIFF/Shapefile/DXF |
| **D. Drone UTM & Delivery Twin** (`public/demos/drone/`) | Quản lý không phận và giao hàng bằng drone | PoC CesiumJS độc lập (bản Antigravity, chép nguyên): không phận 3D Hà Nội, 60 drone mô phỏng, phân tầng độ cao, vùng cấm, cấp phép, đặt đơn giao hàng, PoD, AI tránh va chạm, C-UAS, bay đêm/FLIR, phát lại | Kết nối drone thật (MAVLink/DJI/Remote ID), ADS-B, quy trình cấp phép thật, on-premise |
| **E. Flood Twin** (`demos/flood/`) | Cảnh báo và ứng phó ngập đô thị | Nội đô Hà Nội trên DEM mở (AWS Terrain Tiles), mô hình lưu vực mưa – tiêu thoát dạng “bồn tắm”, nước dâng 2D/3D, 12 cảm biến mực nước tự đặt tại điểm trũng, đường ngập theo mức 15/30/50 cm, diện tích ngập, trạm bơm, kịch bản mưa và sự cố, luật tự động, điều xe bơm/CSGT/cứu hộ theo đường an toàn, so sánh lộ trình, dự báo đỉnh ngập | Mô hình thủy lực (SWMM, HEC-RAS) trên DEM LiDAR, cảm biến và radar mưa thật, Zalo/SMS, SCADA trạm bơm |
| **F. Tree Twin** (`demos/trees/`) | Cây xanh đô thị và rủi ro bão | ~4.500 cây sinh dọc đường OSM khu Hoàn Kiếm, 10 loài, chiều cao/đường kính/tuổi/nghiêng/sức khỏe, điểm nguy cơ theo từng yếu tố, kế hoạch cắt tỉa trước bão và ước tính số cây đổ giảm được, 3 kịch bản bão, cây đổ chắn đường, điều xe thu dọn theo đường thông, mô hình cây 3D low-poly theo dáng từng loài (three.js instanced trong MapLibre: nghiêng theo độ nghiêng đo được, lắc theo gió, cây đổ nằm xuống) | Kiểm kê cây bằng AI từ ảnh đường phố/LiDAR, cảm biến nghiêng thân cây, dự báo bão chính thức |
| **G. Structural Monitor** (`demos/shm/`) | Quan trắc công trình BIM + IoT | Mô hình IFC (mẫu hoặc của bạn) với 19 cảm biến tự đặt (lún, nghiêng, nứt, rung, nước ngầm), tô màu cấu kiện theo ngưỡng, bản đồ lún dưới móng, 180 ngày lịch sử + tua, biểu đồ có dự báo 30 ngày, kịch bản đào hố móng/đóng cọc/mưa/gia cố, biến dạng phóng đại, khuyến nghị tự động, báo cáo CSV | Datalogger/cảm biến thật, ngưỡng theo thiết kế, báo cáo theo mẫu chủ đầu tư |
| **H. EV Site Planner** (`demos/ev/`) | Chọn vị trí trạm sạc xe điện | ~12.000 điểm dịch vụ OSM nội đô Hà Nội → nhu cầu trên lưới lục giác 230 m (2D/3D), ~130 ứng viên (bãi đỗ, cây xăng, siêu thị, văn phòng, khách sạn), vùng tiếp cận 5/10/15 phút trên mạng đường, chấm điểm có trọng số, thuật toán phủ tối đa, kịch bản tỷ lệ xe điện, tài chính từng trạm, CSV | Dữ liệu đăng ký xe, giao thông, công suất lưới thật; AI dự báo nhu cầu theo giờ; OCPP |
| **I. Industrial Park Twin** (`demos/kcn/`) | Khu công nghiệp số (GIS + Odoo) | Lô đất sinh trong vùng đất công nghiệp OSM (Đông Anh), trạng thái thuê / ngành / công suất điện, 3D nhà xưởng, hạ tầng điện và thu gom nước thải, gợi ý lô theo yêu cầu nhà đầu tư, quy trình 5 bước với nhật ký đồng bộ Odoo CRM (mô phỏng), quan trắc nước thải và truy vết nguồn xả | Odoo thật (CRM, hợp đồng, hóa đơn), quy hoạch chi tiết/CAD, trạm quan trắc tự động, cổng nhà đầu tư |
| **J. Field Report Hub** (`demos/report/`) | Cổng phản ánh hiện trường của người dân | App người dân (vị trí, ảnh, mô tả, theo dõi, đánh giá), AI phân loại văn bản + mức khẩn + đơn vị, phát hiện và gộp báo trùng, hàng đợi duyệt, hạn xử lý theo lĩnh vực và leo thang, tổ xử lý định tuyến trên đường OSM (Cầu Giấy), điểm nóng 90 ngày, chế độ công khai, CSV | AI ảnh/giọng nói, kênh thật (Zalo OA, tổng đài, cổng dịch vụ công), app cán bộ, liên thông văn bản |
| **K. Odoo AI Copilot** (`demos/odoo/`) | Hóa đơn → bút toán, hỏi đáp số liệu ERP | Đọc XML hóa đơn điện tử (cấu trúc TT78) và PDF có lớp chữ, trích xuất trường, 7–10 kiểm tra (MST, thuế, cộng dòng, số tiền bằng chữ, trùng, kỳ), đối chiếu 3 bên PO/phiếu nhập/hóa đơn, bút toán TT200 học từ lịch sử, lệnh `account.move` Odoo (mô phỏng), trợ lý số liệu tiếng Việt (doanh thu, lợi nhuận, công nợ, tồn kho, dự báo) kèm truy vấn ORM, bảng tính tiết kiệm | OCR ảnh/scan bằng AI thị giác, lấy hóa đơn từ email/cổng thuế, Odoo thật, LLM theo phân quyền, đối soát ngân hàng |
| **L. Sat Change Monitor** (`demos/sat/`) | Phát hiện biến động đất đai từ ảnh vệ tinh | Ảnh Sentinel-2 L2A thật (Earth Search/AWS, đọc COG theo cửa sổ bằng geotiff.js), chọn cảnh ít mây mỗi mùa khô 2019–2026, che mây bằng SCL, NDVI/MNDWI/NDBI, 5 loại biến động, gom vùng + đường bao, xếp ưu tiên theo bản đồ nền OSM, so sánh kéo trượt, giao kiểm tra/kết luận, GeoJSON/CSV, vẽ khu vực tới 40 km² | Theo dõi định kỳ + cảnh báo, Sentinel-1 radar, ảnh độ phân giải cao + AI, đối chiếu giấy phép/địa chính |
| **M. Leasing Twin** (`demos/lease/`) | Lấp đầy tòa nhà nhanh hơn, trên 3D dựng từ bản vẽ 2D | Đọc DXF, PDF vector (giữ lớp AutoCAD) và ảnh chụp hoặc bản scan mặt bằng (nắn phối cảnh, nhập một kích thước thật) ngay trên trình duyệt, nhận dạng tường/cửa/cửa sổ/cột/lõi/ô, trình sửa 2D có bắt dính và hoàn tác; lưu tòa nhà tự dựng trên trình duyệt, xuất ra một file để mở trên máy khác, mỗi nhóm tầng một bản vẽ; dựng 3D bằng three.js; đi lại trong ô bằng chuột, chạm, bàn phím hoặc bản đồ nhỏ, không xuyên tường (trần, đèn, mặt sàn là minh họa); toàn tòa → tầng → ô, stacking plan; tìm ô theo nhu cầu với bố trí thử có phòng họp, pantry; nắng có bóng nhà lân cận từ OpenStreetMap; chi phí trọn gói; sắp xếp nội thất kéo thả theo khối, lưu, so sánh và gửi phương án bằng link; ba vai chủ tòa, môi giới, khách thuê (mã môi giới, bảo vệ khách, giữ chỗ, bộ đề xuất, kênh phân phối); dòng tiền và hợp đồng hết hạn tô trên 3D, việc nên làm, nhập/xuất CSV; chia và gộp ô, so phương án bằng tiền (chờ, giảm giá, miễn phí, chia, gộp); báo giá, trả giá, duyệt, gia hạn, bản ghi nhớ PDF (hợp đồng và trao đổi là mô phỏng); brochure PDF, ảnh chia sẻ, form đặt lịch; trang quản trị (lượt xem, lead, phễu, sửa giá/trạng thái, mã nhúng white-label, tiếng Anh); bốn tòa mẫu gồm tổ hợp 32 tầng nhiều công năng (hầm xe, bán lẻ, văn phòng trọn gói, văn phòng, tiện ích, căn hộ), tìm ở nhiều tòa trên bản đồ, so sánh ô, thuê nhiều tầng theo gói, phòng theo giờ và chỗ ngồi; vận hành (lịch xem, cọc, bàn giao, điện nước, hóa đơn, công nợ, sự cố, dịch vụ thêm, nhật ký, quyền theo vai) và trang của khách thuê, tất cả là mô phỏng; chi tiết từng phòng, từng ô, từng tầng hoặc cả khu nhiều tầng (kích thước, hướng và chiều mở cửa, cửa sổ, ban công, giờ nắng, tường giáp gì, giường kê vừa) đọc từ bản vẽ và ghim trên 3D; nội thất bàn giao, điện nước, cọc, quy định, an toàn do chủ tòa nhập, thiếu thì ghi "chưa có"; điểm nổi bật và lưu ý soạn sẵn cho sale, phiếu thông tin để in; ba kịch bản trình diễn tự chạy cho chủ tòa, khách thuê, môi giới (khoảng 3 phút, chạy trên bản nháp, không đổi dữ liệu). File mẫu tổng hợp; dữ liệu cho thuê, lead, lượt xem, môi giới, giữ chỗ là mô phỏng, lưu trên trình duyệt | Máy chủ + đăng nhập, gửi lead email/Zalo OA, DWG, bản vẽ tay và tường cong đọc bằng AI có người kiểm tra, LiDAR/360°, CRM |

Trang `packages.html` trình bày 3 mức hợp tác (Trải nghiệm → Khảo sát & PoC → Triển khai doanh nghiệp) và bảng tính năng của từng giải pháp. Nút “Liên hệ sale” có mặt ở mọi trang.

## Dữ liệu

- Nền bản đồ: [OpenFreeMap](https://openfreemap.org), dữ liệu © OpenStreetMap contributors.
- Mô hình `public/samples/demo-tower.ifc` là tòa nhà tổng hợp, sinh bởi `npm run gen:ifc`. Không dùng mô hình hay dữ liệu của khách hàng.
- Trạng thái đèn và bản scan bản đồ là dữ liệu mô phỏng. File người dùng nạp vào được xử lý tại trình duyệt, không gửi lên máy chủ.

## Cấu hình trước khi công khai

Sửa `src/shared/config.js`:

- `brand`, `tagline`, `organisation`: tên hiển thị.
- `salesEmail`: nếu điền, form liên hệ sẽ mở email soạn sẵn tới hộp thư này. Nếu để trống, form sao chép nội dung và mở `contactUrl`.
- `relatedShowcase`: link sang trang demo khác (đặt `null` để ẩn).

Danh sách giải pháp, gói và tính năng theo gói nằm trong `src/shared/solutions.js`.

## Phát triển

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # kiểm tra bộ đọc IFC + bộ phân tích câu hỏi trên mô hình mẫu
npm run build      # xuất ra dist/
```

Mỗi lần push lên `main`, GitHub Actions (`.github/workflows/deploy.yml`) chạy test, build và deploy `dist/` lên GitHub Pages. Trong **Settings → Pages**, Source cần đặt là **GitHub Actions**.

Trình duyệt cần WebGL2 (bản đồ, mô hình 3D) và WebAssembly (đọc IFC).
