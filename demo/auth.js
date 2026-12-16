// One sign-in for GitHub, GitLab and Codeberg, so an app does not branch on the host.
//
//   const auth = createAuth({ name: 'my-app', github: { clientId, relay, appSlug }, gitlab: { clientId }, codeberg: { clientId }, redirectUri });
//   await auth.handleReturn();                          // on every page load
//   if (!(await auth.active())) auth.signIn('gitlab');  // from a button; see signin-ui.js for the buttons
//   const repos = await auth.repos();                   // [{ id, full, branch }]
//   const store = await auth.store(repos[0].id, { folder: 'my-app' });   // the same store whatever the host
//
// Leave a provider out to hide it. GitHub goes through your relay (ghstore.js), GitLab and Codeberg sign in from the page
// itself (oauth.js). The repo `id` is what you pass back to `store()`: the full name on GitHub, the clone address elsewhere.

import { createClient } from './ghstore.js';
import { createOAuth } from './oauth.js';
import { githubStore, storeFromUrl } from './store.js';
import { Unsupported } from './hosts/errors.js';

export const ORDER = ['github', 'gitlab', 'codeberg'];

// name: prefix for everything kept in the browser. redirectUri: for GitLab and Codeberg, see oauth.js.
// The remaining options are passed to the clients, mostly for tests: fetchImpl, navigate, location, history, session, local, cleanUrl.
export function createAuth({ name = 'gh-store', github, gitlab, codeberg, redirectUri, ...io } = {}) {
  const clients = {};
  // navigate and session are shared with the other hosts, so an app signing in through the system browser sets them once.
  // GitHub's redirect is its own setting (github.redirectUri): the one for GitLab and Codeberg is often a forwarding page.
  if (github?.clientId && github?.relay) clients.github = createClient({ ...github, name, ...(io.fetchImpl ? { fetchImpl: io.fetchImpl } : {}), ...(io.navigate ? { navigate: io.navigate } : {}), ...(io.session ? { session: io.session } : {}) });
  for (const [host, cfg] of Object.entries({ gitlab, codeberg })) {
    if (cfg?.clientId) clients[host] = createOAuth({ host, clientId: cfg.clientId, scope: cfg.scope, redirectUri, name, ...io });
  }
  const KEY = `${name}:provider`;
  const mem = io.local ?? globalThis.localStorage;
  const remember = (id) => { try { id ? mem.setItem(KEY, id) : mem.removeItem(KEY); } catch { /* storage blocked */ } };
  const remembered = () => { try { return mem.getItem(KEY); } catch { return null; } };
  const need = (id) => { if (!clients[id]) throw new Unsupported(`Sign-in with ${id} is not set up.`); return clients[id]; };

  const api = {
    /** The providers that are set up, in display order. */
    providers: ORDER.filter((id) => clients[id]),
    client: (id) => clients[id] ?? null,

    // Call on every load. Finishes a sign-in the URL carries. Returns the provider that is signed in, or null.
    // `search` ('?code=...') finishes a return that arrived some other way (a loopback listener), instead of reading the page's URL.
    async handleReturn(search) {
      for (const id of ['gitlab', 'codeberg']) {
        if (clients[id] && (await clients[id].handleReturn(search))) { remember(id); return id; }
      }
      if (clients.github) {
        const q = new URLSearchParams(search ?? io.location?.search ?? globalThis.location?.search ?? '');
        if (q.has('code') || q.has('installation_id') || q.has('error')) { await clients.github.handleReturn(search); }
      }
      return api.active();
    },

    // The provider that is signed in, or null.
    async active() {
      const first = remembered();
      for (const id of [first, ...api.providers].filter(Boolean)) {
        if (clients[id] && (await clients[id].signedIn())) { if (id !== first) remember(id); return id; }
      }
      return null;
    },

    signIn: (id) => need(id).signIn(),
    async signOut() { const id = await api.active(); if (id) await clients[id].signOut(); remember(null); },
    async login() { const id = await api.active(); return id ? clients[id].login() : null; },

    // Repos the person can write to: [{ id, full, branch }].
    async repos() {
      const id = await api.active();
      if (!id) throw new Unsupported('Not signed in.');
      const list = await clients[id].repos();
      return list.map((r) => ({ id: id === 'github' ? r.full : r.url, full: r.full, branch: r.branch }));
    },

    // A private repo with a first commit. GitHub needs the app's "Repository creation" permission.
    async createRepo(repoName, options) {
      const id = await api.active();
      if (!id) throw new Unsupported('Not signed in.');
      const r = await clients[id].createRepo(repoName, options);
      return { id: id === 'github' ? r.full : r.url, full: r.full, branch: r.branch };
    },

    // The store (see store.js) for a repo `id` from repos(). Files go in <repo>/<folder>/, the app `name` unless you pass `folder`. The token is renewed behind it.
    async store(repoId, { folder = name, branch } = {}) {
      const id = await api.active();
      if (!id) throw new Unsupported('Not signed in.');
      if (id === 'github') return githubStore(clients.github, repoId, { folder, branch, ...(io.fetchImpl ? { fetch: io.fetchImpl } : {}) });
      return storeFromUrl(repoId, { token: () => clients[id].token(), folder, branch, ...(io.fetchImpl ? { fetch: io.fetchImpl } : {}) });
    },

    // GitHub only: the page where the person chooses which repos the app may use. Null on the other hosts.
    installUrl: () => clients.github?.installUrl() ?? null,
  };
  return api;
}
