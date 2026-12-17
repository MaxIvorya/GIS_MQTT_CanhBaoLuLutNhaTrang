'use strict';

const API_SOURCE = 'APIBox';

class WeatherApiError extends Error {
  constructor(code, message, httpStatus = null) {
    super(message || code);
    this.name = 'WeatherApiError';
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

function finiteNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function parseTimestamp(value) {
  if (typeof value === 'number') {
    const milliseconds = value < 1e12 ? value * 1000 : value;
    return Number.isFinite(milliseconds) ? new Date(milliseconds) : null;
  }
  if (typeof value !== 'string') return null;
  const timestamp = new Date(value);
  return Number.isNaN(timestamp.getTime()) ? null : timestamp;
}

function normalizeCondition(value) {
  if (!value || typeof value !== 'object') return null;
  return {
    symbol: typeof value.symbol === 'string' ? value.symbol : null,
    vi: typeof value.vi === 'string' ? value.vi : null,
    en: typeof value.en === 'string' ? value.en : null,
  };
}

function precipitationOf(value) {
  for (const key of ['precipitation_mm', 'precip_mm', 'rain_mm', 'precipitation', 'rain']) {
    const number = finiteNumber(value[key]);
    if (number !== null && number >= 0) return number;
  }
  return null;
}

function normalizeHourly(hourly) {
  if (!Array.isArray(hourly)) return [];
  return hourly.flatMap((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
    const time = parseTimestamp(item.time ?? item.timestamp ?? item.datetime ?? item.date);
    const precipitation = precipitationOf(item);
    if (!time || precipitation === null) return [];
    return [{
      time: time.toISOString(),
      precipitation_mm: precipitation,
      temperature: finiteNumber(item.temperature ?? item.temp),
      condition: normalizeCondition(item.condition),
    }];
  });
}

function normalizeDaily(daily) {
  if (!Array.isArray(daily)) return [];
  return daily.flatMap((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
    const date = typeof item.date === 'string' ? item.date : null;
    const precipitation = precipitationOf(item);
    return [{
      date,
      min: finiteNumber(item.min ?? item.temperature_min),
      max: finiteNumber(item.max ?? item.temperature_max),
      precipitation_mm: precipitation,
      condition: normalizeCondition(item.condition),
    }];
  });
}

function normalizeForecast(payload, configuredLocation) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)
      || !payload.current || typeof payload.current !== 'object') {
    throw new WeatherApiError(
      'invalid_response',
      'Weather API response must contain a current weather object.',
    );
  }

  const apiLocation = payload.location && typeof payload.location === 'object'
    ? payload.location
    : {};
  const lat = finiteNumber(apiLocation.lat) ?? configuredLocation.lat;
  const lon = finiteNumber(apiLocation.lon) ?? configuredLocation.lon;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    throw new WeatherApiError('invalid_location', 'Weather API response has no usable coordinates.');
  }

  const currentTime = parseTimestamp(payload.current.time);
  const currentCondition = normalizeCondition(payload.current.condition);

  return {
    source: API_SOURCE,
    attribution: typeof payload.attribution === 'string' ? payload.attribution : null,
    location: {
      lat,
      lon,
      province_code: typeof apiLocation.province_code === 'string' ? apiLocation.province_code : null,
      province: typeof apiLocation.province === 'string' ? apiLocation.province : null,
      label: typeof apiLocation.location === 'string' ? apiLocation.location : 'Nha Trang',
    },
    current: {
      time: currentTime ? currentTime.toISOString() : null,
      temperature: finiteNumber(payload.current.temperature),
      humidity: finiteNumber(payload.current.humidity),
      wind_speed: finiteNumber(payload.current.wind_speed),
      wind_kmh: finiteNumber(payload.current.wind_kmh),
      wind_direction: typeof payload.current.wind_direction === 'string' ? payload.current.wind_direction : null,
      cloud_cover: finiteNumber(payload.current.cloud_cover),
      pressure: finiteNumber(payload.current.pressure),
      precipitation_mm: precipitationOf(payload.current),
      condition: currentCondition,
    },
    hourly: normalizeHourly(payload.hourly),
    daily: normalizeDaily(payload.daily),
    fetched_at: new Date().toISOString(),
    raw_payload: payload,
  };
}

