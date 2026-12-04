-- Kích hoạt tiện ích mở rộng dữ liệu không gian PostGIS
CREATE EXTENSION IF NOT EXISTS postgis;

-- 1. Bảng trạm đo mực nước / điểm ngập (Kiểu Point, hệ quy chiếu SRID 4326)
CREATE TABLE IF NOT EXISTS stations (
    id SERIAL PRIMARY KEY,
    ma_tram VARCHAR(32) UNIQUE NOT NULL,
    ten_tram VARCHAR(120) NOT NULL,
    ten_khu_vuc VARCHAR(120),
    nguong_canh_bao_cm NUMERIC(6,2) NOT NULL DEFAULT 20.0,
    nguong_ngap_nang_cm NUMERIC(6,2) NOT NULL DEFAULT 50.0,
    toa_do GEOMETRY(Point, 4326) NOT NULL,
    ngay_tao TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Bảng vùng cảnh báo ngập lụt (Kiểu Polygon, hệ quy chiếu SRID 4326)
CREATE TABLE IF NOT EXISTS flood_zones (
    id SERIAL PRIMARY KEY,
    ma_vung VARCHAR(32) UNIQUE NOT NULL,
    ten_vung VARCHAR(120) NOT NULL,
    mo_ta TEXT,
    vung_dia_ly GEOMETRY(Polygon, 4326) NOT NULL,
    ngay_tao TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Bảng lịch sử đo mực nước và lượng mưa (Dữ liệu cảm biến)
CREATE TABLE IF NOT EXISTS telemetry_logs (
    id BIGSERIAL PRIMARY KEY,
    tram_id INT NOT NULL REFERENCES stations(id) ON DELETE CASCADE,
    muc_nuoc_cm NUMERIC(7,2) NOT NULL,
    luong_mua_mm NUMERIC(7,2) NOT NULL DEFAULT 0,
    muc_canh_bao VARCHAR(16) NOT NULL CHECK (muc_canh_bao IN ('NORMAL', 'WARNING', 'CRITICAL')),
    thoi_gian_do TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Tạo chỉ mục (Index) giúp truy vấn không gian và lịch sử đo nhanh hơn
CREATE INDEX IF NOT EXISTS idx_stations_toa_do ON stations USING GIST (toa_do);
CREATE INDEX IF NOT EXISTS idx_flood_zones_vung_dia_ly ON flood_zones USING GIST (vung_dia_ly);
CREATE INDEX IF NOT EXISTS idx_telemetry_tram_thoi_gian ON telemetry_logs (tram_id, thoi_gian_do DESC);
CREATE INDEX IF NOT EXISTS idx_telemetry_muc_canh_bao ON telemetry_logs (muc_canh_bao, thoi_gian_do DESC);

-- Thêm dữ liệu mẫu cho 5 trạm đo tại Nha Trang (ST_MakePoint nhận tham số: kinh độ, vĩ độ)
INSERT INTO stations (ma_tram, ten_tram, ten_khu_vuc, nguong_canh_bao_cm, nguong_ngap_nang_cm, toa_do)
VALUES
    ('STN-01', 'Trạm Cầu Dứa', 'Vĩnh Ngọc - Sông Cái', 20, 50, ST_SetSRID(ST_MakePoint(109.1720, 12.2645), 4326)),
    ('STN-02', 'Trạm đường 23/10 - Vĩnh Điềm', 'Ngọc Hiệp - Vĩnh Điềm', 20, 50, ST_SetSRID(ST_MakePoint(109.1755, 12.2560), 4326)),
    ('STN-03', 'Trạm Đồng Đế', 'Bắc Nha Trang', 20, 50, ST_SetSRID(ST_MakePoint(109.2015, 12.2750), 4326)),
    ('STN-04', 'Trạm đường Lê Hồng Phong', 'Phước Long', 20, 50, ST_SetSRID(ST_MakePoint(109.1865, 12.2260), 4326)),
    ('STN-05', 'Trạm Vĩnh Trường', 'Vĩnh Trường - Cửa Bé', 20, 50, ST_SetSRID(ST_MakePoint(109.1970, 12.2120), 4326))
ON CONFLICT (ma_tram) DO NOTHING;

-- Thêm dữ liệu mẫu cho 2 vùng cảnh báo ngập (Polygon) tại Nha Trang
INSERT INTO flood_zones (ma_vung, ten_vung, mo_ta, vung_dia_ly)
VALUES
    (
        'ZONE-01',
        'Vùng cảnh báo ngập hạ lưu sông Cái và đường 23/10',
        'Khu vực trũng thấp ven sông Cái và trục đường 23/10',
        ST_SetSRID(ST_GeomFromText('POLYGON((109.1680 12.2500, 109.2060 12.2500, 109.2060 12.2790, 109.1680 12.2790, 109.1680 12.2500))'), 4326)
    ),
    (
        'ZONE-02',
        'Vùng cảnh báo ngập phía Nam Nha Trang',
        'Khu vực đường Lê Hồng Phong, Phước Long và Vĩnh Trường',
        ST_SetSRID(ST_GeomFromText('POLYGON((109.1800 12.2080, 109.2040 12.2080, 109.2040 12.2340, 109.1800 12.2340, 109.1800 12.2080))'), 4326)
    )
ON CONFLICT (ma_vung) DO NOTHING;
