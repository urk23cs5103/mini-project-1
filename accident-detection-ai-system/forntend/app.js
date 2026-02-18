/* ═══════════════════════════════════════════════════════
   SafeRoute AI — app.js
   IEEE Final Year Project
   Connects to Flask backend at http://localhost:5000
═══════════════════════════════════════════════════════ */

const API = 'http://localhost:5000';

/* ── STATE ── */
let map, userMarker, hotspotMarkers = [];
let trackingInterval = null;
let isTracking       = false;
let predictionCount  = 0;
let currentLat       = null;
let currentLng       = null;

/* ════════════════════════════════════════════════════
   INIT
════════════════════════════════════════════════════ */
document.addEventListener('DOMContentLoaded', () => {
  initMap();
  loadHotspots();
  detectGPS();
});

/* ════════════════════════════════════════════════════
   MAP INIT  (Leaflet)
════════════════════════════════════════════════════ */
function initMap() {
  map = L.map('map', { zoomControl: true, attributionControl: false }).setView([20.5937, 78.9629], 5);

  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 18
  }).addTo(map);

  // Click on map → analyse that point
  map.on('click', e => {
    currentLat = e.latlng.lat;
    currentLng = e.latlng.lng;
    placeUserPin(currentLat, currentLng);
    runRiskByCoords(currentLat, currentLng);
  });
}

/* ════════════════════════════════════════════════════
   LOAD ALL HOTSPOTS FROM BACKEND
════════════════════════════════════════════════════ */
async function loadHotspots() {
  try {
    const res  = await fetch(`${API}/api/accident-data`);
    const data = await res.json();

    if (!data.success) return;

    document.getElementById('totalHotspots').textContent = data.count || data.hotspots.length;

    // Clear old markers
    hotspotMarkers.forEach(m => m.remove());
    hotspotMarkers = [];

    data.hotspots.forEach(h => {
      const color = severityColor(h.severity);
      const marker = L.circleMarker([h.lat, h.lng], {
        radius:      severityRadius(h.severity),
        fillColor:   color,
        color:       color,
        weight:      1.5,
        opacity:     0.9,
        fillOpacity: 0.35,
      }).addTo(map);

      marker.bindPopup(buildPopup(h));
      hotspotMarkers.push(marker);
    });

    renderZonesGrid(data.hotspots);

  } catch (err) {
    document.getElementById('zonesGrid').innerHTML =
      `<div class="error-msg">⚠️ Could not connect to backend. Make sure Flask is running on port 5000.</div>`;
  }
}

/* ════════════════════════════════════════════════════
   SEARCH BY PLACE NAME  (main user input flow)
════════════════════════════════════════════════════ */
async function searchByPlace() {
  const place   = document.getElementById('placeInput').value.trim();
  const weather = parseInt(document.getElementById('weatherSelect').value) || 0;
  const traffic = parseInt(document.getElementById('trafficInput').value)  || 50;

  if (!place) {
    showBannerError('Please enter a place name — e.g. "Coimbatore", "Avinashi Road", "Silk Board Bengaluru"');
    return;
  }

  const btn = document.getElementById('searchBtn');
  btn.disabled    = true;
  btn.textContent = '⏳ Analysing...';
  showBannerLoading(place);

  try {
    const res = await fetch(`${API}/api/search`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ place, weather, traffic_density: traffic })
    });

    // Check if server replied at all
    if (!res.ok) {
      showBannerError(`Server error ${res.status} — make sure Flask is running on port 5000`);
      return;
    }

    const data = await res.json();

    if (!data.success) {
      showBannerError(
        `Could not find "${place}". Try adding the city — e.g. "Avinashi Road Coimbatore" or just "Coimbatore". ` +
        (data.hint || '')
      );
      return;
    }

    // Pan map to result
    const { lat, lng } = data.coordinates;
    currentLat = lat; currentLng = lng;
    map.setView([lat, lng], 12);
    placeUserPin(lat, lng, `📍 ${data.searched_place}`);

    // Update all UI panels
    updateRiskUI(data);
    updateAlertBanner(data);
    updateRecommendations(data.recommendations);
    updateNearbyHotspots(data.nearby_hotspots);
    updateLocationDisplay(data);

    predictionCount++;
    document.getElementById('totalPredictions').textContent = predictionCount;
    document.getElementById('lastUpdated').textContent      = data.context.time;
    document.getElementById('aiStatusText').textContent     = 'AI Model Active';

  } catch (err) {
    showBannerError('Cannot connect to Flask backend. Run:  python app.py  — then refresh this page.');
    console.error('SafeRoute fetch error:', err);
  } finally {
    btn.disabled    = false;
    btn.textContent = '🔍 Analyse Risk';
  }
}

