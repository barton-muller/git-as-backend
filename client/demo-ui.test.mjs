// Browser test of the demo page (demo/) through its real UI: pretend cloud, token form, GitHub sign-in with a mocked relay and API,
// New repo, Change repo, Sign out. Needs Playwright; skipped when it is not installed.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

let chromium;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { console.log('skip demo-ui (playwright not installed)'); process.exit(0); }

let failed = 0;
const check = (name, ok) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`); if (!ok) failed++; };
const root = fileURLToPath(new URL('../demo/', import.meta.url));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = createServer(async (req, res) => {
  const p = normalize(new URL(req.url, 'http://x').pathname).replace(/^(\.\.[/\\])+/, '');
  try { const b = await readFile(join(root, p.endsWith('/') ? `${p}index.html` : p)); res.writeHead(200, { 'content-type': types[extname(p.endsWith('/') ? 'index.html' : p)] ?? 'text/plain' }); res.end(b); } catch { res.writeHead(404); res.end(); }
}).listen(0);
const base = `http://127.0.0.1:${server.address().port}/`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 412, height: 915 } });
const errors = [];
page.on('pageerror', (e) => { errors.push(e.message); if (process.env.DBG) console.log('PAGEERR', e.message); }); page.on('console', (m) => process.env.DBG && console.log(m.type(), m.text()));
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'content-type': 'application/json' };
const json = (r, body, status = 200) => r.fulfill({ status, headers: cors, body: JSON.stringify(body) });
const gh = { repos: [{ full_name: 'me/other', default_branch: 'main', id: 2 }], created: [] };
await page.route(/workers\.dev/, (r) => json(r, { access_token: 'tok', expires_in: 28800, refresh_token: 'r', refresh_token_expires_in: 15000000 }));
await page.route('https://api.github.com/**', (r) => {
  const q = r.request(), u = new URL(q.url());
  if (q.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
  if (u.pathname === '/user') return json(r, { login: 'me' });
  if (u.pathname === '/user/installations') return json(r, { installations: [{ id: 1 }] });
  if (u.pathname.endsWith('/repositories')) return json(r, { repositories: gh.repos });
  if (u.pathname === '/user/repos' && q.method() === 'POST') { const b = { full_name: 'me/app-data', default_branch: 'main', id: 3 }; gh.created.push(b); gh.repos.push(b); return json(r, b, 201); }
  return json(r, { message: 'Not Found' }, 404);
});
await page.route('https://github.com/login/oauth/authorize*', (r) => r.fulfill({ status: 302, headers: { location: `${base}?code=abc&state=${new URL(r.request().url()).searchParams.get('state')}` } }));
const panel = page.locator('#connect-host');
const panelText = () => panel.innerText();

await page.goto(base);
await page.waitForSelector('#connect-host .gab-btn');
const buttons = await page.$$eval('#connect-host .gab-btn', (b) => b.map((x) => x.textContent.trim()));
check('signed out shows GitHub, GitLab, Codeberg, pretend cloud, token', buttons.length === 5 && /pretend cloud/.test(buttons[3]) && /token/.test(buttons[4]));
const dash = await page.$eval('#demo svg', (s) => [getComputedStyle(s).fill, s.getAttribute('stroke-dasharray')]);
check('pretend cloud icon is outlined and dashed', dash[0] === 'none' && !!dash[1]);

// Token form: validation
await page.getByRole('button', { name: /access token/ }).click();
await page.getByRole('button', { name: /^Connect/ }).click().catch(() => {});
check('token form rejects empty input', /Enter the repo address/.test(await panelText()));

// Pretend cloud
await page.reload();
await page.locator('#demo').click();
await page.waitForFunction(() => /Synced/.test(document.getElementById('conn-time').textContent), null, { timeout: 15000 });
check('pretend cloud connects and syncs', (await page.locator('#items li').count()) >= 3 && !(await page.locator('#cloud-in').isHidden()));
await page.locator('#other').click();
await page.waitForFunction(() => [...document.querySelectorAll('#items li')].some((l) => /Added from another device/.test(l.textContent)), null, { timeout: 8000 });
check('a simulated edit from another device appears without pressing Sync', true);
await page.locator('#disconnect').click();
await page.waitForSelector('#connect-host .gab-btn');
check('Disconnect returns to sign-in and keeps the list', (await page.locator('#items li').count()) >= 3 && !(await page.locator('#cloud-out').isHidden()));

// GitHub sign-in: pick view, then New
await page.locator('#connect-host [data-provider=github]').click();
await page.waitForSelector('#connect-host .gab-repo');
let t = await panelText();
check('after sign-in: lead + repo row, no repo chosen yet', /Signed in as me/.test(t) && /Next: choose a repo/.test(t) && /me\/other/.test(t) && /choose a repo/.test(await page.locator('#cloud-sub').innerText()));
await panel.getByRole('button', { name: 'New' }).click();
await panel.getByRole('button', { name: 'Create this repo' }).click();
await page.waitForFunction(() => /app-data/.test(document.getElementById('conn-repo').textContent));
check('New creates app-data and connects it', gh.created.length === 1);

// Change repo shows the picker again; Select picks one
await page.locator('#choose').click();
await page.waitForSelector('#connect-host .gab-repo');
await panel.locator('.gab-repo', { hasText: 'me/other' }).click();
await page.waitForFunction(() => /me\/other/.test(document.getElementById('conn-repo').textContent));
check('Change repo then Select switches repo', true);
await page.waitForTimeout(500);

// Sign out
await page.locator('#disconnect').click();
await page.waitForSelector('#connect-host .gab-btn');
check('Sign out returns to the five buttons', (await page.$$('#connect-host .gab-btn')).length === 5);
check('no page errors', errors.length === 0);
if (errors.length) console.log(errors);

await browser.close(); server.close();
if (failed) { console.log(`${failed} failed`); process.exit(1); }
console.log('demo-ui: all passed');
