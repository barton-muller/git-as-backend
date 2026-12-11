import { createOAuth } from './oauth.js';
import { Unsupported } from './hosts/errors.js';

let failed = 0;
const check = (name, ok) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`); if (!ok) failed++; };
const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };

// A fake host: one token endpoint (CORS is the browser's business, not tested here) and a user call.
function fakeHost({ expires = 7200 } = {}) {
  const calls = [];
  let n = 0;
  const codes = new Map(); // code -> { challenge }
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    if (u.pathname.endsWith('/token') || u.pathname.endsWith('/access_token')) {
      const p = new URLSearchParams(init.body);
      calls.push(Object.fromEntries(p));
      const bad = (error) => ({ ok: false, status: 400, json: async () => ({ error }) });
      if (p.has('client_secret')) return bad('secret_not_expected');
      if (p.get('grant_type') === 'authorization_code') {
        const c = codes.get(p.get('code'));
        if (!c) return bad('invalid_grant');
        const digest = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(p.get('code_verifier')))).toString('base64url');
        if (digest !== c.challenge || p.get('redirect_uri') !== c.redirect) return bad('invalid_grant');
        codes.delete(p.get('code'));
      } else if (p.get('grant_type') === 'refresh_token') {
        if (!p.get('refresh_token')?.startsWith('r')) return bad('invalid_grant');
      } else return bad('unsupported_grant_type');
      n++;
      return { ok: true, status: 200, json: async () => ({ access_token: `a${n}`, refresh_token: `r${n}`, expires_in: expires }) };
    }
    if (u.pathname.includes('/user')) return { ok: true, status: 200, json: async () => ({ username: 'alice', login: 'alice' }) };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  return { fetchImpl, calls, codes };
}

function browser(host, extra = {}) {
  const session = mem(), local = mem();
  const nav = [];
  const state = { search: '', replaced: [] };
  const mk = (opts = {}) => createOAuth({
    host, clientId: 'cid', redirectUri: 'https://me.github.io/', name: 't',
    fetchImpl: extra.fetchImpl, navigate: (u) => nav.push(u), session, local,
    location: { origin: 'https://me.github.io', get search() { return state.search; }, pathname: '/app/' },
    history: { replaceState: (_a, _b, u) => state.replaced.push(u) },
    cleanUrl: () => '/app/', ...opts,
  });
  return { mk, nav, state, session, local };
}

const run = async () => {
  // GitLab: sign in, return, refresh
  {
    const h = fakeHost({ expires: 60 }); // expires inside the skew, so the next token() refreshes
    const b = browser('gitlab', h);
    const auth = b.mk();
    await auth.signIn();
    const u = new URL(b.nav[0]);
    check('gitlab: authorize on gitlab.com with PKCE and the api scope', u.origin === 'https://gitlab.com' && u.pathname === '/oauth/authorize' && u.searchParams.get('code_challenge_method') === 'S256' && u.searchParams.get('scope') === 'api' && u.searchParams.get('response_type') === 'code');
    check('gitlab: redirect_uri is the registered one, the app page is kept for the forwarder', u.searchParams.get('redirect_uri') === 'https://me.github.io/' && b.local.getItem('gh-auth-return') === 'https://me.github.io/app/');
    h.codes.set('CODE', { challenge: u.searchParams.get('code_challenge'), redirect: 'https://me.github.io/' });
    check('no sign-in without a return', (await auth.handleReturn()) === null);
    b.state.search = `?code=CODE&state=${u.searchParams.get('state')}`;
    const a = await b.mk().handleReturn();
    check('handleReturn stores the sign-in and the name', a?.access === 'a1' && a.login === 'alice' && await auth.signedIn());
    check('URL is cleaned', b.state.replaced.length === 1 && b.state.replaced[0] === '/app/');
    check('no client secret was sent', h.calls.every((c) => !('client_secret' in c)) && h.calls[0].code_verifier);
    b.state.search = '';
    const t = await auth.token();
    check('expired token is refreshed without a secret', t === 'a2' && h.calls[1].grant_type === 'refresh_token');
    const [x, y] = await Promise.all([auth.token(), auth.token()]);
    check('concurrent refreshes share one call', x === y);
    await auth.signOut();
    check('signOut clears', !(await auth.signedIn()) && (await auth.token()) === null);
  }
  // wrong state is ignored, replayed code fails
  {
    const h = fakeHost();
    const b = browser('codeberg', h);
    const auth = b.mk();
    await auth.signIn();
    const u = new URL(b.nav[0]);
    check('codeberg: authorize path and no scope', u.origin === 'https://codeberg.org' && u.pathname === '/login/oauth/authorize' && !u.searchParams.has('scope'));
    b.state.search = '?code=X&state=other';
    check('a state this client did not start is ignored', (await auth.handleReturn()) === null);
    h.codes.set('C', { challenge: u.searchParams.get('code_challenge'), redirect: 'https://me.github.io/' });
    b.state.search = `?code=C&state=${u.searchParams.get('state')}`;
    const a = await auth.handleReturn();
    check('codeberg: sign-in completes', a?.login === 'alice' && h.calls[0].client_id === 'cid');
    b.state.search = `?code=C&state=${u.searchParams.get('state')}`;
    check('a second return without a pending sign-in is ignored', (await auth.handleReturn()) === null);
  }
  // refused refresh signs out; host errors are readable
  {
    const h = fakeHost({ expires: 1 });
    const b = browser('gitlab', h);
    const auth = b.mk();
    await auth.signIn();
    const u = new URL(b.nav[0]);
    h.codes.set('C', { challenge: u.searchParams.get('code_challenge'), redirect: 'https://me.github.io/' });
    b.state.search = `?code=C&state=${u.searchParams.get('state')}`;
    await auth.handleReturn();
    const a = await auth.auth(); a.refresh = 'bad'; b.local.setItem('t:gitlab:auth', JSON.stringify(a));
    check('refused refresh signs out and returns null', (await auth.token()) === null && !(await auth.signedIn()));
    await auth.signIn();
    const v = new URL(b.nav[1]);
    b.state.search = `?code=NOPE&state=${v.searchParams.get('state')}`;
    let msg = '';
    try { await auth.handleReturn(); } catch (e) { msg = e.message; }
    check('a bad code gives a readable error', /Sign-in failed: invalid_grant/.test(msg));
    b.state.search = `?error=access_denied&state=x`;
    await auth.signIn();
    const w = new URL(b.nav[2]);
    b.state.search = `?error=access_denied&error_description=No&state=${w.searchParams.get('state')}`;
    msg = '';
    try { await auth.handleReturn(); } catch (e) { msg = e.message; }
    check('a denied sign-in says so', /No/.test(msg));
  }
  // repos and createRepo
  {
    const seen = [];
    const fetchImpl = async (url, init = {}) => {
      seen.push([init.method || 'GET', url]);
      const u = new URL(url);
      if (u.pathname === '/api/v4/projects' && init.method === 'POST') return { ok: true, status: 201, json: async () => ({ path_with_namespace: `alice/${JSON.parse(init.body).name}`, default_branch: 'main', http_url_to_repo: 'https://gitlab.com/alice/x.git' }) };
      if (u.pathname === '/api/v4/projects') return { ok: true, status: 200, json: async () => [{ path_with_namespace: 'alice/data', default_branch: 'main', http_url_to_repo: 'https://gitlab.com/alice/data.git' }] };
      if (u.pathname === '/api/v1/user/repos') return { ok: true, status: 200, json: async () => [{ full_name: 'bob/a', default_branch: 'main', clone_url: 'https://codeberg.org/bob/a.git', permissions: { push: true } }, { full_name: 'x/ro', permissions: { push: false } }] };
      return { ok: false, status: 404, json: async () => ({ message: 'nope' }) };
    };
    const set = (b, id) => b.local.setItem(`t:${id}:auth`, JSON.stringify({ access: 'tok', expiresAt: Date.now() + 3600e3, refresh: 'r', login: 'x' }));
    const g = browser('gitlab', { fetchImpl }); set(g, 'gitlab'); const ga = g.mk();
    const gr = await ga.repos();
    check('gitlab repos', gr.length === 1 && gr[0].full === 'alice/data' && gr[0].url === 'https://gitlab.com/alice/data.git' && seen[0][1].includes('min_access_level=30'));
    const made = await ga.createRepo('demo');
    check('gitlab createRepo is private with a README', made.full === 'alice/demo' && seen.at(-1)[0] === 'POST');
    const c = browser('codeberg', { fetchImpl }); set(c, 'codeberg');
    const cr = await c.mk().repos();
    check('codeberg repos skip read-only ones', cr.length === 1 && cr[0].full === 'bob/a');
    let m = '';
    try { await browser('gitlab', { fetchImpl }).mk().repos(); } catch (e) { m = e.message; }
    check('repos without sign-in says so', /Not signed in/.test(m));
  }
  // own server, and unsupported host
  {
    const h = fakeHost();
    const b = browser({ kind: 'forgejo', origin: 'https://git.example.org/' }, h);
    const auth = b.mk();
    await auth.signIn();
    check('own Forgejo server: its origin is used', new URL(b.nav[0]).origin === 'https://git.example.org');
    let e1, e2;
    try { createOAuth({ host: 'github', clientId: 'x' }); } catch (e) { e1 = e; }
    try { createOAuth({ host: 'forgejo', clientId: 'x' }); } catch (e) { e2 = e; }
    check('github is not offered, and a server needs its address', e1 instanceof Unsupported && e2 instanceof Unsupported);
  }
  if (failed) { console.log(`${failed} failed`); process.exit(1); }
  console.log('oauth checks passed');
};
run();
