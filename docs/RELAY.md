# Running the relay anywhere

The relay is needed only for **GitHub** sign-in. GitLab, Codeberg and tokens need no relay. It is about 110 lines of standard web code: one `fetch(request, env)` function that uses only `Request`, `Response`, `fetch` and `URL`. It keeps nothing, so it runs on anything that can run a function: any serverless platform, a container, or a small server. Cloudflare Workers is only the one with a deploy button.

It needs three settings, as environment variables or secrets:

| Setting | Value |
|---|---|
| `GITHUB_CLIENT_ID` | The Client ID of your GitHub App |
| `GITHUB_CLIENT_SECRET` | Its client secret. This is the only secret, and the reason the relay exists |
| `ALLOWED_ORIGINS` | The sites that may call it, comma-separated, such as `https://you.github.io` |

Use the relay's public HTTPS address as `relay` in `createAuth()`, and set your GitHub App's *Setup URL* to `<relay>/return`.

| Where | How |
|---|---|
| **Cloudflare Workers** | The deploy button in the [guide](GUIDE.md#2-deploy-the-relay), or `npx wrangler deploy`. Free tier is plenty |
| **Deno Deploy** | `import relay from './index.js'; Deno.serve((req) => relay.fetch(req, Deno.env.toObject()));` |
| **Vercel** | An Edge Function: `import relay from '../index.js'; export const config = { runtime: 'edge' }; export default (req) => relay.fetch(req, process.env);` |
| **Netlify** | An Edge Function: `import relay from '../../index.js'; export default (req) => relay.fetch(req, Deno.env.toObject());` |
| **AWS Lambda** | [`examples/relay/lambda.mjs`](../examples/relay/lambda.mjs) behind a Function URL |
| **Node server, VPS, Docker, Fly.io, Railway, Render** | [`examples/relay/node.mjs`](../examples/relay/node.mjs), behind HTTPS |
| **Bun** | `Bun.serve({ fetch: (req) => relay.fetch(req, process.env) })` |

Check it from a computer: `GET <relay>/` answers `{"name":…,"version":…,"configured":true}`. `configured: false` means a setting is missing.

If you would rather not run any server, skip GitHub sign-in: offer GitLab, Codeberg and the access-token button, which need nothing from you.
