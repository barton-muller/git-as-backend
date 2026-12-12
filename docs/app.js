import { Conflict } from './ghstore.js';
import { createAuth } from './auth.js';
import { createSignIn, NAMES } from './signin-ui.js';
import { memoryStore, parseRepoUrl, storeFromUrl } from './store.js';
import { mergeRecords, syncFiles } from './merge.js';

// Public values for the GitHub sign-in. Serve this page from an origin listed in the relay's ALLOWED_ORIGINS.
const CONFIG = {
  clientId: 'Iv23li69aGBxYokv1i8f',
  relay: 'https://pages-storage-active.barton-fna.workers.dev',
  appSlug: 'pages-storage-bm',
};

// GitHub sign-in needs the relay above. GitLab and Codeberg need only a public (not confidential) OAuth app on each host.
// Register the home page below as the redirect address (it forwards back here) and http://127.0.0.1:4173/ for local tests.
const GITLAB = { clientId: 'ffcb956a1702528e0e6c21af6a4d744822ad3d4ff91677bb9919436dec61a263' };
const CODEBERG = { clientId: '9eaa1081-32a6-4969-8ffd-c4e69daa65e2' };
const HOME = 'https://barton-muller.github.io/';

const NAME = 'git-as-backend-demo';
const FOLDER = 'git-as-backend-demo';
const FILE = 'list.json';
const $ = (id) => document.getElementById(id);
const store = (k, v) => { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* storage blocked */ } };
const load = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const json = (k, d) => { try { return JSON.parse(load(k)) ?? d; } catch { return d; } };
const K = { list: `${NAME}:list`, base: `${NAME}:base`, mode: `${NAME}:mode`, repo: `${NAME}:repo`, repoInfo: `${NAME}:repo-info`, fake: `${NAME}:fake`, pub: `${NAME}:public` };
const TOKEN = `${NAME}:git`;

// ---------- the list: records { id, text, done, updatedAt, deleted? }, deletes are tombstones ----------
const now = () => new Date().toISOString();
const id = () => Math.random().toString(36).slice(2, 10);
const clean = (items) => {
  const out = {};
  for (const [k, v] of Object.entries(items && typeof items === 'object' ? items : {})) {
    if (!v || typeof v !== 'object') continue;
    out[k] = { id: k, text: String(v.text ?? '').slice(0, 200), done: v.done === true, updatedAt: String(v.updatedAt ?? ''), ...(v.deleted === true ? { deleted: true } : {}) };
  }
  return out;
};
const parse = (text) => { try { return clean(JSON.parse(text).items); } catch { throw new Error(`${FILE} in the repo is not valid. Fix or delete it in the repo, then sync again.`); } };
const serialise = (items) => `${JSON.stringify({ v: 1, items }, null, 2)}\n`;
const mergeList = (path, _base, local, remote) => (path === FILE ? serialise(mergeRecords(local ? parse(local) : {}, remote ? parse(remote) : {})) : (remote ?? local ?? null));

let items = clean(json(K.list, { items: {} }).items);
let base = json(K.base, null);
let dirty = load(`${NAME}:dirty`) === '1';
let version = 0;
const persist = () => { store(K.list, serialise(items)); store(`${NAME}:dirty`, dirty ? '1' : '0'); };
const touch = () => { version++; dirty = true; persist(); render(); schedule(); };

// ---------- connection ----------
let waiting = ''; // a message while a slow step runs, shown in the cloud box
let mode = load(K.mode) || 'local';           // local | demo | account | token | public
let remote = null;                            // the store of the current mode, or null
let remoteText = null;                        // list.json as the repo holds it, for the box at the bottom
const auth = createAuth({ name: NAME, github: CONFIG, gitlab: GITLAB, codeberg: CODEBERG, redirectUri: location.origin === new URL(HOME).origin ? HOME : undefined });
let provider = null;                          // 'github' | 'gitlab' | 'codeberg' while mode is 'account'
let loginName = '';
let publicError = '';
const say = (t, err = false) => { $('msg').textContent = t; $('msg').classList.toggle('err', err); };
const fail = (e) => say(e instanceof Conflict ? 'The repo changed while syncing. Press Sync again.' : (e?.message || String(e)), true);

