// Run: node worker/test.mjs   (needs Node 18+; GitHub is mocked)
import worker from './index.js';
const { VERSION } = worker;
import { readFileSync, readdirSync } from 'node:fs';

const env = { GITHUB_CLIENT_ID: 'Iv1.public', GITHUB_CLIENT_SECRET: 'shh', ALLOWED_ORIGINS: 'https://me.github.io, http://localhost:5173' };
const seen = [];
globalThis.fetch = async (url, init) => {
  seen.push({ url, body: Object.fromEntries(new URLSearchParams(init.body)) });
  const b = seen[seen.length - 1].body;
  if (b.code === 'bad') return new Response(JSON.stringify({ error: 'bad_verification_code' }), { status: 200 });
  return new Response(JSON.stringify({ access_token: 'ghu_abc', expires_in: 28800, refresh_token: 'ghr_def', refresh_token_expires_in: 15811200, scope: '', token_type: 'bearer', extra: 'dropped' }), { status: 200 });
};
const call = (path, body, origin = 'https://me.github.io', method = 'POST') =>
  worker.fetch(new Request(`https://relay.example${path}`, { method, headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) }, body: body ? JSON.stringify(body) : undefined }), env);

let fails = 0;
const check = (name, ok) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`); if (!ok) fails++; };

let r = await call('/token', { code: 'c1', redirect_uri: 'https://me.github.io/app/', code_verifier: 'v'.repeat(50) });
let j = await r.json();
check('token: 200 and fields', r.status === 200 && j.access_token === 'ghu_abc' && j.refresh_token === 'ghr_def' && j.extra === undefined);
check('token: secret added, verifier passed', seen.at(-1).body.client_secret === 'shh' && seen.at(-1).body.code_verifier === 'v'.repeat(50) && seen.at(-1).body.client_id === 'Iv1.public');
check('token: CORS header for the caller', r.headers.get('Access-Control-Allow-Origin') === 'https://me.github.io');
check('token: no caching', r.headers.get('Cache-Control') === 'no-store');

r = await call('/refresh', { refresh_token: 'ghr_def' });
j = await r.json();
check('refresh: 200', r.status === 200 && j.access_token === 'ghu_abc');
check('refresh: grant type', seen.at(-1).body.grant_type === 'refresh_token' && seen.at(-1).body.refresh_token === 'ghr_def');

r = await call('/token', { code: 'c', redirect_uri: 'https://me.github.io/app/' }, 'https://evil.example');
check('other origin refused', r.status === 403 && r.headers.get('Access-Control-Allow-Origin') === null);
r = await call('/token', { code: 'c', redirect_uri: 'https://me.github.io/app/' }, '');
check('no origin refused', r.status === 403);
r = await call('/token', { code: 'c', redirect_uri: 'https://evil.example/' });
check('redirect on another site refused', r.status === 400);
r = await call('/token', { code: 'bad', redirect_uri: 'https://me.github.io/app/' });
check('GitHub error passed on', r.status === 400 && (await r.json()).error === 'bad_verification_code');
r = await call('/token', { redirect_uri: 'https://me.github.io/app/' });
check('missing code', r.status === 400);
r = await call('/nope', { x: 1 });
check('unknown path', r.status === 404);
r = await call('/token', null, 'https://me.github.io', 'GET');
check('GET refused', r.status === 405);
r = await call('/token', null, 'https://me.github.io', 'OPTIONS');
check('preflight allowed', r.status === 204 && r.headers.get('Access-Control-Allow-Headers') === 'Content-Type');
r = await call('/token', null, 'https://evil.example', 'OPTIONS');
check('preflight refused', r.status === 403);
const n = seen.length;
await worker.fetch(new Request('https://relay.example/token', { method: 'POST', headers: { Origin: 'https://me.github.io' }, body: 'not json' }), env);
check('bad JSON does not reach GitHub', seen.length === n);

const ret = (q) => worker.fetch(new Request(`https://relay.example/return?${q}`), env);
r = await ret('state=' + encodeURIComponent('https://me.github.io/app/#/settings') + '&installation_id=7&setup_action=install');
check('return: redirects to the site with the query', r.status === 302 && r.headers.get('Location') === 'https://me.github.io/app/?installation_id=7&setup_action=install#/settings');
r = await ret('state=' + encodeURIComponent('https://evil.example/') + '&installation_id=7');
check('return: other site refused', r.status === 400 && !r.headers.get('Location'));
r = await ret('installation_id=7');
check('return: no state refused', r.status === 400);
r = await ret('state=' + encodeURIComponent('javascript:alert(1)'));
check('return: odd scheme refused', r.status === 400);

