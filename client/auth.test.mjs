import { createAuth } from './auth.js';

let failed = 0;
const check = (name, ok) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`); if (!ok) failed++; };
const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };

const host = { access: 0 };
const fetchImpl = async (url, init = {}) => {
  const u = new URL(url);
  const ok = (body) => ({ ok: true, status: 200, json: async () => body });
  if (u.hostname === 'relay.example' && u.pathname === '/token') return ok({ access_token: 'gh-tok', expires_in: 28800, refresh_token: 'r' });
  if (/\/oauth\/token$|\/access_token$/.test(u.pathname)) return ok({ access_token: `${u.hostname}-tok${++host.access}`, refresh_token: 'r', expires_in: 7200 });
  if (u.pathname === '/api/v4/user') return ok({ username: 'alice' });
  if (u.pathname === '/api/v1/user') return ok({ login: 'bob' });
  if (u.pathname === '/api/v4/projects') return ok([{ path_with_namespace: 'alice/data', default_branch: 'main', http_url_to_repo: 'https://gitlab.com/alice/data.git' }]);
  if (u.pathname === '/api/v1/user/repos' && init.method === 'POST') return ok({ full_name: 'bob/new', default_branch: 'main', clone_url: 'https://codeberg.org/bob/new.git' });
  if (u.pathname === '/api/v1/user/repos') return ok([{ full_name: 'bob/a', default_branch: 'main', clone_url: 'https://codeberg.org/bob/a.git', permissions: { push: true } }]);
  return { ok: false, status: 404, json: async () => ({}) };
};

const make = (opts = {}) => {
  const session = mem(), local = mem(), nav = [], st = { search: '' };
  const auth = createAuth({
    name: 't', github: { clientId: 'Iv1', relay: 'https://relay.example', appSlug: 'app' }, gitlab: { clientId: 'gl' }, codeberg: { clientId: 'cb' },
    redirectUri: 'https://me.github.io/', fetchImpl, navigate: (u) => nav.push(u), session, local,
    location: { origin: 'https://me.github.io', get search() { return st.search; }, pathname: '/app/' }, history: { replaceState() {} }, cleanUrl: () => '/app/', ...opts,
  });
  return { auth, nav, st, local };
};

globalThis.location = { origin: 'https://me.github.io', pathname: '/app/', search: '', hash: '' };
const run = async () => {
  const a = make();
  check('providers in display order', a.auth.providers.join() === 'github,gitlab,codeberg');
  check('a provider without a client ID is hidden', createAuth({ name: 'x', gitlab: { clientId: 'g' } }).providers.join() === 'gitlab' && createAuth({ name: 'x', github: { clientId: 'i' } }).providers.length === 0);
  check('nothing is signed in at first', (await a.auth.active()) === null && (await a.auth.handleReturn()) === null);

  await a.auth.signIn('codeberg');
  const u = new URL(a.nav[0]);
  check('signIn(codeberg) goes to codeberg.org', u.origin === 'https://codeberg.org');
  a.st.search = `?code=C&state=${u.searchParams.get('state')}`;
  check('handleReturn names the provider that returned', (await a.auth.handleReturn()) === 'codeberg');
  a.st.search = '';
  check('active, login and repos follow it', (await a.auth.active()) === 'codeberg' && (await a.auth.login()) === 'bob' && (await a.auth.repos())[0].id === 'https://codeberg.org/bob/a.git');
  const made = await a.auth.createRepo('new');
  check('createRepo gives the same shape', made.full === 'bob/new' && made.id === 'https://codeberg.org/bob/new.git');
  const s = await a.auth.store('https://codeberg.org/bob/a.git', { folder: 'app', branch: 'main' });
  check('store is a store of that host with the folder', s.host === 'forgejo' && s.folder === 'app' && typeof s.fetch === 'function');
  check('installUrl is GitHub only', a.auth.installUrl()?.includes('github.com/apps/app/'));
  await a.auth.signOut();
  check('signOut signs out', (await a.auth.active()) === null);

  const b = make();
  await b.auth.signIn('gitlab');
  const v = new URL(b.nav[0]);
  b.st.search = `?code=C&state=${v.searchParams.get('state')}`;
  check('gitlab returns as gitlab, not codeberg', (await b.auth.handleReturn()) === 'gitlab' && (await b.auth.repos())[0].full === 'alice/data');
  let msg = '';
  try { b.auth.signIn('bitbucket'); } catch (e) { msg = e.message; }
  check('an unknown provider is refused', /not set up/.test(msg));

  // Sign-in through the system browser: loopback redirect chosen at sign-in time, return finished from a URL passed in.
  const ext = (extra = {}) => make({ github: { clientId: 'Iv1', relay: 'https://relay.example', appSlug: 'app', redirectUri: async () => 'http://127.0.0.1:5555/', storage: (() => { let v = null; return { get: async () => v, set: async (a) => { v = a; }, del: async () => { v = null; } }; })() }, redirectUri: () => 'http://127.0.0.1:5555/', ...extra });
  for (const id of ['github', 'gitlab']) {
    const e = ext();
    await e.auth.signIn(id);
    const q = new URL(e.nav[0]).searchParams;
    check(`${id}: redirect is the loopback address chosen at sign-in`, q.get('redirect_uri') === 'http://127.0.0.1:5555/');
    const seenBody = [];
    const e2 = ext({ fetchImpl: async (url, init = {}) => { if (init.body) seenBody.push(String(init.body)); return fetchImpl(url, init); } });
    await e2.auth.signIn(id);
    const state = new URL(e2.nav[0]).searchParams.get('state');
    const before = e2.st.search;
    const got = await e2.auth.handleReturn(`?code=C&state=${state}`);
    check(`${id}: handleReturn(search) finishes the sign-in from a passed-in URL`, got === id && (await e2.auth.active()) === id && e2.st.search === before);
    check(`${id}: the token exchange uses the loopback redirect`, seenBody.some((b) => b.includes(encodeURIComponent('http://127.0.0.1:5555/')) || b.includes('http://127.0.0.1:5555/')));
  }
  const wrong = ext();
  await wrong.auth.signIn('github');
  let threw = '';
  try { await wrong.auth.handleReturn('?code=C&state=not-the-state'); } catch (e) { threw = e.message; }
  check('a return with a different state is refused', /not started/.test(threw));
  if (failed) { console.log(`${failed} failed`); process.exit(1); }
  console.log('auth checks passed');
};
run();
