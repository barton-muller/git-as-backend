// A vault: a folder of a git-as-backend store in which everything is encrypted, names included. Format: docs/SPEC.md.
//
//   vault.json   who may open it (keyring.js), signed by the owner
//   manifest     signed by the writer: { seq, chain, keyring digest, files: { path: { name, sha } } }, encrypted
//   d/<random>   one encrypted, padded file each
//
// `vault.store` is an ordinary git-as-backend store of plaintext, so syncFiles() and its merge rules work unchanged.
import { Conflict } from 'git-as-backend/store';
import { concat, digest, encodeList, gitBlobId, hex, pad, random, text, unpad, utf8 } from './bytes.js';
import { IntegrityError, NotAllowed, RollbackError } from './errors.js';
import {
  identityKeys, newCode, newIdentity, newMember, newUnlock, openEscrow, parseKeyring, parseSecret, ROLES, signKeyring, unlockIdentity, unwrapEpoch, wrapEpoch, wrapFor,
} from './keyring.js';
import { importMaster, open, seal, sign, verify } from './seal.js';

const KEYRING = 'vault.json';
const MANIFEST = 'manifest';
const DATA = 'd/';
const CHAIN = 64;
const MESSAGE = 'Update'; // commit messages are not encrypted, so the caller's never reach the repo

const json = (bytes) => JSON.parse(text(bytes));
const joinId = (...parts) => JSON.stringify(parts);

// The path travels inside the box, next to the text: u32 length | path | text, padded.
const packFile = (path, body) => pad(concat(encodeList([path]), utf8(body)));
function unpackFile(bytes) {
  const raw = unpad(bytes);
  const n = new DataView(raw.buffer, raw.byteOffset).getUint32(0);
  return { path: text(raw.subarray(4, 4 + n)), body: text(raw.subarray(4 + n)) };
}

async function retry(run, attempts = 3) {
  for (let i = 1; ; i++) {
    try { return await run(); } catch (e) { if (!(e instanceof Conflict) || i === attempts) throw e; }
  }
}

function checkFresh(anchor, seq, fingerprint, chain) {
  if (!anchor) return 'first';
  const gap = seq - anchor.seq;
  if (gap < 0) throw new RollbackError(`The repo went back from version ${anchor.seq} to ${seq}. Restore it, or call acceptRollback() if that was you.`);
  if (gap > chain.length) return 'gap';
  if ((gap === 0 ? fingerprint : chain[chain.length - gap]) !== anchor.fingerprint) {
    throw new RollbackError(`The repo's history is not a continuation of version ${anchor.seq}, which this device has seen.`);
  }
  return 'verified';
}

