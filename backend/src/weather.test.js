'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  WeatherApiError,
  assessForecastRisk,
  formatWeatherError,
  normalizeForecast,
  normalizeHourly,
  requestForecast,
  shouldEmitWeatherAlert,
} = require('./weather');
const {
  loadLatestWeatherForecast,
  saveWeatherForecast,
} = require('./weather-store');

const now = Date.parse('2026-12-17T00:00:00.000Z');

function makeForecast(precipitation, windowHours = 24) {
  return {
    current: { time: new Date(now).toISOString() },
    hourly: Array.from({ length: windowHours }, (_, index) => ({
      time: new Date(now + index * 3600000).toISOString(),
      precipitation_mm: precipitation[index] ?? 0,
    })),
  };
}

test('chuẩn hóa thời gian dự báo theo giờ và các tên trường lượng mưa thường gặp', () => {
  const hourly = normalizeHourly([
    { timestamp: '2026-12-17T00:00:00Z', rain_mm: 2.5 },
    { datetime: '2026-12-17T01:00:00Z', precipitation: 1 },
    { time: 'invalid', precipitation_mm: 10 },
    'omitted',
  ]);
  assert.equal(hourly.length, 2);
  assert.equal(hourly[0].precipitation_mm, 2.5);
  assert.equal(hourly[1].precipitation_mm, 1);
});

test('chuẩn hóa dữ liệu hiện tại, dự báo ngày và tọa độ cấu hình', () => {
  const forecast = normalizeForecast({
    current: {
      time: '2026-12-17T00:00:00+07:00',
      temperature: 27,
      precipitation_mm: 0,
      condition: { vi: 'Có mây', en: 'Cloudy' },
    },
    daily: [{ date: '2026-12-17', precipitation_mm: 4, min: 24, max: 30 }],
    attribution: 'Weather data: MET Norway',
  }, { lat: 12.245, lon: 109.19 });

  assert.deepEqual(forecast.location, {
    lat: 12.245,
    lon: 109.19,
    province_code: null,
    province: null,
    label: 'Nha Trang',
  });
  assert.equal(forecast.daily[0].precipitation_mm, 4);
  assert.equal(forecast.attribution, 'Weather data: MET Norway');
});

test('phân loại rủi ro theo ngưỡng mưa và khoảng thời gian cấu hình', () => {
  const options = { windowHours: 3, warningMm: 8, criticalMm: 26 };
  assert.equal(assessForecastRisk(makeForecast([3, 5, 0], 3), options, now).level, 'WARNING');
  assert.equal(assessForecastRisk(makeForecast([10, 10, 6], 3), options, now).level, 'CRITICAL');
  assert.equal(assessForecastRisk(makeForecast([1, 1, 1], 3), options, now).level, 'NORMAL');
});

test('không đánh giá rủi ro là an toàn khi thiếu dữ liệu dự báo theo giờ', () => {
  const forecast = makeForecast([0, 0], 2);
  const result = assessForecastRisk(forecast, { windowHours: 3, warningMm: 8, criticalMm: 26 }, now);
  assert.equal(result.level, 'NO_DATA');
  assert.equal(result.precipitation_mm, null);

  const withGap = makeForecast([1, 1, 1], 3);
  withGap.hourly[2].time = new Date(now + 2.75 * 3600000).toISOString();
  assert.equal(assessForecastRisk(withGap, { windowHours: 3, warningMm: 8, criticalMm: 26 }, now).level, 'NO_DATA');
});

test('chỉ phát cảnh báo khi đổi mức hoặc hết thời gian chờ', () => {
  const first = shouldEmitWeatherAlert({ level: 'WARNING' }, { level: 'NORMAL', emitted_at: null }, now, 60000);
  assert.equal(first.emit, true);

  const repeated = shouldEmitWeatherAlert(
    { level: 'WARNING' },
    { level: 'WARNING', emitted_at: now },
    now + 30000,
    60000,
  );
  assert.equal(repeated.emit, false);

  const afterCooldown = shouldEmitWeatherAlert(
    { level: 'WARNING' },
    { level: 'WARNING', emitted_at: now },
    now + 60000,
    60000,
  );
  assert.equal(afterCooldown.emit, true);
});

