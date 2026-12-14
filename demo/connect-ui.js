// The whole "connect a git repo" panel an app shows before it has a repo: checking the sign-in, the sign-in buttons, then the
// repo choice (pick, add an existing repo on GitHub, create one, sign out), with a spinner for every slow step.
// Plain DOM with no dependencies, so it works in any page and in React (mount it into a ref). One source for every app.
//
//   const panel = createConnect({
//     auth,                                   // from createAuth() in auth.js
//     onChoose: (repo, info) => save(repo),   // repo: { id, full, branch, provider }; info: { created, existing, via: 'select' | 'new' }
//     onSignOut: () => {},                    // optional, after signing out
//     beforeSignIn: (id) => {},               // optional, runs just before the page leaves for the host's sign-in
//     onToken: ({ url, token, branch }) => {},// optional, shows the access-token form
//     onInstall: () => {},                    // optional, runs before GitHub's "add a repo" page opens
//     repoName: 'app-data',                   // what New creates, or reuses when the person already has it
//     extra: [button],                        // optional extra sign-in buttons (see signin-ui.js)
//   });
//   container.append(panel.el);
//   panel.refresh();                          // call after sign-in returns, or when the sign-in state may have changed
//   panel.wait('Signing in…');  panel.wait('');   // show or clear a spinner message
//   panel.setError('…');  panel.destroy();
//
// It takes the colours of the page through --gab-* variables (see signin-ui.js).

import { createSignIn } from './signin-ui.js';

const CSS = `
.gab-connect-panel { display: grid; gap: 10px; font: inherit; color: var(--gab-ink, inherit); }
.gab-lead { margin: 0; } .gab-lead b { font-weight: 700; }
.gab-wait { display: flex; align-items: center; gap: 10px; padding: 14px 4px; font-weight: 600; }
.gab-spinner { width: 16px; height: 16px; border: 3px solid var(--gab-accent, #24837b); border-top-color: transparent; border-radius: 50%; animation: gab-spin .8s linear infinite; flex: none; }
@keyframes gab-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .gab-spinner { animation-duration: 3s; } }
.gab-repos { display: grid; gap: 6px; }
.gab-repos[hidden] { display: none; }
.gab-repo, .gab-act { display: flex; align-items: center; gap: 8px; min-height: 42px; padding: 0 12px; border-radius: var(--gab-radius, 10px); border: 1px solid var(--gab-line, #cfccbd); background: var(--gab-field, transparent); color: var(--gab-ink, inherit); font: inherit; text-align: left; cursor: pointer; text-decoration: none; }
.gab-repo:hover, .gab-act:hover { border-color: var(--gab-accent, #24837b); }
.gab-repo svg, .gab-act svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; flex: none; }
.gab-repo .gab-sel { margin-left: auto; display: inline-flex; align-items: center; gap: 4px; color: var(--gab-accent, #24837b); font-weight: 600; font-size: .85em; white-space: nowrap; }
.gab-repo .gab-sel svg { width: 16px; height: 16px; }
.gab-acts { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.gab-act { justify-content: center; white-space: nowrap; min-width: 0; }
.gab-act.gab-wide { grid-column: 1 / -1; }
.gab-act.gab-danger { color: var(--gab-error, #d14d41); border-color: var(--gab-error, #d14d41); }
.gab-act:disabled { opacity: .55; cursor: not-allowed; }
.gab-form { display: flex; gap: 8px; }
.gab-form input { flex: 1; min-width: 0; min-height: 42px; padding: 0 12px; border-radius: var(--gab-radius, 10px); border: 1px solid var(--gab-line, #cfccbd); background: var(--gab-field, transparent); color: var(--gab-ink, inherit); font: inherit; }
.gab-form input:focus { outline: 2px solid var(--gab-accent, #24837b); outline-offset: -1px; }
.gab-form .gab-act { flex: none; min-width: 48px; padding: 0 14px; color: var(--gab-accent, #24837b); border-color: var(--gab-accent, #24837b); }
.gab-note { margin: 0; color: var(--gab-mute, #878580); font-size: .92em; }
`;
let styled = false;
function addStyles() {
  if (styled || typeof document === 'undefined') return;
  styled = true;
  try { const s = new CSSStyleSheet(); s.replaceSync(CSS); document.adoptedStyleSheets = [...document.adoptedStyleSheets, s]; return; } catch { /* older browsers */ }
  const e = document.createElement('style'); e.textContent = CSS; document.head.append(e);
}

const SVG = 'http://www.w3.org/2000/svg';
const PATHS = {
  folder: 'M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  plus: 'M12 5v14M5 12h14',
  signout: 'M15 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4M10 17l5-5-5-5M15 12H3',
  check: 'M5 12.5l4.5 4.5L19 7.5',
};
const icon = (name) => {
  const s = document.createElementNS(SVG, 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(SVG, 'path'); p.setAttribute('d', PATHS[name]); s.append(p);
  return s;
};
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };

