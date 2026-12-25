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

static const int SAFE_GPIOS[] = {2, 4, 5, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33};

static Preferences prefs;
static WebServer server(80);
static BLEScan* pBLEScan = nullptr;

static String apSsid;
static String apPass;
static int ledPin = 2;
static int ledMode = 2; // 0=off, 1=on, 2=slow(500ms), 3=fast(120ms), 4=pulse
static int ledBlinkMs = 500;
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

/* rolling event log shown on the device dashboard */
static const int EVENT_RING = 12;
static String eventRing[EVENT_RING];
static int eventCount = 0;
static int eventHead = 0;

static void pushEvent(const String& msg) {
  eventRing[eventHead] = msg;
  eventHead = (eventHead + 1) % EVENT_RING;
  if (eventCount < EVENT_RING) eventCount++;
}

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
  if (ledMode == 0) digitalWrite(ledPin, LOW);
  else if (ledMode == 1) digitalWrite(ledPin, HIGH);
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
  j += "\"ledPin\":" + String(ledPin) + ",";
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
    pushEvent("PC connected");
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
  pushEvent("PC disconnected");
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
    adv->setAdvertisementType(ADV_TYPE_IND);   // connectable: the dashboard pairs HID in any mode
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
    adv->setAdvertisementType(ADV_TYPE_IND);   // connectable: the dashboard pairs HID in any mode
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
  pushEvent("Bonds cleared: " + String(count));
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
  pushEvent("Discovery type: " + bleMode);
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
  pushEvent("Payload queued: " + String((unsigned)hidSteps.size()) + " steps");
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

static const char DASHBOARD_HTML[] PROGMEM = R"rawliteral(<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#0d1117">
<title>GARUDA · Powered By: Himkar</title>
<style>
:root {
  --bg: #0d1117;
  --surface: #161b22;
  --surface-raised: #21262d;
  --surface-hover: #30363d;
  --border: #30363d;
  --border-subtle: #21262d;
  --text: #e6edf3;
  --text-muted: #8b949e;
  --text-dim: #6e7681;
  --accent: #238636;
  --accent-hover: #2ea043;
  --accent-text: #ffffff;
  --danger: #cf222e;
  --danger-surface: #241416;
  --danger-border: #4d1f22;
  --danger-hover: #a40e26;
  --warning: #d29922;
  --warning-surface: #251e12;
  --warning-border: #4e3c1a;
  --font-sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  --font-mono: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  --radius: 6px;
  --radius-sm: 4px;
}
* { box-sizing: border-box; }
body {
  margin: 0;
  background: var(--bg);
  color: var(--text);
  font: 14px/1.5 var(--font-sans);
  -webkit-font-smoothing: antialiased;
}
button, input, select, textarea {
  font: inherit;
  color: inherit;
}
button {
  cursor: pointer;
  touch-action: manipulation;
  border-radius: var(--radius);
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text);
  padding: 8px 14px;
  font-size: 13px;
  font-weight: 500;
  transition: background-color 0.12s ease, border-color 0.12s ease;
}
button:hover:not(:disabled) {
  background: var(--surface-raised);
  border-color: var(--text-dim);
}
button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
button:focus-visible, input:focus, select:focus, textarea:focus {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
input, select, textarea {
  width: 100%;
  background: #090d13;
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: 8px 10px;
  font-size: 13px;
}
input:disabled, select:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
textarea {
  min-height: 180px;
  resize: vertical;
  font: 12px/1.6 var(--font-mono);
}
pre {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  color: var(--text-muted);
  font: 12px/1.6 var(--font-mono);
  background: #090d13;
  padding: 10px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
  margin: 8px 0 0;
}
label {
  display: block;
  font-size: 12px;
  font-weight: 500;
  color: var(--text-muted);
  margin: 14px 0 5px;
}
p { margin: 0; color: var(--text-muted); }
h1, h2, h3 {
  margin: 0;
  font-weight: 600;
  color: var(--text);
}
h2 { font-size: 18px; }
h3 { font-size: 13px; }

.shell {
  max-width: 680px;
  margin: 0 auto;
  padding: 20px 16px 130px;
}
header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: 14px;
  border-bottom: 1px solid var(--border-subtle);
  margin-bottom: 16px;
}
.logo {
  display: flex;
  align-items: baseline;
  gap: 10px;
}
.brand {
  font-size: 16px;
  font-weight: 600;
  letter-spacing: -0.01em;
}
.tagline {
  font-size: 12px;
  color: var(--text-dim);
}
.version {
  font: 11px var(--font-mono);
  color: var(--text-dim);
  background: var(--surface);
  border: 1px solid var(--border-subtle);
  padding: 2px 7px;
  border-radius: var(--radius-sm);
}

.board {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  color: var(--text-muted);
  background: var(--surface);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius);
  padding: 8px 12px;
  margin-bottom: 16px;
}
.board strong {
  font-weight: 500;
  color: #3fb950;
  display: flex;
  align-items: center;
  gap: 6px;
}
.board.offline strong {
  color: #f0883e;
}
#peerMini {
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--text-dim);
}

.tabs {
  display: flex;
  border-bottom: 1px solid var(--border);
  gap: 20px;
  margin-bottom: 20px;
}
.tab {
  background: transparent;
  border: none;
  border-radius: 0;
  padding: 8px 2px 10px;
  font-size: 13px;
  font-weight: 500;
  color: var(--text-muted);
  border-bottom: 2px solid transparent;
  margin-bottom: -1px;
}
.tab:hover:not(:disabled) {
  background: transparent;
  color: var(--text);
  border-color: transparent;
}
.tab[aria-selected="true"] {
  color: var(--text);
  border-bottom-color: #f78166;
}

.screen[hidden] { display: none; }
.heading {
  margin-bottom: 14px;
}
.heading h2 {
  font-size: 16px;
  font-weight: 600;
}
.heading p {
  font-size: 12px;
  margin-top: 2px;
  color: var(--text-dim);
}

.panel {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: 16px;
  margin-bottom: 14px;
}

