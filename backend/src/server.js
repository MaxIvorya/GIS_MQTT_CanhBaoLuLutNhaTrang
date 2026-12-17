'use strict';

/**
 * Dịch vụ xử lý nhận bản tin MQTT, phân loại cảnh báo, lưu vào PostGIS rồi gửi cập nhật qua WebSocket.
 * Tiến trình này cũng phục vụ giao diện web và các REST API của hệ thống.
 */

const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '..', '..', '.env') });
const http = require('http');
const express = require('express');
const { WebSocketServer, WebSocket } = require('ws');
const mqtt = require('mqtt');
const { Pool } = require('pg');
const {
  API_SOURCE,
  WeatherApiError,
  assessForecastRisk,
  formatWeatherError,
  normalizeForecast,
  requestForecast,
  shouldEmitWeatherAlert,
} = require('./weather');
const {
  ensureWeatherSchema,
  listWeatherForecasts,
  loadLatestWeatherForecast,
  saveWeatherForecast,
} = require('./weather-store');

function envNumber(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) ? value : fallback;
}

function envWindowHours() {
  const hours = envNumber('WEATHER_ALERT_WINDOW_HOURS', 24);
  return [1, 3, 12, 24].includes(hours) ? hours : 24;
}

// ---------------------------------------------------------------- Cấu hình
const cfg = {
  port: Number(process.env.PORT || 3000),
  mqttUrl: process.env.MQTT_URL || 'mqtt://localhost:1883',
  topicSub: 'nhatrang/flood/+/telemetry',
  topicControl: 'nhatrang/flood/control',
  frontendDir: process.env.FRONTEND_DIR || path.join(__dirname, '..', '..', 'frontend'),
  db: {
    host: process.env.PGHOST || 'localhost',
    port: Number(process.env.PGPORT || 5433),
    database: process.env.PGDATABASE || 'flood_db',
    user: process.env.PGUSER || 'flood_user',
    password: process.env.PGPASSWORD || 'flood_pass',
  },
  weather: {
    apiUrl: process.env.WEATHER_API_URL || 'https://apibox.io.vn/v1/weather',
    apiKey: process.env.WEATHER_API_KEY || '',
    lat: envNumber('WEATHER_LAT', 12.245),
    lon: envNumber('WEATHER_LON', 109.19),
    days: Math.min(Math.max(envNumber('WEATHER_DAYS', 1), 1), 9),
    timeoutMs: Math.max(envNumber('WEATHER_REQUEST_TIMEOUT_MS', 10000), 1000),
    pollIntervalMs: Math.max(envNumber('WEATHER_POLL_INTERVAL_MS', 3600000), 60000),
    windowHours: envWindowHours(),
    warningMm: Math.max(envNumber('WEATHER_WARNING_MM', 16), 0),
    criticalMm: Math.max(envNumber('WEATHER_CRITICAL_MM', 51), 0),
    cooldownMs: Math.max(envNumber('WEATHER_ALERT_COOLDOWN_MS', 3600000), 0),
  },
};

if (cfg.weather.criticalMm <= cfg.weather.warningMm) {
  throw new Error('WEATHER_CRITICAL_MM must be greater than WEATHER_WARNING_MM');
}

const RANK = { NO_DATA: -1, NORMAL: 0, WARNING: 1, CRITICAL: 2 };
const SCENARIOS = ['auto', 'normal', 'heavy_rain'];

// ---------------------------------------------------------------- Trạng thái hệ thống
const pool = new Pool(cfg.db);
let stations = [];                       // thông tin tĩnh các trạm
const stationByCode = new Map();         // ma_tram -> station
let zones = [];                          // vùng cảnh báo + danh sách trạm nằm trong vùng
const latest = new Map();                // ma_tram -> bản đo mới nhất
let latestWeather = null;
let weatherStatus = {
  state: process.env.WEATHER_API_KEY ? 'starting' : 'not_configured',
  last_attempt_at: null,
  last_success_at: null,
  error_code: null,
};
let weatherAlertState = { level: 'NORMAL', emitted_at: null };
let weatherPollInProgress = false;
let currentScenario = 'auto';
const stats = { received: 0, accepted: 0, rejected: 0, dbErrors: 0 };

