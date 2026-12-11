/* Run with: node --test tests/ */
const test = require('node:test');
const assert = require('node:assert');
const zlib = require('node:zlib');

require('../js/zip.js');
require('../js/lock.js');
require('../js/tga.js');
require('../js/packs.js');
require('../js/mashup.js');
const TM = globalThis.TM;
const { ZipWriter, readZip, readEntry, inflateSync, crc32, encodePNG } = TM.zip;

const text = (s) => new TextEncoder().encode(s);
const str = (b) => new TextDecoder().decode(b);
const png = (r, g, b) => encodePNG(2, 2, new Uint8Array([r, g, b, 255, r, g, b, 255, r, g, b, 255, r, g, b, 255]));

/** Builds a zip whose entries are deflated, like real packs. */
function makeZip(files, prefix) {
  const w = new ZipWriter();
  for (const [name, data] of Object.entries(files)) {
    const bytes = typeof data === 'string' ? text(data) : data;
    const comp = new Uint8Array(zlib.deflateRawSync(bytes));
    w.addRaw((prefix || '') + name, { method: 8, crc: crc32(bytes), csize: comp.length, usize: bytes.length, time: 0, date: 33 }, comp);
  }
  return w.finish();
}

async function unzip(blob) {
  const zip = await readZip(blob);
  const out = {};
  for (const e of zip.entries) out[e.name] = await readEntry(zip, e);
  return out;
}

test('crc32 matches zlib', () => {
  const b = text('The quick brown fox');
  assert.strictEqual(crc32(b), zlib.crc32(b));
});

test('fallback inflate matches zlib on mixed data', () => {
  const parts = [];
  for (let i = 0; i < 4000; i++) parts.push(i % 7 === 0 ? 'stone_bricks ' : String.fromCharCode(32 + ((i * 31) % 90)));
  const src = text(parts.join('') + 'a'.repeat(70000));
  for (const level of [0, 1, 6, 9]) {
    const comp = new Uint8Array(zlib.deflateRawSync(src, { level }));
    assert.deepStrictEqual(Buffer.from(inflateSync(comp, src.length)), Buffer.from(src));
  }
  const fixed = new Uint8Array(zlib.deflateRawSync(text('abcabcabc'), { strategy: zlib.constants.Z_FIXED }));
  assert.strictEqual(str(inflateSync(fixed, 9)), 'abcabcabc');
});

test('zip round trip, stored and deflated', async () => {
  const w = new ZipWriter();
  w.addText('a/héllo.txt', 'hi there');
  const blob = makeZip({ 'b.txt': 'x'.repeat(5000) });
  const z = await unzip(blob);
  assert.strictEqual(str(z['b.txt']).length, 5000);
  const z2 = await unzip(w.finish());
  assert.strictEqual(str(z2['a/héllo.txt']), 'hi there');
});

