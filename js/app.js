/* Texture Mashup: the interface. */
(function () {
  'use strict';
  const TM = window.TM;
  const LEAVE_OUT = TM.LEAVE_OUT;
  const $ = (id) => document.getElementById(id);

  const PALETTE = ['#e8590c', '#1c7ed6', '#2f9e44', '#ae3ec9', '#f08c00', '#0c8599', '#e03131', '#7048e8'];
  const STORE = 'texture-mashup.v1';
  const PAGE = 120;
  // Minecraft's own textures. The file is encrypted; the password unlocks it
  // on this device and they are then shown until you add packs of your own.
  const STARTER = { url: 'samples/default-textures.bin', file: 'default-textures.zip', name: 'Minecraft 1.21.11 (default)' };
  const KEY_STORE = 'texture-mashup.key';
  const IS_IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  const ICONS = {
    up: '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M7 2 2 8h3v4h4V8h3z" fill="currentColor"/></svg>',
    down: '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M7 12 2 6h3V2h4v4h3z" fill="currentColor"/></svg>',
    remove: '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M3 2 7 6l4-4 1 1-4 4 4 4-1 1-4-4-4 4-1-1 4-4-4-4z" fill="currentColor"/></svg>',
  };

  const mashup = new TM.Mashup();
  const ui = { kind: 'texture', cat: 'all', search: '', show: 'all', list: [], shown: 0, sheetItem: null, built: null, loading: false };
  // Picks made while only the built-in textures are shown are for trying
  // things out. The picks saved for your own packs wait here meanwhile.
  let keptOverrides = null;
  let saved = { o: [], order: [], name: null, desc: null };
  let packNo = new Map();
  const num = new Intl.NumberFormat();

  // ---------- small helpers ----------

  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (v === null || v === undefined || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k === 'html') el.innerHTML = v;
        else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
        else if (k === 'disabled' || k === 'checked' || k === 'selected') el[k] = true;
        else el.setAttribute(k, v);
      }
    }
    for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid);
    return el;
  }

  function extOf(path) {
    const m = /\.([a-z0-9]+)$/i.exec(path);
    return m ? m[1].toLowerCase() : '';
  }

  function inkFor(hex) {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return r * 0.299 + g * 0.587 + b * 0.114 > 150 ? '#14171a' : '#ffffff';
  }

  function packStyle(pack) {
    return '--pack:' + pack.color + ';--pack-ink:' + inkFor(pack.color);
  }

  function bytesLabel(n) {
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB';
    return (n / 1048576).toFixed(1) + ' MB';
  }

  function plural(n, one, many) {
    return num.format(n) + ' ' + (n === 1 ? one : many || one + 's');
  }

  function toast(message, type, action) {
    const el = h('div', { class: 'toast' + (type === 'error' ? ' error' : '') }, h('span', { text: message }));
    if (action) el.append(h('button', { type: 'button', text: action.label, onclick: () => { action.run(); el.remove(); } }));
    if (type === 'error') el.append(h('button', { type: 'button', text: 'Dismiss', onclick: () => el.remove() }));
    $('toasts').append(el);
    if (type !== 'error' && type !== 'busy') setTimeout(() => el.remove(), action ? 7000 : 3800);
    return el;
  }

  // ---------- saving choices between visits ----------

  function loadSaved() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORE) || 'null');
      if (raw && Array.isArray(raw.o)) saved = Object.assign(saved, raw);
    } catch (e) {
      /* storage unavailable: start fresh */
    }
    for (const pair of saved.o) {
      if (Array.isArray(pair) && typeof pair[0] === 'string' && typeof pair[1] === 'string') mashup.overrides.set(pair[0], pair[1]);
    }
    if (typeof saved.name === 'string') $('packName').value = saved.name;
    if (typeof saved.desc === 'string') $('packDesc').value = saved.desc;
  }

  let saveTimer = 0;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      const real = mashup.packs.filter((p) => !p.sample).map((p) => p.id);
      if (real.length) saved.order = real;
      const data = {
        o: Array.from(keptOverrides || mashup.overrides),
        order: saved.order,
        name: $('packName').value,
        desc: $('packDesc').value,
      };
      try {
        localStorage.setItem(STORE, JSON.stringify(data));
      } catch (e) {
        /* storage full or unavailable */
      }
    }, 250);
  }

  // ---------- images ----------

  async function loadImage(src) {
    const bytes = await TM.zip.readEntry(src.pack.zip, src.entry);
    const ext = extOf(src.path);
    let blob;
    let w = 0;
    let ht = 0;
    if (ext === 'tga') {
      const d = TM.tga.decode(bytes);
      const c = document.createElement('canvas');
      c.width = d.width;
      c.height = d.height;
      c.getContext('2d').putImageData(new ImageData(d.data, d.width, d.height), 0, 0);
      blob = await new Promise((res) => c.toBlob(res, 'image/png'));
      w = d.width;
      ht = d.height;
    } else {
      blob = new Blob([bytes], { type: ext === 'png' ? 'image/png' : 'image/jpeg' });
      if (bytes.length > 24 && bytes[0] === 0x89 && bytes[1] === 0x50) {
        const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        w = v.getUint32(16);
        ht = v.getUint32(20);
      }
    }
    return { url: URL.createObjectURL(blob), blob, w, h: ht };
  }

  // Animated textures are tall strips of square frames; show the first frame.
  const isStrip = (im) => im.w > 0 && im.h > im.w && im.h % im.w === 0;

  const queue = [];
  let running = 0;
  function enqueue(job) {
    queue.push(job);
    pump();
  }
  function pump() {
    while (running < 6 && queue.length) {
      const job = queue.shift();
      if (job.cancelled) continue;
      running++;
      job.run().then(done, done);
    }
  }
  function done() {
    running--;
    pump();
  }

  // ---------- texture tiles ----------

  const tiles = new Map(); // key -> element
  const tileState = new WeakMap();

  const thumbWatcher = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        const st = tileState.get(e.target);
        if (!st) continue;
        st.visible = e.isIntersecting;
        if (st.visible) showThumb(st);
        else hideThumb(st);
      }
    },
    { rootMargin: '400px 0px' }
  );

  function showThumb(st) {
    if (st.item.kind !== 'texture') return;
    const src = mashup.resolve(st.item).source || st.item.sources[0];
    if (st.src === src) return;
    hideThumb(st);
    st.src = src;
    const job = {
      cancelled: false,
      run: async () => {
        try {
          const im = await loadImage(src);
          if (job.cancelled) {
            URL.revokeObjectURL(im.url);
            return;
          }
          st.url = im.url;
          st.img.src = im.url;
          st.thumb.classList.toggle('strip', isStrip(im));
          st.thumb.classList.remove('broken');
        } catch (e) {
          if (!job.cancelled) st.thumb.classList.add('broken');
        }
      },
    };
    st.job = job;
    enqueue(job);
  }

  function hideThumb(st) {
    if (st.job) st.job.cancelled = true;
    st.job = null;
    if (st.url) {
      URL.revokeObjectURL(st.url);
      st.img.removeAttribute('src');
    }
    st.url = null;
    st.src = null;
  }

  function makeTile(item) {
    const img = h('img', { alt: '', decoding: 'async' });
    const badge = h('span', { class: 'tile-badge' });
    const thumb = h(
      'span',
      { class: 'thumb' },
      item.kind === 'texture' ? img : h('span', { class: 'ext', text: extOf(item.sources[0].path) || 'file' }),
      badge,
      item.sources.length > 1 && h('span', { class: 'tile-n', text: '×' + item.sources.length })
    );
    const el = h('button', { type: 'button', class: 'tile', onclick: () => openSheet(item) }, thumb, h('span', { class: 'tile-name', text: item.name }));
    tileState.set(el, { item, img, thumb, badge, visible: false, src: null, url: null, job: null });
    paintTile(el);
    return el;
  }

  function paintTile(el) {
    const st = tileState.get(el);
    const r = mashup.resolve(st.item);
    el.classList.toggle('is-picked', r.mode === 'picked');
    el.classList.toggle('is-out', r.mode === 'out');
    let from;
    if (r.mode === 'out') {
      from = 'left out';
      el.removeAttribute('style');
    } else if (r.mode === 'merged') {
      from = 'combined from ' + st.item.sources.length + ' packs';
      el.setAttribute('style', '--pack:var(--ink);--pack-ink:var(--paper)');
      st.badge.textContent = '+';
    } else {
      from = (r.mode === 'picked' ? 'picked from ' : 'from ') + r.source.pack.name;
      el.setAttribute('style', packStyle(r.source.pack));
      st.badge.textContent = packNo.get(r.source.pack.id) || '';
    }
    el.setAttribute('aria-label', st.item.name + ', ' + from);
    el.title = st.item.key + '\n' + from;
    if (st.visible) showThumb(st);
  }

  function repaintTiles() {
    for (const el of tiles.values()) paintTile(el);
  }

  // ---------- filters and grid ----------

  function computeList() {
    const terms = ui.search.toLowerCase().split(/\s+/).filter(Boolean);
    return mashup.items.filter((item) => {
      if (item.kind !== ui.kind) return false;
      if (ui.cat !== 'all' && item.cat !== ui.cat) return false;
      if (terms.length) {
        const k = item.key.toLowerCase();
        if (!terms.every((t) => k.includes(t))) return false;
      }
      if (ui.show === 'choice') return item.sources.length > 1;
      if (ui.show === 'picked') return mashup.resolve(item).mode === 'picked';
      if (ui.show === 'out') return mashup.resolve(item).mode === 'out';
      return true;
    });
  }

  function renderChips() {
    const counts = new Map();
    let total = 0;
    for (const item of mashup.items) {
      if (item.kind !== ui.kind) continue;
      total++;
      counts.set(item.cat, (counts.get(item.cat) || 0) + 1);
    }
    if (ui.cat !== 'all' && !counts.has(ui.cat)) ui.cat = 'all';
    const cats = Array.from(counts.keys()).sort(
      (a, b) => TM.packs.catRank(a) - TM.packs.catRank(b) || TM.packs.catLabel(a).localeCompare(TM.packs.catLabel(b))
    );
    const chip = (cat, label, n) =>
      h(
        'button',
        {
          type: 'button',
          class: 'chip',
          'aria-pressed': String(ui.cat === cat),
          onclick: () => {
            ui.cat = cat;
            renderChips();
            renderGrid();
          },
        },
        label,
        h('small', { text: num.format(n) })
      );
    const box = $('chips');
    box.textContent = '';
    box.append(chip('all', 'All', total));
    for (const c of cats) box.append(chip(c, TM.packs.catLabel(c), counts.get(c)));
    $('kindTextures').setAttribute('aria-pressed', String(ui.kind === 'texture'));
    $('kindFiles').setAttribute('aria-pressed', String(ui.kind === 'file'));
  }

  function clearGrid() {
    for (const el of tiles.values()) {
      thumbWatcher.unobserve(el);
      hideThumb(tileState.get(el));
    }
    tiles.clear();
    $('grid').textContent = '';
  }

  function renderGrid() {
    clearGrid();
    ui.list = computeList();
    ui.shown = 0;
    const what = ui.kind === 'texture' ? ['texture', 'textures'] : ['file', 'files'];
    let status;
    if (ui.loading) status = 'Unlocking Minecraft\u2019s default textures\u2026';
    else if (!mashup.activePacks().length) status = 'Add packs to see their textures here.';
    else if (!ui.list.length) status = 'Nothing matches. Try another search or category.';
    else status = plural(ui.list.length, what[0], what[1]) + ' shown. Tap one to choose its pack.';
    $('gridStatus').textContent = status;
    $('bulkApply').disabled = !ui.list.length;
    appendPage();
  }

  function appendPage() {
    if (ui.shown >= ui.list.length) return;
    const frag = document.createDocumentFragment();
    const next = ui.list.slice(ui.shown, ui.shown + PAGE);
    for (const item of next) {
      const el = makeTile(item);
      tiles.set(item.key, el);
      frag.append(el);
    }
    $('grid').append(frag);
    for (const item of next) thumbWatcher.observe(tiles.get(item.key));
    ui.shown += next.length;
    requestAnimationFrame(fillViewport);
  }

  function fillViewport() {
    if (ui.shown >= ui.list.length || !$('browser').offsetParent) return;
    if ($('more').getBoundingClientRect().top < window.innerHeight + 800) appendPage();
  }

  // ---------- packs panel ----------

  let packIconURLs = [];

  function packRow(pack, active) {
    const img = h('img', { class: 'pack-icon', alt: '' });
    if (pack.icon) {
      loadImage({ pack, path: 'icon.png', entry: pack.icon }).then(
        (im) => {
          packIconURLs.push(im.url);
          img.src = im.url;
        },
        () => {}
      );
    }
    const meta = [pack.edition === 'java' ? 'Java' : 'Bedrock', plural(pack.textureCount, 'texture')];
    if (pack.format) meta.push(pack.format);
    const text = h('div', { class: 'pack-text' }, h('strong', { text: pack.name }), h('span', { text: meta.join(' · ') }));
    const removeBtn = h('button', {
      type: 'button',
      class: 'icon-btn',
      'aria-label': 'Remove ' + pack.name,
      html: ICONS.remove,
      onclick: () => {
        mashup.removePack(pack.id);
        refreshAll();
      },
    });
    if (!active) return h('li', { class: 'pack' }, img, text, h('div', { class: 'pack-actions' }, removeBtn));

    const list = mashup.activePacks();
    const i = list.indexOf(pack);
    const move = (delta, label, icon) =>
      h('button', {
        type: 'button',
        class: 'icon-btn',
        'aria-label': label + ' ' + pack.name,
        html: icon,
        disabled: delta < 0 ? i === 0 : i === list.length - 1,
        onclick: () => {
          mashup.movePack(pack.id, delta);
          refreshAll();
          const btn = $('packList').children[i + delta];
          if (btn) (btn.querySelector(delta < 0 ? '[data-up]:not(:disabled)' : '[data-down]:not(:disabled)') || btn.querySelector('button:not(:disabled)')).focus();
        },
        [delta < 0 ? 'data-up' : 'data-down']: '',
      });
    return h(
      'li',
      { class: 'pack', style: packStyle(pack) },
      h('span', { class: 'pack-badge', text: String(i + 1) }),
      img,
      text,
      h('div', { class: 'pack-actions' }, move(-1, 'Move up', ICONS.up), move(1, 'Move down', ICONS.down), removeBtn)
    );
  }

  function renderPacks() {
    packIconURLs.forEach((u) => URL.revokeObjectURL(u));
    packIconURLs = [];
    const active = mashup.activePacks();
    const idle = mashup.idlePacks();
    const list = $('packList');
    list.textContent = '';
    active.forEach((p) => list.append(packRow(p, true)));
    $('orderHint').hidden = active.length < 2;
    $('packCount').textContent = active.length ? plural(active.length, 'pack') : '';

    $('idleBox').hidden = !idle.length;
    $('editionBox').hidden = !idle.length;
    if (idle.length) {
      const other = idle[0].edition === 'java' ? 'Java' : 'Bedrock';
      $('idleTitle').textContent = 'Not in this mashup (' + other + ' packs)';
      $('editionHint').textContent = 'You have Java and Bedrock packs loaded. They name their files differently, so a mashup uses one edition at a time.';
      const il = $('idleList');
      il.textContent = '';
      idle.forEach((p) => il.append(packRow(p, false)));
      $('edJava').setAttribute('aria-pressed', String(mashup.edition === 'java'));
      $('edBedrock').setAttribute('aria-pressed', String(mashup.edition === 'bedrock'));
    }
    $('sampleBanner').hidden = !mashup.packs.some((p) => p.sample);
    $('lockBanner').hidden = ui.loading || mashup.packs.length > 0 || !TM.lock.available();
  }

  // ---------- build panel ----------

  function fillSelect(select, options, keep) {
    const prev = keep === undefined ? select.value : keep;
    select.textContent = '';
    for (const [value, label] of options) select.append(h('option', { value, text: label }));
    if (options.some((o) => o[0] === prev)) select.value = prev;
  }

  function renderBuild() {
    const active = mashup.activePacks();
    const withIcon = active.filter((p) => p.icon).map((p) => [p.id, p.name]);
    // "No icon" only sticks when it was chosen by hand.
    fillSelect($('iconFrom'), withIcon.concat([[LEAVE_OUT, 'No icon']]), ui.iconChoice || (withIcon.length ? withIcon[0][0] : LEAVE_OUT));
    fillSelect($('formatFrom'), active.map((p) => [p.id, p.name + (p.format ? ' (' + p.format + ')' : '')]));
    fillSelect(
      $('bulkFrom'),
      active.map((p, i) => [p.id, i + 1 + ' · ' + p.name]).concat([
        ['auto', 'Pack order (undo picks)'],
        [LEAVE_OUT, 'Nowhere (leave out)'],
      ]),
      ui.bulkChoice || (active.length ? active[0].id : 'auto')
    );
    $('buildBtn').disabled = !active.length;
    renderSummary();
    invalidateBuild();
  }

  function renderSummary() {
    const t = mashup.tally();
    const active = mashup.activePacks();
    const box = $('summary');
    box.textContent = '';
    $('buildCount').textContent = t.total ? plural(t.total, 'file') : '';
    let picks = 0;
    for (const item of mashup.items) if (mashup.resolve(item).mode === 'picked') picks++;
    $('tabPacks').textContent = active.length ? active.length + ' loaded' : 'none yet';
    $('tabTextures').textContent = num.format(mashup.items.filter((i) => i.kind === 'texture').length);
    $('tabBuild').textContent = plural(picks, 'pick');
    $('resetBtn').hidden = !mashup.overrides.size;
    if (!t.total && !t.out) return;

    const bar = h('div', { class: 'bar', role: 'img', 'aria-label': 'Share of files from each pack' });
    const legend = h('ul', { class: 'legend' });
    for (const p of active) {
      const n = t.byPack.get(p.id) || 0;
      if (n) bar.append(h('span', { style: packStyle(p) + ';flex:' + n }));
      legend.append(
        h('li', { style: packStyle(p) }, h('span', { class: 'swatch' }), h('span', { class: 'name', text: p.name }), h('span', { class: 'num', text: plural(n, 'file') }))
      );
    }
    if (t.merged) {
      bar.append(h('span', { style: '--pack:var(--ink);flex:' + t.merged }));
      legend.append(
        h('li', { style: '--pack:var(--ink)' }, h('span', { class: 'swatch' }), h('span', { class: 'name', text: 'Combined from all packs' }), h('span', { class: 'num', text: plural(t.merged, 'file') }))
      );
    }
    if (t.out) {
      legend.append(h('li', null, h('span', { class: 'swatch hollow' }), h('span', { class: 'name', text: 'Left out' }), h('span', { class: 'num', text: plural(t.out, 'file') })));
    }
    box.append(bar, legend);
  }

  function invalidateBuild() {
    ui.built = null;
    $('result').hidden = true;
  }

  function saveBlob(blob, fileName) {
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: fileName });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 120000);
  }

  function shareFile(blob, fileName) {
    try {
      const file = new File([blob], fileName, { type: blob.type || 'application/octet-stream' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) return file;
    } catch (e) {
      /* sharing files is not supported here */
    }
    return null;
  }

  async function doBuild() {
    const btn = $('buildBtn');
    btn.disabled = true;
    invalidateBuild();
    $('progress').hidden = false;
    $('progressBar').style.width = '0%';
    try {
      ui.built = await mashup.build(
        { name: $('packName').value, description: $('packDesc').value, iconPackId: $('iconFrom').value, formatPackId: $('formatFrom').value },
        (n, total) => {
          $('progressBar').style.width = (total ? (n / total) * 100 : 100) + '%';
        }
      );
      renderResult();
    } catch (e) {
      toast('The mashup could not be built. ' + e.message, 'error');
    } finally {
      btn.disabled = !mashup.activePacks().length;
      $('progress').hidden = true;
    }
  }

  function renderResult() {
    const res = ui.built;
    const box = $('result');
    box.textContent = '';
    box.hidden = false;
    const java = mashup.edition === 'java';
    const file = shareFile(res.blob, res.fileName);
    const saveBtn = h('button', { type: 'button', class: 'btn' + (IS_IOS && file ? '' : ' btn-primary'), id: 'saveBtn', text: 'Save file', onclick: () => saveBlob(res.blob, res.fileName) });
    const actions = h('div', { class: 'actions' });
    if (file) {
      const shareBtn = h('button', {
        type: 'button',
        class: 'btn' + (IS_IOS ? ' btn-primary' : ''),
        id: 'shareBtn',
        text: IS_IOS && !java ? 'Share to Minecraft' : 'Share',
        onclick: () => {
          navigator.share({ files: [file] }).catch((e) => {
            if (e && e.name !== 'AbortError') toast('Sharing did not work here. Use Save file instead.', 'error');
          });
        },
      });
      if (IS_IOS) actions.append(shareBtn, saveBtn);
      else actions.append(saveBtn, shareBtn);
    } else {
      actions.append(saveBtn);
    }
    let tip;
    if (java) tip = 'In Minecraft: Options, Resource Packs, Open Pack Folder. Move the zip there, then turn the pack on.';
    else if (IS_IOS) tip = 'Tap Share to Minecraft and pick Minecraft in the list. The game imports the pack; turn it on under Settings, Global Resources.';
    else tip = 'Open the .mcpack file and Minecraft imports it. Turn it on under Settings, Global Resources.';
    box.append(
      h('p', { class: 'file', text: res.fileName + ' · ' + bytesLabel(res.blob.size) + ' · ' + plural(res.count, 'file') }),
      actions,
      h('p', { class: 'hint', text: tip })
    );
    if (res.skipped.length) {
      box.append(h('p', { class: 'warn', text: plural(res.skipped.length, 'file') + ' could not be copied: ' + res.skipped.slice(0, 5).join(', ') + (res.skipped.length > 5 ? ' and more.' : '.') }));
    }
    box.scrollIntoView({ block: 'nearest' });
  }

  // ---------- choosing a texture's pack ----------

  let sheetURLs = [];

  function openSheet(item) {
    ui.sheetItem = item;
    renderSheet();
    const sheet = $('sheet');
    if (!sheet.open) sheet.showModal();
  }

  function choose(item, choice) {
    mashup.setChoice(item.key, choice);
    const el = tiles.get(item.key);
    if (el) paintTile(el);
    renderSummary();
    invalidateBuild();
    save();
  }

  function renderSheet() {
    sheetURLs.forEach((u) => URL.revokeObjectURL(u));
    sheetURLs = [];
    const item = ui.sheetItem;
    const r = mashup.resolve(item);
    const current = r.mode === 'out' ? LEAVE_OUT : r.mode === 'picked' ? r.source.pack.id : 'auto';
    $('sheetTitle').textContent = item.name;
    $('sheetPath').textContent = item.key;
    const box = $('sheetOptions');
    box.textContent = '';

    const option = (value, pack, title, sub, extra) => {
      const input = h('input', { type: 'radio', name: 'source', id: 'src-' + box.children.length, value, checked: value === current });
      const subEl = h('span', { text: sub });
      const el = h(
        'label',
        { class: 'opt' + (extra ? '' : ' plain') + (value === current ? ' is-on' : ''), style: pack ? packStyle(pack) : null, for: input.id },
        input,
        extra && extra.preview,
        h('div', { class: 'opt-text' }, h('strong', { text: title }), subEl),
        extra && extra.button
      );
      input.addEventListener('change', () => {
        choose(item, value === 'auto' ? null : value);
        for (const o of box.children) o.classList.toggle('is-on', o.querySelector('input').checked);
      });
      box.append(el);
      return subEl;
    };

    const several = item.sources.length > 1;
    if (item.merge && several) {
      option('auto', null, 'Combine all packs', 'Entries from every pack are joined. Where two packs clash, the higher pack wins.');
    } else {
      option('auto', null, 'Follow pack order', several ? 'Right now that is ' + item.sources[0].pack.name + '.' : 'Only ' + item.sources[0].pack.name + ' has this.');
    }

    for (const src of item.sources) {
      const ext = extOf(src.path).toUpperCase();
      const base = packNo.get(src.pack.id) + ' · ' + src.pack.name;
      if (item.kind !== 'texture') {
        option(src.pack.id, src.pack, base, ext + ' · ' + bytesLabel(src.entry.usize), { preview: h('div', { class: 'preview' }, h('span', { class: 'ext', text: ext })), button: null });
        continue;
      }
      const img = h('img', { alt: 'Preview from ' + src.pack.name });
      const preview = h('div', { class: 'preview' }, img);
      const saveBtn = h('button', { type: 'button', class: 'btn btn-small', text: 'Save', 'aria-label': 'Save this image from ' + src.pack.name, disabled: true });
      const subEl = option(src.pack.id, src.pack, base, ext + ' · ' + bytesLabel(src.entry.usize), { preview, button: saveBtn });
      loadImage(src).then(
        (im) => {
          if (ui.sheetItem !== item) {
            URL.revokeObjectURL(im.url);
            return;
          }
          sheetURLs.push(im.url);
          img.src = im.url;
          preview.classList.toggle('strip', isStrip(im));
          const frames = isStrip(im) ? ' · ' + im.h / im.w + ' frames' : '';
          subEl.textContent = im.w + '×' + (isStrip(im) ? im.w : im.h) + frames + ' · ' + ext + ' · ' + bytesLabel(src.entry.usize);
          saveBtn.disabled = false;
          saveBtn.addEventListener('click', (ev) => {
            ev.preventDefault();
            const outExt = ext === 'TGA' ? 'png' : ext.toLowerCase();
            saveBlob(im.blob, item.name.replace(/\.[a-z0-9]+$/i, '') + '.' + outExt);
          });
        },
        () => {
          subEl.textContent = 'This image could not be read.';
        }
      );
    }

    option(LEAVE_OUT, null, 'Leave out', 'The game then uses whatever is below this pack, or its own default.');

    const i = ui.list.indexOf(item);
    $('sheetPos').textContent = i >= 0 ? num.format(i + 1) + ' of ' + num.format(ui.list.length) : '';
    $('sheetPrev').disabled = i <= 0;
    $('sheetNext').disabled = i < 0 || i >= ui.list.length - 1;
  }

  function stepSheet(delta) {
    const i = ui.list.indexOf(ui.sheetItem);
    const next = ui.list[i + delta];
    if (i < 0 || !next) return;
    ui.sheetItem = next;
    renderSheet();
    $('sheetOptions').scrollTop = 0;
  }

  // ---------- adding packs ----------

  function nextColor() {
    const used = new Set(mashup.packs.map((p) => p.color));
    return PALETTE.find((c) => !used.has(c)) || PALETTE[mashup.packs.length % PALETTE.length];
  }

  function applySavedOrder() {
    if (!saved.order || !saved.order.length) return;
    const rank = (p) => {
      const i = saved.order.indexOf(p.id);
      return i < 0 ? 1e6 : i;
    };
    const before = mashup.packs.map((p) => p.id).join('|');
    mashup.packs = mashup.packs
      .map((p, i) => [p, i])
      .sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1])
      .map((x) => x[0]);
    if (mashup.packs.map((p) => p.id).join('|') !== before) mashup.rebuild();
  }

  async function addFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    const busy = toast('Reading ' + (files.length === 1 ? files[0].name : files.length + ' files') + '…', 'busy');
    const added = [];
    for (const f of files) {
      try {
        const res = await TM.packs.loadArchive(f, f.name);
        added.push(...res.packs);
        res.notes.forEach((n) => toast(n, 'error'));
      } catch (e) {
        toast(e.message, 'error');
      }
    }
    busy.remove();
    if (!added.length) return;

    const samples = mashup.packs.filter((p) => p.sample);
    if (samples.length) {
      samples.forEach((p) => mashup.removePack(p.id));
      mashup.edition = null;
    }
    for (const p of added) {
      const old = mashup.packs.find((x) => x.id === p.id);
      p.color = old ? old.color : nextColor();
      mashup.addPack(p);
    }
    applySavedOrder();
    refreshAll();
    const textures = added.reduce((n, p) => n + p.textureCount, 0);
    toast('Added ' + (added.length === 1 ? added[0].name : added.length + ' packs') + ' (' + plural(textures, 'texture') + ').');
  }

  function refreshAll() {
    if (keptOverrides && !mashup.packs.some((p) => p.sample)) {
      mashup.overrides = keptOverrides;
      keptOverrides = null;
      mashup.rebuild();
    }
    packNo = new Map(mashup.activePacks().map((p, i) => [p.id, i + 1]));
    const sheet = $('sheet');
    if (sheet.open) sheet.close();
    renderPacks();
    renderChips();
    renderGrid();
    renderBuild();
    save();
  }

  function withUndo(message, change) {
    const before = new Map(mashup.overrides);
    change();
    repaintTiles();
    renderSummary();
    invalidateBuild();
    save();
    toast(message(), null, {
      label: 'Undo',
      run: () => {
        mashup.overrides = before;
        repaintTiles();
        renderSummary();
        invalidateBuild();
        save();
      },
    });
  }

  function bulkApply() {
    const v = $('bulkFrom').value;
    let changed = 0;
    let missing = 0;
    withUndo(
      () => {
        if (v === 'auto') return 'Cleared hand picks on ' + plural(changed, 'item') + '.';
        if (v === LEAVE_OUT) return 'Left out ' + plural(changed, 'item') + '.';
        const pack = mashup.packs.find((p) => p.id === v);
        return plural(changed, 'item') + ' now from ' + (pack ? pack.name : 'that pack') + '.' + (missing ? ' ' + num.format(missing) + ' are not in that pack and stayed as they were.' : '');
      },
      () => {
        for (const item of ui.list) {
          if (v === 'auto') {
            if (mashup.overrides.has(item.key)) {
              mashup.setChoice(item.key, null);
              changed++;
            }
          } else if (v === LEAVE_OUT || item.sources.some((s) => s.pack.id === v)) {
            mashup.setChoice(item.key, v);
            changed++;
          } else {
            missing++;
          }
        }
      }
    );
  }

  // ---------- wiring ----------

  function setTab(tab) {
    document.body.dataset.tab = tab;
    document.querySelectorAll('.tabs button').forEach((b) => {
      if (b.dataset.go === tab) b.setAttribute('aria-current', 'true');
      else b.removeAttribute('aria-current');
    });
    window.scrollTo(0, 0);
    if (tab === 'textures') requestAnimationFrame(fillViewport);
  }

  function wire() {
    const input = $('fileInput');
    const pick = () => input.click();
    $('addBtn').addEventListener('click', pick);
    $('bannerAdd').addEventListener('click', pick);
    $('lockAdd').addEventListener('click', pick);
    $('unlockForm').addEventListener('submit', unlock);
    $('lockAgain').addEventListener('click', lockAgain);
    input.addEventListener('change', () => {
      addFiles(input.files).then(() => {
        input.value = '';
      });
    });

    document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.go)));
    $('edJava').addEventListener('click', () => { mashup.setEdition('java'); refreshAll(); });
    $('edBedrock').addEventListener('click', () => { mashup.setEdition('bedrock'); refreshAll(); });

    let searchTimer = 0;
    $('search').addEventListener('input', (e) => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        ui.search = e.target.value;
        renderGrid();
      }, 140);
    });
    for (const id of ['kindTextures', 'kindFiles']) {
      $(id).addEventListener('click', () => {
        ui.kind = $(id).dataset.kind;
        ui.cat = 'all';
        renderChips();
        renderGrid();
      });
    }
    $('show').addEventListener('change', (e) => {
      ui.show = e.target.value;
      renderGrid();
    });
    $('bulkApply').addEventListener('click', bulkApply);
    $('bulkFrom').addEventListener('change', (e) => {
      ui.bulkChoice = e.target.value;
    });

    new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) appendPage();
    }, { rootMargin: '800px 0px' }).observe($('more'));

    $('buildBtn').addEventListener('click', doBuild);
    for (const id of ['packName', 'packDesc']) {
      $(id).addEventListener('input', () => {
        invalidateBuild();
        save();
      });
    }
    $('iconFrom').addEventListener('change', (e) => {
      ui.iconChoice = e.target.value;
      invalidateBuild();
    });
    $('formatFrom').addEventListener('change', invalidateBuild);
    $('resetBtn').addEventListener('click', () => {
      const n = mashup.overrides.size;
      withUndo(() => 'Cleared ' + plural(n, 'hand pick') + '.', () => mashup.overrides.clear());
    });

    const sheet = $('sheet');
    $('sheetPrev').addEventListener('click', () => stepSheet(-1));
    $('sheetNext').addEventListener('click', () => stepSheet(1));
    sheet.addEventListener('close', () => {
      sheetURLs.forEach((u) => URL.revokeObjectURL(u));
      sheetURLs = [];
      ui.sheetItem = null;
    });
    for (const d of [sheet, $('help')]) {
      d.addEventListener('click', (e) => {
        if (e.target === d) d.close();
      });
    }
    $('helpBtn').addEventListener('click', () => $('help').showModal());

    // Dropping files anywhere on the page adds them.
    let depth = 0;
    const hasFiles = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
    window.addEventListener('dragenter', (e) => {
      if (!hasFiles(e)) return;
      depth++;
      $('dropVeil').hidden = false;
    });
    window.addEventListener('dragleave', (e) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) $('dropVeil').hidden = true;
    });
    window.addEventListener('dragover', (e) => {
      if (hasFiles(e)) e.preventDefault();
    });
    window.addEventListener('drop', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      $('dropVeil').hidden = true;
      addFiles(e.dataTransfer.files);
    });

    // Install prompt (Chrome and Edge on Windows).
    let installEvent = null;
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      installEvent = e;
      $('installBtn').hidden = false;
    });
    $('installBtn').addEventListener('click', () => {
      if (!installEvent) return;
      installEvent.prompt();
      installEvent = null;
      $('installBtn').hidden = true;
    });
    window.addEventListener('appinstalled', () => {
      $('installBtn').hidden = true;
    });

    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
  }

  function storedPassword() {
    try {
      return localStorage.getItem(KEY_STORE) || '';
    } catch (e) {
      return '';
    }
  }

  function rememberPassword(pw) {
    try {
      if (pw) localStorage.setItem(KEY_STORE, pw);
      else localStorage.removeItem(KEY_STORE);
    } catch (e) {
      /* storage unavailable: ask again next time */
    }
  }

  /** Downloads and unlocks the default textures. Throws 'wrong-password' or 'download'. */
  async function loadStarter(password) {
    let locked;
    try {
      const res = await fetch(STARTER.url);
      if (!res.ok) throw new Error('missing');
      locked = new Uint8Array(await res.arrayBuffer());
    } catch (e) {
      throw new Error('download');
    }
    const plain = await TM.lock.decrypt(locked, password);
    const out = await TM.packs.loadArchive(new Blob([plain]), STARTER.file);
    const pack = out.packs[0];
    pack.name = STARTER.name;
    pack.sample = true;
    pack.icon = pack.files.get('assets/minecraft/textures/block/grass_block_side.png') || null;
    return pack;
  }

  function showStarter(starter) {
    if (mashup.packs.length) return;
    keptOverrides = mashup.overrides;
    mashup.overrides = new Map();
    starter.color = nextColor();
    mashup.addPack(starter);
  }

  async function unlock(ev) {
    ev.preventDefault();
    const pw = $('unlockPass').value.trim();
    const err = $('unlockError');
    if (!pw) return;
    const btn = $('unlockBtn');
    btn.disabled = true;
    btn.textContent = 'Unlocking\u2026';
    err.hidden = true;
    try {
      const starter = await loadStarter(pw);
      rememberPassword(pw);
      $('unlockPass').value = '';
      showStarter(starter);
      refreshAll();
    } catch (e) {
      err.textContent = e.message === 'wrong-password' ? 'That password is not right. Check it and try again.' : 'The textures could not be downloaded. Check your connection and try again.';
      err.hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Unlock';
    }
  }

  function lockAgain() {
    rememberPassword('');
    mashup.packs.filter((p) => p.sample).forEach((p) => mashup.removePack(p.id));
    refreshAll();
  }

  async function start() {
    loadSaved();
    wire();
    setTab('textures');
    const pw = TM.lock.available() ? storedPassword() : '';
    if (pw) {
      ui.loading = true;
      refreshAll();
      try {
        showStarter(await loadStarter(pw));
      } catch (e) {
        // A changed password: ask again. Offline: keep it for next time.
        if (e.message === 'wrong-password') rememberPassword('');
      }
      ui.loading = false;
    }
    refreshAll();
  }

  window.TM.app = { mashup, addFiles, ui };
  start();
})();
