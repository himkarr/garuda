# GARUDA · ESP32 Control Center

A rebranded, extended control center for the Maricha firmware, built for the
**ESP32-WROOM-32U** (classic ESP32) and compatible with ESP32-S3 / ESP32-C5 builds.

> Educational / authorized security testing only. Only test devices you own or
> have written permission to test.

## Highlights

- **Web Serial flasher** — chip/console/baud selection, the **Garuda · Himkar
  build** (full BLE + HID firmware, built from `firmware/src/suite_main.cpp`),
  **Maricha (original)** stock image, the **Suite family** (Suite,
  Wi-Fi Analyzer, GPIO tester, Open-Wi-Fi demo) for classic ESP32, custom `.bin`,
  offset preview, chip-mismatch guard, live progress and log.
- **BLE identity** — advertised name, appearance profile, **Swift Pair** and
  **beacon** broadcast modes, discovery window, bond reset.
- **HID typing** — the Garuda build pairs as a Bluetooth keyboard and types the
  Payload Studio scripts (`STRING`/`DELAY`/`GUI`/`ENTER`/…), no cable, no host
  software.
- **Serial port selector** — a visible port picker in the top bar, shared by the
  flasher and the console; `+` opens the browser chooser for a new port.
- **Serial console** — command input, quick-command chips, and a live status strip
  that parses the firmware `status` line.
- **Live control** — with a Garuda Suite build flashed, the Live tab shows device
  telemetry (chip, heap, uptime, AP, clients, LED mode), drives the blue LED and
  safe GPIO pins, and runs passive 2.4 GHz Wi-Fi and BLE scans with a channel
  chart and result tables. It reads the firmware's `JSON_STATUS` / `JSON_WIFI` /
  `JSON_BLE` serial protocol over the same port.
- **Open-Wi-Fi demo** — a separate safe build that creates an open AP with a
  captive portal. The portal reports the network name and password length only;
  the password itself is never stored or sent to the dashboard.
- **Customize** — BLE name, appearance, Swift Pair/beacon mode, discovery window,
  and a Wi-Fi access point panel that can **read the current SSID/password from
  the device**, edit them, and apply them (`wifi set`), with the board's own
  dashboard at `http://192.168.4.1` mirroring the same values.
- **Payload studio** — library, editor, import/export, run over BLE HID or as
  device-CLI scripts, including access-point templates.
- **Firmware library** — bundled builds plus custom-binary flashing for any
  ESP-IDF firmware.
- **Finished UI** — dark/light theme, keyboard shortcuts (`Alt`+`1…6`), responsive
  layout, installable as a PWA.

## What this is

