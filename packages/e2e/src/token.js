// Is a token fit to be given to the relay? It must reach one private repo and nothing else.
//
// Every host has such tokens, and each says something different about the one it is asked with. What a host shows to be too broad is
// refused. What it does not tell counts as fine: the person was asked for a token for this repo only.
import { detectHost, parseRepoUrl } from 'git-as-backend/store';
import { NotAllowed } from './errors.js';

const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

const HOSTS = {
  github: {
    api: () => 'https://api.github.com',
    auth: (t) => `Bearer ${t}`,
    // Sign-in and classic tokens reach every repo of the person, now or later
    refuse: (t) => (/^github_pat_/.test(t) ? null : 'This is not a fine-grained token. It starts with github_pat_.'),
    repo: (path) => `/repos/${path}`,
    isPrivate: (r) => r.private,
    // A fine-grained token sees only the private repos it was given. That it reaches other public ones does not show.
    async other({ ask, path }) {
      return (await ask('/user/repos?visibility=private&per_page=2'))?.map((r) => r.full_name).find((n) => !same(n, path));
    },
  },
  gitlab: {
    api: (origin) => `${origin}/api/v4`,
    auth: (t) => `Bearer ${t}`,
    repo: (path) => `/projects/${encodeURIComponent(path)}`,
    isPrivate: (r) => (r.visibility === undefined ? undefined : r.visibility === 'private'), // 'internal' is open to every account
    async other({ ask, path, repo }) {
      const self = await ask('/personal_access_tokens/self');
      if (Array.isArray(self?.granular_scopes)) { // GitLab 19.5 and later: the exact answer
        const wide = self.granular_scopes.find((s) => !['user', 'instance'].includes(s.access) && !(s.access === 'selected_memberships' && s.project_id === repo.id));
        return wide && 'other projects';
      }
      // A project access token belongs to a bot, any other token with plain scopes to a person with all their projects
      if (self?.scopes?.length && (await ask('/user'))?.bot === false) return 'all your projects';
      return (await ask('/projects?membership=true&visibility=private&simple=true&per_page=2'))?.map((r) => r.path_with_namespace).find((n) => !same(n, path));
    },
  },
  forgejo: {
    api: (origin) => `${origin}/api/v1`,
    auth: (t) => `token ${t}`,
    repo: (path) => `/repos/${path}`,
    isPrivate: (r) => r.private,
    async other({ ask, path }) {
      const name = (await ask('/repos/search?is_private=true&limit=2'))?.data?.map((r) => r.full_name).find((n) => !same(n, path));
      return name && await ask(`/repos/${name}`) ? name : undefined; // being listed is not yet being open to this token
    },
  },
};

export async function checkToken(repoUrl, token, fetchImpl = (...a) => fetch(...a)) {
  const parsed = parseRepoUrl(repoUrl);
  if (!parsed) throw new NotAllowed('Give the full address of the repo, starting with https://.');
  if (parsed.token) throw new NotAllowed('Take the token out of the repo address.');
  if (!token) throw new NotAllowed('Give a token for this repo.');
  const adapter = await detectHost(parsed, fetchImpl);
  const host = HOSTS[adapter.id];
  const path = adapter.repoPath(parsed.segments);
  if (!host || !path) throw new NotAllowed('That is not the address of a repo.');
  const refused = host.refuse?.(token);
  if (refused) throw new NotAllowed(refused);

  const get = (p) => fetchImpl(`${host.api(parsed.origin)}${p}`, { headers: { Authorization: host.auth(token), Accept: 'application/json' }, cache: 'no-store' });
  const ask = async (p) => { try { const res = await get(p); return res.ok ? await res.json() : undefined; } catch { return undefined; } };

  const res = await get(host.repo(path));
  if (res.status === 401) throw new NotAllowed(`${adapter.label} does not accept this token.`);
  if (!res.ok) throw new NotAllowed('This token cannot see that repo.');
  const repo = await res.json();
  if (host.isPrivate(repo) === false) throw new NotAllowed('That repo is not private. Make it private.');
  const other = await host.other({ ask, path, repo });
  if (other) throw new NotAllowed(`This token also reaches ${other}. Make one for ${path} only.`);
}