.device {
  padding: 16px;
}
.device-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--border-subtle);
}
.device-meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.device-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.device-icon {
  width: 22px;
  height: 22px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #58a6ff;
  flex-shrink: 0;
}
.device-icon svg {
  width: 20px;
  height: 20px;
}
.device-meta h2 {
  font-size: 17px;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.device-meta p {
  font-size: 12px;
  color: var(--text-dim);
}
.pill {
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 500;
  padding: 3px 8px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface-raised);
  color: var(--text-muted);
  white-space: nowrap;
}
.device-body {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 16px;
  align-items: center;
  padding-top: 14px;
}
.timer {
  font: 26px/1 var(--font-mono);
  font-weight: 600;
  color: var(--text);
  background: #090d13;
  border: 1px solid var(--border-subtle);
  padding: 8px 12px;
  border-radius: var(--radius-sm);
  letter-spacing: -0.02em;
}
#phaseHelp {
  font-size: 12px;
  line-height: 1.4;
  color: var(--text-muted);
}

.steps {
  display: grid;
  gap: 10px;
}
.step {
  display: flex;
  gap: 12px;
  align-items: flex-start;
  padding: 10px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  background: #090d13;
}
.step .number {
  width: 20px;
  height: 20px;
  flex-shrink: 0;
  display: grid;
  place-items: center;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  font: 11px/1 var(--font-mono);
  color: var(--text-dim);
}
.step.active {
  border-color: var(--border);
  background: var(--surface);
}
.step.active .number {
  color: var(--text);
  background: var(--surface-raised);
  border-color: var(--text-dim);
}
.step h3 {
  font-size: 13px;
  font-weight: 500;
  margin-bottom: 2px;
}
.step p {
  font-size: 12px;
  line-height: 1.4;
  color: var(--text-dim);
}
.hint {
  font-size: 12px;
  color: var(--text-dim);
  padding: 8px 12px;
  background: #090d13;
  border-left: 2px solid var(--border);
  margin: 12px 0 14px;
}
.link-button {
  width: 100%;
  padding: 9px 14px;
}

.hid-state {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--text-muted);
  padding: 10px 12px;
  margin-bottom: 12px;
  border-radius: var(--radius);
  border: 1px solid var(--border);
  background: var(--surface);
}
.hid-state.ready {
  color: #3fb950;
  border-color: #238636;
  background: #0d1a12;
}

.preset-group {
  display: grid;
  gap: 8px;
  margin-bottom: 12px;
}
.preset {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 12px;
  text-align: left;
  padding: 10px 12px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius);
}
.preset .radio {
  width: 14px;
  height: 14px;
  border: 1px solid var(--text-dim);
  border-radius: 50%;
  flex-shrink: 0;
}
.preset.active {
  border-color: #58a6ff;
  background: var(--surface-raised);
}
.preset.active .radio {
  border: 4px solid #58a6ff;
}
.preset strong {
  display: block;
  font-size: 13px;
  font-weight: 500;
}
.preset small {
  display: block;
  font-size: 11px;
  color: var(--text-dim);
  margin-top: 1px;
}
.summary {
  font-size: 12px;
  color: var(--text-muted);
  margin-bottom: 12px;
}
.progress {
  display: flex;
  justify-content: space-between;
  font-size: 11px;
  font-family: var(--font-mono);
  color: var(--text-dim);
  margin-top: 12px;
}
progress {
  width: 100%;
  height: 4px;
  accent-color: #238636;
  margin-top: 6px;
  display: block;
}
.custom-panel[hidden] { display: none; }
.run {
  width: 100%;
  background: var(--accent);
  border-color: #2ea043;
  color: var(--accent-text);
  font-weight: 500;
  padding: 10px 14px;
  margin-top: 10px;
}
.run:hover:not(:disabled) {
  background: var(--accent-hover);
  border-color: #3fb950;
}

.row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}
.save {
  width: 100%;
  margin-top: 16px;
  padding: 9px 14px;
}
.banner {
  font-size: 12px;
  background: var(--warning-surface);
  border: 1px solid var(--warning-border);
  color: #e3b341;
  padding: 9px 12px;
  border-radius: var(--radius);
  margin-bottom: 12px;
}
details {
  border-top: 1px solid var(--border-subtle);
  padding-top: 12px;
  margin-top: 14px;
}
summary {
  cursor: pointer;
  font-size: 12px;
  font-weight: 500;
  color: var(--text-muted);
  user-select: none;
}
summary:hover {
  color: var(--text);
}
.events {
  max-height: 180px;
  overflow: auto;
  font: 11px/1.7 var(--font-mono);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  color: var(--text-muted);
  background: #090d13;
  padding: 10px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
  margin-top: 8px;
}
.network {
  font: 12px/1.6 var(--font-mono);
  color: var(--text-muted);
  background: #090d13;
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
  margin-top: 6px;
}
.footer {
  text-align: center;
  color: var(--text-dim);
  font-size: 11px;
  margin-top: 24px;
  line-height: 1.6;
}

.dock-wrap {
  position: fixed;
  bottom: 0;
  left: 0;
  right: 0;
  background: var(--bg);
  border-top: 1px solid var(--border);
  z-index: 10;
  padding: 10px 16px calc(10px + env(safe-area-inset-bottom));
}
.dock {
  display: grid;
  grid-template-columns: 1.4fr 1fr;
  gap: 10px;
  max-width: 680px;
  margin: 0 auto;
}
.dock button {
  padding: 10px 16px;
  font-size: 13px;
  font-weight: 500;
}
.primary {
  background: var(--accent);
  border-color: #2ea043;
  color: var(--accent-text);
}
.primary:hover:not(:disabled) {
  background: var(--accent-hover);
  border-color: #3fb950;
}
.danger {
  background: var(--danger-surface);
  border-color: var(--danger-border);
  color: #ff7b72;
}
.danger:hover:not(:disabled) {
  background: #381a1d;
  border-color: #6e272b;
}

.toast {
  position: fixed;
  bottom: calc(66px + env(safe-area-inset-bottom));
  left: 16px;
  right: 16px;
  max-width: 680px;
  margin: 0 auto;
  background: #0d1a12;
  border: 1px solid #238636;
  border-radius: var(--radius);
  padding: 10px 14px;
  font-size: 12px;
  color: #3fb950;
  z-index: 20;
}
.toast.error {
  background: var(--danger-surface);
  border-color: var(--danger-border);
  color: #ff7b72;
}
.toast[hidden] { display: none; }

.helper {
  font-size: 11px;
  color: var(--text-dim);
  margin-top: 5px;
}

