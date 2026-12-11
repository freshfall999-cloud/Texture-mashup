/* Texture Mashup: finding resource packs inside an archive and classifying
 * their files. Understands Java Edition packs (pack.mcmeta + assets/) and
 * Bedrock Edition packs (manifest.json + textures/), including .mcaddon
 * bundles and packs wrapped in an extra folder or zip.
 */
(function (root) {
  'use strict';
  const TM = (root.TM = root.TM || {});
  const { readZip, readEntry } = TM.zip;

  const IMAGE_RE = /\.(png|tga|jpe?g)$/i;
  const ARCHIVE_RE = /\.(zip|mcpack|mcaddon)$/i;
  const JUNK_RE = /(^|\/)(__MACOSX\/|\.git\/|\.DS_Store$|Thumbs\.db$|desktop\.ini$)/i;
  const MAX_NESTED = 700 * 1024 * 1024;

  // Files that describe the pack itself; the mashup writes its own.
  const META_FILES = {
    java: new Set(['pack.mcmeta', 'pack.png']),
    bedrock: new Set(['manifest.json', 'pack_icon.png', 'signatures.json', 'contents.json']),
  };

  const CAT_ALIASES = {
    block: 'blocks', blocks: 'blocks',
    item: 'items', items: 'items',
    entity: 'entities',
    gui: 'gui', ui: 'gui',
    particle: 'particles', particles: 'particles',
    painting: 'paintings',
    models: 'armor',
    mcpatcher: 'optifine',
  };

  const CAT_LABELS = {
    blocks: 'Blocks',
    items: 'Items',
    entities: 'Mobs & entities',
    gui: 'Menus & HUD',
    environment: 'Sky & weather',
    particles: 'Particles',
    paintings: 'Paintings',
    armor: 'Armor',
    mob_effect: 'Status effects',
    colormap: 'Color maps',
    optifine: 'OptiFine',
    trims: 'Armor trims',
    misc: 'Misc',
    lang: 'Languages',
    texts: 'Texts',
    blockstates: 'Block states',
    'pack root': 'Pack root',
  };

  const CAT_ORDER = ['blocks', 'items', 'entities', 'gui', 'environment', 'particles', 'paintings', 'armor'];

  function catLabel(cat) {
    if (CAT_LABELS[cat]) return CAT_LABELS[cat];
    const s = cat.replace(/[_-]+/g, ' ');
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  function catRank(cat) {
    const i = CAT_ORDER.indexOf(cat);
    if (cat === 'misc' || cat === 'pack root') return 1000;
    return i < 0 ? 500 : i;
  }

  // Folder names under textures/ differ between editions; fold them together.
  function texCat(seg) {
    const s = seg.toLowerCase();
    return CAT_ALIASES[s] || s;
  }

  function fileCat(seg) {
    const s = seg.toLowerCase();
    return s === 'mcpatcher' ? 'optifine' : s;
  }

  /**
   * Says what a file inside a pack is.
   * Returns null for files the mashup never copies, otherwise
   * { key, kind: 'texture'|'file', cat, name, companionOf?, merge? }.
   * `key` identifies "the same texture" across packs.
   */
  function classify(edition, rel) {
    if (META_FILES[edition].has(rel)) return null;
    const isImage = IMAGE_RE.test(rel);
    const parts = rel.split('/');
    const base = parts[parts.length - 1];

    if (edition === 'java') {
      if (/\.png\.mcmeta$/i.test(rel)) {
        return { key: rel, kind: 'file', cat: 'misc', name: base, companionOf: rel.slice(0, -7) };
      }
      let cat = 'pack root';
      if (parts[0] === 'assets' && parts.length >= 3) {
        const area = parts[2];
        if (parts.length === 3) cat = 'misc';
        else if (area === 'textures') cat = parts.length >= 5 ? texCat(parts[3]) : 'misc';
        else cat = fileCat(area);
        if (isImage && area !== 'textures' && cat !== 'optifine') cat = 'misc';
      }
      const info = { key: rel, kind: isImage ? 'texture' : 'file', cat, name: isImage ? base.replace(IMAGE_RE, '') : base };
      if (/^assets\/[^/]+\/lang\/[^/]+\.json$/.test(rel)) info.merge = 'object';
      else if (/^assets\/[^/]+\/atlases\/[^/]+\.json$/.test(rel)) info.merge = 'atlas';
      return info;
    }

    // Bedrock: the game finds textures by path without extension, so
    // stone.png in one pack and stone.tga in another are the same texture.
    let cat = 'pack root';
    if (parts.length >= 2) cat = fileCat(parts[0]);
    if (parts[0] === 'textures') {
      if (isImage) cat = parts.length >= 3 ? texCat(parts[1]) : 'misc';
      else cat = 'textures';
    } else if (isImage) {
      cat = 'misc';
    }
    if (isImage) {
      return { key: rel.replace(IMAGE_RE, ''), kind: 'texture', cat, name: base.replace(IMAGE_RE, '') };
    }
    const info = { key: rel, kind: 'file', cat, name: base };
    if (rel === 'textures/terrain_texture.json' || rel === 'textures/item_texture.json') info.merge = 'texture_data';
    else if (rel === 'textures/flipbook_textures.json') info.merge = 'flipbook';
    return info;
  }

  // ---- Lenient JSON (pack files often carry comments or trailing commas) ----

  function parseLoose(text) {
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    try {
      return JSON.parse(text);
    } catch (e) {
      /* fall through to the forgiving path */
    }
    const n = text.length;
    let out = '';
    let i = 0;
    while (i < n) {
      const c = text[i];
      if (c === '"') {
        let j = i + 1;
        while (j < n && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
        out += text.slice(i, j + 1);
        i = j + 1;
      } else if (c === '/' && text[i + 1] === '/') {
        while (i < n && text[i] !== '\n') i++;
      } else if (c === '/' && text[i + 1] === '*') {
        i += 2;
        while (i < n && !(text[i] === '*' && text[i + 1] === '/')) i++;
        i += 2;
      } else {
        out += c;
        i++;
      }
    }
    let clean = '';
    i = 0;
    while (i < out.length) {
      const c = out[i];
      if (c === '"') {
        let j = i + 1;
        while (j < out.length && out[j] !== '"') j += out[j] === '\\' ? 2 : 1;
        clean += out.slice(i, j + 1);
        i = j + 1;
      } else if (c === ',') {
        let j = i + 1;
        while (j < out.length && /\s/.test(out[j])) j++;
        if (out[j] !== '}' && out[j] !== ']') clean += c;
        i++;
      } else {
        clean += c;
        i++;
      }
    }
    return JSON.parse(clean);
  }

  function decodeText(bytes) {
    return new TextDecoder('utf-8').decode(bytes);
  }

  function plain(s) {
    return String(s).replace(/§./g, '').replace(/\s+/g, ' ').trim();
  }

  function flattenText(c) {
    if (c === null || c === undefined) return '';
    if (typeof c === 'string') return c;
    if (Array.isArray(c)) return c.map(flattenText).join('');
    if (typeof c === 'object') return (c.text || c.translate || '') + (c.extra ? flattenText(c.extra) : '');
    return String(c);
  }

  function stripExt(name) {
    return name.replace(/\.(zip|mcpack|mcaddon)$/i, '');
  }

  async function readJSON(zip, entry) {
    try {
      return parseLoose(decodeText(await readEntry(zip, entry)));
    } catch (e) {
      return null;
    }
  }

  function dirOf(name) {
    return name.slice(0, name.lastIndexOf('/') + 1);
  }

  /**
   * Opens an archive and returns every resource pack found inside.
   * Result: { packs: Pack[], notes: string[] }.
   */
  async function loadArchive(blob, fileName, depth) {
    depth = depth || 0;
    let zip;
    try {
      zip = await readZip(blob);
    } catch (e) {
      throw new Error('"' + fileName + '" could not be opened. ' + e.message);
    }
    const entries = zip.entries.filter((e) => !e.isDir && !JUNK_RE.test(e.name));
    const names = new Set(entries.map((e) => e.name));
    const notes = [];

    // A pack's root is the folder holding pack.mcmeta or manifest.json.
    const found = new Map();
    for (const e of entries) {
      const base = e.name.slice(e.name.lastIndexOf('/') + 1);
      if (base !== 'pack.mcmeta' && base !== 'manifest.json') continue;
      const dir = dirOf(e.name);
      const edition = base === 'pack.mcmeta' ? 'java' : 'bedrock';
      const prev = found.get(dir);
      if (!prev) {
        found.set(dir, edition);
      } else if (prev !== edition) {
        // both marker files in one folder: decide by layout
        const hasAssets = entries.some((x) => x.name.startsWith(dir + 'assets/'));
        found.set(dir, hasAssets ? 'java' : 'bedrock');
      }
    }
    const roots = [];
    for (const dir of Array.from(found.keys()).sort((a, b) => a.length - b.length)) {
      if (roots.some((r) => dir.startsWith(r.dir))) continue;
      roots.push({ dir, edition: found.get(dir) });
    }

    // No marker file: guess from the folder layout.
    if (!roots.length) {
      let best = null;
      for (const e of entries) {
        let m = /^(.*?)assets\/[^/]+\/textures\//.exec(e.name);
        let edition = 'java';
        if (!m) {
          m = /^((?:[^/]+\/)*?)textures\/.+\.(png|tga)$/i.exec(e.name);
          edition = 'bedrock';
        }
        if (m && (!best || m[1].length < best.dir.length)) best = { dir: m[1], edition };
      }
      if (best) roots.push(best);
    }

    const packs = [];
    for (const r of roots) {
      const files = new Map();
      for (const e of entries) {
        if (e.name.startsWith(r.dir) && e.name.length > r.dir.length) files.set(e.name.slice(r.dir.length), e);
      }
      const label = roots.length > 1 && r.dir ? r.dir.replace(/\/$/, '').split('/').pop() : stripExt(fileName);
      const pack = {
        id: fileName + (r.dir ? '::' + r.dir : ''),
        fileName,
        name: label,
        description: '',
        edition: r.edition,
        zip,
        root: r.dir,
        files,
        meta: null,
        icon: null,
        format: '',
        textureCount: 0,
        fileCount: 0,
        sample: false,
        color: null,
      };

      if (r.edition === 'java') {
        let hasAssets = false;
        for (const k of files.keys()) {
          if (k.startsWith('assets/')) { hasAssets = true; break; }
        }
        if (!hasAssets) {
          notes.push('"' + label + '" has no assets folder, so it looks like a data pack and was skipped.');
          continue;
        }
        if (files.has('pack.mcmeta')) pack.meta = await readJSON(zip, files.get('pack.mcmeta'));
        const info = pack.meta && pack.meta.pack;
        if (info) {
          pack.description = plain(flattenText(info.description));
          if (info.pack_format !== undefined) pack.format = 'format ' + info.pack_format;
          else if (info.min_format !== undefined) pack.format = 'format ' + [].concat(info.min_format)[0];
        }
        pack.icon = files.get('pack.png') || null;
      } else {
        if (files.has('manifest.json')) pack.meta = await readJSON(zip, files.get('manifest.json'));
        const modules = pack.meta && Array.isArray(pack.meta.modules) ? pack.meta.modules : [];
        if (modules.length && !modules.some((m) => m && m.type === 'resources')) {
          const kind = modules[0] && modules[0].type === 'skin_pack' ? 'a skin pack' : 'a behavior pack';
          notes.push('"' + label + '" is ' + kind + ', not a resource pack, so it was skipped.');
          continue;
        }
        const header = (pack.meta && pack.meta.header) || {};
        let name = typeof header.name === 'string' ? header.name : '';
        let desc = typeof header.description === 'string' ? header.description : '';
        if (/^pack\.(name|description)$/.test(name) || /^pack\.(name|description)$/.test(desc)) {
          const lang = files.get('texts/en_US.lang');
          const table = {};
          if (lang) {
            try {
              for (const line of decodeText(await readEntry(zip, lang)).split(/\r?\n/)) {
                const eq = line.indexOf('=');
                if (eq > 0) table[line.slice(0, eq).trim()] = line.slice(eq + 1).split('\t#')[0].trim();
              }
            } catch (e) {
              /* keep the keys */
            }
          }
          name = table[name] || (/^pack\./.test(name) ? '' : name);
          desc = table[desc] || (/^pack\./.test(desc) ? '' : desc);
        }
        if (plain(name)) pack.name = plain(name);
        pack.description = plain(desc);
        if (Array.isArray(header.min_engine_version)) pack.format = 'engine ' + header.min_engine_version.join('.');
        pack.icon = files.get('pack_icon.png') || null;
      }

      for (const k of files.keys()) {
        const c = classify(r.edition, k);
        if (!c) continue;
        pack.fileCount++;
        if (c.kind === 'texture') pack.textureCount++;
      }
      if (!pack.fileCount) {
        notes.push('"' + label + '" is empty.');
        continue;
      }
      packs.push(pack);
    }

    // Packs zipped inside the archive (.mcaddon bundles, "download.zip" wrappers).
    if (depth < 2) {
      for (const e of entries) {
        if (!ARCHIVE_RE.test(e.name) || roots.some((r) => e.name.startsWith(r.dir) && r.dir !== '')) continue;
        if (roots.some((r) => r.dir === '') && packs.length) continue;
        if (e.usize > MAX_NESTED) {
          notes.push('"' + e.name + '" inside "' + fileName + '" is too large to open here. Unzip it first.');
          continue;
        }
        try {
          const inner = new Blob([await readEntry(zip, e)]);
          const innerName = e.name.slice(e.name.lastIndexOf('/') + 1);
          const res = await loadArchive(inner, innerName, depth + 1);
          for (const p of res.packs) {
            p.id = fileName + '>>' + p.id;
            packs.push(p);
          }
          notes.push(...res.notes);
        } catch (err) {
          if (depth === 0 && !/No resource pack/.test(err.message)) notes.push(err.message);
        }
      }
    }

    if (!packs.length && !notes.length) {
      throw new Error('No resource pack found in "' + fileName + '". It needs a pack.mcmeta (Java) or manifest.json (Bedrock) file.');
    }
    return { packs, notes };
  }

  TM.packs = { loadArchive, classify, parseLoose, decodeText, catLabel, catRank, IMAGE_RE };
})(typeof globalThis !== 'undefined' ? globalThis : this);
