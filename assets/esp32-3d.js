/* ==========================================================================
   GARUDA LAB — Glossy Metallic Studio 3D ESP32-WROOM-32 Engine
   Zero external dependencies · Strict CSP compatible
   ========================================================================== */

(function () {
  'use strict';

  const PARTS_META = {
    all: {
      kicker: 'ESP32-WROOM-32U DEVKIT',
      title: 'ESP-WROOM-32U',
      detail: 'Dual-core Xtensa LX6 @ 240 MHz, 520 KB SRAM, 4 MB flash, CP210x USB-UART bridge, and U.FL RF port.',
      yaw: 0.60,
      pitch: 0.46,
      dist: 7.4
    },
    shield: {
      kicker: 'RF MODULE // SHIELDED',
      title: 'ESP-WROOM-32 Module',
      detail: 'Stamped nickel-silver EMI shield covering the ESP32-D0WDQ6 dual-core SoC, 40 MHz crystal, and 4 MB QSPI flash.',
      yaw: 0.46,
      pitch: 0.62,
      dist: 5.8
    },
    cp2102: {
      kicker: 'USB-UART // VID 0x10C4',
      title: 'CP210x Bridge & USB',
      detail: 'Silicon Labs CP2102 USB-to-UART bridge with RTS/DTR auto-bootloader lines for 115200+ baud Web Serial flashing.',
      yaw: -0.44,
      pitch: 0.68,
      dist: 5.2
    },
    antenna: {
      kicker: '2.4 GHZ // SHARED RADIO',
      title: 'U.FL Port & Antenna',
      detail: '802.11 b/g/n Wi-Fi + Bluetooth 4.2 BR/EDR & BLE. WROOM-32U requires an external 2.4 GHz U.FL antenna.',
      yaw: 0.80,
      pitch: 0.54,
      dist: 5.3
    },
    pins: {
      kicker: 'BREAKOUT // 38 PINS',
      title: '38-Pin Gold Headers',
      detail: '3.3V LDO supply rail and multiplexed GPIO headers for ADC, DAC, Touch, UART, I2C, and SPI.',
      yaw: -0.74,
      pitch: 0.34,
      dist: 6.8
    }
  };

  /* ---------------- 4x4 Matrix Math ---------------- */
  function mat4Perspective(fovy, aspect, near, far) {
    const f = 1.0 / Math.tan(fovy / 2);
    const out = new Float32Array(16);
    out[0] = f / aspect;
    out[5] = f;
    out[10] = (far + near) / (near - far);
    out[11] = -1;
    out[14] = (2 * far * near) / (near - far);
    return out;
  }

  function mat4LookAt(eye, target, up) {
    let zx = eye[0] - target[0];
    let zy = eye[1] - target[1];
    let zz = eye[2] - target[2];
    let len = Math.hypot(zx, zy, zz) || 1;
    zx /= len; zy /= len; zz /= len;

    let xx = up[1] * zz - up[2] * zy;
    let xy = up[2] * zx - up[0] * zz;
    let xz = up[0] * zy - up[1] * zx;
    len = Math.hypot(xx, xy, xz) || 1;
    xx /= len; xy /= len; xz /= len;

    const yx = zy * xz - zz * xy;
    const yy = zz * xx - zx * xz;
    const yz = zx * xy - zy * xx;

    const out = new Float32Array(16);
    out[0] = xx; out[1] = yx; out[2] = zx; out[3] = 0;
    out[4] = xy; out[5] = yy; out[6] = zy; out[7] = 0;
    out[8] = xz; out[9] = yz; out[10] = zz; out[11] = 0;
    out[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
    out[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
    out[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
    out[15] = 1;
    return out;
  }

  function mat4Multiply(a, b) {
    const out = new Float32Array(16);
    for (let c = 0; c < 4; c++) {
      const b0 = b[c * 4], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
      out[c * 4]     = a[0] * b0 + a[4] * b1 + a[8]  * b2 + a[12] * b3;
      out[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9]  * b2 + a[13] * b3;
      out[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
      out[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
    }
    return out;
  }

  function mat4TRS(tx, ty, tz, sx, sy, sz) {
    const out = new Float32Array(16);
    out[0] = sx;  out[5] = sy;  out[10] = sz; out[15] = 1;
    out[12] = tx; out[13] = ty; out[14] = tz;
    return out;
  }

  /* ---------------- Geometry Builders ---------------- */
  function createBoxGeometry() {
    const p = [
      -0.5,  0.5,  0.5,   0.5,  0.5,  0.5,   0.5,  0.5, -0.5,  -0.5,  0.5, -0.5,
      -0.5, -0.5, -0.5,   0.5, -0.5, -0.5,   0.5, -0.5,  0.5,  -0.5, -0.5,  0.5,
      -0.5, -0.5,  0.5,   0.5, -0.5,  0.5,   0.5,  0.5,  0.5,  -0.5,  0.5,  0.5,
       0.5, -0.5, -0.5,  -0.5, -0.5, -0.5,  -0.5,  0.5, -0.5,   0.5,  0.5, -0.5,
       0.5, -0.5,  0.5,   0.5, -0.5, -0.5,   0.5,  0.5, -0.5,   0.5,  0.5,  0.5,
      -0.5, -0.5, -0.5,  -0.5, -0.5,  0.5,  -0.5,  0.5,  0.5,  -0.5,  0.5, -0.5
    ];
    const n = [
       0,  1,  0,   0,  1,  0,   0,  1,  0,   0,  1,  0,
       0, -1,  0,   0, -1,  0,   0, -1,  0,   0, -1,  0,
       0,  0,  1,   0,  0,  1,   0,  0,  1,   0,  0,  1,
       0,  0, -1,   0,  0, -1,   0,  0, -1,   0,  0, -1,
       1,  0,  0,   1,  0,  0,   1,  0,  0,   1,  0,  0,
      -1,  0,  0,  -1,  0,  0,  -1,  0,  0,  -1,  0,  0
    ];
    const uv = [];
    for (let i = 0; i < 6; i++) uv.push(0, 1,  1, 1,  1, 0,  0, 0);
    const idx = [];
    for (let i = 0; i < 6; i++) {
      const o = i * 4;
      idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
    }
    return {
      positions: new Float32Array(p),
      normals: new Float32Array(n),
      uvs: new Float32Array(uv),
      indices: new Uint16Array(idx)
    };
  }

  function createCylinderGeometry(segments) {
    const p = [], n = [], uv = [], idx = [];
    for (let i = 0; i <= segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      const x = Math.cos(a) * 0.5, z = Math.sin(a) * 0.5;
      p.push(x, 0.5, z, x, -0.5, z);
      n.push(Math.cos(a), 0, Math.sin(a), Math.cos(a), 0, Math.sin(a));
      uv.push(i / segments, 0, i / segments, 1);
    }
    for (let i = 0; i < segments; i++) {
      const k = i * 2;
      idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
    }
    const topCenter = p.length / 3;
    p.push(0, 0.5, 0); n.push(0, 1, 0); uv.push(0.5, 0.5);
    for (let i = 0; i <= segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      p.push(Math.cos(a) * 0.5, 0.5, Math.sin(a) * 0.5);
      n.push(0, 1, 0);
      uv.push(0.5 + Math.cos(a) * 0.5, 0.5 + Math.sin(a) * 0.5);
    }
    for (let i = 0; i < segments; i++) idx.push(topCenter, topCenter + 1 + i + 1, topCenter + 1 + i);

    const botCenter = p.length / 3;
    p.push(0, -0.5, 0); n.push(0, -1, 0); uv.push(0.5, 0.5);
    for (let i = 0; i <= segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      p.push(Math.cos(a) * 0.5, -0.5, Math.sin(a) * 0.5);
      n.push(0, -1, 0);
      uv.push(0.5 + Math.cos(a) * 0.5, 0.5 + Math.sin(a) * 0.5);
    }
    for (let i = 0; i < segments; i++) idx.push(botCenter, botCenter + 1 + i, botCenter + 1 + i + 1);

    return {
      positions: new Float32Array(p),
      normals: new Float32Array(n),
      uvs: new Float32Array(uv),
      indices: new Uint16Array(idx)
    };
  }

  /* ---------------- High-Contrast Glossy Textures ---------------- */
  function makePcbTexture() {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 1024;
    const ctx = c.getContext('2d');

    // Glossy obsidian-charcoal soldermask
    ctx.fillStyle = '#181a1f';
    ctx.fillRect(0, 0, c.width, c.height);

    // Subtle internal copper pour
    ctx.fillStyle = '#1f2228';
    ctx.fillRect(90, 84, 332, 860);

    // Crisp copper-gold traces
    ctx.strokeStyle = '#8b5e2d';
    ctx.lineWidth = 3.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let i = 0; i < 19; i++) {
      const py = 120 + i * 44;
      ctx.beginPath();
      ctx.moveTo(34, py); ctx.lineTo(122, py);
      ctx.lineTo(156, py + (i % 2 === 0 ? 12 : -12));
      ctx.lineTo(222, py + (i % 2 === 0 ? 12 : -12));
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(478, py); ctx.lineTo(390, py);
      ctx.lineTo(356, py + (i % 2 === 0 ? -12 : 12));
      ctx.lineTo(290, py + (i % 2 === 0 ? -12 : 12));
      ctx.stroke();

      ctx.fillStyle = '#c99c4a';
      ctx.beginPath();
      ctx.arc(222, py + (i % 2 === 0 ? 12 : -12), 4, 0, Math.PI * 2);
      ctx.arc(290, py + (i % 2 === 0 ? -12 : 12), 4, 0, Math.PI * 2);
      ctx.fill();
    }

    const leftLabels = ['3V3','EN','VP','VN','34','35','32','33','25','26','27','14','12','GND','13','D2','D3','CMD','5V'];
    const rightLabels = ['GND','23','22','TX0','RX0','21','GND','19','18','05','17','16','04','00','02','15','D1','D0','CLK'];

    ctx.font = 'bold 16px monospace';
    for (let i = 0; i < 19; i++) {
      const py = 120 + i * 44;
      ctx.fillStyle = '#f2ca6b';
      ctx.beginPath(); ctx.arc(34, py, 10.5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#09090a';
      ctx.beginPath(); ctx.arc(34, py, 4.5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#f4efe4';
      ctx.textAlign = 'left';
      ctx.fillText(leftLabels[i], 52, py + 5);

      ctx.fillStyle = '#f2ca6b';
      ctx.beginPath(); ctx.arc(478, py, 10.5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#09090a';
      ctx.beginPath(); ctx.arc(478, py, 4.5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#f4efe4';
      ctx.textAlign = 'right';
      ctx.fillText(rightLabels[i], 460, py + 5);
    }

    const holes = [[34, 42], [478, 42], [34, 982], [478, 982]];
    for (const [hx, hy] of holes) {
      ctx.fillStyle = '#eec25e';
      ctx.beginPath(); ctx.arc(hx, hy, 17, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#09090a';
      ctx.beginPath(); ctx.arc(hx, hy, 9.5, 0, Math.PI * 2); ctx.fill();
    }

    ctx.fillStyle = '#f7f3ea';
    ctx.textAlign = 'center';
    ctx.font = 'bold 21px monospace';
    ctx.fillText('GARUDA LAB', 256, 610);
    ctx.font = 'bold 14px monospace';
    ctx.fillStyle = '#f05a24';
    ctx.fillText('ESP32-WROOM-32U', 256, 636);
    ctx.fillStyle = '#ece6da';
    ctx.fillText('EN', 112, 916);
    ctx.fillText('BOOT', 400, 916);
    ctx.fillText('CP2102', 256, 816);

    return c;
  }

  function makeShieldTexture() {
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 1024;
    const ctx = c.getContext('2d');

    // Matte anodized brushed nickel-silver
    const grad = ctx.createLinearGradient(0, 0, 1024, 1024);
    grad.addColorStop(0, '#b9bec7');
    grad.addColorStop(0.5, '#9ea4ae');
    grad.addColorStop(1, '#848a94');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1024, 1024);

    for (let y = 0; y < 1024; y += 3) {
      ctx.fillStyle = y % 6 === 0 ? 'rgba(255,255,255,0.06)' : 'rgba(15,16,20,0.05)';
      ctx.fillRect(0, y, 1024, 1.5);
    }

    ctx.strokeStyle = 'rgba(20,22,26,0.32)';
    ctx.lineWidth = 10;
    ctx.strokeRect(42, 42, 940, 940);
    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.lineWidth = 3;
    ctx.strokeRect(52, 52, 920, 920);

    // Garuda emblem
    ctx.strokeStyle = '#1b1c20';
    ctx.lineWidth = 10;
    ctx.beginPath(); ctx.arc(196, 210, 66, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(196, 162); ctx.lineTo(196, 258);
    ctx.moveTo(148, 210); ctx.lineTo(244, 210);
    ctx.stroke();

    ctx.fillStyle = '#e8501a';
    ctx.beginPath(); ctx.arc(196, 210, 17, 0, Math.PI * 2); ctx.fill();

    ctx.fillStyle = '#16171a';
    ctx.textAlign = 'left';
    ctx.font = 'bold 66px monospace';
    ctx.fillText('ESP-WROOM-32', 300, 200);
    ctx.font = 'bold 38px monospace';
    ctx.fillStyle = '#313339';
    ctx.fillText('GARUDA LAB EDITION', 300, 260);

    ctx.fillStyle = '#1f2025';
    ctx.font = 'bold 40px monospace';
    ctx.fillText('XTENSA LX6 · 240 MHz', 112, 490);
    ctx.fillText('WI-FI 802.11 B/G/N', 112, 560);
    ctx.fillText('BLE 4.2 · 4MB QSPI', 112, 630);

    ctx.strokeStyle = 'rgba(25,27,32,0.42)';
    ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(112, 706); ctx.lineTo(912, 706); ctx.stroke();

    ctx.font = 'bold 32px monospace';
    ctx.fillText('FCC ID: 2AC7Z-ESPWROOM32', 112, 788);
    ctx.fillStyle = '#3a3c42';
    ctx.fillText('ISM 2.4GHZ · SHARED RADIO', 112, 848);

    return c;
  }

  function makeChipTexture(label, sub) {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#22242a';
    ctx.fillRect(0, 0, 256, 256);
    ctx.strokeStyle = '#3c3f48';
    ctx.lineWidth = 6;
    ctx.strokeRect(8, 8, 240, 240);
    ctx.fillStyle = '#e8501a';
    ctx.beginPath(); ctx.arc(40, 40, 10, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#f2ece0';
    ctx.textAlign = 'center';
    ctx.font = 'bold 30px monospace';
    ctx.fillText(label, 128, 120);
    ctx.font = 'bold 19px monospace';
    ctx.fillStyle = '#b4b0a6';
    ctx.fillText(sub, 128, 154);
    return c;
  }

  function makeAntennaTexture() {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 256;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#181a1f';
    ctx.fillRect(0, 0, 512, 256);
    ctx.strokeStyle = '#f2ca6b';
    ctx.lineWidth = 18;
    ctx.lineCap = 'square';
    ctx.beginPath();
    ctx.moveTo(70, 224); ctx.lineTo(70, 52); ctx.lineTo(155, 52);
    ctx.lineTo(155, 174); ctx.lineTo(240, 174); ctx.lineTo(240, 52);
    ctx.lineTo(325, 52); ctx.lineTo(325, 174); ctx.lineTo(410, 174);
    ctx.lineTo(410, 42); ctx.lineTo(468, 42);
    ctx.stroke();
    ctx.fillStyle = '#f2ece0';
    ctx.font = 'bold 20px monospace';
    ctx.fillText('2.4GHz RF', 184, 226);
    return c;
  }

  /* ---------------- Matte Studio Shaders (Exposure 0.8, ACESFilmic) ---------------- */
  const VS_SRC = `
    attribute vec3 aPos;
    attribute vec3 aNorm;
    attribute vec2 aUv;
    uniform mat4 uMvp;
    uniform mat4 uModel;
    varying vec3 vNorm;
    varying vec3 vWorldPos;
    varying vec2 vUv;
    void main() {
      vec4 wp = uModel * vec4(aPos, 1.0);
      vWorldPos = wp.xyz;
      vNorm = mat3(uModel) * aNorm;
      vUv = aUv;
      gl_Position = uMvp * vec4(aPos, 1.0);
    }
  `;

  const FS_SRC = `
    precision mediump float;
    varying vec3 vNorm;
    varying vec3 vWorldPos;
    varying vec2 vUv;
    uniform vec3 uColor;
    uniform vec3 uEmissive;
    uniform vec3 uCamPos;
    uniform float uMetal;
    uniform float uRough;
    uniform float uUseTex;
    uniform float uHighlight;
    uniform sampler2D uTex;

    // Subtle low-intensity matte studio environment
    vec3 sampleMatteEnv(vec3 R) {
      float up = clamp(R.y * 0.5 + 0.5, 0.0, 1.0);
      return mix(vec3(0.06, 0.065, 0.075), vec3(0.20, 0.21, 0.24), up);
    }

    vec3 acesFilm(vec3 x) {
      return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
    }

    void main() {
      vec3 N = normalize(vNorm);
      vec3 V = normalize(uCamPos - vWorldPos);
      vec3 R = reflect(-V, N);

      vec3 albedo = uColor;
      if (uUseTex > 0.5) {
        albedo *= texture2D(uTex, vUv).rgb;
      }

      // One soft top-left warm key light + one weak cool rim light from behind
      vec3 LKey = normalize(vec3(-3.6, 6.2, 4.2));
      vec3 LRim = normalize(vec3(3.4, 2.2, -5.0));

      float NdotV = max(dot(N, V), 0.001);
      float NdotKey = max(dot(N, LKey), 0.0);
      float NdotRim = max(dot(N, LRim), 0.0);

      // Matte Fresnel (attenuated metalness & roughness)
      vec3 F0 = mix(vec3(0.035), albedo, uMetal);
      vec3 F = F0 + (1.0 - F0) * pow(1.0 - NdotV, 5.0);

      vec3 kD = (1.0 - F) * (1.0 - uMetal * 0.65);

      // Hemisphere/ambient ~0.25 + soft warm key + weak cool rim
      float hemi = 0.22 + 0.06 * clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
      vec3 diffuse = kD * albedo * (
        hemi +
        NdotKey * vec3(1.04, 0.98, 0.90) * 0.85 +
        NdotRim * vec3(0.58, 0.68, 0.82) * 0.28
      );

      // Broad matte specular response (high roughness, low env intensity)
      vec3 HKey = normalize(LKey + V);
      float shininess = mix(10.0, 46.0, 1.0 - uRough);
      float specKey = pow(max(dot(N, HKey), 0.0), shininess);

      vec3 HRim = normalize(LRim + V);
      float specRim = pow(max(dot(N, HRim), 0.0), 22.0);

      vec3 envSpec = sampleMatteEnv(R) * F * 0.26 * (1.0 - uRough * 0.5);
      vec3 directSpec = F * specKey * 0.42 * (1.0 - uRough * 0.4) +
                        vec3(0.62, 0.72, 0.86) * specRim * 0.16;

      float rimSelect = pow(1.0 - NdotV, 2.5) * uHighlight;
      vec3 col = diffuse + envSpec + directSpec + uEmissive + vec3(1.0, 0.35, 0.12) * (rimSelect * 0.45 + uHighlight * 0.12);

      // Exposure 0.8 + ACES Filmic tone mapping
      col = acesFilm(col * 0.80);
      col = pow(col, vec3(1.0 / 2.2));
      gl_FragColor = vec4(col, 1.0);
    }
  `;

  function compileShader(gl, type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  }

  function createProgram(gl) {
    const vs = compileShader(gl, gl.VERTEX_SHADER, VS_SRC);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FS_SRC);
    if (!vs || !fs) return null;
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
    return prog;
  }

  function createGLTexture(gl, canvasEl) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvasEl);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  function createMeshBuffers(gl, geom) {
    const posBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.bufferData(gl.ARRAY_BUFFER, geom.positions, gl.STATIC_DRAW);

    const normBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, normBuf);
    gl.bufferData(gl.ARRAY_BUFFER, geom.normals, gl.STATIC_DRAW);

    const uvBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
    gl.bufferData(gl.ARRAY_BUFFER, geom.uvs, gl.STATIC_DRAW);

    const idxBuf = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, geom.indices, gl.STATIC_DRAW);

    return { posBuf, normBuf, uvBuf, idxBuf, count: geom.indices.length };
  }

  /* ---------------- Board Assembly (No Bottom Plate) ---------------- */
  function buildEsp32Nodes(textures) {
    const nodes = [];
    const add = (partId, geomType, pos, size, mat, explodeVec) => {
      nodes.push({ partId, geomType, pos, size, mat, explodeVec: explodeVec || [0, 0, 0] });
    };

    // 38-Pin Gold ENIG Headers (matte brushed brass/gold)
    const pinRowsX = [-1.22, 1.22];
    for (const px of pinRowsX) {
      add('pins', 'box', [px, -0.17, 0.05], [0.24, 0.22, 4.38], {
        color: [0.11, 0.11, 0.12], metal: 0.04, rough: 0.78
      }, [px > 0 ? 0.16 : -0.16, -0.78, 0]);
      for (let i = 0; i < 19; i++) {
        const pz = -2.0 + i * 0.228;
        add('pins', 'box', [px, -0.46, pz], [0.064, 0.64, 0.064], {
          color: [0.88, 0.70, 0.32], metal: 0.56, rough: 0.44
        }, [px > 0 ? 0.16 : -0.16, -0.78, 0]);
        add('pins', 'cyl', [px, 0.092, pz], [0.11, 0.045, 0.11], {
          color: [0.78, 0.80, 0.84], metal: 0.52, rough: 0.46
        }, [0, -0.25, 0]);
      }
    }

    // Main 4-Layer Matte FR4 PCB
    add('all', 'box', [0, 0, 0], [2.78, 0.14, 5.45], {
      color: [1.0, 1.0, 1.0], metal: 0.04, rough: 0.76, tex: textures.pcb
    });

    // Matte Stainless Micro-USB Port
    add('cp2102', 'box', [0, 0.19, 2.54], [0.78, 0.25, 0.56], {
      color: [0.76, 0.78, 0.82], metal: 0.58, rough: 0.42
    }, [0, 0.52, 0.18]);
    add('cp2102', 'box', [0, 0.19, 2.74], [0.62, 0.14, 0.20], {
      color: [0.06, 0.06, 0.07], metal: 0.04, rough: 0.82
    }, [0, 0.52, 0.18]);
    add('cp2102', 'box', [-0.43, 0.10, 2.48], [0.10, 0.06, 0.28], {
      color: [0.76, 0.78, 0.82], metal: 0.54, rough: 0.45
    }, [0, 0.52, 0.18]);
    add('cp2102', 'box', [0.43, 0.10, 2.48], [0.10, 0.06, 0.28], {
      color: [0.76, 0.78, 0.82], metal: 0.54, rough: 0.45
    }, [0, 0.52, 0.18]);

    // Matte CP2102 USB-to-UART Bridge QFN-28
    add('cp2102', 'box', [0, 0.125, 1.66], [0.54, 0.10, 0.54], {
      color: [1.0, 1.0, 1.0], metal: 0.06, rough: 0.68, tex: textures.cp2102
    }, [0, 0.62, 0]);
    for (let k = -2; k <= 2; k++) {
      add('cp2102', 'box', [-0.29, 0.09, 1.66 + k * 0.09], [0.08, 0.04, 0.045], {
        color: [0.88, 0.72, 0.34], metal: 0.55, rough: 0.44
      }, [0, 0.62, 0]);
      add('cp2102', 'box', [0.29, 0.09, 1.66 + k * 0.09], [0.08, 0.04, 0.045], {
        color: [0.88, 0.72, 0.34], metal: 0.55, rough: 0.44
      }, [0, 0.62, 0]);
    }

    // AMS1117 3.3V Voltage Regulator + Matte Tab + Bulk Cap
    add('pins', 'box', [-0.64, 0.13, 1.12], [0.38, 0.12, 0.56], {
      color: [0.13, 0.13, 0.15], metal: 0.05, rough: 0.72
    }, [0, 0.28, 0]);
    add('pins', 'box', [-0.64, 0.115, 0.78], [0.34, 0.07, 0.20], {
      color: [0.76, 0.78, 0.82], metal: 0.55, rough: 0.45
    }, [0, 0.28, 0]);
    add('pins', 'box', [0.64, 0.145, 1.12], [0.30, 0.16, 0.44], {
      color: [0.84, 0.44, 0.16], metal: 0.05, rough: 0.62
    }, [0, 0.28, 0]);

    // EN (left) & BOOT (right) Tactile Switches
    for (const sx of [-0.74, 0.74]) {
      add('all', 'box', [sx, 0.14, 2.28], [0.38, 0.14, 0.34], {
        color: [0.76, 0.78, 0.82], metal: 0.54, rough: 0.44
      });
      add('all', 'cyl', [sx, 0.245, 2.28], [0.19, 0.11, 0.19], {
        color: [0.14, 0.14, 0.16], metal: 0.04, rough: 0.76
      });
    }

    // Subtle Status LEDs (no bloom)
    add('led_pwr', 'box', [-0.42, 0.11, 1.92], [0.13, 0.08, 0.09], {
      color: [0.95, 0.38, 0.12], emissive: [0.42, 0.14, 0.03], metal: 0.05, rough: 0.55
    });
    add('led_io2', 'box', [0.42, 0.11, 1.92], [0.13, 0.08, 0.09], {
      color: [0.95, 0.45, 0.16], emissive: [0.38, 0.13, 0.03], metal: 0.05, rough: 0.55
    });

    // ESP-WROOM-32 Module Substrate & Castellated Gold Pads
    add('soc', 'box', [0, 0.13, -1.06], [1.84, 0.11, 2.52], {
      color: [0.12, 0.13, 0.15], metal: 0.04, rough: 0.76
    });
    for (let i = 0; i < 12; i++) {
      const mz = -1.78 + i * 0.155;
      add('soc', 'box', [-0.92, 0.13, mz], [0.06, 0.115, 0.075], {
        color: [0.88, 0.72, 0.34], metal: 0.56, rough: 0.42
      });
      add('soc', 'box', [0.92, 0.13, mz], [0.06, 0.115, 0.075], {
        color: [0.88, 0.72, 0.34], metal: 0.56, rough: 0.42
      });
    }

    // Internal Silicon inside WROOM-32 (revealed when RF Shield lifts!)
    add('soc', 'box', [-0.18, 0.22, -0.78], [0.68, 0.09, 0.68], {
      color: [1.0, 1.0, 1.0], metal: 0.06, rough: 0.65, tex: textures.esp32
    }, [0, 0.22, 0]);
    add('soc', 'box', [0.46, 0.22, -0.82], [0.38, 0.09, 0.48], {
      color: [1.0, 1.0, 1.0], metal: 0.06, rough: 0.68, tex: textures.flash
    }, [0, 0.22, 0]);
    add('soc', 'box', [-0.22, 0.22, -1.36], [0.36, 0.09, 0.26], {
      color: [0.78, 0.80, 0.84], metal: 0.54, rough: 0.45
    }, [0, 0.22, 0]);

    // 2.4 GHz Antenna Section + U.FL Coaxial Port
    add('antenna', 'box', [0, 0.14, -2.08], [1.80, 0.12, 0.56], {
      color: [1.0, 1.0, 1.0], metal: 0.08, rough: 0.65, tex: textures.antenna
    }, [0, 0.52, -0.22]);
    add('antenna', 'box', [0.58, 0.18, -2.05], [0.28, 0.06, 0.28], {
      color: [0.78, 0.78, 0.75], metal: 0.06, rough: 0.62
    }, [0, 0.52, -0.22]);
    add('antenna', 'cyl', [0.58, 0.25, -2.05], [0.24, 0.11, 0.24], {
      color: [0.88, 0.70, 0.32], metal: 0.58, rough: 0.42
    }, [0, 0.52, -0.22]);
    add('antenna', 'cyl', [0.58, 0.30, -2.05], [0.08, 0.06, 0.08], {
      color: [0.92, 0.78, 0.46], metal: 0.60, rough: 0.40
    }, [0, 0.52, -0.22]);

    // Matte Brushed Aluminum Stepped RF Shield Can (lifts off when inspecting shield!)
    add('shield', 'box', [0, 0.26, -0.82], [1.74, 0.16, 1.90], {
      color: [0.74, 0.77, 0.82], metal: 0.52, rough: 0.46
    }, [0, 1.05, 0]);
    add('shield', 'box', [0, 0.38, -0.82], [1.66, 0.12, 1.82], {
      color: [1.0, 1.0, 1.0], metal: 0.48, rough: 0.48, tex: textures.shield
    }, [0, 1.05, 0]);

    return nodes;
  }

  /* ---------------- Viewport Controller Class ---------------- */
  class Esp32Viewport {
    constructor(canvas, options) {
      this.canvas = canvas;
      this.opts = options || {};
      this.activePart = 'all';
      this.pulseTarget = null;
      this.partExpand = { shield: 0, cp2102: 0, antenna: 0, pins: 0, soc: 0 };

      this.targetYaw = options.yaw !== undefined ? options.yaw : 0.60;
      this.targetPitch = options.pitch !== undefined ? options.pitch : 0.46;
      this.targetDist = options.dist !== undefined ? options.dist : 7.4;

      this.yaw = this.targetYaw;
      this.pitch = this.targetPitch;
      this.dist = this.targetDist;

      this.isDragging = false;
      this.lastX = 0;
      this.lastY = 0;
      this.dragMoved = 0;
      this.autoSpin = options.autoSpin !== false;
      this.scrollOffset = 0;
      this.isVisible = true;

      this.gl = canvas.getContext('webgl2', { antialias: true, alpha: true }) ||
                canvas.getContext('webgl', { antialias: true, alpha: true });

      if (!this.gl) {
        this.initFallback2D();
        return;
      }

      this.initGL();
      this.bindEvents();
      this.resize();
      this.startLoop();
    }

    initFallback2D() {
      const ctx = this.canvas.getContext('2d');
      if (!ctx) return;
      const w = this.canvas.width = this.canvas.clientWidth || 640;
      const h = this.canvas.height = this.canvas.clientHeight || 400;
      ctx.clearRect(0, 0, w, h);
      ctx.strokeStyle = '#e8501a';
      ctx.lineWidth = 2;
      ctx.strokeRect(w * 0.3, h * 0.2, w * 0.4, h * 0.6);
      ctx.fillStyle = '#eeeae1';
      ctx.font = 'bold 14px monospace';
      ctx.textAlign = 'center';
      ctx.fillText('ESP32-WROOM-32 · 3D BOARD', w / 2, h / 2);
    }

    initGL() {
      const gl = this.gl;
      this.prog = createProgram(gl);
      if (!this.prog) return;

      this.locs = {
        aPos: gl.getAttribLocation(this.prog, 'aPos'),
        aNorm: gl.getAttribLocation(this.prog, 'aNorm'),
        aUv: gl.getAttribLocation(this.prog, 'aUv'),
        uMvp: gl.getUniformLocation(this.prog, 'uMvp'),
        uModel: gl.getUniformLocation(this.prog, 'uModel'),
        uColor: gl.getUniformLocation(this.prog, 'uColor'),
        uEmissive: gl.getUniformLocation(this.prog, 'uEmissive'),
        uCamPos: gl.getUniformLocation(this.prog, 'uCamPos'),
        uMetal: gl.getUniformLocation(this.prog, 'uMetal'),
        uRough: gl.getUniformLocation(this.prog, 'uRough'),
        uUseTex: gl.getUniformLocation(this.prog, 'uUseTex'),
        uHighlight: gl.getUniformLocation(this.prog, 'uHighlight'),
        uTex: gl.getUniformLocation(this.prog, 'uTex')
      };

      this.geoms = {
        box: createMeshBuffers(gl, createBoxGeometry()),
        cyl: createMeshBuffers(gl, createCylinderGeometry(24))
      };

      this.textures = {
        pcb: createGLTexture(gl, makePcbTexture()),
        shield: createGLTexture(gl, makeShieldTexture()),
        cp2102: createGLTexture(gl, makeChipTexture('CP2102', 'UART')),
        esp32: createGLTexture(gl, makeChipTexture('ESP32', 'D0WDQ6')),
        flash: createGLTexture(gl, makeChipTexture('4MB', 'QSPI')),
        antenna: createGLTexture(gl, makeAntennaTexture())
      };

      this.nodes = buildEsp32Nodes(this.textures);
      gl.enable(gl.DEPTH_TEST);
      gl.enable(gl.CULL_FACE);
    }

    bindEvents() {
      const c = this.canvas;
      c.addEventListener('pointerdown', (e) => {
        this.isDragging = true;
        this.dragMoved = 0;
        this.lastX = e.clientX;
        this.lastY = e.clientY;
        this.autoSpin = false;
        c.setPointerCapture(e.pointerId);
      });

      c.addEventListener('pointermove', (e) => {
        if (!this.isDragging) return;
        const dx = e.clientX - this.lastX;
        const dy = e.clientY - this.lastY;
        this.lastX = e.clientX;
        this.lastY = e.clientY;
        this.dragMoved += Math.abs(dx) + Math.abs(dy);
        this.targetYaw -= dx * 0.0085;
        this.targetPitch = Math.max(0.12, Math.min(1.42, this.targetPitch + dy * 0.0085));
      });

      const endDrag = (e) => {
        if (!this.isDragging) return;
        this.isDragging = false;
        if (this.dragMoved < 6) {
          this.pickPartAt(e.clientX, e.clientY);
        }
      };

      c.addEventListener('pointerup', endDrag);
      c.addEventListener('pointercancel', endDrag);

      window.addEventListener('resize', () => this.resize());
    }

    resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.floor(this.canvas.clientWidth * dpr));
      const h = Math.max(1, Math.floor(this.canvas.clientHeight * dpr));
      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = w;
        this.canvas.height = h;
      }
      if (this.gl) glViewport(this.gl, w, h);
    }

    pickPartAt(clientX, clientY) {
      const rect = this.canvas.getBoundingClientRect();
      const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
      const ny = -(((clientY - rect.top) / rect.height) * 2 - 1);

      const candidates = [
        { id: 'shield', pos: [0, 0.36, -0.82] },
        { id: 'antenna', pos: [0, 0.20, -2.08] },
        { id: 'cp2102', pos: [0, 0.16, 1.85] },
        { id: 'pins', pos: [1.22, -0.35, 0] },
        { id: 'pins', pos: [-1.22, -0.35, 0] }
      ];

      if (!this.lastVp) return;
      let bestId = 'all';
      let bestDist = 0.36;
      for (const cand of candidates) {
        const [x, y, z] = cand.pos;
        const m = this.lastVp;
        const cx = m[0] * x + m[4] * y + m[8] * z + m[12];
        const cy = m[1] * x + m[5] * y + m[9] * z + m[13];
        const cw = m[3] * x + m[7] * y + m[11] * z + m[15];
        if (cw <= 0.01) continue;
        const d = Math.hypot(cx / cw - nx, cy / cw - ny);
        if (d < bestDist) {
          bestDist = d;
          bestId = cand.id;
        }
      }

      this.focusPart(bestId, false);
    }

    focusPart(partId, moveCamera) {
      const meta = PARTS_META[partId] || PARTS_META.all;
      this.activePart = partId;
      this.pulseTarget = partId === 'all' ? null : partId;

      if (moveCamera !== false) {
        this.targetYaw = meta.yaw;
        this.targetPitch = meta.pitch;
        this.targetDist = meta.dist;
      }

      if (typeof this.opts.onPartSelect === 'function') {
        this.opts.onPartSelect(partId, meta);
      }
    }

    setPreset(preset) {
      this.autoSpin = false;
      if (preset === 'iso') {
        this.focusPart('all', true);
      } else if (preset === 'top') {
        this.targetYaw = 0.02; this.targetPitch = 1.38; this.targetDist = 7.2;
      } else if (preset === 'shield') {
        this.focusPart('shield', true);
      }
    }

    setScrollProgress(p) {
      this.scrollOffset = Math.max(0, Math.min(1, p));
    }

    setVisible(v) {
      this.isVisible = Boolean(v);
    }

    zoomBy(delta) {
      this.targetDist = Math.max(4.4, Math.min(10.5, this.targetDist + delta));
    }

    startLoop() {
      const step = (now) => {
        if (this.isVisible) {
          this.render(now * 0.001);
        }
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }

    render(t) {
      const gl = this.gl;
      if (!gl || !this.prog) return;
      this.resize();

      const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (this.autoSpin && !reduced) {
        this.targetYaw += 0.0022;
      }

      const damp = reduced ? 1 : 0.095;
      const scrollYaw = reduced ? 0 : this.scrollOffset * 0.42;
      const scrollPitch = reduced ? 0 : this.scrollOffset * 0.14;
      this.yaw += (this.targetYaw + scrollYaw - this.yaw) * damp;
      this.pitch += (Math.min(1.42, this.targetPitch + scrollPitch) - this.pitch) * damp;
      this.dist += (this.targetDist - this.dist) * damp;

      for (const k of Object.keys(this.partExpand)) {
        const targetVal = (this.activePart === k || (k === 'soc' && this.activePart === 'shield')) ? 1.0 : 0.0;
        this.partExpand[k] += (targetVal - this.partExpand[k]) * damp;
      }

      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.useProgram(this.prog);

      const aspect = this.canvas.width / Math.max(1, this.canvas.height);
      const proj = mat4Perspective(0.58, aspect, 0.1, 60.0);

      const floatY = reduced ? 0 : Math.sin(t * 1.35) * 0.04;
      const eyeX = Math.sin(this.yaw) * Math.cos(this.pitch) * this.dist;
      const eyeY = Math.sin(this.pitch) * this.dist;
      const eyeZ = Math.cos(this.yaw) * Math.cos(this.pitch) * this.dist;

      const view = mat4LookAt([eyeX, eyeY, eyeZ], [0, floatY * 0.5, 0], [0, 1, 0]);
      const vp = mat4Multiply(proj, view);
      this.lastVp = vp;

      gl.uniform3f(this.locs.uCamPos, eyeX, eyeY, eyeZ);

      const pulseWave = 0.5 + 0.5 * Math.sin(t * 4.2);
      let activeGeom = null;

      for (const node of this.nodes) {
        const geom = this.geoms[node.geomType];
        if (activeGeom !== geom) {
          activeGeom = geom;
          gl.bindBuffer(gl.ARRAY_BUFFER, geom.posBuf);
          gl.enableVertexAttribArray(this.locs.aPos);
          gl.vertexAttribPointer(this.locs.aPos, 3, gl.FLOAT, false, 0, 0);

          gl.bindBuffer(gl.ARRAY_BUFFER, geom.normBuf);
          gl.enableVertexAttribArray(this.locs.aNorm);
          gl.vertexAttribPointer(this.locs.aNorm, 3, gl.FLOAT, false, 0, 0);

          gl.bindBuffer(gl.ARRAY_BUFFER, geom.uvBuf);
          gl.enableVertexAttribArray(this.locs.aUv);
          gl.vertexAttribPointer(this.locs.aUv, 2, gl.FLOAT, false, 0, 0);

          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, geom.idxBuf);
        }

        const exp = this.partExpand[node.partId] || 0;
        const tx = node.pos[0] + node.explodeVec[0] * exp;
        const ty = node.pos[1] + node.explodeVec[1] * exp + floatY;
        const tz = node.pos[2] + node.explodeVec[2] * exp;
        const model = mat4TRS(tx, ty, tz, node.size[0], node.size[1], node.size[2]);
        const mvp = mat4Multiply(vp, model);

        gl.uniformMatrix4fv(this.locs.uModel, false, model);
        gl.uniformMatrix4fv(this.locs.uMvp, false, mvp);

        const m = node.mat;
        gl.uniform3fv(this.locs.uColor, m.color);

        let em = m.emissive || [0, 0, 0];
        if (node.partId === 'led_io2') {
          const blink = 0.35 + 0.65 * Math.max(0, Math.sin(t * 3.0));
          em = [0.42 * blink, 0.14 * blink, 0.03 * blink];
        }
        gl.uniform3fv(this.locs.uEmissive, em);
        gl.uniform1f(this.locs.uMetal, m.metal);
        gl.uniform1f(this.locs.uRough, m.rough);

        const isHighlighted = this.pulseTarget && node.partId === this.pulseTarget;
        gl.uniform1f(this.locs.uHighlight, isHighlighted ? (0.45 + 0.55 * pulseWave) : 0.0);

        if (m.tex) {
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, m.tex);
          gl.uniform1i(this.locs.uTex, 0);
          gl.uniform1f(this.locs.uUseTex, 1.0);
        } else {
          gl.uniform1f(this.locs.uUseTex, 0.0);
        }

        gl.drawElements(gl.TRIANGLES, geom.count, gl.UNSIGNED_SHORT, 0);
      }
    }
  }

  function glViewport(gl, w, h) {
    gl.viewport(0, 0, w, h);
  }

  window.GarudaEsp32Engine = {
    Esp32Viewport,
    PARTS_META
  };
})();
