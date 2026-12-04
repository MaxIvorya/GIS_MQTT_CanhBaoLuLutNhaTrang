# Hệ thống GIS Thời gian thực Cảnh báo Vùng Lũ lụt tại Nha Trang (MQTT)

Đồ án INT6903_DACSN. Luồng dữ liệu: **Simulator → MQTT (Mosquitto) → Backend (Node.js) → PostGIS → WebSocket → Bản đồ Leaflet**.

## Chạy nhanh

Yêu cầu: Docker Desktop đang chạy.

```bash
docker compose up -d --build
```

Mở trình duyệt: **http://localhost:3000**

Dừng: `docker compose down` · Xóa sạch dữ liệu để chạy lại từ đầu: `docker compose down -v`

## Kiểm tra nhanh

```bash
docker compose ps
curl http://localhost:3000/health
docker exec flood_postgis psql -U flood_user -d flood_db -c "SELECT count(*) FROM telemetry_logs;"
docker exec flood_mosquitto mosquitto_sub -t "nhatrang/flood/#" -v -C 5
```

## Chạy Backend/Simulator trực tiếp (không qua Docker cho 2 service này)

```bash
docker compose up -d mosquitto postgis
cd backend   && npm install && npm start      # terminal 1
cd simulator && npm install && npm start      # terminal 2
```

## Tài liệu

- [Đặc tả yêu cầu phần mềm (SRS)](docs/TaiLieuSRS.md)
- [Tài liệu kiến trúc hệ thống](docs/KienTrucHeThong.md)
- [Hướng dẫn chạy, kiểm thử và báo cáo](HUONG_DAN.md)
- [Cấu trúc cơ sở dữ liệu](init-db/01_init.sql)
- [Cấu hình Docker Compose](docker-compose.yml)

## Liên kết

- GitHub: https://github.com/MaxIvorya/GIS_MQTT_CanhBaoLuLutNhaTrang
- Google Drive: https://drive.google.com/drive/folders/1sIB3R6BlEUp1vlAzf0V5b7BaSUbsyvWn?usp=sharing
