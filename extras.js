// Extra features: stage & PHI banners, input memory, trend chart, drip advisor,
// harvest log + yield chart, auto BC ratio, field diary, map, report & JSON backup
const el = id => document.getElementById(id);
const fmt = n => Math.round(n).toLocaleString('en-IN');
const todayISO = () => new Date().toISOString().slice(0, 10);

// --- 0. Remember all inputs across visits ---
const PERSIST_IDS = [
  'top', 'bot', 'thr', 'lat', 'lon', 'sow', 'area', 'emitters', 'flow', 'wet',
  'cost_seeds', 'cost_manure', 'cost_fert', 'cost_prot', 'cost_drip', 'cost_trellis', 'cost_drone', 'cost_other'
];

function loadSavedInputs() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem('canopySettings') || '{}'); } catch (e) {}
  PERSIST_IDS.forEach(id => {
    if (saved[id] !== undefined && el(id)) el(id).value = saved[id];
  });
  if (el('topVal')) el('topVal').textContent = el('top').value;
  if (el('botVal')) el('botVal').textContent = el('bot').value;
  if (el('thrVal')) el('thrVal').textContent = (+el('thr').value / 100).toFixed(2);
  if (el('wetVal')) el('wetVal').textContent = (+el('wet').value / 100).toFixed(2);
}

function saveInputs() {
  const saved = {};
  PERSIST_IDS.forEach(id => { if (el(id)) saved[id] = el(id).value; });
  try { localStorage.setItem('canopySettings', JSON.stringify(saved)); } catch (e) {}
}

PERSIST_IDS.forEach(id => {
  if (!el(id)) return;
  el(id).addEventListener('input', () => {
    saveInputs();
    if (id === 'sow') updateStageBanner();
  });
});

// --- Crop stage & PHI safety banners ---
function stageInfo(das) {
  if (das < 0) return { stage: 'Pre-sowing', kc: 0 };
  if (das < 20) return { stage: 'Initial / Seedling', kc: 0.60 };
  if (das < 50) return { stage: 'Vine Development', kc: 0.60 + (das - 20) / 30 * 0.40 };
  if (das < 90) return { stage: 'Flowering & Fruit Set (Mid-season)', kc: 1.00 };
  return { stage: 'Late Harvest / Senescence', kc: 0.75 };
}

function kc(das) {
  return stageInfo(das).kc;
}

function updateStageBanner() {
  const b = el('stageBanner');
  if (!b || !el('sow')) return;
  const sow = new Date(el('sow').value + 'T00:00:00');
  const now = new Date(todayISO() + 'T00:00:00');
  const das = Math.round((now - sow) / 86400000);
  if (isNaN(das)) {
    b.textContent = 'Set your sowing date in Section 5 to track crop stage and Kc.';
    return;
  }
  if (das < 0) {
    const daysLeft = Math.abs(das);
    b.textContent = `Planned sowing: ${el('sow').value} — ${daysLeft} day${daysLeft === 1 ? '' : 's'} remaining until sowing.`;
  } else {
    const info = stageInfo(das);
    b.textContent = `Day ${das} after sowing (DAS)  |  Stage: ${info.stage}  |  Kc: ${info.kc.toFixed(2)}`;
  }
}

// --- 4. Trend chart from weekly log ---
let trend = null;
function drawTrend() {
  if (typeof Chart === 'undefined' || !el('trend')) return;
  let rows = [];
  try { rows = JSON.parse(localStorage.getItem('canopyLog') || '[]'); } catch (e) {}
  if (trend) trend.destroy();
  trend = new Chart(el('trend'), {
    type: 'line',
    data: {
      labels: rows.map(r => r.date + (r.label ? ' ' + r.label : '')),
      datasets: [
        { label: 'Canopy cover %', data: rows.map(r => +r.cover), borderColor: '#8fcf6b' },
        { label: 'Green %', data: rows.map(r => +r.green), borderColor: '#4aa3df' },
        { label: 'Yellowing %', data: rows.map(r => +r.yellow), borderColor: '#ff9f43' }
      ]
    },
    options: { scales: { y: { min: 0, max: 100 } }, plugins: { legend: { labels: { color: '#f2f5ee' } } } }
  });
}
window.drawTrend = drawTrend;
['saveBtn', 'clearBtn'].forEach(id => el(id)?.addEventListener('click', () => setTimeout(drawTrend, 0)));

// --- 5. Weather & drip run-time advisor ---
el('wet').oninput = () => {
  el('wetVal').textContent = (el('wet').value / 100).toFixed(2);
  saveInputs();
};

