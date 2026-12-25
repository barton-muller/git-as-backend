import { fakes } from 'git-as-backend/testing';
import { storeFromUrl } from 'git-as-backend/store';

const URLS = { github: 'https://github.com/me/data', gitlab: 'https://gitlab.com/me/data', forgejo: 'https://codeberg.org/me/data' };
export const HOSTS = Object.keys(URLS);

// A repo on a fake host with one commit, and stores on it (one per device).
export async function repo(host = 'github', folder = 'finance') {
  const server = host === 'github' ? fakes.github() : fakes[host]('me/data', new URL(URLS[host]).origin);
  server.seed({ 'README.md': 'hello' });
  const device = () => storeFromUrl(URLS[host], { token: 'tok', folder, fetch: server.fetch });
  const prefix = folder ? `${folder}/` : '';
  return {
    server, device,
    files: () => Object.fromEntries(Object.entries(server.files()).filter(([p]) => p.startsWith(prefix)).map(([p, t]) => [p.slice(prefix.length), t])),
    // the host (or whoever holds a repo token) writes whatever it likes; null deletes
    tamper: (changes) => server.commitElsewhere(Object.fromEntries(Object.entries(changes).map(([p, t]) => [prefix + p, t]))),
    // makes the repo hold exactly these files again
    restore(files) {
      const now = this.files();
      this.tamper({ ...Object.fromEntries(Object.keys(now).filter((p) => !(p in files)).map((p) => [p, null])), ...files });
    },
  };
}

export async function put(vault, changes) {
  const { revision } = await vault.store.fetch();
  return vault.store.commit(revision, changes);
}
export async function dump(vault) {
  const { files } = await vault.store.fetch();
  return Object.fromEntries(await Promise.all(Object.entries(files).map(async ([p, id]) => [p, await vault.store.read(id)])));
}
