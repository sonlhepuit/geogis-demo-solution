# GeoGIS Solution Lab

Trang showcase giải pháp GEO/GIS · BIM · Digital Twin. Mỗi demo bắt đầu từ một bài toán nghiệp vụ, chạy trực tiếp trên trình duyệt và chỉ rõ phần nào có trong bản demo, phần nào cần PoC hoặc triển khai.

| Demo | Bài toán | Có trong bản demo | Để dành cho PoC / triển khai |
| --- | --- | --- | --- |
| **A. Smart Lighting Twin** (`demos/lighting/`) | Vận hành chiếu sáng đô thị | Khoảng 1.200 đèn sinh từ mạng đường OSM khu Hoàn Kiếm, 3 kịch bản giảm sáng theo tủ điện, cảnh báo, phát hiện bất thường thống kê, biểu đồ phụ tải 24 giờ, bảng tính tiết kiệm / CO₂ / hoàn vốn | Kết nối thiết bị thật (MQTT, NB-IoT, LoRaWAN, DALI), dự báo hỏng hóc bằng ML, báo cáo tháng, phân quyền đa đơn vị |
| **B. IFC Copilot** (`demos/ifc-copilot/`) | Hỏi đáp mô hình BIM | Đọc IFC trên trình duyệt (web-ifc), câu hỏi tiếng Việt/Anh theo mẫu (đếm, lọc, tổng diện tích/khối lượng, nhóm theo tầng/loại/trạng thái), tô sáng 3D, xem thuộc tính, xuất CSV, mở file IFC riêng tới 60 MB | Câu hỏi tự do bằng LLM (chạy on-premise được), BOQ theo mẫu, kiểm tra IDS, so sánh phiên bản, mô hình lớn |
| **C. Map Scan → GIS** (`demos/georef/`) | Số hóa bản đồ, bản vẽ PDF | Bản scan mẫu có lưới VN-2000, nạp PDF/PNG/JPG, điểm khống chế từ bản đồ hoặc nhập VN-2000/WGS84, Helmert/Affine và sai số RMS, chồng lớp, số hóa vùng/đường/điểm, xuất GeoJSON + world file + CSV | AI gợi ý điểm khống chế, đa thức/TPS, AI vector hóa, xử lý hàng loạt, GeoTIFF/Shapefile/DXF |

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

Mỗi lần push lên `main`, GitHub Actions (`.github/workflows/deploy.yml`) chạy test, build và đẩy `dist/` sang nhánh `gh-pages`. Lần đầu, vào **Settings → Pages**, chọn *Deploy from a branch* → `gh-pages` / `(root)`.

Trình duyệt cần WebGL2 (bản đồ, mô hình 3D) và WebAssembly (đọc IFC).
