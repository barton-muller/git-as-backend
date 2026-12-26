// A vault: a folder of a git-as-backend store in which everything is encrypted, names included. Format: docs/SPEC.md.
//
//   vault.json   who may open it (keyring.js), signed by the owner
//   manifest     signed by the writer: { seq, chain, keyring digest, files: { path: { name, sha } } }, encrypted
//   d/<random>   one encrypted, padded file each
//
// `vault.store` is an ordinary git-as-backend store of plaintext, so syncFiles() and its merge rules work unchanged.
import { Conflict } from 'git-as-backend/store';
import { concat, digest, encodeList, hex, pad, random, text, unpad, utf8 } from './bytes.js';
import { IntegrityError, NotAllowed, RollbackError } from './errors.js';
import { newMember, openEscrow, parseKeyring, signKeyring, unlock, unwrapEpoch, wrapFor } from './keyring.js';
import { importMaster, open, seal, sign, verify } from './seal.js';

const KEYRING = 'vault.json';
const MANIFEST = 'manifest';
const DATA = 'd/';
const CHAIN = 64;
const MESSAGE = 'Update'; // commit messages are not encrypted, so the caller's never reach the repo

// The path travels inside the box, next to the text: u32 length | path | text, padded.
const packFile = (path, body) => pad(concat(encodeList([path]), utf8(body)));
function unpackFile(bytes) {
  const raw = unpad(bytes);
  const n = new DataView(raw.buffer, raw.byteOffset).getUint32(0);
  return { path: text(raw.subarray(4, 4 + n)), body: text(raw.subarray(4 + n)) };
}

async function retry(run) {
  for (let left = 2; ; left--) {
    try { return await run(); } catch (e) { if (!(e instanceof Conflict) || !left) throw e; }
  }
}

// `history`: the manifest digests of the last versions, this one last
function checkFresh(anchor, seq, history) {
  const newer = seq - anchor.seq;
  if (newer < 0) throw new RollbackError(`The repo went back from version ${anchor.seq}, which this device has seen, to ${seq}.`);
  if (newer < history.length && history.at(-1 - newer) !== anchor.fingerprint) throw new RollbackError(`The repo's history is not a continuation of version ${anchor.seq}, which this device has seen.`);
}

