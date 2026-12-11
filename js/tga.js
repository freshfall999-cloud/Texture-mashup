/* Texture Mashup: TGA decoder, so Bedrock .tga textures get thumbnails. */
(function (root) {
  'use strict';
  const TM = (root.TM = root.TM || {});

  function decode(b) {
    if (b.length < 18) throw new Error('Not a TGA image.');
    const idLen = b[0];
    const hasMap = b[1] === 1;
    const type = b[2];
    const mapStart = b[3] | (b[4] << 8);
    const mapLen = b[5] | (b[6] << 8);
    const mapBytes = Math.ceil(b[7] / 8);
    const width = b[12] | (b[13] << 8);
    const height = b[14] | (b[15] << 8);
    const bytesPP = Math.ceil(b[16] / 8);
    const desc = b[17];
    const base = type & 7;
    const rle = (type & 8) !== 0;
    if (!width || !height || width * height > 67108864 || base < 1 || base > 3 || bytesPP < 1 || bytesPP > 4) {
      throw new Error('Unsupported TGA image.');
    }

    let p = 18 + idLen;
    let palette = null;
    if (hasMap) {
      palette = b.subarray(p, p + mapLen * mapBytes);
      p += mapLen * mapBytes;
    }

    const n = width * height;
    const out = new Uint8ClampedArray(n * 4);

    function color(src, s, size, o, gray) {
      if (size === 1) {
        out[o] = out[o + 1] = out[o + 2] = src[s];
        out[o + 3] = 255;
      } else if (size === 2 && gray) {
        out[o] = out[o + 1] = out[o + 2] = src[s];
        out[o + 3] = src[s + 1];
      } else if (size === 2) {
        const v = src[s] | (src[s + 1] << 8);
        out[o] = (((v >> 10) & 31) * 255) / 31;
        out[o + 1] = (((v >> 5) & 31) * 255) / 31;
        out[o + 2] = ((v & 31) * 255) / 31;
        out[o + 3] = 255;
      } else {
        out[o] = src[s + 2];
        out[o + 1] = src[s + 1];
        out[o + 2] = src[s];
        out[o + 3] = size === 4 ? src[s + 3] : 255;
      }
    }

    function pixel(s, o) {
      if (base === 1) {
        if (!palette) throw new Error('Unsupported TGA image.');
        const idx = (bytesPP === 2 ? b[s] | (b[s + 1] << 8) : b[s]) - mapStart;
        color(palette, idx * mapBytes, mapBytes, o, false);
      } else {
        color(b, s, bytesPP, o, base === 3);
      }
    }

    let i = 0;
    if (rle) {
      while (i < n && p < b.length) {
        const c = b[p++];
        const run = (c & 127) + 1;
        if (c & 128) {
          for (let k = 0; k < run && i < n; k++, i++) pixel(p, i * 4);
          p += bytesPP;
        } else {
          for (let k = 0; k < run && i < n; k++, i++, p += bytesPP) pixel(p, i * 4);
        }
      }
    } else {
      if (p + n * bytesPP > b.length) throw new Error('TGA image is cut off.');
      for (; i < n; i++, p += bytesPP) pixel(p, i * 4);
    }

    if (!(desc & 0x20)) {
      // stored bottom-up: flip rows
      const row = width * 4;
      const tmp = new Uint8ClampedArray(row);
      for (let y = 0; y < height >> 1; y++) {
        const a = y * row;
        const z = (height - 1 - y) * row;
        tmp.set(out.subarray(a, a + row));
        out.copyWithin(a, z, z + row);
        out.set(tmp, z);
      }
    }
    return { width, height, data: out };
  }

  TM.tga = { decode };
})(typeof globalThis !== 'undefined' ? globalThis : this);
