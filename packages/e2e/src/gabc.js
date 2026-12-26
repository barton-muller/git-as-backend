// git-as-backend-central as a store. The relay moves ciphertext: it is trusted with neither data nor keys.
//
// It is given a repo token and the share's secret on every call, so two rules are enforced here, before anything reaches it:
//   - the token must be for one private repo (token.js)
//   - a link opens the relay's door only and has no place for a key. The vault's code goes another way.
import { Conflict } from 'git-as-backend/store';
import { gitBlobId } from './bytes.js';
import { NotAllowed } from './errors.js';
import { checkToken } from './token.js';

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

// -> { shareId, secret }. permission: 'read', 'rw' or inboxPermission(). ownerId: any name for you, kept by the relay.
export async function createShare(endpoint, { repoUrl, token, permission, ownerId, folder = '' }, fetchImpl = globalFetch) {
  await checkToken(repoUrl, token, fetchImpl);
  return post(endpoint, '/shares', { repoUrl, hostToken: token, permission, ownerId, folder }, fetchImpl);
}

// One person's access to a vault: a share of their own at the relay and a code of their own.
// -> { share, code, member }. Send shareLink(page, share) and the code by different routes. Keep share and member to remove them.
export async function invitePerson(vault, { endpoint, repoUrl, token, ownerId, folder, role = 'reader', name }, fetchImpl = globalFetch) {
  const share = await createShare(endpoint, { repoUrl, token, ownerId, folder, permission: role === 'reader' ? 'read' : 'rw' }, fetchImpl);
  try {
    const { code, member } = await vault.invite({ role, name });
    return { share, code, member };
  } catch (e) { await revokeShare(endpoint, share, fetchImpl).catch(() => {}); throw e; }
}
// First the relay, so they can no longer write, then the key.
export async function removePerson(vault, { endpoint, share, member }, fetchImpl = globalFetch) {
  await revokeShare(endpoint, share, fetchImpl);
  await vault.revoke(member);
}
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
export function shareLink(page, { shareId, secret }) {
  if (![shareId, secret].every((x) => PART.test(x))) throw new NotAllowed('A link needs a share id and its secret.');
  const url = new URL(page);
  url.hash = `gabe=${shareId}.${secret}`;
  return url.href;
}
export function parseShareLink(link) {
  const [, shareId, secret] = /#gabe=([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(link) ?? [];
  return shareId ? { shareId, secret } : null;
}
