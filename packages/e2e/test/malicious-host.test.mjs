// The host is the adversary: it (or anyone with a repo token, the relay's operator included) can write anything to the repo.
// It may break the vault. It must never read it, or make a device accept a state that no authorised writer made.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as fc from 'fast-check';
import { createVault, IntegrityError, LockedError, openVault, RollbackError } from '../src/index.js';
import { b64, digest, pad, sha256, unb64, utf8 } from '../src/bytes.js';
import { unwrapEpoch } from '../src/keyring.js';
import { importMaster, importSigner, newSigner, seal, sign } from '../src/seal.js';
import { dump, put, repo } from './helpers.mjs';

const setup = async () => {
  const r = await repo();
  const made = await createVault(await r.device());
  await put(made.vault, { 'rent.json': '{"rent":1200}', 'pay.json': '{"pay":5000}' });
  return { r, ...made, open: async (o) => openVault(await r.device(), { code: made.recoveryCode }, o) };
};
const readsAll = async (open) => dump(await open());
const data = (files) => Object.keys(files).filter((p) => p.startsWith('d/'));
const refused = (p) => assert.rejects(p, (e) => { assert.ok(e instanceof IntegrityError || e instanceof LockedError || e instanceof RollbackError, `${e.name}: ${e.message}`); return true; });

test('changing any character of any file is detected', async () => {
  const { r, open } = await setup();
  const good = r.files();
  await fc.assert(fc.asyncProperty(fc.constantFrom(...Object.keys(good)), fc.nat(), fc.constantFrom('A', 'z', '0', '"', ' '), async (path, n, c) => {
    const at = n % good[path].length;
    if (good[path][at] === c || at >= good[path].length - 1) return;
    r.restore({ ...good, [path]: good[path].slice(0, at) + c + good[path].slice(at + 1) });
    await refused(readsAll(open));
  }), { numRuns: 300 });
  r.restore(good);
  assert.equal(Object.keys(await readsAll(open)).length, 2);
});

test('deleting, swapping, duplicating or truncating files is detected', async () => {
  const { r, open } = await setup();
  const good = r.files();
  const [x, y] = data(good);
  for (const bad of [{ [x]: null }, { manifest: null }, { [x]: good[y], [y]: good[x] }, { [x]: good[y] }, { [x]: '' }, { [x]: good[x].slice(0, -20) }]) {
    r.restore(good);
    r.tamper(bad);
    await refused(readsAll(open));
  }
  r.restore(good);
  r.tamper({ 'd/ffff': good[x], 'notes.txt': 'hi' }); // additions no manifest names are not data
  assert.deepEqual(Object.keys(await readsAll(open)).sort(), ['pay.json', 'rent.json']);
});

test('one file put back to an older version is detected, even by a new device', async () => {
  const { r, vault, open } = await setup();
  const old = r.files();
  await put(vault, { 'rent.json': '{"rent":1300}' });
  const changed = data(r.files()).find((p) => r.files()[p] !== old[p]);
  r.tamper({ [changed]: old[changed] });
  await refused(readsAll(open));
});

test('the whole repo put back is detected by a device that has seen newer, also after a restart', async () => {
  const { r, vault, open } = await setup();
  let anchor;
  const old = r.files();
  const device = await open({ onAnchor: (a) => { anchor = a; } });
  await put(vault, { 'rent.json': '{"rent":1300}' });
  await device.store.fetch();
  r.restore(old);
  await assert.rejects(device.store.fetch(), /went back/);
  await assert.rejects(open({ anchor }), RollbackError);
  await assert.rejects(vault.store.fetch(), RollbackError);
  assert.equal((await open()).freshness, 'first'); // the documented limit: a new device has nothing to compare with
  await device.acceptRollback();
  assert.equal((await dump(device))['rent.json'], '{"rent":1200}');
});

test('showing two devices different histories is detected as soon as they meet', async () => {
  const { r, vault, open } = await setup();
  const b = await open();
  const base = r.files();
  await put(vault, { a: 'from a' });
  r.restore(base); // the host hides a's commit from b
  await put(b, { b: 'from b' });
  await assert.rejects(vault.store.fetch(), /not a continuation/); // same version number, different history
  await put(b, { b: 'more' });
  await assert.rejects(vault.store.fetch(), /not a continuation/); // and later versions built on it
});

test('a device far behind is told that continuity could not be checked', async () => {
  const { vault, open } = await setup();
  const { anchor } = await open();
  for (let i = 0; i < 64; i++) await put(vault, { n: String(i) });
  assert.equal((await open({ anchor })).freshness, 'verified');
  await put(vault, { n: 'x' });
  assert.equal((await open({ anchor })).freshness, 'gap');
});

