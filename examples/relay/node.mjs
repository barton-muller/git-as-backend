// The relay as a plain Node server (Node 18 or newer), for a VPS, a container, Fly.io, Railway, Render, a Raspberry Pi, or behind
// any reverse proxy. Run:  GITHUB_CLIENT_ID=… GITHUB_CLIENT_SECRET=… ALLOWED_ORIGINS=https://you.github.io node examples/relay/node.mjs
// Put it behind HTTPS (Caddy, nginx, or your host's proxy) and use that address as `relay`.
import { createServer } from 'node:http';
import relay from '../../index.js';

export function serve({ port = Number(process.env.PORT) || 8787, env = process.env } = {}) {
  return createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const proto = req.headers['x-forwarded-proto'] || 'http';
    const request = new Request(`${proto}://${req.headers.host}${req.url}`, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) });
    const r = await relay.fetch(request, env);
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
  }).listen(port);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const server = serve();
  server.on('listening', () => console.log(`relay listening on ${server.address().port}`));
}