@media (max-width: 480px) {
  .row { grid-template-columns: 1fr; }
  .device-body { grid-template-columns: 1fr; }
  .tabs { gap: 14px; }
}
</style>
</head>
<body>
<div class="shell">
<header>
  <div class="logo">
    <span class="brand">GARUDA</span>
    <span class="tagline">Powered By: Himkar</span>
  </div>
  <span class="version" id="headerVersion">GARUDA · v1.2.0</span>
</header>

<div class="board offline" id="board">
  <strong id="boardText">● Connecting to GARUDA…</strong>
  <span id="peerMini">PC not connected</span>
</div>

<nav class="tabs" role="tablist" aria-label="GARUDA navigation">
  <button class="tab" id="tab-connect" role="tab" aria-selected="true" aria-controls="connect">Connect</button>
  <button class="tab" id="tab-payloads" role="tab" aria-selected="false" aria-controls="payloads">Payloads</button>
  <button class="tab" id="tab-settings" role="tab" aria-selected="false" aria-controls="settings">Settings</button>
</nav>

<main>
<section class="screen" id="connect" role="tabpanel" aria-labelledby="tab-connect">
  <div class="heading">
    <h2>Connect test PC</h2>
    <p>Discovery advertisement runs automatically on boot.</p>
  </div>
  
  <div class="panel device">
    <div class="device-header">
      <div class="device-meta">
        <div class="device-title-row">
          <span class="device-icon" id="deviceIcon" aria-hidden="true"></span>
          <h2 id="deviceName">Android TV</h2>
        </div>
        <p id="deviceSubtext">Android TV profile · BLE keyboard service</p>
      </div>
      <span class="pill" id="phaseBadge">STARTING</span>
    </div>
    <div class="device-body">
      <div class="timer" id="remaining">--:--</div>
      <p id="phaseHelp">Waiting for the board…</p>
    </div>
  </div>

  <div class="panel steps">
    <div class="step" id="stepDiscover">
      <span class="number">1</span>
      <div>
        <h3>Discover device</h3>
        <p>Timed Swift Pair advertisement broadcast. Tap Start discovery to restart window.</p>
      </div>
    </div>
    <div class="step" id="stepPair">
      <span class="number">2</span>
      <div>
        <h3>Pair on Windows</h3>
        <p>Accept prompt on PC, or pair manually via Settings → Bluetooth → Add device.</p>
      </div>
    </div>
    <div class="step" id="stepHid">
      <span class="number">3</span>
      <div>
        <h3>Encrypted HID connection</h3>
        <p>Once keyboard service is bound, choose payload. No automated typing on connect.</p>
      </div>
    </div>
  </div>

  <p class="hint">Swift Pair prompts require Bluetooth support and notifications enabled on the target Windows PC.</p>
  <button class="link-button" id="openPayloads">Open payload menu →</button>
</section>

<section class="screen" id="payloads" role="tabpanel" aria-labelledby="tab-payloads" hidden>
  <div class="heading">
    <h2>Select payload</h2>
    <p>Pre-configured key sequences and custom scripts.</p>
  </div>
  
  <div class="hid-state" id="hidStatus" role="status">● Pair your PC to enable keyboard input</div>
  
  <div class="preset-group" role="group" aria-label="Payload presets">
    <button class="preset active" data-preset="notepad" aria-pressed="true">
      <span class="radio" aria-hidden="true"></span>
      <span>
        <strong>Notepad + Hello</strong>
        <small>Opens blank Notepad editor and types greeting sequence.</small>
      </span>
    </button>
    <button class="preset" data-preset="ps" aria-pressed="false">
      <span class="radio" aria-hidden="true"></span>
      <span>
        <strong>Custom PowerShell</strong>
        <small>Types your custom powershell commands.</small>
      </span>
    </button>
    <button class="preset" data-preset="custom" aria-pressed="false">
      <span class="radio" aria-hidden="true"></span>
      <span>
        <strong>Custom payload</strong>
        <small>Send custom commands or load text script file.</small>
      </span>
    </button>
  </div>

  <div class="panel" id="payloadCard">
    <p class="summary" id="presetSummary">Opens Notepad, creates a new document and types “Hello From GARUDA”.</p>
    
    <div class="custom-panel" id="psPanel" hidden>
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
        <label for="psText" style="margin-bottom:0;">PowerShell commands</label>
        <select id="psTarget" style="width:auto;padding:3px 8px;font-size:12px;margin:0;">
          <option value="powershell">powershell.exe (Universal)</option>
          <option value="wt">wt.exe powershell (Terminal)</option>
        </select>
      </div>
      <textarea id="psText" maxlength="400" spellcheck="false" placeholder="Enter text or commands to write into Windows PowerShell / Terminal..." style="min-height:90px;">Get-StartApps | Where-Object { $_.Name -match "Chrome|VS Code|Notepad|Spotify" } | ForEach-Object { Start-Process "shell:AppsFolder\$($_.AppID)" }</textarea>
      <div style="display:flex;justify-content:space-between;align-items:center;margin-top:6px;flex-wrap:wrap;gap:6px;">
        <p class="helper" style="margin:0;">Types commands directly into selected Windows shell.</p>
        <label style="font-size:11px;color:var(--text-dim);display:flex;align-items:center;gap:4px;cursor:pointer;">
          <input type="checkbox" id="psAdmin" style="width:auto;margin:0;"> Run as admin (UAC)
        </label>
      </div>
    </div>

    <div class="custom-panel" id="customPanel" hidden>
      <label for="script">Keyboard script</label>
      <textarea id="script" maxlength="512" spellcheck="false" aria-label="Custom HID payload">REM Focus a blank text editor first
STRING Hello From GARUDA
ENTER
DELAY 500
STRING My GARUDA demo.</textarea>
      <p class="helper">Limit: 512 ASCII bytes · up to 64 lines.</p>
      
      <label for="payloadFile">Load script file (.txt)</label>
      <input type="file" id="payloadFile" accept=".txt,text/plain">
      
      <details>
        <summary>Supported commands syntax</summary>
        <pre>STRING &lt;text&gt;
