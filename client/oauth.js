// Sign in with GitLab, Codeberg, or any Forgejo or Gitea server, from a static page with no relay.
// Authorization code with PKCE as a public client: no client secret exists, so none is needed. The host's token endpoint
// must allow web pages (CORS). gitlab.com and codeberg.org do. GitHub does not, which is why it goes through a relay (ghstore.js).
//
//   const auth = createOAuth({ host: 'gitlab', clientId, redirectUri });   // or host: 'codeberg', or { origin, kind: 'forgejo' }
//   await auth.handleReturn();                    // call on every page load
//   if (!(await auth.signedIn())) auth.signIn();  // redirects to the host and back
//   const store = await storeFromUrl('https://gitlab.com/you/data.git', { token: () => auth.token() });
//
// Register the app on the host as NOT confidential, with `redirectUri` as its redirect address.
// redirectUri: where the host sends the person back, default this page. A function (sync or async) is called at each sign-in,
//   for a loopback address whose port is only known then. It can be another page of the same site that forwards
//   the query on (see examples/pages-home), so one registration serves several apps. The page that starts the sign-in is kept
//   in localStorage under `gh-auth-return`, the key that forwarder reads.

import { Unauthorized, Unsupported } from './hosts/errors.js';

const url64 = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const rand = (n) => url64(crypto.getRandomValues(new Uint8Array(n)));
const sha256 = async (s) => url64(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))));
const SKEW = 5 * 60e3;

// Where each kind of host keeps its OAuth endpoints and the call that names the signed-in user.
export const providers = {
  gitlab: {
    origin: 'https://gitlab.com', authorize: '/oauth/authorize', token: '/oauth/token', user: '/api/v4/user', login: (u) => u.username, scope: 'api',
    list: '/api/v4/projects?membership=true&min_access_level=30&simple=true&order_by=last_activity_at&per_page=100',
    pick: (x) => ({ full: x.path_with_namespace, branch: x.default_branch || '', url: x.http_url_to_repo }),
    create: { path: '/api/v4/projects', body: (name, d) => ({ name, path: name, description: d, visibility: 'private', initialize_with_readme: true }) },
  },
  forgejo: {
    origin: 'https://codeberg.org', authorize: '/login/oauth/authorize', token: '/login/oauth/access_token', user: '/api/v1/user', login: (u) => u.login || u.username, scope: '',
    list: '/api/v1/user/repos?limit=50',
    pick: (x) => (x.permissions?.push === false ? null : { full: x.full_name, branch: x.default_branch || '', url: x.clone_url }),
    create: { path: '/api/v1/user/repos', body: (name, d) => ({ name, description: d, private: true, auto_init: true }) },
  },
};
const known = { gitlab: 'gitlab', codeberg: 'forgejo', forgejo: 'forgejo', gitea: 'forgejo' };
const origins = { gitlab: 'https://gitlab.com', codeberg: 'https://codeberg.org' };