function showBannerLoading(place) {
  const banner = document.getElementById('alertBanner');
  banner.className = 'alert-banner';
  banner.innerHTML = `
    <div class="alert-content">
      <div class="alert-icon">⏳</div>
      <div class="alert-text">
        <div class="alert-title">Analysing "${place}"...</div>
        <div class="alert-message">Fetching hotspot data and calculating risk score</div>
      </div>
    </div>`;
}

function showBannerError(msg) {
  const banner = document.getElementById('alertBanner');
  banner.className = 'alert-banner high';
  banner.innerHTML = `
    <div class="alert-content">
      <div class="alert-icon">⚠️</div>
      <div class="alert-text">
        <div class="alert-title">Search Error</div>
        <div class="alert-message">${msg}</div>
      </div>
    </div>`;
}

/* ════════════════════════════════════════════════════
   GPS DETECTION
════════════════════════════════════════════════════ */
function detectGPS() {
  if (!navigator.geolocation) {
    setLocationDisplay('GPS not supported by browser');
    return;
  }

  setLocationDisplay('Detecting GPS...');

  navigator.geolocation.getCurrentPosition(
    pos => {
      currentLat = pos.coords.latitude;
      currentLng = pos.coords.longitude;
      placeUserPin(currentLat, currentLng);
      map.setView([currentLat, currentLng], 11);
      runRiskByCoords(currentLat, currentLng);
    },
    err => {
      setLocationDisplay('GPS unavailable — use the search box above');
    },
    { timeout: 8000, maximumAge: 60000 }
  );
}

function updateLocation() { detectGPS(); }

/* ════════════════════════════════════════════════════
   REAL-TIME GPS TRACKING
════════════════════════════════════════════════════ */
function toggleRealTimeTracking() {
  const btn  = document.getElementById('trackingText');

  if (isTracking) {
    clearInterval(trackingInterval);
    trackingInterval = null;
    isTracking       = false;
    btn.textContent  = '▶️ Start Real-Time Tracking';
    btn.closest('button').classList.remove('active');
  } else {
    isTracking      = true;
    btn.textContent = '⏹ Stop Tracking';
    btn.closest('button').classList.add('active');

    // Immediately run, then every 20 seconds
    if (currentLat) runRiskByCoords(currentLat, currentLng);
    trackingInterval = setInterval(() => {
      navigator.geolocation.getCurrentPosition(pos => {
        currentLat = pos.coords.latitude;
        currentLng = pos.coords.longitude;
        placeUserPin(currentLat, currentLng);
        runRiskByCoords(currentLat, currentLng);
      });
    }, 20000);
  }
}

/* ════════════════════════════════════════════════════
   RISK PREDICTION BY COORDINATES  (used by GPS & map click)
════════════════════════════════════════════════════ */
async function runRiskByCoords(lat, lng) {
  const weather = parseInt(document.getElementById('weatherSelect')?.value) || 0;
  const traffic = parseInt(document.getElementById('trafficInput')?.value)  || 50;

  try {
    const res  = await fetch(`${API}/api/predict-risk`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ latitude: lat, longitude: lng, weather, traffic_density: traffic })
    });
    const data = await res.json();
    if (!data.success) return;

    updateRiskUI(data);
    updateAlertBanner(data);
    updateRecommendations(data.recommendations);

    predictionCount++;
    document.getElementById('totalPredictions').textContent = predictionCount;
    document.getElementById('lastUpdated').textContent      = data.context?.time || new Date().toLocaleTimeString();

  } catch (_) { /* silent — GPS tracking shouldn't pop alerts */ }
}

