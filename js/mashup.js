/* Texture Mashup: the mashup itself. Which packs are loaded, which pack
 * supplies each texture, and how the result is written out as a new pack.
 */
(function (root) {
  'use strict';
  const TM = (root.TM = root.TM || {});
  const { ZipWriter, readEntry, rawData } = TM.zip;
  const { classify, parseLoose, decodeText } = TM.packs;

  const LEAVE_OUT = '!none';
  const EXT_RANK = { tga: 0, png: 1, jpg: 2, jpeg: 2 };

  function extOf(path) {
    const m = /\.([a-z0-9]+)$/i.exec(path);
    return m ? m[1].toLowerCase() : '';
  }

  function uuid() {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
    const b = new Uint8Array(16);
    crypto.getRandomValues(b);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
  }

  function safeFileName(name) {
    const s = String(name).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim();
    return s || 'Mashup';
  }

  class Mashup {
    constructor() {
      this.packs = []; // highest priority first
      this.edition = null;
      this.overrides = new Map(); // key -> pack id | LEAVE_OUT
      this.items = [];
      this.byKey = new Map();
    }

    activePacks() {
      return this.packs.filter((p) => p.edition === this.edition);
    }

    idlePacks() {
      return this.packs.filter((p) => p.edition !== this.edition);
    }

    addPack(pack) {
      const i = this.packs.findIndex((p) => p.id === pack.id);
      if (i >= 0) this.packs[i] = pack;
      else this.packs.push(pack);
      if (!this.edition || !this.activePacks().length) this.edition = pack.edition;
      this.rebuild();
    }

    removePack(id) {
      this.packs = this.packs.filter((p) => p.id !== id);
      if (!this.activePacks().length) this.edition = this.packs.length ? this.packs[0].edition : null;
      this.rebuild();
    }

    movePack(id, delta) {
      const active = this.activePacks();
      const i = active.findIndex((p) => p.id === id);
      const j = i + delta;
      if (i < 0 || j < 0 || j >= active.length) return false;
      const a = this.packs.indexOf(active[i]);
      const b = this.packs.indexOf(active[j]);
      this.packs[a] = active[j];
      this.packs[b] = active[i];
      this.rebuild();
      return true;
    }

    setEdition(edition) {
      if (this.edition === edition) return;
      this.edition = edition;
      this.rebuild();
    }

    /** Recomputes the list of everything the loaded packs offer. */
    rebuild() {
      const byKey = new Map();
      const companions = [];
      for (const pack of this.activePacks()) {
        for (const [path, entry] of pack.files) {
          const c = classify(pack.edition, path);
          if (!c) continue;
          if (c.companionOf) companions.push({ c, pack, path, entry });
          else this._offer(byKey, c, pack, path, entry);
        }
      }
      // An animation .mcmeta travels with its texture. It is listed on its
      // own only when no pack has the texture it belongs to.
      for (const x of companions) {
        const owner = byKey.get(x.c.companionOf);
        if (owner && owner.kind === 'texture') continue;
        this._offer(byKey, { key: x.c.key, kind: 'file', cat: x.c.cat, name: x.c.name }, x.pack, x.path, x.entry);
      }
      this.byKey = byKey;
      this.items = Array.from(byKey.values()).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    }

    _offer(byKey, c, pack, path, entry) {
      let item = byKey.get(c.key);
      if (!item) {
        item = { key: c.key, kind: c.kind, cat: c.cat, name: c.name, merge: c.merge || null, sources: [] };
        byKey.set(c.key, item);
      }
      const src = { pack, path, entry };
      const same = item.sources.findIndex((s) => s.pack === pack);
      if (same < 0) {
        item.sources.push(src);
      } else {
        const have = EXT_RANK[extOf(item.sources[same].path)];
        const next = EXT_RANK[extOf(path)];
        if ((next === undefined ? 9 : next) < (have === undefined ? 9 : have)) item.sources[same] = src;
      }
    }

    /**
     * Where an item comes from right now.
     * mode: 'auto' (pack order decides), 'picked' (chosen by hand),
     * 'merged' (JSON lists combined from every pack) or 'out' (left out).
     */
    resolve(item) {
      const o = this.overrides.get(item.key);
      if (o === LEAVE_OUT) return { mode: 'out', source: null };
      if (o) {
        const s = item.sources.find((x) => x.pack.id === o);
        if (s) return { mode: 'picked', source: s };
      }
      if (item.merge && item.sources.length > 1) return { mode: 'merged', source: item.sources[0] };
      return { mode: 'auto', source: item.sources[0] };
    }

    /** choice: a pack id, LEAVE_OUT, or null to go back to pack order. */
    setChoice(key, choice) {
      if (choice === null || choice === undefined) this.overrides.delete(key);
      else this.overrides.set(key, choice);
    }

    /** How many files each pack contributes. */
    tally() {
      const byPack = new Map();
      let out = 0;
      let merged = 0;
      let total = 0;
      for (const item of this.items) {
        const r = this.resolve(item);
        if (r.mode === 'out') { out++; continue; }
        total++;
        if (r.mode === 'merged') { merged++; continue; }
        byPack.set(r.source.pack.id, (byPack.get(r.source.pack.id) || 0) + 1);
      }
      return { byPack, out, merged, total };
    }

    async _mergeItem(item) {
      const docs = [];
      for (const s of item.sources) {
        try {
          docs.push(parseLoose(decodeText(await readEntry(s.pack.zip, s.entry))));
        } catch (e) {
          docs.push(null);
        }
      }
      const top = docs.find((d) => d && typeof d === 'object');
      if (!top) throw new Error('unreadable');

      if (item.merge === 'flipbook') {
        // An animation entry only makes sense next to the animated strip it
        // was written for, so each entry follows the pack its texture comes from.
        const seen = new Set();
        const out = [];
        docs.forEach((d, i) => {
          if (!Array.isArray(d)) return;
          const pack = item.sources[i].pack;
          for (const f of d) {
            if (!f || typeof f !== 'object') continue;
            const tex = typeof f.flipbook_texture === 'string' ? this.byKey.get(f.flipbook_texture) : null;
            if (tex) {
              const r = this.resolve(tex);
              if (r.mode === 'out' || r.source.pack !== pack) continue;
            }
            const id = JSON.stringify([f.flipbook_texture, f.atlas_tile, f.atlas_index, f.atlas_tile_variant]);
            if (seen.has(id)) continue;
            seen.add(id);
            out.push(f);
          }
        });
        return out;
      }
      if (item.merge === 'texture_data') {
        const data = {};
        for (let i = docs.length - 1; i >= 0; i--) {
          if (docs[i] && typeof docs[i].texture_data === 'object') Object.assign(data, docs[i].texture_data);
        }
        return Object.assign({}, top, { texture_data: data });
      }
      if (item.merge === 'atlas') {
        const sources = [];
        for (let i = docs.length - 1; i >= 0; i--) {
          if (docs[i] && Array.isArray(docs[i].sources)) sources.push(...docs[i].sources);
        }
        return Object.assign({}, top, { sources });
      }
      const merged = {};
      for (let i = docs.length - 1; i >= 0; i--) {
        if (docs[i] && typeof docs[i] === 'object' && !Array.isArray(docs[i])) Object.assign(merged, docs[i]);
      }
      return merged;
    }

    /**
     * Writes the mashup as a new pack.
     * opts: { name, description, iconPackId, formatPackId }
     * Returns { blob, fileName, count, skipped: string[] }.
     */
    async build(opts, onProgress) {
      const active = this.activePacks();
      if (!active.length) throw new Error('Add at least one pack first.');
      const edition = this.edition;
      const name = (opts.name || '').trim() || 'My Mashup';
      const description = (opts.description || '').trim();
      const formatPack = active.find((p) => p.id === opts.formatPackId) || active[0];
      const iconPack = opts.iconPackId === LEAVE_OUT ? null : active.find((p) => p.id === opts.iconPackId) || active.find((p) => p.icon) || null;

      const w = new ZipWriter();
      const skipped = [];

      if (edition === 'java') {
        const meta = formatPack.meta && typeof formatPack.meta === 'object' ? JSON.parse(JSON.stringify(formatPack.meta)) : {};
        if (!meta.pack || typeof meta.pack !== 'object') meta.pack = { pack_format: 34 };
        meta.pack.description = description || name;
        w.addText('pack.mcmeta', JSON.stringify(meta, null, 2));
      } else {
        const src = (formatPack.meta && formatPack.meta.header) || {};
        const manifest = {
          format_version: 2,
          header: {
            name,
            description,
            uuid: uuid(),
            version: [1, 0, 0],
            min_engine_version: Array.isArray(src.min_engine_version) ? src.min_engine_version : [1, 16, 0],
          },
          modules: [{ type: 'resources', uuid: uuid(), version: [1, 0, 0], description }],
        };
        const caps = new Set();
        for (const p of active) {
          const c = p.meta && p.meta.capabilities;
          if (Array.isArray(c)) c.forEach((x) => typeof x === 'string' && caps.add(x));
        }
        if (caps.size) manifest.capabilities = Array.from(caps);
        w.addText('manifest.json', JSON.stringify(manifest, null, 2));
      }
      if (iconPack && iconPack.icon) {
        w.addRaw(edition === 'java' ? 'pack.png' : 'pack_icon.png', iconPack.icon, await rawData(iconPack.zip, iconPack.icon));
      }

      // Decide every file first, then copy.
      const jobs = [];
      for (const item of this.items) {
        const r = this.resolve(item);
        if (r.mode === 'out') continue;
        if (r.mode === 'merged') {
          jobs.push({ item, merged: true, source: r.source });
          continue;
        }
        jobs.push({ item, source: r.source });
        if (edition === 'java' && item.kind === 'texture') {
          const anim = r.source.pack.files.get(r.source.path + '.mcmeta');
          if (anim) jobs.push({ item, source: { pack: r.source.pack, path: r.source.path + '.mcmeta', entry: anim } });
        }
      }

      const BATCH = 24;
      for (let i = 0; i < jobs.length; i += BATCH) {
        const batch = jobs.slice(i, i + BATCH);
        const data = await Promise.all(
          batch.map(async (job) => {
            const e = job.source.entry;
            try {
              if (job.merged) {
                try {
                  return { bytes: new TextEncoder().encode(JSON.stringify(await this._mergeItem(job.item), null, 2)) };
                } catch (err) {
                  /* not valid JSON anywhere: copy the top pack's file as it is */
                }
              }
              if (e.flags & 1) throw new Error('password-protected');
              if (e.method !== 0 && e.method !== 8) throw new Error('unsupported compression');
              return { raw: await rawData(job.source.pack.zip, e) };
            } catch (err) {
              return { error: err.message };
            }
          })
        );
        batch.forEach((job, k) => {
          const d = data[k];
          if (d.error) skipped.push(job.source.path + ' (' + d.error + ')');
          else if (d.bytes) w.addBytes(job.source.path, d.bytes);
          else w.addRaw(job.source.path, job.source.entry, d.raw);
        });
        if (onProgress) onProgress(Math.min(jobs.length, i + BATCH), jobs.length);
        await new Promise((r) => setTimeout(r, 0));
      }

      const ext = edition === 'java' ? '.zip' : '.mcpack';
      const blob = w.finish(edition === 'java' ? 'application/zip' : 'application/octet-stream');
      return { blob, fileName: safeFileName(name) + ext, count: w.count, skipped };
    }
  }

  TM.Mashup = Mashup;
  TM.LEAVE_OUT = LEAVE_OUT;
})(typeof globalThis !== 'undefined' ? globalThis : this);
