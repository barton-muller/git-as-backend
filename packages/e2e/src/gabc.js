// Sharing a vault through git-as-backend-central. The relay moves ciphertext: it is trusted with neither data nor keys.
//
// It is given a repo token and the share's secret on every call, so two rules are enforced here, before anything reaches it:
//   - the token must be for one private repo (token.js)
//   - a link opens the relay's door only and has no place for a key. The vault's code goes another way.
import { Conflict } from 'git-as-backend/store';
import { concat, hex, utf8 } from './bytes.js';
import { NotAllowed } from './errors.js';
import { checkToken } from './token.js';

async function post(endpoint, path, body) {
  const res = await fetch(endpoint + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => null);
  if (res.ok) return data;
  if (data?.error === 'conflict') throw new Conflict();
  if (data?.error === 'not_permitted') throw new NotAllowed('This share does not allow that.');
  throw Object.assign(new Error(`git-as-backend-central: ${data?.error ?? res.status}`), { code: data?.error });
}

// -> { shareId, secret }. permission: 'read', 'rw' or inboxPermission()
export async function createShare(endpoint, { repoUrl, folder, token, permission }) {
  await checkToken(repoUrl, token);
  return post(endpoint, '/shares', { repoUrl, folder, hostToken: token, permission, ownerId: 'owner' });
}
export const revokeShare = (endpoint, { shareId, secret }) => post(endpoint, `/shares/${shareId}/revoke`, { secret });

// One person's access to a vault: a share of their own at the relay and a code of their own. -> { share, code }
// Send shareLink(page, share) and the code by different routes. The share is kept in the vault, for removePerson on any device.
export async function invitePerson(vault, endpoint, { repoUrl, folder, token, role, name }) {
  const share = await createShare(endpoint, { repoUrl, folder, token, permission: role === 'writer' ? 'rw' : 'read' });
  try { return { share, code: await vault.invite(role, { name, share }) }; }
  catch (e) { await revokeShare(endpoint, share).catch(() => {}); throw e; }
}
// `person`: one of vault.members(). First the relay, so they can no longer write, then the key. Safe to repeat.
export async function removePerson(vault, endpoint, person) {
  await revokeShare(endpoint, person.info.share);
  await vault.revoke(person.id);
}

// The id git gives a text
const gitBlobId = async (s) => {
  const body = utf8(s);
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-1', concat(utf8(`blob ${body.length}\0`), body))));
};

// A share as a git-as-backend store
export function gabcStore(endpoint, { shareId, secret }) {
  let session;
  let paths = {}; // content id -> path
  const join = async () => (await post(endpoint, `/shares/${shareId}/join`, { secret })).sessionToken;
  async function proxy(op, opArgs) {
    const call = async () => post(endpoint, `/shares/${shareId}/proxy`, { sessionToken: session ??= await join(), secret, op, opArgs });
    try { return await call(); } catch (e) {
      if (e.code !== 'unauthorized') throw e;
      session = undefined; // expired
      return call();
    }
  }
  return {
    host: 'gabc',
    capabilities: { createOnEmpty: false, concurrency: 'branch' },
    repoInfo: async () => ({ defaultBranch: 'main', canWrite: undefined }),
    ensureBranch: async () => false,
    async fetch() {
      const snap = await proxy('read');
      paths = Object.fromEntries(Object.entries(snap.files).map(([path, id]) => [id, path]));
      return snap;
    },
    async read(id) {
      const body = (await proxy('readFiles', { paths: [paths[id]] })).files[paths[id]];
      if (body === undefined || (await gitBlobId(body)) !== id) throw new Conflict(); // the relay reads by path, and the file moved on
      return body;
    },
    commit: (expected, changes, message) => proxy('write', { changes, message, expectedRevision: expected }),
  };
}

export function shareLink(page, { shareId, secret }) {
  const url = new URL(page);
  url.hash = `gabe=${shareId}.${secret}`;
  return url.href;
}
export function parseShareLink(link) {
  const [, shareId, secret] = /#gabe=([\w-]+)\.([\w-]+)$/.exec(link) ?? [];
  return shareId ? { shareId, secret } : null;
}