el('wxBtn').onclick = async () => {
  const url = 'https://api.open-meteo.com/v1/forecast?latitude=' + el('lat').value + '&longitude=' + el('lon').value +
    '&daily=et0_fao_evapotranspiration,precipitation_sum,temperature_2m_max,temperature_2m_min,relative_humidity_2m_mean' +
    '&timezone=Asia%2FKolkata&forecast_days=7';
  el('wx').innerHTML = '<tr><td>Loading...</td></tr>';
  el('wxSummary').textContent = '';
  try {
    const d = (await (await fetch(url)).json()).daily;
    const area = +el('area').value;
    const wet = el('wet').value / 100;
    const sow = new Date(el('sow').value + 'T00:00:00');
    const emitters = Math.max(1, +el('emitters').value || 1);
    const flow = Math.max(0.1, +el('flow').value || 1);
    const lphTotal = emitters * flow;

    let html = '<tr><th>Date</th><th>Tmax/min</th><th>RH</th><th>Rain</th><th>ET0</th><th>Kc</th><th>Water L</th><th>Drip time</th></tr>';
    let humidDays = 0;
    let heavyRainDays = 0;
    let weeklyLitres = 0;

    d.time.forEach((t, i) => {
      const das = Math.round((new Date(t + 'T00:00:00') - sow) / 86400000);
      const k = kc(das);
      const rain = d.precipitation_sum[i];
      const et0 = d.et0_fao_evapotranspiration[i];
      const useful = rain > 5 ? rain * 0.8 : 0;
      const litres = k ? Math.max(0, et0 * k - useful) * area * wet : null;
      const hum = d.relative_humidity_2m_mean ? d.relative_humidity_2m_mean[i] : null;
      if (hum !== null && hum >= 80) humidDays++;
      if (rain >= 20) heavyRainDays++;
      if (litres !== null) weeklyLitres += litres;

      let runStr = 'pre-sowing';
      if (litres !== null) {
        const mins = Math.round((litres / lphTotal) * 60);
        const hrs = Math.floor(mins / 60);
        const rem = mins % 60;
        runStr = mins <= 0 ? '0 min (rain)' : (hrs ? `${hrs}h ${rem}m` : `${rem} min`);
      }

      html += `<tr>
        <td>${t.slice(5)}</td>
        <td>${Math.round(d.temperature_2m_max[i])}/${Math.round(d.temperature_2m_min[i])}</td>
        <td>${hum === null ? '-' : Math.round(hum) + '%'}</td>
        <td>${rain} mm</td>
        <td>${et0}</td>
        <td>${k ? k.toFixed(2) : '-'}</td>
        <td>${litres === null ? '-' : fmt(litres)}</td>
        <td><b>${runStr}</b></td>
      </tr>`;
    });

    el('wx').innerHTML = html;
    el('wxSummary').textContent = `7-day total irrigation need: ${fmt(weeklyLitres)} L (system output: ${fmt(lphTotal)} L/hr).`;
    const warnings = [];
    if (heavyRainDays > 0) warnings.push(`Heavy rain alert (${heavyRainDays} day${heavyRainDays > 1 ? 's' : ''} >= 20 mm): skip drip and check field drainage.`);
    if (humidDays >= 2) warnings.push('Humid days ahead: scout leaves for downy and powdery mildew (2+ days >= 80% RH).');
    el('risk').textContent = warnings.length ? warnings.join(' ') : 'No heavy rain or prolonged humid spell forecast.';
    el('risk').className = warnings.length ? 'warn' : 'note';
  } catch (e) {
    el('wx').innerHTML = '<tr><td>Could not load weather. Check your internet connection.</td></tr>';
  }
};

// --- 6 & 7. Harvest log + Yield chart + Auto-fill BC ratio ---
let yieldChart = null;
function getHarvests() {
  try { return JSON.parse(localStorage.getItem('canopyHarvests') || '[]'); } catch (e) { return []; }
}
function saveHarvests(list) {
  try { localStorage.setItem('canopyHarvests', JSON.stringify(list)); } catch (e) {}
  renderHarvests();
}