const fakeRemote = async () => {
  const s = memoryStore();
  const saved = json(K.fake, null);
  if (saved && Object.keys(saved).length) await s.commitElsewhere(saved);
  const commit = s.commit.bind(s);
  s.commit = async (...a) => { const r = await commit(...a); store(K.fake, JSON.stringify(s.files)); return r; };
  s.label = 'the pretend cloud';
  return s;
};

async function connect() {
  remote = null; remoteText = null; publicError = '';
  try {
    if (mode === 'demo') remote = await fakeRemote();
    else if (mode === 'account') {
      provider = await auth.active();
      if (!provider) { mode = 'local'; store(K.mode, null); return; }
      const saved = json(K.repoInfo, null);
      if (saved && saved.id === load(K.repo)) repoInfo = saved;
      else { repoInfo = null; saveRepo(); await fillRepos(); }
      if (repoInfo) remote = await auth.store(repoInfo.id, { folder: FOLDER, branch: repoInfo.branch });
    } else if (mode === 'token') {
      const c = JSON.parse(sessionStorage.getItem(TOKEN) || 'null');
      if (!c) { mode = 'local'; store(K.mode, null); return; }
      remote = await storeFromUrl(c.url, { token: c.token, branch: c.branch, folder: FOLDER });
    } else if (mode === 'public') {
      remote = await storeFromUrl(load(K.pub) || '', { anonymous: true });
    }
  } catch (e) {
    publicError = e.message;
    if (mode === 'token') sessionStorage.removeItem(TOKEN);
    if (mode === 'token' || mode === 'public') { mode = 'local'; store(K.mode, null); }
    say(publicError, true);
  }
}

let repoInfo = null;                          // { id, full, branch } of the chosen repo, kept so a reload needs no listing
let repoList = [];
const saveRepo = () => { store(K.repo, repoInfo?.id ?? null); store(K.repoInfo, repoInfo ? JSON.stringify(repoInfo) : null); };
async function fillRepos() {
  repoList = await auth.repos();
  renderRepoList();
  return repoList;
}
const folderIcon = () => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'i'); const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'); s.append(p); return s; };
const selectChip = () => { const c = el('span', { className: 'sel' }, 'Select'); c.insertAdjacentHTML('afterbegin', '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>'); return c; };
function renderRepoList() {
  $('repo-list').replaceChildren(...repoList.map((r) => { const b = el('button', { type: 'button' }, folderIcon(), r.full, selectChip()); b.onclick = () => pickRepo(r); return b; }),
    ...(repoList.length ? [] : [el('p', { className: 'mut', textContent: 'No repos yet. Press New.' })]));
}

const writable = () => remote && mode !== 'public';
const tail = (u) => (u || '').replace(/^https?:\/\/|\.git$/g, '');
const label = () => ({ demo: 'the pretend cloud', account: repoInfo?.full, token: (() => { try { return tail(JSON.parse(sessionStorage.getItem(TOKEN)).url); } catch { return 'your repo'; } })(), public: tail(load(K.pub)) })[mode];

// ---------- sync ----------
let syncing = false, again = false, gen = 0, timer = 0, lastSync = load(`${NAME}:last`) ? Number(load(`${NAME}:last`)) : 0, syncError = '';
function schedule() {
  clearTimeout(timer);
  if (writable()) timer = setTimeout(sync, 700);
}
async function sync() {
  if (!writable()) return;
  if (syncing) { again = true; return; }
  syncing = true; again = false; syncError = ''; clearTimeout(timer); render();
  const at = version, g = gen;
  try {
    const result = await syncFiles(remote, { files: { [FILE]: serialise(items) }, base, merge: mergeList, include: (p) => p === FILE, message: 'Update list' });
    if (g !== gen) return; // the connection changed during the sync: its result belongs to the old one
    const text = result.files[FILE] ?? serialise({});
    const merged = parse(text);
    // edits made while the sync ran are newer: keep them and sync again
    items = at === version ? merged : mergeRecords(items, merged);
    remoteText = text;
    base = result.base;
    dirty = at !== version;
    lastSync = Date.now();
    store(K.base, JSON.stringify(base)); store(`${NAME}:last`, String(lastSync)); persist();
    say(result.pulled.length ? 'Merged changes from the repo.' : result.pushed.length ? 'Saved to the repo.' : 'Already up to date.');
    if (dirty) schedule();
  } catch (e) { syncError = e instanceof Conflict ? 'The repo kept changing. Try again.' : e.message; say(syncError, true); }
  finally { syncing = false; render(); if (again || g !== gen) { again = false; setTimeout(sync, 0); } }
}

