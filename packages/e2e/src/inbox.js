// A letterbox: whoever has the public key can put something in, only the holder of the private key can read it.
// For a script that uploads bank CSVs, or for contributors behind git-as-backend-central. HPKE (RFC 9180) base mode:
// DHKEM(P-256, HKDF-SHA256), HKDF-SHA256, AES-256-GCM. Senders are not authenticated: treat what comes out as untrusted input.
import { Aes256Gcm, CipherSuite, DhkemP256HkdfSha256, HkdfSha256 } from '@hpke/core';
import { b64, concat, encodeList, pad, random, text, unb64, unpad, utf8 } from './bytes.js';
import { IntegrityError } from './errors.js';

const PREFIX = 'gabi1.';
const ENC = 65;
const suite = () => new CipherSuite({ kem: new DhkemP256HkdfSha256(), kdf: new HkdfSha256(), aead: new Aes256Gcm() });
const infoFor = (id) => encodeList(['gabe1', 'inbox', id]);
const bytes = (x) => new Uint8Array(x);

// Keep the private key inside a vault (it is a string); hand out the public one.
export async function newInbox() {
  const { kem } = suite();
  const pair = await kem.generateKeyPair();
  return {
    publicKey: b64(bytes(await kem.serializePublicKey(pair.publicKey))),
    privateKey: b64(bytes(await kem.serializePrivateKey(pair.privateKey))),
  };
}

// Returns a record { id, sealed } for any JSON value. The id is bound to the content.
export async function sealForInbox(publicKey, value, id = b64(random(12))) {
  const s = suite();
  const recipientPublicKey = await s.kem.deserializePublicKey(unb64(publicKey));
  const { enc, ct } = await s.seal({ recipientPublicKey, info: infoFor(id) }, pad(utf8(JSON.stringify(value))));
  return { id, sealed: PREFIX + b64(concat(bytes(enc), bytes(ct))) };
}

export async function openFromInbox(privateKey, { id, sealed }) {
  const s = suite();
  const recipientKey = await s.kem.deserializePrivateKey(unb64(privateKey));
  try {
    if (!sealed.startsWith(PREFIX)) throw new Error();
    const raw = unb64(sealed.slice(PREFIX.length));
    return JSON.parse(text(unpad(bytes(await s.open({ recipientKey, enc: raw.slice(0, ENC), info: infoFor(id) }, raw.slice(ENC))))));
  } catch { throw new IntegrityError(`Inbox item ${id} was not sealed for this inbox, or was changed.`); }
}

// The git-as-backend-central permission for an inbox file { id: { sealed } }: anyone with the link may add, nobody may change or remove.
export const inboxPermission = (file, maxLength = 1_000_000) => ({
  path: { kind: 'file', name: file }, itemsKey: null, identity: 'none',
  ops: [{ kind: 'addRecord', scope: 'any', fields: [{ field: 'sealed', valueType: 'string', maxLength }] }],
});