function makeVault(inner, keys, { anchor = null, onAnchor = () => {} } = {}) {
  const epochKeys = new Map();
  let state = null; // the last verified (or written) state of the repo
  let written = new Map(); // text -> ids of the last commit, for idOf

  const setAnchor = async (next) => {
    if (anchor?.seq === next.seq && anchor.fingerprint === next.fingerprint) return;
    anchor = next;
    await onAnchor(next);
  };

  async function load() {
    const snap = await inner.fetch();
    if (state && state.revision === snap.revision) return state;
    const keyringId = snap.files[KEYRING];
    const manifestId = snap.files[MANIFEST];
    if (!keyringId || !manifestId) throw new IntegrityError(`${keyringId ? MANIFEST : KEYRING} is missing from the vault.`);

    const keyring = state?.keyringId === keyringId ? state.keyring : await parseKeyring(await inner.read(keyringId));
    const { body } = keyring;
    if (body.vault !== keys.vault) throw new IntegrityError('This is a different vault from the one this device opened before.');
    const { role, epochKey } = await unwrapEpoch(body, keys);
    const master = await importMaster(epochKey);

    const manifestText = await inner.read(manifestId);
    const bad = (why) => new IntegrityError(`The manifest ${why}.`);
    let envelope;
    try { envelope = JSON.parse(manifestText); } catch { throw bad('is not readable'); }
    const { by, box, sig } = envelope;
    const author = body.members.find((m) => m.id === by);
    if (!author || author.role === 'reader') throw bad('was not written by a member who may write');
    if (!(await verify(author.publicKey, ['manifest', body.vault, body.epoch, by, box], sig))) throw bad('has a wrong signature');
    const manifest = json(unpad(await open(master, ['manifest', body.vault, body.epoch, by], box)));
    if (manifest.keyring !== keyring.digest) throw bad('does not belong to this vault.json');

    const fingerprint = await digest(manifestText);
    const freshness = checkFresh(anchor, manifest.seq, fingerprint, manifest.chain);
    const files = new Map(Object.entries(manifest.files));
    const blobs = {};
    for (const [path, f] of files) {
      blobs[f.name] = snap.files[DATA + f.name];
      if (!blobs[f.name]) throw new IntegrityError(`The file for ${path} is missing from the repo.`);
    }
    epochKeys.set(body.epoch, master);
    state = { revision: snap.revision, keyringId, keyring, role, master, seq: manifest.seq, fingerprint, chain: manifest.chain, files, blobs, freshness };
    await setAnchor({ seq: manifest.seq, fingerprint });
    return state;
  }

  async function at(expected) {
    const s = state?.revision === expected ? state : await load();
    if (s.revision !== expected) throw new Conflict();
    return s;
  }

  const fileContext = (epoch, name) => ['file', keys.vault, epoch, name];
  const fileId = (s, path) => {
    const { name, sha } = s.files.get(path);
    return joinId(path, s.blobs[name], sha, name, s.keyring.body.epoch);
  };

  async function readFile(id) {
    const [path, blob, sha, name, epoch] = JSON.parse(id);
    const master = epochKeys.get(epoch) ?? (await load(), epochKeys.get(epoch));
    if (!master) throw new Conflict(); // read from before a key change: fetch again
    const box = await inner.read(blob);
    if (typeof box !== 'string' || (await digest(box)) !== sha) throw new IntegrityError(`The content of ${path} is not what was written.`);
    const file = unpackFile(await open(master, fileContext(epoch, name), box));
    if (file.path !== path) throw new IntegrityError(`The content of ${path} belongs to another file.`);
    return file.body;
  }

  // Writes one new state: sealed files, manifest and, when it changed, the keyring, in one commit.
  async function write(s, { puts = new Map(), drops = [], body = s?.keyring.body, master = s?.master, fresh = false, expected = s?.revision }) {
    const changes = {};
    const files = new Map(fresh ? [] : s?.files);
    const blobs = fresh ? {} : { ...s?.blobs };
    const forget = (name) => { changes[DATA + name] = null; delete blobs[name]; };
    if (fresh && s) for (const { name } of s.files.values()) forget(name);
    for (const path of drops) { forget(files.get(path).name); files.delete(path); }
    await Promise.all([...puts].map(async ([path, plain]) => {
      const name = files.get(path)?.name ?? hex(random(16));
      const box = await seal(master, fileContext(body.epoch, name), packFile(path, plain));
      changes[DATA + name] = box;
      blobs[name] = await gitBlobId(box);
      files.set(path, { name, sha: await digest(box) });
    }));

    const seq = (s?.seq ?? 0) + 1;
    const chain = s ? [...s.chain, s.fingerprint].slice(-CHAIN) : [];
    const keyringText = body === s?.keyring.body ? null : await signKeyring(body, keys.signer);
    const keyring = keyringText ? { body, digest: await digest(keyringText) } : s.keyring;
    if (keyringText) changes[KEYRING] = keyringText;
    const by = keys.member;
    const plain = JSON.stringify({ v: 1, seq, chain, keyring: keyring.digest, files: Object.fromEntries(files) });
    const box = await seal(master, ['manifest', body.vault, body.epoch, by], pad(utf8(plain)));
    changes[MANIFEST] = `${JSON.stringify({ by, box, sig: await sign(keys.signer, ['manifest', body.vault, body.epoch, by, box]) })}\n`;

    const revision = await inner.commit(expected, changes, MESSAGE);
    const fingerprint = await digest(changes[MANIFEST]);
    const role = body.members.find((m) => m.id === by).role;
    epochKeys.set(body.epoch, master);
    state = {
      revision, keyringId: keyringText ? await gitBlobId(keyringText) : s.keyringId, keyring, role, master, seq, fingerprint, chain, files, blobs, freshness: s?.freshness ?? 'verified',
    };
    await setAnchor({ seq, fingerprint });
    return revision;
  }

  const store = {
    host: inner.host,
    label: inner.label,
    branch: inner.branch,
    folder: inner.folder,
    capabilities: inner.capabilities,
    async repoInfo() {
      const info = await inner.repoInfo();
      return (state ?? await load()).role === 'reader' ? { ...info, canWrite: false } : info;
    },
    ensureBranch: (o) => inner.ensureBranch(o),
    async fetch() {
      const s = await retry(load);
      return { revision: s.revision, files: Object.fromEntries([...s.files.keys()].map((p) => [p, fileId(s, p)])) };
    },
    read: readFile,
    async commit(expected, changes) {
      const s = await at(expected);
      if (s.role === 'reader') throw new NotAllowed('This access can read the vault but not change it.');
      const puts = new Map();
      const drops = [];
      for (const [path, body] of Object.entries(changes)) {
        if (body !== null) puts.set(path, body);
        else if (s.files.has(path)) drops.push(path);
      }
      if (!puts.size && !drops.length) return expected;
      const revision = await write(s, { puts, drops });
      written = new Map();
      for (const [path, body] of puts) written.set(body, [...(written.get(body) ?? []), fileId(state, path)]);
      return revision;
    },
    // syncFiles asks for the id of a text without its path. Known when one file of the last commit has it; otherwise undefined,
    // which costs syncFiles one extra read next time.
    async idOf(body) {
      const ids = written.get(body);
      return ids?.length === 1 ? ids[0] : undefined;
    },
    ...(inner.head ? { head: () => inner.head(), prime() {} } : {}), // commit() checks its own state, so there is nothing to prime
  };

  const ownerOnly = (s) => { if (s.role !== 'owner') throw new NotAllowed('Only the owner of the vault can do this.'); };

  // New epoch key for `body`'s members, every file encrypted again under it, all in one commit.
  async function rekey(s, body) {
    const plain = new Map(await Promise.all([...s.files.keys()].map(async (p) => [p, await readFile(fileId(s, p))])));
    const epochKey = random(32);
    const next = await wrapEpoch(body, body.epoch + 1, epochKey, keys.key);
    await write(s, { puts: plain, body: next, master: await importMaster(epochKey), fresh: true });
  }

  const api = {
    store,
    get id() { return keys.vault; },
    get role() { return state.role; },
    // { seq, fingerprint } of the newest state seen. Keep it (onAnchor) and give it back to openVault: it is what detects a rollback.
    get anchor() { return anchor; },
    // 'verified' | 'first' (nothing to compare with) | 'gap' (newer than the last state seen by more versions than are recorded)
    get freshness() { return state.freshness; },
    // Non-extractable keys to keep in IndexedDB, so this device does not ask again. openVault(store, { session }).
    session: () => ({ ...keys }),

    async members() {
      const { keyring: { body }, role } = await retry(load);
      return Promise.all(body.members.map(async (m) => ({ id: m.id, role: m.role, ...(role === 'owner' ? { name: (await openEscrow(body, m, keys.key)).name } : {}) })));
    },
    // Access for someone else: a new code, or a passphrase you agreed on. Send it over a channel you trust, never through the relay.
    async invite({ role = 'reader', name = '', passphrase } = {}) {
      if (!ROLES.includes(role) || role === 'owner') throw new NotAllowed('Invite a writer or a reader.');
      return retry(async () => {
        const s = await load();
        ownerOnly(s);
        const code = passphrase === undefined ? newCode() : undefined;
        const { identity, publicKey } = await newIdentity(keys.vault);
        const member = await newMember({ identity, publicKey, role, name }, keys.key);
        const { body } = s.keyring;
        const { epochKey } = await unwrapEpoch(body, keys);
        member.wrap = await wrapFor(body, member.id, identity.key, epochKey);
        const unlock = await newUnlock(parseSecret({ code, passphrase }), identity);
        await write(s, { body: { ...body, members: [...body.members, member], unlock: [...body.unlock, { ...unlock, member: member.id }] } });
        return { ...(code ? { code } : {}), member: member.id, anchor };
      });
    },
    // Removes a member and changes the key. They keep whatever they could already read, including the repo's history up to now.
    revoke: (member) => retry(async () => {
      const s = await load();
      ownerOnly(s);
      if (member === keys.member) throw new NotAllowed('The owner cannot be removed.');
      const { body } = s.keyring;
      if (!body.members.some((m) => m.id === member)) return false;
      await rekey(s, { ...body, members: body.members.filter((m) => m.id !== member), unlock: body.unlock.filter((u) => u.member !== member) });
      return true;
    }),
    rotate: () => retry(async () => { const s = await load(); ownerOnly(s); await rekey(s, s.keyring.body); }),
    // One more way for the owner to open the vault. Needs an existing secret: a session's keys cannot be exported, on purpose.
    addUnlock: (current, secret) => retry(async () => {
      const s = await load();
      ownerOnly(s);
      const { body } = s.keyring;
      const identity = await unlockIdentity(body, parseSecret(current));
      if (identity.member !== keys.member) throw new NotAllowed('That secret is not the owner\'s.');
      await write(s, { body: { ...body, unlock: [...body.unlock, { ...await newUnlock(parseSecret(secret), identity), member: identity.member }] } });
    }),
    // After you restored an older version on purpose: trust what the repo holds now.
    async acceptRollback() { anchor = null; state = null; await retry(load); },
  };
  return { api, load: () => retry(load), write };
}

