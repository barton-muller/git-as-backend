# git-as-backend-e2e

End-to-end encryption for apps on [git-as-backend](../../README.md) and [git-as-backend-central](https://github.com/barton-muller/git-as-backend-central). The git host and the relay hold ciphertext only. A separate package: apps that do not need it pay nothing.

**Status: not reviewed by a cryptographer.** The evidence there is (a formal model, an attack test suite, a second implementation) and what it does not cover: [docs/REPORT.md](docs/REPORT.md). Format: [docs/SPEC.md](docs/SPEC.md).

## Which mode

| You want | Use | The host and relay see |
|---|---|---|
| Private data for yourself or a few people | **Vault** | Number of files, rounded sizes, times, who commits |
| A script or a contributor that can add but not read | **Inbox** | Number, rounded sizes and ids of items |

## Vault

`vault.store` is an ordinary store of plain text, so `syncFiles` and your merge function stay as they are.

```js
import { storeFromUrl } from 'git-as-backend/store';
import { syncFiles } from 'git-as-backend/merge';
import { createVault, openVault } from 'git-as-backend-e2e';

const repo = await storeFromUrl('https://github.com/you/data', { token, folder: 'finance' });

// First time. Show the recovery code once: without it the data is gone.
const { vault, recoveryCode } = await createVault(repo, { onAnchor: saveAnchor });

// A new device. Then keep vault.session() (keys that cannot be exported) in IndexedDB.
const vault = await openVault(repo, { code: recoveryCode }, { onAnchor: saveAnchor });

// Later on that device. The anchor is what detects a repo that was put back to an older state: always keep it.
const vault = await openVault(repo, { session }, { anchor, onAnchor: saveAnchor });

const { files, base } = await syncFiles(vault.store, { files: mine, base: myBase, merge });
```

Give `createVault` an empty folder, best in a new repo. Files that were ever committed readable stay in the history.

**People.** `const { code, member } = await vault.invite({ role: 'reader', name: 'accountant' })`. Send the code over a channel you trust. Readers cannot write, even if they control the host. `vault.revoke(member)` changes the key and encrypts everything again; they keep what they could already read. One vault is one audience: use a folder and a vault per group.

**Errors.** `LockedError`: wrong secret, or removed. `IntegrityError`: the repo holds something no member wrote. `RollbackError`: older than what this device has seen; after restoring on purpose, `vault.acceptRollback()`. Never turn the last two into "start fresh". `Conflict` means what it always does.

**Secrets are random only:** a code (160 bits), or 32 bytes from a passkey's PRF extension as `raw`. There are no chosen passphrases, because a copy of the repo can be guessed at offline forever.

## Through git-as-backend-central

The people are trusted, the relay is not. There is one way to set it up:

1. A private repo that holds nothing but this vault.
2. A token for only that repo, with an expiry date you can live with:

   | Host | Token | Permissions |
   |---|---|---|
   | GitHub | [Fine-grained](https://github.com/settings/personal-access-tokens/new), "Only select repositories" | Contents: read and write |
   | GitLab 19.2 or later | [Fine-grained](https://docs.gitlab.com/auth/tokens/fine_grained_access_tokens/), one selected project | Project: read. Branch: read, create. Commit: create. Repository: read. Under User, Personal Access Token: read, so that the reach can be checked |
   | GitLab, older or paid | [Project access token](https://docs.gitlab.com/user/project/settings/project_access_tokens/), role Developer or higher | `api` |
   | Forgejo 15 or later | [Specific repositories](https://forgejo.org/docs/v15.0/user/authentication/token-scope/) | repository: read and write |

3. A link and a random code per person, sent by different routes.

```js
import { gabcStore, invitePerson, openVault, parseShareLink, removePerson, shareLink } from 'git-as-backend-e2e';

const { share, code, member } = await invitePerson(vault, { endpoint: relay, repoUrl, folder, token, ownerId, role: 'writer', name: 'Sam' });
const link = shareLink('https://app.example/', share);   // gets someone to the ciphertext, no further
await removePerson(vault, { endpoint: relay, share, member });

// Sam
const vault = await openVault(gabcStore({ endpoint: relay, ...parseShareLink(location.href) }), { code });
```

The relay moves ciphertext. It decrypts the *token* on each call, never data, and never gets a code. `createShare` and `invitePerson` therefore run `checkToken` before anything is sent to it. It refuses what the host shows to be too broad, and a repo that is not private. **What a host does not tell counts as fine**, so select one repo and do not rely on the check:

- **GitHub:** sign-in and classic tokens are refused, and tokens that see another private repo. Other *public* repos do not show.
- **GitLab:** exact from 19.5 if the token may read itself. Otherwise personal tokens are refused when recognised, and tokens that list another private project.
- **Forgejo, Gitea, Codeberg:** refused if the token can open another private repo.

When the token expires, every share made with it stops.

## Inbox

```js
const { publicKey, privateKey } = await newInbox();       // keep privateKey in a vault
await createShare(relay, { repoUrl, token, ownerId, permission: inboxPermission('inbox.json') });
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
