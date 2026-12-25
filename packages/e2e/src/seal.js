// The one symmetric construction, used for everything (docs/SPEC.md, "Box"):
//
//   info            = list("gabe1", ...context)
//   key|nonce|check = HKDF-SHA256(ikm = master key, salt = 32 random bytes, info)     32 | 12 | 32 bytes
//   box             = "gabe1." base64url(salt | check | AES-256-GCM(key, nonce, plaintext, aad = info))
//
// Every box has its own key, so nonces cannot repeat under a key. `check` commits to the key, which AES-GCM alone does not.
import { b64, concat, encodeList, random, unb64 } from './bytes.js';
import { IntegrityError } from './errors.js';

const PREFIX = 'gabe1.';
const { subtle } = crypto;

export const importMaster = (bytes) => subtle.importKey('raw', bytes, 'HKDF', false, ['deriveBits']);

async function derive(master, salt, info) {
  const okm = new Uint8Array(await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, master, 76 * 8));
  return {
    key: await subtle.importKey('raw', okm.subarray(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']),
    iv: okm.slice(32, 44),
    check: okm.slice(44),
  };
}

const equal = (a, b) => {
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
};

export async function seal(master, context, plaintext) {
  const salt = random(32);
  const info = encodeList(['gabe1', ...context]);
  const { key, iv, check } = await derive(master, salt, info);
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: info }, key, plaintext));
  return PREFIX + b64(concat(salt, check, ct));
}

export async function open(master, context, box) {
  const fail = () => new IntegrityError(`Cannot decrypt ${context[0]}: wrong key, or the content was changed or moved.`);
  let raw;
  try {
    if (typeof box !== 'string' || !box.startsWith(PREFIX)) throw fail();
    raw = unb64(box.slice(PREFIX.length));
  } catch { throw fail(); }
  if (raw.length < 80) throw fail();
  const info = encodeList(['gabe1', ...context]);
  const { key, iv, check } = await derive(master, raw.slice(0, 32), info);
  if (!equal(check, raw.subarray(32, 64))) throw fail();
  try {
    return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv, additionalData: info }, key, raw.subarray(64)));
  } catch { throw fail(); }
}

// ECDSA P-256 with SHA-256, over a list of strings whose first item says what is being signed.
const EC = { name: 'ECDSA', namedCurve: 'P-256' };
const SIGN = { name: 'ECDSA', hash: 'SHA-256' };

export async function newSigner() {
  const pair = await subtle.generateKey(EC, true, ['sign', 'verify']);
  return {
    publicKey: b64(new Uint8Array(await subtle.exportKey('raw', pair.publicKey))),
    pkcs8: b64(new Uint8Array(await subtle.exportKey('pkcs8', pair.privateKey))),
  };
}
export const importSigner = (pkcs8) => subtle.importKey('pkcs8', unb64(pkcs8), EC, false, ['sign']);
export const sign = async (signer, list) => b64(new Uint8Array(await subtle.sign(SIGN, signer, encodeList(['gabe1', ...list]))));
export async function verify(publicKey, list, signature) {
  try {
    const key = await subtle.importKey('raw', unb64(publicKey), EC, false, ['verify']);
    return await subtle.verify(SIGN, key, unb64(signature), encodeList(['gabe1', ...list]));
  } catch { return false; }
}