const log = (...a) => console.log(new Date().toISOString(), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- Xử lý nghiệp vụ
/** NORMAL < ngưỡng cảnh báo (20) ; WARNING 20..50 ; CRITICAL > ngưỡng ngập nặng (50). */
function classify(mucNuoc, st) {
  if (mucNuoc > st.nguong_ngap_nang_cm) return 'CRITICAL';
  if (mucNuoc >= st.nguong_canh_bao_cm) return 'WARNING';
  return 'NORMAL';
}

/** Kiểm tra bản tin hợp lệ (FR-01). Trả về chuỗi lỗi hoặc null nếu hợp lệ. */
function validate(p, topicCode) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return 'Payload không phải JSON object';
  if (typeof p.ma_tram !== 'string') return 'Thiếu ma_tram';
  if (p.ma_tram !== topicCode) return `ma_tram (${p.ma_tram}) không khớp topic (${topicCode})`;
  if (!stationByCode.has(p.ma_tram)) return `Trạm ${p.ma_tram} không tồn tại trong hệ thống`;
  if (!Number.isFinite(p.muc_nuoc_cm) || p.muc_nuoc_cm < 0) return 'muc_nuoc_cm phải là số >= 0';
  if (p.luong_mua_mm !== undefined && (!Number.isFinite(p.luong_mua_mm) || p.luong_mua_mm < 0)) {
    return 'luong_mua_mm phải là số >= 0';
  }
  return null;
}

/** Mức cảnh báo của vùng = mức cao nhất trong các trạm nằm trong vùng. */
function computeZoneLevels() {
  const out = {};
  for (const z of zones) {
    let worst = 'NO_DATA';
    for (const code of z.tram) {
      const r = latest.get(code);
      if (r && RANK[r.muc_canh_bao] > RANK[worst]) worst = r.muc_canh_bao;
    }
    out[z.ma_vung] = worst;
  }
  return out;
}

// ---------------------------------------------------------------- Cơ sở dữ liệu
async function waitForDb() {
  for (let i = 1; i <= 30; i++) {
    try {
      await pool.query('SELECT 1');
      log('Đã kết nối PostgreSQL/PostGIS');
      return;
    } catch (e) {
      log(`Chờ database (${i}/30): ${e.message}`);
      await sleep(2000);
    }
  }
  throw new Error('Không kết nối được database');
}

function publicWeather() {
  if (!latestWeather) return null;
  const { raw_payload, ...weather } = latestWeather;
  return weather;
}

async function pollWeather() {
  if (!cfg.weather.apiKey || weatherPollInProgress) return;
  weatherPollInProgress = true;
  const attemptedAt = new Date();
  weatherStatus = {
    ...weatherStatus,
    state: 'loading',
    last_attempt_at: attemptedAt.toISOString(),
    error_code: null,
  };
  broadcast({ type: 'weather_status', status: weatherStatus });

  let phase = 'api_request';
  try {
    const rawPayload = await requestForecast(cfg.weather);
    phase = 'response_validation';
    const forecast = normalizeForecast(rawPayload, {
      lat: cfg.weather.lat,
      lon: cfg.weather.lon,
    });
    forecast.fetched_at = new Date().toISOString();
    const risk = assessForecastRisk(forecast, {
      windowHours: cfg.weather.windowHours,
      warningMm: cfg.weather.warningMm,
      criticalMm: cfg.weather.criticalMm,
    });

    const decision = shouldEmitWeatherAlert(
      risk,
      weatherAlertState,
      Date.now(),
      cfg.weather.cooldownMs,
    );
    phase = 'database_write';
    await saveWeatherForecast(
      pool,
      forecast,
      risk,
      decision.next.emitted_at === null ? null : new Date(decision.next.emitted_at).toISOString(),
    );
    latestWeather = { ...forecast, forecast_at: forecast.current.time, risk };
    weatherAlertState = decision.next;
    const successTime = forecast.fetched_at;
    weatherStatus = {
      state: 'ok',
      last_attempt_at: attemptedAt.toISOString(),
      last_success_at: successTime,
      error_code: null,
    };

    broadcast({ type: 'weather', weather: publicWeather(), status: weatherStatus });
    if (decision.emit) {
      broadcast({
        type: 'weather_alert',
        alert: {
          ...risk,
          source: forecast.source,
          fetched_at: forecast.fetched_at,
          location: forecast.location.label,
        },
      });
    }
    log(`Đã cập nhật dự báo thời tiết (${risk.level}) từ ${API_SOURCE}`);
  } catch (error) {
    const errorCode = error instanceof WeatherApiError ? error.code : 'internal_error';
    weatherStatus = {
      ...weatherStatus,
      state: latestWeather ? 'degraded' : 'error',
      error_code: errorCode,
    };
    log(`Lấy/lưu dự báo thời tiết thất bại: ${formatWeatherError(error, phase, cfg.weather.apiKey)}`);
    broadcast({ type: 'weather_status', status: weatherStatus });
  } finally {
    weatherPollInProgress = false;
  }
}

