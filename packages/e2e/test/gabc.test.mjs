// Against the real Worker of git-as-backend-central, over its HTTP routes. Looks for a checkout next to this repo, or in GABC_DIR.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { fakes } from 'git-as-backend/testing';
import { mergeRecords, syncFiles } from 'git-as-backend/merge';
import { memoryStore, storeFromUrl } from 'git-as-backend/store';
import {
  createShare, createVault, gabcStore, inboxPermission, IntegrityError, LockedError, newInbox, newRecordKey, NotAllowed, openFromInbox, openVault, parseShareLink, recordStore, revokeShare,
  sealedLength, sealForInbox, shareLink,
} from '../src/index.js';
import { dump, put } from './helpers.mjs';

const dir = process.env.GABC_DIR ?? fileURLToPath(new URL('../../../../git-as-backend-central', import.meta.url));
const skip = existsSync(`${dir}/node_modules`) ? false : `no git-as-backend-central with its dependencies at ${dir}`;
const { default: worker } = skip ? {} : await import(`${dir}/src/index.js`);
const { fakeKV } = skip ? {} : await import(`${dir}/test/fake-kv.mjs`);

const ENDPOINT = 'https://relay.example';
const URL_ = 'https://gitlab.com/me/data';

function setup() {
  const server = fakes.gitlab('me/data', 'https://gitlab.com');
  server.seed({ 'README.md': 'hello' });
  const seen = []; // everything the relay is sent or answers, and everything in its KV
  const kv = fakeKV();
  const spyKV = { ...kv, put: (k, v) => { seen.push(v); return kv.put(k, v); } };
  const relay = async (url, init) => {
    seen.push(init.body);
    const res = await worker.fetch(new Request(url, { ...init, headers: { ...init.headers, Origin: 'https://app.example' } }),
      { SHARES: spyKV, SESSION_SIGNING_SECRET: 's', ALLOWED_ORIGINS: 'https://app.example', fetch: server.fetch });
    const body = await res.text();
    seen.push(body);
    return new Response(body, { status: res.status });
  };
  const share = (permission, folder = '') => createShare(ENDPOINT, { repoUrl: URL_, hostToken: 'glpat-x', ownerId: 'me', permission, folder }, relay);
  const through = (s) => gabcStore({ endpoint: ENDPOINT, ...s, fetch: relay });
  const direct = (folder = '') => storeFromUrl(URL_, { token: 't', folder, fetch: server.fetch });
  return { server, seen, relay, share, through, direct };
}

test('vault through the relay: a link with a share and a separate key; the relay sees neither content nor key', { skip }, async () => {
  const { seen, relay, share, through, direct } = setup();
  const { vault } = await createVault(await direct('household'));
  await put(vault, { 'budget.json': '{"canary":1}' });
  const invited = await vault.invite({ role: 'writer', name: 'partner' });
  const link = shareLink('https://app.example/finance/', { ...await share('rw', 'household'), key: invited.code });

  const got = parseShareLink(link);
  const partner = await openVault(through(got), { code: got.key }, { anchor: invited.anchor });
  assert.equal(partner.freshness, 'verified');
  assert.deepEqual(await dump(partner), { 'budget.json': '{"canary":1}' });
  const synced = await syncFiles(partner.store, { files: { 'budget.json': '{"canary":1}', 'rent.json': '{"canary":2}' } });
  assert.deepEqual(synced.pushed, ['rent.json']);
  assert.deepEqual(await dump(vault), { 'budget.json': '{"canary":1}', 'rent.json': '{"canary":2}' });

  assert.ok(seen.some((x) => x.includes('gabe1.')));
  assert.ok(!seen.some((x) => x.includes('canary') || x.includes('budget') || x.includes(got.key)));
  await revokeShare(ENDPOINT, got, relay);
  await assert.rejects(partner.store.fetch(), /share_not_found/);
});