async function refreshJson() {
  if (!writable()) return render();
  try {
    const snap = await remote.fetch();
    remoteText = snap.files[FILE] ? await remote.read(snap.files[FILE]) : null;
  } catch (e) { fail(e); }
  render();
}

// ---------- rendering ----------
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const trash = () => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('width', '18'); s.setAttribute('height', '18'); s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '2'); s.setAttribute('stroke-linecap', 'round'); const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3'); s.append(p); return s; };
let editing = null;

function renderItems(target, list, readOnly) {
  const live = Object.values(list).filter((x) => !x.deleted).sort((a, b) => (a.done - b.done) || a.updatedAt.localeCompare(b.updatedAt) * -1);
  target.replaceChildren(...live.map((x) => {
    const li = el('li', { className: x.done ? 'done' : '' });
    const box = el('input', { type: 'checkbox', checked: x.done, disabled: readOnly, ariaLabel: `Done: ${x.text}` });
    li.append(box);
    if (!readOnly && editing === x.id) {
      const input = el('input', { type: 'text', value: x.text, ariaLabel: 'Edit item', maxLength: 200 });
      const done = (save) => { editing = null; if (save && input.value.trim() && input.value !== x.text) { items[x.id] = { ...x, text: input.value.trim(), updatedAt: now() }; touch(); } else render(); };
      input.onkeydown = (e) => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); };
      input.onblur = () => done(true);
      li.append(input);
      queueMicrotask(() => input.focus());
    } else {
      const t = el('span', { className: 't', textContent: x.text });
      if (!readOnly) t.onclick = () => { editing = x.id; render(); };
      li.append(t);
    }
    if (!readOnly) {
      box.onchange = () => { items[x.id] = { ...x, done: box.checked, updatedAt: now() }; touch(); };
      const del = el('button', { className: 'ico', type: 'button', ariaLabel: `Delete ${x.text}` }, trash());
      del.onclick = () => { items[x.id] = { ...x, deleted: true, updatedAt: now() }; touch(); };
      li.append(del);
    }
    return li;
  }));
  return live.length;
}

let shown = null; // the file chosen in the public viewer: { path, text }

