---
title: "How to Use Garuda Lab: Flash and Control Your ESP32 in the Browser"
slug: "how-to-use-garuda-lab"
description: "Learn how to use Garuda Lab step by step. Connect an ESP32-WROOM-32, flash firmware over Web Serial, open the serial console, and use Live Wi-Fi, BLE, LED and GPIO controls."
excerpt: "A first-time walkthrough for Garuda Lab. Plug in an ESP32, flash the firmware from your browser, send serial commands, and use the Live tab to check what the board is doing."
date: "2026-12-26"
updated: "2027-01-01"
author: "Himkar"
category: "Getting started"
tags: ["Garuda Lab", "ESP32", "Web Serial", "Firmware"]
cover: "assets/og-card.png"
featured: true
---

Garuda Lab lets you flash and control an ESP32 board from a web browser. You do not need Python, PlatformIO or the Arduino IDE to get started. You plug in the board, choose a firmware build, and write it over USB.

This guide walks through the full first-time setup. It covers flashing, the serial console, the Live tab, and the most common problems people run into.

## What Garuda Lab does

Garuda Lab has one landing page and one browser studio. The studio does three main jobs:

- **Flashes firmware** over USB using the Web Serial API.
- **Opens a serial console** so you can send commands to the board.
- **Shows live data** from the firmware, such as nearby Wi-Fi networks, BLE devices, LED state and GPIO pins.

Everything runs locally in your browser. There is no account and no server-side build step.

> [!NOTE]
> Web Serial works in Chrome, Edge and Brave on desktop. Firefox and Safari do not support it yet.

## What you need before you start

Keep these things ready:

- An **ESP32-WROOM-32** or **ESP32-WROOM-32U** board. ESP32-S3 and ESP32-C5 are also supported when you pick the matching board and image.
- A **USB data cable**. Some cables only carry power and will not show a serial port.
- A desktop browser: **Chrome, Edge or Brave**.
- An external **U.FL antenna** if you use the WROOM-32U variant. Connect it before flashing.
- The **CP210x USB driver** on Windows, if the board does not show up automatically.

## Step 1: Connect the board and open the Studio

1. Plug the ESP32 into your computer with the USB data cable.
2. Open the [Garuda Control Center](../studio.html). On the live site that is `garudalab.cv/studio`.
3. Look at the **Port** selector in the top bar. Click **+** to open the browser's port chooser.
4. Pick your board's port. It usually shows up as a **CP210x** device, `COM3` on Windows or `/dev/ttyUSB0` on Linux.

If the list is empty, try another USB cable first. Then check the driver. On Linux, make sure your user is in the `dialout` group.

## Step 2: Select the board and firmware

On the **Flash firmware** page, check the **Target** card on the left.

Use these settings for a classic ESP32 board:

| Setting | Value |
| --- | --- |
| Board / chip | ESP32-WROOM-32U / ESP32 (classic) |
| Console variant | UART bridge (CH340 / CP2102) |
| Baud rate | 115200 |
| Firmware source | Garuda Suite · web dashboard + Live |

The **Firmware source** list has a few options. Pick the one that matches what you want to do.

| Firmware source | What it does | Who it is for |
| --- | --- | --- |
| **Garuda Suite · web dashboard + Live** | Full build with BLE HID, BLE identity, Wi-Fi access point, LED/GPIO control and JSON telemetry. | First-time setup and the Live tab. |
| **Garuda Build (BLE + HID)** | The same full Garuda image, listed for BLE keyboard and HID work. | Typing payloads over Bluetooth. |
| **Garuda Open-Wi-Fi demo (safe)** | Creates an open Wi-Fi access point with a small guestbook stored on the board. | Learning how a captive page works. |
| **EvilTwin (authorized lab)** | Clones a Wi-Fi network and runs a captive audit portal. | Your own lab or an authorized test. |
| **Custom .bin** | Lets you upload a bootloader, partition table and app file at their offsets. | Your own ESP-IDF build or another compatible image. |

First time here? Choose **Garuda Suite · web dashboard + Live**. It includes the serial commands, BLE tools, LED/GPIO controls and telemetry used in the rest of this guide.

> [!TIP]
> One board runs one firmware image at a time. Flashing a new build replaces the old one. Turn on **Full flash erase** only when you want a clean install and do not mind losing saved settings.

## Step 3: Flash the firmware

1. Click **Connect & flash**.
2. The browser asks which serial port to use. Pick the CP210x port and confirm.
3. Watch the log card and the progress bar. Garuda writes the bootloader, partition table and app over USB. It takes a little while, so leave the cable plugged in.
4. When the log shows the flash is complete, the board restarts on its own.

If the board does not start or the flash stalls, put it into download mode manually:

1. Hold the **BOOT** button.
2. Tap **RESET** once.
3. Release **BOOT**.
4. Click **Connect & flash** again.

## Step 4: Open the Serial Console

1. Click **Console** in the left sidebar.
2. Keep the baud rate at **115200** and click **Connect**.
3. Type `status` in the command box and press Enter. You can also click one of the quick command chips.

With the Garuda Suite build flashed, these commands are useful:

| Command | What it does |
| --- | --- |
| `status` | Shows the current firmware state and connection info. |
| `json status` | Returns chip, memory, uptime, access point and LED data for the Live tab. |
| `json wifi` | Scans 2.4 GHz Wi-Fi networks and returns the result as JSON. |
| `json ble` | Runs a short passive BLE scan. |
| `led pulse` | Sets the blue LED to its heartbeat mode. |
| `gpio 2 high` | Sets GPIO2 high. Use only on safe pins. |
| `help` | Prints the command list for the firmware that is running. |

The commands depend on the firmware. The Open-Wi-Fi demo and EvilTwin builds have their own command sets, so run `help` if a command does nothing.

## Step 5: Use the Live tab

Click **Live** in the sidebar while the console is connected. The Live tab reads the JSON lines from the firmware and shows them as cards.

With **Garuda Suite** you can:

- See **chip, free heap, uptime, Wi-Fi AP, clients and LED mode**.
- Use the **Blue LED & GPIO lab** to change the LED mode and test safe GPIO pins.
- Open the **2.4 GHz Wi-Fi analyzer** and click **Scan Wi-Fi** to see nearby access points, channels and signal strength.
- Open the **Passive BLE scanner** and click **Scan BLE** to list nearby Bluetooth devices.
- Check the **Telemetry feed** for the raw JSON replies.

> [!NOTE]
> The BLE scanner pauses 2.4 GHz Wi-Fi for about three seconds while it scans. The classic ESP32 shares one radio between Wi-Fi and Bluetooth, so both cannot run at full speed at the same time.

If you flash a build that does not send JSON replies, the Live panels will stay empty. That is normal. Use the Serial Console for those builds.

## Step 6: Try the Garuda configuration tools

### Change the BLE identity

Open **Customize** in the sidebar. In **BLE identity** you can change the advertised name, appearance value, broadcast mode and discovery window. The modes are:

- **HID**: shows up as a Bluetooth keyboard.
- **Swift**: sends a Microsoft Swift Pair beacon.
- **Beacon**: sends an iBeacon frame with a MAC-based UUID.

To type text from the board, pair it with your computer as a Bluetooth keyboard first. Then open **Payloads**, load a script and run it. Payloads are sent at runtime over BLE HID. They are not flashed into the firmware.

### Change the Wi-Fi access point

Open **Customize** and find **Wi-Fi access point**. Press **read from device** to load the current SSID and password, edit them, and press **Apply access point**.

The board also serves its own dashboard at `http://192.168.4.1` when you are connected to its access point. The SSID can be up to 32 characters and the password must be 8 to 63 characters.

### Try the Open-Wi-Fi demo

Flash **Garuda Open-Wi-Fi demo (safe)** and reconnect the console. The board creates an open access point called `Free-WiFi-Setup` by default. Connect to it and open `http://192.168.4.1` or `http://192.168.4.1/dash`.

The page is an honest demo guestbook. It says it is a Garuda demo device, and whatever you type is stored on the board only. It keeps the last 16 entries in memory and does not send them anywhere.

### Flash ESP32 Marauder

ESP32 Marauder lives on its own page. Open **Marauder** in the sidebar to flash the bundled image and browse its commands. The bundled build is for the classic **ESP32-WROOM-32**. SD-card features such as pcap saving and file lists are not available without an SD card.

## Common problems and fixes

### No serial port appears

Use a different USB cable and make sure it is a data cable. On Windows, install the Silicon Labs CP210x driver. On Linux, add your user to the `dialout` group and sign in again.

### The port is busy or will not open

Close other serial monitors, Arduino IDE windows or terminal programs that may already be using the port. Then disconnect and reconnect the board.

### The board will not flash

Hold **BOOT**, tap **RESET**, release **BOOT**, and try again. Check that you picked the correct board and console variant.

### Flashing finishes but the board seems dead

Press **RESET** once. If you flashed a build for another chip, flash the correct image for your board. You can also enable **Full flash erase** before flashing again.

### The Live tab is empty

Make sure the **Garuda Suite** build is flashed and the console is connected. Press **Refresh** in the Live tab. Other builds do not use the same JSON telemetry.

### I cannot see the board's Wi-Fi network

The access point starts after the board boots. Wait a few seconds, then refresh the Wi-Fi list on your computer. Remember that the board runs one access point at a time.

### BLE HID does not type anything

Pair the board as a Bluetooth keyboard first. Keep the Serial Console disconnected while you test HID typing if the board is resetting, and check that the firmware is the Garuda build with HID support.

## Safety and legal note

> [!WARNING]
> Only flash and test devices you own. Only use network testing features, including EvilTwin and Marauder, on networks you own or have written permission to test. Do not capture credentials or traffic from other people.

## A few common questions

### Do I need to install Python or PlatformIO?

No. The browser talks to the ESP32 over Web Serial. Python and PlatformIO are only needed if you want to compile your own firmware from source.

### Can I switch firmware later?

Yes. Flash another firmware source from the **Flash firmware** page. The new image replaces the old one. Only one firmware runs on the board at a time.

### Does Garuda Lab store my data?

Flashing and serial communication happen in your browser. Demo guestbook entries and EvilTwin lab captures are stored on the board itself. There is no Garuda account or cloud dashboard.

### What can I do next?

Start with the [Control Center](../studio.html) and flash your board. If you want to inspect the board layout and pinout first, go back to the [Garuda Lab home page](../index.html). The source code and build notes are on [GitHub](https://github.com/himkarr/garuda).

More guides on the firmware builds and lab demos will be added to this blog next.