test('link and passphrase sent apart: the link alone opens nothing, and the relay never gets the passphrase', { skip }, async () => {
  const { seen, share, through, direct } = setup();
  const { vault } = await createVault(await direct());
  await put(vault, { a: 'canary' });
  const passphrase = 'four words sent by phone';
  const { member, code } = await vault.invite({ role: 'writer', passphrase });
  assert.equal(code, undefined);
  const ref = parseShareLink(shareLink('https://app.example/', await share('rw')));
  assert.deepEqual(Object.keys(ref), ['shareId', 'secret']);
  assert.ok((await through(ref).fetch()).files.manifest); // the link gets as far as ciphertext
  for (const guess of [{ code: '0'.repeat(32) }, { passphrase: 'not the right one' }]) await assert.rejects(openVault(through(ref), guess), LockedError);
  const friend = await openVault(through(ref), { passphrase });
  await put(friend, { b: 'canary too' });
  assert.deepEqual(await dump(vault), { a: 'canary', b: 'canary too' });
  assert.ok(!seen.some((x) => x.includes('canary') || x.includes(passphrase)));
  await vault.revoke(member);
  await assert.rejects(openVault(through(ref), { passphrase }), LockedError);
});

test('vault through a read share: the relay refuses writes, and the vault would too', { skip }, async () => {
  const { share, through, direct } = setup();
  const { vault, recoveryCode } = await createVault(await direct('v'));
  await put(vault, { a: '1' });
  const s = await share('read', 'v');
  const reader = await openVault(through(s), { code: (await vault.invite()).code });
  assert.deepEqual(await dump(reader), { a: '1' });
  await assert.rejects(put(reader, { a: '2' }), NotAllowed);
  await assert.rejects(put(await openVault(through(s), { code: recoveryCode }), { a: '2' }), /does not allow/); // even with the owner's code
});

const RULES = { 'tasks.json': { itemsKey: null, fields: ['title', 'notes'] } };
const TASKS = { t1: { id: 't1', title: 'canary rent', notes: 'canary iban', done: false, updatedAt: 1 }, t2: { id: 't2', title: 'canary two', done: false, updatedAt: 1 } };
const text = (o) => `${JSON.stringify(o, null, 2)}\n`;

test('records: the relay enforces "tick only" on a file whose titles it cannot read', { skip }, async () => {
  const { server, seen, share, through, direct } = setup();
  const key = newRecordKey();
  const owner = recordStore(await direct(), { key, files: RULES });
  await owner.commit((await owner.fetch()).revision, { 'tasks.json': text(TASKS) });
  const s = await share({ path: { kind: 'file', name: 'tasks.json' }, itemsKey: null, identity: 'none', ops: [{ kind: 'setField', field: 'done', valueType: 'boolean', scope: 'any' }] });
  const friend = recordStore(through(s), { key, files: RULES });
  const read = async (st) => { const f = await st.fetch(); return [f.revision, JSON.parse(await st.read(f.files['tasks.json']))]; };

  const [rev, tasks] = await read(friend);
  assert.deepEqual(tasks, TASKS);
  tasks.t1.done = true;
  tasks.t1.updatedAt = 2;
  await friend.commit(rev, { 'tasks.json': text(tasks) });
  assert.deepEqual((await read(owner))[1], tasks);

  const [rev2] = await read(friend);
  for (const bad of [{ ...tasks, t1: { ...tasks.t1, title: 'changed' } }, { t1: tasks.t1 }, { ...tasks, t3: { title: 'new' } }]) {
    await assert.rejects(friend.commit(rev2, { 'tasks.json': text(bad) }), NotAllowed);
  }
  await assert.rejects(friend.commit(rev2, { 'other.json': '{}' }), /not set up for encryption/);
  assert.ok(![...seen, JSON.stringify(server.files())].some((x) => x.includes('canary') || x.includes(key)));
});

test('records: adding is allowed within the length the relay enforces', { skip }, async () => {
  const { share, through, direct } = setup();
  const key = newRecordKey();
  const owner = recordStore(await direct(), { key, files: RULES });
  await owner.commit((await owner.fetch()).revision, { 'tasks.json': '{}' });
  const s = await share({ path: { kind: 'file', name: 'tasks.json' }, itemsKey: null, identity: 'none', ops: [{ kind: 'addRecord', scope: 'any', fields: [{ field: 'title', valueType: 'string', maxLength: sealedLength(100) }] }] });
  const friend = recordStore(through(s), { key, files: RULES });
  const add = async (title) => friend.commit((await friend.fetch()).revision, { 'tasks.json': JSON.stringify({ a: { id: 'a', title } }) });
  await assert.rejects(add('x'.repeat(300)), NotAllowed);
  await add('x'.repeat(90));
});

