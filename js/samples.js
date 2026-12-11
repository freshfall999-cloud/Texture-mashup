/* Texture Mashup: two small sample packs, drawn by code, so the app has
 * something to show before you add your own packs. No game artwork is used.
 */
(function (root) {
  'use strict';
  const TM = (root.TM = root.TM || {});
  const { ZipWriter, encodePNG } = TM.zip;

  function hash(x, y, s) {
    let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s | 0, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  }

  const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
  const shade = (c, k) => [c[0] * k, c[1] * k, c[2] * k, 255];

  // Each painter returns [r, g, b, a] for cell (x, y) of an n-by-n texture.
  // `g` is grid position on a 16-cell grid, so both sizes share a layout.
  const PAINT = {
    stone(x, y, n, st) {
      const crack = hash(x >> 1, (y * 3) >> 2, 5) > 0.88 ? 0.72 : 1;
      return shade([128, 130, 132], (0.78 + 0.34 * st.noise(x, y, 1)) * crack);
    },
    dirt(x, y, n, st) {
      const pebble = hash(x, y, 9) > 0.93 ? 1.3 : 1;
      return shade([126, 88, 58], (0.8 + 0.36 * st.noise(x, y, 2)) * pebble);
    },
    sand(x, y, n, st) {
      return shade([222, 208, 160], 0.9 + 0.14 * st.noise(x, y, 3));
    },
    moss(x, y, n, st) {
      const tuft = hash(x >> 1, y >> 1, 4) > 0.7 ? 1.18 : 1;
      return shade([92, 138, 70], (0.78 + 0.3 * st.noise(x, y, 4)) * tuft);
    },
    planks(x, y, n, st) {
      const g = n / 16;
      const board = Math.floor(y / (4 * g));
      const seam = y % (4 * g) < Math.max(1, g / 2);
      const joint = Math.floor(x / g) === (board * 7 + 3) % 16 && x % g < Math.max(1, g / 2);
      const k = seam || joint ? 0.62 : 0.88 + 0.16 * st.noise(x, y * 5, 6) + (board % 2 ? 0.05 : 0);
      return shade([176, 138, 84], k);
    },
    bricks(x, y, n, st) {
      const g = n / 16;
      const row = Math.floor(y / (4 * g));
      const xo = x + (row % 2 ? 4 * g : 0);
      const mortar = y % (4 * g) < Math.max(1, g / 2) || xo % (8 * g) < Math.max(1, g / 2);
      if (mortar) return shade([196, 190, 178], 0.92 + 0.1 * st.noise(x, y, 7));
      const brick = hash(Math.floor(xo / (8 * g)), row, 8);
      return shade([160, 74, 58], 0.8 + 0.3 * brick + 0.08 * st.noise(x, y, 7));
    },
    ore(x, y, n, st) {
      const u = (x + 0.5) / n;
      const v = (y + 0.5) / n;
      const spots = [[0.25, 0.3, 0.13], [0.7, 0.22, 0.1], [0.55, 0.68, 0.15], [0.2, 0.78, 0.09]];
      for (const [cx, cy, r] of spots) {
        const d = Math.hypot(u - cx, v - cy);
        if (d < r) return shade([70, 196, 186], d < r * 0.5 ? 1.2 : 0.85 + 0.2 * st.noise(x, y, 11));
      }
      return PAINT.stone(x, y, n, st);
    },
    glass(x, y, n) {
      const g = n / 16;
      const edge = x < g || y < g || x >= n - g || y >= n - g;
      if (edge) return [196, 226, 232, 255];
      const streak = Math.abs(x + y - n * 0.7) < g && x > 2 * g && y > 2 * g;
      return streak ? [236, 248, 250, 190] : [196, 226, 232, 36];
    },
    leaves(x, y, n, st) {
      if (hash(x, y, 12) > 0.8) return [0, 0, 0, 0];
      return shade([64, 124, 52], 0.7 + 0.5 * st.noise(x, y, 13));
    },
    glow(x, y, n, st, frame) {
      const u = (x + 0.5) / n - 0.5;
      const v = (y + 0.5) / n - 0.5;
      const ring = Math.abs(Math.hypot(u, v) - (0.14 + 0.12 * (frame || 0)));
      const k = Math.max(0, 1 - ring * 9);
      return [70 + 185 * k, 40 + 150 * k, 90 - 40 * k, 255];
    },
    gem(x, y, n) {
      const u = (x + 0.5) / n - 0.5;
      const v = (y + 0.5) / n - 0.5;
      const d = Math.abs(u) + Math.abs(v);
      if (d > 0.4) return [0, 0, 0, 0];
      if (d > 0.33) return [22, 84, 110, 255];
      const facet = (u < 0 ? 0.2 : 0) + (v < 0 ? 0.25 : 0);
      return shade([64, 190, 224], 0.75 + facet);
    },
    fruit(x, y, n) {
      const u = (x + 0.5) / n;
      const v = (y + 0.5) / n;
      if (Math.abs(u - 0.53) < 0.045 && v > 0.12 && v < 0.3) return [96, 66, 40, 255];
      if (Math.hypot(u - 0.66, v - 0.2) < 0.09) return [84, 150, 60, 255];
      const d = Math.hypot(u - 0.5, v - 0.6);
      if (d > 0.32) return [0, 0, 0, 0];
      if (d > 0.26) return [128, 28, 30, 255];
      return Math.hypot(u - 0.4, v - 0.5) < 0.07 ? [246, 170, 160, 255] : [206, 52, 48, 255];
    },
    blade(x, y, n) {
      const u = (x + 0.5) / n;
      const v = (y + 0.5) / n;
      const along = u - v; // -1..1 along the blade
      const across = Math.abs(u + v - 1);
      if (across < 0.1 && along > -0.25 && along < 0.72) return across < 0.04 ? [236, 240, 244, 255] : [150, 160, 172, 255];
      if (Math.abs(along + 0.3) < 0.07 && across < 0.3) return [176, 138, 60, 255];
      if (across < 0.07 && along > -0.62 && along <= -0.3) return [110, 74, 44, 255];
      return [0, 0, 0, 0];
    },
    key(x, y, n) {
      const u = (x + 0.5) / n;
      const v = (y + 0.5) / n;
      const ring = Math.hypot(u - 0.28, v - 0.5);
      if (ring < 0.2 && ring > 0.09) return [222, 178, 54, 255];
      if (u > 0.44 && u < 0.86 && Math.abs(v - 0.5) < 0.055) return [222, 178, 54, 255];
      if ((Math.abs(u - 0.7) < 0.04 || Math.abs(u - 0.82) < 0.04) && v > 0.5 && v < 0.68) return [176, 134, 34, 255];
      return [0, 0, 0, 0];
    },
  };

  // Two looks made from the same painters.
  const STYLES = {
    crisp: {
      size: 16,
      noise: (x, y, s) => Math.floor(hash(x, y, s) * 4) / 3,
      tone: (c) => c,
    },
    soft: {
      size: 32,
      noise: (x, y, s) => (hash(x >> 1, y >> 1, s) * 2 + hash((x + 1) >> 1, y >> 1, s) + hash(x >> 1, (y + 1) >> 1, s)) / 4,
      // cooler and paler
      tone: (c) => [c[0] * 0.5 + c[2] * 0.14 + 80, c[1] * 0.56 + 84, c[2] * 0.6 + c[0] * 0.1 + 96, c[3]],
    },
  };

  function render(kind, st, frames) {
    const n = st.size;
    const count = frames || 1;
    const px = new Uint8Array(n * n * count * 4);
    for (let f = 0; f < count; f++) {
      for (let y = 0; y < n; y++) {
        for (let x = 0; x < n; x++) {
          const c = st.tone(PAINT[kind](x, y, n, st, f));
          const o = ((f * n + y) * n + x) * 4;
          px[o] = clamp(c[0]);
          px[o + 1] = clamp(c[1]);
          px[o + 2] = clamp(c[2]);
          px[o + 3] = c[3] === 0 ? 0 : clamp(c[3]);
        }
      }
    }
    return encodePNG(n, n * count, px);
  }

  function icon(st, kinds) {
    const n = 64;
    const cell = n / 2;
    const px = new Uint8Array(n * n * 4);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const kind = kinds[(y >= cell ? 2 : 0) + (x >= cell ? 1 : 0)];
        const sx = Math.floor(((x % cell) / cell) * st.size);
        const sy = Math.floor(((y % cell) / cell) * st.size);
        const c = st.tone(PAINT[kind](sx, sy, st.size, st, 0));
        px.set([clamp(c[0]), clamp(c[1]), clamp(c[2]), 255], (y * n + x) * 4);
      }
    }
    return encodePNG(n, n, px);
  }

  function buildSample(which) {
    const st = STYLES[which];
    const w = new ZipWriter();
    const tex = 'assets/minecraft/textures/';
    const blocks = which === 'crisp'
      ? ['stone', 'dirt', 'sand', 'planks', 'bricks', 'ore', 'glass', 'leaves']
      : ['stone', 'dirt', 'sand', 'planks', 'bricks', 'ore', 'leaves', 'moss'];
    const items = which === 'crisp' ? ['gem', 'fruit', 'blade', 'key'] : ['gem', 'fruit', 'blade'];

    w.addText('pack.mcmeta', JSON.stringify({
      pack: {
        pack_format: 34,
        description: which === 'crisp' ? 'Sample pack with hard 16px pixels' : 'Sample pack with soft 32px shading',
      },
    }, null, 2));
    w.addBytes('pack.png', icon(st, ['stone', 'planks', 'bricks', 'ore']));
    for (const b of blocks) w.addBytes(tex + 'block/' + b + '.png', render(b, st));
    for (const i of items) w.addBytes(tex + 'item/' + i + '.png', render(i, st));

    // The crisp pack animates "glow"; the soft pack has a still version.
    if (which === 'crisp') {
      w.addBytes(tex + 'block/glow.png', render('glow', st, 3));
      w.addText(tex + 'block/glow.png.mcmeta', JSON.stringify({ animation: { frametime: 6 } }));
      w.addText('assets/minecraft/lang/en_us.json', JSON.stringify({ 'sample.crisp': 'Crisp' }));
    } else {
      w.addBytes(tex + 'block/glow.png', render('glow', st, 1));
      w.addText('assets/minecraft/lang/en_us.json', JSON.stringify({ 'sample.soft': 'Soft' }));
    }
    return w.finish();
  }

  /** Returns the two sample packs, already loaded. */
  async function loadSamples() {
    const out = [];
    for (const [which, name] of [['crisp', 'Sample: Crisp 16px'], ['soft', 'Sample: Soft 32px']]) {
      const res = await TM.packs.loadArchive(buildSample(which), 'sample-' + which + '.zip');
      const pack = res.packs[0];
      pack.name = name;
      pack.sample = true;
      out.push(pack);
    }
    return out;
  }

  TM.samples = { loadSamples, buildSample };
})(typeof globalThis !== 'undefined' ? globalThis : this);