function render() {
  const n = renderItems($('items'), items, false);
  $('empty').hidden = n > 0;

  // status line in the local box
  const dot = $('dot'), text = $('status-text');
  dot.className = 'dot';
  $('sync').disabled = syncing; $('sync').classList.toggle('spin', syncing);
  const ago = lastSync ? new Date(lastSync).toLocaleTimeString() : null;
  if (!writable()) text.textContent = 'Stored on this device only.';
  else if (syncing) text.textContent = 'Syncing…';
  else if (syncError) { dot.classList.add('err'); text.textContent = `Not synced: ${syncError}`; }
  else if (dirty) { dot.classList.add('dirty'); text.textContent = 'Saving…'; }
  else { dot.classList.add('ok'); text.textContent = 'Saved to the cloud.'; }
  $('conn-time').textContent = syncError ? syncError : syncing ? 'Syncing…' : ago ? `Synced ${ago}` : 'Not synced yet';
  $('conn-check').hidden = !!syncError || syncing || !ago;

  // sign-in pages and relay, lit when this connection uses them
  const gh = mode === 'account' && provider === 'github';
  const direct = mode === 'account' && provider !== 'github';
  $('box-auth').classList.toggle('on', mode === 'account'); $('box-auth').classList.toggle('off', mode !== 'account');
  $('box-relay').classList.toggle('on', gh); $('box-relay').classList.toggle('off', !gh);
  $('auth-note').textContent = waiting ? waiting : mode === 'account' ? `Signed in through ${NAMES[provider]}.` : mode === 'token' ? 'Not used: you pasted a token.' : 'Not used yet.';
  $('relay-note').textContent = gh ? 'Swapped the code for a token. Renews it every 8 hours.' : direct ? 'Not used: the page swaps the code itself.' : 'Only for GitHub sign-in.';

  // the repo box
  const connected = mode === 'demo' || mode === 'account' || mode === 'token';
  $('cloud-wait').hidden = !waiting; $('wait-text').textContent = waiting;
  $('cloud-out').hidden = mode !== 'local' || !!waiting;
  $('cloud-in').hidden = !connected || !!waiting;
  $('viewer').hidden = mode !== 'public';
  $('cloud-sub').textContent = connected ? label() || (mode === 'account' ? 'choose a repo' : '') : mode === 'public' ? `${label()} (read-only)` : 'not connected';
  $('conn-repo').textContent = label() || 'no repo yet';
  $('conn-who').textContent = { demo: 'Kept in this browser, no account needed', account: loginName ? `Signed in as ${loginName}` : `Signed in with ${NAMES[provider] ?? 'your account'}`, token: 'Connected with an access token' }[mode] ?? '';
  $('sync').hidden = !writable(); $('copyai').hidden = !writable() || !remote;
  $('choose').hidden = mode !== 'account';
  const picking = mode === 'account' && !repoInfo;
  $('pick').hidden = !picking; $('conn-view').hidden = picking;
  $('pick-who').textContent = loginName ? `Signed in as ${loginName}.` : 'Signed in.';
  $('disconnect').classList.toggle('wide', mode !== 'account');
  $('install').hidden = provider !== 'github';
  $('other').hidden = mode !== 'demo';
  $('disconnect').lastElementChild.textContent = mode === 'account' ? 'Sign out' : 'Disconnect';

  // what is stored
  const pre = $('raw-text');
  const real = mode === 'public' ? shown?.text : remoteText;
  $('json-name').textContent = mode === 'public' ? shown?.path ?? 'a file in the repo' : `${FOLDER}/${FILE}`;
  $('json-sub').textContent = mode === 'public' ? '' : connected ? (label() ? `in ${label()}` : '') : 'not stored yet, this is what would be';
  pre.textContent = real ?? (mode === 'public' ? 'Pick a file above.' : connected ? (mode === 'account' && !repoInfo ? '(choose a repo first)' : '(the file is not in the repo yet)') : serialise(items));
  pre.classList.toggle('dim', real == null && mode !== 'public');
}

// ---------- public viewer ----------
async function showPublic() {
  $('viewer-name').textContent = label();
  shown = null;
  let files;
  try { files = Object.entries((await remote.fetch()).files).sort(([a], [b]) => a.localeCompare(b)); } catch (e) { return fail(e); }
  $('viewer-files').replaceChildren(...files.slice(0, 200).map(([p, fid]) => {
    const li = el('li', { textContent: p });
    li.onclick = async () => {
      try { const t = await remote.read(fid); shown = { path: p, text: t.length > 20000 ? `${t.slice(0, 20000)}\n…` : t }; render(); } catch (e) { fail(e); }
    };
    return li;
  }));
  const own = files.find(([p]) => p === `${FOLDER}/${FILE}` || p === FILE);
  if (own) { try { shown = { path: own[0], text: await remote.read(own[1]) }; } catch { /* not ours */ } }
  if (files.length > 200) $('viewer-files').append(el('li', { textContent: `…and ${files.length - 200} more` }));
  render();
}

// ---------- wiring ----------
$('add').onsubmit = (e) => {
  e.preventDefault();
  const text = $('newtext').value.trim();
  if (!text) return;
  const k = id();
  items[k] = { id: k, text, done: false, updatedAt: now() };
  $('newtext').value = '';
  touch();
};
$('sync').onclick = sync;