function makeVault(inner, keys, { anchors } = {}) {
  let state = null; // the last verified state of the repo
  let anchor; // the newest version this device has seen
  let role;

  const setAnchor = async (seq, fingerprint) => {
    if (anchor?.seq === seq) return;
    anchor = { seq, fingerprint };
    await anchors?.set(keys.vault, anchor);
  };

  const load = () => retry(async () => {
    const { revision, files: ids } = await inner.fetch();
    if (state?.revision === revision) return state;
    for (const f of [KEYRING, MANIFEST]) if (!ids[f]) throw new IntegrityError(`${f} is missing from the vault.`);

    const { body, digest: keyring } = await parseKeyring(await inner.read(ids[KEYRING]));
    if (body.vault !== keys.vault) throw new IntegrityError('This is a different vault from the one this device opened before.');
    const access = await unwrapEpoch(body, keys);
    const master = await importMaster(access.epochKey);

    const manifestText = await inner.read(ids[MANIFEST]);
    const bad = (why) => new IntegrityError(`The manifest ${why}.`);
    let envelope;
    try { envelope = JSON.parse(manifestText); } catch { throw bad('is not readable'); }
    const { by, box, sig } = envelope;
    const author = body.members.find((m) => m.id === by);
    if (!author || author.role === 'reader') throw bad('was not written by a member who may write');
    const context = ['manifest', body.vault, body.epoch, by];
    if (!(await verify(author.publicKey, [...context, box], sig))) throw bad('has a wrong signature');
    const manifest = JSON.parse(text(unpad(await open(master, context, box))));
    if (manifest.keyring !== keyring) throw bad('does not belong to this vault.json');

    const fingerprint = await digest(manifestText);
    const history = [...manifest.chain, fingerprint];
    anchor ??= await anchors?.get(keys.vault);
    if (anchor) checkFresh(anchor, manifest.seq, history);
    const files = new Map(Object.entries(manifest.files));
    for (const [path, { name }] of files) if (!ids[DATA + name]) throw new IntegrityError(`The file for ${path} is missing from the repo.`);
    role = access.role;
    state = { revision, ids, body, keyring, epochKey: access.epochKey, master, seq: manifest.seq, history, files };
    await setAnchor(manifest.seq, fingerprint);
    return state;
  });

  async function readFile(s, path) {
    const { name, sha } = s.files.get(path);
    const box = await inner.read(s.ids[DATA + name]);
    if ((await digest(box)) !== sha) throw new IntegrityError(`The content of ${path} is not what was written.`);
    const file = unpackFile(await open(s.master, ['file', s.body.vault, s.body.epoch, name], box));
    if (file.path !== path) throw new IntegrityError(`The content of ${path} belongs to another file.`);
    return file.body;
  }

  // One commit on top of `s`: first the drops, then the puts, a new manifest and, when `body` is another one, the keyring.
  async function write(s, { puts = [], drops = [], body = s.body, master = s.master }) {
    const changes = {};
    const files = new Map(s.files);
    for (const path of drops) { changes[DATA + files.get(path).name] = null; files.delete(path); }
    await Promise.all(puts.map(async ([path, plain]) => {
      const name = files.get(path)?.name ?? hex(random(16));
      const box = await seal(master, ['file', body.vault, body.epoch, name], packFile(path, plain));
      changes[DATA + name] = box;
      files.set(path, { name, sha: await digest(box) });
    }));
    if (body !== s.body) changes[KEYRING] = await signKeyring(body, keys.signer);

    const seq = s.seq + 1;
    const context = ['manifest', body.vault, body.epoch, keys.member];
    const manifest = { v: 1, seq, chain: s.history.slice(-CHAIN), keyring: body === s.body ? s.keyring : await digest(changes[KEYRING]), files: Object.fromEntries(files) };
    const box = await seal(master, context, pad(utf8(JSON.stringify(manifest))));
    changes[MANIFEST] = `${JSON.stringify({ by: keys.member, box, sig: await sign(keys.signer, [...context, box]) })}\n`;

    const revision = await inner.commit(s.revision, changes, MESSAGE);
    await setAnchor(seq, await digest(changes[MANIFEST]));
    return revision;
  }

  // A file's id: its path and the digest of its box, which is new with every write
  const id = (path, { sha }) => JSON.stringify([path, sha]);
  const store = {
    ...inner,
    prime() {}, // commit() checks its own state
    idOf: undefined, // it is asked by text alone, which does not say which file
    async fetch() {
      const { revision, files } = await load();
      return { revision, files: Object.fromEntries([...files].map(([path, f]) => [path, id(path, f)])) };
    },
    async read(wanted) {
      const [path] = JSON.parse(wanted);
      const f = state.files.get(path);
      if (!f || id(path, f) !== wanted) throw new Conflict(); // changed since: fetch again
      return readFile(state, path);
    },
    async commit(expected, changes) {
      const s = await load();
      if (s.revision !== expected) throw new Conflict();
      if (role === 'reader') throw new NotAllowed('This access can read the vault but not change it.');
      const puts = Object.entries(changes).filter(([, body]) => body !== null);
      const drops = Object.keys(changes).filter((path) => changes[path] === null && s.files.has(path));
      return puts.length || drops.length ? write(s, { puts, drops }) : expected;
    },
  };

  const asOwner = (run) => retry(async () => {
    const s = await load();
    if (role !== 'owner') throw new NotAllowed('Only the owner of the vault can do this.');
    return run(s);
  });

  const vault = {
    store,
    get role() { return role; },
    // Keys that cannot be exported, to keep in IndexedDB: openVault(store, { session })
    session: keys,
    // The people invited: [{ id, role, info }]
    members: () => asOwner(({ body }) => Promise.all(body.members.filter((m) => m.role !== 'owner').map(async (m) => ({ id: m.id, role: m.role, info: (await openEscrow(body, m, keys.key)).info })))),
    // -> their code. Send it over a channel you trust, never through the relay. `info` (any JSON) is for members(), encrypted.
    invite: (role, info) => asOwner(async (s) => {
      if (role !== 'writer' && role !== 'reader') throw new NotAllowed('Invite a writer or a reader.');
      const { member, code } = await newMember(role, { vault: keys.vault, ownerKey: keys.key, info });
      await write(s, { body: { ...s.body, members: [...s.body.members, ...await wrapFor(s.body, [member], s.epochKey, keys.key)] } });
      return code;
    }),
    // Removes a member, changes the key and encrypts everything again. They keep what they could read, the repo's history included.
    revoke: (member) => asOwner(async (s) => {
      if (member === keys.member) throw new NotAllowed('The owner cannot be removed.');
      const members = s.body.members.filter((m) => m.id !== member);
      if (members.length === s.body.members.length) return;
      const drops = [...s.files.keys()];
      const puts = await Promise.all(drops.map(async (path) => [path, await readFile(s, path)]));
      const epochKey = random(32);
      const body = { ...s.body, epoch: s.body.epoch + 1 };
      body.members = await wrapFor(body, members, epochKey, keys.key);
      await write(s, { puts, drops, body, master: await importMaster(epochKey) });
    }),
  };
  return { vault, load, write };
}

// Turns an empty folder into a vault. Returns { vault, recoveryCode }; the code is shown once and cannot be recovered.
export async function createVault(inner, options) {
  const { revision, files } = await inner.fetch();
  if (files[KEYRING]) throw new NotAllowed('There is already a vault here. Open it with its recovery code.');
  const readable = Object.keys(files).filter((p) => p !== 'README.md'); // a repo needs a first commit, usually this
  if (readable.length) throw new NotAllowed(`This folder has unencrypted files (${readable.slice(0, 3).join(', ')}). They stay in the repo's history even if deleted. Use a new repo.`);

  const { member, keys, code } = await newMember('owner');
  const epochKey = random(32);
  const body = { v: 1, vault: keys.vault, epoch: 1 };
  body.members = await wrapFor(body, [member], epochKey, keys.key);
  const { vault, load, write } = makeVault(inner, keys, options);
  await write({ revision, files: new Map(), seq: 0, history: [] }, { body, master: await importMaster(epochKey) });
  await load();
  return { vault, recoveryCode: code };
}

// Opens a vault with { code } or { session }. `anchors` keeps the newest version this device has seen, per vault id: it is what
// detects a repo that was put back to an older state. After restoring one on purpose, delete the anchor.
export async function openVault(inner, { code, session }, options) {
  const keys = session ?? await retry(async () => {
    const { files } = await inner.fetch();
    if (!files[KEYRING]) throw new NotAllowed('There is no vault here.');
    return unlock((await parseKeyring(await inner.read(files[KEYRING]))).body, code);
  });
  const { vault, load } = makeVault(inner, keys, options);
  await load();
  return vault;
}
