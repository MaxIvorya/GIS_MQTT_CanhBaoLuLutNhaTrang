'use strict';

const COLORS = { NORMAL: '#16a34a', WARNING: '#d97706', CRITICAL: '#dc2626', NO_DATA: '#6b7280' };
const LABELS = { NORMAL: 'Bình thường', WARNING: 'Cảnh báo', CRITICAL: 'Ngập nặng', NO_DATA: 'Chưa có dữ liệu' };
const WEATHER_LABELS = {
  NORMAL: 'Mưa dự báo bình thường',
  WARNING: 'Cảnh báo mưa',
  CRITICAL: 'Cảnh báo mưa lớn',
  NO_DATA: 'Chưa đủ dữ liệu mưa dự báo',
};
const RANK = { NO_DATA: -1, NORMAL: 0, WARNING: 1, CRITICAL: 2 };

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// --------------------------------------------------------------- Khởi tạo bản đồ
const map = L.map('map').setView([12.245, 109.19], 13);
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '&copy; OpenStreetMap contributors',
}).addTo(map);

const stationInfo = {};   // Mã trạm đến thông tin trạm
const readings = {};      // Mã trạm đến bản đo mới nhất
const markers = {};       // Mã trạm đến điểm đánh dấu trên bản đồ
const zoneLayers = {};    // Mã vùng đến lớp GeoJSON
const zoneInfo = {};
let zoneLevels = {};
let built = false;
let weatherMarker;
let currentWeather;
let currentWeatherStatus = { state: 'not_configured' };

const levelOf = (code) => (readings[code] ? readings[code].muc_canh_bao : 'NO_DATA');

function buildLayers(snapshot) {
  snapshot.zones.forEach((z) => {
    zoneInfo[z.ma_vung] = z;
    // GeoJSON dùng thứ tự [kinh độ, vĩ độ]; Leaflet tự chuyển sang [vĩ độ, kinh độ].
    const layer = L.geoJSON(z.geometry, { style: { color: COLORS.NO_DATA, weight: 2, fillOpacity: 0.15 } }).addTo(map);
    layer.bindPopup(() => `<b>${esc(z.ma_vung)}</b><br>${esc(z.ten_vung)}<br><small>${esc(z.mo_ta || '')}</small><br>Mức: <b>${LABELS[zoneLevels[z.ma_vung] || 'NO_DATA']}</b>`);
    zoneLayers[z.ma_vung] = layer;
  });

  snapshot.stations.forEach((s) => {
    stationInfo[s.ma_tram] = s;
    // Dịch vụ trả riêng vĩ độ và kinh độ nên truyền vào Leaflet theo thứ tự [vĩ độ, kinh độ].
    const m = L.circleMarker([s.lat, s.lng], { radius: 12, color: '#fff', weight: 2, fillColor: COLORS.NO_DATA, fillOpacity: 0.95 }).addTo(map);
    m.bindTooltip(s.ma_tram);
    m.bindPopup(() => popupHtml(s.ma_tram));
    markers[s.ma_tram] = m;
  });
  built = true;
}

function popupHtml(code) {
  const s = stationInfo[code];
  const r = readings[code];
  let h = `<b>${esc(s.ma_tram)} - ${esc(s.ten_tram)}</b><br><small>${esc(s.ten_khu_vuc || '')}</small><br>`;
  if (r) {
    h += `Mực nước: <b>${r.muc_nuoc_cm} cm</b><br>Lượng mưa: ${r.luong_mua_mm} mm<br>`
      + `Mức: <b style="color:${COLORS[r.muc_canh_bao]}">${LABELS[r.muc_canh_bao]}</b><br>`
      + `<small>${new Date(r.thoi_gian_do).toLocaleString('vi-VN')}</small>`;
  } else {
    h += 'Chưa có dữ liệu';
  }
  return h;
}

