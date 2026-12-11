import { createClient, Conflict } from './ghstore.js';
import { createOAuth } from './oauth.js';
import { githubStore, memoryStore, parseRepoUrl, storeFromUrl } from './store.js';
import { mergeRecords, syncFiles } from './merge.js';

// Public values for the GitHub sign-in. Serve this page from an origin listed in the relay's ALLOWED_ORIGINS.
const CONFIG = {
  clientId: 'Iv23li69aGBxYokv1i8f',
  relay: 'https://pages-storage-active.barton-fna.workers.dev',
  appSlug: 'pages-storage-bm',
};

// GitLab and Codeberg sign-in need no relay. Register a public (not confidential) OAuth app on each host and put its Application ID here.
// Redirect addresses to register: the home page below (it forwards back here) and http://127.0.0.1:4173/ for local tests.
const OAUTH = { gitlab: { clientId: 'ffcb956a1702528e0e6c21af6a4d744822ad3d4ff91677bb9919436dec61a263' }, codeberg: { clientId: '9eaa1081-32a6-4969-8ffd-c4e69daa65e2' } };
const HOME = 'https://barton-muller.github.io/';

const NAME = 'git-as-backend-demo';
const FOLDER = 'git-as-backend-demo';
const FILE = 'list.json';
const $ = (id) => document.getElementById(id);
const store = (k, v) => { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* storage blocked */ } };
const load = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const json = (k, d) => { try { return JSON.parse(load(k)) ?? d; } catch { return d; } };
const K = { list: `${NAME}:list`, base: `${NAME}:base`, mode: `${NAME}:mode`, repo: `${NAME}:repo`, auto: `${NAME}:auto`, fake: `${NAME}:fake`, pub: `${NAME}:public`, seen: `${NAME}:seen` };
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
let mode = load(K.mode) || 'local';           // local | demo | github | token | public
let remote = null;                            // the store of the current mode, or null
let gh = null;
const oauth = Object.fromEntries(Object.entries(OAUTH).filter(([, c]) => c.clientId).map(([host, c]) => [host, createOAuth({ host, clientId: c.clientId, redirectUri: location.origin === new URL(HOME).origin ? HOME : undefined, name: NAME })]));
const viaOAuth = () => mode in oauth;
const signedInVia = () => (viaOAuth() ? oauth[mode] : gh);
let publicError = '';
const say = (t, err = false) => { $('msg').textContent = t; $('msg').classList.toggle('err', err); };
const fail = (e) => say(e instanceof Conflict ? 'The repo changed while syncing. Press Sync again.' : (e?.message || String(e)), true);

const fakeRemote = async () => {
  const s = memoryStore();
  const saved = json(K.fake, null);
  if (saved && Object.keys(saved).length) await s.commitElsewhere(saved);
  const commit = s.commit.bind(s);
  s.commit = async (...a) => { const r = await commit(...a); store(K.fake, JSON.stringify(s.files)); return r; };
  s.label = 'the demo remote';
  return s;
};

