#include <Arduino.h>
#include <WiFi.h>
#include <WebServer.h>
#include <Preferences.h>
#include <BLEDevice.h>
#include <BLEScan.h>
#include <BLEAdvertisedDevice.h>
#include <BLEServer.h>
#include <BLEAdvertising.h>
#include <BLEHIDDevice.h>
#include <BLESecurity.h>
#include <esp_gap_ble_api.h>
#include <vector>

static const char* BRAND = "Himkar";
static const char* FW_VERSION = "Garuda OS 2.0 (Himkar)";

static const int LED_PIN = 2;
static const int SAFE_GPIOS[] = {2, 4, 5, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33};

static Preferences prefs;
static WebServer server(80);
static BLEScan* pBLEScan = nullptr;

static String apSsid;
static String apPass;
static int ledMode = 2; // 0=off, 1=on, 2=slow(500ms), 3=fast(120ms), 4=pulse
static bool ledState = false;
static unsigned long lastLedMs = 0;
static String serialBuf;

/* ---------------- BLE identity / advertising / HID ---------------- */
static String bleName = "Himkar";
static uint16_t bleAppearance = 0x03C1;   // keyboard
static String bleMode = "hid";            // hid | swift | beacon
static long bleDurationSec = 30;          // discovery window for spoof modes (0 = forever)
static bool bleAdvActive = false;
static bool bleConnected = false;
static bool bleStackUp = false;
static int bleSessions = 0;
static unsigned long bleAdvStartMs = 0;

static BLEServer* bleServer = nullptr;
static BLEHIDDevice* hidDevice = nullptr;
static BLECharacteristic* hidInput = nullptr;
static BLECharacteristic* hidOutput = nullptr;

struct HidStep { uint16_t waitMs; uint8_t mods; uint8_t key; };
static std::vector<HidStep> hidSteps;
static size_t hidStepIdx = 0;
static unsigned long hidDueMs = 0;
static bool hidKeyDown = false;

static std::vector<String> payloadLines;
static bool payloadCollecting = false;

/* boot keyboard report map, report ID 1 */
static const uint8_t HID_REPORT_MAP[] = {
  0x05, 0x01, 0x09, 0x06, 0xA1, 0x01, 0x85, 0x01,
  0x05, 0x07, 0x19, 0xE0, 0x29, 0xE7, 0x15, 0x00,
  0x25, 0x01, 0x75, 0x01, 0x95, 0x08, 0x81, 0x02,
  0x95, 0x01, 0x75, 0x08, 0x81, 0x01,
  0x95, 0x06, 0x75, 0x08, 0x15, 0x00, 0x25, 0x65,
  0x05, 0x07, 0x19, 0x00, 0x29, 0x65, 0x81, 0x00,
  0x95, 0x05, 0x75, 0x01, 0x05, 0x08, 0x19, 0x01,
  0x29, 0x05, 0x91, 0x02,
  0x95, 0x01, 0x75, 0x03, 0x91, 0x01,
  0xC0
};

