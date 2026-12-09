#include <Arduino.h>
#include <WiFi.h>
#include <WebServer.h>

static const int LED_PIN = 2;
static WebServer server(80);
static String apSsid;
static const char* apPass = "garuda1234";
static bool autoScan = true;
static unsigned long lastScanMs = 0;
static String lastScanJson = "{\"networks\":[],\"channels\":[0,0,0,0,0,0,0,0,0,0,0,0,0]}";
static String inputLine;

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

static void runWifiScan() {
  digitalWrite(LED_PIN, HIGH);
  int n = WiFi.scanNetworks(false, true);
  int chCounts[14] = {0};
  String json = "{\"networks\":[";
  for (int i = 0; i < n; i++) {
    if (i > 0) json += ",";
    int ch = WiFi.channel(i);
    if (ch >= 1 && ch <= 13) chCounts[ch]++;
    json += "{\"ssid\":\"" + jsonEscape(WiFi.SSID(i)) + "\","
         + "\"bssid\":\"" + WiFi.BSSIDstr(i) + "\","
         + "\"rssi\":" + String(WiFi.RSSI(i)) + ","
         + "\"ch\":" + String(ch) + ","
         + "\"enc\":\"" + encName(WiFi.encryptionType(i)) + "\"}";
  }
  json += "],\"channels\":[";
  for (int c = 1; c <= 13; c++) {
    if (c > 1) json += ",";
    json += String(chCounts[c]);
  }
  json += "]}";
  lastScanJson = json;
  WiFi.scanDelete();
  digitalWrite(LED_PIN, LOW);
}

static const char INDEX_HTML[] PROGMEM = R"rawliteral(<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Garuda Wi-Fi Analyzer</title>
<style>
body{margin:0;background:#0b0f17;color:#e5e7eb;font-family:system-ui,-apple-system,sans-serif;padding:16px}
.wrap{max-width:860px;margin:0 auto}
.card{background:#121826;border:1px solid #1f2937;border-radius:12px;padding:16px;margin-bottom:14px}
h1{margin:0 0 4px;font-size:20px;color:#f59e0b}
.muted{color:#9ca3af;font-size:13px}
button{background:#f59e0b;color:#111827;border:0;border-radius:8px;padding:8px 14px;font-weight:700;cursor:pointer}
.bars{display:grid;grid-template-columns:repeat(13,1fr);gap:6px;align-items:end;height:110px;padding-top:14px}
.barWrap{display:flex;flex-direction:column;align-items:center;height:100%;justify-content:end}
.bar{width:100%;background:linear-gradient(180deg,#38bdf8,#0284c7);border-radius:4px 4px 0 0;min-height:3px}
.lbl{font-size:11px;color:#9ca3af;margin-top:4px}
table{width:100%;border-collapse:collapse;font-size:13px}
th,td{text-align:left;padding:8px 6px;border-bottom:1px solid #1f2937}
th{color:#9ca3af}
</style></head><body><div class="wrap">
<div class="card" style="display:flex;justify-content:space-between;align-items:center">
  <div><h1>GARUDA Wi-Fi Analyzer</h1><div class="muted">Passive 2.4 GHz Channel &amp; RSSI Monitor</div></div>
  <button onclick="refresh()">Scan Now</button>
</div>
<div class="card"><div class="muted">Channel Congestion (Ch 1–13)</div><div class="bars" id="bars"></div></div>
<div class="card"><table><thead><tr><th>SSID</th><th>CH</th><th>RSSI</th><th>Security</th><th>BSSID</th></tr></thead><tbody id="rows"></tbody></table></div>
</div>
<script>
async function refresh(){
  const r = await fetch('/api/scan'); const d = await r.json();
  const max = Math.max(1, ...d.channels);
  document.getElementById('bars').innerHTML = d.channels.map((c,i)=>
    `<div class="barWrap"><div class="bar" style="height:${Math.max(4,Math.round(c/max*85))}px" title="${c} APs"></div><div class="lbl">${i+1}</div></div>`
  ).join('');
  document.getElementById('rows').innerHTML = d.networks.sort((a,b)=>b.rssi-a.rssi).map(n=>
    `<tr><td>${n.ssid||'<i>(hidden)</i>'}</td><td>${n.ch}</td><td>${n.rssi} dBm</td><td>${n.enc}</td><td>${n.bssid}</td></tr>`
  ).join('');
}
refresh(); setInterval(refresh, 6000);
</script></body></html>)rawliteral";

void setup() {
  pinMode(LED_PIN, OUTPUT);
  Serial.begin(115200);
  uint64_t mac = ESP.getEfuseMac();
  char suffix[5];
  snprintf(suffix, sizeof(suffix), "%04X", (uint16_t)(mac >> 32));
  apSsid = String("Garuda-Analyzer-") + suffix;

  WiFi.mode(WIFI_AP_STA);
  WiFi.softAP(apSsid.c_str(), apPass);
  runWifiScan();

  server.on("/", HTTP_GET, []() { server.send_P(200, "text/html", INDEX_HTML); });
  server.on("/api/scan", HTTP_GET, []() {
    runWifiScan();
    server.send(200, "application/json", lastScanJson);
  });
  server.begin();

  Serial.println("\n=== GARUDA Wi-Fi Analyzer ===");
  Serial.println("AP SSID  : " + apSsid);
  Serial.println("Password : " + String(apPass));
  Serial.println("Web UI   : http://192.168.4.1");
  Serial.println("Commands : scan | json | auto on|off | reboot");
}

void loop() {
  server.handleClient();
  while (Serial.available()) {
    char c = (char)Serial.read();
    if (c == '\n' || c == '\r') {
      inputLine.trim();
      inputLine.toLowerCase();
      if (inputLine == "scan" || inputLine == "json") {
        runWifiScan();
        Serial.println(lastScanJson);
      } else if (inputLine == "auto on") {
        autoScan = true;
        Serial.println("Auto scan ON");
      } else if (inputLine == "auto off") {
        autoScan = false;
        Serial.println("Auto scan OFF");
      } else if (inputLine == "reboot") {
        ESP.restart();
      }
      inputLine = "";
    } else if (inputLine.length() < 80) {
      inputLine += c;
    }
  }
  if (autoScan && millis() - lastScanMs > 10000) {
    lastScanMs = millis();
    runWifiScan();
  }
}
