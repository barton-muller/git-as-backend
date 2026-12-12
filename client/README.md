# Client

`ghstore.js` is the browser side of the relay: sign in with GitHub, then read and write files in the repos the person chose. About 120 lines, no dependencies, no build step. Copy it into your site.

The demo page is [`docs/demo/index.html`](../docs/demo/index.html) with [`docs/demo/app.js`](../docs/demo/app.js): a list that is kept on the device and synced to a git repo with `syncFiles()`, with GitHub sign-in, token connections to other hosts, a public read-only view and an offline demo. Copy it with `ghstore.js`, `store.js`, `merge.js` and the `hosts/` folder onto a site whose origin is in the relay's `ALLOWED_ORIGINS`, fill in the three public values at the top of `app.js`, and open it.

## Use

```js
import { createClient, Conflict } from './ghstore.js';

const gh = createClient({ clientId, relay, appSlug, folder: 'my-app' });
await gh.handleReturn();                       // every page load
if (!(await gh.signedIn())) gh.signIn();       // redirect to github.com and back

const [repo] = await gh.repos();               // repos the app is installed on: [{ full, branch }]
const f = await gh.read(repo.full, 'data.json');            // { text, sha, etag } or null
const g = await gh.read(repo.full, 'data.json', undefined, f.etag);   // { notModified: true } if unchanged
const files = await gh.list(repo.full, '');                 // [{ name, path, type, sha, size }]
await gh.writeMany(repo.full, { 'a.json': a, 'old.json': null }, { message: 'Save' });  // one commit, null deletes
const log = await gh.history(repo.full, 'a.json');          // [{ sha, message, author, date }], newest first
const before = await gh.read(repo.full, 'a.json', log[1].sha);   // the file as it was then
const { files: changed } = await gh.changes(repo.full, lastSeenSha);  // only what is new
await gh.write(repo.full, 'data.json', text, f?.sha);       // returns the new sha
await gh.remove(repo.full, 'data.json', f.sha);             // delete
```

If someone else wrote the file in between, `write` throws `Conflict`. Read again, merge, write again. If `repos()` is empty, send the person to `gh.installUrl()`.

The sign-in is kept in `localStorage` under `<name>:auth` (`name` defaults to `gh-store`). Change `name` per app if several apps share an origin. To keep it elsewhere, such as IndexedDB, pass `storage: { get, set, del }` (each async). `cleanUrl` sets the address shown after sign-in returns. `gh.auth()` gives the stored `{ login, access, expiresAt, refresh, refreshExpiresAt }`.

## Use as a dependency

```
npm install github:barton-muller/git-as-backend#<commit>
```
```js
import { createClient, Conflict } from 'git-as-backend/client';
```
Types are in `client/ghstore.d.ts`.

## One folder per app

Pass `folder` and every path lives under it, so `data.json` becomes `my-app/data.json`. Several apps can then share one repo without touching each other's files. This is a convention, not a permission: the app's access covers the whole repo, so only install it on repos you are happy for it to write to.

## Cheap polling

`read` returns an `etag`. Pass it back on the next read. If the file has not changed you get `{ notModified: true }`, and GitHub does not count that request against the rate limit. Use it for sync checks.

## What it is

Thin. GitHub's Contents API already is a key-value store with versioning: `GET /repos/{repo}/contents/{path}` returns the file and its `sha`, `PUT` with that `sha` replaces it, and `DELETE` with it removes it. The `sha` is a compare-and-swap token, so lost updates become a `409`. The client wraps that, plus the sign-in, and nothing else. There is no SDK to learn.

Limits that shape what you store:
- Deleting removes the file from the branch but keeps it in git history, so it is not erasure.
- One request per file. No transactions across files, no listing by prefix beyond fetching a folder.
- About 1 MB per file through this route. Keep data as a few JSON files, not many small ones.
- Rate limits are per user (5,000 requests an hour), which is plenty for one person.
- Every save is a commit. That gives free history, but also commit noise. Batch saves.
- Reads can lag a few seconds behind a write. `read` sends `no-store`, but GitHub's own cache may still serve the old file briefly.

Go Find Yourself uses the same calls and adds per-record merging on top, because two devices can edit one plan. That merge is the application's job. The storage layer only tells you the file changed.