function startWeatherPolling() {
  if (!cfg.weather.apiKey) {
    weatherStatus = { ...weatherStatus, state: 'not_configured' };
    log('Chưa cấu hình WEATHER_API_KEY; bỏ qua lấy dự báo thời tiết');
    return;
  }
  pollWeather();
  setInterval(pollWeather, cfg.weather.pollIntervalMs);
}

async function loadStaticData() {
  const s = await pool.query(`
    SELECT id, ma_tram, ten_tram, ten_khu_vuc,
           nguong_canh_bao_cm::float AS nguong_canh_bao_cm,
           nguong_ngap_nang_cm::float AS nguong_ngap_nang_cm,
           ST_Y(toa_do) AS lat, ST_X(toa_do) AS lng
    FROM stations ORDER BY ma_tram`);
  stations = s.rows;
  stationByCode.clear();
  stations.forEach((st) => stationByCode.set(st.ma_tram, st));

  // Dùng PostGIS ST_Contains để biết trạm nào nằm trong vùng cảnh báo nào
  const z = await pool.query(`
    SELECT z.ma_vung, z.ten_vung, z.mo_ta,
           ST_AsGeoJSON(z.vung_dia_ly)::json AS geometry,
           COALESCE(array_agg(s.ma_tram ORDER BY s.ma_tram) FILTER (WHERE s.id IS NOT NULL), '{}') AS tram
    FROM flood_zones z
    LEFT JOIN stations s ON ST_Contains(z.vung_dia_ly, s.toa_do)
    GROUP BY z.id ORDER BY z.ma_vung`);
  zones = z.rows;

  // Nạp bản đo gần nhất của từng trạm (nếu có) để giao diện không trống khi khởi động lại
  const l = await pool.query(`
    SELECT DISTINCT ON (t.tram_id) s.ma_tram, t.muc_nuoc_cm::float AS muc_nuoc_cm,
           t.luong_mua_mm::float AS luong_mua_mm, t.muc_canh_bao, t.thoi_gian_do
    FROM telemetry_logs t JOIN stations s ON s.id = t.tram_id
    ORDER BY t.tram_id, t.thoi_gian_do DESC`);
  l.rows.forEach((r) => latest.set(r.ma_tram, { ...r, thoi_gian_do: r.thoi_gian_do.toISOString() }));

  log(`Đã nạp ${stations.length} trạm, ${zones.length} vùng, ${latest.size} bản đo gần nhất`);
}

async function saveTelemetry(st, reading) {
  await pool.query(
    `INSERT INTO telemetry_logs (tram_id, muc_nuoc_cm, luong_mua_mm, muc_canh_bao, thoi_gian_do)
     VALUES ($1, $2, $3, $4, $5)`,
    [st.id, reading.muc_nuoc_cm, reading.luong_mua_mm, reading.muc_canh_bao, reading.thoi_gian_do],
  );
}

// ---------------------------------------------------------------- HTTP và WebSocket
const app = express();
app.use(express.static(cfg.frontendDir));

app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    mqtt: mqttClient.connected,
    scenario: currentScenario,
    weather: weatherStatus,
    stats,
  });
});
app.get('/api/stations', (req, res) => res.json(stations));
app.get('/api/zones', (req, res) => res.json(zones));
app.get('/api/weather', (req, res) => {
  res.json({ status: weatherStatus, latest: publicWeather() });
});
app.get('/api/weather/history', async (req, res) => {
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 24, 1), 100);
  try {
    res.json(await listWeatherForecasts(pool, limit));
  } catch (error) {
    log('Lỗi truy vấn lịch sử dự báo:', error.message);
    res.status(500).json({ error: 'Không thể lấy lịch sử dự báo thời tiết' });
  }
});
app.get('/api/history/:ma_tram', async (req, res) => {
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 1000);
  try {
    const r = await pool.query(
      `SELECT t.thoi_gian_do, t.muc_nuoc_cm::float AS muc_nuoc_cm,
              t.luong_mua_mm::float AS luong_mua_mm, t.muc_canh_bao
       FROM telemetry_logs t JOIN stations s ON s.id = t.tram_id
       WHERE s.ma_tram = $1 ORDER BY t.thoi_gian_do DESC LIMIT $2`,
      [req.params.ma_tram, limit],
    );
    res.json(r.rows);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server });

