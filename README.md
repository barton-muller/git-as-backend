# git-as-backend

**Remote storage for web apps, using the user's own git repo as the backend. GitHub, GitLab or Codeberg with single-click sign-in. No server to run.** Your page reads and writes files in a git repo the person owns (any Forgejo or Gitea server works too). No database, no passwords. The data stays with its owner, with history, diffs and revert.

[![Live demo](https://img.shields.io/badge/live%20demo-try%20it-24837b)](https://barton-muller.github.io/git-as-backend/)
[![Tests](https://github.com/barton-muller/git-as-backend/actions/workflows/test.yml/badge.svg)](https://github.com/barton-muller/git-as-backend/actions/workflows/test.yml)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue)](LICENSE)
![Dependencies: none](https://img.shields.io/badge/dependencies-none-brightgreen)
![Hosts](https://img.shields.io/badge/hosts-GitHub%20%7C%20GitLab%20%7C%20Codeberg%20%7C%20Forgejo-orange)

Try it in your browser first: the [live demo](https://barton-muller.github.io/git-as-backend/) works with a pretend cloud, or with your own GitHub, GitLab or Codeberg account.

![How sign-in and storage work: the page on the device, the sign-in pages, the relay for GitHub, and the person's own repo](docs/how-it-works.svg#gh-light-mode-only)
![How sign-in and storage work: the page on the device, the sign-in pages, the relay for GitHub, and the person's own repo](docs/how-it-works-dark.svg#gh-dark-mode-only)

It follows the [unhosted](https://unhosted.org/) idea: the app is static and the person's data lives where they choose. [remoteStorage](https://remotestorage.io/) pursued the same goal with a purpose-built protocol. Here the storage is a git host that people already have, which also gives history and files an AI agent can edit.

**Who it is for.** Developers, who get storage without running a backend. The people using their apps need no technical skill: an account on GitHub (or another git host), one button, and a choice of repo. They never see a token, and they don't need to understand git.

**Cross-app and AI.** The data is plain files in a repo the person owns. Several apps can use the same repo, each in its own folder (`<repo>/<app name>/` by default), and an AI agent with access to the repo can read and edit the same data. [Go Find Yourself](https://barton-muller.github.io/find-your-self/) and [PlanHD](https://barton-muller.github.io/planhd/) both work this way. Say "move the figures task to Friday" to an agent and it edits the file. Because the files are shared, apps can also use each other's data when the person points them at the same repo, for example a to-do app and a time tracker working from one task list.

**Read-only sharing.** A public repo can be opened with no sign-in (`storeFromUrl(url, { anonymous: true })`), so an app can show someone else's data, such as a shared trip plan, from a link.

There are four ways for a person to connect, and the same data calls work with all of them. [`createAuth()`](docs/GUIDE.md#one-sign-in-for-github-gitlab-and-codeberg) and a drop-in sign-in block put them behind one set of calls. Another host can be added if it has an API for reading and committing files ([docs/HOSTS.md](docs/HOSTS.md)).

| | GitHub | GitLab | Codeberg | Access token |
|---|---|---|---|---|
| The person | Presses a button, approves, picks repos | Presses a button, approves | Presses a button, approves | Pastes the repo address and a token |
| What you run | A GitHub App and one tiny serverless relay on any host (it holds a secret, no data) | Nothing. Register an app once | Nothing. Register an app once | Nothing |
| Access it gives | Only the repos the person picks | Every repo they can write to | An all-access API token | What the token allows, as little as one repo |
| Hosts | GitHub | gitlab.com, or a server you register on | codeberg.org, or any Forgejo or Gitea | GitHub, GitLab (subgroups too), Codeberg, Forgejo, Gitea |
| Code | `createClient()`, or `createAuth()` | `createOAuth()`, or `createAuth()` | `createOAuth()`, or `createAuth()` | `storeFromUrl()` |

Registering the apps, and what each token needs: [docs/OAUTH-APPS.md](docs/OAUTH-APPS.md).

**Sign in with GitHub.**
1. **Sign in.** Your page sends the person to GitHub. They approve and pick which repos the app may use. GitHub sends them back with a one-time code.
2. **Relay.** Your page hands the code to the relay, which adds the app's client secret and returns a token. The relay is used at sign-in and again about every 8 hours to renew the token. It never sees the data, and it keeps nothing.
3. **Storage.** From then on your page calls GitHub directly with that token, and reads and writes files in the person's repo.

One GitHub App and one relay serve every site you list. All pages under one GitHub Pages address share a sign-in. Each extra domain you add asks for one more sign-in, then works the same. Several apps, or several screens of one app, can use the same repo, so a phone app, a dashboard and an AI agent can all work on the same data.

**With a token, on any host.** GitHub's sign-in is the only step that needs a relay, because GitHub's token endpoint has no CORS and needs a secret. A page can call the APIs of GitHub, GitLab and Codeberg directly, so a person who pastes a token needs no relay at all. One store per host hides the differences: the same calls, the same errors, one commit per sync. How the hosts are kept in step, and how to add one: [docs/HOSTS.md](docs/HOSTS.md).

**Merging.** When several devices write the same repo, `syncFiles()` does a three-way merge against the last synced state, writes the result in one commit, and merges again if someone committed in the meantime. [Rules and examples](docs/GUIDE.md#merging-and-other-git-hosts). You can pass your own `merge` function if the defaults don't suit your data.

**Privacy.** Traffic goes over HTTPS only, between the browser and the git host (and the relay at sign-in). The files in the repo are not encrypted: whoever can read the repo can read the data, and so can the host. Use a private repo. End-to-end encryption of file contents is not provided.

**Size limit:** it suits settings, notes, plans and small records, not large images, uploads or heavy write traffic: every save is a commit that re-sends the changed files. `syncFiles` goes through the git data APIs, so the 1 MB limit of GitHub's Contents API does not apply to it. More in [Limits](docs/GUIDE.md#limits).

**[Try the live demo](https://barton-muller.github.io/git-as-backend/).** The page is laid out like the diagram: a small list on the device, the sign-in pages and relay it would use, your repo with the sign-in buttons, and the exact `list.json` that ends up stored there. Try it with a pretend cloud (no account, with a button that simulates a second device), sign in with GitHub, GitLab or Codeberg, paste an access token, or open a public repo read-only. The source is [`demo/index.html`](demo/index.html) and [`demo/app.js`](demo/app.js).

## How this was built

Most of the code was written by Claude, an AI assistant, from the author's instructions. `npm test` runs the relay, the client, the merge rules and every host adapter against a fake server of its host. The author has tried the basic flows by hand in the demo and in their own apps (GitHub, GitLab and Codeberg sign-in, sync, merge), but not every case: treat it as early software, GitLab, Codeberg and Forgejo support especially, and report problems. Reviews and corrections are welcome.

## Related work

This builds on ideas from others: [unhosted](https://unhosted.org/) and [remoteStorage](https://remotestorage.io/) for user-owned storage from static apps, [StackEdit](https://github.com/benweet/stackedit) and [Decap CMS](https://decapcms.org/) for editing git-hosted files from a browser, and Obsidian's git sync plugins for note vaults. git-as-backend aims to be a small reusable library across several git hosts, with sign-in scoped to the repos a person picks.

## Beyond git

The store interface is small: read, list, and write files with a conflict check. Other storage fits it too. Dropbox (app-folder scope, PKCE, no relay), OneDrive and the remoteStorage protocol (WebFinger discovery, bearer token, ETags) look straightforward to adapt. Google Drive is harder in a pure browser because token renewal needs a relay. These are my reading of their docs, not tested.

This repo stays git-only on purpose. Git gives history, no vendor lock-in, a self-hostable server, and files an AI agent can edit with ordinary tools. Those are the reasons to build on it, and file stores lose them. If you build an adapter for another store, go ahead: the store contract in `client/store.js` is the place to start.

## Set up the GitHub sign-in

Only needed for "Sign in with GitHub". For tokens, skip to [Any host, with a token](#any-host-with-a-token).

1. **Make a GitHub App.** It gives you a Client ID and a client secret. Takes 5 minutes. Optional: allow *Repository creation*, so your app can create a private repo for a new user with `createRepo()`. [Fields to fill in](docs/GUIDE.md#1-make-a-github-app).
2. **Deploy the relay.** It is a plain `fetch(request, env)` function, so it runs on Workers, Deno, Vercel, Netlify, AWS Lambda or any Node host: see [docs/RELAY.md](docs/RELAY.md). The button below is the quickest route and deploys it to Cloudflare. It asks for the Client ID, the client secret and the list of sites that may use it. Then put the relay's address into the GitHub App's Setup URL as `<relay address>/return`.

   [![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/barton-muller/git-as-backend)
3. **Add it to your app.**
   ```
   npm install git-as-backend
   ```
   ```js
   import { createClient } from 'git-as-backend/client';

   const gh = createClient({ clientId, relay, appSlug, folder: 'my-app' });
   await gh.handleReturn();                          // on every page load
   if (!(await gh.signedIn())) gh.signIn();          // sends the person to GitHub and back

   const [repo] = await gh.repos();                  // repos they installed the app on
   const file = await gh.read(repo.full, 'data.json');            // { text, sha, etag } or null
   await gh.write(repo.full, 'data.json', text, file?.sha);       // throws Conflict if it changed meanwhile
   await gh.writeMany(repo.full, { 'a.json': a, 'b.json': b });  // several files in one commit
   const versions = await gh.history(repo.full, 'data.json');     // older versions, to restore
   ```
   Or copy [`client/ghstore.js`](client/ghstore.js), which has no dependencies. To build without GitHub at all, use `createDemoClient()` from `git-as-backend/client/demo`: same calls, files kept in the browser.

## One sign-in block for every app

`createAuth()` and `createSignIn()` give every host the same calls and the same UI: a button each for GitHub, GitLab and Codeberg, and a collapsed "Advanced: connect with a token" form. It is plain DOM, so it also works inside React. Details, colours and how to register the GitLab and Codeberg apps are in the [guide](docs/GUIDE.md#one-sign-in-for-github-gitlab-and-codeberg).

```js
const auth = createAuth({ name: 'my-app', github: { clientId, relay, appSlug }, gitlab: { clientId }, codeberg: { clientId }, redirectUri });
await auth.handleReturn();
container.append(createSignIn({ providers: auth.providers, onProvider: (id) => auth.signIn(id), onToken }).el);
const store = await auth.store((await auth.repos())[0].id, { folder: 'my-app' });
```

## Sign in with GitLab or Codeberg, no relay

GitLab's and Codeberg's token endpoints allow web pages, so a static page can do the whole sign-in itself: authorization code with PKCE as a public client, no secret, nothing to deploy.

```js
import { createOAuth } from 'git-as-backend/oauth';
import { storeFromUrl } from 'git-as-backend/store';

const auth = createOAuth({ host: 'gitlab', clientId, redirectUri });   // or host: 'codeberg'
await auth.handleReturn();                                            // on every page load
if (!(await auth.signedIn())) auth.signIn();
const [repo] = await auth.repos();                                    // [{ full, branch, url }] the person can write to
const store = await storeFromUrl(repo.url, { token: () => auth.token() });   // refreshed for you
```

Register the app on the host as **not confidential**, with your redirect address. On GitLab tick the `api` scope. Several sites can share one registration if `redirectUri` is a page of one site that forwards the query on, as [`examples/pages-home`](examples/pages-home) does. `auth.createRepo(name)` makes a private repo with a first commit. GitLab cannot limit a token to chosen repos, so the person is trusting your site with every repo they can write to. Say so in your UI. A self-hosted server needs its own registration: `host: { kind: 'forgejo', origin: 'https://git.example.org' }`.

## Any host, with a token

```
npm install git-as-backend
```
```js
import { storeFromUrl } from 'git-as-backend/store';
import { syncFiles } from 'git-as-backend/merge';

// The address as copied for git clone, and a token with write access to that repo.
// GitHub, GitLab (also group/subgroup/project), Codeberg, Forgejo, Gitea. The branch defaults to the repo's default.
const store = await storeFromUrl('https://gitlab.com/you/data.git', { token });

const { files, base } = await syncFiles(store, { files: myFiles, base: myBase });   // merge, one commit, retry on conflict
```

Errors are the same on every host and say what to do: `Unauthorized`, `NotFound`, `HostUnreachable`, `RateLimited`, `Conflict`, `Unsupported`, and `ApiMismatch` when a host answers in a way an adapter does not expect (the message names the call and the file to fix). Keep the token out of `localStorage` and read the [XSS notes](docs/GUIDE.md#security) first.

## Ideas for user interaction

Not built yet. Sharing data between people (a group to-do, a friends-only feed, comments on public content) is not built. [docs/IDEAS.md](docs/IDEAS.md) lists ideas, with the trade-offs of each in trust, ease and privacy.

## Read next

The **[full guide](docs/GUIDE.md)** says what this is good for, how it works in more depth, what every setting means, how to add more sites and domains, how to merge data from several devices, the limits, and what to check when something fails. **[docs/HOSTS.md](docs/HOSTS.md)** is for adding a git host and for keeping all hosts consistent.

## What is in this repo

| Path | What |
|---|---|
| `index.js`, `wrangler.toml` | The relay: portable `fetch` code, adapters in `examples/relay/` |
| `client/ghstore.js` | Browser client for the GitHub sign-in: token renewal, read, write, list, remove |
| `client/store.js`, `client/hosts/` | Stores for any git host from an address and a token. One shared store, one small adapter per host, shared errors |
| `client/merge.js` | `syncFiles` and the merge rules |
| `client/demo.js` | The same interface as the client over `localStorage`, for demos and tests |
| `client/testing/` | Fake servers for every host and the conformance suite that all adapters must pass |
| `scripts/live-check.mjs` | Runs the adapter calls against a real repo |
| `demo/` | The example app. A GitHub Actions workflow (`.github/workflows/pages.yml`) publishes this folder as the live site |
| `examples/pages-home` | A home page that forwards after install, for setups without `/return` |
| `docs/GUIDE.md`, `docs/HOSTS.md`, `docs/*.svg` | The guide, the host contract and the diagram |

## Versions

[Semver](https://semver.org/), tagged `v0.3.0` and so on. See the [changelog](CHANGELOG.md). Before 1.0 a minor version may change the client API, so pin a tag or commit. `GET /` on your relay shows which version it runs.

## Test

`npm test` runs the checks on the relay, the client, the demo backend, the merge rules and every git host adapter against a fake server of its host. They need Node 18 or newer and no network. `node scripts/live-check.mjs <repo address>` runs the adapter calls against a real repo (read only without a token; with `--token T --write` it also writes, on a throwaway branch).

## Licence

[MIT](LICENSE).
