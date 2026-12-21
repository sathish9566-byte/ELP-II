// Cucumber Canopy Monitor - photo scoring, thumbnails, shared sheet sync & comparison
const $ = id => document.getElementById(id);
const SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbzSJYPxvJJh8mBaGEUCnkt0T-fZyTcpmoL2xl2oG_M7LA4fgnB05swZQdE1vTI2wFuoIg/exec';
const SECRET_KEY = 'Sathish@laya';

let image = null;
let latest = null;
let latestThumb = '';

// Formats any Date or string into "DD/MM/YYYY HH:MMAM/PM" on a single line
function formatShortDate(val) {
  if (!val) return '';
  const d = val instanceof Date ? val : new Date(val);
  if (isNaN(d.getTime())) return String(val).trim();
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  let hh = d.getHours();
  const ampm = hh >= 12 ? 'PM' : 'AM';
  hh = hh % 12 || 12;
  const hhStr = String(hh).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hhStr}:${min}${ampm}`;
}

function toHSV(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, max === 0 ? 0 : d / max, max];
}

function makeThumbnail(sourceCanvas) {
  const tw = 160;
  const th = Math.max(1, Math.round(sourceCanvas.height * (tw / sourceCanvas.width)));
  const tc = document.createElement('canvas');
  tc.width = tw;
  tc.height = th;
  tc.getContext('2d').drawImage(sourceCanvas, 0, 0, tw, th);
  return tc.toDataURL('image/jpeg', 0.62);
}

function analyse() {
  if (!image) return;
  const cropTop = +$('top').value, cropBot = +$('bot').value, thr = +$('thr').value / 100;
  $('topVal').textContent = cropTop;
  $('botVal').textContent = cropBot;
  $('thrVal').textContent = thr.toFixed(2);

  const scale = Math.min(1, 800 / Math.max(image.width, image.height));
  const w = Math.round(image.width * scale);
  const fullH = Math.round(image.height * scale);
  const y0 = Math.round(fullH * cropTop / 100);
  const y1 = Math.round(fullH * (100 - cropBot) / 100);
  const activeH = y1 - y0;
  if (activeH < 20) return;

  const cv = $('canvas');
  cv.width = w;
  cv.height = fullH;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(image, 0, 0, w, fullH);

  // Score only the active band between y0 and y1
  const img = ctx.getImageData(0, y0, w, activeH);
  const d = img.data;

  let plant = 0, green = 0, yellow = 0, shadow = 0;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2], s = r + g + b + 1e-6;
    const exg = (2 * g - r - b) / s;
    if (exg <= thr) continue;
    plant++;
    const [hue, sat, val] = toHSV(r, g, b);
    if (sat > 0.15 && val > 0.15) {
      if (hue < 65) {
        yellow++;
        d[i] = d[i] * .4 + 153; d[i + 1] = d[i + 1] * .4 + 72; d[i + 2] *= .4;
      } else {
        green++;
        d[i] *= .5; d[i + 1] = d[i + 1] * .5 + 100; d[i + 2] *= .5;
      }
    } else {
      shadow++;
      d[i] = d[i] * .5 + 40; d[i + 1] = d[i + 1] * .5 + 40; d[i + 2] = d[i + 2] * .5 + 128;
    }
  }
  ctx.putImageData(img, 0, y0);

  // Grey out ignored top & bottom bands visually
  ctx.fillStyle = 'rgba(25, 28, 25, 0.72)';
  if (y0 > 0) ctx.fillRect(0, 0, w, y0);
  if (y1 < fullH) ctx.fillRect(0, y1, w, fullH - y1);

  $('result').hidden = false;

  const scored = green + yellow;
  if (scored < 500) {
    $('msg').textContent = 'Not enough plant pixels found. Reduce cropping or retake the photo.';
    $('msg').className = 'warn';
    latest = null;
    latestThumb = '';
    return;
  }

  latest = {
    cover: plant / (w * activeH) * 100,
    green: green / scored * 100,
    yellow: yellow / scored * 100,
    shadow: shadow / Math.max(plant, 1) * 100
  };
  latestThumb = makeThumbnail(cv);

  $('cover').textContent = latest.cover.toFixed(1) + '%';
  $('green').textContent = latest.green.toFixed(1) + '%';
  $('yellow').textContent = latest.yellow.toFixed(1) + '%';
  $('shadow').textContent = latest.shadow.toFixed(1) + '%';

  const y = latest.yellow;
  if (y > 30)      { $('msg').textContent = 'High yellowing. Check water, nutrients, pests and disease.'; $('msg').className = 'bad'; }
  else if (y > 15) { $('msg').textContent = 'Some yellowing. Scout the orange patches.'; $('msg').className = 'warn'; }
  else             { $('msg').textContent = 'Little yellowing detected.'; $('msg').className = 'good'; }
}

$('pickBtn').onclick = () => $('photo').click();
$('photo').onchange = async e => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    image = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch (err) {
    image = await new Promise((ok, fail) => {
      const im = new Image();
      im.onload = () => { im.width = im.naturalWidth; im.height = im.naturalHeight; ok(im); };
      im.onerror = fail;
      im.src = URL.createObjectURL(file);
    });
  }
  analyse();
};
['top', 'bot', 'thr'].forEach(id => $(id).addEventListener('input', analyse));

// Local thumbnail vault keyed by log attributes so cloud sync preserves photos
function getThumbMap() {
  try { return JSON.parse(localStorage.getItem('canopyThumbs') || '{}'); } catch (e) { return {}; }
}
function rowKey(r) {
  return `${r.date}|${r.label}|${r.cover}|${r.green}|${r.yellow}|${r.shadow ?? ''}`;
}
function saveThumbFor(r, thumb) {
  if (!thumb) return;
  const map = getThumbMap();
  map[rowKey(r)] = thumb;
  try { localStorage.setItem('canopyThumbs', JSON.stringify(map)); } catch (e) {}
}
function attachThumbs(rows) {
  const map = getThumbMap();
  return rows.map(r => ({
    ...r,
    thumb: r.thumb || map[rowKey(r)] || ''
  }));
}

function getLog() {
  try { return JSON.parse(localStorage.getItem('canopyLog') || '[]'); } catch (e) { return []; }
}
function setLog(rows) {
  const enriched = attachThumbs(rows);
  try { localStorage.setItem('canopyLog', JSON.stringify(enriched)); } catch (e) { alert('Storage full in browser. Export backup or clear old thumbnails.'); }
  if (typeof window.drawTrend === 'function') window.drawTrend();
  populateCompareSelectors(enriched);
}

function showLog(rows = getLog()) {
  const list = attachThumbs(rows);
  if (!list.length) {
    $('table').innerHTML = '<tr><td>No entries logged yet.</td></tr>';
    populateCompareSelectors([]);
    return;
  }
  $('table').innerHTML = '<tr><th>Photo</th><th>Date</th><th>Label</th><th>Cover</th><th>Green</th><th>Yellow</th><th>Shadow</th><th></th></tr>' +
    list.map((r, idx) => `<tr>
      <td>${r.thumb ? `<img class="thumb" src="${r.thumb}" alt="">` : '-'}</td>
      <td style="white-space:nowrap;">${formatShortDate(r.date)}</td>
      <td>${String(r.label ?? '').replace(/</g, '&lt;')}</td>
      <td>${r.cover ?? ''}%</td>
      <td>${r.green ?? ''}%</td>
      <td>${r.yellow ?? ''}%</td>
      <td>${r.shadow !== undefined && r.shadow !== '' ? r.shadow + '%' : '-'}</td>
      <td><button class="del-btn" data-del="${idx}" title="Delete entry">✕</button></td>
    </tr>`).join('');

  $('table').querySelectorAll('[data-del]').forEach(btn => {
    btn.onclick = () => {
      const i = +btn.dataset.del;
      const updated = getLog().filter((_, idx) => idx !== i);
      setLog(updated);
      showLog(updated);
    };
  });
  populateCompareSelectors(list);
}

// Compare two weeks side by side
function populateCompareSelectors(rows) {
  const selA = $('cmpA'), selB = $('cmpB');
  if (!selA || !selB) return;
  const prevA = selA.value, prevB = selB.value;
  const opts = rows.map((r, i) => `<option value="${i}">#${i + 1}: ${formatShortDate(r.date)} ${r.label ? '(' + r.label.replace(/</g, '&lt;') + ')' : ''}</option>`).join('');
  selA.innerHTML = opts;
  selB.innerHTML = opts;
  if (rows.length >= 2) {
    selA.value = prevA !== '' && +prevA < rows.length ? prevA : '0';
    selB.value = prevB !== '' && +prevB < rows.length ? prevB : String(rows.length - 1);
  }
  renderComparison();
}