DELAY &lt;ms&gt;
ENTER / TAB / ESC / BACKSPACE
GUI r / CTRL a / SHIFT TAB
ALT F4 / UP / DOWN / LEFT / RIGHT
REM &lt;comment&gt;</pre>
      </details>
    </div>

    <button class="run" id="run" disabled>Run Notepad + Hello →</button>
    
    <div class="progress">
      <span id="payloadStatus">Payload idle</span>
      <span id="payloadSteps">0 / 0</span>
    </div>
    <progress id="progress" max="1" value="0" aria-label="Payload progress"></progress>
    <p class="helper">Each run initiates with a 3-second delay. US English layout required.</p>
  </div>
</section>

<section class="screen" id="settings" role="tabpanel" aria-labelledby="tab-settings" hidden>
  <div class="heading">
    <h2>Configuration</h2>
    <p>Device identity, appearance, and discovery timers.</p>
  </div>
  
  <div class="banner" id="settingsNotice">Waiting for board status…</div>
  
  <form id="configForm" class="panel">
    <label for="identity">Preset identity</label>
    <select id="identity">
      <option value="tv">Android TV</option>
      <option value="appletv">Apple TV</option>
      <option value="keyboard">Keyboard</option>
      <option value="mouse">Mouse</option>
      <option value="gamepad">Gamepad</option>
      <option value="joystick">Joystick</option>
      <option value="pen">Digital Pen</option>
      <option value="airtag">AirTag</option>
      <option value="jiotag">JioTag</option>
      <option value="heart">Heart Rate Sensor</option>
      <option value="custom">Custom device</option>
    </select>

    <label for="name">Bluetooth advertised name</label>
    <input id="name" value="Android TV" maxlength="25" required pattern="[A-Za-z0-9 _\-]{1,25}" autocomplete="off">
    <p class="helper">1–25 characters (alphanumeric, spaces, hyphens, underscores).</p>

    <label for="profile">Device category / appearance</label>
    <select id="profile"></select>

    <div class="row">
      <div>
        <label for="mode">Discovery type</label>
        <select id="mode">
          <option value="swift">Windows Swift Pair</option>
          <option value="beacon">Standard BLE Beacon</option>
        </select>
      </div>
      <div>
        <label for="duration">Advertisement timeout (seconds)</label>
        <input id="duration" type="number" min="5" max="60" step="1" value="30" required>
      </div>
    </div>

    <details>
      <summary>Advanced appearance hex</summary>
      <label for="hex">Appearance hex code</label>
      <input id="hex" value="0x0140" required pattern="(0[xX])?[0-9a-fA-F]{1,4}" autocomplete="off">
      <p class="helper">Sets device class/icon in OS pairing dialogs (e.g. 0x0140 or 0140). Firmware still operates as HID keyboard.</p>
    </details>

    <button class="save" id="save" type="submit" disabled>Settings saved</button>
  </form>

  <form id="wifiForm" class="panel">
    <div class="heading">
      <h2>Wi-Fi Access Point</h2>
      <p>Configure board Wi-Fi SSID and password.</p>
    </div>
    <label for="wifiSsid">Wi-Fi network name (SSID)</label>
    <input id="wifiSsid" maxlength="31" required autocomplete="off">
    <label for="wifiPass">Wi-Fi password (WPA2)</label>
    <input id="wifiPass" type="text" minlength="8" maxlength="63" required autocomplete="off">
    <p class="helper">Password must be at least 8 characters. Board softAP will update immediately.</p>
    <button class="save" id="saveWifi" type="submit" style="margin-top:14px;">Update Wi-Fi credentials</button>
  </form>

  <div class="panel">
    <h3>Access point details</h3>
    <div class="network" id="network">Wi-Fi · http://192.168.4.1</div>
    <p class="helper">Wi-Fi credentials can be changed above or viewed via USB serial ('wifi').</p>
    
    <details>
      <summary>Session parameters</summary>
      <p class="helper">Power-on triggers a single 30s Swift Pair window and 30s cooldown. Active connections persist up to 5 minutes before automatic disconnect.</p>
    </details>

    <button type="button" class="danger" id="forgetBonds" style="width:100%;margin-top:14px;padding:9px 14px;">Reset Bluetooth bonds</button>
  </div>
</section>
</main>

<details class="panel" style="margin-top:20px;">
  <summary>Activity log <span id="sessionCount">· 0 sessions</span></summary>
  <div class="events" id="logs" role="log" aria-label="Firmware events">Waiting for board…</div>
</details>

<div class="footer">
  <div style="font-weight:600;letter-spacing:0.5px;color:var(--text-muted);margin-bottom:2px;">GARUDA</div>
  <div>Powered By: Himkar</div>
  <div style="margin-top:4px;color:var(--text-dim);" id="footerVersion">v1.2.0 · 115200 baud</div>
</div>

</div>

<div id="feedback" class="toast" role="status" aria-live="polite" hidden></div>

<div class="dock-wrap">
  <div class="dock">
    <button class="primary" id="sessionAction" disabled>Start discovery</button>
    <button class="danger" id="abort" disabled>Stop payload</button>
  </div>
</div>

