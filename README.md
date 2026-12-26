# GARUDA · ESP32 Control Center

A browser control center for ESP32 boards: flash firmware over Web Serial, drive
the serial console, live-scan Wi-Fi/BLE, customize the BLE identity, run keystroke
payloads, and flash ESP32 Marauder. Built for the **ESP32-WROOM-32** (classic
ESP32) and compatible with ESP32-S3 / ESP32-C5 builds.

> Educational / authorized security testing only. Only test devices you own or
> have written permission to test.

## Highlights

- **Web Serial flasher** — chip/console/baud selection, the **Garuda Build
  (BLE + HID)** (full firmware, built from `firmware/src/suite_main.cpp`), the
  **Suite build** and **Open-Wi-Fi demo** for classic ESP32, the **EvilTwin**
  authorized-test build, prebuilt ESP32-S3 / ESP32-C5 images, custom `.bin`,
  offset preview, chip-mismatch guard, live progress and log.
- **Marauder page** — flash ESP32 Marauder (ESP32-WROOM-32 image) and browse its
  ESP32 CLI commands from the dashboard.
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
- **Open-Wi-Fi demo** — a safe build that creates an open AP with an honest
  captive guestbook: one demo-message field, stored on the board only.
- **EvilTwin (authorized lab only)** — scans nearby APs, clones a target
  SSID/channel/BSSID, optionally deauths clients and serves a captive portal
  whose captured logins are stored on-device, printed over serial, and shown in
  the Live tab; includes an `/admin` dashboard at `http://192.168.4.1/admin`.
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
| `index.html` | Garuda Lab landing page with interactive 3D ESP32-WROOM-32 studio and pinout |
| `studio.html` | Control Center web app: flash firmware, serial console, device customization, payload studio |
| `blog.html`, `blog/*.html` | Static blog pages generated from the Markdown sources in `content/blog/` |
| `content/blog/*.md` | Blog post sources (front matter + Markdown) |
| `tools/build_blog.py` | Standard-library Python script that builds `blog.html`, `blog/<slug>.html` and updates `sitemap.xml` |
| `assets/blog.css`, `assets/blog.js` | Blog theme styles and interactions (mobile menu, reading progress, copy buttons, TOC) |
| `firmware/*.js` | Bundled images: Garuda classic ESP32 (same image as Suite), Open-Wi-Fi demo, EvilTwin, Maricha and prebuilt ESP32-S3 / ESP32-C5 images |
| `firmware/src/*.cpp` | PlatformIO sketches for the Garuda Suite, Open-Wi-Fi demo and EvilTwin builds |
| `firmware/marauder/esp32-wroom-32/` | ESP32 Marauder images used by the Marauder updater |
| `payloads/` | Ready-to-run payload scripts |
| `build_bundles.ps1` | Windows build → bundle script (writes the app's `GARUDA_FIRMWARE` format) |
| `esptool-bundle.js` | esptool-js, used by the browser flasher |
| `flash.sh` | Linux/macOS CLI flasher (`esptool` required) |
| `flash.ps1` | Windows PowerShell flasher |

## Open the app

Web Serial needs Chrome, Edge or Brave. Either open `index.html` directly (launch the Control Center via **Launch Flasher** → `studio.html`), or
(most reliable) serve it locally:

```bash
cd garuda
./serve.sh            # http://localhost:8010
# or: python3 -m http.server 8010
```

## Serial port selection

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
| `led blink [ms]` / `blink [ms]` | `OK: …` | custom LED blink interval (30–10000 ms) |
| `pin <gpio>` | `OK: LED pin -> GPIO n` | set active LED pin (safe pins, saved) |
| `gpio <pin> read` / `high` / `low` | `GPIO n = v` / `GPIO n -> HIGH` | safe GPIO lab |

JSON replies are intercepted and kept out of the console log, then rendered in
the Live panels. Telemetry is requested automatically when the console connects.
The Live tab is built around the Garuda Suite JSON protocol; builds without it
simply leave the panels empty. Wi-Fi scanning, channel congestion, LED control
and safe GPIO are all part of the Suite build.

## Open-Wi-Fi demo

Flash the **Open-Wi-Fi demo** build (classic ESP32 / UART). It creates an
**open** AP (default `Free-WiFi-Setup`) and serves an honest captive guestbook:
the page says it is a Garuda demo device, has **one demo-message field**, and
stores whatever is typed **on the board only** (16-entry ring buffer, never
transmitted off the device).

| Command | Effect |
| --- | --- |
| `portal ssid <name>` | rename the open AP (1–31 chars) |
| `portal status` | AP name/IP + clients + number of entries |
| `portal clear` | clear the entries |
| `entries` | print the stored entries |
| `json status` / `json entries` | telemetry for the Live tab |
| `scan wifi` | 2.4 GHz scan |

The board also serves its own dashboard at `http://192.168.4.1/dash` with the
entry table, connected-client count, channel-congestion bars and the AP table.
Each submitted message is pushed over serial as `JSON_ENTRIES:{entries:[…]}` and
appears in the Studio Live tab.

## EvilTwin (authorized testing only)

> **Authorized lab use only.** Target only networks you own or have explicit
> written permission to test. This build performs deauthentication and serves a
> credential-capture portal; use it inside a lab or engagement scope, never on
> third-party or public networks.

Flash the **EvilTwin** build (classic ESP32 / UART, env `garuda-eviltwin`). On
first boot it creates an open setup AP **`EvilTwin-Setup`** with the operator
dashboard at `http://192.168.4.1/admin`:

1. Open `/admin` and click **Scan networks**, or use the serial CLI:
   `scan`, then `target <index|SSID>`.
2. Optional: `pass <wpa2-key>` (same key as the target so previously saved
   devices re-join automatically) or `open` for an open clone AP.
3. `eviltwin start` (or **Start EvilTwin** on `/admin`). The board clones the
   target SSID, channel and BSSID/MAC, sends deauth frames, and serves a captive
   portal on a wildcard DNS hijack. Captured portal logins are stored in NVS
   (last 24) and shown in `/admin`, the serial console, and the Live tab.

| Command | Effect |
| --- | --- |
| `scan` / `json wifi` | list nearby APs (human / `JSON_WIFI`) |
| `target <index\|SSID>` | choose the clone target from the scan cache |
| `pass <password>` / `open` | set clone AP passphrase (8–63 chars) or open |
| `deauth on\|off` | enable/disable broadcast + per-client deauth |
| `start` / `stop` | launch EvilTwin / return to setup AP |
| `eviltwin status` / `json status` | status (`JSON_STATUS` + `JSON_EVILTWIN`) |
| `entries` / `json entries` | captured logins (human / `JSON_EVILTWIN_ENTRIES`) |
| `eviltwin clear` | clear captured logins |
| `eviltwin reset` | forget target and return to setup AP |
| `clientlist` | show client MACs learned from the passive sniffer |

The firmware supports client-aware deauth (passive sniffer learns associated
clients, then sends unicast + broadcast deauth frames), optional BSSID cloning,
and an optional clone passphrase. WPA3/802.11w (PMF) networks may reject
deauth frames, and some clients ignore open clones — those are client/AP
behaviours, not a parsing edge case.

## Marauder

The **Marauder** page (Operate → Marauder) flashes
[ESP32 Marauder](https://github.com/justcallmekoko/ESP32Marauder) by Just Call Me
Koko (MIT licence) to a classic **ESP32-WROOM-32** over Web Serial, and lists its
ESP32 CLI commands.

| Part | Offset | File |
| --- | --- | --- |
| bootloader | `0x1000` | `firmware/marauder/esp32-wroom-32/bootloader.bin` |
| partition table | `0x8000` | `firmware/marauder/esp32-wroom-32/partition-table.bin` |
| boot_app0 | `0xE000` | `firmware/marauder/esp32-wroom-32/boot_app0.bin` |
| application | `0x10000` | `firmware/marauder/esp32-wroom-32/app.bin` (v1.21.1, OG Marauder) |

Only the ESP32 files are bundled (no other boards, no SD-card HTML). Without an
SD card the SD-dependent Marauder features (pcap saving, Evil Portal pages, file
lists) are unavailable. Clicking a command sends it to the Serial Console, or
copies it when the console is not connected. Use it only on devices and
networks you own or are authorized to test.

## Write a blog post

The blog uses plain Markdown files and a small build script. Do not edit the
generated HTML in `blog.html` or `blog/` by hand.

1. Copy `content/blog/how-to-use-garuda-lab.md` to a new file in `content/blog/`
   and change the front matter (`title`, `slug`, `description`, `excerpt`,
   `date`, `updated`, `category`, `tags`, `cover`, `featured`).
2. Write the post body in Markdown. Supported blocks: `##` / `###` headings,
   paragraphs, lists, tables, blockquotes, fenced code blocks, and callouts such
   as `> [!NOTE]`, `> [!TIP]` and `> [!WARNING]`.
3. Build the site:

```bash
python3 tools/build_blog.py
```

The script writes `blog.html` and `blog/<slug>.html`, updates the blog URLs in
`sitemap.xml` between `<!-- BLOG_URLS:START -->` and `<!-- BLOG_URLS:END -->`,
and removes stale generated post pages. It uses only the Python standard
library. Commit the Markdown file, `blog.html`, the new page in `blog/`, and
`sitemap.xml`.

Internal links inside a post should use paths relative to the post, for example
`[Control Center](../studio.html)` and `[Blog](../blog.html)`. On Vercel,
`cleanUrls` serves `/blog` and `/blog/<slug>` from those files.

## Build a firmware bundle

The sketches live in `firmware/src/` with one env each in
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
an `<option>` in `studio.html`.

Only one firmware runs per board — flashing replaces the installed one.

## Flash your ESP32

1. Plug the board in with a **data** USB cable.
2. **USB driver:** the board's USB-UART bridge is **CP210x** (Silicon Labs, USB
   vendor ID `0x10C4`). Windows 10/11 usually installs it automatically; if no
   port appears, install the *CP210x Universal Windows Driver* from
   [silabs.com](https://www.silabs.com/developer-tools/usb-to-uart-bridge-vcp-drivers).
   macOS has it built in since 10.15, and Linux ships the `cp210x` kernel module
   (add yourself to the `dialout` group). The **Guide** tab has the full steps.
3. Open the app → **Flash**.
4. Board: `ESP32-WROOM-32U / ESP32 (classic)`, console: `UART`, baud `115200`
   (raise it only if your cable handles it), firmware source: `Garuda Build
   (BLE + HID)`, `Garuda Suite`, `Open-Wi-Fi demo`, or `EvilTwin` (authorized
   lab only).
5. Pick the port in the top bar, then click **Connect & flash** and confirm.

CLI alternative:

```bash
./flash.sh /dev/ttyUSB0 esp32-wroom-32u uart
```

If the board won't enter download mode: hold **BOOT** (IO0), tap **RESET** (EN),
release BOOT, then flash.

## BLE identity, advertising and HID

The Garuda build runs three advertising profiles, selected with `mode` or the
Customize tab:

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

Payloads are typed at runtime over BLE HID after pairing with a host (Bluetooth
keyboard) — nothing in the Payload Studio is flashed.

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

- The web app, sketches and CLI are **Garuda**; the firmware's default advertised
  name and HID manufacturer are **Himkar** (advertised name, HID manufacturer,
  dashboard title). Change the `BRAND` constant in
  `firmware/src/suite_main.cpp` to rename it, or set it at runtime with
  `name <text>` / Customize.
- Wi-Fi AP name/password are runtime settings (`wifi set <ssid> <pass>`).

## What you can and cannot combine

- ✅ One web app that flashes and controls Garuda **or** any other ESP-IDF
  firmware (custom .bin upload), including Ghost ESP.
- ❌ One firmware image combining Garuda + Ghost ESP: they are separate
  firmware applications and the ESP32 runs one at a time.

## Hardware notes

- **ESP32-WROOM-32** has a PCB antenna; the **WROOM-32U** variant has none and
  needs a U.FL antenna.
- Classic ESP32 shares its radio between Wi-Fi and BLE.
- No native USB: flashing goes through the UART bridge (CP210x on these boards).
- Use a **data** USB cable, not a charge-only one.