// Turns an empty folder into a vault. Returns { vault, recoveryCode }; the code is shown once and cannot be recovered.
export async function createVault(inner, { passphrase, raw, onAnchor, allowExistingFiles = false } = {}) {
  const snap = await inner.fetch();
  const existing = Object.keys(snap.files);
  if (existing.includes(KEYRING) || existing.includes(MANIFEST)) throw new NotAllowed('There is already a vault here. Open it instead.');
  const readable = existing.filter((p) => p !== 'README.md'); // a repo of its own needs a first commit, usually this
  if (readable.length && !allowExistingFiles) {
    throw new NotAllowed(`This folder has unencrypted files (${readable.slice(0, 3).join(', ')}). They stay in the repo's history even if deleted. Use a new repo, or pass allowExistingFiles.`);
  }
  const { identity, publicKey } = await newIdentity();
  const keys = await identityKeys(identity);
  const recoveryCode = newCode();
  const secrets = [{ code: recoveryCode }, ...(passphrase !== undefined ? [{ passphrase }] : []), ...(raw !== undefined ? [{ raw }] : [])];
  const unlock = await Promise.all(secrets.map(async (s) => ({ ...await newUnlock(parseSecret(s), identity), member: identity.member })));
  const epochKey = random(32);
  const members = [await newMember({ identity, publicKey, role: 'owner' }, keys.key)];
  const body = await wrapEpoch({ v: 1, vault: identity.vault, epoch: 0, members, unlock }, 1, epochKey, keys.key);

  const { api, write } = makeVault(inner, keys, { onAnchor });
  await write(null, { body, master: await importMaster(epochKey), expected: snap.revision });
  return { vault: api, recoveryCode };
}

// Opens a vault with { code }, { passphrase }, { raw } or { session }. Pass the `anchor` this device kept, and onAnchor to keep new ones.
export async function openVault(inner, secret, options) {
  let keys = secret.session;
  if (!keys) {
    const parsed = parseSecret(secret);
    keys = await retry(async () => {
      const snap = await inner.fetch();
      if (!snap.files[KEYRING]) throw new NotAllowed('There is no vault here.');
      const { body } = await parseKeyring(await inner.read(snap.files[KEYRING]));
      return identityKeys(await unlockIdentity(body, parsed));
    });
  }
  const { api, load } = makeVault(inner, keys, options);
  await load();
  return api;
}