test('inbox: a contributor adds sealed items it cannot read back, change or remove; the owner opens them', { skip }, async () => {
  const { server, share, through, direct } = setup();
  const own = await direct();
  await own.commit((await own.fetch()).revision, { 'inbox.json': '{}' });
  const { publicKey, privateKey } = await newInbox();
  const s = through(await share(inboxPermission('inbox.json')));
  const item = await sealForInbox(publicKey, { file: 'canary.csv', text: 'date,amount\n2026-12-01,-1200\n' });
  const { revision } = await s.fetch();
  const r2 = await s.commit(revision, { 'inbox.json': JSON.stringify({ [item.id]: item }) });
  const evil = { ...item, sealed: 'x' };
  await assert.rejects(s.commit(r2, { 'inbox.json': JSON.stringify({ [item.id]: evil }) }), NotAllowed);
  await assert.rejects(s.commit(r2, { 'inbox.json': '{}' }), NotAllowed);
  await assert.rejects(s.commit(r2, { 'inbox.json': 'garbage' }), NotAllowed);
  const stored = JSON.parse(server.files()['inbox.json']);
  assert.ok(!JSON.stringify(stored).includes('canary'));
  assert.equal((await openFromInbox(privateKey, stored[item.id])).file, 'canary.csv');
  await assert.rejects(openFromInbox(privateKey, { ...item, id: 'other' }), IntegrityError);
  await assert.rejects(openFromInbox((await newInbox()).privateKey, item), IntegrityError);
});

// No relay needed below.

test('records: sync round trips byte for byte, unchanged fields keep their ciphertext, merges work', async () => {
  const inner = memoryStore();
  const key = newRecordKey();
  const make = () => recordStore(inner, { key, files: RULES, plain: ['README.md'] });
  const merge = (p, _b, l, r) => (p in RULES && l && r ? text(mergeRecords(JSON.parse(l), JSON.parse(r))) : l ?? r);
  const a = await syncFiles(make(), { files: { 'tasks.json': text(TASKS), 'README.md': 'x' } });
  const before = JSON.parse(inner.files['tasks.json']);
  const store = make();
  const again = await syncFiles(store, { files: a.files, base: a.base });
  assert.deepEqual([again.pulled, again.pushed], [[], []]);
  const b = await syncFiles(store, { merge, files: { ...a.files, 'tasks.json': text({ ...TASKS, t1: { ...TASKS.t1, title: 'new', updatedAt: 2 } }) }, base: a.base });
  assert.deepEqual(b.pushed, ['tasks.json']);
  const after = JSON.parse(inner.files['tasks.json']);
  assert.notEqual(after.t1.title, before.t1.title);
  assert.equal(after.t1.notes, before.t1.notes);
  assert.deepEqual(after.t2, before.t2);
});

test('records: a field that is moved, replaced by clear text, or from another file is refused, or shown as you choose', async () => {
  const inner = memoryStore();
  const key = newRecordKey();
  const store = recordStore(inner, { key, files: RULES });
  await store.commit(null, { 'tasks.json': text(TASKS) });
  const good = JSON.parse(inner.files['tasks.json']);
  const readBack = async (o = {}) => { const st = recordStore(inner, { key, files: RULES, ...o }); return st.read((await st.fetch()).files['tasks.json']); };
  const edits = [(g) => { g.t2.title = g.t1.title; }, (g) => { g.t1.notes = g.t1.title; }, (g) => { g.t1.title = 'clear'; }, (g) => { g.t1 = 5; }];
  for (const edit of edits) {
    const g = structuredClone(good);
    edit(g);
    await inner.commitElsewhere({ 'tasks.json': text(g) });
    await assert.rejects(readBack(), IntegrityError);
  }
  await inner.commitElsewhere({ 'tasks.json': text({ ...good, t1: { ...good.t1, title: 'clear' } }) });
  assert.equal(JSON.parse(await readBack({ onInvalid: () => '[unreadable]' })).t1.title, '[unreadable]');
});

test('links that are not complete are not links', () => {
  assert.equal(parseShareLink('https://app.example/#gabe=a'), null);
  assert.equal(parseShareLink('https://app.example/#gabe=a.b.c.d'), null);
  assert.deepEqual(parseShareLink('https://app.example/#gabe=a.b'), { shareId: 'a', secret: 'b' });
  assert.equal(parseShareLink('https://app.example/#gabe=a.b.c%20d'), null);
  assert.throws(() => shareLink('https://app.example/', { shareId: 'a', secret: 'b', key: 'c.d' }), NotAllowed);
});
