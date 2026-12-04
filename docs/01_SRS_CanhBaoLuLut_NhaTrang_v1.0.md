# ĐẶC TẢ YÊU CẦU PHẦN MỀM (SRS)
**Họ và tên:** Bùi Phước Phát <br>
**MSSV:** 65132645 <br>
**Dự án:** Hệ thống GIS Thời gian thực Cảnh báo Vùng Lũ lụt tại Nha Trang với MQTT  
---

## 1. Giới thiệu & Phạm vi hệ thống

### 1.1. Mục tiêu
- Xây dựng hệ thống giám sát mực nước, lượng mưa và cảnh báo vùng ngập lụt theo thời gian thực tại khu vực thành phố Nha Trang (Khánh Hòa).
- Ứng dụng giao thức **MQTT** để thu nhận dữ liệu liên tục từ nguồn cảm biến/bộ giả lập, lưu trữ và truy vấn không gian trên **PostgreSQL/PostGIS**, đồng thời hiển thị trực quan trên bản đồ số (**Leaflet**) qua **WebSocket**.
- Đóng gói toàn bộ môi trường chạy thử bằng **Docker / Docker Compose** nhằm đảm bảo tính đồng nhất, dễ kiểm thử và bàn giao theo quy chuẩn làm việc chuyên nghiệp.

### 1.2. Phạm vi MVP (Sản phẩm khả dụng tối thiểu)
- **Điểm giám sát (`Point`):** Quản lý 5 trạm đo mực nước/điểm ngập mẫu tại Nha Trang (`STN-01` đến `STN-05`).
- **Vùng cảnh báo (`Polygon`):** Quản lý 2 vùng cảnh báo ngập mẫu (`ZONE-01`, `ZONE-02`) bao quanh các khu vực trũng thấp ven sông Cái, trục đường 23/10 và phía Nam Nha Trang.
- **Bộ giả lập (Simulator):** Phát bản tin JSON định kỳ mô phỏng mực nước và lượng mưa của 5 trạm qua MQTT.
- **Giao diện giám sát:** Bản đồ trực tuyến cập nhật màu sắc điểm trạm, vùng cảnh báo và danh sách cảnh báo theo thời gian thực.

---

## 2. Đối tượng sử dụng (Actors)

| Đối tượng | Vai trò & Mục đích sử dụng |
| :--- | :--- |
| **Điều phối viên / Người giám sát** | Theo dõi mực nước tại các trạm trên bản đồ Nha Trang, nhận cảnh báo khi mực nước vượt ngưỡng, lọc trạng thái và kích hoạt kịch bản giả lập để kiểm thử. |
| **Hệ thống giả lập cảm biến (Simulator)** | Gửi dữ liệu đo đạc (`ma_tram`, `muc_nuoc_cm`, `luong_mua_mm`, `thoi_gian_do`) định kỳ lên MQTT Broker. |

---

## 3. Quy tắc phân loại mức cảnh báo

Hệ thống phân loại trạng thái ngập thành **3 mức** dựa trên giá trị `muc_nuoc_cm` (so sánh với ngưỡng cảnh báo và ngưỡng ngập nặng của từng trạm, mặc định `20 cm` và `50 cm`):

| Mức cảnh báo | Mã trạng thái (`muc_canh_bao`) | Điều kiện mực nước (`muc_nuoc_cm`) | Màu hiển thị | Mô tả nghiệp vụ |
| :--- | :--- | :--- | :--- | :--- |
| **Bình thường** | `NORMAL` | `< 20 cm` | Xanh lá (`#16a34a`) | Mực nước an toàn, chưa ghi nhận nguy cơ ngập. |
| **Cảnh báo** | `WARNING` | `20 cm - 50 cm` | Vàng/Cam (`#d97706`) | Nước bắt đầu dâng cao, cần theo dõi sát khu vực. |
| **Ngập nặng** | `CRITICAL` | `> 50 cm` | Đỏ (`#dc2626`) | Ngập sâu nguy hiểm, ưu tiên phát cảnh báo khẩn. |

---

## 4. Yêu cầu chức năng (Functional Requirements)

- **FR-01 — Tiếp nhận dữ liệu cảm biến qua MQTT:**
  - Hệ thống subscribe topic `nhatrang/flood/+/telemetry`.
  - Kiểm tra tính hợp lệ của bản tin JSON (đúng mã trạm tồn tại trong hệ thống, `muc_nuoc_cm >= 0`, `luong_mua_mm >= 0`).
- **FR-02 — Đánh giá và phân loại mức cảnh báo:**
  - Tự động tính `muc_canh_bao` (`NORMAL`, `WARNING`, `CRITICAL`) ngay khi nhận dữ liệu mới từ trạm.
- **FR-03 — Lưu trữ dữ liệu không gian & lịch sử đo:**
  - Lưu tọa độ trạm (`toa_do`) và ranh giới vùng cảnh báo (`vung_dia_ly`) trong PostGIS (`SRID 4326`).
  - Ghi toàn bộ lịch sử đo vào bảng `telemetry_logs`.
- **FR-04 — Cập nhật bản đồ & bảng cảnh báo thời gian thực:**
  - Đẩy dữ liệu mới nhất qua WebSocket tới trình duyệt.
  - Tự động đổi màu marker trạm và vùng cảnh báo tương ứng trên bản đồ Leaflet; hiển thị danh sách trạm đang ở mức `WARNING` / `CRITICAL`.
- **FR-05 — Bộ lọc & Kịch bản kiểm thử demo:**
  - Cho phép lọc trạm theo mức cảnh báo trên giao diện và chạy kịch bản giả lập tăng mực nước (mưa lớn) để kiểm chứng luồng cảnh báo.

---

## 5. Yêu cầu phi chức năng (Non-Functional Requirements)

- **NFR-01 — Thời gian thực:** Độ trễ từ lúc Simulator gửi bản tin MQTT đến khi giao diện bản đồ cập nhật trạng thái không quá 2 giây trong môi trường cục bộ.
- **NFR-02 — Khả năng đóng gói & tái lập:** Toàn bộ hạ tầng và ứng dụng demo khởi chạy được thông qua `docker compose up -d` mà không phụ thuộc cấu hình thủ công phức tạp.
- **NFR-03 — Tính rõ ràng & bảo trì:** Cấu trúc thư mục, tên biến cơ sở dữ liệu và tài liệu được chuẩn hóa nhất quán để dễ đọc, dễ mở rộng và kiểm thử.

---

## 6. Luồng nghiệp vụ chính (End-to-End Flow)

1. Simulator gửi bản tin JSON qua MQTT Broker:
   ```json
   {
     "ma_tram": "STN-01",
     "muc_nuoc_cm": 54.5,
     "luong_mua_mm": 36.2,
     "thoi_gian_do": "2026-12-04T09:30:00+07:00"
   }
   ```

2. Backend nhận bản tin, đối chiếu mã trạm `STN-01`, xác định `muc_canh_bao = CRITICAL` (`54.5 > 50`).
3. Backend lưu bản ghi vào bảng `telemetry_logs` của PostGIS và phát sự kiện cập nhật qua WebSocket.
4. Giao diện bản đồ Leaflet nhận sự kiện, đổi marker `STN-01` và vùng cảnh báo liên quan sang màu đỏ, đồng thời cập nhật bảng cảnh báo trực tiếp.
