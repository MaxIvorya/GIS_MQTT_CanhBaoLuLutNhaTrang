# TÀI LIỆU KIẾN TRÚC HỆ THỐNG (SYSTEM ARCHITECTURE)
**Họ và tên:** Bùi Phước Phát <br>
**MSSV:** 65132645 <br>
**Dự án:** Hệ thống GIS Thời gian thực Cảnh báo Vùng Lũ lụt tại Nha Trang với MQTT  
---

## 1. Tổng quan kiến trúc hệ thống

Hệ thống được thiết kế theo mô hình hướng sự kiện (Event-Driven) kết hợp dữ liệu không gian (GIS), gồm 5 thành phần chính:

```text
+-----------------------+      MQTT (TCP 1883)      +-----------------------+
|    MQTT Simulator     | ------------------------> |      MQTT Broker      |
|  (Giả lập 5 trạm đo)  |                           |  (Eclipse Mosquitto)  |
+-----------------------+                           +-----------------------+
                                                                |
                                                        Subscribe topic
                                                                v
+-----------------------+       SQL (TCP 5432)      +-----------------------+
|  PostgreSQL + PostGIS | <------------------------ |    Backend Service    |
| (Point, Polygon, Log) |                           | (Validate/Alert/WS)   |
+-----------------------+                           +-----------------------+
                                                                |
                                                       WebSocket (Push)
                                                                v
                                                    +-----------------------+
                                                    |   Frontend Web Map    |
                                                    | (Leaflet + Dashboard) |
                                                    +-----------------------+
```

## 2. Chi tiết các thành phần kỹ thuật

1. **Nguồn dữ liệu / Simulator:**

- Gửi dữ liệu telemetry định kỳ (mỗi 2 giây) cho 5 trạm (`STN-01` đến `STN-05`) qua giao thức MQTT.
- Cấu trúc topic: `nhatrang/flood/{ma_tram}/telemetry`.

2. **MQTT Broker (Eclipse Mosquitto):**

- Đóng vai trò trung gian Pub/Sub, tiếp nhận bản tin từ Simulator và chuyển tiếp tới Backend Service.

3. **Backend Service:**

- Lắng nghe topic `nhatrang/flood/+/telemetry`.
- Kiểm tra dữ liệu hợp lệ, tính toán `muc_canh_bao` (`NORMAL`, `WARNING`, `CRITICAL`), ghi vào PostGIS và phát dữ liệu mới nhất qua WebSocket.
- Cung cấp REST API lấy danh sách trạm (`stations`), vùng cảnh báo (`flood_zones`) và lịch sử đo gần nhất (`telemetry_logs`).

4. **Cơ sở dữ liệu không gian (PostgreSQL + PostGIS):**

- Lưu dữ liệu hình học chuẩn hệ quy chiếu `SRID 4326` (WGS 84) cho điểm trạm (`Point`) và vùng ngập (`Polygon`), kèm chỉ mục `GIST` phục vụ truy vấn không gian.

5. **Frontend Map Dashboard (Leaflet):**

- Hiển thị bản đồ nền khu vực Nha Trang, vẽ các điểm trạm và vùng cảnh báo.
- Nhận sự kiện qua WebSocket để đổi màu marker/vùng và cập nhật bảng thông báo ngay lập tức.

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

## 4. Kiến trúc đóng gói & Triển khai Docker

Toàn bộ các thành phần được đóng gói thành các container độc lập và điều phối qua `docker-compose.yml`:

- `mosquitto`: Container chạy MQTT Broker (cổng `1883`).
- `postgis`: Container chạy PostgreSQL + PostGIS (cổng `5432`), tự động nạp script khởi tạo `init-db/01_init.sql` khi khởi chạy lần đầu.
- `backend` & `simulator` & `frontend`: Các container ứng dụng kết nối chung mạng nội bộ Docker để vận hành toàn bộ luồng dữ liệu thời gian thực bằng một lệnh `docker compose up -d`.
