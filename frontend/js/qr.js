/* ==========================================================================
   Lightweight Offline QR Code SVG Encoder (ISO/IEC 18004, Byte Mode, ECC-L)
   Supports Versions 1–4 (up to 78 UTF-8 bytes) — zero external dependencies
   ========================================================================== */
(function (global) {
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];

  function gfMul(a, b) {
    return a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]];
  }

  function rsGenerator(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(poly.length + 1).fill(0);
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], EXP[i]);
      }
      poly = next;
    }
    return poly;
  }

  function rsEncode(data, ecCount) {
    const gen = rsGenerator(ecCount);
    const msg = data.concat(new Array(ecCount).fill(0));
    for (let i = 0; i < data.length; i++) {
      const coef = msg[i];
      if (coef !== 0) {
        for (let j = 0; j < gen.length; j++) {
          msg[i + j] ^= gfMul(gen[j], coef);
        }
      }
    }
    return msg.slice(data.length);
  }

  const VERSIONS = [
    { ver: 1, size: 21, dataCw: 19, ecCw: 7, align: [] },
    { ver: 2, size: 25, dataCw: 34, ecCw: 10, align: [6, 18] },
    { ver: 3, size: 29, dataCw: 55, ecCw: 15, align: [6, 22] },
    { ver: 4, size: 33, dataCw: 80, ecCw: 20, align: [6, 26] }
  ];

  function computeFormatBits(maskId) {
    // ECC Level L = 01
    const data = (0b01 << 3) | (maskId & 0b111);
    let rem = data << 10;
    const gen = 0b10100110111;
    for (let i = 14; i >= 10; i--) {
      if ((rem >> i) & 1) rem ^= gen << (i - 10);
    }
    return ((data << 10) | rem) ^ 0b101010000010010;
  }

  function encodeQRMatrix(text) {
    const bytes = Array.from(new TextEncoder().encode(String(text)));
    const spec = VERSIONS.find((v) => bytes.length <= v.dataCw - 2) || VERSIONS[VERSIONS.length - 1];
    const trimmed = bytes.slice(0, spec.dataCw - 2);

    // Build bit stream: Mode 0100 (Byte) + 8-bit length + payload + terminator + pad bytes
    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
    };
    pushBits(0b0100, 4);
    pushBits(trimmed.length, 8);
    trimmed.forEach((b) => pushBits(b, 8));
    pushBits(0, Math.min(4, spec.dataCw * 8 - bits.length));
    while (bits.length % 8 !== 0) bits.push(0);

    const dataCw = [];
    for (let i = 0; i < bits.length; i += 8) {
      let byte = 0;
      for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
      dataCw.push(byte);
    }
    const padBytes = [0xec, 0x11];
    let padIdx = 0;
    while (dataCw.length < spec.dataCw) {
      dataCw.push(padBytes[padIdx++ % 2]);
    }

    const codewords = dataCw.concat(rsEncode(dataCw, spec.ecCw));

    const n = spec.size;
    const grid = Array.from({ length: n }, () => new Int8Array(n)); // 0 empty, 1 dark, -1 light
    const reserved = Array.from({ length: n }, () => new Uint8Array(n));

    function setMod(r, c, dark, isReserved = true) {
      if (r < 0 || r >= n || c < 0 || c >= n) return;
      grid[r][c] = dark ? 1 : -1;
      if (isReserved) reserved[r][c] = 1;
    }

    function drawFinder(r0, c0) {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const r = r0 + dr;
          const c = c0 + dc;
          if (r < 0 || r >= n || c < 0 || c >= n) continue;
          const inBox = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
          const dark =
            inBox &&
            (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
          setMod(r, c, dark, true);
        }
      }
    }

    drawFinder(0, 0);
    drawFinder(0, n - 7);
    drawFinder(n - 7, 0);

    // Timing patterns
    for (let i = 8; i < n - 8; i++) {
      setMod(6, i, i % 2 === 0, true);
      setMod(i, 6, i % 2 === 0, true);
    }

    // Alignment pattern(s)
    for (const ar of spec.align) {
      for (const ac of spec.align) {
        if (reserved[ar][ac]) continue;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
            setMod(ar + dr, ac + dc, dark, true);
          }
        }
      }
    }

    // Reserve format areas + dark module
    for (let i = 0; i < 9; i++) {
      if (!reserved[8][i]) reserved[8][i] = 1;
      if (!reserved[i][8]) reserved[i][8] = 1;
    }
    for (let i = n - 8; i < n; i++) {
      reserved[8][i] = 1;
      reserved[i][8] = 1;
    }
    setMod(n - 8, 8, true, true);

    // Place data bits in zig-zag columns (Mask 0: (r + c) % 2 === 0)
    const allBits = [];
    codewords.forEach((cw) => {
      for (let i = 7; i >= 0; i--) allBits.push((cw >> i) & 1);
    });

    let bitIdx = 0;
    let upward = true;
    for (let col = n - 1; col > 0; col -= 2) {
      if (col === 6) col--;
      for (let step = 0; step < n; step++) {
        const row = upward ? n - 1 - step : step;
        for (let dx = 0; dx < 2; dx++) {
          const c = col - dx;
          if (!reserved[row][c]) {
            let bit = bitIdx < allBits.length ? allBits[bitIdx++] : 0;
            if ((row + c) % 2 === 0) bit ^= 1; // Mask 0
            setMod(row, c, bit === 1, false);
          }
        }
      }
      upward = !upward;
    }

    // Write format info for ECC-L + Mask 0
    const fmt = computeFormatBits(0);
    const fmtBit = (i) => ((fmt >> (14 - i)) & 1) === 1;

    const coordsA = [
      [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
      [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]
    ];
    const coordsB = [
      [n - 1, 8], [n - 2, 8], [n - 3, 8], [n - 4, 8], [n - 5, 8], [n - 6, 8], [n - 7, 8],
      [8, n - 8], [8, n - 7], [8, n - 6], [8, n - 5], [8, n - 4], [8, n - 3], [8, n - 2], [8, n - 1]
    ];

    for (let i = 0; i < 15; i++) {
      const dark = fmtBit(i);
      grid[coordsA[i][0]][coordsA[i][1]] = dark ? 1 : -1;
      grid[coordsB[i][0]][coordsB[i][1]] = dark ? 1 : -1;
    }

    return grid;
  }

  function renderQRSvg(text, sizePx = 128) {
    const grid = encodeQRMatrix(text);
    const n = grid.length;
    const quiet = 3;
    const total = n + quiet * 2;
    let rects = "";
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (grid[r][c] === 1) {
          rects += `<rect x="${c + quiet}" y="${r + quiet}" width="1" height="1"/>`;
        }
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${sizePx}" height="${sizePx}" shape-rendering="crispEdges" role="img" aria-label="QR Code for ${String(text).replace(/"/g, "")}"><rect width="${total}" height="${total}" fill="#ffffff"/><g fill="#09090b">${rects}</g></svg>`;
  }

  global.EventNexusQR = { encodeQRMatrix, renderQRSvg };
  global.EventraQR = global.EventNexusQR;
})(typeof window !== "undefined" ? window : globalThis);
