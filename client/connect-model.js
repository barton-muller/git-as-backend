// The state and the steps of the connect screen, with no DOM. An app draws it with its own components
// (Material, Bootstrap, plain HTML), so the sign-in, repo choice and repo creation behave the same in every app.
// `createConnect()` in connect-ui.js is the ready-made screen for apps that have no design system.
//
//   const model = createConnectModel({ auth });
//   model.subscribe(() => render(model.state));
//   model.refresh();
//
//   state: { phase, providers, provider, login, repos, busy, error, installUrl }
//     phase      'loading' while the sign-in is read, 'signed-out', or 'signed-in'
//     busy       '' | 'repos' (listing) | 'create' (making a repo) | 'signin'
//     repos      [{ id, full, branch, provider }] of the signed-in account; empty until loaded
//     installUrl GitHub's page for choosing which repos the app may use, or null on other hosts
//   actions: refresh(), signIn(id), signOut(), loadRepos(), create(name), install(), setError(e)
//   create() resolves with { repo, created, existing } or with null after putting the reason in state.error.

export const REPO_NAME = /^[A-Za-z0-9._-]+$/;
export const validRepoName = (name) => REPO_NAME.test(name);

export function createConnectModel({ auth, repoDescription = 'Data for apps built on git-as-backend', onInstall } = {}) {
  let state = { phase: 'loading', providers: auth.providers ?? [], provider: null, login: '', repos: [], busy: '', error: '', installUrl: auth.installUrl?.() ?? null };
  const listeners = new Set();
  let run = 0;
  const set = (patch) => { state = { ...state, ...patch }; for (const l of [...listeners]) l(); };
  const message = (e) => (e ? (e.message ?? String(e)) : '');

  const api = {
    get state() { return state; },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    setError: (e) => set({ error: message(e) }),

    /** Re-reads the sign-in and, when signed in, the repo list. */
    async refresh() {
      const mine = ++run;
      set({ phase: 'loading', error: '', busy: '' });
      let provider = null;
      try { provider = await auth.active(); } catch (e) { set({ error: message(e) }); }
      if (mine !== run) return;
      if (!provider) return set({ phase: 'signed-out', provider: null, login: '', repos: [] });
      const login = await auth.login().catch(() => '');
      if (mine !== run) return;
      set({ phase: 'signed-in', provider, login, repos: [] });
      await api.loadRepos();
    },

    async loadRepos() {
      const mine = ++run;
      const provider = state.provider;
      set({ busy: 'repos', error: '' });
      try {
        const repos = (await auth.repos()).map((r) => ({ ...r, provider }));
        if (mine === run) set({ repos, busy: '' });
        return repos;
      } catch (e) {
        if (mine === run) set({ busy: '', error: message(e) });
        return [];
      }
    },

    /** Leaves for the host's sign-in page. Errors from starting it land in state.error. */
    async signIn(id) {
      set({ error: '', busy: 'signin' });
      try { await auth.signIn(id); } catch (e) { set({ busy: '', error: message(e) }); }
    },

    async signOut() {
      run++;
      try { await auth.signOut(); } catch (e) { return set({ error: message(e) }); }
      set({ phase: 'signed-out', provider: null, login: '', repos: [], busy: '', error: '' });
    },

    /** The address of GitHub's repo chooser. Call it when the person follows it, so the app can note where to come back to. */
    install() { onInstall?.(); return state.installUrl; },

    /** Makes a private repo called `name`, or uses the one the account already has with that name. */
    async create(name) {
      name = String(name ?? '').trim();
      if (!validRepoName(name)) { set({ error: 'Use letters, numbers, dots, dashes or underscores in the repo name.' }); return null; }
      const provider = state.provider;
      set({ busy: 'create', error: '' });
      try {
        const have = (await auth.repos()).find((r) => r.full.split('/').pop() === name);
        const made = have ?? await auth.createRepo(name, { description: repoDescription });
        const repos = (have ? await auth.repos() : await auth.repos().catch(() => [])).map((r) => ({ ...r, provider }));
        // A new repo can be missing from the list for a moment, and on GitHub the app must also be installed on it.
        const usable = repos.find((r) => r.id === made.id) ?? (provider === 'github' ? null : { ...made, provider });
        if (usable) {
          set({ repos: repos.some((r) => r.id === usable.id) ? repos : [...repos, usable], busy: '' });
          return { repo: usable, created: !have, existing: !!have };
        }
        set({ busy: '', error: `Created ${made.full}, but the app cannot reach it yet. Use Add existing and select it.` });
      } catch (e) {
        set({ busy: '', error: /already exists/.test(e?.message ?? '') ? `You already have a repo called ${name}, but this app cannot reach it yet.${state.installUrl ? ' Use Add existing.' : ''}` : message(e) });
      }
      return null;
    },
  };
  return api;
}