test('lưu lịch sử dự báo cùng tọa độ PostGIS và khôi phục trạng thái cảnh báo', async () => {
  let inserted;
  const forecast = {
    source: 'APIBox',
    attribution: 'Weather data: MET Norway',
    location: { label: 'Nha Trang', province_code: '56', lat: 12.245, lon: 109.19 },
    current: { time: new Date(now).toISOString(), temperature: 27 },
    hourly: [{ time: new Date(now).toISOString(), precipitation_mm: 2 }],
    daily: [{ date: '2026-12-17', precipitation_mm: 2 }],
    fetched_at: new Date(now).toISOString(),
    raw_payload: { current: { temperature: 27 } },
  };
  const risk = { level: 'WARNING', window_hours: 1, precipitation_mm: 2, reason: 'threshold' };
  const pool = {
    query: async (sql, values) => {
      if (sql.includes('INSERT INTO weather_forecast_runs')) inserted = { sql, values };
      return { rows: [] };
    },
  };

  await saveWeatherForecast(pool, forecast, risk, new Date(now).toISOString());
  assert.match(inserted.sql, /ST_SetSRID\(ST_MakePoint\(\$16::double precision, \$15::double precision\), 4326\)/);
  assert.equal(inserted.values[4], 12.245);
  assert.equal(inserted.values[5], 109.19);
  assert.deepEqual(JSON.parse(inserted.values[8]), forecast.current);
  assert.deepEqual(JSON.parse(inserted.values[9]), forecast.hourly);
  assert.deepEqual(JSON.parse(inserted.values[10]), forecast.daily);
  assert.deepEqual(JSON.parse(inserted.values[11]), risk);
  assert.deepEqual(JSON.parse(inserted.values[13]), forecast.raw_payload);
  assert.equal(inserted.values[14], 12.245);
  assert.equal(inserted.values[15], 109.19);

  pool.query = async () => ({
    rows: [{
      source: 'APIBox',
      attribution: forecast.attribution,
      location_label: 'Nha Trang',
      province_code: '56',
      latitude: 12.245,
      longitude: 109.19,
      forecast_at: new Date(now),
      fetched_at: new Date(now),
      current_weather: forecast.current,
      hourly_forecast: forecast.hourly,
      daily_forecast: forecast.daily,
      risk_assessment: risk,
      alert_emitted_at: new Date(now),
    }],
  });
  const latest = await loadLatestWeatherForecast(pool);
  assert.equal(latest.weather.location.label, 'Nha Trang');
  assert.equal(latest.weather.risk.level, 'WARNING');
  assert.equal(latest.alertState.emitted_at, now);
});

test('chỉ gửi khóa API qua header Bearer và xử lý giới hạn lượt gọi', async () => {
  let request;
  const payload = await requestForecast({
    apiUrl: 'https://weather.example/v1/weather',
    apiKey: 'secret-test-key',
    lat: 12.2,
    lon: 109.1,
    days: 1,
    timeoutMs: 1000,
  }, async (url, options) => {
    request = { url: new URL(url), options };
    return { ok: true, json: async () => ({ current: {} }) };
  });
  assert.equal(request.url.searchParams.has('api_key'), false);
  assert.equal(request.url.searchParams.get('lat'), '12.2');
  assert.equal(request.options.headers.Authorization, 'Bearer secret-test-key');
  assert.equal(payload.current instanceof Object, true);

  await assert.rejects(
    requestForecast({
      apiUrl: 'https://weather.example/v1/weather',
      apiKey: 'secret-test-key',
      lat: 12.2,
      lon: 109.1,
      days: 1,
      timeoutMs: 1000,
    }, async () => ({ ok: false, status: 429, json: async () => ({ error: 'ignored' }) })),
    (error) => error instanceof WeatherApiError && error.code === 'rate_limited',
  );

  await assert.rejects(
    requestForecast({
      apiUrl: 'https://weather.example/v1/weather',
      apiKey: 'secret-test-key',
      lat: 12.2,
      lon: 109.1,
      days: 1,
      timeoutMs: 1000,
    }, async () => ({ ok: false, status: 503, statusText: 'Service Unavailable' })),
    (error) => error instanceof WeatherApiError
      && error.code === 'http_error'
      && error.httpStatus === 503
      && error.message.includes('HTTP 503'),
  );

  await assert.rejects(
    requestForecast({
      apiUrl: 'https://weather.example/v1/weather',
      apiKey: 'secret-test-key',
      lat: 12.2,
      lon: 109.1,
      days: 1,
      timeoutMs: 1,
    }, (_url, { signal }) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => {
        const error = new Error('aborted');
        error.name = 'AbortError';
        reject(error);
      });
    })),
    (error) => error instanceof WeatherApiError && error.code === 'timeout',
  );
});

test('ghi mã lỗi API và SQL nhưng che khóa API', () => {
  const apiError = formatWeatherError(
    new WeatherApiError('unauthorized', 'Bearer secret-test-key rejected', 401),
    'api_request',
    'secret-test-key',
  );
  assert.match(apiError, /http_status=401/);
  assert.match(apiError, /code=unauthorized/);
  assert.doesNotMatch(apiError, /secret-test-key/);

  const sqlError = formatWeatherError(
    { code: '23503', message: 'insert failed: foreign key constraint' },
    'database_write',
    'secret-test-key',
  );
  assert.match(sqlError, /phase=database_write/);
  assert.match(sqlError, /code=23503/);
  assert.match(sqlError, /foreign key constraint/);
});