static bool isSafeGpio(int pin) {
  for (size_t i = 0; i < sizeof(SAFE_GPIOS) / sizeof(SAFE_GPIOS[0]); i++) {
    if (SAFE_GPIOS[i] == pin) return true;
  }
  return false;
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

static const char* ledModeName(int m) {
  switch (m) {
    case 0: return "off";
    case 1: return "on";
    case 2: return "slow";
    case 3: return "fast";
    case 4: return "pulse";
    default: return "slow";
  }
}

static void setLedMode(int mode) {
  if (mode < 0 || mode > 4) mode = 2;
  ledMode = mode;
  prefs.putInt("ledMode", ledMode);
  if (ledMode == 0) digitalWrite(LED_PIN, LOW);
  else if (ledMode == 1) digitalWrite(LED_PIN, HIGH);
}

static String buildStatusJson() {
  String j = "{";
  j += "\"app\":\"Garuda Suite v1.0\",";
  j += "\"chip\":\"" + String(ESP.getChipModel()) + "\",";
  j += "\"rev\":" + String(ESP.getChipRevision()) + ",";
  j += "\"cpuMhz\":" + String(ESP.getCpuFreqMHz()) + ",";
  j += "\"freeHeap\":" + String(ESP.getFreeHeap()) + ",";
  j += "\"flashMB\":" + String(ESP.getFlashChipSize() / (1024 * 1024)) + ",";
  j += "\"uptimeSec\":" + String(millis() / 1000) + ",";
  j += "\"mac\":\"" + WiFi.softAPmacAddress() + "\",";
  j += "\"apSsid\":\"" + jsonEscape(apSsid) + "\",";
  j += "\"apIp\":\"" + WiFi.softAPIP().toString() + "\",";
  j += "\"stations\":" + String(WiFi.softAPgetStationNum()) + ",";
  j += "\"ledMode\":" + String(ledMode) + ",";
  j += "\"ledName\":\"" + String(ledModeName(ledMode)) + "\",";
  j += "\"bleName\":\"" + jsonEscape(bleName) + "\",";
  j += "\"bleMode\":\"" + bleMode + "\",";
  j += "\"appearance\":" + String(bleAppearance) + ",";
  j += "\"bleConnected\":" + String(bleConnected ? "true" : "false") + ",";
  j += "\"sessions\":" + String(bleSessions) + ",";
  j += "\"payloadSteps\":" + String((unsigned)hidSteps.size());
  j += "}";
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

static String buildBleScanJson() {
  if (!pBLEScan) return "{\"devices\":[]}";
  BLEScanResults results = pBLEScan->start(3, false);
  int count = results.getCount();
  String j = "{\"devices\":[";
  for (int i = 0; i < count; i++) {
    if (i > 0) j += ",";
    BLEAdvertisedDevice dev = results.getDevice(i);
    String name = dev.haveName() ? String(dev.getName().c_str()) : "";
    String addr = String(dev.getAddress().toString().c_str());
    j += "{\"name\":\"" + jsonEscape(name) + "\","
       + "\"addr\":\"" + addr + "\","
       + "\"rssi\":" + String(dev.getRSSI()) + ","
       + "\"mfg\":" + String(dev.haveManufacturerData() ? "true" : "false") + "}";
  }
  j += "]}";
  pBLEScan->clearResults();
  return j;
}

/* ============================================================
   BLE identity, Swift/beacon advertising and HID keyboard
   ============================================================ */

struct KeyDef { uint8_t usage; uint8_t shift; };

static KeyDef asciiToKey(char c) {
  if (c >= 'a' && c <= 'z') return { (uint8_t)(0x04 + (c - 'a')), 0 };
  if (c >= 'A' && c <= 'Z') return { (uint8_t)(0x04 + (c - 'A')), 1 };
  if (c >= '1' && c <= '9') return { (uint8_t)(0x1E + (c - '1')), 0 };
  if (c == '0') return { 0x27, 0 };
  switch (c) {
    case ' ':  return { 0x2C, 0 };
    case '\n': return { 0x28, 0 };
    case '\t': return { 0x2B, 0 };
    case '-':  return { 0x2D, 0 }; case '_': return { 0x2D, 1 };
    case '=':  return { 0x2E, 0 }; case '+': return { 0x2E, 1 };
    case '[':  return { 0x2F, 0 }; case '{': return { 0x2F, 1 };
    case ']':  return { 0x30, 0 }; case '}': return { 0x30, 1 };
    case '\\': return { 0x31, 0 }; case '|': return { 0x31, 1 };
    case ';':  return { 0x33, 0 }; case ':': return { 0x33, 1 };
    case '\'': return { 0x34, 0 }; case '"': return { 0x34, 1 };
    case '`':  return { 0x35, 0 }; case '~': return { 0x35, 1 };
    case ',':  return { 0x36, 0 }; case '<': return { 0x36, 1 };
    case '.':  return { 0x37, 0 }; case '>': return { 0x37, 1 };
    case '/':  return { 0x38, 0 }; case '?': return { 0x38, 1 };
    case '!':  return { 0x1E, 1 }; case '@': return { 0x1F, 1 };
    case '#':  return { 0x20, 1 }; case '$': return { 0x21, 1 };
    case '%':  return { 0x22, 1 }; case '^': return { 0x23, 1 };
    case '&':  return { 0x24, 1 }; case '*': return { 0x25, 1 };
    case '(':  return { 0x26, 1 }; case ')': return { 0x27, 1 };
    default:   return { 0, 0 };
  }
}

struct NamedKey { const char* name; uint8_t usage; };

static const NamedKey NAMED_KEYS[] = {
  {"ENTER", 0x28}, {"RETURN", 0x28}, {"TAB", 0x2B}, {"ESC", 0x29}, {"ESCAPE", 0x29},
  {"BACKSPACE", 0x2A}, {"DELETE", 0x4C}, {"DEL", 0x4C}, {"INSERT", 0x49},
  {"SPACE", 0x2C}, {"HOME", 0x4A}, {"END", 0x4D}, {"PAGEUP", 0x4B}, {"PAGEDOWN", 0x4E},
  {"UP", 0x52}, {"DOWN", 0x51}, {"LEFT", 0x50}, {"RIGHT", 0x4F},
  {"CAPSLOCK", 0x39}, {"NUMLOCK", 0x53}, {"PRINTSCREEN", 0x46}, {"MENU", 0x65},
  {"F1", 0x3A}, {"F2", 0x3B}, {"F3", 0x3C}, {"F4", 0x3D}, {"F5", 0x3E}, {"F6", 0x3F},
  {"F7", 0x40}, {"F8", 0x41}, {"F9", 0x42}, {"F10", 0x43}, {"F11", 0x44}, {"F12", 0x45},
};

static uint8_t lookupNamed(const String& n) {
  for (size_t i = 0; i < sizeof(NAMED_KEYS) / sizeof(NAMED_KEYS[0]); i++) {
    if (n.equalsIgnoreCase(NAMED_KEYS[i].name)) return NAMED_KEYS[i].usage;
  }
  return 0;
}

static uint8_t modifierFor(const String& t) {
  if (t.equalsIgnoreCase("CTRL") || t.equalsIgnoreCase("CONTROL")) return 0x01;
  if (t.equalsIgnoreCase("SHIFT")) return 0x02;
  if (t.equalsIgnoreCase("ALT")) return 0x04;
  if (t.equalsIgnoreCase("GUI") || t.equalsIgnoreCase("WIN") || t.equalsIgnoreCase("WINDOWS")
      || t.equalsIgnoreCase("CMD") || t.equalsIgnoreCase("COMMAND")) return 0x08;
  return 0;
}

class HimkarServerCallbacks : public BLEServerCallbacks {
  void onConnect(BLEServer* s) {
    bleConnected = true;
    bleSessions++;
    Serial.println("OK: BLE host connected");
  }
  void onDisconnect(BLEServer* s);
};

static void bleApplyAdv();

void HimkarServerCallbacks::onDisconnect(BLEServer* s) {
  bleConnected = false;
  hidSteps.clear();
  hidStepIdx = 0;
  hidKeyDown = false;
  Serial.println("OK: BLE host disconnected");
  if (bleAdvActive) {
    delay(120);
    bleApplyAdv();
  }
}

class HimkarSecurityCallbacks : public BLESecurityCallbacks {
  uint32_t onPassKeyRequest() { return 0; }
  void onPassKeyNotify(uint32_t pass_key) {}
  bool onConfirmPIN(uint32_t pin) { return true; }
  bool onSecurityRequest() { return true; }
  void onAuthenticationComplete(esp_ble_auth_cmpl_t cmpl) {
    Serial.println(cmpl.success ? "OK: BLE pairing complete" : "ERR: BLE pairing failed");
  }
};

static void hidSend(uint8_t mods, uint8_t key) {
  if (!hidInput) return;
  uint8_t report[8] = { mods, 0, key, 0, 0, 0, 0, 0 };
  hidInput->setValue(report, 8);
  hidInput->notify();
}

static void bleStartHid() {
  if (!bleStackUp) {
    BLEDevice::init(bleName.c_str());
    bleStackUp = true;
  } else {
    esp_ble_gap_set_device_name(bleName.c_str());
  }
  if (bleServer) return;

  BLEDevice::setEncryptionLevel(ESP_BLE_SEC_ENCRYPT);
  BLESecurity* sec = new BLESecurity();
  sec->setAuthenticationMode(ESP_LE_AUTH_BOND);   // max host compatibility (T-vK config)
  sec->setCapability(ESP_IO_CAP_NONE);
  sec->setInitEncryptionKey(ESP_BLE_ENC_KEY_MASK | ESP_BLE_ID_KEY_MASK);
  sec->setRespEncryptionKey(ESP_BLE_ENC_KEY_MASK | ESP_BLE_ID_KEY_MASK);
  sec->setKeySize(16);
  BLEDevice::setSecurityCallbacks(new HimkarSecurityCallbacks());

  bleServer = BLEDevice::createServer();
  bleServer->setCallbacks(new HimkarServerCallbacks());

  hidDevice = new BLEHIDDevice(bleServer);
  hidDevice->manufacturer()->setValue(BRAND);
  hidDevice->pnp(0x02, 0x02E5, 0xA111, 0x0210);
  hidDevice->hidInfo(0x00, 0x01);
  hidInput = hidDevice->inputReport(1);
  hidOutput = hidDevice->outputReport(1);
  hidDevice->reportMap((uint8_t*)HID_REPORT_MAP, sizeof(HID_REPORT_MAP));
  hidDevice->startServices();
}

static std::string adField(uint8_t type, const std::string& value) {
  std::string out;
  out += (char)(value.size() + 1);
  out += (char)type;
  out += value;
  return out;
}

static void bleApplyAdv() {
  BLEAdvertising* adv = BLEDevice::getAdvertising();
  adv->stop();
  delay(40);

  std::string advData;
  advData += adField(0x01, std::string(1, (char)0x06));   // flags: LE general discoverable
  String nameStr = bleName.substring(0, 18);   // keep the AD payload inside 31 bytes

  if (bleMode.equalsIgnoreCase("swift")) {
    std::string name(nameStr.c_str(), nameStr.length());
    std::string mfr;
    mfr += (char)0x06; mfr += (char)0x00;   // Microsoft
    mfr += (char)0x03;                      // Swift Pair beacon
    mfr += (char)0x01;                      // pairing, display
    for (int i = 0; i < 4; i++) mfr += (char)random(0, 256);
    mfr += name;
    advData += adField(0xFF, mfr);
    adv->setAdvertisementType(ADV_TYPE_NONCONN_IND);
  } else if (bleMode.equalsIgnoreCase("beacon")) {
    std::string mfr;
    mfr += (char)0x4C; mfr += (char)0x00;   // company
    mfr += (char)0x02; mfr += (char)0x15;   // iBeacon prefix
    uint64_t mac = ESP.getEfuseMac();
    for (int i = 0; i < 16; i++) mfr += (char)((mac >> (8 * (i % 6))) & 0xFF);
    mfr += (char)0x00; mfr += (char)0x01;   // major
    mfr += (char)0x00; mfr += (char)0x02;   // minor
    mfr += (char)0xC5;                      // tx power
    advData += adField(0xFF, mfr);
    adv->setAdvertisementType(ADV_TYPE_NONCONN_IND);
  } else {
    advData += adField(0x03, std::string("\x12\x18", 2));  // HID service 0x1812
    std::string app;
    app += (char)(bleAppearance & 0xFF);
    app += (char)(bleAppearance >> 8);
    advData += adField(0x19, app);                          // appearance
    std::string name(nameStr.c_str(), nameStr.length());
    advData += adField(0x09, name);                         // complete local name
    adv->setAdvertisementType(ADV_TYPE_IND);
  }

  BLEAdvertisementData data;
  data.addData(advData);
  adv->setAdvertisementData(data);
  delay(40);
  adv->start();
  bleAdvStartMs = millis();
}

static void bleForgetBonds() {
  int count = esp_ble_get_bond_device_num();
  if (count > 0) {
    esp_ble_bond_dev_t* devs = (esp_ble_bond_dev_t*)malloc(sizeof(esp_ble_bond_dev_t) * count);
    if (devs) {
      esp_ble_get_bond_device_list(&count, devs);
      for (int i = 0; i < count; i++) esp_ble_remove_bond_device(devs[i].bd_addr);
      free(devs);
    }
  }
  Serial.printf("OK: cleared %d bond(s)\n", count);
}

static void payloadCompile();

static String blePhase() {
  if (bleConnected) return "connected";
  if (bleAdvActive) return "advertising";
  return "idle";
}

static void printStatusLine() {
  Serial.printf("%s | %s | appearance 0x%04X | %lds | %s | sessions %d | HID %s | payload %u steps\n",
                bleName.c_str(), blePhase().c_str(), bleAppearance, bleDurationSec,
                bleMode.c_str(), bleSessions, hidInput ? "ready" : "off",
                (unsigned)hidSteps.size());
}

static void bleSetName(const String& raw) {
  String name = raw;
  name.trim();
  if (!name.length() || name.length() > 24) {
    Serial.println("ERR: name must be 1-24 characters");
    return;
  }
  bleName = name;
  prefs.putString("bleName", bleName);
  if (bleStackUp) esp_ble_gap_set_device_name(bleName.c_str());
  if (bleAdvActive) bleApplyAdv();
  Serial.println("OK: BLE name -> " + bleName);
}

static void bleSetAppearance(const String& raw) {
  String v = raw;
  v.trim();
  long a = (v.startsWith("0x") || v.startsWith("0X")) ? strtol(v.c_str(), nullptr, 16) : v.toInt();
  if (a <= 0 || a > 0xFFFF) {
    Serial.println("ERR: appearance must be 0x0001-0xFFFF");
    return;
  }
  bleAppearance = (uint16_t)a;
  prefs.putInt("appearance", bleAppearance);
  if (bleAdvActive && bleMode.equalsIgnoreCase("hid")) bleApplyAdv();
  Serial.printf("OK: appearance -> 0x%04X\n", bleAppearance);
}

static void bleSetMode(const String& raw) {
  String m = raw;
  m.trim();
  m.toLowerCase();
  if (m == "normal" || m == "keyboard") m = "hid";
  if (m != "hid" && m != "swift" && m != "beacon") {
    Serial.println("ERR: mode must be hid, swift or beacon");
    return;
  }
  bleMode = m;
  prefs.putString("bleMode", bleMode);
  if (bleMode.equalsIgnoreCase("hid")) bleStartHid();
  bleAdvActive = true;
  bleApplyAdv();
  Serial.println("OK: mode -> " + bleMode);
}

static void bleStartAdv() {
  if (bleMode.equalsIgnoreCase("hid")) bleStartHid();
  bleAdvActive = true;
  bleApplyAdv();
  Serial.println("OK: advertising as " + bleName + " (" + bleMode + ")");
}

static void bleStopAdv() {
  bleAdvActive = false;
  BLEDevice::getAdvertising()->stop();
  Serial.println("OK: advertising stopped");
}

static void hidTypeText(const String& text, bool asKeys) {
  payloadLines.clear();
  payloadLines.push_back(asKeys ? text : ("STRING " + text));
  payloadCompile();
}

static void payloadCompile() {
  hidSteps.clear();
  hidStepIdx = 0;
  hidKeyDown = false;
  uint16_t defaultDelay = 12;
  int unknown = 0;

  for (size_t l = 0; l < payloadLines.size(); l++) {
    String line = payloadLines[l];
    line.trim();
    if (!line.length()) continue;
    String up = line;
    up.toUpperCase();

    if (up.startsWith("REM")) continue;
    if (up == "REM") continue;
    if (up.startsWith("DEFAULTDELAY ") || up.startsWith("DEFAULT_DELAY ")) {
      defaultDelay = (uint16_t)line.substring(line.indexOf(' ') + 1).toInt();
      continue;
    }
    if (up.startsWith("DELAY ")) {
      hidSteps.push_back({ (uint16_t)line.substring(6).toInt(), 0, 0 });
      continue;
    }
    if (up.startsWith("REPEAT ")) {
      continue;   // expand not needed for the studio templates
    }
    if (up.startsWith("STRING ")) {
      String text = line.substring(7);
      for (size_t i = 0; i < text.length(); i++) {
        KeyDef k = asciiToKey(text[i]);
        if (!k.usage) continue;
        hidSteps.push_back({ defaultDelay, (uint8_t)(k.shift ? 0x02 : 0), k.usage });
      }
      continue;
    }

    String work = line;
    uint8_t mods = 0;
    while (true) {
      int sp = work.indexOf(' ');
      if (sp < 0) break;
      String tok = work.substring(0, sp);
      uint8_t m = modifierFor(tok);
      if (!m) break;
      mods |= m;
      work = work.substring(sp + 1);
      work.trim();
      if (!work.length()) break;
    }
    work.trim();

    uint8_t usage = 0;
    if (work.length() == 1) {
      KeyDef k = asciiToKey(work[0]);
      usage = k.usage;
      if (k.shift) mods |= 0x02;
    } else if (work.length() > 1) {
      usage = lookupNamed(work);
    }
    if (usage) hidSteps.push_back({ defaultDelay, mods, usage });
    else unknown++;
  }

  Serial.printf("OK: payload queued (%u step(s)%s)\n",
                (unsigned)hidSteps.size(), unknown ? ", some lines skipped" : "");
  if (!bleConnected) Serial.println("NOTE: pair a host first — typing starts once a connection is up.");
}

static void hidTick() {
  if (!hidInput) return;
  if (!bleConnected) return;
  unsigned long now = millis();
  if (now < hidDueMs) return;
  if (hidKeyDown) {
    hidSend(0, 0);
    hidKeyDown = false;
    hidDueMs = now + 8;
    return;
  }
  if (hidStepIdx >= hidSteps.size()) return;
  HidStep s = hidSteps[hidStepIdx++];
  if (s.key == 0 && s.mods == 0) {
    hidDueMs = now + s.waitMs;
    return;
  }
  hidSend(s.mods, s.key);
  hidKeyDown = true;
  hidDueMs = now + 12;
}

static const char DASHBOARD_HTML[] PROGMEM = R"rawliteral(<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>HIMKAR OS — ESP32 Control</title>
<style>
:root{--bg:#090d16;--card:#111827;--border:#1f2937;--text:#f3f4f6;--muted:#9ca3af;--gold:#f59e0b;--cyan:#38bdf8;--green:#22c55e;--red:#ef4444}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font-family:system-ui,-apple-system,sans-serif;padding:14px}
.wrap{max-width:980px;margin:0 auto}
.header{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;padding:16px;background:linear-gradient(135deg,#111827,#172033);border:1px solid var(--border);border-radius:14px;margin-bottom:14px}
.title{font-size:20px;font-weight:800;letter-spacing:.5px;color:var(--gold)}
.sub{font-size:12px;color:var(--muted)}
.tabs{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px}
.tab{background:#161e2e;color:var(--muted);border:1px solid var(--border);padding:8px 14px;border-radius:10px;cursor:pointer;font-weight:600;font-size:13px}
.tab.active{background:var(--gold);color:#111827;border-color:var(--gold)}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:10px;margin-bottom:14px}
.stat{background:var(--card);border:1px solid var(--border);border-radius:12px;padding:12px}
.k{font-size:11px;color:var(--muted);text-transform:uppercase}.v{font-size:18px;font-weight:700;margin-top:4px;color:var(--cyan)}
.card{background:var(--card);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:14px}
.panel{display:none}.panel.active{display:block}
.btnRow{display:flex;gap:8px;flex-wrap:wrap}
button.act{background:#1e293b;color:var(--text);border:1px solid #334155;border-radius:8px;padding:8px 12px;cursor:pointer;font-weight:600;font-size:13px}
button.act.on{background:var(--gold);color:#111827;border-color:var(--gold)}
button.primary{background:var(--cyan);color:#090d16;border:0;border-radius:8px;padding:9px 14px;font-weight:700;cursor:pointer}
input,select{background:#0b1120;color:var(--text);border:1px solid #334155;border-radius:8px;padding:8px 10px;font-size:13px}
.bars{display:grid;grid-template-columns:repeat(13,1fr);gap:5px;align-items:end;height:105px;padding-top:10px}
.bCol{display:flex;flex-direction:column;align-items:center;height:100%;justify-content:end}
.bar{width:100%;background:linear-gradient(180deg,var(--cyan),#0284c7);border-radius:4px 4px 0 0;min-height:3px}
.blbl{font-size:10px;color:var(--muted);margin-top:4px}
table{width:100%;border-collapse:collapse;font-size:13px;margin-top:10px}
th,td{padding:8px 6px;border-bottom:1px solid var(--border);text-align:left}th{color:var(--muted);font-size:12px}
.pill{display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;background:#1e293b;color:var(--cyan)}
</style></head><body><div class="wrap">
<div class="header">
  <div><div class="title">HIMKAR OS v2.0</div><div class="sub">ESP32-WROOM-32 Wireless Control · BLE identity · HID</div></div>
  <div class="pill" id="hdrStat">Connecting...</div>
</div>

<div class="tabs">
  <button class="tab active" onclick="showTab('overview',this)">Overview &amp; GPIO</button>
  <button class="tab" onclick="showTab('wifi',this)">Wi-Fi Analyzer</button>
  <button class="tab" onclick="showTab('ble',this)">BLE Scanner</button>
  <button class="tab" onclick="showTab('bt',this)">Bluetooth</button>
  <button class="tab" onclick="showTab('settings',this)">Settings</button>
</div>

<div id="overview" class="panel active">
  <div class="grid">
    <div class="stat"><div class="k">Chip</div><div class="v" id="sChip">--</div></div>
    <div class="stat"><div class="k">Free Heap</div><div class="v" id="sHeap">--</div></div>
    <div class="stat"><div class="k">Uptime</div><div class="v" id="sUp">--</div></div>
    <div class="stat"><div class="k">AP Clients</div><div class="v" id="sCli">--</div></div>
  </div>
  <div class="card">
    <div style="font-weight:700;margin-bottom:8px">Onboard Blue LED (GPIO 2)</div>
    <div class="btnRow" id="ledBtns">
      <button class="act" onclick="setLed(0)">Off</button>
      <button class="act" onclick="setLed(1)">Solid On</button>
      <button class="act" onclick="setLed(2)">Slow Blink</button>
      <button class="act" onclick="setLed(3)">Fast Blink</button>
      <button class="act" onclick="setLed(4)">Heartbeat Pulse</button>
    </div>
  </div>
  <div class="card">
    <div style="font-weight:700;margin-bottom:8px">Safe GPIO Tester</div>
    <div class="btnRow">
      <select id="gpioPin">
        <option>2</option><option>4</option><option>5</option><option>12</option><option>13</option><option>14</option>
        <option>15</option><option>16</option><option>17</option><option>18</option><option>19</option><option>21</option>
        <option>22</option><option>23</option><option>25</option><option>26</option><option>27</option><option>32</option><option>33</option>
      </select>
      <button class="act" onclick="gpioAct('read')">Read</button>
      <button class="act" onclick="gpioAct('high')">Set HIGH</button>
      <button class="act" onclick="gpioAct('low')">Set LOW</button>
      <span id="gpioRes" class="pill">Ready</span>
    </div>
  </div>
</div>

<div id="wifi" class="panel">
  <div class="card">
    <div style="display:flex;justify-content:space-between;align-items:center">
      <div><strong>2.4 GHz Channel Congestion</strong><div class="sub">Passive scan across channels 1–13</div></div>
      <button class="primary" onclick="scanWifi()">Scan Wi-Fi</button>
    </div>
    <div class="bars" id="wifiBars"></div>
  </div>
  <div class="card">
    <table><thead><tr><th>SSID</th><th>CH</th><th>RSSI</th><th>Security</th><th>BSSID</th></tr></thead><tbody id="wifiRows"><tr><td colspan="5">Click "Scan Wi-Fi" to start.</td></tr></tbody></table>
  </div>
</div>

<div id="ble" class="panel">
  <div class="card">
    <div style="display:flex;justify-content:space-between;align-items:center">
      <div><strong>Nearby BLE Devices</strong><div class="sub">3-second passive Bluetooth Low Energy scan</div></div>
      <button class="primary" onclick="scanBle()">Scan BLE (3s)</button>
    </div>
    <table><thead><tr><th>Name</th><th>Address</th><th>RSSI</th><th>Mfg Data</th></tr></thead><tbody id="bleRows"><tr><td colspan="4">Click "Scan BLE" to discover nearby devices.</td></tr></tbody></table>
  </div>
</div>

<div id="bt" class="panel">
  <div class="card">
    <div style="font-weight:700;margin-bottom:10px">Bluetooth identity &amp; advertising</div>
    <div class="btnRow">
      <input id="btName" placeholder="Advertised name">
      <input id="btApp" placeholder="Appearance (0x03C1)">
      <button class="act" onclick="btApply()">Apply</button>
    </div>
    <div class="btnRow" style="margin-top:8px">
      <button class="act" onclick="btMode('hid')">HID keyboard</button>
      <button class="act" onclick="btMode('swift')">Swift Pair</button>
      <button class="act" onclick="btMode('beacon')">Beacon</button>
      <button class="act" onclick="btStop()">Stop advertising</button>
    </div>
    <div class="sub" id="btStat" style="margin-top:8px">--</div>
  </div>
  <div class="card">
    <div style="font-weight:700;margin-bottom:8px">Keystroke injection</div>
    <div class="btnRow">
      <input id="btText" placeholder="Text to type" value="Hello from Himkar">
      <button class="primary" onclick="btType()">Type text</button>
    </div>
    <div class="sub" style="margin-top:8px">Pair the board as a Bluetooth keyboard, then send text.</div>
  </div>
</div>

<div id="settings" class="panel">
  <div class="card">
    <div style="font-weight:700;margin-bottom:10px">Garuda Wi-Fi Access Point</div>
    <div class="btnRow">
      <input id="cfgSsid" placeholder="SSID (e.g. Garuda-Lab)">
      <input id="cfgPass" placeholder="Password (min 8 chars)">
      <button class="primary" onclick="saveCfg()">Save &amp; Reboot</button>
    </div>
    <div class="sub" style="margin-top:8px" id="cfgMsg">Current AP MAC: --</div>
  </div>
</div>
</div>

<script>
function showTab(id,el){
  document.querySelectorAll('.panel').forEach(p=>p.classList.remove('active'));
  document.querySelectorAll('.tab').forEach(t=>t.classList.remove('active'));
  document.getElementById(id).classList.add('active'); el.classList.add('active');
}
async function refreshStatus(){
  try{
    const d=await (await fetch('/api/status')).json();
    document.getElementById('hdrStat').textContent=`${d.apSsid} • ${d.apIp}`;
    document.getElementById('sChip').textContent=`${d.chip} r${d.rev}`;
    document.getElementById('sHeap').textContent=`${(d.freeHeap/1024).toFixed(1)} KB`;
    document.getElementById('sUp').textContent=`${d.uptimeSec}s`;
    document.getElementById('sCli').textContent=d.stations;
    document.getElementById('cfgMsg').textContent=`Current AP: ${d.apSsid} | MAC: ${d.mac}`;
    document.getElementById('btStat').textContent=`${d.bleName} · ${d.bleMode} · appearance 0x${d.appearance.toString(16).toUpperCase().padStart(4,'0')} · ${d.bleConnected?'connected':(d.bleMode==='hid'?'advertising':'broadcasting')} · sessions ${d.sessions} · ${d.payloadSteps} steps`;
    const bn=document.getElementById('btName'), ba=document.getElementById('btApp');
    if(document.activeElement!==bn) bn.value=d.bleName;
    if(document.activeElement!==ba) ba.value='0x'+d.appearance.toString(16).toUpperCase().padStart(4,'0');
    const btns=document.getElementById('ledBtns').children;
    for(let i=0;i<btns.length;i++) btns[i].classList.toggle('on', i===d.ledMode);
  }catch(e){}
}
async function setLed(m){ await fetch('/api/led?mode='+m); refreshStatus(); }
async function gpioAct(a){
  const p=document.getElementById('gpioPin').value;
  const d=await (await fetch(`/api/gpio?pin=${p}&action=${a}`)).json();
  document.getElementById('gpioRes').textContent=`GPIO ${d.pin}: ${d.result}`;
}
async function scanWifi(){
  document.getElementById('wifiRows').innerHTML='<tr><td colspan="5">Scanning 2.4 GHz...</td></tr>';
  const d=await (await fetch('/api/wifi/scan')).json();
  const mx=Math.max(1,...d.channels);
  document.getElementById('wifiBars').innerHTML=d.channels.map((c,i)=>
    `<div class="bCol"><div class="bar" style="height:${Math.max(4,Math.round(c/mx*80))}px" title="${c} APs"></div><div class="blbl">${i+1}</div></div>`
  ).join('');
  document.getElementById('wifiRows').innerHTML=d.networks.sort((a,b)=>b.rssi-a.rssi).map(n=>
    `<tr><td>${n.ssid||'<i>(hidden)</i>'}</td><td>${n.ch}</td><td>${n.rssi} dBm</td><td>${n.enc}</td><td>${n.bssid}</td></tr>`
  ).join('')||'<tr><td colspan="5">No networks found.</td></tr>';
}
async function scanBle(){
  document.getElementById('bleRows').innerHTML='<tr><td colspan="4">Scanning BLE (3s)...</td></tr>';
  const d=await (await fetch('/api/ble/scan')).json();
  document.getElementById('bleRows').innerHTML=d.devices.sort((a,b)=>b.rssi-a.rssi).map(x=>
    `<tr><td>${x.name||'<i>(unnamed)</i>'}</td><td>${x.addr}</td><td>${x.rssi} dBm</td><td>${x.mfg?'Yes':'No'}</td></tr>`
  ).join('')||'<tr><td colspan="4">No BLE devices found.</td></tr>';
}
async function saveCfg(){
  const s=encodeURIComponent(document.getElementById('cfgSsid').value.trim());
  const p=encodeURIComponent(document.getElementById('cfgPass').value.trim());
  const r=await (await fetch(`/api/config?ssid=${s}&pass=${p}`)).json();
  document.getElementById('cfgMsg').textContent=r.message;
}
async function btApply(){
  const n=encodeURIComponent(document.getElementById('btName').value.trim());
  const a=encodeURIComponent(document.getElementById('btApp').value.trim());
  await fetch(`/api/ble/set?name=${n}&appearance=${a}`);
  refreshStatus();
}
async function btMode(m){ await fetch('/api/ble/set?mode='+m); refreshStatus(); }
async function btStop(){ await fetch('/api/ble/set?stop=1'); refreshStatus(); }
async function btType(){ await fetch('/api/hid/type?text='+encodeURIComponent(document.getElementById('btText').value)); }
refreshStatus(); setInterval(refreshStatus, 4000);
</script></body></html>)rawliteral";

static void printMenu() {
  Serial.println("\n+--------------------------------------+");
  Serial.println("| HIMKAR OS v2.0 / USB 115200          |");
  Serial.println("+--------------------------------------+");
  Serial.println(" status            Link + BLE state line");
  Serial.println(" json status       JSON telemetry");
  Serial.println(" led <off|on|slow|fast|pulse>");
  Serial.println(" gpio <pin> <read|high|low>");
  Serial.println(" scan wifi         Passive 2.4GHz Wi-Fi scan");
  Serial.println(" json wifi         JSON Wi-Fi scan");
  Serial.println(" scan ble          Passive 3s BLE scan");
  Serial.println(" json ble          JSON BLE scan");
  Serial.println(" name <text>       Advertised BLE name");
  Serial.println(" appearance <hex>  BLE appearance (e.g. 0x03C1)");
  Serial.println(" mode <hid|swift|beacon>  Advertising profile");
  Serial.println(" duration <sec>    Broadcast window (0 = forever)");
  Serial.println(" start / stop      Start / stop advertising");
  Serial.println(" forget            Clear Bluetooth bonds");
  Serial.println(" hid type <text>   Type text on the paired host");
  Serial.println(" payload begin     Collect lines, then payload run");
  Serial.println(" wifi              Show AP SSID & password");
  Serial.println(" wifi set <s> <p>  Set AP SSID & pass (min 8)");
  Serial.println(" reboot            Restart ESP32");
  Serial.println(" menu              Show this menu\n");
}

static void handleSerialCmd(String cmd) {
  cmd.trim();
  if (cmd.isEmpty()) return;
  String low = cmd;
  low.toLowerCase();

  /* payload capture mode: everything until "END" / "payload run" is script text */
  if (payloadCollecting) {
    if (low == "payload run" || low == "payload end") {
      payloadCollecting = false;
      if (low == "payload run") payloadCompile();
      return;
    }
    if (low == "end") {          // the studio terminates the block with END
      payloadCollecting = false;
      return;
    }
    payloadLines.push_back(cmd);
    return;
  }

  if (low == "help" || low == "menu") {
    printMenu();
  } else if (low == "status") {
    Serial.printf("GARUDA | Chip:%s r%d | Heap:%u B | Up:%lus | AP:%s (%s) | Clients:%d | LED:%s\n",
                  ESP.getChipModel(), ESP.getChipRevision(), ESP.getFreeHeap(),
                  millis() / 1000, apSsid.c_str(), WiFi.softAPIP().toString().c_str(),
                  WiFi.softAPgetStationNum(), ledModeName(ledMode));
    printStatusLine();
  } else if (low == "json status") {
    Serial.println("JSON_STATUS:" + buildStatusJson());
  } else if (low == "wifi") {
    Serial.println("Wi-Fi: " + apSsid);
    Serial.println("Password: " + apPass);
    Serial.println("Browser: http://" + WiFi.softAPIP().toString());
  } else if (low.startsWith("wifi set ")) {
    String rest = cmd.substring(9);
    rest.trim();
    int sp = rest.indexOf(' ');
    if (sp > 0) {
      String ns = rest.substring(0, sp);
      String np = rest.substring(sp + 1);
      ns.trim();
      np.trim();
      if (ns.length() >= 1 && ns.length() <= 31 && np.length() >= 8 && np.length() <= 63) {
        prefs.putString("ssid", ns);
        prefs.putString("pass", np);
        apSsid = ns;
        apPass = np;
        WiFi.softAP(apSsid.c_str(), apPass.c_str());
        Serial.println("OK: Updated Wi-Fi AP to " + apSsid);
      } else {
        Serial.println("ERR: SSID 1-31 chars, Password 8-63 chars.");
      }
    }
  } else if (low.startsWith("led ")) {
    String m = low.substring(4);
    m.trim();
    if (m == "off" || m == "0") setLedMode(0);
    else if (m == "on" || m == "1") setLedMode(1);
    else if (m == "slow" || m == "2") setLedMode(2);
    else if (m == "fast" || m == "3") setLedMode(3);
    else if (m == "pulse" || m == "4") setLedMode(4);
    Serial.println("OK: LED mode -> " + String(ledModeName(ledMode)));
  } else if (low.startsWith("gpio ")) {
    int sp1 = cmd.indexOf(' ', 5);
    if (sp1 > 5) {
      int pin = cmd.substring(5, sp1).toInt();
      String act = cmd.substring(sp1 + 1);
      act.trim();
      act.toLowerCase();
      if (!isSafeGpio(pin)) {
        Serial.println("ERR: Pin not in safe GPIO list.");
      } else if (act == "read" || act == "r") {
        pinMode(pin, INPUT);
        Serial.printf("GPIO %d = %d\n", pin, digitalRead(pin));
      } else if (act == "high" || act == "1") {
        pinMode(pin, OUTPUT);
        digitalWrite(pin, HIGH);
        Serial.printf("GPIO %d -> HIGH\n", pin);
      } else if (act == "low" || act == "0") {
        pinMode(pin, OUTPUT);
        digitalWrite(pin, LOW);
        Serial.printf("GPIO %d -> LOW\n", pin);
      }
    }
  } else if (low == "json wifi" || low == "scan wifi") {
    String j = buildWifiScanJson();
    if (low.startsWith("json")) Serial.println("JSON_WIFI:" + j);
    else Serial.println(j);
  } else if (low == "json ble" || low == "scan ble") {
    String j = buildBleScanJson();
    if (low.startsWith("json")) Serial.println("JSON_BLE:" + j);
    else Serial.println(j);
  } else if (low == "json entries") {
    Serial.println("JSON_ENTRIES:{\"entries\":[]}");   // guestbook lives in the portal build
  } else if (low.startsWith("name ")) {
    bleSetName(cmd.substring(5));
  } else if (low.startsWith("appearance ")) {
    bleSetAppearance(cmd.substring(11));
  } else if (low.startsWith("mode ")) {
    bleSetMode(cmd.substring(5));
  } else if (low.startsWith("duration ")) {
    long d = cmd.substring(9).toInt();
    if (d < 0) d = 0;
    if (d > 3600) d = 3600;
    bleDurationSec = d;
    prefs.putLong("duration", bleDurationSec);
    if (bleAdvActive) bleAdvStartMs = millis();   // re-arm the broadcast window
    Serial.printf("OK: duration -> %lds\n", bleDurationSec);
  } else if (low == "start") {
    bleStartAdv();
  } else if (low == "stop") {
    bleStopAdv();
  } else if (low == "forget") {
    bleForgetBonds();
  } else if (low.startsWith("hid type ")) {
    hidTypeText(cmd.substring(9), false);
  } else if (low.startsWith("hid key ")) {
    hidTypeText(cmd.substring(8), true);
  } else if (low == "payload begin" || low == "payload") {
    payloadLines.clear();
    payloadCollecting = true;
    Serial.println("OK: payload buffer ready. Send lines, then 'payload run'.");
  } else if (low == "payload run") {
    payloadCompile();
  } else if (low == "payload clear") {
    payloadLines.clear();
    hidSteps.clear();
    hidStepIdx = 0;
    Serial.println("OK: payload cleared");
  } else if (low == "reboot") {
    Serial.println("Rebooting Garuda...");
    delay(100);
    ESP.restart();
  } else {
    Serial.println("Unknown command. Type 'menu'.");
  }
}

void setup() {
  pinMode(LED_PIN, OUTPUT);
  Serial.begin(115200);
  delay(150);

  prefs.begin("garuda", false);
  randomSeed(esp_random());
  uint64_t mac = ESP.getEfuseMac();
  char suffix[5];
  snprintf(suffix, sizeof(suffix), "%04X", (uint16_t)(mac >> 32));
  String defSsid = String("Garuda-") + suffix;

  apSsid = prefs.getString("ssid", defSsid);
  apPass = prefs.getString("pass", "garuda1234");
  ledMode = prefs.getInt("ledMode", 2);
  setLedMode(ledMode);

  WiFi.mode(WIFI_AP_STA);
  WiFi.softAP(apSsid.c_str(), apPass.c_str());

  bleName = prefs.getString("bleName", "Himkar");
  bleAppearance = (uint16_t)prefs.getInt("appearance", 0x03C1);
  bleMode = prefs.getString("bleMode", "hid");
  bleDurationSec = prefs.getLong("duration", 30);
  if (!bleName.length()) bleName = "Himkar";
  if (!bleAppearance) bleAppearance = 0x03C1;
  if (!bleMode.equalsIgnoreCase("hid") && !bleMode.equalsIgnoreCase("swift") && !bleMode.equalsIgnoreCase("beacon")) {
    bleMode = "hid";
  }

  bleStartHid();
  bleAdvActive = true;
  bleApplyAdv();

  pBLEScan = BLEDevice::getScan();
  pBLEScan->setActiveScan(true);
  pBLEScan->setInterval(100);
  pBLEScan->setWindow(99);

  server.on("/", HTTP_GET, []() { server.send_P(200, "text/html", DASHBOARD_HTML); });
  server.on("/api/status", HTTP_GET, []() { server.send(200, "application/json", buildStatusJson()); });
  server.on("/api/led", HTTP_GET, []() {
    if (server.hasArg("mode")) setLedMode(server.arg("mode").toInt());
    server.send(200, "application/json", buildStatusJson());
  });
  server.on("/api/gpio", HTTP_GET, []() {
    int pin = server.hasArg("pin") ? server.arg("pin").toInt() : -1;
    String act = server.hasArg("action") ? server.arg("action") : "read";
    if (!isSafeGpio(pin)) {
      server.send(400, "application/json", "{\"error\":\"Unsafe GPIO\"}");
      return;
    }
    String res;
    if (act == "high") { pinMode(pin, OUTPUT); digitalWrite(pin, HIGH); res = "HIGH"; }
    else if (act == "low") { pinMode(pin, OUTPUT); digitalWrite(pin, LOW); res = "LOW"; }
    else { pinMode(pin, INPUT); res = String(digitalRead(pin)); }
    server.send(200, "application/json", "{\"pin\":" + String(pin) + ",\"result\":\"" + res + "\"}");
  });
  server.on("/api/wifi/scan", HTTP_GET, []() { server.send(200, "application/json", buildWifiScanJson()); });
  server.on("/api/ble/scan", HTTP_GET, []() { server.send(200, "application/json", buildBleScanJson()); });
  server.on("/api/ble/set", HTTP_GET, []() {
    if (server.hasArg("name")) bleSetName(server.arg("name"));
    if (server.hasArg("appearance")) bleSetAppearance(server.arg("appearance"));
    if (server.hasArg("duration")) {
      long d = server.arg("duration").toInt();
      if (d >= 0 && d <= 3600) { bleDurationSec = d; prefs.putLong("duration", d); }
    }
    if (server.hasArg("mode")) bleSetMode(server.arg("mode"));
    if (server.hasArg("stop")) bleStopAdv();
    else if (server.hasArg("start")) bleStartAdv();
    server.send(200, "application/json", buildStatusJson());
  });
  server.on("/api/hid/type", HTTP_GET, []() {
    String t = server.hasArg("text") ? server.arg("text") : "";
    if (t.length()) hidTypeText(t, false);
    server.send(200, "application/json", "{\"ok\":true}");
  });
  server.on("/api/config", HTTP_GET, []() {
    String ns = server.arg("ssid");
    String np = server.arg("pass");
    ns.trim();
    np.trim();
    if (ns.length() < 1 || ns.length() > 31 || np.length() < 8 || np.length() > 63) {
      server.send(400, "application/json", "{\"message\":\"SSID 1-31 chars, Password min 8 chars.\"}");
      return;
    }
    prefs.putString("ssid", ns);
    prefs.putString("pass", np);
    server.send(200, "application/json", "{\"message\":\"Saved! Rebooting AP...\"}");
    delay(400);
    ESP.restart();
  });
  server.on("/api/reboot", HTTP_GET, []() {
    server.send(200, "application/json", "{\"ok\":true}");
    delay(200);
    ESP.restart();
  });
  server.begin();

  printMenu();
  Serial.println("Wi-Fi: " + apSsid);
  Serial.println("Password: " + apPass);
  Serial.println("Browser: http://" + WiFi.softAPIP().toString());
}

void loop() {
  server.handleClient();

  while (Serial.available()) {
    char c = (char)Serial.read();
    if (c == '\n' || c == '\r') {
      handleSerialCmd(serialBuf);
      serialBuf = "";
    } else if (serialBuf.length() < 240) {
      serialBuf += c;
    }
  }

  hidTick();

  if (bleAdvActive && !bleMode.equalsIgnoreCase("hid") && bleDurationSec > 0) {
    if (millis() - bleAdvStartMs > (unsigned long)bleDurationSec * 1000UL) {
      bleAdvActive = false;
      BLEDevice::getAdvertising()->stop();
      Serial.println("OK: broadcast window ended");
    }
  }

  unsigned long now = millis();
  if (ledMode == 2 || ledMode == 3) {
    unsigned long interval = (ledMode == 3) ? 120 : 500;
    if (now - lastLedMs >= interval) {
      lastLedMs = now;
      ledState = !ledState;
      digitalWrite(LED_PIN, ledState ? HIGH : LOW);
    }
  } else if (ledMode == 4) {
    unsigned long phase = now % 1200;
    bool on = (phase < 90) || (phase >= 200 && phase < 290);
    digitalWrite(LED_PIN, on ? HIGH : LOW);
  }
}
