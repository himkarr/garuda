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
      const bootHeroViewport = () => {
        hero3d = new Engine.Esp32Viewport(heroCanvas, {
          yaw: 0.60,
          pitch: 0.46,
          dist: 9.0,
          autoSpin: true,
          onPartSelect: syncStageUi
        });
        hero3d.focusPart('all', true);
      };

      requestAnimationFrame(bootHeroViewport);

      toolChips.forEach((chip) => {
        chip.addEventListener('click', () => {
          if (hero3d) hero3d.focusPart(chip.dataset.part, true);
        });
      });

      presetBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          presetBtns.forEach((b) => b.classList.remove('is-active'));
          btn.classList.add('is-active');
          if (hero3d) hero3d.setPreset(btn.dataset.heroPreset);
        });
      });

      const btnIn = byId('btnZoomIn');
      const btnOut = byId('btnZoomOut');
      const btnReset = byId('btnResetCam');
      if (btnIn) btnIn.addEventListener('click', () => { if (hero3d) hero3d.zoomBy(-0.8); });
      if (btnOut) btnOut.addEventListener('click', () => { if (hero3d) hero3d.zoomBy(0.8); });
      if (btnReset) {
        btnReset.addEventListener('click', () => {
          presetBtns.forEach((b) => b.classList.toggle('is-active', b.dataset.heroPreset === 'iso'));
          if (hero3d) hero3d.setPreset('iso');
        });
      }

      if ('IntersectionObserver' in window) {
        const visIo = new IntersectionObserver((entries) => {
          for (const entry of entries) {
            if (hero3d) hero3d.setVisible(entry.isIntersecting);
          }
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

  /* ---------------- 6. Master-Detail "What You Can Build" Selector ---------------- */
  const CAPABILITIES = {
    hid: {
      tags: ['BLE', 'HID', 'UART'],
      title: 'BLE HID Keystroke Engine',
      body: 'Pair the board as a Bluetooth keyboard first (default appearance 0x03C1); Payload Studio compiles STRING, DELAY, GUI, and ENTER into a runtime step queue cleared on disconnect.',
      reqs: ['Shared BLE Radio', 'USB 5V / CP210x', '115200 baud', 'No host driver'],
      protocol: 'UART 115200 · GATT 0x1812',
      lines: [
        ['name', ' Garuda'],
        ['appearance', ' 0x03C1'],
        ['mode', ' hid'],
        ['payload', ' begin'],
        ['STRING', ' Hello from Garuda Lab'],
        ['DELAY', ' 400'],
        ['ENTER', ''],
        ['payload', ' run']
      ],
      partFocus: 'antenna'
    },
    suite: {
      tags: ['UART', 'GPIO', 'Wi-Fi', 'BLE'],
      title: 'Garuda Suite & Live Control',
      body: 'Streams JSON_STATUS, JSON_WIFI, and JSON_BLE packets over USB serial to drive the Live telemetry tab, control the onboard GPIO2 LED, and toggle safe GPIOs.',
      reqs: ['GPIO2 LED', 'Safe GPIO16–27', '192.168.4.1 AP', 'JSON serial'],
      protocol: 'JSON_STATUS / JSON_WIFI / JSON_BLE',
      lines: [
        ['json', ' status'],
        ['json', ' wifi'],
        ['json', ' ble'],
        ['led', ' pulse'],
        ['gpio', ' 2 high']
      ],
      partFocus: 'pins'
    },
    wifi: {
      tags: ['Wi-Fi', 'UART'],
      title: '2.4 GHz Wi-Fi Analyzer',
      body: 'Runs passive 2.4 GHz AP scans measuring RSSI and channel congestion across channels 1–13, paired with an onboard SoftAP web dashboard at http://192.168.4.1.',
      reqs: ['U.FL Antenna (32U)', '2.4 GHz 802.11', 'CP210x UART', 'SoftAP 192.168.4.1'],
      protocol: '2.4 GHz 802.11 · 192.168.4.1',
      lines: [
        ['wifi', ' set Garuda-Lab 12345678'],
        ['json', ' wifi'],
        ['status', '']
      ],
      partFocus: 'antenna'
    },
    identity: {
      tags: ['BLE', 'UART'],
      title: 'BLE Identity & Beacons',
      body: 'Switch dynamically between HID keyboard advertising, Microsoft Swift Pair (company 0x0006, type 0x03), and MAC-derived iBeacon frames with configurable discovery windows.',
      reqs: ['Shared BLE Radio', 'Custom Name 1–24ch', 'Appearance Hex', 'Bond Reset'],
      protocol: 'BLE 4.2 Advertising',
      lines: [
        ['name', ' Lab-Beacon'],
        ['appearance', ' 0x0540'],
        ['mode', ' swift'],
        ['duration', ' 30'],
        ['start', '']
      ],
      partFocus: 'shield'
    },
    portal: {
      tags: ['Wi-Fi', 'SoftAP', 'UART'],
      title: 'Open-Wi-Fi Guestbook Portal',
      body: 'Creates an open SoftAP (default Free-WiFi-Setup) serving a transparent guestbook with a 16-entry RAM-only ring buffer and live JSON_ENTRIES serial push.',
      reqs: ['RAM-only 16 entries', '192.168.4.1/dash', 'Open SoftAP', 'Serial JSON push'],
      protocol: 'HTTP 192.168.4.1/dash',
      lines: [
        ['portal', ' ssid Free-WiFi-Setup'],
        ['portal', ' status'],
        ['entries', ''],
        ['json', ' entries'],
        ['portal', ' clear']
      ],
      partFocus: 'shield'
    },
    marauder: {
      tags: ['Wi-Fi', 'BLE', 'I2C', 'UART'],
      title: 'ESP32 Marauder & Custom .bin',
      body: 'Flashes OG ESP32 Marauder v1.21.1 across four offsets (SD-dependent features omitted without SD hardware) or any custom ESP-IDF, I2C OLED (GPIO21/22), or MQTT .bin image.',
      reqs: ['0x1000 / 0xE000 / 0x10000', 'GPIO21 SDA / GPIO22 SCL', 'Classic ESP32 UART', 'Authorized testing'],
      protocol: 'esptool-js · 4-Part Flash',
      lines: [
        ['scanap', ''],
        ['list', ' -a'],
        ['sniffbeacon', ''],
        ['stopscan', '']
      ],
      partFocus: 'cp2102'
    },
    eviltwin: {
      tags: ['Wi-Fi', 'SoftAP', 'Deauth', 'UART'],
      title: 'EvilTwin Captive Audit',
      body: 'Authorized-testing build. Scans nearby APs, clones the selected SSID/channel/BSSID, optionally sends client-aware deauth, and serves a captive portal with an on-device capture log, an /admin dashboard, and a serial JSON feed.',
      reqs: ['Authorized testing only', 'Classic ESP32 / UART', 'Setup AP 192.168.4.1/admin', 'JSON_EVILTWIN feed'],
      protocol: 'HTTP 192.168.4.1/admin · JSON_EVILTWIN',
      lines: [
        ['scan', ''],
        ['target', ' 0'],
        ['pass', ' <wpa2-key>'],
        ['eviltwin', ' start'],
        ['json', ' entries']
      ],
      partFocus: 'antenna'
    }
  };

  const buildRows = document.querySelectorAll('.build-row[data-cap]');
  const capDetailBody = byId('capDetailBody');
  const capTagsRow = byId('capTagsRow');
  const capTitle = byId('capTitle');
  const capBody = byId('capBody');
  const capReqChips = byId('capReqChips');
  const capCodeLines = byId('capCodeLines');
  const capProtocol = byId('capProtocol');
  let activeCapKey = null;
  let switchTimer = null;

  function applyCapContent(data) {
    if (capTagsRow) {
      const frag = document.createDocumentFragment();
      for (const tag of data.tags) {
        const span = document.createElement('span');
        span.className = 'cap-tag';
        span.textContent = tag;
        frag.appendChild(span);
      }
      capTagsRow.replaceChildren(frag);
    }

    if (capTitle) capTitle.textContent = data.title;
    if (capBody) capBody.textContent = data.body;
    if (capProtocol) capProtocol.textContent = data.protocol;

    if (capReqChips) {
      const frag = document.createDocumentFragment();
      for (const req of data.reqs) {
        const span = document.createElement('span');
        span.className = 'req-chip';
        span.textContent = req;
        frag.appendChild(span);
      }
      capReqChips.replaceChildren(frag);
    }

    if (capCodeLines) {
      const frag = document.createDocumentFragment();
      data.lines.forEach(([kw, arg], idx) => {
        const row = document.createElement('div');
        row.className = 'code-line';

        const ln = document.createElement('span');
        ln.className = 'code-ln';
        ln.textContent = String(idx + 1).padStart(2, '0');

        const code = document.createElement('span');
        const kwSpan = document.createElement('span');
        kwSpan.className = 'code-kw';
        kwSpan.textContent = kw;
        code.appendChild(kwSpan);

        if (arg) {
          const argSpan = document.createElement('span');
          argSpan.className = 'code-arg';
          argSpan.textContent = arg;
          code.appendChild(argSpan);
        }

        row.appendChild(ln);
        row.appendChild(code);
        frag.appendChild(row);
      });
      capCodeLines.replaceChildren(frag);
    }
  }

  function renderCap(key, animate, sync3d) {
    const data = CAPABILITIES[key];
    if (!data || key === activeCapKey) return;
    activeCapKey = key;

    buildRows.forEach((row) => {
      const active = row.dataset.cap === key;
      row.classList.toggle('is-active', active);
      row.setAttribute('aria-selected', String(active));
    });

    if (sync3d && hero3d && data.partFocus) {
      hero3d.focusPart(data.partFocus, false);
    }

    if (!animate || reducedMotion || !capDetailBody) {
      applyCapContent(data);
      return;
    }

    clearTimeout(switchTimer);
    capDetailBody.classList.add('is-switching');
    switchTimer = setTimeout(() => {
      applyCapContent(data);
      requestAnimationFrame(() => {
        capDetailBody.classList.remove('is-switching');
      });
    }, 110);
  }

  renderCap('hid', false, false);
  buildRows.forEach((row) => {
    row.addEventListener('click', () => renderCap(row.dataset.cap, true, true));
  });

  /* ---------------- 7. Lazy Footer Cropped Wordmark Fluid Ripple ---------------- */
  const footerEl = byId('footer');
  const wordmarkWrap = byId('footerWordmarkWrap');
  const wordmarkEl = byId('footerWordmark');
  const fluidTurb = byId('fluidTurb');
  const fluidDisp = byId('fluidDisp');

  if (footerEl && wordmarkEl && fluidTurb && fluidDisp) {
    if (reducedMotion) {
      footerEl.classList.add('is-wordmark-in');
    } else {
      const isCoarsePointer = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
      let isInView = false;
      let pointerActive = false;
      let rafId = 0;
      let scale = 0;
      let targetScale = 0;
      let lastPointerX = 0;
      let lastPointerY = 0;
      let moveDecay = 0;

      function tickFluid(now) {
        if (!isInView) {
          rafId = 0;
          return;
        }
        const t = now * 0.001;

        if (isCoarsePointer) {
          targetScale = 14 + 6 * Math.sin(t * 1.15);
        } else if (pointerActive) {
          moveDecay *= 0.94;
          targetScale = Math.min(42, 16 + moveDecay * 26);
        } else {
          targetScale = 0;
        }

        scale += (targetScale - scale) * 0.1;

        const bfX = (0.011 + 0.003 * Math.sin(t * 0.65)).toFixed(4);
        const bfY = (0.022 + 0.005 * Math.cos(t * 0.52)).toFixed(4);
        fluidTurb.setAttribute('baseFrequency', bfX + ' ' + bfY);
        fluidDisp.setAttribute('scale', scale.toFixed(2));
        wordmarkEl.classList.toggle('has-fluid', scale > 0.15);

        rafId = requestAnimationFrame(tickFluid);
      }

      function startFluidLoop() {
        if (!rafId && isInView) {
          rafId = requestAnimationFrame(tickFluid);
        }
      }

      function stopFluidLoop() {
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
      }

      const hoverTarget = wordmarkWrap || footerEl;
      hoverTarget.addEventListener('pointermove', (e) => {
        if (isCoarsePointer) return;
        const speed = Math.hypot(e.clientX - lastPointerX, e.clientY - lastPointerY);
        lastPointerX = e.clientX;
        lastPointerY = e.clientY;
        pointerActive = true;
        moveDecay = Math.min(1, Math.max(moveDecay, speed / 28));
        startFluidLoop();
      });

      hoverTarget.addEventListener('pointerleave', () => {
        pointerActive = false;
      });

      if ('IntersectionObserver' in window) {
        const footerIo = new IntersectionObserver((entries) => {
          for (const entry of entries) {
            isInView = entry.isIntersecting;
            if (isInView) {
              footerEl.classList.add('is-wordmark-in');
              startFluidLoop();
            } else {
              stopFluidLoop();
            }
          }
        }, { threshold: 0.08 });
        footerIo.observe(footerEl);
      } else {
        footerEl.classList.add('is-wordmark-in');
      }
    }
  }
})();
