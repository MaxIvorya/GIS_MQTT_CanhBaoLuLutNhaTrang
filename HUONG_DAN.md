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
cd D:\Hoctap\DACSN\CanhBaoLuLutNhaTrang
docker compose up -d --build
docker compose ps
```

Sau khi các container sẵn sàng, mở:

- Giao diện giám sát: http://localhost:3000
- API trạm: http://localhost:3000/api/stations
- API vùng: http://localhost:3000/api/zones
- Kiểm tra trạng thái: http://localhost:3000/health

## 3. Kịch bản kiểm thử

1. Chọn **Tự động** để hệ thống luân chuyển trạng thái bình thường, mưa lớn và nước rút.
2. Chọn **Bình thường** để quan sát toàn bộ trạm ở mức an toàn.
3. Chọn **Mưa lớn** để quan sát trạm chuyển sang cảnh báo và ngập nặng.
4. Dùng bộ lọc **Bình thường / Cảnh báo / Ngập nặng** để kiểm tra danh sách trạm.
5. Nhấp một trạm trong danh sách để bản đồ tự di chuyển tới vị trí trạm.

## 4. Kiểm tra luồng dữ liệu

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

# Mở terminal khác
cd simulator
npm install
npm start
```

Chạy trong hai terminal riêng. Backend vẫn phục vụ giao diện tại cổng `3000`.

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

## 7. Nội dung cần chụp cho báo cáo

- Kiến trúc Docker Compose và sơ đồ luồng dữ liệu
- Giao diện bản đồ ở trạng thái bình thường
- Giao diện chuyển sang cảnh báo hoặc ngập nặng
- Danh sách cảnh báo và bộ lọc trạm
- Kết quả truy vấn lịch sử trên PostgreSQL/PostGIS
- 5 bản tin telemetry thu được
- Trạng thái container: `docker compose ps`

## 8. Liên kết tài liệu

- [Đặc tả yêu cầu phần mềm](docs/TaiLieuSRS.md)
- [Kiến trúc hệ thống](docs/KienTrucHeThong.md)
- [Cấu trúc cơ sở dữ liệu](init-db/01_init.sql)
- [README tổng quan](README.md)
- [Repository GitHub](https://github.com/MaxIvorya/GIS_MQTT_CanhBaoLuLutNhaTrang)
