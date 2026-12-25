// What the vault does when everyone behaves.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { syncFiles } from 'git-as-backend/merge';
import { Conflict } from 'git-as-backend/store';
import { createVault, LockedError, NotAllowed, openVault } from '../src/index.js';
import { dump, HOSTS, put, repo } from './helpers.mjs';

for (const host of HOSTS) {
  test(`${host}: create, write, open on another device, update, delete`, async () => {
    const r = await repo(host);
    const { vault, recoveryCode } = await createVault(await r.device());
    await put(vault, { 'accounts/ü nicode.json': '{"rent":1200}', 'empty.txt': '', 'b.csv': 'a,b\r\n1,2\r\n' });
    const other = await openVault(await r.device(), { code: recoveryCode.toLowerCase().replaceAll('-', ' ') });
    assert.deepEqual(await dump(other), { 'accounts/ü nicode.json': '{"rent":1200}', 'empty.txt': '', 'b.csv': 'a,b\r\n1,2\r\n' });
    await put(other, { 'empty.txt': null, 'b.csv': 'new', 'not-there': null });
    assert.deepEqual(await dump(vault), { 'accounts/ü nicode.json': '{"rent":1200}', 'b.csv': 'new' });
    assert.equal(vault.freshness, 'verified');
    assert.equal(r.server.files()['README.md'], 'hello');
  });

  test(`${host}: two devices sync concurrently through syncFiles, one commit each, nothing lost`, async () => {
    const r = await repo(host);
    const { vault: a, recoveryCode } = await createVault(await r.device());
    const b = await openVault(await r.device(), { code: recoveryCode });
    const before = r.server.commitCount();
    const [x, y] = await Promise.all([syncFiles(a.store, { files: { 'a.json': '1' } }), syncFiles(b.store, { files: { 'b.json': '2' } })]);
    assert.equal(r.server.commitCount(), before + 2);
    const z = await syncFiles(a.store, { files: x.files, base: x.base });
    assert.deepEqual(z.files, { 'a.json': '1', 'b.json': '2' });
    assert.ok(x && y);
  });
}

test('an unchanged vault costs syncFiles one request, and a write is not read back', async () => {
  const r = await repo();
  const { vault } = await createVault(await r.device());
  const first = await syncFiles(vault.store, { files: { 'a.json': '1', 'b.json': '2' } });
  assert.equal(Object.keys(first.base.ids).length, 2);
  r.server.requests.length = 0;
  const second = await syncFiles(vault.store, { files: first.files, base: JSON.parse(JSON.stringify(first.base)) });
  assert.deepEqual([second.pulled, second.pushed], [[], []]);
  assert.equal(r.server.requests.length, 1);
});

test('two files with the same text still sync (their ids differ, unlike git\'s)', async () => {
  const r = await repo();
  const { vault } = await createVault(await r.device());
  const one = await syncFiles(vault.store, { files: { a: 'same', b: 'same' } });
  const two = await syncFiles(vault.store, { files: { ...one.files, b: 'changed' }, base: one.base });
  assert.deepEqual(two.pushed, ['b']);
  assert.deepEqual(await dump(vault), { a: 'same', b: 'changed' });
});

test('a commit on a stale revision is a Conflict', async () => {
  const r = await repo();
  const { vault, recoveryCode } = await createVault(await r.device());
  const { revision } = await vault.store.fetch();
  await put(await openVault(await r.device(), { code: recoveryCode }), { a: '1' });
  await assert.rejects(vault.store.commit(revision, { a: '2' }), Conflict);
});

test('passphrase, raw secret (passkey PRF) and session open the same vault; keys in a session cannot be exported', async () => {
  const r = await repo();
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const { vault, recoveryCode } = await createVault(await r.device(), { raw });
  await put(vault, { a: '1' });
  await vault.addUnlock({ code: recoveryCode }, { passphrase: 'Ünusual staple battery' });
  const nfd = 'Ünusual staple battery'.normalize('NFD');
  for (const secret of [{ raw }, { passphrase: nfd }, { session: structuredClone(vault.session()) }]) {
    assert.deepEqual(await dump(await openVault(await r.device(), secret)), { a: '1' });
  }
  for (const k of [vault.session().key, vault.session().signer]) {
    assert.equal(k.extractable, false);
    await assert.rejects(crypto.subtle.exportKey(k.type === 'secret' ? 'raw' : 'pkcs8', k));
  }
  await assert.rejects(openVault(await r.device(), { passphrase: 'wrong wrong wrong' }), LockedError);
  await assert.rejects(openVault(await r.device(), { raw: new Uint8Array(32) }), LockedError);
  await assert.rejects(openVault(await r.device(), { code: '0000-0000-0000-0000-0000-0000-0000-0000' }), LockedError);
  await assert.rejects(openVault(await r.device(), { code: 'short' }), LockedError);
});

test('refuses short passphrases, a folder with readable files, and a second vault', async () => {
  const r = await repo();
  await assert.rejects(createVault(await r.device(), { passphrase: 'short' }), NotAllowed);
  r.tamper({ 'old.json': '{}' });
  await assert.rejects(createVault(await r.device()), /history/);
  await createVault(await r.device(), { allowExistingFiles: true });
  await assert.rejects(createVault(await r.device(), { allowExistingFiles: true }), /already a vault/);
});

test('members: a reader reads, a writer writes, only the owner manages, names are the owner\'s to see', async () => {
  const r = await repo();
  const { vault } = await createVault(await r.device());
  await put(vault, { a: '1' });
  const reader = await openVault(await r.device(), { code: (await vault.invite({ role: 'reader', name: 'accountant' })).code });
  const writer = await openVault(await r.device(), { code: (await vault.invite({ role: 'writer', name: 'partner' })).code });
  assert.deepEqual(await dump(reader), { a: '1' });
  await assert.rejects(put(reader, { a: '2' }), NotAllowed);
  assert.equal((await reader.store.repoInfo()).canWrite, false);
  await put(writer, { a: '2' });
  assert.deepEqual(await dump(reader), { a: '2' });
  for (const v of [reader, writer]) {
    await assert.rejects(v.invite(), NotAllowed);
    await assert.rejects(v.rotate(), NotAllowed);
    assert.ok((await v.members()).every((m) => m.name === undefined));
  }
  assert.deepEqual((await vault.members()).map((m) => m.name), ['', 'accountant', 'partner']);
  assert.ok(!JSON.stringify(r.files()).includes('accountant'));
});

test('revoke: the removed member is locked out, the others carry on, and every file has a new key and name', async () => {
  const r = await repo();
  const { vault, recoveryCode } = await createVault(await r.device());
  await put(vault, { a: '1', b: '2' });
  const gone = await vault.invite({ role: 'writer' });
  const stays = await vault.invite({ role: 'writer' });
  const [g, s] = await Promise.all([gone, stays].map(async (i) => openVault(await r.device(), { code: i.code })));
  const before = Object.keys(r.files());
  assert.equal(await vault.revoke(gone.member), true);
  assert.equal(await vault.revoke(gone.member), false);
  assert.deepEqual(Object.keys(r.files()).filter((p) => before.includes(p)).sort(), ['manifest', 'vault.json']);
  await assert.rejects(g.store.fetch(), LockedError);
  await assert.rejects(openVault(await r.device(), { code: gone.code }), LockedError);
  await put(s, { a: '3' });
  assert.deepEqual(await dump(vault), { a: '3', b: '2' });
  assert.deepEqual(await dump(await openVault(await r.device(), { code: recoveryCode })), { a: '3', b: '2' });
});