function renderComparison() {
  const box = $('cmpBox');
  if (!box) return;
  const rows = getLog();
  if (rows.length < 2) {
    box.innerHTML = '<p class="note">Save at least two log entries to compare weeks side by side.</p>';
    return;
  }
  const a = rows[+$('cmpA').value || 0];
  const b = rows[+$('cmpB').value || rows.length - 1];
  if (!a || !b) return;

  const fmtDiff = (v1, v2) => {
    const d = (+v2 - +v1).toFixed(1);
    const sign = +d > 0 ? '+' : '';
    return `${sign}${d}%`;
  };

  box.innerHTML = `
    <div class="cmp-grid">
      <div class="cmp-card">
        ${a.thumb ? `<img src="${a.thumb}" alt="">` : ''}
        <b style="white-space:nowrap;">${formatShortDate(a.date)}</b> ${a.label ? '— ' + a.label.replace(/</g, '&lt;') : ''}<br>
        Cover: <b>${a.cover}%</b> | Green: <b>${a.green}%</b> | Yellow: <b>${a.yellow}%</b> | Shadow: <b>${a.shadow || '-'}%</b>
      </div>
      <div class="cmp-card">
        ${b.thumb ? `<img src="${b.thumb}" alt="">` : ''}
        <b style="white-space:nowrap;">${formatShortDate(b.date)}</b> ${b.label ? '— ' + b.label.replace(/</g, '&lt;') : ''}<br>
        Cover: <b>${b.cover}%</b> | Green: <b>${b.green}%</b> | Yellow: <b>${b.yellow}%</b> | Shadow: <b>${b.shadow || '-'}%</b>
      </div>
    </div>
    <p class="note" style="margin-top:8px;">
      Change (A → B): Cover <b>${fmtDiff(a.cover, b.cover)}</b> | Green <b>${fmtDiff(a.green, b.green)}</b> | Yellow <b>${fmtDiff(a.yellow, b.yellow)}</b> | Shadow <b>${fmtDiff(a.shadow || 0, b.shadow || 0)}</b>
    </p>`;
}
$('cmpA')?.addEventListener('change', renderComparison);
$('cmpB')?.addEventListener('change', renderComparison);