/* ════════════════════════════════════════════════════
   UI UPDATERS
════════════════════════════════════════════════════ */
function updateRiskUI(data) {
  const score = data.risk_score;
  const level = data.risk_level;

  // Score number
  const scoreEl = document.getElementById('aiRiskScore');
  scoreEl.textContent = `${score}/100`;
  scoreEl.className   = `risk-score ${level}`;

  // Meter
  const fill = document.getElementById('riskFill');
  fill.style.width = `${score}%`;
  fill.className   = `risk-fill ${level}`;

  // Level label
  const lvlEl = document.getElementById('riskLevel');
  lvlEl.textContent = level.toUpperCase();
  lvlEl.className   = `risk-level ${level}`;

  // Nearest danger
  const nearestName = data.nearest_hotspot?.name || data.nearest_hotspot || 'Unknown';
  const nearestDist = data.nearest_hotspot?.distance_km || data.distance_to_hotspot_km || '?';
  document.getElementById('nearestDanger').textContent = `${nearestName} (${nearestDist} km)`;

  // Danger count  (count hotspots within 10km from nearby list)
  const nearby = data.nearby_hotspots || [];
  const within10 = nearby.filter(h => h.distance_km <= 10).length;
  document.getElementById('dangerCount').textContent = within10 || nearby.length;

  // ML confidence
  const conf = data.ml_confidence ? Math.round(data.ml_confidence * 100) : 0;
  document.getElementById('confidenceValue').textContent = `${conf}%`;
  document.getElementById('confidenceFill').style.width  = `${conf}%`;
  document.getElementById('modelAccuracy').textContent   = `Accuracy: ${conf}%`;
  document.getElementById('lastPrediction').textContent  = `Last: just now`;
}

function updateAlertBanner(data) {
  const banner = document.getElementById('alertBanner');
  const level  = data.risk_level;
  const score  = data.risk_score;

  const icons = { critical: '🚨', high: '⚡', moderate: '⚠️', safe: '✅' };
  const titles = {
    critical: `CRITICAL DANGER — Risk Score ${score}/100`,
    high:     `HIGH RISK — Risk Score ${score}/100`,
    moderate: `MODERATE RISK — Risk Score ${score}/100`,
    safe:     `SAFE ZONE — Risk Score ${score}/100`,
  };
  const msgs = {
    critical: `⛔ Severe accident history. Consider an alternate route.`,
    high:     `⚠️ High accident history. Reduce speed and stay alert.`,
    moderate: `🔶 Some accident risk. Drive defensively.`,
    safe:     `AI Analysis: Low accident risk in this area.`,
  };

  banner.className   = `alert-banner ${level}`;
  banner.innerHTML   = `
    <div class="alert-content">
      <div class="alert-icon">${icons[level]}</div>
      <div class="alert-text">
        <div class="alert-title">${titles[level]}</div>
        <div class="alert-message">${msgs[level]}</div>
      </div>
    </div>`;
}

function updateRecommendations(recs) {
  if (!recs || !recs.length) return;
  const grid = document.getElementById('recommendationsGrid');
  grid.innerHTML = recs.map((r, i) => {
    const parts = r.split(' ');
    const icon  = parts[0];
    const text  = parts.slice(1).join(' ');
    return `
      <div class="recommendation-card" style="animation-delay:${i * 0.06}s">
        <div class="recommendation-icon">${icon}</div>
        <div class="recommendation-text">${text}</div>
      </div>`;
  }).join('');
}

function updateNearbyHotspots(hotspots) {
  if (!hotspots || !hotspots.length) return;

  // Inject a "Nearby Hotspots" card below the recommendations if not already there
  let nearbySection = document.getElementById('nearbySection');
  if (!nearbySection) {
    nearbySection = document.createElement('div');
    nearbySection.id        = 'nearbySection';
    nearbySection.className = 'card section-gap';
    nearbySection.innerHTML = `
      <div class="card-header">
        <h2>📌 Nearby Accident Hotspots</h2>
        <span style="font-family:var(--font-m);font-size:0.65rem;color:var(--muted)">Closest first</span>
      </div>
      <div class="nearby-list" id="nearbyList"></div>`;
    // Insert before zones grid card
    const zonesCard = document.querySelector('#zonesGrid').parentElement;
    zonesCard.parentElement.insertBefore(nearbySection, zonesCard);
  }

  const list = document.getElementById('nearbyList');
  list.innerHTML = hotspots.map((h, i) => `
    <div class="nearby-item" style="animation-delay:${i * 0.05}s"
         onclick="flyToHotspot(${h.coordinates?.lat || 0}, ${h.coordinates?.lng || 0})">
      <div class="nearby-rank">#${i+1}</div>
      <div class="nearby-sev ${h.severity}"></div>
      <div class="nearby-info">
        <div class="nearby-name">${h.name}</div>
        <div class="nearby-meta">
          ${h.accidents_recorded} accidents · ${h.road_type?.replace('_',' ')} ·
          Risk: ${h.risk_score}/100
        </div>
      </div>
      <div class="nearby-dist">${h.distance_km} km</div>
    </div>`).join('');
}

