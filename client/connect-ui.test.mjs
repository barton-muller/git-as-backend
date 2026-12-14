// Browser test for connect-ui.js with a fake auth object. Needs Playwright; skipped when it is not installed.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

let chromium;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { console.log('skip connect-ui (playwright not installed)'); process.exit(0); }

let failed = 0;
const check = (name, ok) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`); if (!ok) failed++; };
const file = (n) => readFileSync(new URL(n, import.meta.url), 'utf8');

const browser = await chromium.launch();
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.route('http://t.test/**', (route) => {
  const p = new URL(route.request().url()).pathname;
  if (p === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><body><div id="host"></div>' });
  return route.fulfill({ contentType: 'text/javascript', body: file(`.${p}`) });
});
await page.goto('http://t.test/');
await page.evaluate(async () => {
  const { createConnect } = await import('/connect-ui.js');
  const gate = {};
  const hold = (k) => new Promise((r) => { gate[k] = r; });
  const st = { provider: null, repos: [], calls: [], hold: null, createFails: '', lag: false };
  const auth = {
    providers: ['github', 'gitlab'],
    signIn: async (id) => { st.calls.push(`signIn:${id}`); },
    signOut: async () => { st.provider = null; st.calls.push('signOut'); },
    active: async () => { if (st.hold === 'active') await hold('active'); return st.provider; },
    login: async () => 'alice',
    repos: async () => { if (st.hold === 'repos') await hold('repos'); return st.repos.slice(); },
    createRepo: async (name) => {
      st.calls.push(`create:${name}`);
      if (st.createFails) throw new Error(st.createFails);
      const r = { id: 'n', full: `alice/${name}`, branch: 'main' };
      if (!st.lag) st.repos = [...st.repos, r];
      return r;
    },
    installUrl: () => (st.provider === 'github' ? 'https://github.com/apps/x/installations/new' : null),
  };
  const chosen = [];
  const panel = createConnect({ auth, onChoose: (r, i) => chosen.push([r, i]) });
  document.getElementById('host').append(panel.el);
  Object.assign(window, { st, gate, panel, chosen });
});
const newRepo = async (name) => {
  await page.getByRole('button', { name: 'New' }).click();
  const input = page.getByLabel('Repo name');
  if (name) await input.fill(name);
  await page.getByRole('button', { name: 'Create this repo' }).click();
};
const text = () => page.locator('.gab-connect-panel').innerText();
const count = (sel) => page.locator(sel).count();
const set = (fn, arg) => page.evaluate(fn, arg);

// Checking sign-in spinner, then the buttons
await set(() => { st.hold = 'active'; panel.refresh(); });
check('shows "Checking sign-in…" while waiting', /Checking sign-in/.test(await text()) && (await count('.gab-spinner')) === 1);
await set(() => { st.hold = null; gate.active(); });
await page.waitForSelector('.gab-connect-panel button');
check('signed out shows provider buttons', /GitHub/.test(await text()) && /GitLab/.test(await text()));

// Signed in: spinner while loading repos, then the lead, rows and actions
await set(() => { st.provider = 'github'; st.repos = [{ id: '1', full: 'alice/data', branch: 'main' }]; st.hold = 'repos'; panel.refresh(); });
await page.waitForSelector('.gab-wait');
await page.waitForFunction(() => /Loading your repos/.test(document.querySelector('.gab-connect-panel').innerText));
check('shows "Loading your repos…"', true);
await set(() => { st.hold = null; gate.repos(); });
await page.waitForSelector('.gab-repo');
let t = await text();
check('lead says what to do next', /Signed in as alice/.test(t) && /Next: choose a repo for your data\./.test(t));
check('repo row has a Select chip', /alice\/data/.test(t) && /Select/.test(await page.locator('.gab-repo .gab-sel').innerText()));
check('GitHub shows Add existing + New', (await count('a.gab-act')) === 1 && /New/.test(t));
const so = await page.locator('.gab-danger').boundingBox(), pn = await page.locator('.gab-connect-panel').boundingBox();
check('Sign out spans the full width', Math.abs(so.width - pn.width) < 2);

// Select
await page.locator('.gab-repo').click();
check('Select calls onChoose with via select', await page.evaluate(() => chosen.length === 1 && chosen[0][0].full === 'alice/data' && chosen[0][0].provider === 'github' && chosen[0][1].via === 'select'));

// New shows a name field with app-data and a tick; nothing is created until the tick
await set(() => { st.repos = []; st.calls.length = 0; panel.refresh(); });
await page.waitForSelector('.gab-note');
check('the name field is hidden until New is pressed', !(await page.getByLabel('Repo name').isVisible()));
await page.getByRole('button', { name: 'New' }).click();
check('New opens a name field that says app-data', (await page.getByLabel('Repo name').inputValue()) === 'app-data' && (await page.getByRole('button', { name: 'Create this repo' }).isVisible()));
check('nothing is created before the tick', await page.evaluate(() => !st.calls.some((c) => c.startsWith('create:'))));
await page.getByLabel('Repo name').fill('bad name!');
await page.getByRole('button', { name: 'Create this repo' }).click();
check('an invalid name is refused', /letters, numbers/.test(await text()) && (await page.evaluate(() => !st.calls.some((c) => c.startsWith('create:')))));
await page.getByLabel('Repo name').fill('my-data');
await page.getByRole('button', { name: 'Create this repo' }).click();
await page.waitForFunction(() => chosen.length === 2);
check('a custom name is used', await page.evaluate(() => st.calls.includes('create:my-data') && chosen[1][0].full === 'alice/my-data'));

// New with the default name creates app-data
await set(() => { st.repos = []; panel.refresh(); });
await page.waitForSelector('.gab-note');
check('empty list shows a hint', /No repos yet/.test(await text()));
await newRepo();
await page.waitForFunction(() => chosen.length === 3);
check('New creates app-data and chooses it', await page.evaluate(() => st.calls.includes('create:app-data') && chosen[2][0].full === 'alice/app-data' && chosen[2][1].created === true && chosen[2][1].via === 'new'));

// New reuses an existing app-data
await set(() => { st.calls.length = 0; panel.refresh(); });
await page.waitForSelector('.gab-repo');
await newRepo();
await page.waitForFunction(() => chosen.length === 4);
check('New reuses an existing app-data', await page.evaluate(() => !st.calls.some((c) => c.startsWith('create:')) && chosen[3][1].existing === true && chosen[3][1].created === false));

// Create failure shows the error and keeps the panel usable
await set(() => { st.repos = []; st.createFails = 'boom'; panel.refresh(); });
await page.waitForSelector('.gab-note');
await newRepo();
await page.waitForSelector('[role=alert]:not(:empty)');
check('create failure is shown, panel stays', /boom/.test(await text()) && (await count('.gab-act')) >= 2);

// GitLab: no Add existing, created repo selected even when the list lags
await set(() => { st.provider = 'gitlab'; st.createFails = ''; st.repos = []; panel.refresh(); });
await page.waitForSelector('.gab-note');
check('GitLab has no Add existing', (await count('a.gab-act')) === 0);
const before = await page.evaluate(() => chosen.length);
await set(() => { st.lag = true; });
await newRepo();
await page.waitForFunction((n) => chosen.length === n + 1, before);
check('GitLab selects a created repo missing from the list', await page.evaluate(() => chosen.at(-1)[0].full === 'alice/app-data' && chosen.at(-1)[0].provider === 'gitlab'));

// GitHub with a lagging list: asks for Add existing, does not choose
await set(() => { st.provider = 'github'; st.repos = []; panel.refresh(); });
await page.waitForSelector('.gab-note');
const n2 = await page.evaluate(() => chosen.length);
await newRepo();
await page.waitForSelector('[role=alert]:not(:empty)');
check('GitHub lag asks for Add existing', /Add existing/.test(await text()) && (await page.evaluate(() => chosen.length)) === n2);

// Sign out returns to the buttons
await set(() => { st.lag = false; st.repos = []; panel.refresh(); });
await page.waitForSelector('.gab-danger');
await page.locator('.gab-danger').click();
await page.waitForFunction(() => /GitLab/.test(document.querySelector('.gab-connect-panel').innerText));
check('Sign out returns to the provider buttons', await page.evaluate(() => st.calls.includes('signOut')));

// Provider button calls signIn
await page.getByRole('button', { name: /GitLab/ }).click();
check('provider button calls signIn', await page.evaluate(() => st.calls.includes('signIn:gitlab')));

// wait() shows a message until cleared
await set(() => panel.wait('Signing in…'));
check('wait() shows a spinner message', /Signing in…/.test(await text()) && (await count('.gab-spinner')) === 1);
await set(() => panel.wait(''));
await page.waitForSelector('.gab-connect-panel button');
check('wait("") restores the panel', /GitLab/.test(await text()));

check('no page errors', errors.length === 0);
await browser.close();
if (failed) { console.log(`${failed} failed`); process.exit(1); }
console.log('connect-ui: all passed');
