// Against the real Worker of git-as-backend-central, over its HTTP routes. Looks for a checkout next to this repo, or in GABC_DIR.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { fakes } from 'git-as-backend/testing';
import { syncFiles } from 'git-as-backend/merge';
import { storeFromUrl } from 'git-as-backend/store';
import {
  createShare, createVault, gabcStore, inboxPermission, IntegrityError, invitePerson, LockedError, newInbox, NotAllowed, openFromInbox, openVault, parseShareLink,
  removePerson, sealForInbox, shareLink,
} from '../src/index.js';
import { dump, put } from './helpers.mjs';

const dir = process.env.GABC_DIR ?? fileURLToPath(new URL('../../../../git-as-backend-central', import.meta.url));
const skip = existsSync(`${dir}/node_modules`) ? false : `no git-as-backend-central with its dependencies at ${dir}`;
const { default: worker } = skip ? {} : await import(`${dir}/src/index.js`);
const { fakeKV } = skip ? {} : await import(`${dir}/test/fake-kv.mjs`);

const endpoint = 'https://relay.example';
const token = 'github_pat_11AAA_bbb'; // the fakes of the other hosts take any token

function setup(kind = 'github') {
  const server = fakes[kind]('me/data');
  const repoUrl = kind === 'github' ? 'https://github.com/me/data' : 'https://git.example.org/me/data';
  server.seed({ 'README.md': 'hello' });
  const host = async (url, init) => {
    const { pathname } = new URL(url);
    if (pathname === '/user/repos') return Response.json([{ full_name: 'me/data' }]);
    const res = await server.fetch(url, init);
    return pathname === '/repos/me/data' && res.ok ? Response.json({ ...await res.json(), private: true }) : res;
  };
  const seen = []; // everything the relay is sent or answers, and everything in its KV
  const kv = skip ? null : fakeKV();
  const env = { SHARES: { ...kv, put: (k, v) => { seen.push(v); return kv.put(k, v); } }, SESSION_SIGNING_SECRET: 's', ALLOWED_ORIGINS: 'https://app.example', fetch: host };
  const net = async (url, init) => {
    if (!url.startsWith(endpoint)) return host(url, init);
    seen.push(init.body);
    const res = await worker.fetch(new Request(url, { ...init, headers: { ...init.headers, Origin: 'https://app.example' } }), env);
    const body = await res.text();
    seen.push(body);
    return new Response(body, { status: res.status });
  };
  return {
    server, seen, net,
    access: { endpoint, repoUrl, token, ownerId: 'me' },
    through: (share) => gabcStore({ endpoint, ...share, fetch: net }),
    direct: () => storeFromUrl(repoUrl, { token, fetch: server.fetch }),
  };
}

for (const kind of ['github', 'gitlab', 'forgejo']) test(`${kind}: invite, work together, remove: the link alone opens nothing and the relay sees neither content nor code`, { skip }, async () => {
  const { seen, net, access, through, direct } = setup(kind);
  const { vault } = await createVault(await direct());
  await put(vault, { 'budget.json': '{"canary":1}' });
  const sam = await invitePerson(vault, { ...access, role: 'writer', name: 'Samantha' }, net);
  const kim = await invitePerson(vault, { ...access, role: 'writer', name: 'Kim' }, net);

  const link = shareLink('https://app.example/finance/', sam.share);
  assert.ok(!link.includes(sam.code));
  const ref = parseShareLink(link);
  assert.ok((await through(ref).fetch()).files.manifest); // the link gets as far as ciphertext
  await assert.rejects(openVault(through(ref), { code: '0'.repeat(32) }), LockedError);

  const samsVault = await openVault(through(ref), { code: sam.code });
  const kimsVault = await openVault(through(kim.share), { code: kim.code });
  const synced = await syncFiles(samsVault.store, { files: { 'budget.json': '{"canary":1}', 'rent.json': '{"canary":2}' } });
  assert.deepEqual(synced.pushed, ['rent.json']);
  assert.deepEqual(await dump(kimsVault), { 'budget.json': '{"canary":1}', 'rent.json': '{"canary":2}' });

  await removePerson(vault, { endpoint, share: sam.share, member: sam.member }, net);
  await removePerson(vault, { endpoint, share: sam.share, member: sam.member }, net); // safe to try again after a failure halfway
  await assert.rejects(samsVault.store.fetch(), /share_not_found/);
  await assert.rejects(openVault(through(kim.share), { code: sam.code }), LockedError); // even through someone else's link
  await put(kimsVault, { 'rent.json': '3' });
  assert.equal((await dump(vault))['rent.json'], '3');

  assert.ok(seen.some((x) => x.includes('gabe1.')));
  for (const secret of ['canary', 'budget', 'Samantha', sam.code, kim.code]) assert.ok(!seen.some((x) => x.includes(secret)), secret);
});

test('a reader is refused by the relay, and would be by the vault', { skip }, async () => {
  const { net, access, through, direct } = setup();
  const { vault, recoveryCode } = await createVault(await direct());
  await put(vault, { a: '1' });
  const { share, code } = await invitePerson(vault, access, net);
  const reader = await openVault(through(share), { code });
  assert.deepEqual(await dump(reader), { a: '1' });
  await assert.rejects(put(reader, { a: '2' }), NotAllowed);
  await assert.rejects(put(await openVault(through(share), { code: recoveryCode }), { a: '2' }), /does not allow/); // even with the owner's code
});

test('inbox: a contributor adds sealed items it cannot read back, change or remove; the owner opens them', { skip }, async () => {
  const { server, net, access, through, direct } = setup();
  const own = await direct();
  await own.commit((await own.fetch()).revision, { 'inbox.json': '{}' });
  const { publicKey, privateKey } = await newInbox();
  const s = through(await createShare(endpoint, { ...access, permission: inboxPermission('inbox.json') }, net));
  const item = await sealForInbox(publicKey, { file: 'canary.csv', text: 'date,amount\n2026-12-01,-1200\n' });
  const { revision } = await s.fetch();
  const r2 = await s.commit(revision, { 'inbox.json': JSON.stringify({ [item.id]: item }) });
  for (const bad of [JSON.stringify({ [item.id]: { ...item, sealed: 'x' } }), '{}', 'garbage']) await assert.rejects(s.commit(r2, { 'inbox.json': bad }), NotAllowed);
  const stored = JSON.parse(server.files()['inbox.json']);
  assert.ok(!JSON.stringify(stored).includes('canary'));
  assert.equal((await openFromInbox(privateKey, stored[item.id])).file, 'canary.csv');
  await assert.rejects(openFromInbox(privateKey, { ...item, id: 'other' }), IntegrityError);
  await assert.rejects(openFromInbox((await newInbox()).privateKey, item), IntegrityError);
});

test('what is not a complete link is not a link', () => {
  for (const bad of ['#gabe=a', '#gabe=a.b.c', '#gabe=a.b%20', '#/tasks']) assert.equal(parseShareLink(`https://app.example/${bad}`), null);
  assert.deepEqual(parseShareLink('https://app.example/#gabe=a.b'), { shareId: 'a', secret: 'b' });
  assert.throws(() => shareLink('https://app.example/', { shareId: 'a', secret: 'b.c' }), NotAllowed);
});
