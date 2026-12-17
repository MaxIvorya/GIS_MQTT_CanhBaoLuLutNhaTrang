# Hệ thống GIS Thời gian thực Cảnh báo Vùng Lũ lụt tại Nha Trang (MQTT)

Đồ án INT6903_DACSN. Bộ mô phỏng gửi số liệu qua MQTT đến dịch vụ Node.js. Dịch vụ lưu dữ liệu vào PostGIS rồi cập nhật bản đồ Leaflet qua WebSocket.

## Chạy nhanh

Yêu cầu: Docker Desktop đang chạy.

```powershell
if (-not (Test-Path .env)) {
  Copy-Item .env.example .env
  Write-Host "Đã tạo .env; hãy điền WEATHER_API_KEY trước khi khởi chạy."
} else {
  Write-Host "Đã có .env; giữ nguyên file hiện tại."
}
docker compose up -d --build
```

Mở trình duyệt: **http://localhost:3000**

Dừng: `docker compose down` · Xóa sạch dữ liệu để chạy lại từ đầu: `docker compose down -v`

## Kiểm tra nhanh

```powershell
docker compose ps
curl http://localhost:3000/health
docker exec flood_postgis psql -U flood_user -d flood_db -c "SELECT count(*) FROM telemetry_logs;"
docker exec flood_mosquitto mosquitto_sub -t "nhatrang/flood/#" -v -C 5
```

## Dự báo thời tiết

Dịch vụ Node.js lấy dự báo tại tọa độ trung tâm Nha Trang qua APIBox, lưu lịch sử vào PostGIS và gửi dữ liệu đến giao diện qua WebSocket. Chỉ đặt khóa API trong tệp `.env` (Git đã bỏ qua tệp này), không ghi khóa vào mã nguồn. Xem [.env.example](.env.example) để biết các biến cấu hình.

Mặc định hệ thống gọi API mỗi 60 phút (khoảng 720 lượt/tháng) và tính lượng mưa tích lũy trong 24 giờ: `WARNING` từ 16 mm, `CRITICAL` từ 51 mm. Có thể chỉnh ngưỡng, khoảng dự báo 1/3/12/24 giờ và thời gian chờ trong `.env`. Mức cảnh báo dự báo được hiển thị riêng, không làm thay đổi mức cảm biến dựa trên mực nước.

Kiểm tra dự báo hiện tại: `http://localhost:3000/api/weather` · Lịch sử: `http://localhost:3000/api/weather/history`

## Chạy riêng dịch vụ xử lý và bộ mô phỏng

```powershell
docker compose up -d mosquitto postgis
cd backend
npm install
npm start
# Mở cửa sổ PowerShell thứ hai:
cd simulator
npm install
npm start
```

Dịch vụ tự đọc tệp `.env` ở thư mục gốc khi chạy trực tiếp.

## Tài liệu

- [Đặc tả yêu cầu phần mềm (SRS)](docs/TaiLieuSRS.md)
- [Tài liệu kiến trúc hệ thống](docs/KienTrucHeThong.md)
- [Hướng dẫn chạy, kiểm thử và báo cáo](HUONG_DAN.md)
- [Cấu trúc cơ sở dữ liệu](init-db/01_init.sql)
- [Cấu hình Docker Compose](docker-compose.yml)

## Liên kết

- GitHub: https://github.com/MaxIvorya/GIS_MQTT_CanhBaoLuLutNhaTrang
- Google Drive: https://drive.google.com/drive/folders/1sIB3R6BlEUp1vlAzf0V5b7BaSUbsyvWn?usp=sharing