function renderHarvests() {
  const list = getHarvests();
  if (el('hDate') && !el('hDate').value) el('hDate').value = todayISO();

  let cKg = 0, cRev = 0, gKg = 0, gRev = 0, oRev = 0;
  list.forEach(h => {
    const rev = (+h.kg || 0) * (+h.price || 0);
    if (h.crop === 'cucumber') { cKg += +h.kg; cRev += rev; }
    else if (h.crop === 'greens') { gKg += +h.kg; gRev += rev; }
    else { oRev += rev; }
  });

  if (el('hTable')) {
    el('hTable').innerHTML = list.length
      ? '<tr><th>Date</th><th>Crop</th><th>Kg</th><th>Rs/kg</th><th>Total</th><th></th></tr>' +
        list.map((h, i) => `<tr>
          <td>${h.date}</td><td>${h.crop}</td><td>${h.kg}</td><td>${h.price}</td><td>Rs ${fmt(h.kg * h.price)}</td>
          <td><button class="del-btn" data-hdel="${i}">✕</button></td>
        </tr>`).join('')
      : '<tr><td>No pickings recorded yet.</td></tr>';

    el('hTable').querySelectorAll('[data-hdel]').forEach(btn => {
      btn.onclick = () => saveHarvests(getHarvests().filter((_, idx) => idx !== +btn.dataset.hdel));
    });
  }

  // Auto-fill Section 7 income fields
  el('ckg').value = cKg.toFixed(1);
  el('cpr').value = cKg > 0 ? (cRev / cKg).toFixed(1) : 25;
  el('gkg').value = gKg.toFixed(1);
  el('gpr').value = gKg > 0 ? (gRev / gKg).toFixed(1) : 25;
  el('oth').value = Math.round(oRev);
  calc();

  // Cumulative yield chart
  if (typeof Chart !== 'undefined' && el('yieldChart')) {
    if (yieldChart) yieldChart.destroy();
    let cumC = 0, cumG = 0;
    const sorted = [...list].sort((a, b) => a.date.localeCompare(b.date));
    yieldChart = new Chart(el('yieldChart'), {
      type: 'bar',
      data: {
        labels: sorted.map(r => r.date),
        datasets: [
          { label: 'Cumulative Cucumber (kg)', data: sorted.map(r => (cumC += r.crop === 'cucumber' ? +r.kg : 0)), backgroundColor: '#8fcf6b' },
          { label: 'Cumulative Greens (kg)', data: sorted.map(r => (cumG += r.crop === 'greens' ? +r.kg : 0)), backgroundColor: '#4aa3df' }
        ]
      },
      options: { plugins: { legend: { labels: { color: '#f2f5ee' } } } }
    });
  }
}

el('addHarvestBtn')?.addEventListener('click', () => {
  const kg = +el('hKg').value;
  if (!kg || kg <= 0) return;
  const list = getHarvests();
  list.push({
    date: el('hDate').value || todayISO(),
    crop: el('hCrop').value,
    kg,
    price: +el('hPrice').value || 0
  });
  el('hKg').value = '';
  saveHarvests(list);
});

function calc() {
  const cost = [...document.querySelectorAll('.cost')].reduce((s, i) => s + (+i.value || 0), 0);
  const ret = (+el('ckg').value) * (+el('cpr').value) + (+el('gkg').value) * (+el('gpr').value) + (+el('oth').value || 0);
  el('tc').textContent = 'Rs ' + fmt(cost);
  el('gr').textContent = 'Rs ' + fmt(ret);
  el('np').textContent = 'Rs ' + fmt(ret - cost);
  el('bc').textContent = cost ? (ret / cost).toFixed(2) : '-';
}
document.querySelectorAll('.cost').forEach(i => i.addEventListener('input', calc));

// --- 8. Field diary & PHI harvest warning ---
function getDiary() {
  try { return JSON.parse(localStorage.getItem('canopyDiary') || '[]'); } catch (e) { return []; }
}
function saveDiary(list) {
  try { localStorage.setItem('canopyDiary', JSON.stringify(list)); } catch (e) {}
  renderDiary();
}

function renderDiary() {
  const list = getDiary();
  if (el('dDate') && !el('dDate').value) el('dDate').value = todayISO();

  let latestSafeDate = '';
  let activeProduct = '';
  const today = todayISO();

  list.forEach(item => {
    const phi = +item.phi || 0;
    if (phi > 0 && item.date) {
      const d = new Date(item.date + 'T00:00:00');
      d.setDate(d.getDate() + phi);
      const safeISO = d.toISOString().slice(0, 10);
      if (safeISO > today && safeISO > latestSafeDate) {
        latestSafeDate = safeISO;
        activeProduct = item.note || item.type;
      }
    }
  });

  const phiBanner = el('phiBanner');
  if (phiBanner) {
    if (latestSafeDate) {
      phiBanner.hidden = false;
      phiBanner.textContent = `DO NOT HARVEST BEFORE ${latestSafeDate} (waiting period active for ${activeProduct}).`;
    } else {
      phiBanner.hidden = true;
    }
  }

  if (el('dTable')) {
    el('dTable').innerHTML = list.length
      ? '<tr><th>Date</th><th>Activity</th><th>Details</th><th>PHI</th><th></th></tr>' +
        list.map((d, i) => `<tr>
          <td>${d.date}</td><td>${d.type}</td><td>${String(d.note || '').replace(/</g, '&lt;')}</td>
          <td>${d.phi > 0 ? d.phi + ' d' : '-'}</td>
          <td><button class="del-btn" data-ddel="${i}">✕</button></td>
        </tr>`).join('')
      : '<tr><td>No field work recorded yet.</td></tr>';

    el('dTable').querySelectorAll('[data-ddel]').forEach(btn => {
      btn.onclick = () => saveDiary(getDiary().filter((_, idx) => idx !== +btn.dataset.ddel));
    });
  }
}