<script>
'use strict';
const $=id=>document.getElementById(id);
let online=false,last=null,dirty=false,dirtyWifi=false,initialized=false,inflight=false,preset='notepad',previousHid=false,toastTimer;
const hex=n=>'0x'+n.toString(16).toUpperCase().padStart(4,'0');
const parseHex=v=>{if(!v)return NaN;const c=v.trim().replace(/^(0x|#)/i,'');return /^[0-9a-fA-F]{1,4}$/.test(c)?parseInt(c,16):NaN;};

const ICONS = {
  tv: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/></svg>',
  keyboard: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="M6 8h.01M10 8h.01M14 8h.01M18 8h.01M6 12h.01M10 12h.01M14 12h.01M18 12h.01M8 16h8"/></svg>',
  mouse: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="6" y="3" width="12" height="18" rx="6"/><path d="M12 3v5"/></svg>',
  gamepad: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="6" y1="12" x2="10" y2="12"/><line x1="8" y1="10" x2="8" y2="14"/><line x1="15" y1="13" x2="15.01" y2="13"/><line x1="18" y1="11" x2="18.01" y2="11"/><rect x="2" y="6" width="20" height="12" rx="6"/></svg>',
  joystick: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 17a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v2a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-2z"/><path d="M6 15v-2"/><path d="M12 15V9"/><circle cx="12" cy="6" r="3"/></svg>',
  pen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 19l7-7 3 3-7 7-3-3z"/><path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18"/></svg>',
  tag: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3"/><path d="M12 3a9 9 0 0 1 9 9"/></svg>',
  heart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>',
  generic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6.5 6.5l11 11L12 23V1l5.5 5.5-11 11"/></svg>'
};

const PRESETS = {
  tv: { name: 'Android TV', appearance: 0x0140, profile: '320' },
  appletv: { name: 'Apple TV', appearance: 0x0280, profile: '640' },
  keyboard: { name: 'Keyboard', appearance: 0x03C1, profile: '961' },
  mouse: { name: 'Mouse', appearance: 0x03C2, profile: '962' },
  gamepad: { name: 'Gamepad', appearance: 0x03C4, profile: '964' },
  joystick: { name: 'Joystick', appearance: 0x03C3, profile: '963' },
  pen: { name: 'Digital Pen', appearance: 0x03C7, profile: '967' },
  airtag: { name: 'AirTag', appearance: 0x0200, profile: '512' },
  jiotag: { name: 'JioTag', appearance: 0x0200, profile: '512' },
  heart: { name: 'Heart Rate', appearance: 0x0340, profile: '832' }
};

function getDeviceIcon(appearance, name) {
  const n = (name || '').toLowerCase();
  if (appearance === 0x0140 || n.includes('tv')) return ICONS.tv;
  if (appearance === 0x0280) return ICONS.tv;
  if (appearance === 0x03C1 || n.includes('keyboard')) return ICONS.keyboard;
  if (appearance === 0x03C2 || n.includes('mouse')) return ICONS.mouse;
  if (appearance === 0x03C4 || n.includes('gamepad')) return ICONS.gamepad;
  if (appearance === 0x03C3 || n.includes('joystick')) return ICONS.joystick;
  if (appearance === 0x03C7 || n.includes('pen')) return ICONS.pen;
  if (appearance === 0x0200 || appearance === 0x0240 || n.includes('tag')) return ICONS.tag;
  if (appearance === 0x0340 || n.includes('heart')) return ICONS.heart;
  return ICONS.generic;
}

function tab(name){for(const id of ['connect','payloads','settings']){$(id).hidden=id!==name;$('tab-'+id).setAttribute('aria-selected',String(id===name));}window.scrollTo(0,0);}
for(const id of ['connect','payloads','settings'])$('tab-'+id).onclick=()=>tab(id);
$('openPayloads').onclick=()=>tab('payloads');
function announce(text,error=false){clearTimeout(toastTimer);$('feedback').textContent=text;$('feedback').classList.toggle('error',error);$('feedback').hidden=false;toastTimer=setTimeout(()=>$('feedback').hidden=true,error?10000:4500);}
function config(){const appVal=parseHex($('hex').value);return {action:'configure',name:$('name').value,appearance:isNaN(appVal)?0x0140:appVal,duration:Number($('duration').value),swift:$('mode').value==='swift'};}
function changed(){dirty=true;buttons();}
function choosePreset(value){
  preset=value;
  for(const el of document.querySelectorAll('[data-preset]')){
    const yes=el.dataset.preset===preset;
    el.classList.toggle('active',yes);
    el.setAttribute('aria-pressed',String(yes));
  }
  $('psPanel').hidden=preset!=='ps';
  $('customPanel').hidden=preset!=='custom';
  $('presetSummary').textContent=preset==='notepad'?'Opens Notepad, creates a new document and types “Hello From GARUDA”.':preset==='ps'?'Opens PowerShell / Windows Terminal and automatically types the custom commands entered below.':'Review your script, then choose Run. Loading a file does not execute it.';
  $('run').textContent=preset==='notepad'?'Run Notepad + Hello →':preset==='ps'?'Run Custom PS →':'Run custom payload →';
  buttons();
}
for(const el of document.querySelectorAll('[data-preset]'))el.onclick=()=>choosePreset(el.dataset.preset);
function buttons(){const idle=online&&last&&last.ready&&last.phase==='idle';const hid=online&&last&&last.hidReady&&!last.payloadActive&&!inflight;$('run').disabled=!hid;$('abort').disabled=!online||!last||!last.payloadActive||inflight;for(const id of ['identity','name','mode','duration','profile','hex'])$(id).disabled=!idle||inflight;$('save').disabled=!idle||!dirty||inflight;$('save').textContent=dirty?'Save device settings':'Settings saved';$('settingsNotice').textContent=!online?'Connect to GARUDA Wi-Fi to edit settings.':idle?'Ready to edit. Changes apply to this session.':'Use the bottom button to stop discovery or disconnect first.';$('sessionAction').textContent=!last||last.phase==='idle'?'Start discovery':last.phase==='connected'?'Disconnect PC':last.phase==='disconnecting'?'Disconnecting…':'Stop discovery';$('sessionAction').className=last&&last.phase!=='idle'?'danger':'primary';$('sessionAction').disabled=!online||!last||!last.ready||inflight||dirty||['starting','recovering','disconnecting'].includes(last.phase);for(const el of document.querySelectorAll('[data-preset]'))el.disabled=Boolean(last&&last.payloadActive);}

$('identity').onchange=()=>{
  const val=$('identity').value;
  if(PRESETS[val]){
    $('name').value=PRESETS[val].name;
    $('hex').value=hex(PRESETS[val].appearance);
    $('profile').value=PRESETS[val].profile;
  }
  changed();
};

$('profile').onchange=()=>{
  if($('profile').value!=='custom'){
    $('hex').value=hex(Number($('profile').value));
  }
  changed();
};

$('hex').oninput=()=>{
  const n=parseHex($('hex').value);
  if(!isNaN(n)){
    $('profile').value=[...$('profile').options].some(o=>Number(o.value)===n)?String(n):'custom';
  }else{
    $('profile').value='custom';
  }
  changed();
};

$('name').oninput=()=>{
  const match=Object.keys(PRESETS).find(k=>PRESETS[k].name===$('name').value);
  $('identity').value=match||'custom';
  changed();
};
for(const id of ['duration','mode'])$(id).oninput=changed;

async function command(body){if(inflight)return;inflight=true;buttons();try{const r=await fetch('/api/control',{method:'POST',headers:{'Content-Type':'application/json','X-Demo-Control':'1'},body:JSON.stringify(body),signal:AbortSignal.timeout(5000)});const text=await r.text();if(!r.ok)throw new Error(text);if(body.action==='configure')dirty=false;if(body.action==='wifi_config')dirtyWifi=false;announce('Request sent. Watch live status and activity log.');}catch(e){announce('Request not confirmed: '+e.message,true);}finally{inflight=false;buttons();}}

$('configForm').onsubmit=e=>{e.preventDefault();if($('configForm').reportValidity())command(config());};
$('sessionAction').onclick=()=>command({action:last&&last.phase==='idle'?'start':'stop'});
$('abort').onclick=()=>command({action:'abort'});
$('forgetBonds').onclick=()=>command({action:'forget'});

const checkWifiDirty=()=>{const curSsid=$('wifiSsid').value.trim();const curPass=$('wifiPass').value;const origSsid=(last&&last.ssid)||'';const origPass=(last&&last.password)||'';return (curSsid!==origSsid)||(origPass&&curPass!==origPass);};
$('wifiSsid').oninput=()=>{dirtyWifi=checkWifiDirty();};
$('wifiPass').oninput=()=>{dirtyWifi=checkWifiDirty();};
$('wifiForm').onsubmit=e=>{
  e.preventDefault();
  const ssid=$('wifiSsid').value.trim();
  const password=$('wifiPass').value;
  if(!ssid||ssid.length>31){announce('SSID must be 1-31 characters.',true);return;}
  if(!password||password.length<8||password.length>63){announce('Password must be 8-63 characters.',true);return;}
  command({action:'wifi_config',ssid,password});
};

$('run').onclick=()=>{
  const body={action:'run',preset};
  if(preset==='custom'){
    const script=$('script').value;
    if(!script.trim()||script.length>512||/[^\x09\x0A\x0D\x20-\x7E]/.test(script)){
      announce('Use a non-empty ASCII script, maximum 512 bytes.',true);
      return;
    }
    body.script=script;
  } else if(preset==='ps'){
    const text=$('psText').value;
    if(!text.trim()||/[^\x09\x0A\x0D\x20-\x7E]/.test(text)){
      announce('Enter printable ASCII text to type.',true);
      return;
    }
    const lines=text.split(/\r?\n/).filter(l=>l.length>0);
    const target=$('psTarget')?$('psTarget').value:'powershell';
    const asAdmin=$('psAdmin')&&$('psAdmin').checked;
    let script='GUI r\nDELAY 700\n';
    if(target==='wt'){
      script+='STRING wt powershell\n';
    } else {
      script+='STRING powershell\n';
    }
    script+='DELAY 300\n';
    if(asAdmin){
      script+='CTRL SHIFT ENTER\nDELAY 800\nLEFT\nDELAY 300\nENTER\nDELAY 2500\n';
    } else {
      script+='ENTER\nDELAY 1800\n';
    }
    for(const l of lines){
      script+='STRING '+l+'\nENTER\n';
    }
    if(script.length>512){
      announce('Payload exceeds 512 bytes limit. Please reduce text length.',true);
      return;
    }
    body.preset='custom';
    body.script=script;
  }
  command(body);
};
$('payloadFile').onchange=async()=>{const file=$('payloadFile').files[0];if(!file)return;if(file.size>512){announce('File exceeds 512 bytes.',true);return;}const text=await file.text();if(/[^\x09\x0A\x0D\x20-\x7E]/.test(text)){announce('Use an ASCII .txt payload.',true);return;}$('script').value=text;announce('File loaded. Choose Run when you are ready.');};

function render(){
  const s=last;
  $('board').classList.remove('offline');
  $('boardText').textContent='● Connected to GARUDA';
  $('peerMini').textContent=s.hidReady?'PC · HID ready':s.phase==='connected'?'PC · pairing':'PC not connected';
  if(s.version){
    const chip=(s.chip||'').toUpperCase().replace('ESP32S3','ESP32-S3').replace('ESP32C5','ESP32-C5');
    const label=chip?chip+' · v'+s.version:'GARUDA · v'+s.version;
    $('headerVersion').textContent=label;
    $('footerVersion').textContent='v'+s.version+(chip?' · '+chip:'')+' · 115200 baud';
  }
  $('deviceName').textContent=s.name;
  $('deviceIcon').innerHTML=getDeviceIcon(s.appearance,s.name);
  $('deviceSubtext').textContent=s.name+' profile · BLE keyboard service';
  $('phaseBadge').textContent=s.phase==='advertising'?'DISCOVERABLE':s.phase.toUpperCase();
  $('remaining').textContent=String(Math.floor(s.remaining/60)).padStart(2,'0')+':'+String(s.remaining%60).padStart(2,'0');
  $('phaseHelp').textContent=s.phase==='advertising'?'Broadcasting Swift Pair beacon. Check Windows action center.':s.phase==='cooldown'?'Discovery window closed. Pairing available during cooldown.':s.phase==='connected'?(s.hidReady?'Keyboard connection active. Ready to trigger payload.':'PC connected. Completing HID handshake.'):s.phase==='idle'?'Discovery inactive. Tap Start discovery to broadcast.':'Waiting for board…';
  $('stepDiscover').classList.toggle('active',['advertising','cooldown'].includes(s.phase));
  $('stepPair').classList.toggle('active',s.phase==='connected'&&!s.hidReady);
  $('stepHid').classList.toggle('active',Boolean(s.hidReady));
  $('hidStatus').classList.toggle('ready',Boolean(s.hidReady));
  $('hidStatus').textContent=s.hidReady?'● HID ready · encrypted keyboard active':s.phase==='connected'?'● Connected · awaiting keyboard handshake':'● Pair PC to enable keyboard controls';
  $('payloadStatus').textContent='Payload '+s.payloadPhase;
  $('payloadSteps').textContent=s.payloadProgress+' / '+s.payloadTotal;
  $('progress').max=Math.max(1,s.payloadTotal);
  $('progress').value=s.payloadProgress;
  $('sessionCount').textContent='· '+s.sessions+' sessions';
  $('logs').textContent=s.logs.join('\n')||'No events logged.';
  $('network').textContent=s.ssid+'\nhttp://192.168.4.1';
  if(s.hidReady&&!previousHid)tab('payloads');
  previousHid=Boolean(s.hidReady);
}

async function poll(){
  try{
    const r=await fetch('/api/status',{cache:'no-store',signal:AbortSignal.timeout(4000)});
    if(!r.ok)throw new Error('Status unavailable');
    last=await r.json();
    online=true;
    if(!initialized){
      $('profile').replaceChildren();
      for(const p of last.profiles){
        const o=document.createElement('option');
        o.value=p.value;
        o.textContent=p.label+' · '+hex(p.value);
        $('profile').append(o);
      }
      const custom=document.createElement('option');
      custom.value='custom';
      custom.textContent='Custom hex';
      $('profile').append(custom);
      initialized=true;
    }
    if(!dirty){
      $('name').value=last.name;
      const match=Object.keys(PRESETS).find(k=>PRESETS[k].name===last.name);
      $('identity').value=match||'custom';
      $('mode').value=last.swift?'swift':'beacon';
      $('duration').value=last.duration;
      $('hex').value=hex(last.appearance);
      $('profile').value=last.profiles.some(p=>p.value===last.appearance)?String(last.appearance):'custom';
    }
    if(!dirtyWifi&&last.ssid){
      $('wifiSsid').value=last.ssid;
      if(last.password)$('wifiPass').value=last.password;
    }
    render();
  }catch(e){
    online=false;
    $('board').classList.add('offline');
    $('boardText').textContent='● GARUDA offline';
    $('peerMini').textContent='Reconnect GARUDA Wi-Fi';
    $('hidStatus').classList.remove('ready');
    $('hidStatus').textContent='● Board offline · keyboard actions unavailable';
    $('phaseBadge').textContent='OFFLINE';
    $('remaining').textContent='--:--';
    $('phaseHelp').textContent='Connect to board Wi-Fi access point and reload.';
  }finally{
    buttons();
    setTimeout(poll,1000);
  }
}
choosePreset('notepad');poll();
</script>
</body>
</html>)rawliteral";

static void printMenu() {
  Serial.println("\n+--------------------------------------+");
  Serial.println("| HIMKAR OS v2.0 / USB 115200          |");
  Serial.println("+--------------------------------------+");
  Serial.println(" status            Link + BLE state line");
  Serial.println(" json status       JSON telemetry");
  Serial.println(" led <off|on|slow|fast|pulse>");
  Serial.println(" led blink [ms]    Custom blink interval (30-10000)");
  Serial.println(" pin <gpio>        Set active LED GPIO (safe pins)");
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
    else if (m == "slow" || m == "2") { ledBlinkMs = 500; setLedMode(2); }
    else if (m == "fast" || m == "3") { ledBlinkMs = 120; setLedMode(3); }
    else if (m == "pulse" || m == "4") setLedMode(4);
    else if (m.startsWith("blink")) {
      int sp = m.indexOf(' ');
      if (sp > 0) {
        int ms = m.substring(sp + 1).toInt();
        if (ms >= 30 && ms <= 10000) {
          ledBlinkMs = ms;
          prefs.putInt("ledBlinkMs", ledBlinkMs);
        }
      }
      setLedMode(2);
      Serial.printf("OK: LED blinking every %d ms\n", ledBlinkMs);
      return;
    }
    Serial.println("OK: LED mode -> " + String(ledModeName(ledMode)));
  } else if (low.startsWith("blink")) {
    int sp = low.indexOf(' ');
    if (sp > 0) {
      int ms = low.substring(sp + 1).toInt();
      if (ms >= 30 && ms <= 10000) {
        ledBlinkMs = ms;
        prefs.putInt("ledBlinkMs", ledBlinkMs);
      }
    }
    setLedMode(2);
    Serial.printf("OK: LED blinking every %d ms\n", ledBlinkMs);
  } else if (low.startsWith("pin ")) {
    int p = low.substring(4).toInt();
    if (!isSafeGpio(p)) {
      Serial.println("ERR: Pin not in safe GPIO list.");
    } else {
      digitalWrite(ledPin, LOW);
      ledPin = p;
      pinMode(ledPin, OUTPUT);
      prefs.putInt("ledPin", ledPin);
      Serial.printf("OK: LED pin -> GPIO %d\n", ledPin);
    }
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

/* ============================================================
   Device dashboard API (Maricha-style web UI)
   GET  /api/status   -> JSON state
   POST /api/control  -> configure | start | stop | abort | forget | wifi_config | run
   ============================================================ */

static int jsonValuePos(const String& body, const String& key) {
  int k = body.indexOf("\"" + key + "\"");
  if (k < 0) return -1;
  int c = body.indexOf(':', k + key.length() + 2);
  if (c < 0) return -1;
  int v = c + 1;
  while (v < (int)body.length() && (body[v] == ' ' || body[v] == '\t')) v++;
  return v;
}

static String jsonGetStr(const String& body, const String& key, const String& def = "") {
  int v = jsonValuePos(body, key);
  if (v < 0 || body[v] != '"') return def;
  String out;
  v++;
  while (v < (int)body.length()) {
    char ch = body[v++];
    if (ch == '"') break;
    if (ch == '\\' && v < (int)body.length()) {
      char e = body[v++];
      if (e == 'n') out += '\n';
      else if (e == 'r') out += '\r';
      else if (e == 't') out += '\t';
      else if (e == 'u' && v + 4 <= (int)body.length()) {
        long cp = strtol(body.substring(v, v + 4).c_str(), nullptr, 16);
        v += 4;
        out += (cp > 0 && cp < 0x80) ? (char)cp : '?';
      } else out += e;
    } else out += ch;
  }
  return out;
}

static long jsonGetNum(const String& body, const String& key, long def) {
  int v = jsonValuePos(body, key);
  if (v < 0) return def;
  return body.substring(v).toInt();
}

static bool jsonGetBool(const String& body, const String& key, bool def) {
  int v = jsonValuePos(body, key);
  if (v < 0) return def;
  if (body.startsWith("true", v)) return true;
  if (body.startsWith("false", v)) return false;
  return def;
}

static long bleRemainingSec() {
  if (!bleAdvActive || bleDurationSec <= 0) return 0;
  long elapsed = (long)((millis() - bleAdvStartMs) / 1000UL);
  long left = bleDurationSec - elapsed;
  return left > 0 ? left : 0;
}

static String buildDashStatusJson() {
  static const struct { const char* label; uint16_t value; } PROFILES[] = {
    { "Android TV", 0x0140 }, { "Apple TV", 0x0280 }, { "Keyboard", 0x03C1 },
    { "Mouse", 0x03C2 }, { "Gamepad", 0x03C4 }, { "Joystick", 0x03C3 },
    { "Digital Pen", 0x03C7 }, { "AirTag", 0x0200 }, { "Heart Rate", 0x0340 },
  };
  String j = "{";
  j += "\"version\":\"2.0\",";
  j += "\"chip\":\"" + String(ESP.getChipModel()) + "\",";
  j += "\"name\":\"" + jsonEscape(bleName) + "\",";
  j += "\"appearance\":" + String(bleAppearance) + ",";
  j += "\"profiles\":[";
  for (size_t i = 0; i < sizeof(PROFILES) / sizeof(PROFILES[0]); i++) {
    if (i) j += ",";
    j += "{\"label\":\"" + String(PROFILES[i].label) + "\",\"value\":" + String(PROFILES[i].value) + "}";
  }
  j += "],";
  j += "\"phase\":\"" + blePhase() + "\",";
  j += "\"ready\":true,";
  j += "\"hidReady\":" + String(bleConnected && hidInput ? "true" : "false") + ",";
  bool running = hidStepIdx < hidSteps.size();
  j += "\"payloadActive\":" + String(running ? "true" : "false") + ",";
  j += "\"payloadPhase\":\"" + String(running ? "running" : "idle") + "\",";
  j += "\"payloadProgress\":" + String((unsigned)hidStepIdx) + ",";
  j += "\"payloadTotal\":" + String((unsigned)hidSteps.size()) + ",";
  j += "\"remaining\":" + String(bleRemainingSec()) + ",";
  j += "\"sessions\":" + String(bleSessions) + ",";
  j += "\"logs\":[";
  for (int i = 0; i < eventCount; i++) {
    int idx = (eventHead - eventCount + i + EVENT_RING) % EVENT_RING;
    if (i) j += ",";
    j += "\"" + jsonEscape(eventRing[idx]) + "\"";
  }
  j += "],";
  j += "\"ssid\":\"" + jsonEscape(apSsid) + "\",";
  j += "\"password\":\"" + jsonEscape(apPass) + "\",";
  j += "\"swift\":" + String(bleMode.equalsIgnoreCase("swift") ? "true" : "false") + ",";
  j += "\"duration\":" + String(bleDurationSec);
  j += "}";
  return j;
}

static void dashRunScript(const String& script) {
  payloadLines.clear();
  int start = 0;
  while (start <= (int)script.length()) {
    int nl = script.indexOf('\n', start);
    if (nl < 0) { payloadLines.push_back(script.substring(start)); break; }
    payloadLines.push_back(script.substring(start, nl));
    start = nl + 1;
  }
  payloadCompile();
}

static void dashConfigure(const String& body) {
  String nm = jsonGetStr(body, "name");
  nm.trim();
  if (nm.length()) {
    bleName = nm.substring(0, 24);
    prefs.putString("bleName", bleName);
    if (bleStackUp) esp_ble_gap_set_device_name(bleName.c_str());
  }
  long ap = jsonGetNum(body, "appearance", -1);
  if (ap > 0 && ap <= 0xFFFF) { bleAppearance = (uint16_t)ap; prefs.putInt("appearance", bleAppearance); }
  long dur = jsonGetNum(body, "duration", -1);
  if (dur >= 0) { bleDurationSec = dur > 3600 ? 3600 : dur; prefs.putLong("duration", bleDurationSec); }
  bleMode = jsonGetBool(body, "swift", true) ? "swift" : "beacon";
  prefs.putString("bleMode", bleMode);
  pushEvent("Identity saved: " + bleName);
  if (bleAdvActive) bleApplyAdv();
}

static void handleControl(const String& body) {
  String action = jsonGetStr(body, "action");
  action.toLowerCase();
  if (action == "configure") {
    dashConfigure(body);
  } else if (action == "start") {
    bleStartHid();
    bleAdvActive = true;
    bleApplyAdv();
    pushEvent("Discovery started");
  } else if (action == "stop") {
    bleStopAdv();
    pushEvent("Discovery stopped");
  } else if (action == "abort") {
    hidSteps.clear();
    hidStepIdx = 0;
    hidKeyDown = false;
    pushEvent("Payload stopped");
  } else if (action == "forget") {
    bleForgetBonds();
  } else if (action == "wifi_config") {
    String ssid = jsonGetStr(body, "ssid");
    String pass = jsonGetStr(body, "password");
    ssid.trim();
    if (ssid.length() >= 1 && ssid.length() <= 31 && pass.length() >= 8 && pass.length() <= 63) {
      apSsid = ssid;
      apPass = pass;
      prefs.putString("ssid", apSsid);
      prefs.putString("pass", apPass);
      WiFi.softAPdisconnect(true);
      WiFi.softAP(apSsid.c_str(), apPass.c_str());
      pushEvent("Wi-Fi AP updated: " + apSsid);
    }
  } else if (action == "run") {
    String preset = jsonGetStr(body, "preset");
    String script = jsonGetStr(body, "script");
    if (preset == "notepad") {
      script = "GUI r\nDELAY 700\nSTRING notepad\nENTER\nDELAY 900\nSTRING Hello From GARUDA\nENTER";
    }
    if (script.length()) dashRunScript(script);
  }
}

void setup() {
  Serial.begin(115200);
  delay(150);

  prefs.begin("garuda", false);
  ledPin = prefs.getInt("ledPin", 2);
  if (!isSafeGpio(ledPin)) ledPin = 2;
  ledBlinkMs = prefs.getInt("ledBlinkMs", 500);
  if (ledBlinkMs < 30 || ledBlinkMs > 10000) ledBlinkMs = 500;
  pinMode(ledPin, OUTPUT);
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
  server.on("/api/status", HTTP_GET, []() { server.send(200, "application/json", buildDashStatusJson()); });
  server.on("/api/control", HTTP_POST, []() {
    handleControl(server.arg("plain"));
    server.send(200, "text/plain", "OK");
  });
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
    unsigned long interval = (ledMode == 3) ? 120UL : (unsigned long)ledBlinkMs;
    if (now - lastLedMs >= interval) {
      lastLedMs = now;
      ledState = !ledState;
      digitalWrite(ledPin, ledState ? HIGH : LOW);
    }
  } else if (ledMode == 4) {
    unsigned long phase = now % 1200;
    bool on = (phase < 90) || (phase >= 200 && phase < 290);
    digitalWrite(ledPin, on ? HIGH : LOW);
  }
}
