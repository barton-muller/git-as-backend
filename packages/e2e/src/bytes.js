const te = new TextEncoder();
const td = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export const utf8 = (s) => te.encode(s);
export const text = (bytes) => td.decode(bytes);
export const random = (n) => crypto.getRandomValues(new Uint8Array(n));
export const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

export function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

export function b64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function unb64(s) {
  if (typeof s !== 'string' || !/^[A-Za-z0-9_-]*$/.test(s)) throw new Error('not base64url');
  return Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
}

export const sha256 = async (bytes) => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
export const digest = async (s) => b64(await sha256(utf8(s)));

// Injective encoding of a list of strings: each is preceded by its byte length (u32, big endian).
export function encodeList(strings) {
  return concat(...strings.flatMap((s) => {
    const body = utf8(String(s));
    const head = new Uint8Array(4);
    new DataView(head.buffer).setUint32(0, body.length);
    return [head, body];
  }));
}

// Padmé (Nikitin et al., PURBs, 2019): the padded length reveals O(log log n) bits, for at most 12% overhead.
export function padmeLength(n) {
  if (n < 2) return n;
  const e = Math.floor(Math.log2(n));
  const s = Math.floor(Math.log2(e)) + 1;
  const step = 2 ** Math.max(0, e - s);
  return Math.ceil(n / step) * step;
}
const MIN_PADDED = 256; // Padmé alone is nearly exact for tiny inputs, where a length says the most
export function pad(bytes, min = MIN_PADDED) {
  const out = new Uint8Array(Math.max(min, padmeLength(bytes.length + 1)));
  out.set(bytes);
  out[bytes.length] = 0x80;
  return out;
}
export function unpad(bytes) {
  const end = bytes.lastIndexOf(0x80);
  if (end < 0 || bytes.subarray(end + 1).some((b) => b !== 0)) throw new Error('bad padding');
  return bytes.subarray(0, end);
}

// Codes people may have to type: Crockford base32, 160 bits, shown as 8 groups of 4.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const CODE_BYTES = 20;
export function formatCode(bytes) {
  let bits = '';
  for (const b of bytes) bits += b.toString(2).padStart(8, '0');
  return bits.match(/.{5}/g).map((x) => ALPHABET[parseInt(x, 2)]).join('').match(/.{4}/g).join('-');
}
export function parseCode(code) {
  const clean = String(code).toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (clean.length !== (CODE_BYTES * 8) / 5 || [...clean].some((c) => !ALPHABET.includes(c))) return null;
  const bits = [...clean].map((c) => ALPHABET.indexOf(c).toString(2).padStart(5, '0')).join('');
  return Uint8Array.from(bits.match(/.{8}/g), (x) => parseInt(x, 2));
}

// The id git gives a blob. An identifier, not a security check (SHA-1): integrity always uses SHA-256.
export async function gitBlobId(s) {
  const body = utf8(s);
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-1', concat(utf8(`blob ${body.length}\0`), body))));
}
