# ĐẶC TẢ YÊU CẦU PHẦN MỀM (SRS)
**Họ và tên:** Bùi Phước Phát <br>
**MSSV:** 65132645 <br>
**Dự án:** Hệ thống GIS Thời gian thực Cảnh báo Vùng Lũ lụt tại Nha Trang với MQTT  
---

## 1. Giới thiệu & Phạm vi hệ thống

### 1.1. Mục tiêu
- Xây dựng hệ thống giám sát mực nước, lượng mưa và cảnh báo vùng ngập lụt theo thời gian thực tại khu vực thành phố Nha Trang (Khánh Hòa).
- Ứng dụng giao thức **MQTT** để thu nhận dữ liệu liên tục từ nguồn cảm biến/bộ giả lập, lưu trữ và truy vấn không gian trên **PostgreSQL/PostGIS**, đồng thời hiển thị trực quan trên bản đồ số (**Leaflet**) qua **WebSocket**.
- Dùng **Docker Compose** để khởi động các dịch vụ với cùng một cấu hình; người khác có thể chạy lại bản demo bằng một lệnh.

### 1.2. Phạm vi phiên bản đầu
- **Điểm giám sát (`Point`):** Quản lý 5 trạm đo mực nước/điểm ngập mẫu tại Nha Trang (`STN-01` đến `STN-05`).
- **Vùng cảnh báo (`Polygon`):** Quản lý 2 vùng cảnh báo ngập mẫu (`ZONE-01`, `ZONE-02`) bao quanh các khu vực trũng thấp ven sông Cái, trục đường 23/10 và phía Nam Nha Trang.
- **Bộ mô phỏng:** Gửi bản tin JSON định kỳ, mô phỏng mực nước và lượng mưa tại 5 trạm qua MQTT.
- **Giao diện giám sát:** Bản đồ trực tuyến cập nhật màu sắc điểm trạm, vùng cảnh báo và danh sách cảnh báo theo thời gian thực.

---

## 2. Đối tượng sử dụng

| Đối tượng | Vai trò & Mục đích sử dụng |
| :--- | :--- |
| **Điều phối viên / Người giám sát** | Theo dõi mực nước tại các trạm trên bản đồ Nha Trang, nhận cảnh báo khi mực nước vượt ngưỡng, lọc trạng thái và kích hoạt kịch bản giả lập để kiểm thử. |
| **Bộ mô phỏng cảm biến** | Gửi số liệu đo (`ma_tram`, `muc_nuoc_cm`, `luong_mua_mm`, `thoi_gian_do`) định kỳ qua MQTT. |

---

## 3. Quy tắc phân loại mức cảnh báo

Hệ thống phân loại trạng thái ngập thành **3 mức** dựa trên giá trị `muc_nuoc_cm` (so sánh với ngưỡng cảnh báo và ngưỡng ngập nặng của từng trạm, mặc định `20 cm` và `50 cm`):

| Mức cảnh báo | Mã trạng thái (`muc_canh_bao`) | Điều kiện mực nước (`muc_nuoc_cm`) | Màu hiển thị | Mô tả nghiệp vụ |
| :--- | :--- | :--- | :--- | :--- |
| **Bình thường** | `NORMAL` | `< 20 cm` | Xanh lá (`#16a34a`) | Mực nước an toàn, chưa ghi nhận nguy cơ ngập. |
| **Cảnh báo** | `WARNING` | `20 cm - 50 cm` | Vàng/Cam (`#d97706`) | Nước bắt đầu dâng cao, cần theo dõi sát khu vực. |
| **Ngập nặng** | `CRITICAL` | `> 50 cm` | Đỏ (`#dc2626`) | Ngập sâu nguy hiểm, ưu tiên phát cảnh báo khẩn. |

---

## 4. Yêu cầu chức năng

- **FR-01 — Tiếp nhận dữ liệu cảm biến qua MQTT:**
  - Hệ thống đăng ký nhận bản tin trên chủ đề `nhatrang/flood/+/telemetry`.
  - Kiểm tra tính hợp lệ của bản tin JSON (đúng mã trạm tồn tại trong hệ thống, `muc_nuoc_cm >= 0`, `luong_mua_mm >= 0`).
