# git-as-backend-e2e

End-to-end encryption for apps on [git-as-backend](../../README.md) and [git-as-backend-central](https://github.com/barton-muller/git-as-backend-central). The git host and the relay hold ciphertext only. A separate package: apps that do not need it pay nothing.

**Status: not reviewed by a cryptographer.** The evidence there is (a formal model, an attack test suite, a second implementation) and what it does not cover: [docs/REPORT.md](docs/REPORT.md). Format: [docs/SPEC.md](docs/SPEC.md).

## Which mode

| You want | Use | The host and relay see |
|---|---|---|
| Private data for yourself or a few people | **Vault** | Number of files, rounded sizes, times, who commits |
| git-as-backend-central to enforce "may only tick" or "may only add" on shared records | **Record store** | Also record ids, authors and every field you leave clear |
| A script or a contributor that can add but not read | **Inbox** | Number, rounded sizes and ids of items |

## Vault

`vault.store` is an ordinary store of plain text, so `syncFiles` and your merge function stay as they are.

```js
import { storeFromUrl } from 'git-as-backend/store';
import { syncFiles } from 'git-as-backend/merge';
import { createVault, openVault } from 'git-as-backend-e2e';

const repo = await storeFromUrl('https://github.com/you/data', { token, folder: 'finance' });

// First time. Show the recovery code once: without it (or a passphrase) the data is gone.
const { vault, recoveryCode } = await createVault(repo, { passphrase, onAnchor: saveAnchor });

// A new device. Then keep vault.session() (keys that cannot be exported) in IndexedDB.
const vault = await openVault(repo, { code: recoveryCode }, { onAnchor: saveAnchor });

// Later on that device. The anchor is what detects a repo that was put back to an older state: always keep it.
const vault = await openVault(repo, { session }, { anchor, onAnchor: saveAnchor });

const { files, base } = await syncFiles(vault.store, { files: mine, base: myBase, merge });
```

Give `createVault` an empty folder, best in a new repo. Files that were ever committed readable stay in the history.

**People.** `const { code, member } = await vault.invite({ role: 'reader', name: 'accountant' })`. Send the code over a channel you trust. Readers cannot write, even if they control the host. `vault.revoke(member)` changes the key and encrypts everything again; they keep what they could already read. One vault is one audience: use a folder and a vault per group.

**Errors.** `LockedError`: wrong secret, or removed. `IntegrityError`: the repo holds something no member wrote. `RollbackError`: older than what this device has seen; after restoring on purpose, `vault.acceptRollback()`. Never turn the last two into "start fresh". `Conflict` means what it always does.

**Passkeys.** Pass 32 bytes from the WebAuthn PRF extension as `raw`.

## Through git-as-backend-central

```js
import { createShare, gabcStore, openVault, parseShareLink, shareLink } from 'git-as-backend-e2e';

const share = await createShare(relay, { repoUrl, folder: 'household', hostToken, ownerId, permission: 'rw' });
const link = shareLink('https://app.example/', share);                  // gets someone to the ciphertext, no further
await vault.invite({ role: 'writer', name: 'Sam', passphrase });        // tell Sam the passphrase another way, not next to the link

const vault = await openVault(gabcStore({ endpoint: relay, ...parseShareLink(location.href) }), { passphrase });
```

The relay never decrypts data and never gets the passphrase. It does decrypt the repo's access token on each call, so give the shared vault a repo of its own and `hostToken` a fine-grained token for only that repo. Leave out `passphrase` to get a random code instead, which cannot be guessed. `shareLink(page, { ...share, key: code })` puts both in one link: easier, but then the link is all anyone needs.

**Record store**, when the relay must check each change:

```js
const key = newRecordKey();
const store = recordStore(gabcStore({ ... }), { key, files: { 'tasks.json': { itemsKey: null, fields: ['title', 'notes'] } } });
```

`done`, `id` and `authorId` stay clear so the permission still works on them. They are not authenticated, and old values can be put back unnoticed. Use a vault when that matters. For `maxLength` in a permission use `sealedLength(bytes)`. Needs the relay version that refuses files it cannot parse (see the report, section 5).

## Inbox

```js
const { publicKey, privateKey } = await newInbox();       // keep privateKey in a vault
await createShare(relay, { ..., permission: inboxPermission('inbox.json') });
const value = await openFromInbox(privateKey, item);      // untrusted input: anyone with the public key can send
```

```sh
python tools/seal.py PUBLIC_KEY statement.csv > item.json
```

## Without the app

```sh
git clone -c core.autocrlf=false https://github.com/you/data
pip install cryptography && python tools/decrypt.py data/finance readable/
```

## Test

```sh
npm ci && npm test                  # the relay tests need git-as-backend-central next to this repo, or GABC_DIR; skipped otherwise
python test/vectors.test.py         # second implementation. pip install "cryptography>=47"
npm run mutants                     # removes each security check in turn; the tests must notice
npm run prove                       # ProVerif 2.05
```
