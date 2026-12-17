# TÀI LIỆU KIẾN TRÚC HỆ THỐNG
**Họ và tên:** Bùi Phước Phát <br>
**MSSV:** 65132645 <br>
**Dự án:** Hệ thống GIS Thời gian thực Cảnh báo Vùng Lũ lụt tại Nha Trang với MQTT  
---

## 1. Tổng quan kiến trúc hệ thống

Bộ mô phỏng gửi số liệu đo qua MQTT. Dịch vụ xử lý phân loại số liệu, lưu kết quả vào PostGIS rồi gửi trạng thái mới đến bản đồ qua WebSocket. Dự báo thời tiết được lấy theo lịch riêng.

```text
+-----------------------+      MQTT (TCP 1883)      +-----------------------+
| Bộ mô phỏng MQTT      | ------------------------> | Máy chủ MQTT          |
|  (Giả lập 5 trạm đo)  |                           |  (Eclipse Mosquitto)  |
+-----------------------+                           +-----------------------+
                                                                |
                                                        Lắng nghe chủ đề
                                                                v
+-----------------------+       SQL (TCP 5432)      +-----------------------+
| PostgreSQL + PostGIS | <------------------------ | Dịch vụ xử lý         |
| (điểm, vùng, nhật ký) |                           | (kiểm tra, cảnh báo)  |
+-----------------------+                           +-----------------------+
                                                                |
                                                       WebSocket (gửi dữ liệu)
                                                                v
                                                    +-----------------------+
                                                    | Bản đồ giám sát       |
                                                    | (Leaflet)             |
                                                    +-----------------------+
```

Dịch vụ xử lý cũng lấy dự báo tại tọa độ trung tâm Nha Trang từ APIBox (nguồn thời tiết MET Norway), lưu lịch sử trong PostGIS và cung cấp dữ liệu qua REST/WebSocket. Nếu API thời tiết tạm lỗi, luồng nhận dữ liệu MQTT vẫn tiếp tục.

## 2. Chi tiết các thành phần kỹ thuật

1. **Nguồn dữ liệu và bộ mô phỏng:**

- Gửi số liệu đo định kỳ (mỗi 2 giây) cho 5 trạm (`STN-01` đến `STN-05`) qua MQTT.
- Chủ đề nhận dữ liệu: `nhatrang/flood/{ma_tram}/telemetry`.

2. **Máy chủ MQTT (Eclipse Mosquitto):**

- Tiếp nhận bản tin từ bộ mô phỏng và chuyển tiếp đến dịch vụ xử lý.

3. **Dịch vụ xử lý:**

- Đăng ký nhận bản tin trên chủ đề `nhatrang/flood/+/telemetry`.
- Kiểm tra dữ liệu hợp lệ, tính toán `muc_canh_bao` (`NORMAL`, `WARNING`, `CRITICAL`), ghi vào PostGIS và phát dữ liệu mới nhất qua WebSocket.
- Cung cấp REST API lấy danh sách trạm (`stations`), vùng cảnh báo (`flood_zones`) và lịch sử đo gần nhất (`telemetry_logs`).

4. **Cơ sở dữ liệu không gian (PostgreSQL + PostGIS):**

- Lưu dữ liệu hình học chuẩn hệ quy chiếu `SRID 4326` (WGS 84) cho điểm trạm (`Point`) và vùng ngập (`Polygon`), kèm chỉ mục `GIST` phục vụ truy vấn không gian.

5. **Giao diện bản đồ (Leaflet):**

- Hiển thị bản đồ Nha Trang, vị trí các trạm và vùng cảnh báo.
- Nhận cập nhật qua WebSocket để đổi màu điểm đánh dấu, vùng cảnh báo và danh sách thông báo.
- Hiển thị dự báo tách biệt với số liệu cảm biến, kèm thời điểm lấy dữ liệu, nguồn và lý do cảnh báo.

6. **Tích hợp API dự báo thời tiết:**

- Dịch vụ xử lý gọi `https://apibox.io.vn/v1/weather` bằng `Authorization: Bearer ...`, truyền tọa độ `lat`/`lon` và khoảng ngày dự báo.
- Chu kỳ lấy dữ liệu, thời gian chờ và ngưỡng mưa được cấu hình qua biến môi trường; khóa API chỉ nằm trong `.env` cục bộ.
- Nguồn thời tiết là MET Norway; giao diện hiển thị thông tin ghi công do API trả về.