function assessForecastRisk(forecast, options, now = Date.now()) {
  const windowHours = options.windowHours;
  const start = parseTimestamp(forecast.current.time)?.getTime() ?? now;
  const end = start + windowHours * 60 * 60 * 1000;
  const seenHours = new Set();
  const hourly = forecast.hourly.filter((item) => {
    const time = parseTimestamp(item.time)?.getTime();
    if (time === undefined || time === null || time < start || time >= end) return false;
    const hour = Math.floor(time / 3600000);
    if (seenHours.has(hour)) return false;
    seenHours.add(hour);
    return true;
  }).sort((a, b) => parseTimestamp(a.time).getTime() - parseTimestamp(b.time).getTime());
  const hasGaps = hourly.some((item, index) => {
    if (index === 0) return false;
    const previousTime = parseTimestamp(hourly[index - 1].time).getTime();
    const currentTime = parseTimestamp(item.time).getTime();
    return currentTime - previousTime > 90 * 60 * 1000;
  });

  if (hourly.length < windowHours || hasGaps) {
    return {
      level: 'NO_DATA',
      window_hours: windowHours,
      precipitation_mm: null,
      reason: `Chưa có đủ dữ liệu mưa theo giờ cho cửa sổ ${windowHours} giờ.`,
    };
  }

  const precipitation = hourly.reduce((total, item) => total + item.precipitation_mm, 0);
  const total = Math.round(precipitation * 10) / 10;
  if (total >= options.criticalMm) {
    return {
      level: 'CRITICAL',
      window_hours: windowHours,
      precipitation_mm: total,
      reason: `Dự báo ${total} mm/${windowHours} giờ, đạt ngưỡng mưa lớn (${options.criticalMm} mm).`,
    };
  }
  if (total >= options.warningMm) {
    return {
      level: 'WARNING',
      window_hours: windowHours,
      precipitation_mm: total,
      reason: `Dự báo ${total} mm/${windowHours} giờ, đạt ngưỡng cảnh báo mưa (${options.warningMm} mm).`,
    };
  }
  return {
    level: 'NORMAL',
    window_hours: windowHours,
    precipitation_mm: total,
    reason: `Dự báo ${total} mm/${windowHours} giờ, dưới ngưỡng cảnh báo.`,
  };
}

function shouldEmitWeatherAlert(alert, previous, now, cooldownMs) {
  if (alert.level !== 'WARNING' && alert.level !== 'CRITICAL') {
    return { emit: false, next: { level: alert.level, emitted_at: previous.emitted_at } };
  }
  const changed = alert.level !== previous.level;
  const cooldownExpired = !previous.emitted_at || now - previous.emitted_at >= cooldownMs;
  const emit = changed || cooldownExpired;
  return {
    emit,
    next: {
      level: alert.level,
      emitted_at: emit ? now : previous.emitted_at,
    },
  };
}

async function requestForecast(options, fetchImpl = globalThis.fetch) {
  if (!options.apiKey) {
    throw new WeatherApiError('not_configured', 'WEATHER_API_KEY is not configured.');
  }
  let url;
  try {
    url = new URL(options.apiUrl);
  } catch {
    throw new WeatherApiError('invalid_url', 'WEATHER_API_URL is not a valid URL.');
  }
  url.searchParams.set('lat', String(options.lat));
  url.searchParams.set('lon', String(options.lon));
  url.searchParams.set('days', String(options.days));

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs);
  try {
    let response;
    try {
      response = await fetchImpl(url, {
        headers: { Authorization: `Bearer ${options.apiKey}` },
        signal: controller.signal,
      });
    } catch (error) {
      if (error && error.name === 'AbortError') {
        throw new WeatherApiError('timeout', `Weather API request timed out after ${options.timeoutMs} ms.`);
      }
      throw new WeatherApiError('network_error', 'Network request to Weather API failed.');
    }

    if (!response.ok) {
      const statusText = response.statusText ? ` ${response.statusText}` : '';
      if (response.status === 401 || response.status === 403) {
        throw new WeatherApiError(
          'unauthorized',
          `Weather API rejected the credentials with HTTP ${response.status}${statusText}.`,
          response.status,
        );
      }
      if (response.status === 429) {
        throw new WeatherApiError(
          'rate_limited',
          `Weather API rate limit or quota exceeded (HTTP ${response.status}${statusText}).`,
          response.status,
        );
      }
      throw new WeatherApiError(
        'http_error',
        `Weather API returned HTTP ${response.status}${statusText}.`,
        response.status,
      );
    }

    try {
      return await response.json();
    } catch {
      throw new WeatherApiError('invalid_json', 'Weather API response body is not valid JSON.');
    }
  } finally {
    clearTimeout(timeout);
  }
}

function formatWeatherError(error, phase, apiKey) {
  const rawCode = error instanceof WeatherApiError
    ? error.code
    : (error && error.code) || 'internal_error';
  const code = String(rawCode).replace(/[^a-zA-Z0-9_.-]/g, '_').slice(0, 40);
  const httpStatus = error instanceof WeatherApiError ? error.httpStatus : null;
  let message = error && error.message ? String(error.message) : 'Unknown error';
  if (apiKey) message = message.split(apiKey).join('[REDACTED]');
  message = message
    .replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]')
    .replace(/[\r\n\t]+/g, ' ')
    .slice(0, 300);
  return `phase=${phase}; code=${code}; http_status=${httpStatus ?? '-'}; message=${message}`;
}

module.exports = {
  API_SOURCE,
  WeatherApiError,
  assessForecastRisk,
  formatWeatherError,
  normalizeForecast,
  normalizeHourly,
  requestForecast,
  shouldEmitWeatherAlert,
};