function updateLocationDisplay(data) {
  const { lat, lng } = data.coordinates;
  const locType = data.location_type || 'unknown';
  const locTypeColor = locType === 'city' ? 'var(--blue)' : locType === 'rural/village' ? 'var(--moderate)' : 'var(--safe)';
  document.getElementById('currentLocation').innerHTML = `
    <div class="loc-row"><span class="loc-key">Searched</span>  <span class="loc-val">${data.searched_place}</span></div>
    <div class="loc-row"><span class="loc-key">Found</span>     <span class="loc-val">${data.geocoded_address || '—'}</span></div>
    <div class="loc-row"><span class="loc-key">Type</span>      <span class="loc-val" style="color:${locTypeColor}">${locType.toUpperCase()}</span></div>
    <div class="loc-row"><span class="loc-key">City Zone</span> <span class="loc-val">${data.city_detected?.toUpperCase() || 'RURAL / NOT IN DB'}</span></div>
    <div class="loc-row"><span class="loc-key">Lat</span>       <span class="loc-val">${lat.toFixed(5)}</span></div>
    <div class="loc-row"><span class="loc-key">Lng</span>       <span class="loc-val">${lng.toFixed(5)}</span></div>`;
}

function setLocationDisplay(msg) {
  document.getElementById('currentLocation').innerHTML =
    `<div style="color:var(--muted);font-family:var(--font-m);font-size:0.8rem;padding:0.5rem 0">${msg}</div>`;
}

/* ════════════════════════════════════════════════════
   ZONES DATABASE GRID
════════════════════════════════════════════════════ */
function renderZonesGrid(hotspots) {
  const grid = document.getElementById('zonesGrid');
  grid.innerHTML = hotspots.map(h => `
    <div class="zone-card ${h.severity}" onclick="flyToHotspot(${h.lat},${h.lng})">
      <div class="zone-header">
        <div class="zone-name">${h.name}</div>
        <div class="zone-badge ${h.severity}">${h.severity}</div>
      </div>
      <div class="zone-stats">
        <span>🚗 ${h.accidents} accidents</span>
        <span>⚡ Risk: ${h.risk_score}/100</span>
      </div>
      <div class="zone-city">📍 ${h.city?.toUpperCase()}</div>
    </div>`).join('');
}

/* ════════════════════════════════════════════════════
   MAP HELPERS
════════════════════════════════════════════════════ */
function placeUserPin(lat, lng, title = '📍 Your Location') {
  if (userMarker) userMarker.remove();
  userMarker = L.marker([lat, lng], {
    icon: L.divIcon({
      className: '',
      html: `<div style="
        background:#3b82f6;
        width:14px;height:14px;
        border-radius:50%;
        border:3px solid #fff;
        box-shadow:0 0 0 3px rgba(59,130,246,0.4),0 0 16px rgba(59,130,246,0.6);
      "></div>`,
      iconSize: [14,14],
      iconAnchor: [7,7],
    })
  }).addTo(map).bindPopup(`<b>${title}</b><br><small style="color:#6b7d8f">${lat.toFixed(5)}, ${lng.toFixed(5)}</small>`);
}

function flyToHotspot(lat, lng) {
  map.flyTo([lat, lng], 14, { duration: 1.2 });
}

function buildPopup(h) {
  const color = severityColor(h.severity);
  return `
    <div class="popup-name" style="color:${color}">${h.name}</div>
    <div class="popup-row"><span>City</span>      <span>${h.city?.toUpperCase()}</span></div>
    <div class="popup-row"><span>Severity</span>  <span style="color:${color}">${h.severity.toUpperCase()}</span></div>
    <div class="popup-row"><span>Accidents</span> <span>${h.accidents}</span></div>
    <div class="popup-row"><span>Risk Score</span><span>${h.risk_score}/100</span></div>
    <div class="popup-row"><span>Road Type</span> <span>${(h.road_type||'').replace(/_/g,' ')}</span></div>
    ${h.factors ? `<div class="popup-row"><span>Factors</span><span style="max-width:160px;text-align:right">${h.factors.slice(0,2).join(', ')}</span></div>` : ''}`;
}

function severityColor(s) {
  return { critical:'#ff3b3b', high:'#ff8c00', moderate:'#f0c000', safe:'#00c97a' }[s] || '#6b7d8f';
}

function severityRadius(s) {
  return { critical:14, high:11, moderate:8, safe:6 }[s] || 7;
}