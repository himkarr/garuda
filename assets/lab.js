/* ==========================================================================
   GARUDA LAB — Unified 3D Studio, Readable Pinout & Build Previews
   Strict DOM APIs only (no innerHTML / eval)
   ========================================================================== */

(function () {
  'use strict';

  const byId = (id) => document.getElementById(id);
  const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------------- 1. Matte Header Gliding Pill & Scroll-Spy ---------------- */
  const nav = byId('matteNav');
  const slider = byId('navSlider');
  const navLinks = nav ? Array.from(nav.querySelectorAll('.nav-link')) : [];

  function moveSliderTo(linkEl) {
    if (!slider || !linkEl) return;
    slider.style.width = linkEl.offsetWidth + 'px';
    slider.style.transform = 'translate3d(' + linkEl.offsetLeft + 'px, 0, 0)';
  }

  function setActiveNav(sectionId) {
    let target = null;
    for (const link of navLinks) {
      const match = link.dataset.section === sectionId;
      link.classList.toggle('is-active', match);
      if (match) target = link;
    }
    if (target) moveSliderTo(target);
  }

  if (navLinks.length) {
    requestAnimationFrame(() => {
      moveSliderTo(nav.querySelector('.nav-link.is-active') || navLinks[0]);
    });
    window.addEventListener('resize', () => {
      moveSliderTo(nav.querySelector('.nav-link.is-active') || navLinks[0]);
    });
    navLinks.forEach((link) => {
      link.addEventListener('click', () => setActiveNav(link.dataset.section));
    });
  }

  const mobileBtn = byId('mobileMenuBtn');
  const mobileDrawer = byId('mobileDrawer');
  if (mobileBtn && mobileDrawer) {
    mobileBtn.addEventListener('click', () => {
      const open = mobileDrawer.hasAttribute('hidden');
      if (open) mobileDrawer.removeAttribute('hidden');
      else mobileDrawer.setAttribute('hidden', '');
      mobileBtn.setAttribute('aria-expanded', String(open));
    });
    mobileDrawer.querySelectorAll('a').forEach((a) => {
      a.addEventListener('click', () => {
        mobileDrawer.setAttribute('hidden', '');
        mobileBtn.setAttribute('aria-expanded', 'false');
      });
    });
  }

  /* ---------------- 2. Scroll Progress & 3D Scroll Link ---------------- */
  const scrollFill = byId('scrollProgress');
  const heroSection = byId('overview');
  const trackedSections = ['overview', 'hardware', 'capabilities', 'flashing', 'preview']
    .map((id) => byId(id))
    .filter(Boolean);

  let hero3d = null;

  function onScroll() {
    const doc = document.documentElement;
    const maxScroll = Math.max(1, doc.scrollHeight - window.innerHeight);
    const pct = Math.min(100, Math.max(0, (window.scrollY / maxScroll) * 100));
    if (scrollFill) scrollFill.style.width = pct.toFixed(2) + '%';

    const probeY = window.scrollY + window.innerHeight * 0.34;
    let currentId = trackedSections[0] ? trackedSections[0].id : 'overview';
    for (const sec of trackedSections) {
      if (sec.offsetTop <= probeY) currentId = sec.id;
    }
    setActiveNav(currentId);

    if (hero3d && heroSection) {
      const span = Math.max(300, heroSection.offsetHeight);
      hero3d.setScrollProgress(Math.min(1, window.scrollY / span));
    }
  }

  window.addEventListener('scroll', onScroll, { passive: true });

  /* ---------------- 3. Reveal Observer & Metric Count-Up ---------------- */
  const reveals = document.querySelectorAll('.reveal-up');

  function animateCounter(el) {
    if (el.dataset.counted) return;
    el.dataset.counted = '1';
    const target = Number(el.dataset.count || 0);
    const suffix = el.dataset.suffix || '';
    if (reducedMotion || target === 0) {
      el.textContent = target + suffix;
      return;
    }
    const start = performance.now();
    const duration = 850;
    function tick(now) {
      const p = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      el.textContent = Math.round(target * eased) + suffix;
      if (p < 1) requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }

  if ('IntersectionObserver' in window && !reducedMotion) {
    const io = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const delay = Number(entry.target.dataset.delay || 0);
        if (delay > 0) entry.target.style.transitionDelay = delay + 'ms';
        entry.target.classList.add('is-visible');
        entry.target.querySelectorAll('[data-count]').forEach(animateCounter);
        io.unobserve(entry.target);
      }
    }, { threshold: 0.1 });
    reveals.forEach((el) => io.observe(el));
  } else {
    reveals.forEach((el) => {
      el.classList.add('is-visible');
      el.querySelectorAll('[data-count]').forEach(animateCounter);
    });
  }

  /* ---------------- 4. Clean Single 3D Studio ESP32-WROOM-32 ---------------- */
  const Engine = window.GarudaEsp32Engine;
  if (Engine) {
    const heroCanvas = byId('heroEspCanvas');
    const partKicker = byId('heroActivePartKicker');
    const partTitle = byId('heroActivePartTitle');
    const partDesc = byId('heroActivePartDesc');
    const toolChips = document.querySelectorAll('.tool-chip[data-part]');
    const presetBtns = document.querySelectorAll('.preset-btn[data-hero-preset]');

    function syncStageUi(partId, meta) {
      if (partKicker) partKicker.textContent = meta.kicker;
      if (partTitle) partTitle.textContent = meta.title;
      if (partDesc) partDesc.textContent = meta.detail;
      toolChips.forEach((c) => c.classList.toggle('is-active', c.dataset.part === partId));
    }

    if (heroCanvas) {
      hero3d = new Engine.Esp32Viewport(heroCanvas, {
        yaw: 0.60,
        pitch: 0.46,
        dist: 7.4,
        autoSpin: true,
        onPartSelect: syncStageUi
      });

      toolChips.forEach((chip) => {
        chip.addEventListener('click', () => {
          hero3d.focusPart(chip.dataset.part, true);
        });
      });

      presetBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          presetBtns.forEach((b) => b.classList.remove('is-active'));
          btn.classList.add('is-active');
          hero3d.setPreset(btn.dataset.heroPreset);
        });
      });

      const btnIn = byId('btnZoomIn');
      const btnOut = byId('btnZoomOut');
      const btnReset = byId('btnResetCam');
      if (btnIn) btnIn.addEventListener('click', () => hero3d.zoomBy(-0.8));
      if (btnOut) btnOut.addEventListener('click', () => hero3d.zoomBy(0.8));
      if (btnReset) {
        btnReset.addEventListener('click', () => {
          presetBtns.forEach((b) => b.classList.toggle('is-active', b.dataset.heroPreset === 'iso'));
          hero3d.setPreset('iso');
        });
      }

      if ('IntersectionObserver' in window) {
        const visIo = new IntersectionObserver((entries) => {
          for (const entry of entries) hero3d.setVisible(entry.isIntersecting);
        }, { threshold: 0.01 });
        visIo.observe(heroCanvas);
      }
    }
  }

  /* ---------------- 5. Readable Grouped Functional Pinout ---------------- */
  const PIN_GROUPS = {
    power: {
      count: 'POWER · 4 PINS',
      title: 'Power & Reset Rails',
      pins: ['3V3', '5V', 'GND', 'EN'],
      pinSummary: '3V3 · 5V/VIN · GND · EN',
      desc: '5V feeds the onboard AMS1117 regulator to supply clean 3.3V logic power. Never apply 5V directly to any GPIO pin.',
      note: 'Strapping note: Keep GPIO0 floating/HIGH at boot; GPIO6–IO11 are reserved for internal QSPI flash.'
    },
    adc: {
      count: 'ADC · 6 PINS',
      title: '12-Bit Analog Inputs (ADC1 & ADC2)',
      pins: ['IO36', 'IO34', 'IO32', 'IO25', 'IO27', 'IO2'],
      pinSummary: 'IO36 · IO34 · IO32 · IO25 · IO27 · IO2',
      desc: '18 total 12-bit SAR ADC channels across the chip. Use ADC1 (IO32–IO39) for sensor reads whenever Wi-Fi is active.',
      note: 'Wi-Fi note: ADC2 channels cannot be read concurrently while the 2.4 GHz Wi-Fi driver is active.'
    },
    touch: {
      count: 'TOUCH · 5 PINS',
      title: 'Capacitive Touch Sensing',
      pins: ['IO32', 'IO27', 'IO14', 'IO13', 'IO2'],
      pinSummary: 'IO32 · IO27 · IO14 · IO13 · IO2',
      desc: 'Hardware capacitive touch channels detect proximity without external ICs and can wake the ESP32 from deep sleep.',
      note: 'Routing note: Keep touch pad traces short and isolated from high-frequency SPI clock lines.'
    },
    uart: {
      count: 'UART · 3 PINS',
      title: 'Hardware Serial Ports (UART0 & UART2)',
      pins: ['TX0', 'RX0', 'IO17'],
      pinSummary: 'TX0 (IO1) · RX0 (IO3) · IO17 · IO16',
      desc: 'UART0 connects directly to the CP210x bridge for Web Serial flashing and telemetry. UART2 (IO16/IO17) is free for external serial peripherals.',
      note: 'Flashing note: Avoid connecting heavy loads to TX0/RX0 so USB flashing stays reliable.'
    },
    i2c: {
      count: 'I2C · 2 PINS',
      title: 'Hardware I2C Bus (Default Wire)',
      pins: ['IO21', 'IO22'],
      pinSummary: 'GPIO21 (SDA) · GPIO22 (SCL)',
      desc: 'Default bidirectional I2C bus for SSD1306 OLED displays, environmental sensors, and RTC modules up to 400 kHz Fast Mode.',
      note: 'Pull-ups: Most OLED/sensor breakouts include 4.7kΩ–10kΩ pull-ups to 3.3V.'
    },
    spi: {
      count: 'SPI · 4 PINS',
      title: 'High-Speed VSPI / HSPI Interfaces',
      pins: ['IO23', 'IO19', 'IO18', 'IO14', 'IO13'],
      pinSummary: 'IO23 (MOSI) · IO19 (MISO) · IO18 (CLK) · IO5 (CS)',
      desc: 'Hardware VSPI and HSPI buses drive LoRa transceivers (SX1278), SD card adapters, and TFT displays.',
      note: 'Boot note: GPIO12 (HSPI MISO) is a flash-voltage strapping pin — keep LOW on reset.'
    }
  };

  const fnChips = document.querySelectorAll('.fn-chip[data-group]');
  const pinDots = document.querySelectorAll('#tidyPinoutSvg .pin-dot[data-pin]');
  const pinLabels = document.querySelectorAll('#tidyPinoutSvg .pin-lbl');
  const pinGroupCount = byId('pinGroupCount');
  const pinGroupTitle = byId('pinGroupTitle');
  const pinGroupPins = byId('pinGroupPins');
  const pinGroupDesc = byId('pinGroupDesc');
  const pinGroupNote = byId('pinGroupNote');

  function activatePinGroup(key) {
    const g = PIN_GROUPS[key];
    if (!g) return;

    fnChips.forEach((c) => {
      const match = c.dataset.group === key;
      c.classList.toggle('is-active', match);
      c.setAttribute('aria-selected', String(match));
    });

    pinDots.forEach((dot) => dot.classList.toggle('is-hot', g.pins.includes(dot.dataset.pin)));
    pinLabels.forEach((lbl) => lbl.classList.toggle('is-hot', g.pins.includes(lbl.textContent.trim())));

    if (pinGroupCount) pinGroupCount.textContent = g.count;
    if (pinGroupTitle) pinGroupTitle.textContent = g.title;
    if (pinGroupPins) pinGroupPins.textContent = g.pinSummary;
    if (pinGroupDesc) pinGroupDesc.textContent = g.desc;
    if (pinGroupNote) pinGroupNote.textContent = g.note;
  }

  activatePinGroup('power');
  fnChips.forEach((chip) => {
    const select = () => activatePinGroup(chip.dataset.group);
    chip.addEventListener('pointerenter', select);
    chip.addEventListener('focus', select);
    chip.addEventListener('click', select);
  });

  /* ---------------- 6. Merged "What You Can Build" Selector ---------------- */
  const CAPABILITIES = {
    hid: {
      badge: 'PROFILE // GARUDA BUILD (BLE + HID)',
      title: 'Wireless DuckyScript Execution Over Bluetooth LE',
      body: 'Pair the board as a Bluetooth keyboard first; Payload Studio compiles STRING, DELAY, GUI, and ENTER into a runtime step queue cleared on disconnect.',
      protocol: 'UART 115200 · GATT 0x1812',
      hw: 'Requires: ESP32-WROOM-32 + Data USB Cable (CP210x)',
      code: 'name Garuda\nappearance 0x03C1\nmode hid\npayload begin\nSTRING Hello from Garuda Lab\nDELAY 400\nENTER\npayload run',
      partFocus: 'antenna'
    },
    suite: {
      badge: 'PROFILE // GARUDA SUITE · LIVE TELEMETRY',
      title: 'Live Serial Telemetry, LED Modes & Safe GPIO Control',
      body: 'Streams JSON_STATUS, JSON_WIFI, and JSON_BLE packets over the same USB serial port to drive the Control Center Live tab, GPIO pins, and 192.168.4.1 dashboard.',
      protocol: 'JSON_STATUS / JSON_WIFI / JSON_BLE',
      hw: 'Requires: ESP32-WROOM-32 + Garuda Suite build',
      code: 'json status\njson wifi\njson ble\nled pulse\ngpio 2 high',
      partFocus: 'pins'
    },
    wifi: {
      badge: 'PROFILE // GARUDA WI-FI ANALYZER',
      title: '2.4 GHz Passive Spectrum Scan & SoftAP Dashboard',
      body: 'Measures 2.4 GHz AP channel overlap and RSSI with its own dashboard at http://192.168.4.1. Remember to attach a U.FL antenna on WROOM-32U boards.',
      protocol: '2.4 GHz 802.11 · 192.168.4.1',
      hw: 'Requires: WROOM-32U + 2.4 GHz U.FL Antenna',
      code: 'wifi set Garuda-Lab 12345678\njson wifi\nstatus',
      partFocus: 'antenna'
    },
    identity: {
      badge: 'PROFILE // BLE IDENTITY & BEACONS',
      title: 'Switchable BLE Identity, Swift Pair & iBeacon Frames',
      body: 'Switch dynamically between HID keyboard advertising, Microsoft Swift Pair frames (company 0x0006), and MAC-derived iBeacon frames with custom discovery windows.',
      protocol: 'BLE 4.2 Advertising',
      hw: 'Requires: ESP32-WROOM-32 + Serial Console',
      code: 'name Lab-Beacon\nappearance 0x0540\nmode swift\nduration 30\nstart',
      partFocus: 'shield'
    },
    portal: {
      badge: 'PROFILE // OPEN-WI-FI DEMO (SAFE)',
      title: 'Honest Open-Wi-Fi Guestbook & Local Dashboard',
      body: 'Creates an open SoftAP (default Free-WiFi-Setup) with one demo-message field stored in a 16-entry RAM-only ring buffer, pushing JSON_ENTRIES over serial.',
      protocol: 'HTTP 192.168.4.1/dash · JSON_ENTRIES',
      hw: 'Requires: ESP32-WROOM-32 · RAM-only storage',
      code: 'portal ssid Free-WiFi-Setup\nportal status\nentries\njson entries\nportal clear',
      partFocus: 'shield'
    },
    marauder: {
      badge: 'PROFILE // ESP32 MARAUDER v1.21.1 & CUSTOM .BIN',
      title: 'Bundled Marauder Updater & Custom ESP-IDF Builds',
      body: 'Flashes OG ESP32 Marauder (bootloader/partition/boot_app0/app; SD features omitted without SD hardware) or any custom ESP-IDF, OLED, or MQTT .bin build.',
      protocol: '0x1000 · 0x8000 · 0xE000 · 0x10000',
      hw: 'Authorized testing only · Classic ESP32 UART',
      code: 'scanap\nlist -a\nsniffbeacon\nstopscan',
      partFocus: 'cp2102'
    }
  };

  const buildCards = document.querySelectorAll('.build-card[data-cap]');
  const capBadge = byId('capBadge');
  const capTitle = byId('capTitle');
  const capBody = byId('capBody');
  const capCode = byId('capCode');
  const capProtocol = byId('capProtocol');
  const capHwReq = byId('capHwReq');

  function renderCap(key) {
    const data = CAPABILITIES[key];
    if (!data) return;

    buildCards.forEach((card) => {
      const active = card.dataset.cap === key;
      card.classList.toggle('is-active', active);
      card.setAttribute('aria-selected', String(active));
    });

    if (capBadge) capBadge.textContent = data.badge;
    if (capTitle) capTitle.textContent = data.title;
    if (capBody) capBody.textContent = data.body;
    if (capProtocol) capProtocol.textContent = data.protocol;
    if (capHwReq) capHwReq.textContent = data.hw;
    if (capCode) capCode.textContent = data.code;

    if (hero3d && data.partFocus) {
      hero3d.focusPart(data.partFocus, false);
    }
  }

  renderCap('hid');
  buildCards.forEach((card) => {
    card.addEventListener('click', () => renderCap(card.dataset.cap));
  });
})();
