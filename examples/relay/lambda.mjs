// The relay as an AWS Lambda function behind a Function URL (or API Gateway HTTP API, payload format 2.0).
// Bundle this file with ../../index.js (esbuild --bundle --platform=node --format=esm), set GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET and
// ALLOWED_ORIGINS as environment variables, and use the function URL as `relay`. Leave the URL's own CORS setting off: the relay sets its own.
import relay from '../../index.js';

export async function handler(event, _context, env = process.env) {
  const query = event.rawQueryString ? `?${event.rawQueryString}` : '';
  const method = event.requestContext?.http?.method ?? 'GET';
  const body = event.body && event.isBase64Encoded ? Buffer.from(event.body, 'base64') : event.body;
  const request = new Request(`https://${event.headers?.host ?? 'relay.invalid'}${event.rawPath ?? '/'}${query}`, { method, headers: event.headers, body: ['GET', 'HEAD'].includes(method) ? undefined : body });
  const r = await relay.fetch(request, env);
  return { statusCode: r.status, headers: Object.fromEntries(r.headers), body: await r.text() };
}
