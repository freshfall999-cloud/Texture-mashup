/* Makes the password-locked default textures file for the website.
 *
 *   TM_PASSWORD='your password' node tools/lock-textures.js path/to/template.zip
 *
 * Takes a Java Edition resource pack template, keeps only its textures, and
 * writes samples/default-textures.bin encrypted with the password. Run it
 * again to change the password or to move to a newer game version.
 * The password is read from the TM_PASSWORD environment variable so it does
 * not end up in the repository. Never commit the unlocked zip.
 */
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.join(__dirname, '..');
for (const f of ['zip', 'lock']) require(path.join(ROOT, 'js', f + '.js'));
const { readZip, rawData, ZipWriter } = globalThis.TM.zip;

(async () => {
  const src = process.argv[2];
  const password = process.env.TM_PASSWORD;
  if (!src || !password) {
    console.error("Usage: TM_PASSWORD='your password' node tools/lock-textures.js path/to/template.zip");
    process.exit(1);
  }
  const zip = await readZip(new Blob([fs.readFileSync(src)]));
  const w = new ZipWriter();
  for (const e of zip.entries) {
    if (e.isDir) continue;
    if (e.name !== 'pack.mcmeta' && !/^assets\/[^/]+\/textures\//.test(e.name)) continue;
    w.addRaw(e.name, e, await rawData(zip, e));
  }
  if (w.count < 2) throw new Error('No textures found in ' + src);
  const plain = new Uint8Array(await w.finish().arrayBuffer());
  const locked = await globalThis.TM.lock.encrypt(plain, password);
  const out = path.join(ROOT, 'samples', 'default-textures.bin');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, locked);
  console.log('Locked ' + (w.count - 1) + ' textures into samples/default-textures.bin (' + locked.length + ' bytes).');
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
