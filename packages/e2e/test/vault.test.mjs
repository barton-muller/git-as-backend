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

test('an unchanged vault costs syncFiles one request', async () => {
  const r = await repo();
  const { vault } = await createVault(await r.device());
  const first = await syncFiles(vault.store, { files: { 'a.json': '1', 'b.json': '2' } });
  const { base } = await syncFiles(vault.store, first); // learns the ids of what was written
  r.server.requests.length = 0;
  const { pulled, pushed } = await syncFiles(vault.store, { files: first.files, base: JSON.parse(JSON.stringify(base)) });
  assert.deepEqual([pulled, pushed], [[], []]);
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

test('codes and sessions open the vault; keys in a session cannot be exported', async () => {
  const r = await repo();
  const { vault, recoveryCode } = await createVault(await r.device());
  await put(vault, { a: '1' });
  const session = structuredClone(vault.session);
  for (const secret of [{ code: recoveryCode }, { session }]) assert.deepEqual(await dump(await openVault(await r.device(), secret)), { a: '1' });
  for (const k of [session.key, session.signer]) {
    assert.equal(k.extractable, false);
    await assert.rejects(crypto.subtle.exportKey(k.type === 'secret' ? 'raw' : 'pkcs8', k));
  }
  for (const code of ['0000-0000-0000-0000-0000-0000-0000-0000', 'short', 'correct horse battery staple']) await assert.rejects(openVault(await r.device(), { code }), LockedError);
});

test('refuses a folder with readable files, a second vault, and opening what is not there', async () => {
  const r = await repo();
  await assert.rejects(openVault(await r.device(), { code: '0'.repeat(32) }), NotAllowed);
  r.tamper({ 'old.json': '{}' });
  await assert.rejects(createVault(await r.device()), /history/);
  r.tamper({ 'old.json': null });
  await createVault(await r.device());
  await assert.rejects(createVault(await r.device()), /already a vault/);
});

test('members: a reader reads, a writer writes, only the owner manages, names are the owner\'s to see', async () => {
  const r = await repo();
  const { vault } = await createVault(await r.device());
  await put(vault, { a: '1' });
  const reader = await openVault(await r.device(), { code: await vault.invite('reader', { name: 'accountant' }) });
  const writer = await openVault(await r.device(), { code: await vault.invite('writer', { name: 'partner' }) });
  assert.deepEqual(await dump(reader), { a: '1' });
  await assert.rejects(put(reader, { a: '2' }), NotAllowed);
  await put(writer, { a: '2' });
  assert.deepEqual(await dump(reader), { a: '2' });
  for (const v of [reader, writer]) {
    for (const act of [() => v.invite('writer'), () => v.revoke('x'), () => v.members()]) await assert.rejects(act(), NotAllowed);
  }
  assert.deepEqual((await vault.members()).map((m) => [m.role, m.info.name]), [['reader', 'accountant'], ['writer', 'partner']]);
  assert.ok(!JSON.stringify(r.files()).includes('accountant'));
});

test('revoke: the removed member is locked out, the others carry on, and every file has a new key and name', async () => {
  const r = await repo();
  const { vault, recoveryCode } = await createVault(await r.device());
  await put(vault, { a: '1', b: '2' });
  const gone = await vault.invite('writer', 'gone');
  const stays = await vault.invite('writer', 'stays');
  const [g, s] = await Promise.all([gone, stays].map(async (code) => openVault(await r.device(), { code })));
  const [{ id }] = await vault.members();
  const before = Object.keys(r.files());
  await vault.revoke(id);
  const commits = r.server.commitCount();
  await vault.revoke(id); // nothing left to do
  assert.equal(r.server.commitCount(), commits);
  assert.deepEqual((await vault.members()).map((m) => m.info), ['stays']);
  await assert.rejects(vault.revoke(vault.session.member), NotAllowed);
  assert.deepEqual(Object.keys(r.files()).filter((p) => before.includes(p)).sort(), ['manifest', 'vault.json']);
  await assert.rejects(g.store.fetch(), LockedError);
  await assert.rejects(openVault(await r.device(), { code: gone }), LockedError);
  await put(s, { a: '3' });
  assert.deepEqual(await dump(vault), { a: '3', b: '2' });
  assert.deepEqual(await dump(await openVault(await r.device(), { code: recoveryCode })), { a: '3', b: '2' });
});