- **FR-02 — Đánh giá và phân loại mức cảnh báo:**
  - Tự động tính `muc_canh_bao` (`NORMAL`, `WARNING`, `CRITICAL`) ngay khi nhận dữ liệu mới từ trạm.
- **FR-03 — Lưu trữ dữ liệu không gian & lịch sử đo:**
  - Lưu tọa độ trạm (`toa_do`) và ranh giới vùng cảnh báo (`vung_dia_ly`) trong PostGIS (`SRID 4326`).
  - Ghi toàn bộ lịch sử đo vào bảng `telemetry_logs`.
- **FR-04 — Cập nhật bản đồ & bảng cảnh báo thời gian thực:**
  - Đẩy dữ liệu mới nhất qua WebSocket tới trình duyệt.
  - Tự động đổi màu điểm đánh dấu trạm và vùng cảnh báo trên bản đồ Leaflet; hiển thị danh sách trạm ở mức `WARNING` / `CRITICAL`.
- **FR-05 — Bộ lọc & Kịch bản kiểm thử demo:**
  - Cho phép lọc trạm theo mức cảnh báo trên giao diện và chạy kịch bản giả lập tăng mực nước (mưa lớn) để kiểm chứng luồng cảnh báo.
- **FR-06 — Thu nhận và lưu dự báo thời tiết:**
  - Dịch vụ xử lý lấy dự báo thời tiết Nha Trang từ API theo tọa độ cấu hình; lưu nguồn, thời điểm dự báo/lấy dữ liệu, hiện trạng và dự báo theo giờ/ngày trong PostGIS.
  - Địa chỉ API, khóa, thời gian chờ và chu kỳ lấy dữ liệu được cấu hình qua biến môi trường; không đưa khóa vào giao diện hoặc mã nguồn.
- **FR-07 — Cảnh báo sớm từ lượng mưa dự báo:**
  - Tính lượng mưa tích lũy theo cửa sổ cấu hình và hiển thị mức/lý do dự báo riêng với mức cảm biến.
  - Ngưỡng mưa, khoảng tính và thời gian chờ giữa các cảnh báo được cấu hình qua biến môi trường; mặc định trình diễn: WARNING từ 16 mm/24 giờ, CRITICAL từ 51 mm/24 giờ.
  - Khi API lỗi/thiếu dữ liệu, giữ dữ liệu thành công gần nhất, báo trạng thái dịch vụ và không làm gián đoạn telemetry.

---

## 5. Yêu cầu phi chức năng

- **NFR-01 — Thời gian thực:** Độ trễ từ lúc bộ mô phỏng gửi bản tin MQTT đến khi giao diện bản đồ cập nhật trạng thái không quá 2 giây trong môi trường cục bộ.
- **NFR-02 — Khả năng khởi chạy lại:** Có thể khởi động các dịch vụ demo bằng `docker compose up -d` sau khi cấu hình khóa API trong `.env`.
- **NFR-03 — Dễ vận hành và bảo trì:** Tài liệu hướng dẫn cấu hình, khởi chạy và kiểm tra từng luồng; khi API thời tiết gặp lỗi, hệ thống cần báo trạng thái mà không làm gián đoạn dữ liệu cảm biến.

---

## 6. Luồng nghiệp vụ chính

1. Bộ mô phỏng gửi bản tin JSON qua máy chủ MQTT:
   ```json
   {
     "ma_tram": "STN-01",
     "muc_nuoc_cm": 54.5,
     "luong_mua_mm": 36.2,
     "thoi_gian_do": "2026-12-04T09:30:00+07:00"
   }
   ```

2. Dịch vụ xử lý đối chiếu mã trạm `STN-01` và xác định `muc_canh_bao = CRITICAL` (`54.5 > 50`).
3. Dịch vụ lưu bản ghi vào `telemetry_logs` trong PostGIS rồi gửi cập nhật qua WebSocket.
4. Bản đồ Leaflet đổi màu điểm đánh dấu `STN-01` và vùng liên quan, đồng thời cập nhật danh sách cảnh báo.
