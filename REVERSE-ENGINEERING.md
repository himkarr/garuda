# Maricha → Garuda · Reverse-Engineering Report

Static analysis of the pre-compiled Maricha v1.2.0 firmware (ESP32-WROOM-32U
build), performed on the binaries in the original `maricha/` folder without
modifying them.

## 1. Image facts

| Property | Value |
| --- | --- |
| Target | ESP32 (classic), 4 MB flash, DIO, 40 MHz |
| ESP-IDF | **v5.5.2** |
| App version | **1.2.0** (compiled Nov 12 2026) |
| Project name | `c5_demo_console` → patched to `garuda_firmware` |
| Entry point | `0x400812c0` |
| App size | 994,464 bytes (0xF2CA0) |
| App checksum | 0x9D XOR checksum + trailing SHA256 |

### Partition table (`partition-table.bin`)

| Label | Type | Offset | Size |
| --- | --- | --- | --- |
| `nvs` | data/nvs | 0x009000 | 24 KB |
| `phy_init` | data/phy | 0x00F000 | 4 KB |
| `factory` | app | 0x010000 | 1500 KB |

There is **no SPIFFS/LittleFS partition** — the entire web dashboard is
compiled into the application image (DROM), which is why it can be extracted
verbatim.

### Segments

| # | Length | Load address | Region |
| --- | --- | --- | --- |
| 0 | 0x294C8 | 0x3F400020 | DROM (strings, web UI, app descriptor) |
| 1 | 0x05FEC | 0x3FFBDB60 | DRAM |
| 2 | 0x00B34 | 0x40080000 | IRAM |
| 3 | 0xA5EE8 | 0x400D0020 | IROM (code) |
| 4 | 0x1CD44 | 0x40080B34 | IRAM |
| 5 | 0x00020 | 0x50000000 | RTC data |

## 2. Embedded web dashboard

- 37,302 bytes of plaintext HTML at file offset `0x14789`, one inline
  `<style>` and one inline `<script>` (single-page app).
- Served over the SoftAP at `http://192.168.4.1`.
- HTTP API surface:
  - `GET /api/status` → device state (ssid, password, version, chip,
    appearance, profiles, phase, hidReady, payloadActive, …)
  - `POST /api/control` with actions: `run`, `abort`, `configure`, `forget`,
    `wifi_config`
- The dashboard has **no login or token**; anyone connected to the AP can
  control the device.

## 3. BLE identity profiles (from the embedded JS)

| Key | Name | Appearance | Profile |
| --- | --- | --- | --- |
| `tv` | Android TV | 0x0140 | 320 |
| `appletv` | Apple TV | 0x0280 | 640 |
| `keyboard` | Keyboard | 0x03C1 | 961 |
| `mouse` | Mouse | 0x03C2 | 962 |
| `gamepad` | Gamepad | 0x03C4 | 964 |
| `joystick` | Joystick | 0x03C3 | 963 |
| `pen` | Digital Pen | 0x03C7 | 967 |
| `airtag` | AirTag | 0x0200 | 512 |
| `jiotag` | JioTag | 0x0200 | 512 |
| `heart` | Heart Rate | 0x0340 | 832 |

Important design detail found in the firmware strings: *"Firmware always
exposes a keyboard; appearance changes its category only."* The spoofing is
cosmetic — the HID descriptor is always a keyboard.

## 4. Serial CLI (115200 baud)

```
help / menu       command summary
1 / start         start timed advertising
0 / stop          stop advertising / disconnect
2 / status        live status
3 / profiles      list appearances
name <text>       set BLE name (1-25 chars)
name tv           Android TV identity shortcut
appearance <hex>  set raw appearance
duration <sec>    discovery window (5-60 s)
mode swift        Microsoft Swift Pair
mode beacon       standard BLE beacon
wifi              show AP details
wifi set <ssid> <pass>   update AP (password min 8)
4 / hid           HID preset / payload menu
5 / hello         Notepad + Hello preset
typehello         type into focused app
payload begin     interactive script entry, finish with END (max 512 bytes)
payload run       run stored script
abort             stop payload, release keys
forget            clear BLE bonds while idle
```

## 5. Defaults & security observations

- SoftAP SSID `Maricha-XXYY` (last MAC bytes), default password
  `12345678`, dashboard at `192.168.4.1` over plain HTTP.
- Bond keys live in the `nvs` partition (`forget` clears them).
- The HID payload engine can type arbitrary keystrokes on a paired host:
  treat pairing as full input trust. Payloads are limited to 512 bytes per
  script but can be run repeatedly.
- No OTA path is exposed in the UI, so updates require USB flashing.

## 6. Binary patch performed

`firmware/esp32-wroom-32u/uart/app.bin` in the Garuda folder is a patched copy:

- 23 × `MARICHA` → `GARUDA` (same 7-byte width, NUL or space padded)
- AP SSID template `Maricha-%02X%02X` → `Garuda-%02X%02X`
- App descriptor project name `c5_demo_console` → `garuda_firmware`
- XOR checksum recomputed (0x9D → 0xD5), trailing SHA256 rewritten

Validated with `esptool image-info`:

```
Checksum: 0xd5 (valid)
Validation hash: 23ec5813…cd66 (valid)
Project name: garuda_firmware
App version: 1.2.0
```

Reproduce with `tools/patch_firmware.py input.bin output.bin`.

## 7. What this enables (and what it doesn't)

- ✅ Rebranded firmware that still boots: strings were patched in place, so
  every pointer and code path is unchanged.
- ✅ Full dashboard source is recoverable for study.
- ❌ Adding new CLI commands or changing behaviour requires editing Xtensa
  machine code or rebuilding from source (which Maricha does not publish).
- ⚠ Further UI changes are possible but constrained by the same-length rule;
  large edits risk overwriting adjacent strings.

## 8. Paths to "more advanced"

1. **UI-level patch** (feasible): rework the embedded dashboard within the
   existing byte budget, calling the already-present API actions.
2. **Open replacement firmware** (big): reimplement the feature set on
   ESP-IDF with source you own, so features can be added freely.
3. **Host-side controller** (done): the Garuda web app already adds a
   payload studio, customization and console on top of the stock firmware.
