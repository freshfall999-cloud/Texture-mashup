/* Browser smoke test. Run with: node tests/e2e.js
 * Needs Playwright with Chromium. Serves the app locally, loads packs,
 * changes picks, builds a mashup and checks the downloaded file.
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert');
const zlib = require('node:zlib');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
for (const f of ['zip', 'lock', 'tga', 'packs', 'mashup']) require(path.join(ROOT, 'js', f + '.js'));
const TM = globalThis.TM;
const SHOTS = process.env.SHOTS || '';

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

const PASSWORD = 'test-pass';
const overrides = {}; // path -> bytes served instead of the file on disk

function serve() {
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(req.url.split('?')[0]);
    if (overrides[p]) { res.writeHead(200, { 'content-type': 'application/octet-stream' }); res.end(overrides[p]); return; }
    if (p.endsWith('/')) p += 'index.html';
    const file = path.join(ROOT, p);
    if (!file.startsWith(ROOT) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

function px(r, g, b, n) {
  const d = new Uint8Array(n * n * 4);
  for (let i = 0; i < n * n; i++) d.set([r, g, b, 255], i * 4);
  return TM.zip.encodePNG(n, n, d);
}

async function packBytes(files) {
  const w = new TM.zip.ZipWriter();
  for (const [name, data] of Object.entries(files)) {
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
    const comp = new Uint8Array(zlib.deflateRawSync(bytes));
    w.addRaw(name, { method: 8, crc: TM.zip.crc32(bytes), csize: comp.length, usize: bytes.length, time: 0, date: 33 }, comp);
  }
  return new Uint8Array(await w.finish().arrayBuffer());
}

async function writePack(file, files) {
  fs.writeFileSync(file, Buffer.from(await packBytes(files)));
}

async function unzip(file) {
  const zip = await TM.zip.readZip(new Blob([fs.readFileSync(file)]));
  const out = {};
  for (const e of zip.entries) out[e.name] = await TM.zip.readEntry(zip, e);
  return out;
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tm-e2e-'));
  const T = 'assets/minecraft/textures/';
  const many = {};
  for (let i = 0; i < 300; i++) many[T + 'block/tile_' + i + '.png'] = px(i % 255, 80, 160, 4);
  await writePack(path.join(tmp, 'Alpha.zip'), Object.assign({
    'pack.mcmeta': JSON.stringify({ pack: { pack_format: 34, description: 'Alpha' } }),
    'pack.png': px(200, 60, 60, 8),
    [T + 'block/stone.png']: px(200, 0, 0, 16),
    [T + 'item/apple.png']: px(210, 0, 0, 16),
    [T + 'entity/cow.png']: px(220, 0, 0, 16),
  }, many));
  await writePack(path.join(tmp, 'Beta.zip'), {
    'pack.mcmeta': JSON.stringify({ pack: { pack_format: 15, description: 'Beta' } }),
    [T + 'block/stone.png']: px(0, 200, 0, 32),
    [T + 'item/apple.png']: px(0, 210, 0, 32),
    [T + 'item/stick.png']: px(0, 220, 0, 32),
  });
  await writePack(path.join(tmp, 'Bedrock.mcpack'), {
    'manifest.json': JSON.stringify({ format_version: 2, header: { name: 'Rocky', uuid: 'x', version: [1, 0, 0], min_engine_version: [1, 20, 0] }, modules: [{ type: 'resources', uuid: 'y', version: [1, 0, 0] }] }),
    'pack_icon.png': px(60, 60, 200, 8),
    'textures/blocks/stone.png': px(0, 0, 200, 16),
    'textures/blocks/dirt.tga': new Uint8Array([0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 1, 0, 24, 0x20, 10, 60, 120]),
  });
  fs.writeFileSync(path.join(tmp, 'notes.zip'), 'this is not a zip');

  // A stand-in for the locked default textures, with a password the test knows.
  const starter = { 'pack.mcmeta': JSON.stringify({ pack: { pack_format: 69, description: 'Default' } }) };
  for (const n of ['stone', 'dirt', 'sand', 'grass_block_side', 'oak_log', 'glass', 'bricks', 'clay', 'ice', 'snow']) starter[T + 'block/' + n + '.png'] = px(90, 90 + n.length * 12, 90, 16);
  for (const n of ['apple', 'bow', 'egg', 'map']) starter[T + 'item/' + n + '.png'] = px(150, 60, n.length * 40, 16);
  overrides['/samples/default-textures.bin'] = Buffer.from(await TM.lock.encrypt(await packBytes(starter), PASSWORD, 1000));

  const server = await serve();
  const url = 'http://127.0.0.1:' + server.address().port + '/';
  const browser = await chromium.launch();
  const errors = [];

  async function open(viewport, extra) {
    const ctx = await browser.newContext(Object.assign({ viewport, acceptDownloads: true, serviceWorkers: 'block' }, extra));
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(url);
    await page.waitForSelector('#lockBanner:not([hidden])');
    return page;
  }
  const unlock = async (page, pw) => {
    await page.fill('#unlockPass', pw);
    await page.click('#unlockBtn');
  };
  const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name + '.png') }); };

  // ----- desktop -----
  let page = await open({ width: 1280, height: 800 });
  assert.strictEqual(await page.locator('.tile').count(), 0, 'nothing is shown while locked');
  assert.strictEqual(await page.locator('#packList .pack').count(), 0);
  await shot(page, 'desktop-locked');
  await unlock(page, 'wrong one');
  await page.waitForSelector('#unlockError:not([hidden])');
  assert.match(await page.textContent('#unlockError'), /not right/);
  assert.strictEqual(await page.locator('.tile').count(), 0);
  await unlock(page, PASSWORD);
  await page.waitForSelector('.tile');
  assert.ok(await page.locator('#lockBanner').isHidden());
  assert.deepStrictEqual(await page.locator('#packList .pack strong').allTextContents(), ['Minecraft 1.21.11 (default)']);
  assert.ok(await page.locator('#sampleBanner').isVisible());
  await page.waitForFunction(() => document.querySelectorAll('.tile img[src]').length >= 10);
  assert.ok(await page.locator('.chip', { hasText: 'Blocks' }).count());
  await shot(page, 'desktop-samples');
  // a try-out pick on the built-in textures must not follow you to your own packs
  await page.fill('#search', 'block/stone.png');
  await page.waitForFunction(() => document.querySelectorAll('.tile').length === 1);
  await page.locator('.tile').click();
  await page.locator('#sheet .opt', { hasText: 'Leave out' }).locator('input').check();
  await page.locator('#sheetClose').click();
  assert.strictEqual(await page.locator('.tile.is-out').count(), 1);
  await page.fill('#search', '');
  await page.waitForFunction(() => document.querySelectorAll('.tile').length > 1);
  await page.waitForTimeout(400);

  // add real packs; samples go away
  await page.setInputFiles('#fileInput', [path.join(tmp, 'Alpha.zip'), path.join(tmp, 'Beta.zip'), path.join(tmp, 'notes.zip')]);
  await page.waitForFunction(() => document.querySelectorAll('#packList .pack').length === 2 && !document.querySelector('#packList').textContent.includes('default'));
  assert.ok(await page.locator('#sampleBanner').isHidden());
  assert.strictEqual(await page.locator('.tile.is-out').count(), 0, 'try-out pick was dropped');
  assert.ok(await page.locator('.toast.error').filter({ hasText: 'notes.zip' }).count(), 'bad file is reported');
  await page.locator('.toast.error button').first().click();
  assert.strictEqual(await page.locator('.tile').count(), 120, 'first page only');
  await page.mouse.wheel(0, 6000);
  await page.waitForFunction(() => document.querySelectorAll('.tile').length > 120);
  await page.evaluate(() => window.scrollTo(0, 0));

  // search, pick by hand
  await page.fill('#search', 'stone');
  await page.waitForFunction(() => document.querySelectorAll('.tile').length === 1);
  await page.locator('.tile').click();
  await page.waitForSelector('#sheet[open] .opt img[src]');
  assert.strictEqual(await page.locator('#sheet .opt').count(), 4);
  await shot(page, 'desktop-sheet');
  await page.locator('#sheet .opt', { hasText: 'Beta' }).locator('input').check();
  assert.ok(await page.locator('.tile.is-picked').count());
  const dl0 = page.waitForEvent('download');
  await page.locator('#sheet .opt', { hasText: 'Beta' }).getByRole('button', { name: /Save/ }).click();
  assert.strictEqual((await dl0).suggestedFilename(), 'stone.png');
  await page.locator('#sheetClose').click();

  // bulk: leave out everything under Items, then undo for stick via sheet
  await page.fill('#search', '');
  await page.locator('.chip', { hasText: 'Items' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.tile').length === 2);
  await page.selectOption('#bulkFrom', '!none');
  await page.click('#bulkApply');
  assert.strictEqual(await page.locator('.tile.is-out').count(), 2);
  await page.locator('.tile', { hasText: 'stick' }).click();
  await page.locator('#sheet .opt', { hasText: 'Follow pack order' }).locator('input').check();
  await page.locator('#sheetClose').click();

  // build and inspect
  await page.fill('#packName', 'E2E Mix');
  await page.selectOption('#formatFrom', { label: 'Beta (format 15)' });
  await page.click('#buildBtn');
  await page.waitForSelector('#result:not([hidden])');
  await shot(page, 'desktop-built');
  const dl = page.waitForEvent('download');
  await page.click('#saveBtn');
  const download = await dl;
  assert.strictEqual(download.suggestedFilename(), 'E2E Mix.zip');
  const out = path.join(tmp, 'out.zip');
  await download.saveAs(out);
  const z = await unzip(out);
  assert.strictEqual(JSON.parse(Buffer.from(z['pack.mcmeta']).toString()).pack.pack_format, 15);
  assert.deepStrictEqual(Buffer.from(z[T + 'block/stone.png']), Buffer.from(px(0, 200, 0, 32)), 'hand-picked stone from Beta');
  assert.ok(!z[T + 'item/apple.png'], 'apple left out');
  assert.ok(z[T + 'item/stick.png'] && z[T + 'entity/cow.png'] && z['pack.png']);
  assert.strictEqual(Object.keys(z).length, 2 + 1 + 1 + 1 + 300);

  // picks survive a reload once the same packs are added again
  await page.waitForTimeout(400);
  await page.reload();
  await page.waitForSelector('.tile');
  await page.setInputFiles('#fileInput', [path.join(tmp, 'Beta.zip'), path.join(tmp, 'Alpha.zip')]);
  await page.waitForFunction(() => document.querySelectorAll('#packList .pack').length === 2 && !document.querySelector('#packList').textContent.includes('default'));
  assert.deepStrictEqual(await page.locator('#packList .pack strong').allTextContents(), ['Alpha', 'Beta'], 'saved order restored');
  assert.strictEqual(await page.inputValue('#packName'), 'E2E Mix');
  await page.selectOption('#show', 'picked');
  await page.waitForFunction(() => document.querySelectorAll('.tile').length === 1);
  await page.selectOption('#show', 'all');

  // reorder
  await page.locator('#packList .pack').first().getByRole('button', { name: /Move down/ }).click();
  assert.deepStrictEqual(await page.locator('#packList .pack strong').allTextContents(), ['Beta', 'Alpha']);

  // a Bedrock pack joins: edition switch appears
  await page.setInputFiles('#fileInput', [path.join(tmp, 'Bedrock.mcpack')]);
  await page.waitForSelector('#editionBox:not([hidden])');
  await page.click('#edBedrock');
  await page.waitForFunction(() => document.querySelectorAll('.tile img[src]').length === 2);
  await shot(page, 'desktop-bedrock');
  await page.click('#buildBtn');
  await page.waitForSelector('#result:not([hidden])');
  const dl2 = page.waitForEvent('download');
  await page.click('#saveBtn');
  const d2 = await dl2;
  assert.strictEqual(d2.suggestedFilename(), 'E2E Mix.mcpack');
  await d2.saveAs(path.join(tmp, 'out.mcpack'));
  const zb = await unzip(path.join(tmp, 'out.mcpack'));
  assert.deepStrictEqual(Object.keys(zb).sort(), ['manifest.json', 'pack_icon.png', 'textures/blocks/dirt.tga', 'textures/blocks/stone.png']);
  await page.context().close();

  // ----- phone -----
  page = await open({ width: 390, height: 844 }, { hasTouch: true, isMobile: true });
  await shot(page, 'phone-locked');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scroll');
  await unlock(page, PASSWORD);
  await page.waitForFunction(() => document.querySelectorAll('.tile img[src]').length >= 10);
  assert.ok(await page.locator('.tabs').isVisible());
  assert.ok(await page.locator('#packsPanel').isHidden());
  await shot(page, 'phone-textures');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scroll');
  await page.locator('.tile').first().tap();
  await page.waitForSelector('#sheet[open] .opt img[src]');
  await shot(page, 'phone-sheet');
  await page.locator('#sheetNext').tap();
  await page.locator('#sheetClose').tap();
  await page.locator('.tabs button[data-go="packs"]').tap();
  assert.ok(await page.locator('#packsPanel').isVisible());
  await shot(page, 'phone-packs');
  await page.locator('.tabs button[data-go="build"]').tap();
  await page.locator('#buildBtn').tap();
  await page.waitForSelector('#result:not([hidden])');
  await shot(page, 'phone-build');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scroll');

  // the password is remembered on the device until "Lock again"
  await page.reload();
  await page.waitForSelector('.tile');
  await page.locator('#lockAgain').tap();
  await page.waitForSelector('#lockBanner:not([hidden])');
  assert.strictEqual(await page.locator('.tile').count(), 0);
  await page.reload();
  await page.waitForSelector('#lockBanner:not([hidden])');
  assert.strictEqual(await page.locator('.tile').count(), 0, 'stays locked after reload');
  await page.context().close();

  await browser.close();
  server.close();
  assert.deepStrictEqual(errors, [], 'no console errors');
  console.log('e2e ok');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