// --------------------------------------------------------------- Cập nhật giao diện
function render() {
  const filter = $('filter').value;
  const counts = { NORMAL: 0, WARNING: 0, CRITICAL: 0 };

  Object.keys(stationInfo).forEach((code) => {
    const lv = levelOf(code);
    if (counts[lv] !== undefined) counts[lv]++;
    const m = markers[code];
    m.setStyle({ fillColor: COLORS[lv] });
    const visible = filter === 'ALL' || filter === lv;
    if (visible && !map.hasLayer(m)) m.addTo(map);
    if (!visible && map.hasLayer(m)) map.removeLayer(m);
    if (m.isPopupOpen()) m.getPopup().setContent(popupHtml(code));
  });

  Object.keys(zoneLayers).forEach((zc) => {
    const c = COLORS[zoneLevels[zc] || 'NO_DATA'];
    zoneLayers[zc].setStyle({ color: c, fillColor: c, fillOpacity: zoneLevels[zc] === 'CRITICAL' ? 0.35 : 0.2 });
  });

  $('c-normal').textContent = counts.NORMAL;
  $('c-warning').textContent = counts.WARNING;
  $('c-critical').textContent = counts.CRITICAL;

  const sorted = (codes) => codes.sort((a, b) => RANK[levelOf(b)] - RANK[levelOf(a)] || a.localeCompare(b));
  const all = sorted(Object.keys(stationInfo));
  fillList($('alerts'), all.filter((c) => RANK[levelOf(c)] >= 1), 'Không có cảnh báo');
  fillList($('stations'), all.filter((c) => filter === 'ALL' || levelOf(c) === filter), 'Không có trạm phù hợp');
}

function fillList(ul, codes, emptyText) {
  ul.innerHTML = '';
  if (!codes.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = emptyText;
    ul.appendChild(li);
    return;
  }
  codes.forEach((code) => {
    const s = stationInfo[code];
    const r = readings[code];
    const li = document.createElement('li');
    li.className = levelOf(code);
    li.innerHTML = `<b>${esc(code)}</b> - ${esc(s.ten_tram)}<small>`
      + (r ? `${r.muc_nuoc_cm} cm · mưa ${r.luong_mua_mm} mm · ${LABELS[r.muc_canh_bao]}` : 'Chưa có dữ liệu') + '</small>';
    li.addEventListener('click', () => {
      map.flyTo([s.lat, s.lng], 15);
      if (markers[code]) markers[code].openPopup();
    });
    ul.appendChild(li);
  });
}

function setScenarioButtons(sc) {
  document.querySelectorAll('#scenario-btns button').forEach((b) => b.classList.toggle('active', b.dataset.s === sc));
}

function weatherPopupHtml(weather) {
  const c = weather.current || {};
  const condition = c.condition && (c.condition.vi || c.condition.en);
  return `<b>Dự báo thời tiết - ${esc(weather.location.label || 'Nha Trang')}</b><br>`
    + `${condition ? `${esc(condition)}<br>` : ''}`
    + `Nhiệt độ: ${c.temperature ?? '-'} °C<br>`
    + `Mưa hiện tại: ${c.precipitation_mm ?? '-'} mm<br>`
    + `Mức mưa dự báo: ${esc(WEATHER_LABELS[weather.risk.level] || weather.risk.level)}<br>`
    + `<small>Cập nhật: ${new Date(weather.fetched_at).toLocaleString('vi-VN')}</small>`;
}

