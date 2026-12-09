/*
 * Garuda Open-Wi-Fi Demo — guestbook portal
 * -----------------------------------------
 * Creates an OPEN access point (editable name) and serves a captive page.
 *
 * The page is honest about what it is: a Garuda demo device on an open
 * network with no internet. It has ONE field — a demo message. There is no
 * password field, no SSID field, and nothing that resembles credential
 * capture. The message is stored ONLY in this board's RAM and is shown on
 * this board's dashboard (http://<ap-ip>/dash) and in the Garuda Studio Live
 * tab over serial. It is never transmitted anywhere else.
 *
 * Serial CLI:
 *   help / menu
 *   portal ssid <name>     rename the open AP (1-31 chars)
 *   portal status          AP + client count + entries
 *   portal clear           clear the demo entries
 *   entries                print the stored entries
 *   scan wifi              2.4 GHz scan (live channel + AP table)
 *   json status|wifi|entries   JSON for the Live dashboard
 *   reboot
 */
#include <Arduino.h>
#include <WiFi.h>
#include <WebServer.h>
#include <DNSServer.h>
#include <Preferences.h>

static const int LED_PIN = 2;
static const int MAX_ENTRIES = 16;

static Preferences prefs;
static WebServer server(80);
static DNSServer dns;

static String apSsid;
static String serialBuf;

struct DemoEntry {
  String text;
  String ip;
  unsigned long ms;
};
static DemoEntry entries[MAX_ENTRIES];
static int entryCount = 0;
static int entryHead = 0;

static unsigned long lastLedMs = 0;
static bool ledState = false;

static String jsonEscape(const String& s) {
  String out;
  out.reserve(s.length() + 4);
  for (size_t i = 0; i < s.length(); i++) {
    char c = s[i];
    if (c == '"' || c == '\\') { out += '\\'; out += c; }
    else if (c >= 32) { out += c; }
  }
  return out;
}

static String encName(wifi_auth_mode_t m) {
  switch (m) {
    case WIFI_AUTH_OPEN: return "OPEN";
    case WIFI_AUTH_WEP: return "WEP";
    case WIFI_AUTH_WPA_PSK: return "WPA";
    case WIFI_AUTH_WPA2_PSK: return "WPA2";
    case WIFI_AUTH_WPA_WPA2_PSK: return "WPA/WPA2";
    case WIFI_AUTH_WPA3_PSK: return "WPA3";
    case WIFI_AUTH_WPA2_WPA3_PSK: return "WPA2/WPA3";
    default: return "OTHER";
  }
}

static void addEntry(const String& text, const String& ip) {
  DemoEntry& e = entries[entryHead];
  e.text = text;
  e.ip = ip;
  e.ms = millis();
  entryHead = (entryHead + 1) % MAX_ENTRIES;
  if (entryCount < MAX_ENTRIES) entryCount++;
}

static String entryJsonAt(int i) {
  const DemoEntry& e = entries[i];
  String j = "{\"text\":\"" + jsonEscape(e.text) + "\",\"ip\":\"" + jsonEscape(e.ip) + "\",\"ms\":" + String(e.ms) + "}";
  return j;
}

static String buildStatusJson() {
  String j = "{";
  j += "\"app\":\"Garuda Portal Demo v2.0\",";
  j += "\"chip\":\"" + String(ESP.getChipModel()) + "\",";
  j += "\"rev\":" + String(ESP.getChipRevision()) + ",";
  j += "\"freeHeap\":" + String(ESP.getFreeHeap()) + ",";
  j += "\"uptimeSec\":" + String(millis() / 1000) + ",";
  j += "\"apSsid\":\"" + jsonEscape(apSsid) + "\",";
  j += "\"apIp\":\"" + WiFi.softAPIP().toString() + "\",";
  j += "\"stations\":" + String(WiFi.softAPgetStationNum()) + ",";
  j += "\"entries\":" + String(entryCount);
  j += "}";
  return j;
}

static String buildEntriesJson() {
  String j = "{\"entries\":[";
  for (int i = 0; i < entryCount; i++) {
    if (i > 0) j += ",";
    j += entryJsonAt(i);
  }
  j += "]}";
  return j;
}

