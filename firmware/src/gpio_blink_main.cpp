#include <Arduino.h>
#include <Preferences.h>

static Preferences prefs;
static int ledPin = 2;
static int blinkIntervalMs = 500;
static int ledMode = 2; // 0=off, 1=on, 2=blink, 3=pulse
static bool ledState = false;
static unsigned long lastToggleMs = 0;
static String inputLine;

static void printHelp() {
  Serial.println("\n=== GARUDA GPIO & LED Tester (115200 baud) ===");
  Serial.println("Commands:");
  Serial.println("  help              Show this menu");
  Serial.println("  info              Show chip, flash, heap & LED settings");
  Serial.println("  on                Solid LED ON");
  Serial.println("  off               Solid LED OFF");
  Serial.println("  blink [ms]        Continuous blink (default 500 ms)");
  Serial.println("  fast              Fast blink (120 ms)");
  Serial.println("  slow              Slow blink (800 ms)");
  Serial.println("  pulse             Double-heartbeat pulse");
  Serial.println("  pin <gpio>        Set active LED GPIO pin (e.g. pin 2)");
  Serial.println("  gpio <p> <0|1|r>  Write LOW/HIGH or read a GPIO pin");
  Serial.println("  reboot            Restart ESP32\n");
}

static void printInfo() {
  Serial.printf("GARUDA-GPIO | Chip:%s Rev:%d | CPU:%dMHz | Heap:%u B | Flash:%u MB | Pin:GPIO%d | Mode:%d | Interval:%dms\n",
                ESP.getChipModel(), ESP.getChipRevision(), ESP.getCpuFreqMHz(),
                ESP.getFreeHeap(), ESP.getFlashChipSize() / (1024 * 1024),
                ledPin, ledMode, blinkIntervalMs);
}

static void handleCommand(String cmd) {
  cmd.trim();
  if (cmd.isEmpty()) return;

  String lower = cmd;
  lower.toLowerCase();

  if (lower == "help" || lower == "menu") {
    printHelp();
  } else if (lower == "info" || lower == "status") {
    printInfo();
  } else if (lower == "on") {
    ledMode = 1;
    digitalWrite(ledPin, HIGH);
    Serial.println("OK: LED ON");
  } else if (lower == "off") {
    ledMode = 0;
    digitalWrite(ledPin, LOW);
    Serial.println("OK: LED OFF");
  } else if (lower == "fast") {
    ledMode = 2;
    blinkIntervalMs = 120;
    Serial.println("OK: Fast blink (120 ms)");
  } else if (lower == "slow") {
    ledMode = 2;
    blinkIntervalMs = 800;
    Serial.println("OK: Slow blink (800 ms)");
  } else if (lower == "pulse") {
    ledMode = 3;
    Serial.println("OK: Heartbeat pulse mode");
  } else if (lower.startsWith("blink")) {
    ledMode = 2;
    int sp = lower.indexOf(' ');
    if (sp > 0) {
      int ms = lower.substring(sp + 1).toInt();
      if (ms >= 30 && ms <= 10000) blinkIntervalMs = ms;
    }
    Serial.printf("OK: Blinking every %d ms\n", blinkIntervalMs);
  } else if (lower.startsWith("pin ")) {
    int p = lower.substring(4).toInt();
    if (p >= 0 && p <= 33) {
      digitalWrite(ledPin, LOW);
      ledPin = p;
      pinMode(ledPin, OUTPUT);
      prefs.putInt("ledPin", ledPin);
      Serial.printf("OK: LED pin set to GPIO %d\n", ledPin);
    } else {
      Serial.println("ERR: Use GPIO 0..33");
    }
  } else if (lower.startsWith("gpio ")) {
    int sp1 = cmd.indexOf(' ', 5);
    if (sp1 > 5) {
      int p = cmd.substring(5, sp1).toInt();
      String act = cmd.substring(sp1 + 1);
      act.trim();
      act.toLowerCase();
      if (p >= 0 && p <= 39) {
        if (act == "r" || act == "read") {
          pinMode(p, INPUT);
          Serial.printf("GPIO %d = %d\n", p, digitalRead(p));
        } else if (act == "1" || act == "high") {
          pinMode(p, OUTPUT);
          digitalWrite(p, HIGH);
          Serial.printf("GPIO %d -> HIGH\n", p);
        } else if (act == "0" || act == "low") {
          pinMode(p, OUTPUT);
          digitalWrite(p, LOW);
          Serial.printf("GPIO %d -> LOW\n", p);
        }
      }
    }
  } else if (lower == "reboot") {
    Serial.println("Rebooting...");
    delay(100);
    ESP.restart();
  } else {
    Serial.println("Unknown command. Type 'help'.");
  }
}

void setup() {
  Serial.begin(115200);
  prefs.begin("garuda-gpio", false);
  ledPin = prefs.getInt("ledPin", 2);
  pinMode(ledPin, OUTPUT);
  delay(200);
  printHelp();
  printInfo();
}

void loop() {
  while (Serial.available()) {
    char c = (char)Serial.read();
    if (c == '\n' || c == '\r') {
      handleCommand(inputLine);
      inputLine = "";
    } else if (inputLine.length() < 120) {
      inputLine += c;
    }
  }

  unsigned long now = millis();
  if (ledMode == 2 && now - lastToggleMs >= (unsigned long)blinkIntervalMs) {
    lastToggleMs = now;
    ledState = !ledState;
    digitalWrite(ledPin, ledState ? HIGH : LOW);
  } else if (ledMode == 3) {
    unsigned long phase = now % 1200;
    bool on = (phase < 90) || (phase >= 200 && phase < 290);
    digitalWrite(ledPin, on ? HIGH : LOW);
  }
}
