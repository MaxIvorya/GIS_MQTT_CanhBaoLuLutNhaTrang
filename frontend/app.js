'use strict';

const COLORS = { NORMAL: '#16a34a', WARNING: '#d97706', CRITICAL: '#dc2626', NO_DATA: '#6b7280' };
const LABELS = { NORMAL: 'Bình thường', WARNING: 'Cảnh báo', CRITICAL: 'Ngập nặng', NO_DATA: 'Chưa có dữ liệu' };
const RANK = { NO_DATA: -1, NORMAL: 0, WARNING: 1, CRITICAL: 2 };

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// --------------------------------------------------------------- Bản đồ
const map = L.map('map').setView([12.245, 109.19], 13);
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '&copy; OpenStreetMap contributors',
}).addTo(map);

const stationInfo = {};   // ma_tram -> thông tin trạm
const readings = {};      // ma_tram -> bản đo mới nhất
const markers = {};       // ma_tram -> L.circleMarker
const zoneLayers = {};    // ma_vung -> L.geoJSON layer
const zoneInfo = {};
let zoneLevels = {};
let built = false;

const levelOf = (code) => (readings[code] ? readings[code].muc_canh_bao : 'NO_DATA');

function buildLayers(snapshot) {
  snapshot.zones.forEach((z) => {
    zoneInfo[z.ma_vung] = z;
    // GeoJSON luôn theo thứ tự [lng, lat]; L.geoJSON tự đảo sang [lat, lng] cho Leaflet.
    const layer = L.geoJSON(z.geometry, { style: { color: COLORS.NO_DATA, weight: 2, fillOpacity: 0.15 } }).addTo(map);
    layer.bindPopup(() => `<b>${esc(z.ma_vung)}</b><br>${esc(z.ten_vung)}<br><small>${esc(z.mo_ta || '')}</small><br>Mức: <b>${LABELS[zoneLevels[z.ma_vung] || 'NO_DATA']}</b>`);
    zoneLayers[z.ma_vung] = layer;
  });

  snapshot.stations.forEach((s) => {
    stationInfo[s.ma_tram] = s;
    // Tọa độ trạm từ backend là lat/lng riêng biệt nên truyền đúng thứ tự [lat, lng].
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

// --------------------------------------------------------------- WebSocket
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
    } else if (msg.type === 'telemetry') {
      readings[msg.reading.ma_tram] = msg.reading;
      zoneLevels = msg.zoneLevels;
      const ms = Date.now() - new Date(msg.reading.thoi_gian_do).getTime();
      $('latency').textContent = `Độ trễ: ${Math.max(ms, 0)} ms`;
      render();
    } else if (msg.type === 'scenario') {
      setScenarioButtons(msg.scenario);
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
