/* Texture Mashup: password lock for the bundled default textures.
 * The file on the website is encrypted (AES-256-GCM, key from the password
 * via PBKDF2), so without the password it cannot be read by anyone.
 */
(function (root) {
  'use strict';
  const TM = (root.TM = root.TM || {});
  const MAGIC = [0x54, 0x4d, 0x58, 0x31]; // "TMX1"
  const HEAD = 4 + 4 + 16 + 12;

  function available() {
    return typeof crypto !== 'undefined' && !!crypto.subtle;
  }

  async function keyFrom(password, salt, iterations) {
    const raw = new TextEncoder().encode(String(password).trim().normalize('NFKC'));
    const base = await crypto.subtle.importKey('raw', raw, 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }

  async function encrypt(bytes, password, iterations) {
    iterations = iterations || 600000;
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await keyFrom(password, salt, iterations);
    const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes));
    const out = new Uint8Array(HEAD + body.length);
    out.set(MAGIC, 0);
    new DataView(out.buffer).setUint32(4, iterations);
    out.set(salt, 8);
    out.set(iv, 24);
    out.set(body, HEAD);
    return out;
  }

  /** Throws Error('wrong-password') when the password does not fit. */
  async function decrypt(bytes, password) {
    if (bytes.length <= HEAD || MAGIC.some((b, i) => bytes[i] !== b)) throw new Error('bad-file');
    const iterations = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(4);
    const key = await keyFrom(password, bytes.subarray(8, 24), iterations);
    try {
      return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(24, HEAD) }, key, bytes.subarray(HEAD)));
    } catch (e) {
      throw new Error('wrong-password');
    }
  }

  TM.lock = { available, encrypt, decrypt };
})(typeof globalThis !== 'undefined' ? globalThis : this);