function broadcast(obj) {
  const msg = JSON.stringify(obj);
  wss.clients.forEach((c) => {
    if (c.readyState === WebSocket.OPEN) c.send(msg);
  });
}

wss.on('connection', (ws) => {
  ws.send(JSON.stringify({
    type: 'snapshot',
    stations,
    zones,
    readings: Object.fromEntries(latest),
    zoneLevels: computeZoneLevels(),
    scenario: currentScenario,
    weather: publicWeather(),
    weatherStatus,
  }));

  ws.on('message', (raw) => {
    try {
      const m = JSON.parse(raw.toString());
      if (m.type === 'scenario' && SCENARIOS.includes(m.scenario)) {
        currentScenario = m.scenario;
        mqttClient.publish(cfg.topicControl, JSON.stringify({ scenario: m.scenario }), { qos: 1 });
        broadcast({ type: 'scenario', scenario: m.scenario });
        log(`Đổi kịch bản giả lập: ${m.scenario}`);
      }
    } catch (e) {
      log('WS message không hợp lệ:', e.message);
    }
  });
});

// ---------------------------------------------------------------- Kết nối MQTT
const mqttClient = mqtt.connect(cfg.mqttUrl, { reconnectPeriod: 2000 });

mqttClient.on('connect', () => {
  log(`Đã kết nối MQTT ${cfg.mqttUrl}`);
  mqttClient.subscribe(cfg.topicSub, { qos: 0 }, (err) => {
    if (err) log('Subscribe lỗi:', err.message);
    else log(`Đã subscribe ${cfg.topicSub}`);
  });
});
mqttClient.on('error', (e) => log('MQTT lỗi:', e.message));
mqttClient.on('reconnect', () => log('MQTT đang kết nối lại...'));

mqttClient.on('message', async (topic, buf) => {
  const parts = topic.split('/');            // nhatrang/flood/{ma_tram}/telemetry
  if (parts.length !== 4 || parts[3] !== 'telemetry') return;
  stats.received++;

  let payload;
  try {
    payload = JSON.parse(buf.toString());
  } catch {
    stats.rejected++;
    log(`Bỏ qua bản tin sai JSON trên ${topic}`);
    return;
  }

  const err = validate(payload, parts[2]);
  if (err) {
    stats.rejected++;
    log(`Từ chối bản tin ${topic}: ${err}`);
    return;
  }

  const st = stationByCode.get(payload.ma_tram);
  const t = new Date(payload.thoi_gian_do);
  const reading = {
    ma_tram: st.ma_tram,
    muc_nuoc_cm: payload.muc_nuoc_cm,
    luong_mua_mm: payload.luong_mua_mm ?? 0,
    muc_canh_bao: classify(payload.muc_nuoc_cm, st),
    thoi_gian_do: (Number.isNaN(t.getTime()) ? new Date() : t).toISOString(),
  };
  stats.accepted++;
  latest.set(st.ma_tram, reading);

  try {
    await saveTelemetry(st, reading);
  } catch (e) {
    stats.dbErrors++;
    log('Lỗi ghi database:', e.message);
  }

  broadcast({ type: 'telemetry', reading, zoneLevels: computeZoneLevels() });
});

// ---------------------------------------------------------------- Khởi động dịch vụ
async function main() {
  await waitForDb();
  await ensureWeatherSchema(pool);
  await loadStaticData();
  const savedWeather = await loadLatestWeatherForecast(pool);
  if (savedWeather) {
    latestWeather = savedWeather.weather;
    weatherAlertState = savedWeather.alertState;
    weatherStatus = {
      state: 'stale',
      last_attempt_at: null,
      last_success_at: savedWeather.weather.fetched_at,
      error_code: null,
    };
  }
  server.listen(cfg.port, () => {
    log(`Dịch vụ xử lý đang chạy tại http://localhost:${cfg.port}`);
    startWeatherPolling();
  });
}

async function shutdown() {
  log('Đang dừng dịch vụ xử lý...');
  mqttClient.end(true);
  wss.close();
  server.close();
  await pool.end().catch(() => {});
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