function renderWeather(weather, status) {
  currentWeather = weather;
  currentWeatherStatus = status || currentWeatherStatus;
  const statusEl = $('weather-status');
  const currentEl = $('weather-current');
  const outlookEl = $('weather-outlook');
  const riskEl = $('weather-risk');
  const attributionEl = $('weather-attribution');
  const stateText = {
    ok: 'Đã cập nhật dự báo',
    loading: 'Đang cập nhật dự báo…',
    degraded: `API tạm lỗi (${currentWeatherStatus.error_code || 'không rõ lỗi'}); giữ dữ liệu gần nhất`,
    error: `Chưa lấy được dự báo (${currentWeatherStatus.error_code || 'không rõ lỗi'})`,
    not_configured: 'Chưa cấu hình API thời tiết',
  };
  const updatedAt = currentWeatherStatus.last_success_at
    ? ` · Lần lấy thành công: ${new Date(currentWeatherStatus.last_success_at).toLocaleString('vi-VN')}`
    : '';
  statusEl.textContent = `${stateText[currentWeatherStatus.state] || 'Trạng thái không xác định'}${updatedAt}`;

  if (!weather) {
    currentEl.textContent = 'Chưa có dữ liệu thời tiết.';
    outlookEl.textContent = '';
    riskEl.textContent = 'Chưa có đánh giá mưa dự báo.';
    riskEl.className = 'weather-risk NO_DATA';
    attributionEl.textContent = '';
    return;
  }

  const current = weather.current || {};
  const condition = current.condition && (current.condition.vi || current.condition.en);
  const details = [
    condition ? esc(condition) : null,
    current.temperature === null ? null : `${current.temperature} °C`,
    current.humidity === null ? null : `Độ ẩm ${current.humidity}%`,
    current.precipitation_mm === null ? null : `Mưa hiện tại ${current.precipitation_mm} mm`,
  ].filter(Boolean);
  currentEl.innerHTML = `${details.join(' · ') || 'Thiếu dữ liệu thời tiết hiện tại.'}<br>`
    + `<small>Dự báo tại ${esc(weather.location.label || 'Nha Trang')} · lấy lúc `
    + `${new Date(weather.fetched_at).toLocaleString('vi-VN')}</small>`;
  const dailyOutlook = (weather.daily || []).slice(0, 3).map((day) => {
    const conditionText = day.condition && (day.condition.vi || day.condition.en);
    const dayText = day.date ? new Date(`${day.date}T00:00:00`).toLocaleDateString('vi-VN') : 'Ngày chưa rõ';
    const rainText = day.precipitation_mm === null ? 'chưa có lượng mưa' : `${day.precipitation_mm} mm mưa`;
    return `<div>${esc(dayText)}: ${esc(rainText)}${conditionText ? ` · ${esc(conditionText)}` : ''}</div>`;
  });
  const hourlyOutlook = (weather.hourly || []).slice(0, 6).map((hour) => (
    `<span>${new Date(hour.time).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}: `
      + `${hour.precipitation_mm} mm</span>`
  ));
  outlookEl.innerHTML = `${dailyOutlook.join('')}${hourlyOutlook.length ? `<div>6 giờ tới: ${hourlyOutlook.join(' · ')}</div>` : ''}`;

  const risk = weather.risk || { level: 'NO_DATA', reason: 'Chưa có đánh giá.' };
  riskEl.className = `weather-risk ${esc(risk.level)}`;
  riskEl.innerHTML = `<b>${esc(WEATHER_LABELS[risk.level] || 'Chưa đủ dữ liệu dự báo')}</b><br>`
    + `${esc(risk.reason || '')}`;
  if (risk.precipitation_mm !== null && risk.precipitation_mm !== undefined) {
    riskEl.innerHTML += `<br>Lượng mưa ${risk.window_hours} giờ: ${risk.precipitation_mm} mm`;
  }

  const attribution = weather.attribution || 'Nguồn dữ liệu: APIBox';
  attributionEl.textContent = `${attribution} · Nguồn API: ${weather.source}`;

  if (weather.location && Number.isFinite(weather.location.lat) && Number.isFinite(weather.location.lon)) {
    const color = COLORS[risk.level] || COLORS.NO_DATA;
    if (!weatherMarker) {
      weatherMarker = L.circleMarker([weather.location.lat, weather.location.lon], {
        radius: 9, color: '#fff', weight: 2, fillColor: color, fillOpacity: 0.95,
      }).addTo(map);
      weatherMarker.bindTooltip('Dự báo thời tiết Nha Trang');
      weatherMarker.bindPopup(() => weatherPopupHtml(currentWeather));
    } else {
      weatherMarker.setLatLng([weather.location.lat, weather.location.lon]);
      weatherMarker.setStyle({ fillColor: color });
    }
  }
}

// --------------------------------------------------------------- Kết nối WebSocket
let ws;
function connect() {
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`);

  ws.onopen = () => { $('conn').textContent = 'Đã kết nối'; $('conn').className = 'pill on'; };
  ws.onclose = () => {
    $('conn').textContent = 'Mất kết nối - đang thử lại...';
    $('conn').className = 'pill off';
    setTimeout(connect, 2000);
  };
  ws.onerror = () => ws.close();

  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.type === 'snapshot') {
      if (!built) buildLayers(msg);
      Object.assign(readings, msg.readings);
      zoneLevels = msg.zoneLevels;
      setScenarioButtons(msg.scenario);
      render();
      renderWeather(msg.weather, msg.weatherStatus);
    } else if (msg.type === 'telemetry') {
      readings[msg.reading.ma_tram] = msg.reading;
      zoneLevels = msg.zoneLevels;
      const ms = Date.now() - new Date(msg.reading.thoi_gian_do).getTime();
      $('latency').textContent = `Độ trễ: ${Math.max(ms, 0)} ms`;
      render();
    } else if (msg.type === 'scenario') {
      setScenarioButtons(msg.scenario);
    } else if (msg.type === 'weather') {
      renderWeather(msg.weather, msg.status);
    } else if (msg.type === 'weather_status') {
      renderWeather(currentWeather, msg.status);
    } else if (msg.type === 'weather_alert') {
      const notice = $('weather-alert-notice');
      notice.hidden = false;
      notice.textContent = `${msg.alert.location}: ${msg.alert.reason}`;
    }
  };
}

document.querySelectorAll('#scenario-btns button').forEach((b) => {
  b.addEventListener('click', () => {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'scenario', scenario: b.dataset.s }));
  });
});
$('filter').addEventListener('change', render);

connect();