// host: 'gitlab' | 'codeberg' | { kind: 'gitlab' | 'forgejo', origin } for a server of your own.
// scope: what to ask for. Default `api` on GitLab (the commit API needs it) and the host's default elsewhere.
// storage: { get(), set(value), del() }, each may be async. Defaults to localStorage under `<name>:<host>:auth`.
// cleanUrl: the address to show after sign-in returns, default the page's own path and hash.
export function createOAuth({ host, clientId, redirectUri, scope, name = 'gh-store', storage, cleanUrl = () => location.pathname + location.hash, fetchImpl = (...a) => fetch(...a), navigate = (u) => location.assign(u), location: loc = globalThis.location, history: hist = globalThis.history, session = globalThis.sessionStorage, local = globalThis.localStorage }) {
  const kind = typeof host === 'string' ? known[host] : host?.kind;
  const provider = providers[kind];
  if (!provider) throw new Unsupported(`Sign-in is not available for "${typeof host === 'string' ? host : host?.kind}". Use gitlab, codeberg or a Forgejo or Gitea server.`);
  const origin = (typeof host === 'string' ? origins[host] : host.origin)?.replace(/\/+$/, '');
  if (!origin) throw new Unsupported(`Give the server's address: host: { kind: '${kind}', origin: 'https://your.server' }.`);
  const id = typeof host === 'string' ? host : `${kind}@${origin.replace(/^https?:\/\//, '')}`;
  const AUTH = `${name}:${id}:auth`;
  const PENDING = `${name}:${id}:pending`;
  const wanted = scope ?? provider.scope;
  const here = () => loc.origin + loc.pathname;
  const store = storage ?? {
    get: () => { try { return JSON.parse(local.getItem(AUTH)); } catch { return null; } },
    set: (a) => local.setItem(AUTH, JSON.stringify(a)),
    del: () => local.removeItem(AUTH),
  };
  const load = () => Promise.resolve(store.get()).then((a) => a ?? null).catch(() => null);
  const save = (a) => Promise.resolve(store.set(a));
  let refreshing = null;

  // The token endpoint takes a form and answers JSON. A public client sends its client_id and no secret.
  async function exchange(params) {
    let r;
    try {
      r = await fetchImpl(origin + provider.token, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: new URLSearchParams({ client_id: clientId, ...params }) });
    } catch {
      throw new Error(`Could not reach ${origin}. Check the connection, or that the server allows web pages to call it (CORS).`);
    }
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.access_token) {
      const err = new Unauthorized(`Sign-in failed: ${j.error_description || j.error || r.status}`, { host: id, status: r.status });
      err.code = j.error;
      throw err;
    }
    const now = Date.now();
    return { access: j.access_token, expiresAt: now + (j.expires_in ?? 2 * 3600) * 1000, refresh: j.refresh_token ?? null, refreshExpiresAt: null };
  }

  async function call(method, path, body) {
    const t = await api.token();
    if (!t) throw new Unauthorized(`Not signed in to ${id}.`, { host: id });
    let r;
    try { r = await fetchImpl(origin + path, { method, headers: { Authorization: `Bearer ${t}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }); }
    catch { throw new Error(`Could not reach ${origin}.`); }
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      throw new Error(`${id}: ${j.message || j.error || r.status}`);
    }
    return r;
  }

  const api = {
    host: id,
    origin,
    // The stored sign-in { login, access, expiresAt, refresh }, or null.
    auth: load,
    signedIn: async () => !!(await load()),
    login: async () => (await load())?.login ?? null,
    signOut: () => Promise.resolve(store.del()).catch(() => {}),

    // Opens the host. PKCE ties the returned code to this browser.
    async signIn() {
      const verifier = rand(48), state = rand(16);
      const redirect = (typeof redirectUri === 'function' ? await redirectUri() : redirectUri) || here();
      session.setItem(PENDING, JSON.stringify({ verifier, state, redirect }));
      try { local.setItem('gh-auth-return', here()); } catch { /* the forwarder is optional */ }
      const q = new URLSearchParams({ client_id: clientId, redirect_uri: redirect, response_type: 'code', state, code_challenge: await sha256(verifier), code_challenge_method: 'S256' });
      if (wanted) q.set('scope', wanted);
      navigate(`${origin}${provider.authorize}?${q}`);
    },

    // Call on every load. Finishes a sign-in when the URL holds ?code and a state this client started, and cleans the URL.
    // Returns the new sign-in, or null when the URL is not for this client.
    // `search` ('?code=...&state=...') finishes a return that arrived some other way, e.g. at a loopback listener; the page's own URL is then left alone.
    async handleReturn(search) {
      const q = new URLSearchParams(search ?? loc.search);
      if (!q.has('state') || (!q.has('code') && !q.has('error'))) return null;
      const raw = session.getItem(PENDING);
      const pending = raw ? JSON.parse(raw) : null;
      if (!pending || pending.state !== q.get('state')) return null; // another client's sign-in, or none started here
      session.removeItem(PENDING);
      if (search === undefined) hist.replaceState(null, '', cleanUrl());
      if (q.has('error')) throw new Error(`${id}: ${q.get('error_description') || q.get('error')}`);
      const t = await exchange({ grant_type: 'authorization_code', code: q.get('code'), redirect_uri: pending.redirect, code_verifier: pending.verifier });
      let login = null;
      try {
        const u = await fetchImpl(origin + provider.user, { headers: { Authorization: `Bearer ${t.access}`, Accept: 'application/json' } });
        if (u.ok) login = provider.login(await u.json());
      } catch { /* the name is only for display */ }
      const a = { ...t, login: login || `${id} user` };
      await save(a);
      return a;
    },

    // A valid access token, renewed shortly before it expires. Null when signed out or the refresh was refused.
    async token() {
      const a = await load();
      if (!a) return null;
      if (a.expiresAt - SKEW > Date.now()) return a.access;
      if (!a.refresh) { await api.signOut(); return null; }
      refreshing ??= exchange({ grant_type: 'refresh_token', refresh_token: a.refresh })
        .then(async (t) => { const n = { ...t, refresh: t.refresh ?? a.refresh, login: a.login }; await save(n); return n; })
        .catch(async (e) => { if (e.code === 'invalid_grant' || e.status === 400 || e.status === 401) await api.signOut(); return null; })
        .finally(() => { refreshing = null; });
      return (await refreshing)?.access ?? null;
    },

    // The repos the person can write to: [{ full, branch, url }], url being what storeFromUrl takes.
    async repos() {
      const r = await call('GET', provider.list);
      return (await r.json()).map(provider.pick).filter(Boolean);
    },

    // A private repo with a first commit (a README), which the stores need before they can write. Returns { full, branch, url }.
    async createRepo(repoName, { description = '' } = {}) {
      const r = await call('POST', provider.create.path, provider.create.body(repoName, description));
      return provider.pick(await r.json());
    },

    // The address people paste into storeFromUrl for this host, e.g. https://gitlab.com/you/data.git
    repoUrl: (path) => `${origin}/${path.replace(/^\/+/, '')}`,
  };
  return api;
}