## 3. Thiết kế cơ sở dữ liệu (PostgreSQL / PostGIS)

### 3.1. Bảng `stations` (Trạm đo mực nước / điểm ngập)

- `id` (`SERIAL PRIMARY KEY`): Khóa chính tự tăng.
- `ma_tram` (`VARCHAR(32) UNIQUE NOT NULL`): Mã định danh trạm (ví dụ: `STN-01`).
- `ten_tram` (`VARCHAR(120) NOT NULL`): Tên trạm đo.
- `ten_khu_vuc` (`VARCHAR(120)`): Khu vực/tuyến đường thuộc Nha Trang.
- `nguong_canh_bao_cm` (`NUMERIC(6,2)`): Ngưỡng bắt đầu cảnh báo (mặc định `20.0`).
- `nguong_ngap_nang_cm` (`NUMERIC(6,2)`): Ngưỡng ngập nặng (mặc định `50.0`).
- `toa_do` (`GEOMETRY(Point, 4326) NOT NULL`): Tọa độ điểm đặt trạm (`kinh độ, vĩ độ`).
- `ngay_tao` (`TIMESTAMPTZ`): Thời điểm khởi tạo bản ghi.

### 3.2. Bảng `flood_zones` (Vùng cảnh báo ngập lụt)

- `id` (`SERIAL PRIMARY KEY`): Khóa chính tự tăng.
- `ma_vung` (`VARCHAR(32) UNIQUE NOT NULL`): Mã định danh vùng cảnh báo (ví dụ: `ZONE-01`).
- `ten_vung` (`VARCHAR(120) NOT NULL`): Tên vùng cảnh báo.
- `mo_ta` (`TEXT`): Mô tả đặc điểm khu vực trũng thấp/ngập.
- `vung_dia_ly` (`GEOMETRY(Polygon, 4326) NOT NULL`): Đa giác ranh giới vùng ngập.
- `ngay_tao` (`TIMESTAMPTZ`): Thời điểm khởi tạo bản ghi.

### 3.3. Bảng `telemetry_logs` (Lịch sử đo mực nước & lượng mưa)

- `id` (`BIGSERIAL PRIMARY KEY`): Khóa chính tự tăng.
- `tram_id` (`INT NOT NULL REFERENCES stations(id)`): Khóa ngoại liên kết tới bảng `stations`.
- `muc_nuoc_cm` (`NUMERIC(7,2) NOT NULL`): Mực nước đo được (cm).
- `luong_mua_mm` (`NUMERIC(7,2) NOT NULL`): Lượng mưa đo được (mm).
- `muc_canh_bao` (`VARCHAR(16) NOT NULL`): Mức cảnh báo (`NORMAL`, `WARNING`, `CRITICAL`).
- `thoi_gian_do` (`TIMESTAMPTZ NOT NULL`): Thời điểm ghi nhận dữ liệu.

### 3.4. Bảng `weather_forecast_runs` (Lịch sử lấy dự báo)

- Lưu mỗi lần lấy dự báo gồm khu vực/tọa độ PostGIS, nguồn, thời điểm dự báo/lấy dữ liệu, dữ liệu hiện tại, dự báo theo giờ/ngày, đánh giá mưa và payload JSONB.
- Đánh giá mưa mặc định dùng lượng mưa tích lũy 24 giờ: `WARNING` từ 16 mm, `CRITICAL` từ 51 mm; có thể cấu hình cửa sổ 1/3/12/24 giờ và ngưỡng qua `.env`.
- Trạng thái cảnh báo thời tiết độc lập với số liệu cảm biến; hạn chế gửi lặp khi mức cảnh báo không đổi hoặc chưa hết thời gian chờ. Lịch sử cảnh báo được lưu cùng lịch sử lấy dữ liệu.

## 4. Đóng gói và triển khai bằng Docker

Các dịch vụ chạy trong những container riêng và được khởi động bằng `docker-compose.yml`:

- `mosquitto`: Container chạy MQTT Broker (cổng `1883`).
- `postgis`: Container chạy PostgreSQL + PostGIS (cổng `5432`), tự động nạp script khởi tạo `init-db/01_init.sql` khi khởi chạy lần đầu.
- `backend`, `simulator` và `frontend`: Các container ứng dụng dùng chung mạng Docker. Có thể khởi động toàn bộ hệ thống bằng `docker compose up -d`.
