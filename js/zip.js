/* Texture Mashup: zip reading and writing.
 *
 * Packs are read lazily. Only the zip's table of contents is loaded; file
 * data stays on disk until a thumbnail needs it. When a mashup is built the
 * still-compressed bytes are copied straight from the source packs into the
 * new zip, so even very large packs need little memory (important on iOS).
 */
(function (root) {
  'use strict';
  const TM = (root.TM = root.TM || {});

  const SIG_LOCAL = 0x04034b50;
  const SIG_CENTRAL = 0x02014b50;
  const SIG_EOCD = 0x06054b50;
  const SIG_EOCD64 = 0x06064b50;
  const SIG_LOC64 = 0x07064b50;

  class ZipError extends Error {
    constructor(message) {
      super(message);
      this.name = 'ZipError';
    }
  }

  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes, seed) {
    let c = (seed === undefined ? 0 : seed) ^ 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  async function readBytes(blob, start, end) {
    return new Uint8Array(await blob.slice(start, end).arrayBuffer());
  }

  function u64(view, pos) {
    return view.getUint32(pos, true) + view.getUint32(pos + 4, true) * 4294967296;
  }

  /** Reads the table of contents of a zip held in a Blob/File. */
  async function readZip(blob) {
    const size = blob.size;
    if (size < 22) throw new ZipError('This file is not a zip archive.');
    const tailLen = Math.min(size, 65557);
    const tail = await readBytes(blob, size - tailLen, size);
    const tv = new DataView(tail.buffer);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--) {
      if (tv.getUint32(i, true) === SIG_EOCD && i + 22 + tv.getUint16(i + 20, true) <= tail.length) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new ZipError('This file is not a zip archive.');

    let count = tv.getUint16(eocd + 10, true);
    let cdSize = tv.getUint32(eocd + 12, true);
    let cdOffset = tv.getUint32(eocd + 16, true);
    const eocdAbs = size - tailLen + eocd;
    let zip64 = false;

    if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
      const locAbs = eocdAbs - 20;
      if (locAbs >= 0) {
        const loc = new DataView((await readBytes(blob, locAbs, locAbs + 20)).buffer);
        if (loc.getUint32(0, true) === SIG_LOC64) {
          const recAbs = u64(loc, 8);
          const rec = new DataView((await readBytes(blob, recAbs, recAbs + 56)).buffer);
          if (rec.byteLength === 56 && rec.getUint32(0, true) === SIG_EOCD64) {
            count = u64(rec, 32);
            cdSize = u64(rec, 40);
            cdOffset = u64(rec, 48);
            zip64 = true;
          }
        }
      }
    }

    // Some zips have extra bytes in front (self-extractors, odd tools); every
    // offset is then shifted by the same amount.
    let shift = 0;
    if (!zip64) {
      shift = eocdAbs - (cdOffset + cdSize);
      if (shift < 0) throw new ZipError('This zip file is damaged (its index is cut off).');
      if (shift > 0 && cdSize >= 4) {
        const probe = new DataView((await readBytes(blob, cdOffset + shift, cdOffset + shift + 4)).buffer);
        if (probe.getUint32(0, true) !== SIG_CENTRAL) shift = 0;
      }
    }

    const cd = await readBytes(blob, cdOffset + shift, cdOffset + shift + cdSize);
    const dv = new DataView(cd.buffer);
    const decoder = new TextDecoder('utf-8');
    const entries = [];
    let p = 0;
    while (p + 46 <= cd.length && dv.getUint32(p, true) === SIG_CENTRAL) {
      const flags = dv.getUint16(p + 8, true);
      const method = dv.getUint16(p + 10, true);
      const time = dv.getUint16(p + 12, true);
      const date = dv.getUint16(p + 14, true);
      const crc = dv.getUint32(p + 16, true);
      let csize = dv.getUint32(p + 20, true);
      let usize = dv.getUint32(p + 24, true);
      const nameLen = dv.getUint16(p + 28, true);
      const extraLen = dv.getUint16(p + 30, true);
      const commentLen = dv.getUint16(p + 32, true);
      let offset = dv.getUint32(p + 42, true);
      const name = decoder.decode(cd.subarray(p + 46, p + 46 + nameLen)).replace(/\\/g, '/');

      if (csize === 0xffffffff || usize === 0xffffffff || offset === 0xffffffff) {
        let q = p + 46 + nameLen;
        const end = q + extraLen;
        while (q + 4 <= end) {
          const id = dv.getUint16(q, true);
          const len = dv.getUint16(q + 2, true);
          if (id === 1) {
            let r = q + 4;
            if (usize === 0xffffffff) { usize = u64(dv, r); r += 8; }
            if (csize === 0xffffffff) { csize = u64(dv, r); r += 8; }
            if (offset === 0xffffffff) { offset = u64(dv, r); r += 8; }
          }
          q += 4 + len;
        }
      }

      entries.push({
        name,
        flags,
        method,
        time,
        date,
        crc,
        csize,
        usize,
        offset: offset + shift,
        isDir: name.endsWith('/'),
        dataStart: null,
      });
      p += 46 + nameLen + extraLen + commentLen;
    }
    if (!entries.length && count > 0) throw new ZipError('This zip file is damaged (its index cannot be read).');
    return { blob, entries };
  }

  /** The still-compressed bytes of one entry, as a slice of the source blob. */
  async function rawData(zip, entry) {
    if (entry.dataStart === null) {
      const head = await readBytes(zip.blob, entry.offset, entry.offset + 30);
      const v = new DataView(head.buffer);
      if (head.length < 30 || v.getUint32(0, true) !== SIG_LOCAL) {
        throw new ZipError('"' + entry.name + '" is damaged inside the zip.');
      }
      entry.dataStart = entry.offset + 30 + v.getUint16(26, true) + v.getUint16(28, true);
    }
    return zip.blob.slice(entry.dataStart, entry.dataStart + entry.csize);
  }

  /** The decompressed bytes of one entry. */
  async function readEntry(zip, entry) {
    if (entry.flags & 1) throw new ZipError('"' + entry.name + '" is password-protected.');
    const raw = await rawData(zip, entry);
    if (entry.method === 0) return new Uint8Array(await raw.arrayBuffer());
    if (entry.method === 8) return inflate(raw, entry.usize);
    throw new ZipError('"' + entry.name + '" uses a compression type this app cannot read.');
  }

  async function inflate(blob, usize) {
    if (typeof DecompressionStream === 'function' && typeof blob.stream === 'function') {
      let ds = null;
      try {
        ds = new DecompressionStream('deflate-raw');
      } catch (e) {
        ds = null;
      }
      if (ds) return new Uint8Array(await new Response(blob.stream().pipeThrough(ds)).arrayBuffer());
    }
    return inflateSync(new Uint8Array(await blob.arrayBuffer()), usize);
  }

  // ---- Fallback inflate for browsers without DecompressionStream('deflate-raw') ----

  const LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
  const LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
  const DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
  const DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
  const CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

  function huffman(lengths) {
    const count = new Uint16Array(16);
    const symbol = new Uint16Array(lengths.length);
    for (let i = 0; i < lengths.length; i++) count[lengths[i]]++;
    count[0] = 0;
    const offs = new Uint16Array(16);
    for (let len = 1; len < 15; len++) offs[len + 1] = offs[len] + count[len];
    for (let i = 0; i < lengths.length; i++) if (lengths[i]) symbol[offs[lengths[i]]++] = i;
    return { count, symbol };
  }

  let FIXED = null;
  function fixedTables() {
    if (!FIXED) {
      const l = new Uint8Array(288);
      for (let i = 0; i < 288; i++) l[i] = i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8;
      FIXED = { lit: huffman(l), dist: huffman(new Uint8Array(30).fill(5)) };
    }
    return FIXED;
  }

  function inflateSync(src, usize) {
    const out = new Uint8Array(usize);
    let op = 0;
    let pos = 0;
    let bitBuf = 0;
    let bitCnt = 0;
    const bad = () => new ZipError('Compressed data is damaged.');

    function bits(n) {
      while (bitCnt < n) {
        if (pos >= src.length) throw bad();
        bitBuf |= src[pos++] << bitCnt;
        bitCnt += 8;
      }
      const v = bitBuf & ((1 << n) - 1);
      bitBuf >>>= n;
      bitCnt -= n;
      return v;
    }

    function decode(h) {
      let code = 0;
      let first = 0;
      let index = 0;
      for (let len = 1; len <= 15; len++) {
        code |= bits(1);
        const c = h.count[len];
        if (code - c < first) return h.symbol[index + (code - first)];
        index += c;
        first += c;
        first <<= 1;
        code <<= 1;
      }
      throw bad();
    }

    let last = 0;
    while (!last) {
      last = bits(1);
      const type = bits(2);
      if (type === 0) {
        bitBuf = 0;
        bitCnt = 0;
        if (pos + 4 > src.length) throw bad();
        const len = src[pos] | (src[pos + 1] << 8);
        pos += 4;
        if (pos + len > src.length || op + len > usize) throw bad();
        out.set(src.subarray(pos, pos + len), op);
        op += len;
        pos += len;
        continue;
      }
      let lit;
      let dist;
      if (type === 1) {
        ({ lit, dist } = fixedTables());
      } else if (type === 2) {
        const hlit = bits(5) + 257;
        const hdist = bits(5) + 1;
        const hclen = bits(4) + 4;
        const cl = new Uint8Array(19);
        for (let i = 0; i < hclen; i++) cl[CL_ORDER[i]] = bits(3);
        const clh = huffman(cl);
        const lengths = new Uint8Array(hlit + hdist);
        let i = 0;
        while (i < hlit + hdist) {
          const sym = decode(clh);
          if (sym < 16) {
            lengths[i++] = sym;
          } else {
            let prev = 0;
            let rep;
            if (sym === 16) {
              if (i === 0) throw bad();
              prev = lengths[i - 1];
              rep = 3 + bits(2);
            } else if (sym === 17) {
              rep = 3 + bits(3);
            } else {
              rep = 11 + bits(7);
            }
            if (i + rep > hlit + hdist) throw bad();
            while (rep--) lengths[i++] = prev;
          }
        }
        lit = huffman(lengths.subarray(0, hlit));
        dist = huffman(lengths.subarray(hlit));
      } else {
        throw bad();
      }
      for (;;) {
        let sym = decode(lit);
        if (sym < 256) {
          if (op >= usize) throw bad();
          out[op++] = sym;
        } else if (sym === 256) {
          break;
        } else {
          sym -= 257;
          if (sym >= 29) throw bad();
          const len = LBASE[sym] + bits(LEXT[sym]);
          const ds = decode(dist);
          if (ds >= 30) throw bad();
          const d = DBASE[ds] + bits(DEXT[ds]);
          if (d > op || op + len > usize) throw bad();
          for (let k = 0; k < len; k++, op++) out[op] = out[op - d];
        }
      }
    }
    if (op !== usize) throw bad();
    return out;
  }

  // ---- Writing ----

  function dosDateTime(d) {
    const year = Math.max(1980, d.getFullYear());
    return {
      time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
      date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
    };
  }

  class ZipWriter {
    constructor() {
      this.parts = [];
      this.central = [];
      this.offset = 0;
      this.names = new Set();
      this.now = dosDateTime(new Date());
      this.encoder = new TextEncoder();
    }

    has(name) {
      return this.names.has(name);
    }

    get count() {
      return this.central.length;
    }

    _add(name, method, crc, csize, usize, time, date, data) {
      if (this.names.has(name)) return false;
      const nameBytes = this.encoder.encode(name);
      if (this.offset + 30 + nameBytes.length + csize > 0xfffffff0 || this.central.length >= 0xfffe) {
        throw new ZipError('The mashup is too large for a single zip (over 4 GB or 65,000 files).');
      }
      this.names.add(name);
      const head = new Uint8Array(30 + nameBytes.length);
      const v = new DataView(head.buffer);
      v.setUint32(0, SIG_LOCAL, true);
      v.setUint16(4, 20, true);
      v.setUint16(6, 0x0800, true);
      v.setUint16(8, method, true);
      v.setUint16(10, time, true);
      v.setUint16(12, date, true);
      v.setUint32(14, crc, true);
      v.setUint32(18, csize, true);
      v.setUint32(22, usize, true);
      v.setUint16(26, nameBytes.length, true);
      v.setUint16(28, 0, true);
      head.set(nameBytes, 30);
      this.central.push({ nameBytes, method, crc, csize, usize, time, date, offset: this.offset });
      this.parts.push(head, data);
      this.offset += head.length + csize;
      return true;
    }

    /** Copies an entry from another zip without recompressing it. */
    addRaw(name, entry, data) {
      return this._add(name, entry.method, entry.crc, entry.csize, entry.usize, entry.time, entry.date, data);
    }

    /** Adds new content (stored uncompressed). */
    addBytes(name, bytes) {
      return this._add(name, 0, crc32(bytes), bytes.length, bytes.length, this.now.time, this.now.date, bytes);
    }

    addText(name, text) {
      return this.addBytes(name, this.encoder.encode(text));
    }

    finish(type) {
      const cdStart = this.offset;
      let cdSize = 0;
      const parts = this.parts.slice();
      for (const e of this.central) {
        const rec = new Uint8Array(46 + e.nameBytes.length);
        const v = new DataView(rec.buffer);
        v.setUint32(0, SIG_CENTRAL, true);
        v.setUint16(4, 20, true);
        v.setUint16(6, 20, true);
        v.setUint16(8, 0x0800, true);
        v.setUint16(10, e.method, true);
        v.setUint16(12, e.time, true);
        v.setUint16(14, e.date, true);
        v.setUint32(16, e.crc, true);
        v.setUint32(20, e.csize, true);
        v.setUint32(24, e.usize, true);
        v.setUint16(28, e.nameBytes.length, true);
        v.setUint32(42, e.offset, true);
        rec.set(e.nameBytes, 46);
        parts.push(rec);
        cdSize += rec.length;
      }
      const end = new Uint8Array(22);
      const v = new DataView(end.buffer);
      v.setUint32(0, SIG_EOCD, true);
      v.setUint16(8, this.central.length, true);
      v.setUint16(10, this.central.length, true);
      v.setUint32(12, cdSize, true);
      v.setUint32(16, cdStart, true);
      parts.push(end);
      return new Blob(parts, { type: type || 'application/zip' });
    }
  }

  // ---- Minimal PNG encoder (used for the built-in sample packs) ----

  function adler32(bytes) {
    let a = 1;
    let b = 0;
    for (let i = 0; i < bytes.length; i++) {
      a = (a + bytes[i]) % 65521;
      b = (b + a) % 65521;
    }
    return ((b << 16) | a) >>> 0;
  }

  function encodePNG(width, height, rgba) {
    const rowLen = width * 4 + 1;
    const raw = new Uint8Array(rowLen * height);
    for (let y = 0; y < height; y++) {
      raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * rowLen + 1);
    }
    // zlib stream made of stored blocks
    const blocks = Math.max(1, Math.ceil(raw.length / 65535));
    const z = new Uint8Array(2 + raw.length + blocks * 5 + 4);
    z[0] = 0x78;
    z[1] = 0x01;
    let zp = 2;
    for (let i = 0; i < blocks; i++) {
      const chunk = raw.subarray(i * 65535, Math.min(raw.length, (i + 1) * 65535));
      z[zp++] = i === blocks - 1 ? 1 : 0;
      z[zp++] = chunk.length & 255;
      z[zp++] = chunk.length >> 8;
      z[zp++] = ~chunk.length & 255;
      z[zp++] = (~chunk.length >> 8) & 255;
      z.set(chunk, zp);
      zp += chunk.length;
    }
    new DataView(z.buffer).setUint32(zp, adler32(raw));

    const ihdr = new Uint8Array(13);
    const iv = new DataView(ihdr.buffer);
    iv.setUint32(0, width);
    iv.setUint32(4, height);
    ihdr[8] = 8;
    ihdr[9] = 6;

    const chunks = [['IHDR', ihdr], ['IDAT', z], ['IEND', new Uint8Array(0)]];
    let total = 8;
    for (const c of chunks) total += 12 + c[1].length;
    const out = new Uint8Array(total);
    out.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
    const ov = new DataView(out.buffer);
    let o = 8;
    for (const [type, data] of chunks) {
      ov.setUint32(o, data.length);
      for (let i = 0; i < 4; i++) out[o + 4 + i] = type.charCodeAt(i);
      out.set(data, o + 8);
      ov.setUint32(o + 8 + data.length, crc32(out.subarray(o + 4, o + 8 + data.length)));
      o += 12 + data.length;
    }
    return out;
  }

  TM.zip = { ZipError, ZipWriter, readZip, readEntry, rawData, inflateSync, crc32, encodePNG };
})(typeof globalThis !== 'undefined' ? globalThis : this);