const setMode = (m) => { gen++; base = null; store(K.base, null); lastSync = 0; store(`${NAME}:last`, null); syncError = ''; shown = null; mode = m; store(K.mode, m === 'local' ? null : m); };
const signin = createSignIn({
  providers: auth.providers,
  onProvider: (pid) => { setMode('account'); auth.signIn(pid).catch((e) => signin.setError(e.message)); },
  onToken: ({ url, token, branch }) => connectToken(url, token, branch),
  tokenHelpUrl: 'https://github.com/barton-muller/git-as-backend/blob/main/docs/OAUTH-APPS.md#access-tokens',
});
$('signin-host').append(signin.el);
const demoBtn = el('button', { type: 'button', className: 'gab-btn', id: 'demo' }, 'Try it with a pretend cloud');
demoBtn.insertAdjacentHTML('afterbegin', '<svg viewBox="0 0 24 24" width="20" height="20" style="fill:none" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="1.6 2.4" aria-hidden="true"><path d="M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 17.8 8.6 4.8 4.8 0 0 1 17 18z"/></svg>');
signin.el.querySelector('.gab-tok').before(demoBtn);

$('demo').onclick = async () => {
  setMode('demo'); await connect();
  if (!Object.keys(items).length) {
    for (const t of ['Try editing an item', 'Tick one off', 'Press Sync, then "Edit from another device"']) { const k = id(); items[k] = { id: k, text: t, done: false, updatedAt: now() }; }
    dirty = true; persist();
  }
  render(); sync();
};
async function connectToken(url, token, branch) {
  const p = parseRepoUrl(url);
  if (!p || !(token || p.token)) return signin.setError('Enter the repo address (https://host/owner/name.git) and a token.');
  sessionStorage.setItem(TOKEN, JSON.stringify({ url, branch, token: token || p.token }));
  setMode('token'); say('Connecting…'); await connect();
  if (mode === 'token') { say(''); render(); sync(); } else signin.setError(publicError);
}
$('pubtoggle').onclick = () => { $('pubform').hidden = !$('pubform').hidden; };
$('p-open').onclick = async () => {
  const url = $('p-url').value.trim();
  if (!parseRepoUrl(url)) return say('Enter a repo address, for example https://github.com/someone/their-data', true);
  store(K.pub, url); setMode('public'); say('Opening…'); await connect();
  if (mode === 'public') { say(''); render(); showPublic(); }
};
const leave = async () => {
  if (mode === 'account') await auth.signOut();
  sessionStorage.removeItem(TOKEN);
  remote = null; remoteText = null; provider = null; repoInfo = null; saveRepo(); setMode('local'); dirty = Object.keys(items).length > 0; persist(); say('Disconnected. The list stays on this device.'); render();
};
$('disconnect').onclick = leave; $('viewer-close').onclick = leave;
async function pickRepo(r) {
  repoInfo = r; saveRepo(); gen++;
  base = null; store(K.base, null); remoteText = null; lastSync = 0;
  try { remote = await auth.store(r.id, { folder: FOLDER, branch: r.branch }); } catch (e) { return fail(e); }
  render(); sync();
}
$('choose').onclick = async () => {
  gen++; repoInfo = null; saveRepo(); remote = null; remoteText = null; base = null; store(K.base, null); lastSync = 0; syncError = '';
  render();
  try { await fillRepos(); } catch (e) { fail(e); }
};
$('pick-out').onclick = leave;
$('mkrepo').onclick = async () => {
  $('mkrepo').disabled = true; say(''); waiting = 'Setting up your app-data repo…'; render();
  try {
    const had = (await fillRepos()).find((r) => r.full.split('/').pop() === 'app-data');
    const made = had ?? await auth.createRepo('app-data', { description: 'Data for apps built on git-as-backend' });
    const repos = had ? repoList : await fillRepos();
    const want = repos.find((r) => r.id === made.id) ?? (provider === 'github' ? null : made); // elsewhere a new repo can be missing from the list for a moment
    if (!want) return say(`Created ${made.full}, but the app cannot see it yet. ${provider === 'github' ? 'Use "Add existing" and add it.' : 'Reload the list in a moment.'}`);
    await pickRepo(want); say(had ? `Using ${made.full}.` : `Created ${made.full}.`);
  } catch (e) { fail(e); } finally { $('mkrepo').disabled = false; waiting = ''; render(); }
};
$('install').onclick = () => { location.href = auth.installUrl(); };
$('other').onclick = async () => {
  try {
    const snap = await remote.fetch();
    const text = snap.files[FILE] ? await remote.read(snap.files[FILE]) : null;
    const theirs = text ? parse(text) : {};
    const k = id();
    theirs[k] = { id: k, text: `Added from another device at ${new Date().toLocaleTimeString()}`, done: false, updatedAt: now() };
    await remote.commitElsewhere({ [FILE]: serialise(theirs) });
    say('Another device added an item to the remote. Press Sync now to merge it.');
    await refreshJson();
  } catch (e) { fail(e); }
};
$('copyai').onclick = async () => {
  const branch = repoInfo?.branch || '';
  const clone = mode === 'account' && repoInfo ? (provider === 'github' ? `https://github.com/${repoInfo.full}.git` : repoInfo.id) : '';
  const brief = `Help me manage my list. It is stored as JSON in a git repo and shown in the "git-as-backend demo" page (https://barton-muller.github.io/git-as-backend/): a plain list of items I can tick off.

Repo: ${label()}
Branch: ${branch || 'the default branch'}
${clone ? `Clone: git clone ${branch ? `--branch ${branch} ` : ''}${clone}\n` : ''}Sign in to the git host on this computer first (for example with: gh auth login), so git can push to this private repo. Do not write credentials into any file or commit.
The page's file is ${FOLDER}/${FILE} (other apps may use other folders in the repo). Work inside that folder.

What I might ask for:
- Add, rename, tick off or remove items.
- Tidy the list, or tell me what is still open.

How to work:
1. Clone the repo and stay on ${branch || 'the default branch'}. Run git pull before you start. The page also commits here.
2. Edit ${FOLDER}/${FILE}. Keep it valid JSON and keep the format below.
3. Commit with a short message and push. The page picks the change up the next time it syncs.
4. Tell me what you changed.

What the data means:
- {"v":1,"items":{"<id>":{"id":"<id>","text":"...","done":false,"updatedAt":"<ISO time>"}}}
- Never remove records. Delete by setting "deleted": true on the record. Set updatedAt to the current time on every record you change. The page merges per record and the newest updatedAt wins.
- Leave records you did not mean to change exactly as they are.

More: https://github.com/barton-muller/git-as-backend#readme
`;
  try { await navigator.clipboard.writeText(brief); say('Copied. Paste it into your AI chat or coding agent.'); } catch { say('Could not copy. Select the text yourself.', true); }
};
$('clear').onclick = () => { if (!confirm('Remove the list from this device?')) return; gen++; items = {}; base = null; store(K.base, null); dirty = false; persist(); render(); sync(); say('Cleared on this device.'); };

// keep in step without a button: on return, focus, reconnect, on leaving, and every 30 s while open (also retries after an error)
const autoSync = () => { if (writable() && !syncing) sync(); };
document.addEventListener('visibilitychange', autoSync);
addEventListener('focus', autoSync); addEventListener('online', autoSync);
setInterval(() => document.visibilityState === 'visible' && autoSync(), 30000);

// ---------- start ----------
if (!auth.providers.includes('github')) $('cfg-note').hidden = false;
if (/[?&](code|error)=/.test(location.search)) { waiting = 'Signing in…'; render(); }
try { if (await auth.handleReturn()) { mode = 'account'; store(K.mode, 'account'); } } catch (e) { say(e.message, true); }
if (waiting && mode === 'account') { waiting = 'Signed in. Loading your repos…'; render(); }
await connect();
if (mode === 'account') loginName = (await auth.login().catch(() => '')) || '';
waiting = '';
render();
if (mode === 'public' && remote) showPublic();
else if (mode === 'account' && !remote) say(publicError || '', !!publicError);
else if (writable() && (dirty || !base)) sync();