static String buildWifiScanJson() {
  int n = WiFi.scanNetworks(false, true);
  int chCounts[14] = {0};
  String j = "{\"networks\":[";
  for (int i = 0; i < n; i++) {
    if (i > 0) j += ",";
    int ch = WiFi.channel(i);
    if (ch >= 1 && ch <= 13) chCounts[ch]++;
    j += "{\"ssid\":\"" + jsonEscape(WiFi.SSID(i)) + "\","
       + "\"bssid\":\"" + WiFi.BSSIDstr(i) + "\","
       + "\"rssi\":" + String(WiFi.RSSI(i)) + ","
       + "\"ch\":" + String(ch) + ","
       + "\"enc\":\"" + encName(WiFi.encryptionType(i)) + "\"}";
  }
  j += "],\"channels\":[";
  for (int c = 1; c <= 13; c++) {
    if (c > 1) j += ",";
    j += String(chCounts[c]);
  }
  j += "]}";
  WiFi.scanDelete();
  return j;
}

/* ---- the page a visitor sees (open network, honest demo) ---- */
static const char PORTAL_HTML[] PROGMEM = R"rawliteral(<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Garuda Demo Device</title>
<style>
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0f172a;color:#e2e8f0;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;padding:18px}
.card{width:100%;max-width:400px;background:#111c33;border:1px solid #22304d;border-radius:16px;padding:26px 22px;box-shadow:0 24px 60px -24px #000}
.brand{display:flex;align-items:center;gap:10px;margin-bottom:16px}
.dot{width:34px;height:34px;border-radius:10px;background:#3b82f6;display:grid;place-items:center;color:#fff;font-weight:800}
h1{font-size:17px;margin:0}
p.sub{font-size:12px;color:#8fa0bd;margin:3px 0 0}
.notice{margin-top:14px;padding:12px;border:1px solid #2a3a58;border-radius:10px;background:#0b1426;font-size:12px;color:#a9b8d2;line-height:1.55}
label{display:block;font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#8fa0bd;margin:14px 0 6px}
input{width:100%;height:42px;border-radius:10px;border:1px solid #2a3a58;background:#0b1426;color:#e2e8f0;padding:0 12px;font-size:14px;outline:none}
input:focus{border-color:#3b82f6;box-shadow:0 0 0 3px rgba(59,130,246,.18)}
button{width:100%;height:44px;margin-top:18px;border:0;border-radius:10px;background:#3b82f6;color:#fff;font-size:14px;font-weight:700;cursor:pointer}
button:active{transform:translateY(1px)}
#msg{margin-top:12px;font-size:12px;color:#8fa0bd;text-align:center;min-height:16px}
.foot{margin-top:16px;font-size:11px;color:#64748b;text-align:center}
</style></head><body>
<div class="card">
  <div class="brand"><div class="dot">G</div><div><h1>Garuda Demo Device</h1><p class="sub">Open network · no internet</p></div></div>
  <div class="notice">
    This is an ESP32 demo access point. It has no internet connection.
    Anything you type is stored on this device only and is never sent anywhere.
    Type a demo message below.
  </div>
  <form id="f" autocomplete="off" method="post" action="/submit">
    <label for="msgin">Demo message</label>
    <input id="msgin" maxlength="200" placeholder="e.g. hello from my phone">
    <button type="submit">Save on device</button>
  </form>
  <div id="msg"></div>
  <div class="foot">Garuda ESP32 Studio · demo build</div>
</div>
<script>
const f=document.getElementById('f');
f.addEventListener('submit',async(e)=>{
  e.preventDefault();
  const text=document.getElementById('msgin').value.trim();
  document.getElementById('msg').textContent='Saving on this device...';
  try{
    const r=await fetch('/submit',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},
      body:new URLSearchParams({text:text})});
    const j=await r.json();
    document.getElementById('msg').textContent=j.ok?'Saved on this device. Nothing was sent anywhere.':'Empty message.';
  }catch(err){ document.getElementById('msg').textContent='Could not save. Try again.'; }
  f.reset();
});
</script></body></html>)rawliteral";

/* ---- operator dashboard: AP, entries, Wi-Fi analysis ---- */
static const char DASH_HTML[] PROGMEM = R"rawliteral(<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Garuda Portal Dashboard</title>
<style>
:root{--bg:#0f172a;--card:#111c33;--border:#22304d;--text:#e2e8f0;--muted:#8fa0bd;--accent:#3b82f6;--green:#22c55e;--cyan:#38bdf8}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font-family:system-ui,-apple-system,sans-serif;padding:14px}
.wrap{max-width:980px;margin:0 auto}
.header{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;padding:16px;background:linear-gradient(135deg,#111c33,#172033);border:1px solid var(--border);border-radius:14px;margin-bottom:14px}
.title{font-size:20px;font-weight:800;letter-spacing:.5px;color:var(--accent)}
.sub{font-size:12px;color:var(--muted)}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;margin-bottom:14px}
.stat{background:var(--card);border:1px solid var(--border);border-radius:12px;padding:12px}
.k{font-size:11px;color:var(--muted);text-transform:uppercase}
.v{font-size:18px;font-weight:700;margin-top:4px;color:var(--cyan)}
.card{background:var(--card);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:14px}
.btnRow{display:flex;gap:8px;flex-wrap:wrap}
button.act{background:#1e293b;color:var(--text);border:1px solid #334155;border-radius:8px;padding:8px 12px;cursor:pointer;font-weight:600;font-size:13px}
button.primary{background:var(--accent);color:#fff;border:0;border-radius:8px;padding:9px 14px;font-weight:700;cursor:pointer}
.bars{display:grid;grid-template-columns:repeat(13,1fr);gap:5px;align-items:end;height:105px;padding-top:10px}
.bCol{display:flex;flex-direction:column;align-items:center;height:100%;justify-content:end}
.bar{width:100%;background:linear-gradient(180deg,var(--cyan),#0284c7);border-radius:4px 4px 0 0;min-height:3px}
.blbl{font-size:10px;color:var(--muted);margin-top:4px}
table{width:100%;border-collapse:collapse;font-size:13px;margin-top:10px}
th,td{padding:8px 6px;border-bottom:1px solid var(--border);text-align:left}
th{color:var(--muted);font-size:12px}
.pill{display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;background:#1e293b;color:var(--cyan)}
.empty{color:var(--muted);font-size:12px}
</style></head><body><div class="wrap">
<div class="header">
  <div><div class="title">GARUDA PORTAL DEMO</div><div class="sub">Open access point · guestbook entries · Wi-Fi analysis</div></div>
  <div class="pill" id="hdr">Connecting...</div>
</div>

<div class="grid">
  <div class="stat"><div class="k">Access point</div><div class="v" id="sAp">--</div></div>
  <div class="stat"><div class="k">AP IP</div><div class="v" id="sIp">--</div></div>
  <div class="stat"><div class="k">Connected clients</div><div class="v" id="sCli">--</div></div>
  <div class="stat"><div class="k">Entries</div><div class="v" id="sEnt">--</div></div>
</div>

<div class="card">
  <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
    <div><strong>Demo entries</strong><div class="sub">Stored on this device only</div></div>
    <div class="btnRow">
      <button class="act" onclick="loadEntries()">Refresh</button>
      <button class="act" onclick="clearEntries()">Clear</button>
    </div>
  </div>
  <table><thead><tr><th>Message</th><th>Device</th><th>Time</th></tr></thead>
  <tbody id="entRows"><tr><td colspan="3" class="empty">No entries yet.</td></tr></tbody></table>
</div>

<div class="card">
  <div style="display:flex;justify-content:space-between;align-items:center">
    <div><strong>2.4 GHz channel congestion</strong><div class="sub">Live scan from this device</div></div>
    <button class="primary" onclick="scanWifi()">Scan Wi-Fi</button>
  </div>
  <div class="bars" id="wifiBars"></div>
</div>

<div class="card">
  <table><thead><tr><th>SSID</th><th>CH</th><th>RSSI</th><th>Security</th><th>BSSID</th></tr></thead>
  <tbody id="wifiRows"><tr><td colspan="5" class="empty">Click "Scan Wi-Fi" to discover nearby networks.</td></tr></tbody></table>
</div>
</div>

<script>
function up(ms){const s=Math.floor(ms/1000);const h=Math.floor(s/3600);const m=Math.floor((s%3600)/60);
  return h?`${h}h ${m}m`:(m?`${m}m ${s%60}s`:`${s}s`);}
async function refreshStatus(){
  try{
    const d=await (await fetch('/api/status')).json();
    document.getElementById('hdr').textContent=`${d.apSsid} • ${d.apIp} • open`;
    document.getElementById('sAp').textContent=d.apSsid;
    document.getElementById('sIp').textContent=d.apIp;
    document.getElementById('sCli').textContent=d.stations;
    document.getElementById('sEnt').textContent=d.entries;
  }catch(e){}
}
async function loadEntries(){
  const rows=document.getElementById('entRows');
  try{
    const d=await (await fetch('/api/entries')).json();
    const list=(d.entries||[]).slice().reverse();
    rows.innerHTML=list.length?list.map(e=>
      `<tr><td>${e.text.replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]))}</td><td>${e.ip||'--'}</td><td>${up(e.ms)}</td></tr>`
    ).join(''):'<tr><td colspan="3" class="empty">No entries yet.</td></tr>';
  }catch(e){ rows.innerHTML='<tr><td colspan="3" class="empty">Could not read entries.</td></tr>'; }
}
async function clearEntries(){ await fetch('/api/entries?clear=1'); loadEntries(); refreshStatus(); }
async function scanWifi(){
  document.getElementById('wifiRows').innerHTML='<tr><td colspan="5">Scanning 2.4 GHz...</td></tr>';
  try{
    const d=await (await fetch('/api/scan')).json();
    const mx=Math.max(1,...d.channels);
    document.getElementById('wifiBars').innerHTML=d.channels.map((c,i)=>
      `<div class="bCol"><div class="bar" style="height:${Math.max(4,Math.round(c/mx*80))}px" title="${c} APs"></div><div class="blbl">${i+1}</div></div>`
    ).join('');
    document.getElementById('wifiRows').innerHTML=d.networks.sort((a,b)=>b.rssi-a.rssi).map(n=>
      `<tr><td>${n.ssid||'<i>(hidden)</i>'}</td><td>${n.ch}</td><td>${n.rssi} dBm</td><td>${n.enc}</td><td>${n.bssid}</td></tr>`
    ).join('')||'<tr><td colspan="5">No networks found.</td></tr>';
  }catch(e){ document.getElementById('wifiRows').innerHTML='<tr><td colspan="5">Scan failed.</td></tr>'; }
}
refreshStatus(); setInterval(refreshStatus, 4000); loadEntries(); setInterval(loadEntries, 4000);
</script></body></html>)rawliteral";

static void redirectToPortal() {
  String url = "http://" + WiFi.softAPIP().toString() + "/";
  server.sendHeader("Location", url, true);
  server.send(302, "text/plain", "");
}

static void setApSsid(const String& raw) {
  String ns = raw;
  ns.trim();
  if (ns.length() == 0) { Serial.println("ERR: SSID required"); return; }
  if (ns.length() > 31) ns = ns.substring(0, 31);
  apSsid = ns;
  prefs.putString("ssid", apSsid);
  WiFi.softAPdisconnect(true);
  WiFi.softAP(apSsid.c_str());           /* no password = open network */
  Serial.println("OK: open AP = " + apSsid + " @ " + WiFi.softAPIP().toString());
}

static void printMenu() {
  Serial.println("\n+--------------------------------------+");
  Serial.println("| GARUDA OPEN-WI-FI DEMO v2.0          |");
  Serial.println("+--------------------------------------+");
  Serial.println(" portal ssid <name>  Rename the open AP");
  Serial.println(" portal status       AP + clients + entries");
  Serial.println(" portal clear        Clear demo entries");
  Serial.println(" entries             Print stored entries");
  Serial.println(" scan wifi           2.4GHz scan");
  Serial.println(" json status|wifi|entries");
  Serial.println(" reboot              Restart ESP32");
  Serial.println(" menu                Show this menu\n");
}

static void handleSerialCmd(String cmd) {
  cmd.trim();
  if (cmd.isEmpty()) return;
  String low = cmd;
  low.toLowerCase();

  if (low == "help" || low == "menu") {
    printMenu();
  } else if (low == "json status") {
    Serial.println("JSON_STATUS:" + buildStatusJson());
  } else if (low == "json wifi" || low == "scan wifi") {
    String j = buildWifiScanJson();
    if (low.startsWith("json")) Serial.println("JSON_WIFI:" + j);
    else Serial.println(j);
  } else if (low == "json entries") {
    Serial.println("JSON_ENTRIES:" + buildEntriesJson());
  } else if (low == "entries") {
    if (!entryCount) Serial.println("(no entries)");
    for (int i = 0; i < entryCount; i++) {
      Serial.println("[" + entries[i].ip + "] " + entries[i].text);
    }
  } else if (low == "portal status") {
    Serial.println("AP: " + apSsid + " (open) @ " + WiFi.softAPIP().toString());
    Serial.println("Clients: " + String(WiFi.softAPgetStationNum()) + " | entries: " + String(entryCount));
    Serial.println("Dashboard: http://" + WiFi.softAPIP().toString() + "/dash");
  } else if (low.startsWith("portal ssid ")) {
    setApSsid(cmd.substring(12));
  } else if (low == "portal clear") {
    entryCount = 0;
    entryHead = 0;
    Serial.println("OK: demo entries cleared");
  } else if (low == "reboot") {
    ESP.restart();
  } else {
    Serial.println("ERR: unknown command. Type 'menu'.");
  }
}

static void ledTick() {
  unsigned long now = millis();
  if (now - lastLedMs < 800) return;
  lastLedMs = now;
  ledState = !ledState;
  digitalWrite(LED_PIN, ledState ? HIGH : LOW);
}

void setup() {
  pinMode(LED_PIN, OUTPUT);
  digitalWrite(LED_PIN, LOW);

  Serial.begin(115200);
  delay(200);

  prefs.begin("garuda-portal", false);
  apSsid = prefs.getString("ssid", "Free-WiFi-Setup");

  /* AP + STA so scans work while the open AP is up */
  WiFi.mode(WIFI_AP_STA);
  WiFi.softAP(apSsid.c_str());            /* open network */

  dns.start(53, "*", WiFi.softAPIP());

  server.on("/", HTTP_GET, []() { server.send_P(200, "text/html", PORTAL_HTML); });
  server.on("/dash", HTTP_GET, []() { server.send_P(200, "text/html", DASH_HTML); });
  server.on("/api/status", HTTP_GET, []() { server.send(200, "application/json", buildStatusJson()); });
  server.on("/api/entries", HTTP_GET, []() {
    if (server.hasArg("clear")) {
      entryCount = 0;
      entryHead = 0;
      server.send(200, "application/json", "{\"ok\":true}");
      return;
    }
    server.send(200, "application/json", buildEntriesJson());
  });
  server.on("/api/scan", HTTP_GET, []() { server.send(200, "application/json", buildWifiScanJson()); });
  server.on("/submit", HTTP_POST, []() {
    String text = server.arg("text");
    text.trim();
    if (!text.length()) {
      server.send(200, "application/json", "{\"ok\":false,\"error\":\"empty\"}");
      return;
    }
    if (text.length() > 200) text = text.substring(0, 200);
    String ip = server.client().remoteIP().toString();
    addEntry(text, ip);

    Serial.print("JSON_ENTRIES:");
    Serial.println(buildEntriesJson());

    server.send(200, "application/json", "{\"ok\":true}");
  });

  /* captive-portal probes used by Android / iOS / Windows */
  const char* probes[] = {
    "/generate_204", "/gen_204", "/hotspot-detect.html", "/library/test/success.html",
    "/connecttest.txt", "/ncsi.txt", "/redirect", "/fwlink", "/captive"
  };
  for (size_t i = 0; i < sizeof(probes) / sizeof(probes[0]); i++) {
    String p = probes[i];
    server.on(p.c_str(), []() { redirectToPortal(); });
  }

  server.onNotFound([]() {
    String uri = server.uri();
    if (uri == "/submit" || uri == "/dash" || uri.startsWith("/api/")) {
      server.send(404, "application/json", "{\"error\":\"not found\"}");
      return;
    }
    redirectToPortal();
  });

  server.begin();

  Serial.println("\n=== GARUDA Open-Wi-Fi Demo ===");
  Serial.println("Open AP  : " + apSsid);
  Serial.println("Portal   : http://" + WiFi.softAPIP().toString() + "/");
  Serial.println("Dashboard: http://" + WiFi.softAPIP().toString() + "/dash");
  Serial.println("Type 'menu' for commands.");
}

void loop() {
  dns.processNextRequest();
  server.handleClient();
  ledTick();

  while (Serial.available()) {
    char c = (char)Serial.read();
    if (c == '\n' || c == '\r') {
      handleSerialCmd(serialBuf);
      serialBuf = "";
    } else if (serialBuf.length() < 160) {
      serialBuf += c;
    }
  }
}