async function fetchRemoteLog() {
  if (!SCRIPT_URL) { showLog(); return; }
  if ($('logStatus')) $('logStatus').textContent = 'Syncing shared log...';
  try {
    const sep = SCRIPT_URL.includes('?') ? '&' : '?';
    const res = await fetch(`${SCRIPT_URL}${sep}key=${encodeURIComponent(SECRET_KEY)}&action=list`);
    const data = await res.json();
    const rawRows = Array.isArray(data) ? data : (Array.isArray(data.rows) ? data.rows : []);
    const rows = rawRows.map(r => ({
      ...r,
      date: formatShortDate(r.date)
    }));
    setLog(rows);
    showLog(rows);
    if ($('logStatus')) $('logStatus').textContent = 'Synced with shared Google Sheet log.';
  } catch (e) {
    showLog();
    if ($('logStatus')) $('logStatus').textContent = 'Showing cached log (offline or unable to reach shared log).';
  }
}

$('saveBtn').onclick = () => {
  if (!latest) return;
  const rows = getLog();
  const row = {
    date: formatShortDate(new Date()),
    label: $('label').value.trim(),
    cover: latest.cover.toFixed(1),
    green: latest.green.toFixed(1),
    yellow: latest.yellow.toFixed(1),
    shadow: latest.shadow.toFixed(1),
    thumb: latestThumb
  };
  saveThumbFor(row, latestThumb);
  rows.push(row);
  setLog(rows);
  showLog(rows);
  if (SCRIPT_URL) {
    const { thumb, ...cloudRow } = row;
    fetch(SCRIPT_URL, {
      method: 'POST',
      mode: 'no-cors',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ key: SECRET_KEY, action: 'add', ...cloudRow })
    }).catch(() => {});
  }
};

$('refreshLogBtn')?.addEventListener('click', fetchRemoteLog);

$('csvBtn').onclick = () => {
  const text = 'date,label,cover_pct,green_pct,yellow_pct,shadow_pct\n' +
    getLog().map(r => ['"' + formatShortDate(r.date) + '"', '"' + String(r.label ?? '').replace(/"/g, '""') + '"', r.cover, r.green, r.yellow, r.shadow ?? ''].join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  a.download = 'canopy_log.csv';
  a.click();
};

let sure = false;
$('clearBtn').onclick = () => {
  if (!sure) { sure = true; $('clearBtn').textContent = 'Tap again to confirm'; return; }
  setLog([]);
  showLog([]);
  if (SCRIPT_URL) {
    fetch(SCRIPT_URL, {
      method: 'POST',
      mode: 'no-cors',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ key: SECRET_KEY, action: 'clear' })
    }).catch(() => {});
  }
  sure = false;
  $('clearBtn').textContent = 'Clear log';
};

window.refreshAllUI = () => {
  showLog();
  if (typeof window.drawTrend === 'function') window.drawTrend();
};

showLog();
fetchRemoteLog();