r = await worker.fetch(new Request('https://relay.example/token', { method: 'POST', headers: { Origin: 'https://slash.example', 'Content-Type': 'application/json' }, body: '{}' }), { ...env, ALLOWED_ORIGINS: 'https://slash.example/' });
check('trailing slash in ALLOWED_ORIGINS tolerated', r.status === 400 && (await r.json()).error === 'bad_request');

r = await worker.fetch(new Request('https://relay.example/'), env);
j = await r.json();
check('GET / reports name, version and that it is configured', r.status === 200 && j.name === 'git-as-backend-relay' && j.version === VERSION && j.configured === true);
r = await worker.fetch(new Request('https://relay.example/'), {});
check('GET / says when not configured', (await r.json()).configured === false);
check('version matches package.json', VERSION === JSON.parse(readFileSync(new URL('./package.json', import.meta.url))).version);

for (const f of ['ghstore.js', 'conflict.js', 'merge.js', 'store.js', 'demo.js', ...readdirSync(new URL('./client/hosts/', import.meta.url)).filter((n) => n.endsWith('.js')).map((n) => `hosts/${n}`)]) {
  check(`demo/${f} is a copy of client/${f} (run npm run sync-demo)`, readFileSync(new URL(`./demo/${f}`, import.meta.url), 'utf8') === readFileSync(new URL(`./client/${f}`, import.meta.url), 'utf8'));
}

// the relay on plain Node and on Lambda (global fetch is stubbed above, so talk to the server with node:http)
{
  const http = await import('node:http');
  const call = (port, path, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
    const req = http.request({ port, path, method, headers }, (res) => { let s = ''; res.on('data', (c) => { s += c; }); res.on('end', () => resolve({ status: res.statusCode, text: s })); });
    req.on('error', reject); req.end(body);
  });
  const { serve } = await import('./examples/relay/node.mjs');
  const server = serve({ port: 0, env: { GITHUB_CLIENT_ID: 'Iv1', GITHUB_CLIENT_SECRET: 's', ALLOWED_ORIGINS: 'https://me.github.io' } });
  await new Promise((r) => server.on('listening', r));
  const port = server.address().port;
  const r = await call(port, '/');
  check('Node adapter: GET / reports configured', r.status === 200 && JSON.parse(r.text).configured === true && JSON.parse(r.text).version === VERSION);
  const bad = await call(port, '/token', { method: 'POST', headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' }, body: '{}' });
  check('Node adapter: an origin that is not allowed is refused', bad.status === 403 || bad.status === 400);
  server.close();
  const { handler } = await import('./examples/relay/lambda.mjs');
  const l = await handler({ rawPath: '/', rawQueryString: '', headers: { host: 'x.lambda-url.example' }, requestContext: { http: { method: 'GET' } } }, {}, { GITHUB_CLIENT_ID: 'Iv1', GITHUB_CLIENT_SECRET: 's', ALLOWED_ORIGINS: 'https://me.github.io' });
  check('Lambda adapter: GET / reports configured', l.statusCode === 200 && JSON.parse(l.body).configured === true);
}

// loopback redirects: only when the Worker lists http://127.0.0.1 (or [::1]); then any port
{
  const lb = { ...env, ALLOWED_ORIGINS: `${env.ALLOWED_ORIGINS}, http://127.0.0.1, tauri://localhost` };
  const lcall = (redirect, origin = 'tauri://localhost', e = lb) => worker.fetch(new Request('https://relay.example/token', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ code: 'c', redirect_uri: redirect, code_verifier: 'v'.repeat(50) }) }), e);
  check('loopback redirect on any port allowed when listed', (await lcall('http://127.0.0.1:5555/')).status === 200);
  check('loopback redirect refused when not listed', (await lcall('http://127.0.0.1:5555/', 'https://me.github.io', env)).status === 400);
  check('localhost is not treated as loopback', (await lcall('http://localhost:5555/')).status === 400);
  check('https on 127.0.0.1 is not accepted', (await lcall('https://127.0.0.1:5555/')).status === 400);
  check('the Tauri origin may call the relay when listed', (await lcall('http://127.0.0.1:5555/')).headers.get('Access-Control-Allow-Origin') === 'tauri://localhost');
}

console.log(fails ? `${fails} failed` : 'all passed');
process.exit(fails ? 1 : 0);
