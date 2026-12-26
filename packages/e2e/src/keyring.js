// Who may open and write a vault. Stored in clear as vault.json, signed by the owner; holds only wrapped keys.
//
//   vault id   SHA-256 of the owner's public signing key, so a vault cannot be swapped for another one
//   member     { id, role, publicKey,
//                unlock: box(code, { vault, member, key, signer }),
//                wrap:   box(member key, epoch key),
//                escrow: box(owner key, { key, info }) }
//
// The owner keeps each member's key in escrow, so removing someone re-wraps the new epoch key for the rest without them online.
import { b64, CODE_BYTES, digest, formatCode, parseCode, random, sha256, text, unb64, utf8 } from './bytes.js';
import { IntegrityError, LockedError } from './errors.js';
import { importMaster, importSigner, newSigner, open, seal, sign, verify } from './seal.js';

const json = (bytes) => JSON.parse(text(bytes));
const wrapContext = (body, member) => ['epoch', body.vault, body.epoch, member];
const escrowContext = (body, member) => ['escrow', body.vault, member];

// A new member and the code that opens the vault as them. Codes are always random: a copy of the repo can be guessed at offline
// forever, and 160 random bits are what makes that hopeless. `info` is for the owner's eyes. Without a vault id: a new vault's owner.
export async function newMember(role, { vault, ownerKey, info } = {}) {
  const { publicKey, pkcs8 } = await newSigner();
  const identity = { vault: vault ?? b64(await sha256(unb64(publicKey))), member: b64(random(9)), key: b64(random(32)), signer: pkcs8 };
  const code = random(CODE_BYTES);
  const keys = await importKeys(identity);
  const member = {
    id: identity.member, role, publicKey,
    unlock: await seal(await importMaster(code), ['unlock', identity.member], utf8(JSON.stringify(identity))),
    escrow: await seal(ownerKey ?? keys.key, escrowContext(identity, identity.member), utf8(JSON.stringify({ key: identity.key, info }))),
  };
  return { member, keys, code: formatCode(code) };
}

// What a device keeps: keys that cannot be exported
const importKeys = async ({ vault, member, key, signer }) => ({ vault, member, key: await importMaster(unb64(key)), signer: await importSigner(signer) });

export async function unlock(body, code) {
  const bytes = parseCode(code);
  if (!bytes) throw new LockedError('That code is not complete. It has 32 letters and digits.');
  const master = await importMaster(bytes);
  for (const m of body.members) {
    let identity;
    try { identity = json(await open(master, ['unlock', m.id], m.unlock)); } catch { continue; }
    // the box is authentic (only a holder of the code can make it), so the vault it names is the one to trust
    if (identity.vault !== body.vault) throw new IntegrityError('This is not the vault your code belongs to. Someone replaced vault.json.');
    return importKeys(identity);
  }
  throw new LockedError('Wrong code, or this access was removed.');
}

export const openEscrow = async (body, m, ownerKey) => json(await open(ownerKey, escrowContext(body, m.id), m.escrow));

// Gives every member the epoch key, each under their own key
export const wrapFor = async (body, members, epochKey, ownerKey) => Promise.all(members.map(async (m) => {
  const { key } = await openEscrow(body, m, ownerKey);
  return { ...m, wrap: await seal(await importMaster(unb64(key)), wrapContext(body, m.id), epochKey) };
}));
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
  let owner, id;
  try { owner = body.members.find((m) => m.role === 'owner'); id = b64(await sha256(unb64(owner.publicKey))); } catch { throw bad('has no owner'); }
  if (id !== body.vault || !(await verify(owner.publicKey, ['keyring', envelope.body], envelope.sig))) throw bad('is not signed by the owner of this vault');
  return { body, digest: await digest(fileText) };
}