async function connect() {
  remote = null; publicError = '';
  try {
    if (mode === 'demo') remote = await fakeRemote();
    else if (mode === 'github') {
      gh = createClient({ ...CONFIG, name: NAME });
      await gh.handleReturn();
      if (!(await gh.signedIn())) { mode = 'local'; store(K.mode, null); return; }
      await fillRepos();
      const repo = $('repo').value;
      if (repo) remote = await githubStore(gh, repo, { folder: FOLDER });
    } else if (viaOAuth()) {
      const oa = oauth[mode];
      if (!(await oa.signedIn())) { mode = 'local'; store(K.mode, null); return; }
      await fillRepos();
      if ($('repo').value) remote = await storeFromUrl($('repo').value, { token: () => oa.token(), folder: FOLDER });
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

async function fillRepos() {
  const repos = (viaOAuth() ? await oauth[mode].repos() : await gh.repos()).map((r) => ({ ...r, value: r.url || r.full }));
  $('repo').replaceChildren(...repos.map((r) => new Option(r.full, r.value)));
  const want = load(K.repo);
  if (want && repos.some((r) => r.value === want)) $('repo').value = want;
  return repos;
}
const openRemote = () => (viaOAuth() ? storeFromUrl($('repo').value, { token: () => oauth[mode].token(), folder: FOLDER }) : githubStore(gh, $('repo').value, { folder: FOLDER }));

const writable = () => remote && mode !== 'public';
const label = () => ({ demo: 'the demo remote', github: $('repo').value, gitlab: $('repo').selectedOptions[0]?.textContent, codeberg: $('repo').selectedOptions[0]?.textContent, token: (() => { try { return JSON.parse(sessionStorage.getItem(TOKEN)).url.replace(/^https?:\/\/|\.git$/g, ''); } catch { return 'your repo'; } })(), public: (load(K.pub) || '').replace(/^https?:\/\/|\.git$/g, '') })[mode];

// ---------- sync ----------
let syncing = false, timer = 0, lastSync = load(`${NAME}:last`) ? Number(load(`${NAME}:last`)) : 0, syncError = '';
function schedule() {
  clearTimeout(timer);
  if (writable() && load(K.auto) === '1') timer = setTimeout(sync, 1500);
}
async function sync() {
  if (!writable() || syncing) return;
  syncing = true; syncError = ''; clearTimeout(timer); status();
  const at = version;
  try {
    const result = await syncFiles(remote, { files: { [FILE]: serialise(items) }, base, merge: mergeList, include: (p) => p === FILE, message: 'Update list' });
    const merged = parse(result.files[FILE] ?? serialise({}));
    // edits made while the sync ran are newer: keep them and sync again
    items = at === version ? merged : mergeRecords(items, merged);
    base = result.base;
    dirty = at !== version;
    lastSync = Date.now();
    store(K.base, JSON.stringify(base)); store(`${NAME}:last`, String(lastSync)); persist();
    say(result.pulled.length ? 'Merged changes from the repo.' : result.pushed.length ? 'Saved to the repo.' : 'Already up to date.');
    if (dirty) schedule();
  } catch (e) { syncError = e instanceof Conflict ? 'The repo kept changing. Try again.' : e.message; say(syncError, true); }
  finally { syncing = false; render(); }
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

function status() {
  const dot = $('dot'), text = $('status-text');
  dot.className = 'dot';
  $('sync').hidden = !writable();
  $('sync').disabled = syncing;
  if (mode === 'public') { text.textContent = `Viewing ${label()}, read-only.`; return; }
  if (!writable()) { text.textContent = 'Stored on this device only.'; return; }
  const ago = lastSync ? new Date(lastSync).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : null;
  if (syncing) text.textContent = `Syncing with ${label()}…`;
  else if (syncError) { dot.classList.add('err'); text.textContent = `Not synced: ${syncError}`; }
  else if (dirty) { dot.classList.add('dirty'); text.textContent = `Changes not yet saved to ${label()}.`; }
  else { dot.classList.add('ok'); text.textContent = `In sync with ${label()}${ago ? ` at ${ago}` : ''}.`; }
}

function render() {
  const view = mode === 'public';
  $('app').hidden = view; $('viewer').hidden = !view;
  $('local-note').hidden = mode !== 'local';
  const n = renderItems($('items'), items, false);
  $('empty').hidden = n > 0;
  status();
  // settings
  const conn = mode !== 'local';
  $('conn-choices').hidden = conn;
  $('disconnect').hidden = !conn;
  $('conn-now').textContent = { local: 'This device only.', demo: 'Offline demo: a pretend remote kept in this browser.', github: `GitHub, signed in as ${loginName}.`, gitlab: `GitLab, signed in as ${loginName}.`, codeberg: `Codeberg, signed in as ${loginName}.`, token: `Token connection to ${label()}.`, public: `Viewing a public repo, read-only: ${label()}.` }[mode];
  $('sec-repo').hidden = mode !== 'github' && !viaOAuth();
  $('install').hidden = mode !== 'github';
  $('sec-sync').hidden = !writable();
  $('other').hidden = mode !== 'demo';
  $('auto').checked = load(K.auto) === '1';
  $('sync2').disabled = syncing;
  [...document.querySelectorAll('.sec')].filter((s) => !s.hidden && s.querySelector('.num')).forEach((s, i) => { s.querySelector('.num').textContent = i + 1; });
}
let loginName = '';

// ---------- public viewer ----------
async function showPublic() {
  $('viewer-name').textContent = label();
  $('viewer-text').hidden = true;
  let files;
  try { files = Object.entries((await remote.fetch()).files).sort(([a], [b]) => a.localeCompare(b)); } catch (e) { return fail(e); }
  const listFile = files.find(([p]) => p === `${FOLDER}/${FILE}` || p === FILE);
  $('viewer-list').hidden = true;
  if (listFile) {
    try { renderItems($('viewer-items'), parse(await remote.read(listFile[1])), true); $('viewer-list').hidden = false; } catch { /* not ours */ }
  }
  $('viewer-files').replaceChildren(...files.slice(0, 200).map(([p, fid]) => {
    const li = el('li', { textContent: p });
    li.onclick = async () => {
      try { const t = await remote.read(fid); $('viewer-text').textContent = t.length > 20000 ? `${t.slice(0, 20000)}\n…` : t; $('viewer-text').hidden = false; } catch (e) { fail(e); }
    };
    return li;
  }));
  if (files.length > 200) $('viewer-files').append(el('li', { textContent: `…and ${files.length - 200} more` }));
}

// ---------- wiring ----------
const go = (page) => { location.hash = `#/${page}`; };
const route = () => {
  const settings = location.hash === '#/settings';
  $('page-list').hidden = settings; $('page-settings').hidden = !settings;
  $('tab-list').ariaCurrent = settings ? null : 'page'; $('tab-settings').ariaCurrent = settings ? 'page' : null;
};
addEventListener('hashchange', () => { say(''); route(); });
$('tab-list').onclick = () => go('list'); $('tab-settings').onclick = () => go('settings');
document.querySelectorAll('[data-go]').forEach((b) => { b.onclick = () => go(b.dataset.go); });
document.querySelectorAll('.q').forEach((b) => { b.onclick = () => { $(b.dataset.hint).hidden = !$(b.dataset.hint).hidden; }; });

$('add').onsubmit = (e) => {
  e.preventDefault();
  const text = $('newtext').value.trim();
  if (!text) return;
  const k = id();
  items[k] = { id: k, text, done: false, updatedAt: now() };
  $('newtext').value = '';
  touch();
};
$('sync').onclick = sync; $('sync2').onclick = sync;
$('auto').onchange = () => { store(K.auto, $('auto').checked ? '1' : '0'); schedule(); };

const setMode = (m) => { base = null; store(K.base, null); lastSync = 0; store(`${NAME}:last`, null); syncError = ''; mode = m; store(K.mode, m === 'local' ? null : m); };
$('signin').onclick = () => { setMode('github'); gh = createClient({ ...CONFIG, name: NAME }); gh.signIn(); };
for (const host of ['gitlab', 'codeberg']) {
  $(`signin-${host}`).hidden = !oauth[host];
  $(`signin-${host}`).onclick = () => { setMode(host); oauth[host].signIn().catch(fail); };
}
$('demo').onclick = async () => {
  setMode('demo'); await connect();
  if (!Object.keys(items).length) {
    for (const t of ['Try editing an item', 'Tick one off', 'Press Sync, then "Edit from another device"']) { const k = id(); items[k] = { id: k, text: t, done: false, updatedAt: now() }; }
    dirty = true; persist();
  }
  render(); go('list'); sync();
};
$('g-connect').onclick = async () => {
  const url = $('g-url').value.trim(), token = $('g-token').value.trim();
  const p = parseRepoUrl(url);
  if (!p || !(token || p.token)) return say('Enter the repo address (https://host/owner/name.git) and a token.', true);
  sessionStorage.setItem(TOKEN, JSON.stringify({ url, branch: $('g-branch').value.trim(), token: token || p.token }));
  $('g-token').value = '';
  setMode('token'); say('Connecting…'); await connect();
  if (mode === 'token') { say(''); render(); go('list'); sync(); }
};
$('p-open').onclick = async () => {
  const url = $('p-url').value.trim();
  if (!parseRepoUrl(url)) return say('Enter a repo address, for example https://github.com/someone/their-data', true);
  store(K.pub, url); setMode('public'); say('Opening…'); await connect();
  if (mode === 'public') { say(''); render(); go('list'); showPublic(); }
};
$('disconnect').onclick = async () => {
  if (mode === 'github' && gh) await gh.signOut();
  if (viaOAuth()) await oauth[mode].signOut();
  sessionStorage.removeItem(TOKEN);
  remote = null; setMode('local'); dirty = Object.keys(items).length > 0; persist(); say('Disconnected. The list stays on this device.'); render();
};
$('repo').onchange = async () => { store(K.repo, $('repo').value); base = null; store(K.base, null); try { remote = await openRemote(); } catch (e) { return fail(e); } render(); sync(); };
$('mkrepo').onclick = async () => {
  $('mkrepo').disabled = true; say('Creating a private repo…');
  try {
    const made = await signedInVia().createRepo('git-as-backend-demo', { description: 'Throwaway repo for the git-as-backend demo' });
    const repos = await fillRepos();
    const want = repos.find((r) => r.full === made.full);
    if (!want) return say(`Created ${made.full}, but the app cannot see it yet. ${mode === 'github' ? 'Use "Choose other repos" and add it.' : 'Reload the list in a moment.'}`);
    $('repo').value = want.value; await $('repo').onchange(); say(`Created ${made.full}.`);
  } catch (e) { fail(e); } finally { $('mkrepo').disabled = false; }
};
$('install').onclick = () => { location.href = gh.installUrl(); };
$('other').onclick = async () => {
  try {
    const snap = await remote.fetch();
    const text = snap.files[FILE] ? await remote.read(snap.files[FILE]) : null;
    const theirs = text ? parse(text) : {};
    const k = id();
    theirs[k] = { id: k, text: `Added from another device at ${new Date().toLocaleTimeString()}`, done: false, updatedAt: now() };
    await remote.commitElsewhere({ [FILE]: serialise(theirs) });
    say('Another device added an item to the remote. Press Sync now to merge it.');
  } catch (e) { fail(e); }
};
$('raw-load').onclick = async () => {
  try {
    const snap = await remote.fetch();
    const text = snap.files[FILE] ? await remote.read(snap.files[FILE]) : '(the file is not in the repo yet)';
    $('raw-text').textContent = text; $('raw-text').hidden = false;
  } catch (e) { fail(e); }
};
$('export').onclick = () => {
  const a = el('a', { href: URL.createObjectURL(new Blob([serialise(items)], { type: 'application/json' })), download: 'list.json' });
  a.click(); URL.revokeObjectURL(a.href);
};
$('clear').onclick = () => { if (!confirm('Remove the list from this device?')) return; items = {}; base = null; store(K.base, null); dirty = false; persist(); render(); say('Cleared on this device.'); };

// ---------- start ----------
if (!CONFIG.clientId || !CONFIG.relay) { $('signin').disabled = true; $('cfg-note').hidden = false; }
for (const [host, oa] of Object.entries(oauth)) {
  try { if (await oa.handleReturn()) { mode = host; store(K.mode, host); location.hash = '#/settings'; } } catch (e) { say(e.message, true); }
}
if (!viaOAuth() && (new URLSearchParams(location.search).has('code') || new URLSearchParams(location.search).has('installation_id'))) { mode = 'github'; store(K.mode, 'github'); location.hash = '#/settings'; }
await connect();
if (mode === 'github' && gh) loginName = (await gh.login().catch(() => '')) || '';
if (viaOAuth()) loginName = (await oauth[mode].login().catch(() => '')) || '';
route();
render();
if (mode === 'public' && remote) showPublic();
else if ((mode === 'github' || viaOAuth()) && !remote) { say(publicError || (mode === 'github' ? 'Signed in. Create a private test repo, or choose repos you already have.' : 'Signed in. Create a private test repo, or pick one you have.'), !!publicError); if (location.hash !== '#/settings') go('settings'); }
else if (writable() && (dirty || !base)) sync();
