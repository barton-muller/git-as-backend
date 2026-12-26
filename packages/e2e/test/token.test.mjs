// Which tokens may go to the relay. The answers of the hosts are written after their API docs; `null` is a 403, a host that does not tell.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkToken, createShare, NotAllowed } from '../src/index.js';

function host(routes, { version } = {}) {
  const calls = [];
  const fetch = async (url, init) => {
    const { pathname, search } = new URL(url);
    const p = pathname + search;
    calls.push({ url, auth: init?.headers?.Authorization });
    if (p === '/api/v4/version') return version === 'gitlab' ? Response.json({ message: '401 Unauthorized' }, { status: 401 }) : new Response('', { status: 404 });
    if (p === '/api/v1/version') return version === 'forgejo' ? Response.json({ version: '15.0.0' }) : new Response('', { status: 404 });
    const key = Object.keys(routes).find((k) => p.startsWith(k));
    if (!key) return new Response('{}', { status: 404 });
    return routes[key] === null ? new Response('{}', { status: 403 }) : Response.json(routes[key]);
  };
  return { fetch, calls };
}
const passes = (url, token, routes, o) => checkToken(url, token, host(routes, o).fetch);
const fails = (url, token, routes, why, o) => assert.rejects(checkToken(url, token, host(routes, o).fetch), (e) => e instanceof NotAllowed && why.test(e.message));

test('github: only fine-grained tokens, for a private repo, that show no other private repo', async () => {
  const url = 'https://github.com/me/data';
  const pat = 'github_pat_11AAA_bbb';
  const ok = { '/repos/me/data': { private: true }, '/user/repos': [{ full_name: 'Me/Data' }] };
  await passes(url, pat, ok);
  await passes(`${url}.git`, pat, ok);
  await passes(url, pat, { ...ok, '/user/repos': null });
  await fails(url, pat, { ...ok, '/user/repos': [{ full_name: 'me/data' }, { full_name: 'me/diary' }] }, /also reaches me\/diary/);
  await fails(url, pat, { ...ok, '/repos/me/data': { private: false } }, /not private/);
  await fails(url, pat, {}, /cannot see that repo/);
  for (const bad of ['ghp_classic', 'ghu_signin', 'gho_oauth']) {
    const h = host(ok);
    await assert.rejects(checkToken(url, bad, h.fetch), /fine-grained/);
    assert.equal(h.calls.length, 0);
  }
});

test('gitlab: exact with granular scopes, personal tokens refused, project tokens accepted, not told counts as fine', async () => {
  const url = 'https://gitlab.com/group/sub/data';
  const repo = { '/api/v4/projects/group%2Fsub%2Fdata': { id: 6, visibility: 'private' } };
  const self = (granular_scopes) => ({ ...repo, '/api/v4/personal_access_tokens/self': { granular_scopes } });
  const one = { access: 'selected_memberships', project_id: 6, group_id: null };
  await passes(url, 't', self([one, { access: 'user', project_id: null, group_id: null }]));
  for (const wide of [{ ...one, project_id: 7 }, { ...one, project_id: null, group_id: 3 }, { access: 'all_memberships' }, { access: 'personal_projects' }]) {
    await fails(url, 't', self([one, wide]), /also reaches other projects/);
  }
  const plain = { ...repo, '/api/v4/personal_access_tokens/self': { scopes: ['api'] } };
  await fails(url, 't', { ...plain, '/api/v4/user': { bot: false } }, /all your projects/);
  await passes(url, 't', { ...plain, '/api/v4/user': { bot: true }, '/api/v4/projects?': [{ path_with_namespace: 'group/sub/data' }] });
  await fails(url, 't', { ...repo, '/api/v4/projects?': [{ path_with_namespace: 'me/diary' }] }, /me\/diary/);
  await passes(url, 't', { ...repo, '/api/v4/personal_access_tokens/self': null, '/api/v4/projects?': null });
  await fails(url, 't', { '/api/v4/projects/group%2Fsub%2Fdata': { id: 6, visibility: 'internal' } }, /not private/);
});

test('forgejo: refused only if the token opens the other private repo', async () => {
  const url = 'https://codeberg.org/me/data';
  const listed = { '/api/v1/repos/me/data': { private: true }, '/api/v1/repos/search': { data: [{ full_name: 'me/data' }, { full_name: 'me/diary' }] } };
  await passes(url, 't', listed);
  await passes(url, 't', { ...listed, '/api/v1/repos/search': null });
  await fails(url, 't', { ...listed, '/api/v1/repos/me/diary': { private: true } }, /me\/diary/);
  await fails(url, 't', { '/api/v1/repos/me/data': { private: false } }, /not private/);
});

test('own servers are recognised without showing them the token', async () => {
  for (const [version, repo] of [['gitlab', '/api/v4/projects/me%2Fdata'], ['forgejo', '/api/v1/repos/me/data']]) {
    const h = host({ [repo]: { id: 1, private: true, visibility: 'private' } }, { version });
    await checkToken('https://git.example.org/me/data', 'secret', h.fetch);
    for (const c of h.calls.filter((x) => x.url.endsWith('/version'))) assert.equal(c.auth, undefined);
  }
});

test('a refused token never gets to the relay', async () => {
  const h = host({ '/repos/me/data': { private: false } });
  const share = (repoUrl, token) => createShare('https://relay.example', { repoUrl, token, permission: 'rw', ownerId: 'me' }, h.fetch);
  await assert.rejects(share('https://github.com/me/data', 'github_pat_a'), /not private/);
  await assert.rejects(share('https://github.com/me/data', 'ghp_a'), /fine-grained/);
  await assert.rejects(share('https://x:github_pat_a@github.com/me/data', 'github_pat_a'), /out of the repo address/);
  await assert.rejects(share('http://github.com/me/data', 'github_pat_a'), /https/);
  await assert.rejects(share('https://github.com/me/data', ''), /Give a token/);
  assert.ok(!h.calls.some((c) => c.url.includes('relay.example')));
});