test('replacing the vault with one the attacker can read is refused, for sessions and for codes', async () => {
  const { r, vault, open } = await setup();
  const session = vault.session();
  const real = JSON.parse(JSON.parse(r.files()['vault.json']).body);
  const evil = await repo();
  const { recoveryCode: evilCode } = await createVault(await evil.device());
  assert.ok(evilCode);
  r.restore(evil.files());
  await assert.rejects(openVault(await r.device(), { session }), /different vault/);
  await assert.rejects(open(), LockedError);

  // better attempt: graft the victim's real unlock boxes into the attacker's own, correctly signed keyring
  const { publicKey, pkcs8 } = await newSigner();
  const body = JSON.stringify({ ...real, vault: b64(await sha256(unb64(publicKey))), members: [{ ...real.members[0], publicKey }] });
  const signer = await importSigner(pkcs8);
  r.tamper({ 'vault.json': JSON.stringify({ body, sig: await sign(signer, ['keyring', body]) }) });
  await assert.rejects(open(), /not the vault your secret belongs to/);

  // or keep the real vault id and put the attacker's own key in the owner's place
  const takeover = JSON.stringify({ ...real, members: [{ ...real.members[0], publicKey }] });
  r.tamper({ 'vault.json': JSON.stringify({ body: takeover, sig: await sign(signer, ['keyring', takeover]) }) });
  await assert.rejects(open(), /not signed by the owner/);
  await assert.rejects(openVault(await r.device(), { session }), /not signed by the owner/);
});

test('adding a member, or promoting a reader, without the owner is refused', async () => {
  const { r, vault, open } = await setup();
  await vault.invite({ role: 'reader' });
  const { body, sig } = JSON.parse(r.files()['vault.json']);
  for (const edit of [(b) => b.members.push({ ...b.members[0], id: 'evil' }), (b) => { b.members[1].role = 'writer'; }, (b) => b.members.pop()]) {
    const b = JSON.parse(body);
    edit(b);
    r.tamper({ 'vault.json': JSON.stringify({ body: JSON.stringify(b), sig }) });
    await assert.rejects(open(), /not signed by the owner/);
  }
});

test('an old vault.json with the current manifest is refused (a removed member cannot be put back)', async () => {
  const { r, vault, open } = await setup();
  const old = r.files()['vault.json'];
  await vault.invite({ role: 'reader' });
  r.tamper({ 'vault.json': old });
  await assert.rejects(open(), /does not belong to this vault.json/);
});

test('a reader who also controls the host still cannot write: the manifest needs a writer\'s signature', async () => {
  const { r, vault, open } = await setup();
  const invited = await vault.invite({ role: 'reader' });
  const reader = await openVault(await r.device(), { code: invited.code });
  const s = reader.session();
  const body = JSON.parse(JSON.parse(r.files()['vault.json']).body);
  const owner = body.members.find((m) => m.role === 'owner').id;
  // everything a reader has: the epoch key, so a perfectly good box, and a signing key of their own
  const master = await importMaster((await unwrapEpoch(body, s)).epochKey);
  const forged = JSON.stringify({ v: 1, seq: 99, chain: [], keyring: await digest(r.files()['vault.json']), files: {} });
  for (const [by, why] of [[s.member, /a member who may write/], [owner, /wrong signature/]]) {
    const context = ['manifest', body.vault, body.epoch, by];
    const box = await seal(master, context, pad(utf8(forged)));
    r.tamper({ manifest: JSON.stringify({ by, box, sig: await sign(s.signer, [...context, box]) }) });
    await assert.rejects(open(), why);
  }
});

test('hostile passphrase settings are refused before any work is done', async () => {
  const r = await repo();
  await createVault(await r.device(), { passphrase: 'correct horse battery' });
  // the owner's signature protects them; an attacker's own keyring reaches the bounds check instead
  const { publicKey, pkcs8 } = await newSigner();
  const signer = await importSigner(pkcs8);
  const body = JSON.stringify({ v: 1, vault: b64(await sha256(unb64(publicKey))), epoch: 1, members: [{ id: 'x', role: 'owner', publicKey }], unlock: [{ id: 'u', kind: 'passphrase', kdf: { m: 4e9, t: 1e9, p: 1, salt: 'AAAA' }, box: 'gabe1.' }] });
  r.tamper({ 'vault.json': JSON.stringify({ body, sig: await sign(signer, ['keyring', body]) }) });
  await assert.rejects(openVault(await r.device(), { passphrase: 'correct horse battery' }), /out of range/);
});

test('nothing readable reaches the host: no content, names, commit messages, keys, and sizes are rounded', async () => {
  const r = await repo();
  const sent = [];
  const inner = await r.device();
  const spy = { ...inner, commit: (rev, changes, message) => { sent.push(JSON.stringify(changes), message); return inner.commit(rev, changes, message); } };
  const passphrase = 'canary passphrase 123';
  const { vault, recoveryCode } = await createVault(spy, { passphrase });
  await vault.store.commit((await vault.store.fetch()).revision, { 'canary-name.json': 'canary-content' }, 'canary-message');
  const invite = await vault.invite({ name: 'canary-person' });
  await vault.rotate();
  const all = sent.join('\n') + JSON.stringify(r.server.files());
  for (const secret of ['canary', recoveryCode, recoveryCode.replaceAll('-', ''), invite.code]) {
    assert.ok(!all.includes(secret), secret);
    for (const shift of [0, 1, 2]) assert.ok(!all.includes(b64(utf8(secret).subarray(shift, shift + 3 * Math.floor((secret.length - shift) / 3)))), `${secret} in base64`);
  }
  const sizes = new Set();
  for (let n = 0; n < 200; n += 7) { await put(vault, { s: 'x'.repeat(n) }); sizes.add(Math.max(...data(r.files()).map((p) => r.files()[p].length))); }
  assert.equal(sizes.size, 1);
});
