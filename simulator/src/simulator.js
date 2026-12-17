'use strict';

/**
 * Bộ mô phỏng tạo dữ liệu cho 5 trạm và gửi JSON định kỳ lên:
 *   nhatrang/flood/{ma_tram}/telemetry
 * Có thể đổi kịch bản qua chủ đề nhatrang/flood/control với dữ liệu {"scenario": "..."}:
 *   - auto       : lặp 40 giây bình thường, 60 giây mưa lớn, 20 giây nước rút
 *   - normal     : giữ mực nước thấp và ổn định
 *   - heavy_rain : tăng mưa và mực nước theo ngưỡng của từng trạm
 */

const mqtt = require('mqtt');

const MQTT_URL = process.env.MQTT_URL || 'mqtt://localhost:1883';
const INTERVAL = Number(process.env.PUBLISH_INTERVAL_MS || 1500);
const CONTROL_TOPIC = 'nhatrang/flood/control';
const VALID = ['auto', 'normal', 'heavy_rain'];

let mode = VALID.includes(process.env.SCENARIO) ? process.env.SCENARIO : 'auto';
const startedAt = Date.now();

// Mực nước mục tiêu (cm) của từng trạm trong kịch bản mưa lớn.
const STATIONS = [
  { ma_tram: 'STN-01', rainTarget: 78 },   // CRITICAL
  { ma_tram: 'STN-02', rainTarget: 58 },   // CRITICAL
  { ma_tram: 'STN-03', rainTarget: 35 },   // WARNING
  { ma_tram: 'STN-04', rainTarget: 62 },   // CRITICAL
  { ma_tram: 'STN-05', rainTarget: 42 },   // WARNING
].map((s) => ({ ...s, baseTarget: 6 + Math.random() * 8, level: 6 + Math.random() * 8 }));

const rand = (min, max) => min + Math.random() * (max - min);
const round1 = (x) => Math.round(x * 10) / 10;

/** Trả về thời gian theo múi giờ Việt Nam, ví dụ 2026-12-04T09:30:00.123+07:00. */
function nowVN() {
  return new Date(Date.now() + 7 * 3600 * 1000).toISOString().replace('Z', '+07:00');
}

function effectiveScenario() {
  if (mode !== 'auto') return mode;
  const t = ((Date.now() - startedAt) / 1000) % 120;
  return t >= 40 && t < 100 ? 'heavy_rain' : 'normal';
}

const client = mqtt.connect(MQTT_URL, { reconnectPeriod: 2000 });

client.on('connect', () => {
  console.log(`[SIM] Đã kết nối ${MQTT_URL}, kịch bản ban đầu: ${mode}`);
  client.subscribe(CONTROL_TOPIC, { qos: 1 });
});
client.on('error', (e) => console.error('[SIM] MQTT lỗi:', e.message));

client.on('message', (topic, buf) => {
  if (topic !== CONTROL_TOPIC) return;
  try {
    const { scenario } = JSON.parse(buf.toString());
    if (VALID.includes(scenario)) {
      mode = scenario;
      console.log(`[SIM] Đổi kịch bản -> ${scenario}`);
    }
  } catch {
    console.warn('[SIM] Lệnh điều khiển sai định dạng');
  }
});

setInterval(() => {
  if (!client.connected) return;
  const scenario = effectiveScenario();
  const raining = scenario === 'heavy_rain';

  for (const s of STATIONS) {
    const target = raining ? s.rainTarget : s.baseTarget;
    s.level += (target - s.level) * 0.12 + rand(-1.5, 1.5);
    s.level = Math.max(0, s.level);

    const payload = {
      ma_tram: s.ma_tram,
      muc_nuoc_cm: round1(s.level),
      luong_mua_mm: round1(raining ? rand(25, 60) : rand(0, 3)),
      thoi_gian_do: nowVN(),
    };
    client.publish(`nhatrang/flood/${s.ma_tram}/telemetry`, JSON.stringify(payload), { qos: 0 });
  }
}, INTERVAL);

process.on('SIGINT', () => { client.end(true); process.exit(0); });
process.on('SIGTERM', () => { client.end(true); process.exit(0); });