| Piece | What it does |
| --- | --- |
| `index.html` | Sleek web app: flash firmware, serial console, device customization, payload studio |
| `firmware/*.js` | Bundled images: Garuda/Maricha classic ESP32, plus the Garuda Suite family (Suite, Wi-Fi Analyzer, GPIO tester, Open-Wi-Fi demo) |
| `firmware/src/*.cpp` | PlatformIO sketches for the Suite family and the open-Wi-Fi demo |
| `build_bundles.ps1` | Windows build → bundle script (writes the app's `GARUDA_FIRMWARE` format) |
| `esptool-bundle.js` | esptool-js, used by the browser flasher |
| `flash.sh` | Linux/macOS CLI flasher (`esptool` required) |
| `flash.ps1` | Windows PowerShell flasher |

## Open the app

Web Serial needs Chrome, Edge or Brave. Either open `index.html` directly, or
(most reliable) serve it locally:

```bash
cd garuda
./serve.sh            # http://localhost:8010
# or: python3 -m http.server 8010
```

## Host it (Vercel / Netlify / GitHub Pages)

The site is 100% static, so it can live anywhere. Web Serial requires HTTPS or
localhost, which all of these provide.

```bash
# Vercel (vercel.json is included)
vercel            # or: npx vercel
# Netlify
netlify deploy --dir .
# GitHub Pages / Cloudflare Pages: push the folder and serve the root
```

Note that the ESP32's own dashboard is separate: after flashing, join the
`Garuda-XXXX` Wi-Fi AP and open `http://192.168.4.1`.

### Serial port selection

Chrome deliberately does not expose a full list of serial ports. The **Port**
selector in the top bar lists every port you have already granted; the `+`
button opens the system chooser for a new one. That is a browser privacy rule,
not a Garuda limitation. The same selection is used by the flasher and console.

## Wi-Fi access point

The flashed firmware already creates a WPA2 softAP at `http://192.168.4.1`.
Garuda can change it two ways:

- **Garuda → Customize → Wi-Fi access point**: press *read from device* to pull
  the current SSID/password over serial, edit them, then *Apply access point*
  (sends `wifi set <ssid> <password>` and reads the result back).
- **The board's own dashboard** at `http://192.168.4.1` exposes the same fields.

Limits come from the firmware: SSID ≤ 32 chars, password 8–63 chars.
Each board runs **one** access point at a time. Garuda can store several
SSID/password presets and switch between them, but simultaneous networks with
the same name require either multiple boards (a normal roaming setup) or
802.11 beacon injection, which is spoofing and is deliberately not included.

## Live control

Flash a **Garuda Suite** build and open the **Live** tab. It reuses the console's
serial port and speaks the firmware's JSON CLI:

| Command | Reply | Used for |
| --- | --- | --- |
| `json status` | `JSON_STATUS:{…}` | chip, heap, uptime, AP, clients, LED mode |
| `json wifi` | `JSON_WIFI:{networks:[…],channels:[…]}` | 2.4 GHz channel chart + AP table |
| `json ble` | `JSON_BLE:{devices:[…]}` | passive BLE device table |
| `led off` / `on` / `slow` / `fast` / `pulse` | `OK: …` | blue LED |
| `gpio <pin> read` / `high` / `low` | `GPIO n = v` / `GPIO n -> HIGH` | safe GPIO lab |

JSON replies are intercepted and kept out of the console log, then rendered in
the Live panels. Telemetry is requested automatically when the console connects.
The plain Garuda/Maricha image has no JSON protocol, so the Live tab stays empty
with it — use the console instead. The bundled **Wi-Fi Analyzer** and **GPIO
tester** are standalone builds with their own `192.168.4.1` dashboards and
simpler serial commands.

## Open-Wi-Fi demo

Flash the **Open-Wi-Fi demo** build (classic ESP32 / UART). It creates an
**open** AP (default `Free-WiFi-Setup`) and serves a captive portal for any
request.

| Command | Effect |
| --- | --- |
| `portal ssid <name>` | rename the open AP (1–31 chars) |
| `portal status` | AP name/IP + number of demo entries |
| `portal clear` | clear the entries |
| `json status` | telemetry for the Live tab |

When a visitor submits the portal form, the page sends only the **network name**
and the **password length**; the password field is cleared in the browser and is
never transmitted. The firmware prints `JSON_PORTAL:{ssid,pwlen,ms}` and the
Live tab renders it as `8 chars · discarded`. Rename the AP from the Live panel
(`Set open AP`), connect a device to the open network, then open any site.

## Build a firmware bundle

The suite sketches live in `firmware/src/` with one env each in
`firmware/platformio.ini`. On Windows (where `uvx` + PlatformIO is installed):

```powershell
.\build_bundles.ps1
# or re-bundle an existing build:
.\build_bundles.ps1 -SkipCompile
```

It compiles each env, copies the bins to `binaries/<env>/`, and writes
`firmware/<env>_esp32-wroom-32u_uart.js` in the format the app reads:

```js
window.GARUDA_FIRMWARE["garuda-portal_esp32-wroom-32u_uart"] = {
  bootloader: "...", partitionTable: "...", app: "..."
};
```

Reload the page, then Flash → **Firmware source** → the new build. To add a new
sketch: put `your_main.cpp` in `firmware/src/`, add an env with
`build_src_filter = +<your_main.cpp>`, add it to `$envs` in
`build_bundles.ps1`, and add a profile in `assets/app.js` (`FW_PROFILES`) plus
an `<option>` in `index.html`.

Only one firmware runs per board — flashing replaces the installed one.

## Flash your WROOM-32U

1. Plug the board in with a **data** USB cable (CP2102 or CH340 bridge).
2. Open the app → **Flash**.
3. Board: `ESP32-WROOM-32U / ESP32 (classic)`, console: `UART`, baud `460800`,
   firmware source: `Garuda built-in (patched)`, `Maricha (original)`, or a
   `Garuda Suite` build (Suite / Wi-Fi Analyzer / GPIO tester / Open-Wi-Fi demo).
4. Pick the port in the top bar, then click **Connect & flash** and confirm.

CLI alternative:

```bash
./flash.sh /dev/ttyUSB0 esp32-wroom-32u uart
```

If the board won't enter download mode: hold **BOOT** (IO0), tap **RESET** (EN),
release BOOT, then flash.

## Reverse engineering

See [`REVERSE-ENGINEERING.md`](REVERSE-ENGINEERING.md) for the full analysis
(partition map, embedded web dashboard, BLE profile table, CLI map, security
notes). The WROOM-32U firmware bundled here is a binary-patched Garuda image
(branding only, pointers untouched) that `esptool` still validates.
`tools/patch_firmware.py` reproduces it byte-for-byte.

## BLE identity, advertising and HID

The Garuda · Himkar build runs three advertising profiles, selected with
`mode` or the Customize tab:

| Command | Effect |
| --- | --- |
| `name <text>` | advertised name (1–24 chars, saved) |
| `appearance <hex>` | BLE appearance, e.g. `0x03C1` keyboard (saved) |
| `mode hid` | HID keyboard: flag + UUID `0x1812` + appearance + name |
| `mode swift` | Microsoft Swift Pair frame (company `0x0006`, type `0x03`) |
| `mode beacon` | iBeacon frame with a MAC-derived UUID |
| `duration <sec>` | broadcast window for swift/beacon (0 = forever) |
| `start` / `stop` | start / stop advertising |
| `forget` | remove all Bluetooth bonds |
| `hid type <text>` | type text on the paired host |
| `payload begin … END … payload run` | compile and type a DuckyScript block |
| `status` | telemetry line plus the pipe status line |

The pipe line is what the app parses:

```
Himkar | advertising | appearance 0x03C1 | 30s | hid | sessions 0 | HID ready | payload 0 steps
```

### Keystroke engine

`payload begin` puts the firmware in script-capture mode; every following line is
buffered until `END` (or `payload run`). `payload run` compiles the block into a
step queue that the main loop drains one key at a time on the BLE HID connection:

- `STRING <text>` — types each character (US layout, shift handled)
- `DELAY <ms>`, `DEFAULTDELAY <ms>`
- `ENTER`, `TAB`, `ESC`, `BACKSPACE`, `DELETE`, `INSERT`, `HOME`, `END`,
  `PAGEUP`, `PAGEDOWN`, arrows, `SPACE`, `F1`–`F12`
- modifier combos: `GUI r`, `CTRL ALT DELETE`, `SHIFT TAB`, `WIN l`, …
- `REM` comments

Pair the board as a **Bluetooth keyboard** first; the queue waits for a
connection and is cleared on disconnect.

## Rebranding notes

- The web app, sketches and CLI are **Garuda**; the firmware identifies itself as
  **Himkar** (advertised name, HID manufacturer, dashboard title). Change the
  `BRAND` constant in `firmware/src/suite_main.cpp` to rename it.
- The stock **Maricha** image is still a pre-compiled binary, so its internal
  strings can't be renamed — only its runtime BLE name (`name …`). The Garuda
  build is compiled from source, so its branding is fully controlled.
- Wi-Fi AP name/password are runtime settings (`wifi set <ssid> <pass>`).

## What you can and cannot combine

- ✅ One web app that flashes and controls Garuda **or** any other ESP-IDF
  firmware (custom .bin upload), including Ghost ESP.
- ❌ One firmware image combining Garuda + Ghost ESP: they are separate
  firmware applications and the ESP32 runs one at a time.
- ⚠️ The stock Maricha image is closed (binaries only) — its internals can't be
  rebuilt or renamed. The Garuda build replaces it with equivalent open source
  (`firmware/src/suite_main.cpp`).

## Payloads

Payloads are typed at runtime over BLE HID after pairing with a host
(Bluetooth keyboard). Nothing in the Payload Studio is flashed.

Supported syntax: `STRING`, `DELAY`, `ENTER`, `GUI`, `CTRL`, `ALT`, `TAB`,
`ESC`, `BACKSPACE`, arrows, `LEFT/RIGHT/UP/DOWN`, `REM`.

## Hardware notes

- WROOM-32U has **no PCB antenna** — connect the U.FL antenna.
- Classic ESP32 shares its radio between Wi-Fi and BLE.
- No native USB: flashing goes through the UART bridge.
