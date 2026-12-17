# Hướng dẫn chạy, kiểm thử và báo cáo đồ án

**Họ và tên:** Bùi Phước Phát

**MSSV:** 65132645

**Đề tài:** Hệ thống GIS thời gian thực cảnh báo vùng lũ lụt tại Nha Trang bằng MQTT

## 1. Yêu cầu

- Docker Desktop
- Trình duyệt hiện đại
- Cổng `3000`, `1883` và `5433` còn trống

## 2. Khởi chạy toàn bộ hệ thống

```powershell
cd <thu_muc_du_an>
if (-not (Test-Path .env)) {
    Copy-Item .env.example .env
    Write-Host "Đã tạo .env; hãy điền WEATHER_API_KEY trước khi khởi chạy."
} else {
    Write-Host "Đã có .env; giữ nguyên file hiện tại."
}
docker compose up -d --build
docker compose ps
```

Sau khi các container sẵn sàng, mở:

- Giao diện giám sát: http://localhost:3000
- API trạm: http://localhost:3000/api/stations
- API vùng: http://localhost:3000/api/zones
- API dự báo mới nhất: http://localhost:3000/api/weather
- Lịch sử dự báo: http://localhost:3000/api/weather/history
- Kiểm tra trạng thái: http://localhost:3000/health

Nếu chưa cấu hình `WEATHER_API_KEY`, các dịch vụ cảm biến vẫn chạy bình thường; giao diện báo trạng thái API chưa cấu hình. Khóa được đọc từ `.env`, không commit file này.

Mặc định dự báo được lấy mỗi 60 phút để ở trong giới hạn gói API miễn phí 1.000 lượt/tháng. Ngưỡng mưa mặc định là `WARNING >= 16 mm/24 giờ`, `CRITICAL >= 51 mm/24 giờ`; chỉnh `WEATHER_ALERT_WINDOW_HOURS` (`1`, `3`, `12`, `24`), `WEATHER_WARNING_MM`, `WEATHER_CRITICAL_MM` và `WEATHER_ALERT_COOLDOWN_MS` trong `.env`. Mức cảnh báo mưa là luồng riêng, không ghi đè mức cảm biến dựa trên mực nước.

Khi lấy/lưu dự báo thất bại, log ghi `phase`, mã lỗi, HTTP status nếu có và thông điệp đã khử API key. Xem 30 dòng log gần nhất:

```powershell
docker compose logs --tail=30 backend
```

## 3. Kịch bản kiểm thử

1. Chọn **Tự động** để hệ thống luân chuyển trạng thái bình thường, mưa lớn và nước rút.
2. Chọn **Bình thường** để quan sát toàn bộ trạm ở mức an toàn.
3. Chọn **Mưa lớn** để quan sát trạm chuyển sang cảnh báo và ngập nặng.
4. Dùng bộ lọc **Bình thường / Cảnh báo / Ngập nặng** để kiểm tra danh sách trạm.
5. Nhấp một trạm trong danh sách để bản đồ tự di chuyển tới vị trí trạm.
6. Kiểm tra khung **Dự báo thời tiết · Nha Trang**, vị trí dự báo trên bản đồ, thời điểm lấy dữ liệu, nguồn MET Norway và cảnh báo mưa độc lập.
7. Mở `/api/weather` để xem trạng thái mới nhất; `/api/weather/history` trả về các lần lấy dữ liệu đã lưu.
8. Chạy kiểm thử backend bằng `cd backend; npm test`.

## 4. Kiểm tra luồng dữ liệu

Kiểm tra số lần lấy dự báo đã lưu:

```powershell
docker exec flood_postgis psql -U flood_user -d flood_db -c "SELECT source, location_label, forecast_at, fetched_at, risk_assessment FROM weather_forecast_runs ORDER BY fetched_at DESC LIMIT 5;"
```

Thu 5 bản tin telemetry tiếp theo:

```powershell
docker exec flood_mosquitto mosquitto_sub -t "nhatrang/flood/+/telemetry" -v -C 5
```

Kiểm tra số bản ghi đã lưu:

```powershell
docker exec flood_postgis psql -U flood_user -d flood_db -c "SELECT count(*) FROM telemetry_logs;"
```

Truy vấn các bản ghi mới nhất:

```powershell
docker exec flood_postgis psql -U flood_user -d flood_db -c "SELECT s.ma_tram, t.muc_nuoc_cm, t.luong_mua_mm, t.muc_canh_bao, t.thoi_gian_do FROM telemetry_logs t JOIN stations s ON s.id=t.tram_id ORDER BY t.thoi_gian_do DESC LIMIT 10;"
```

Kiểm tra trạng thái dịch vụ:

```powershell
curl http://localhost:3000/health
```

## 5. Chạy riêng từng dịch vụ

```powershell
docker compose up -d mosquitto postgis

cd backend
npm install
npm start

# Mở cửa sổ PowerShell khác
cd simulator
npm install
npm start
```

Chạy hai lệnh trong hai cửa sổ PowerShell riêng. Dịch vụ xử lý vẫn phục vụ giao diện tại cổng `3000`.

## 6. Dừng và xóa dữ liệu

Dừng container nhưng giữ dữ liệu:

```powershell
docker compose down
```

Dừng container và xóa dữ liệu PostGIS/Mosquitto để chạy lại từ đầu:

```powershell
docker compose down -v
docker compose up -d --build
```

## 7. Liên kết tài liệu

- [Đặc tả yêu cầu phần mềm](docs/TaiLieuSRS.md)
- [Kiến trúc hệ thống](docs/KienTrucHeThong.md)
- [Cấu trúc cơ sở dữ liệu](init-db/01_init.sql)
- [README tổng quan](README.md)
- [Repository GitHub](https://github.com/MaxIvorya/GIS_MQTT_CanhBaoLuLutNhaTrang)