test('encodePNG produces a zlib-valid image', () => {
  const p = png(1, 2, 3);
  assert.deepStrictEqual(Array.from(p.subarray(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10]);
  const idatLen = new DataView(p.buffer).getUint32(33);
  const raw = zlib.inflateSync(p.subarray(41, 41 + idatLen));
  assert.strictEqual(raw.length, 2 * (1 + 8));
});

test('finds a Java pack inside a wrapper folder', async () => {
  const blob = makeZip({
    'pack.mcmeta': JSON.stringify({ pack: { pack_format: 15, description: [{ text: '§aNice ' }, 'pack'] } }),
    'pack.png': png(9, 9, 9),
    'assets/minecraft/textures/block/stone.png': png(1, 1, 1),
    'assets/minecraft/textures/block/water.png.mcmeta': '{}',
    'assets/minecraft/models/block/stone.json': '{}',
  }, 'MyPack/');
  const { packs } = await TM.packs.loadArchive(blob, 'MyPack.zip');
  assert.strictEqual(packs.length, 1);
  assert.strictEqual(packs[0].edition, 'java');
  assert.strictEqual(packs[0].description, 'Nice pack');
  assert.strictEqual(packs[0].textureCount, 1);
  assert.ok(packs[0].icon);
});

test('finds Bedrock resource packs in an .mcaddon and skips behavior packs', async () => {
  const rp = makeZip({
    'manifest.json': '{ // comment\n "header": {"name": "pack.name", "min_engine_version": [1,20,0],}, "modules": [{"type": "resources"}] }',
    'texts/en_US.lang': 'pack.name=Cool RP\t# note\n',
    'textures/blocks/stone.png': png(1, 1, 1),
  });
  const bp = makeZip({ 'manifest.json': '{"header":{"name":"BP"},"modules":[{"type":"data"}]}', 'entities/x.json': '{}' });
  const w = new ZipWriter();
  w.addBytes('rp.mcpack', new Uint8Array(await rp.arrayBuffer()));
  w.addBytes('bp.mcpack', new Uint8Array(await bp.arrayBuffer()));
  const { packs, notes } = await TM.packs.loadArchive(w.finish(), 'bundle.mcaddon');
  assert.strictEqual(packs.length, 1);
  assert.strictEqual(packs[0].name, 'Cool RP');
  assert.strictEqual(packs[0].edition, 'bedrock');
  assert.ok(notes.some((n) => /behavior pack/.test(n)));
});

test('rejects archives with no pack', async () => {
  await assert.rejects(TM.packs.loadArchive(makeZip({ 'readme.txt': 'hi' }), 'x.zip'), /No resource pack/);
  await assert.rejects(TM.packs.loadArchive(new Blob([text('not a zip at all, just some text')]), 'x.zip'), /could not be opened/);
});

async function javaMashup() {
  const a = makeZip({
    'pack.mcmeta': JSON.stringify({ pack: { pack_format: 34, description: 'A' } }),
    'pack.png': png(10, 0, 0),
    'assets/minecraft/textures/block/stone.png': png(10, 0, 0),
    'assets/minecraft/textures/block/fire.png': png(11, 0, 0),
    'assets/minecraft/textures/block/fire.png.mcmeta': '{"animation":{}}',
    'assets/minecraft/textures/item/apple.png': png(12, 0, 0),
    'assets/minecraft/lang/en_us.json': '{"a":"A","both":"fromA"}',
  });
  const b = makeZip({
    'pack.mcmeta': JSON.stringify({ pack: { pack_format: 15, description: 'B' } }),
    'assets/minecraft/textures/block/stone.png': png(0, 20, 0),
    'assets/minecraft/textures/block/fire.png': png(0, 21, 0),
    'assets/minecraft/textures/block/dirt.png': png(0, 22, 0),
    'assets/minecraft/lang/en_us.json': '{"b":"B","both":"fromB"}',
  });
  const m = new TM.Mashup();
  const pa = (await TM.packs.loadArchive(a, 'A.zip')).packs[0];
  const pb = (await TM.packs.loadArchive(b, 'B.zip')).packs[0];
  m.addPack(pa);
  m.addPack(pb);
  return { m, pa, pb };
}

test('Java mashup: order, picks, leave-outs, animation files and merged language', async () => {
  const { m, pa, pb } = await javaMashup();
  const keys = m.items.map((i) => i.key);
  assert.ok(!keys.includes('assets/minecraft/textures/block/fire.png.mcmeta'), 'mcmeta is not listed on its own');
  assert.strictEqual(m.items.length, 5);

  m.setChoice('assets/minecraft/textures/block/fire.png', pb.id);
  m.setChoice('assets/minecraft/textures/item/apple.png', TM.LEAVE_OUT);
  const res = await m.build({ name: 'Mix: 1', description: 'desc', formatPackId: pb.id });
  assert.strictEqual(res.fileName, 'Mix 1.zip');
  const z = await unzip(res.blob);

  assert.deepStrictEqual(JSON.parse(str(z['pack.mcmeta'])), { pack: { pack_format: 15, description: 'desc' } });
  assert.ok(z['pack.png']);
  assert.deepStrictEqual(z['assets/minecraft/textures/block/stone.png'], png(10, 0, 0), 'top pack wins');
  assert.deepStrictEqual(z['assets/minecraft/textures/block/fire.png'], png(0, 21, 0), 'hand pick wins');
  assert.ok(!z['assets/minecraft/textures/block/fire.png.mcmeta'], 'animation of the other pack is not carried over');
  assert.deepStrictEqual(z['assets/minecraft/textures/block/dirt.png'], png(0, 22, 0), 'fills gaps from lower packs');
  assert.ok(!z['assets/minecraft/textures/item/apple.png'], 'left out');
  assert.deepStrictEqual(JSON.parse(str(z['assets/minecraft/lang/en_us.json'])), { b: 'B', both: 'fromA', a: 'A' });

  // reorder: B on top now
  m.setChoice('assets/minecraft/textures/block/fire.png', null);
  assert.ok(m.movePack(pb.id, -1));
  const z2 = await unzip((await m.build({ name: 'x' })).blob);
  assert.deepStrictEqual(z2['assets/minecraft/textures/block/stone.png'], png(0, 20, 0));
  assert.ok(!z2['assets/minecraft/textures/block/fire.png.mcmeta']);
  m.setChoice('assets/minecraft/textures/block/fire.png', pa.id);
  const z3 = await unzip((await m.build({ name: 'x' })).blob);
  assert.ok(z3['assets/minecraft/textures/block/fire.png.mcmeta'], 'animation follows its texture');
});

test('Bedrock mashup: extension-agnostic textures, merged lists, fresh manifest', async () => {
  const a = makeZip({
    'manifest.json': JSON.stringify({ header: { name: 'A', min_engine_version: [1, 20, 0] }, modules: [{ type: 'resources' }], capabilities: ['pbr'] }),
    'pack_icon.png': png(1, 1, 1),
    'textures/blocks/stone.png': png(10, 0, 0),
    'textures/blocks/fire_0.png': png(11, 0, 0),
    'textures/terrain_texture.json': '{"resource_pack_name":"a","texture_data":{"stone":{"textures":"textures/blocks/stone"},"onlyA":{"textures":"a"}}}',
    'textures/flipbook_textures.json': '[{"flipbook_texture":"textures/blocks/fire_0","atlas_tile":"fire_0","ticks_per_frame":2}]',
  });
  const b = makeZip({
    'manifest.json': JSON.stringify({ header: { name: 'B' }, modules: [{ type: 'resources' }] }),
    'textures/blocks/stone.tga': new Uint8Array([0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 1, 0, 24, 0x20, 1, 2, 3]),
    'textures/blocks/fire_0.png': png(0, 21, 0),
    'textures/terrain_texture.json': '{"texture_data":{"stone":{"textures":"textures/blocks/stoneB"},"onlyB":{"textures":"b"}}}',
    'textures/flipbook_textures.json': '[{"flipbook_texture":"textures/blocks/fire_0","atlas_tile":"fire_0","ticks_per_frame":9}]',
  });
  const m = new TM.Mashup();
  const pa = (await TM.packs.loadArchive(a, 'A.mcpack')).packs[0];
  const pb = (await TM.packs.loadArchive(b, 'B.mcpack')).packs[0];
  m.addPack(pa);
  m.addPack(pb);
  const stone = m.byKey.get('textures/blocks/stone');
  assert.strictEqual(stone.sources.length, 2, 'png and tga are the same texture');

  m.setChoice('textures/blocks/stone', pb.id);
  m.setChoice('textures/blocks/fire_0', pb.id);
  const res = await m.build({ name: 'Mix', description: 'd' });
  assert.strictEqual(res.fileName, 'Mix.mcpack');
  const z = await unzip(res.blob);
  assert.ok(z['textures/blocks/stone.tga'] && !z['textures/blocks/stone.png']);
  const man = JSON.parse(str(z['manifest.json']));
  assert.strictEqual(man.header.name, 'Mix');
  assert.match(man.header.uuid, /^[0-9a-f-]{36}$/);
  assert.notStrictEqual(man.header.uuid, man.modules[0].uuid);
  assert.deepStrictEqual(man.header.min_engine_version, [1, 20, 0]);
  assert.deepStrictEqual(man.capabilities, ['pbr']);
  const terrain = JSON.parse(str(z['textures/terrain_texture.json']));
  assert.deepStrictEqual(Object.keys(terrain.texture_data).sort(), ['onlyA', 'onlyB', 'stone']);
  assert.strictEqual(terrain.texture_data.stone.textures, 'textures/blocks/stone');
  const flip = JSON.parse(str(z['textures/flipbook_textures.json']));
  assert.deepStrictEqual(flip.map((f) => f.ticks_per_frame), [9], 'animation entry follows the chosen texture');
});

test('TGA decoding', () => {
  const raw = TM.tga.decode(new Uint8Array([0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 2, 0, 32, 0, 1, 2, 3, 4, 5, 6, 7, 8]));
  assert.deepStrictEqual(Array.from(raw.data), [7, 6, 5, 8, 3, 2, 1, 4], 'bottom-up rows are flipped, BGRA becomes RGBA');
  const rle = TM.tga.decode(new Uint8Array([0, 0, 10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 0, 1, 0, 24, 0x20, 0x81, 9, 8, 7, 0x00, 1, 2, 3]));
  assert.deepStrictEqual(Array.from(rle.data), [7, 8, 9, 255, 7, 8, 9, 255, 3, 2, 1, 255]);
});

test('password lock: round trip, wrong password, damaged file', async () => {
  const data = text('secret textures '.repeat(100));
  const locked = await TM.lock.encrypt(data, ' hunter2 ', 1000);
  assert.ok(!Buffer.from(locked).includes(Buffer.from('secret textures')), 'content is not readable');
  assert.deepStrictEqual(Buffer.from(await TM.lock.decrypt(locked, 'hunter2')), Buffer.from(data));
  await assert.rejects(TM.lock.decrypt(locked, 'hunter3'), /wrong-password/);
  const damaged = locked.slice();
  damaged[damaged.length - 1] ^= 1;
  await assert.rejects(TM.lock.decrypt(damaged, 'hunter2'), /wrong-password/);
  await assert.rejects(TM.lock.decrypt(data, 'hunter2'), /bad-file/);
});

test('the published default textures are encrypted', () => {
  const dir = require('node:path').join(__dirname, '..', 'samples');
  const names = require('node:fs').readdirSync(dir);
  assert.deepStrictEqual(names, ['default-textures.bin'], 'no unlocked pack in samples/');
  const b = require('node:fs').readFileSync(require('node:path').join(dir, names[0]));
  assert.strictEqual(b.subarray(0, 4).toString(), 'TMX1');
  assert.ok(!b.includes(Buffer.from('assets/minecraft')), 'file names are not readable');
});

// Runs only when the password is supplied: TM_PASSWORD=... node --test tests/core.test.js
test('the default textures unlock, load and build', { skip: !process.env.TM_PASSWORD }, async () => {
  const file = require('node:path').join(__dirname, '..', 'samples', 'default-textures.bin');
  const plain = await TM.lock.decrypt(new Uint8Array(require('node:fs').readFileSync(file)), process.env.TM_PASSWORD);
  const { packs } = await TM.packs.loadArchive(new Blob([plain]), 'default-textures.zip');
  assert.strictEqual(packs.length, 1);
  assert.strictEqual(packs[0].edition, 'java');
  assert.ok(packs[0].textureCount > 3000);
  const m = new TM.Mashup();
  m.addPack(packs[0]);
  assert.ok(m.items.every((i) => i.kind === 'texture'), 'animation files travel with their textures');
  const res = await m.build({ name: 'Default' });
  const z = await unzip(res.blob);
  assert.ok(z['assets/minecraft/textures/block/stone.png']);
  assert.ok(z['assets/minecraft/textures/block/water_still.png.mcmeta']);
  assert.strictEqual(JSON.parse(str(z['pack.mcmeta'])).pack.pack_format, 69);
  assert.strictEqual(res.count, packs[0].files.size);
});
