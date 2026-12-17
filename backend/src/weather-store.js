'use strict';

async function ensureWeatherSchema(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS weather_forecast_runs (
      id BIGSERIAL PRIMARY KEY,
      source VARCHAR(80) NOT NULL,
      attribution TEXT,
      location_label VARCHAR(160) NOT NULL,
      province_code VARCHAR(16),
      latitude NUMERIC(9,6) NOT NULL,
      longitude NUMERIC(9,6) NOT NULL,
      coordinates GEOMETRY(Point, 4326) NOT NULL,
      forecast_at TIMESTAMPTZ,
      fetched_at TIMESTAMPTZ NOT NULL,
      current_weather JSONB NOT NULL,
      hourly_forecast JSONB NOT NULL DEFAULT '[]'::jsonb,
      daily_forecast JSONB NOT NULL DEFAULT '[]'::jsonb,
      risk_assessment JSONB NOT NULL,
      alert_emitted_at TIMESTAMPTZ,
      raw_payload JSONB NOT NULL
    );
    ALTER TABLE weather_forecast_runs
      ADD COLUMN IF NOT EXISTS alert_emitted_at TIMESTAMPTZ;
    CREATE INDEX IF NOT EXISTS idx_weather_forecast_runs_fetched_at
      ON weather_forecast_runs (fetched_at DESC);
    CREATE INDEX IF NOT EXISTS idx_weather_forecast_runs_coordinates
      ON weather_forecast_runs USING GIST (coordinates);
  `);
}

async function saveWeatherForecast(pool, forecast, risk, alertEmittedAt) {
  await pool.query(
    `INSERT INTO weather_forecast_runs (
       source, attribution, location_label, province_code, latitude, longitude, coordinates,
       forecast_at, fetched_at, current_weather, hourly_forecast, daily_forecast,
       risk_assessment, alert_emitted_at, raw_payload
     )
     VALUES (
       $1, $2, $3, $4, $5, $6,
       ST_SetSRID(ST_MakePoint($16::double precision, $15::double precision), 4326),
       $7, $8, $9, $10, $11, $12, $13, $14
     )`,
    [
      forecast.source,
      forecast.attribution,
      forecast.location.label,
      forecast.location.province_code,
      forecast.location.lat,
      forecast.location.lon,
      forecast.current.time,
      forecast.fetched_at,
      JSON.stringify(forecast.current),
      JSON.stringify(forecast.hourly),
      JSON.stringify(forecast.daily),
      JSON.stringify(risk),
      alertEmittedAt,
      JSON.stringify(forecast.raw_payload),
      forecast.location.lat,
      forecast.location.lon,
    ],
  );
}

async function loadLatestWeatherForecast(pool) {
  const result = await pool.query(`
    SELECT source, attribution, location_label, province_code,
           latitude::float AS latitude, longitude::float AS longitude,
           forecast_at, fetched_at, current_weather, hourly_forecast, daily_forecast,
           risk_assessment, alert_emitted_at
    FROM weather_forecast_runs
    ORDER BY fetched_at DESC
    LIMIT 1`);
  if (!result.rows.length) return null;

  const row = result.rows[0];
  return {
    weather: {
      source: row.source,
      attribution: row.attribution,
      location: {
        label: row.location_label,
        province_code: row.province_code,
        lat: row.latitude,
        lon: row.longitude,
      },
      current: row.current_weather,
      hourly: row.hourly_forecast,
      daily: row.daily_forecast,
      forecast_at: row.forecast_at,
      fetched_at: row.fetched_at,
      risk: row.risk_assessment,
    },
    alertState: {
      level: row.risk_assessment.level,
      emitted_at: row.alert_emitted_at ? new Date(row.alert_emitted_at).getTime() : null,
    },
  };
}

async function listWeatherForecasts(pool, limit) {
  const result = await pool.query(
    `SELECT source, attribution, location_label, forecast_at, fetched_at,
            current_weather, hourly_forecast, daily_forecast, risk_assessment
     FROM weather_forecast_runs ORDER BY fetched_at DESC LIMIT $1`,
    [limit],
  );
  return result.rows;
}

module.exports = {
  ensureWeatherSchema,
  listWeatherForecasts,
  loadLatestWeatherForecast,
  saveWeatherForecast,
};
