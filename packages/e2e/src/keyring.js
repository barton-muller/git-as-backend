// Who may open and write a vault. Stored in clear as vault.json, signed by the owner; holds only wrapped keys.
//
//   vault id   SHA-256 of the owner's public signing key, so a vault cannot be swapped for another one
//   member     { id, role, publicKey, wrap: box(member key, epoch key), escrow: box(owner key, { key, name }) }
//   unlock     { id, kind, box: box(code | raw secret, { vault, member, key, signer }) }
//
// The owner keeps each member's key in escrow, so removing someone re-wraps the new epoch key for the rest without them online.
import { b64, CODE_BYTES, digest, formatCode, parseCode, random, sha256, text, unb64, utf8 } from './bytes.js';
import { IntegrityError, LockedError, NotAllowed } from './errors.js';
import { importMaster, importSigner, newSigner, open, seal, sign, verify } from './seal.js';

export const ROLES = ['owner', 'writer', 'reader'];

const newId = () => b64(random(9));
const json = (bytes) => JSON.parse(text(bytes));

// { code } | { raw }: raw is 32 high-entropy bytes, such as a passkey's PRF output. There are no chosen passphrases on purpose: the
// repo and its history can be guessed at offline forever, and 160 random bits are the only thing that makes that hopeless.
export function parseSecret({ code, raw }) {
  if (code !== undefined) {
    const bytes = parseCode(code);
    if (!bytes) throw new LockedError('That code is not complete. It has 32 letters and digits.');
    return { kind: 'code', bytes };
  }
  if (raw instanceof Uint8Array && raw.length >= 32) return { kind: 'raw', bytes: raw };
  throw new NotAllowed('Give a code, or at least 32 raw bytes.');
}

export async function newUnlock(secret, identity) {
  const id = newId();
  return { id, kind: secret.kind, box: await seal(await importMaster(secret.bytes), ['unlock', id, secret.kind], utf8(JSON.stringify(identity))) };
}

export async function unlockIdentity(body, secret) {
  for (const u of body.unlock.filter((x) => x.kind === secret.kind)) {
    let identity;
    const key = await importMaster(secret.bytes);
    try { identity = json(await open(key, ['unlock', u.id, u.kind], u.box)); } catch { continue; }
    // the box is authentic (only a holder of the secret can make it), so the vault it names is the one to trust
    if (identity.vault !== body.vault) throw new IntegrityError('This is not the vault your secret belongs to. Someone replaced vault.json.');
    return identity;
  }
  throw new LockedError('Wrong code, or this access was removed.');
}

export const newCode = () => formatCode(random(CODE_BYTES));

// A member's private side: `raw` form goes into unlock boxes, `keys` form (non-extractable) is what a session keeps.
export async function newIdentity(vault) {
  const signer = await newSigner();
  const identity = { vault: vault ?? b64(await sha256(unb64(signer.publicKey))), member: newId(), key: b64(random(32)), signer: signer.pkcs8 };
  return { identity, publicKey: signer.publicKey };
}
export const identityKeys = async ({ vault, member, key, signer }) => ({ vault, member, key: await importMaster(unb64(key)), signer: await importSigner(signer) });

const wrapContext = (body, member) => ['epoch', body.vault, body.epoch, member];
const escrowContext = (vault, member) => ['escrow', vault, member];

export async function newMember({ identity, publicKey, role, name = '' }, ownerKey) {
  return { id: identity.member, role, publicKey, escrow: await seal(ownerKey, escrowContext(identity.vault, identity.member), utf8(JSON.stringify({ key: identity.key, name }))) };
}
export const openEscrow = async (body, m, ownerKey) => json(await open(ownerKey, escrowContext(body.vault, m.id), m.escrow));

export const wrapFor = async (body, member, memberKey, epochKey) => seal(await importMaster(unb64(memberKey)), wrapContext(body, member), epochKey);

// Wraps an epoch key for every member. Returns the new body; the caller signs it.
export async function wrapEpoch(body, epoch, epochKey, ownerKey) {
  const next = { ...body, epoch };
  next.members = await Promise.all(body.members.map(async (m) => {
    const { key } = await openEscrow(body, m, ownerKey);
    return { ...m, wrap: await wrapFor(next, m.id, key, epochKey) };
  }));
  return next;
}
export async function unwrapEpoch(body, keys) {
  const me = body.members.find((m) => m.id === keys.member);
  if (!me) throw new LockedError('Your access to this vault was removed.');
  return { role: me.role, epochKey: await open(keys.key, wrapContext(body, me.id), me.wrap) };
}

export async function signKeyring(body, signer) {
  const s = JSON.stringify(body);
  return `${JSON.stringify({ body: s, sig: await sign(signer, ['keyring', s]) })}\n`;
}

// Checks the signature and that the vault id belongs to the key that signed. Pinning the id is the caller's job.
export async function parseKeyring(fileText) {
  const bad = (why) => new IntegrityError(`vault.json ${why}.`);
  let body, envelope;
  try { envelope = JSON.parse(fileText); body = JSON.parse(envelope.body); } catch { throw bad('is not readable'); }
  if (body?.v !== 1) throw bad('is from a version this app does not know');
  if (!Array.isArray(body.members) || !Array.isArray(body.unlock) || !Number.isSafeInteger(body.epoch)) throw bad('is incomplete');
  const owner = body.members.find((m) => m.role === 'owner');
  let id;
  try { id = b64(await sha256(unb64(owner.publicKey))); } catch { throw bad('has no owner'); }
  if (id !== body.vault || !(await verify(owner.publicKey, ['keyring', envelope.body], envelope.sig))) throw bad('is not signed by the owner of this vault');
  return { body, digest: await digest(fileText) };
}