el('addDiaryBtn')?.addEventListener('click', () => {
  const list = getDiary();
  list.push({
    date: el('dDate').value || todayISO(),
    type: el('dType').value,
    note: el('dNote').value.trim(),
    phi: Math.max(0, +el('dPhi').value || 0)
  });
  el('dNote').value = '';
  el('dPhi').value = '0';
  saveDiary(list);
});

// --- 9. Plot location map ---
if (typeof L !== 'undefined' && el('map')) {
  let pos = [12.97, 79.14];
  try { pos = JSON.parse(localStorage.getItem('plotPos')) || pos; } catch (e) {}
  const map = L.map('map').setView(pos, 15);
  const satellite = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 19, attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics'
  }).addTo(map);
  const street = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '&copy; OpenStreetMap contributors'
  });
  L.control.layers({ 'Satellite': satellite, 'Street': street }).addTo(map);
  const marker = L.marker(pos).addTo(map);

  map.on('click', e => {
    marker.setLatLng(e.latlng);
    try { localStorage.setItem('plotPos', JSON.stringify([e.latlng.lat, e.latlng.lng])); } catch (x) {}
  });

  el('locBtn').onclick = () => {
    if (!navigator.geolocation) { alert('This browser cannot give your location.'); return; }
    navigator.geolocation.getCurrentPosition(p => {
      const ll = [p.coords.latitude, p.coords.longitude];
      marker.setLatLng(ll);
      map.setView(ll, 18);
      el('lat').value = ll[0].toFixed(4);
      el('lon').value = ll[1].toFixed(4);
      saveInputs();
      try { localStorage.setItem('plotPos', JSON.stringify(ll)); } catch (x) {}
    }, () => alert('Could not get your location. Allow location permission on an https link.'),
    { enableHighAccuracy: true, timeout: 15000 });
  };
}

// --- 10. Print report & JSON backup / restore ---
el('printBtn')?.addEventListener('click', () => window.print());

el('backupBtn')?.addEventListener('click', () => {
  const payload = {
    version: 2,
    exportedAt: new Date().toISOString(),
    canopySettings: JSON.parse(localStorage.getItem('canopySettings') || '{}'),
    canopyLog: JSON.parse(localStorage.getItem('canopyLog') || '[]'),
    canopyThumbs: JSON.parse(localStorage.getItem('canopyThumbs') || '{}'),
    canopyHarvests: JSON.parse(localStorage.getItem('canopyHarvests') || '[]'),
    canopyDiary: JSON.parse(localStorage.getItem('canopyDiary') || '[]'),
    plotPos: JSON.parse(localStorage.getItem('plotPos') || '[12.97, 79.14]')
  };
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
  a.download = `canopy-backup-${todayISO()}.json`;
  a.click();
});

el('restoreBtn')?.addEventListener('click', () => el('restoreFile').click());
el('restoreFile')?.addEventListener('change', e => {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = ev => {
    try {
      const data = JSON.parse(ev.target.result);
      if (data.canopySettings) localStorage.setItem('canopySettings', JSON.stringify(data.canopySettings));
      if (data.canopyLog) localStorage.setItem('canopyLog', JSON.stringify(data.canopyLog));
      if (data.canopyThumbs) localStorage.setItem('canopyThumbs', JSON.stringify(data.canopyThumbs));
      if (data.canopyHarvests) localStorage.setItem('canopyHarvests', JSON.stringify(data.canopyHarvests));
      if (data.canopyDiary) localStorage.setItem('canopyDiary', JSON.stringify(data.canopyDiary));
      if (data.plotPos) localStorage.setItem('plotPos', JSON.stringify(data.plotPos));
      loadSavedInputs();
      updateStageBanner();
      renderHarvests();
      renderDiary();
      if (typeof window.refreshAllUI === 'function') window.refreshAllUI();
      alert('Backup restored successfully.');
    } catch (err) {
      alert('Invalid backup JSON file.');
    }
  };
  reader.readAsText(file);
});

// Initialize everything on load
loadSavedInputs();
updateStageBanner();
renderHarvests();
renderDiary();
drawTrend();