// git-as-backend-central as a store, and links that carry an encryption key next to a share.
//
// The relay is given `secret` on every call, so the secret can never double as the encryption key. The link therefore holds
// both, in the fragment (which browsers do not send), and only `shareId` and `secret` are ever passed to the relay.
import { Conflict } from 'git-as-backend/store';
import { gitBlobId } from './bytes.js';
import { NotAllowed } from './errors.js';

async function post(endpoint, path, body, fetchImpl) {
  const res = await fetchImpl(`${endpoint.replace(/\/+$/, '')}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => null);
  if (res.ok) return data;
  if (data?.error === 'conflict') throw new Conflict();
  const e = data?.error === 'not_permitted' ? new NotAllowed('This share does not allow that.') : new Error(`git-as-backend-central: ${data?.error ?? res.status}`);
  e.code = data?.error;
  throw e;
}
const globalFetch = (...a) => fetch(...a);

// -> { shareId, secret }. options as in POST /shares: repoUrl, hostToken, permission, ownerId, branch?, folder?, mode?
export const createShare = (endpoint, options, fetchImpl = globalFetch) => post(endpoint, '/shares', options, fetchImpl);
export const revokeShare = (endpoint, { shareId, secret }, fetchImpl = globalFetch) => post(endpoint, `/shares/${shareId}/revoke`, { secret }, fetchImpl);

// `token` (string or function) or `callerId` when the share asks who you are.
export function gabcStore({ endpoint, shareId, secret, token, callerId, fetch: fetchImpl = globalFetch }) {
  let session;
  let paths = new Map(); // content id -> paths
  const join = async () => (await post(endpoint, `/shares/${shareId}/join`, { secret, callerId, token: typeof token === 'function' ? await token() : token }, fetchImpl)).sessionToken;
  async function proxy(op, opArgs) {
    for (let again = false; ; again = true) {
      session ??= join().catch((e) => { session = undefined; throw e; });
      const sessionToken = await session;
      try { return await post(endpoint, `/shares/${shareId}/proxy`, { sessionToken, secret, op, opArgs }, fetchImpl); }
      catch (e) { if (again || e.code !== 'unauthorized') throw e; session = undefined; }
    }
  }
  return {
    host: 'gabc',
    capabilities: { createOnEmpty: false, concurrency: 'branch' },
    repoInfo: async () => ({ defaultBranch: 'main', canWrite: undefined }),
    ensureBranch: async () => false,
    async fetch() {
      const snap = await proxy('read');
      paths = new Map(Object.entries(snap.files).map(([p, id]) => [id, p]));
      return snap;
    },
    async read(id) {
      const path = paths.get(id);
      if (path === undefined) throw new Conflict();
      const body = (await proxy('readFiles', { paths: [path] })).files[path];
      if (body === undefined || (await gitBlobId(body)) !== id) throw new Conflict(); // the relay reads by path, and the file moved on
      return body;
    },
    commit: (expected, changes, message) => proxy('write', { changes, message, expectedRevision: expected }),
    idOf: gitBlobId,
  };
}

const PART = /^[A-Za-z0-9_-]+$/;
// key: an invite code (vault), a record key or an inbox public key
export function shareLink(page, { shareId, secret, key }) {
  if (![shareId, secret, key].every((x) => PART.test(x))) throw new NotAllowed('A link needs a share id, its secret and a key.');
  const url = new URL(page);
  url.hash = `gabe=${shareId}.${secret}.${key}`;
  return url.href;
}
export function parseShareLink(link) {
  const m = /#gabe=([^.&]+)\.([^.&]+)\.([^.&]+)$/.exec(link);
  return m && m.slice(1).every((x) => PART.test(x)) ? { shareId: m[1], secret: m[2], key: m[3] } : null;
}
