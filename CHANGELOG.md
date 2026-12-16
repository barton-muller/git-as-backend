# Changelog

Versions follow [semver](https://semver.org/). `package.json` holds the version, and the Worker reports it at `GET /`.
While the version is 0.x, a minor bump may change the client API. Pin a tag or commit in your app.

## Unreleased: sign-in through the system browser (branch `foundation/browser-signin`, for the gab agent to review)

For apps whose window is not a normal web page (Tauri, Electron): open the sign-in in the person's own browser, catch the redirect on a loopback address (RFC 8252), and finish the sign-in from that URL. All defaults are unchanged.

- **`createClient`** (GitHub) and **`createOAuth`** (GitLab, Codeberg, Forgejo): `redirectUri` may be a (sync or async) function, called at each sign-in, for a loopback address whose port is only known then. `createClient` also takes `navigate(url)` and `session` (where the pending sign-in is kept; pass `localStorage` so it survives leaving for another program), as `createOAuth` already did.
- **`handleReturn(search)`** on every client and on `createAuth`: pass `'?code=...&state=...'` to finish a return that arrived some other way. The page's own URL is then not read or rewritten.
- **`createAuth`**: `navigate` and `session` are shared with GitHub too. GitHub's redirect is its own setting, `github.redirectUri`, because the one for GitLab and Codeberg is often a forwarding page.
- **Relay:** list `http://127.0.0.1` (or `http://[::1]`) in `ALLOWED_ORIGINS` to accept any port of that loopback address as a `redirect_uri`. Off unless listed. `tauri://localhost` (macOS, iOS, Linux) and `http://tauri.localhost` (Windows, Android) work as callers by listing them, as for any other origin.
- **To do outside the code:** list `http://127.0.0.1` as a callback URL on the GitHub App, and on the GitLab and Codeberg apps (GitLab may require the exact port; untested).

## 0.5.3

- **Relay:** `VERSION` moved from a named export (`export const VERSION`) onto the default-exported handler object (`relay.VERSION`). `GET /` still reports it the same way. The named export made `wrangler dev`/deploy fail on current workerd ("Incorrect type for map entry 'VERSION': the provided value is not of type 'function or ExportedHandler'"). Anything importing `VERSION` directly from `index.js` needs `const { VERSION } = relay` instead.
- **`storeFromUrl`/`createStore`:** `allowInsecureLocal: true` accepts `http://` addresses, but only for `localhost`, `127.0.0.1` or `[::1]` — for testing against a local Forgejo/Gitea, never for a real repo. `kind` (e.g. `{ kind: 'forgejo' }`) skips host detection and uses that adapter directly, since a local dev server may not answer the usual probe the way the real host does. Both default off/unset; a starter app would pass them only from its own dev-only flag.

## 0.5.2

- **GitHub adapter:** sends a `User-Agent` header. GitHub's API refuses requests with none (403, "forbidden by administrative rules"); browsers always set one and ignore any value given here, but server-side runtimes (Node, Cloudflare Workers) send none unless the adapter does. Found running git-as-backend-central (a Worker) against the real GitHub API.

## 0.5.1

- README: diagram used GitHub-only light/dark anchors (`#gh-light-mode-only`/`#gh-dark-mode-only`), which npm's README viewer doesn't support and showed as two stacked images. Now shows the light diagram only.

## 0.5.0

- `git-as-backend/connect-model`: the connect screen's state and steps with no DOM (`createConnectModel`), for apps that draw the screen with their own design system. `createConnect()` keeps working.
- `connect-ui`: the new-repo name field stays hidden until New is pressed, without relying on an app-wide `[hidden]` rule.
- Browser tests (`client/connect-ui.test.mjs`, `client/demo-ui.test.mjs`) cover the connect panel and the demo page through the real UI. They need Playwright and skip without it.

- **New repo name:** in `createConnect`, New opens a text field with `app-data` (or `repoName`) and a tick button, so the person confirms or changes the name before anything is created.
- **`git-as-backend/connect-ui`:** `createConnect({ auth, onChoose })` is the whole connect step in one framework-free call: checking sign-in, the buttons, repo choice with Select, Add existing, New and Sign out, and spinners. The demo and both sample apps use it, so they look and behave the same. `createSignIn` takes an `extra` list of buttons.
- **Sync without a button:** the demo and the sample apps sync on return to the tab, focus, reconnect, when leaving and every 30 s, and retry after an error. A sync requested during another sync runs afterwards; a result that belongs to a connection that changed is dropped.
- **GitLab and Codeberg:** a repo you just created is usable at once, even when the host's list does not show it yet.
- **Demo:** horizontal layout on wide screens, new logo, a visible signing-in state, a clearer "choose a repo" step, a "Try it with a pretend cloud" button in the sign-in block, app cards with logos.
- **Docs:** file-size limits per host as documented by each, relay Worker renamed `git-as-backend-relay`.
- **Relay:** `GET /` reports `git-as-backend-relay`.

- **Faster sync:** a sync on an unchanged repo is one request; an edit is 4 on GitHub, 3 on GitLab, 2 on Forgejo (was 9-10). Git blob ids are computed locally, GitHub lists files in one call, the commit precheck is skipped when the head was just read.
- **Relay on any host:** `docs/RELAY.md`, with Node and AWS Lambda adapters in `examples/relay/`.
- **Sign-in UI:** the access-token form opens inside its own button.
- **Demo:** Local and Git cloud boxes, JSON shown inside the cloud box, always-on sync, connected panel with Sync now, Copy for AI, Choose another repo and Sign out; fewer requests on load.

## 0.4.0

- **`git-as-backend/oauth`:** `createOAuth({ host, clientId, redirectUri })` signs a person in to GitLab, Codeberg or a Forgejo or Gitea server from a static page, with authorization code and PKCE and no relay. `signIn`, `handleReturn`, `token` (refreshes before expiry), `signOut`, `repos`, `createRepo`. Pass `token: () => auth.token()` to `storeFromUrl`.
- **`git-as-backend/auth`:** `createAuth({ github, gitlab, codeberg })` puts the three hosts behind one set of calls: `handleReturn`, `active`, `signIn(id)`, `signOut`, `login`, `repos`, `createRepo`, `store(repoId, { folder })`.
- **`git-as-backend/signin-ui`:** `createSignIn()` draws a button per host and a collapsed "Advanced: connect with a token" form. Framework-free, themed with `--gab-*` CSS variables.
- **Sign-in block:** a fourth button, "Sign in with access token" with the Git logo, opens the token form.
- **Demo:** rebuilt as a vertical version of the diagram: list on the device, the sign-in pages and relay, the repo with the sign-in block, and the stored `list.json`. The diagram shows GitLab, Codeberg and token sign-in.
- **Docs:** `docs/OAUTH-APPS.md` covers registering the apps on every host and creating tokens. The demo GIF is gone.
- **Guide:** how to register the GitLab and Codeberg apps, and how to create a token on each host.

## Rename

The project is now called **git-as-backend**: the package name, the repo and the demo address changed. GitHub redirects the old repo address. Import paths changed accordingly. A relay you deployed earlier keeps working under its old Worker name; the template's new default name is `git-as-backend-relay`, and `GET /` reports that name once redeployed.

## 0.3.0

Client additions. Nothing removed or renamed. `Conflict` now lives in `conflict.js` and is still exported from `ghstore.js`.

- **`git-as-backend/merge`:** `syncFiles(store, { files, base, merge, include })`, a three-way sync of whole files over any store with one commit and retry on conflict. `merge3Keys` for flat settings, `mergeRecords` for records with `updatedAt` and tombstones, `mergeText` as the default per-file rule.
- **`git-as-backend/store`:** a store is `fetch()`, `read(id)` and `commit(expected, changes, message)`. `githubStore(client, repo)`, `forgejoStore({ url, repo, branch, token })` for Forgejo, Gitea and Codeberg with a token and no relay, `memoryStore()` for tests, and `storeClient(store)` which gives any store the `read`, `write`, `list` and `remove` calls of the GitHub client.
- **Hosts: GitHub, GitLab, Forgejo, Gitea and Codeberg.** `storeFromUrl(url, { token, branch })` takes a repo address as copied for `git clone` and a token, finds out which host it is (known names, otherwise a probe of the server's API), looks up the default branch and checks that the token can write. GitLab is new, with subgroups. A store now also has `repoInfo()`, `ensureBranch()`, `host` and `capabilities`.
- **One shared store, thin adapters.** What must behave the same on every host lives in `hosts/store.js`; each adapter in `hosts/` only translates six calls. Errors are the same everywhere (`Conflict`, `Unauthorized`, `NotFound`, `RateLimited`, `HostUnreachable`, `Unsupported`), and `ApiMismatch` names the call, the field and the adapter file when a host answers in a shape the adapter does not expect.
- **A conformance suite for all hosts.** `node client/hosts.test.mjs` runs the same scenarios against a fake server of every host, and fails if an adapter has no fake. `scripts/live-check.mjs` runs the calls against a real repo. See `docs/HOSTS.md`.
- **Changed within 0.3.0 before release:** `githubStore(client, repo)` now returns a promise and uses the same GitHub adapter; `tree()` and `blob()` on the client are gone; `forgejoStore`, `githubTokenStore` and `gitlabStore` remain as thin wrappers over `createStore`.
- **Example page:** a collapsed **Advanced** section connects to a GitHub or Codeberg repo from its address and a token. The page's script moved to `app.js` so a Content Security Policy can forbid inline scripts, and the page has one.
- **Guide:** a section on merging and other git hosts, and on protecting against XSS.

## 0.2.0

Client additions. Nothing removed or renamed.

- **`writeMany(repo, { path: text | null }, { message, base })`:** several files in one commit, deletes included, through the Git data API. With `base` (a commit sha) it fails with `Conflict` if the branch moved, which gives you a check across all the files. Without it, it starts again on the new head.
- **`history(repo, path)`:** the commits that touched a file. Pass a commit sha as the branch argument of `read()` to get that version.
- **`head(repo, branch?, etag?)` and `changes(repo, sinceSha)`:** the branch's current commit with a free ETag check, and the files that changed since a commit.
- **`createRepoFromTemplate(template, name)`:** a private repo made from a template repo, resolved once it has its first commit.
- **Demo backend:** the same calls, with a commit log behind them.
- **Example page:** shows a file's history and loads an old version for restoring.

## 0.1.0

First tagged release.

- **Relay:** `POST /token` and `POST /refresh` swap codes and refresh tokens for GitHub App user tokens (PKCE). `GET /return` sends people back to the site that started an app install. `GET /` reports the version. Allowed origins only. Keeps nothing.
- **Client (`git-as-backend/client`):** sign-in with PKCE, token renewal, `repos`, `read` (with ETag), `list`, `write`, `remove`, a folder per app, pluggable token storage, TypeScript types.
- **`createRepo(name)`:** creates a private repo for the signed-in person. Needs the optional *Repository creation* permission on the GitHub App.
- **Demo backend (`git-as-backend/client/demo`):** the same interface over `localStorage`, for demos and tests.
- **Example page:** sign in or use the demo, browse a repo, open, create, edit and delete text files, and create a private test repo with sample files.
- **Deploy to Cloudflare button:** `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` and `ALLOWED_ORIGINS` are asked for at deploy time.