export function createConnect({ auth, onChoose, onSignOut, beforeSignIn, onToken, onInstall, repoName = 'app-data', repoDescription = 'Data for apps built on git-as-backend', tokenHelpUrl, tokenPlaceholder, labels, extra } = {}) {
  addStyles();
  const root = el('div', { className: 'gab-connect-panel' });
  const signIn = createSignIn({ providers: auth.providers, onProvider: (id) => { signIn.setError(''); beforeSignIn?.(id); Promise.resolve(auth.signIn(id)).catch((e) => signIn.setError(e.message)); }, onToken, tokenHelpUrl, tokenPlaceholder, labels, extra });
  const error = el('p', { className: 'gab-error', role: 'alert' });
  const message = (text) => el('div', { className: 'gab-wait', role: 'status' }, el('span', { className: 'gab-spinner', ariaHidden: 'true' }), text);
  let waiting = '', picking = null, token = 0, gone = false;

  const draw = (...kids) => { if (!gone) root.replaceChildren(...kids, error); };
  const showError = (e) => { error.textContent = e ? (e.message ?? String(e)) : ''; };

  async function pick(login, provider) {
    const run = ++token;
    const list = el('div', { className: 'gab-repos' });
    const acts = el('div', { className: 'gab-acts' });
    const lead = el('p', { className: 'gab-lead' }, `Signed in as ${login || 'your account'}`, el('br'), el('b', {}, 'Next: choose a repo for your data.'));
    const choose = (r, info) => onChoose?.({ ...r, provider }, info);
    const rows = (repos) => list.replaceChildren(...repos.map((r) => {
      const b = el('button', { type: 'button', className: 'gab-repo' }, icon('folder'), el('span', {}, r.full), el('span', { className: 'gab-sel' }, icon('plus'), 'Select'));
      b.onclick = () => choose(r, { created: false, existing: true, via: 'select' });
      return b;
    }));
    const install = auth.installUrl?.();
    const add = install ? el('a', { className: 'gab-act', href: install, target: '_blank', rel: 'noreferrer' }, icon('plus'), 'Add existing') : null;
    if (add) add.onclick = () => onInstall?.();
    const make = el('button', { type: 'button', className: 'gab-act' }, icon('plus'), 'New');
    const out = el('button', { type: 'button', className: 'gab-act gab-wide gab-danger' }, icon('signout'), 'Sign out');
    acts.append(...(add ? [add] : []), make, out);

    out.onclick = async () => { try { await auth.signOut(); onSignOut?.(); } catch (e) { showError(e); } api.refresh(); };

    const load = async () => {
      list.replaceChildren(message('Loading your repos…'));
      try {
        const repos = await auth.repos();
        if (run !== token) return [];
        rows(repos);
        if (!repos.length) list.replaceChildren(el('p', { className: 'gab-note' }, 'No repos yet. Press New to create one.'));
        return repos;
      } catch (e) { if (run === token) { list.replaceChildren(); showError(e); } return []; }
    };
    const nameInput = el('input', { value: repoName, ariaLabel: 'Repo name', autocapitalize: 'off', autocomplete: 'off', spellcheck: false, maxLength: 100 });
    const tick = el('button', { type: 'submit', className: 'gab-act', title: 'Create this repo', ariaLabel: 'Create this repo' }, icon('check'));
    const form = el('form', { className: 'gab-form' }, nameInput, tick);
    const hint = el('p', { className: 'gab-note' }, 'Name for your new private repo. A repo you already have with this name is used instead.');
    const naming = el('div', { className: 'gab-repos' }, form, hint);
    naming.hidden = true;
    make.onclick = () => { showError(''); naming.hidden = !naming.hidden; if (!naming.hidden) { nameInput.focus(); nameInput.select(); } };
    nameInput.onkeydown = (e) => { if (e.key === 'Escape') naming.hidden = true; };
    form.onsubmit = async (e) => {
      e.preventDefault();
      const name = nameInput.value.trim();
      if (!/^[A-Za-z0-9._-]+$/.test(name)) return showError('Use letters, numbers, dots, dashes or underscores in the repo name.');
      showError('');
      draw(message('Setting up your repo…'));
      try {
        const have = (await auth.repos()).find((r) => r.full.split('/').pop() === name);
        const made = have ?? await auth.createRepo(name, { description: repoDescription });
        const repos = have ? [have] : await auth.repos().catch(() => []);
        const usable = repos.find((r) => r.id === made.id) ?? (provider === 'github' ? null : made); // a new repo can be missing from the list for a moment; GitHub also needs the app installed on it
        if (usable) return choose(usable, { created: !have, existing: !!have, via: 'new' });
        showError(`Created ${made.full}, but the app cannot reach it yet. Use Add existing and select it.`);
      } catch (err) {
        showError(/already exists/.test(err?.message ?? '') ? `You already have a repo called ${name}, but this app cannot reach it yet.${install ? ' Use Add existing.' : ''}` : err);
      }
      draw(lead, list, acts, naming); await load();
    };
    draw(lead, list, acts, naming);
    await load();
  }

  const api = {
    el: root,
    signIn,
    /** Re-reads the sign-in and shows the right step. */
    async refresh() {
      const run = ++token;
      showError('');
      if (waiting) return draw(message(waiting));
      draw(message('Checking sign-in…'));
      let provider = null;
      try { provider = await auth.active(); } catch (e) { showError(e); }
      if (run !== token) return;
      if (!provider) return draw(signIn.el);
      const login = await auth.login().catch(() => '');
      if (run !== token) return;
      picking = pick(login, provider);
      await picking;
    },
    /** Shows a spinner with this message, for example while a sign-in the address carries is finished. An empty text clears it. */
    wait(text) { waiting = text || ''; if (waiting) { token++; draw(message(waiting)); } else api.refresh(); },
    setError: (e) => showError(e),
    destroy() { gone = true; token++; root.remove(); },
  };
  return api;
}
