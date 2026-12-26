# End-to-end encryption for gab and gabc

Research report, 25 December 2026. gab is git-as-backend, gabc is git-as-backend-central.

## 1. Conclusions

1. **It fits as a separate package, with no change to gab.** gab's store interface is small enough to wrap: `vault.store` takes and returns plain text, and `syncFiles` and an app's merge rules run on it unchanged, on every host.
2. **gabc needs two modes.** Its Worker checks record diffs, which it cannot do on ciphertext. Either the share covers a whole encrypted folder, or only chosen fields are encrypted and the rest stays visible to the Worker.
3. **gabc had a hole that encryption would have made worse** (section 5). Any restricted permission could replace or delete a file that is not a JSON object, which every encrypted file is. Fixed on the branch, not deployed.
4. **"Prove it is secure" is possible for the protocol, not for the product.** Section 6 says what was proved, tested and left open. Before real bank data goes in, get a review by a cryptographer.
5. **The largest remaining risk is not the cryptography.** It is the web page that runs it: whoever can change the page's code gets the data (section 7).

## 2. Who is the attacker

Encrypting is the easy half. The host can also *change* what it stores, and so can anyone with a token to the repo.

| Attacker | Can do | Must not get |
|---|---|---|
| Reader of the repo: leaked token, breach, repo made public by accident | Copy everything, history included, and guess passphrases offline forever | Any content |
| Git host, or anyone with write access | Change, delete, reorder, replay, show devices different states | Content, or a state accepted that no member wrote |
| gabc's operator | All of the above. The Worker decrypts the **repo's access token** on every call, so it can read and write the repo. It never has a data key, so what it reads is ciphertext | Same |
| Reader you invited | Read. With the host's help, write to the repo | A forged change accepted |
| Member you removed | What they already read | Anything written afterwards |

Out of scope: malware or XSS on the device, a changed app, traffic analysis, and deletion. The host can always destroy the repo; keep a clone.

## 3. What earlier systems got wrong

Published attacks on encrypted storage are mostly about unauthenticated keys and structure, not broken ciphers. That is why this design signs and binds everything.

| Finding | Here |
|---|---|
| Five providers studied under a malicious server, four with serious flaws; files and folders injected, chunks reordered or removed ([Hofmann and Truong, CCS 2024](https://eprint.iacr.org/2024/1616)) | One signed manifest lists every file and its hash |
| Public keys served by the server without authentication (same paper) | No key is ever taken from the host. The vault id is the hash of the owner's key and sits inside what your secret opens |
| MEGA: five attacks, full loss of confidentiality ([Backendal, Haller, Paterson 2022](https://eprint.iacr.org/2022/959)) | One authenticated construction for all wrapped keys, each bound to its purpose |
| Nextcloud: three severe flaws that at least two commissioned audits had missed ([Albrecht et al. 2024](https://eprint.iacr.org/2024/546)) | An audit is not proof either, hence several kinds of evidence |
| AES-GCM does not commit to its key, which speeds up password guessing against an oracle ([Len, Grubbs, Ristenpart 2021](https://eprint.iacr.org/2020/1491)) | Key commitment in every box |

I read abstracts and summaries of these, not the full papers.

### Existing tools

| Tool | Why not |
|---|---|
| git-crypt, git-remote-gcrypt | Need a git client. gab works through REST APIs from a browser. gcrypt also [force-pushes and can re-upload the whole history](https://github.com/spwhitton/git-remote-gcrypt), which would remove gab's conflict check |
| Cryptomator's format | Close, but [accepts file swapping within a folder and shows the folder structure's size](https://docs.cryptomator.org/security/security-target/), and has no reader role |
| age | Good format and command line tool. Encryption to a public key does not say who wrote the file, so signatures, manifest and rollback checks would still be ours |
| MLS, Signal's ratchet | Made for messages whose keys are thrown away. Stored data has to stay readable (as `ground-manifesto` already concluded) |

So the format is ours and the primitives are not: WebCrypto for AES-GCM, HKDF and ECDSA, `@noble/hashes` for Argon2id, `@hpke/core` for HPKE. Your own note in `ground-manifesto` says not to write custom cryptography. This keeps to it for algorithms and breaks it for the protocol, which is why section 6 exists.

## 4. Use cases

| Case | Set-up |
|---|---|
| **Finance, just you** (gab) | One vault in a repo of its own. Recovery code in a password manager, passphrase or passkey for new devices |
| **Household budget** (gab or gabc) | A second vault in a second folder, partner as `writer`. Not a partial view of the first: one vault is one audience |
| **Accountant** (gabc) | `read` share of the folder plus a `reader` invite. Refused twice: by the Worker, and by every device because the signature is missing. Revoke both |
| **Automatic CSV upload** | A script holds only the inbox's public key. If its machine is taken, earlier statements stay sealed. The app opens items, imports them into the vault, removes them |
| **Shared tasks, "may only tick"** (gabc) | Record store: titles and notes sealed, `done` clear |
| **Guest book, comments** (gabc) | Record store with `addRecord`, record key in the link. `authorId` stays visible |
| **Friends-only feed** (`docs/IDEAS.md`, section 4) | A vault in a public repo, readers by link. Works without a relay. Ciphertext in a public repo is copied for good, so only with codes, never a passphrase |

### The usual gabc set-up: trust the people, not the Worker

1. **A repo of its own** for each group, holding one vault, with a plain `rw` share.
2. **A token for only that repo.** The separate repo limits the damage only if the token is limited too. A GitHub fine-grained token can be. A sign-in token usually is not: GitLab's and Codeberg's reach every repo of the owner. The starter hands gabc exactly that token, which is also short-lived (8 hours on GitHub), and nothing in gabc renews it.
3. **Link and passphrase sent apart.** The link gets someone to the ciphertext. The passphrase, or better a code, opens it. Neither is enough alone.
4. **One secret per person** (`vault.invite`), so that one can be removed.

The Worker then sees ciphertext, sizes, times and addresses. It can refuse service, delete, or show old states, which devices detect as in section 2. It cannot read or forge. Record permissions are not needed, and neither is the record store, the one mode that shows the Worker readable fields. If everyone has an account on the git host, adding them to the repo works without gabc at all: gabc's gain is access without an account.

What encryption costs an app:

- **AI agents and other apps can no longer edit the files in the repo.** That is a main selling point of gab. An agent would need a code and the package.
- No useful diffs or history view, and no server-side search.
- The repo grows faster. Ciphertext does not delta-compress, so each save stores the changed files whole: a 100 KB file saved daily adds very roughly 40 MB a year. Split by year or account.
- A lost code and passphrase mean lost data. No reset is possible.

## 5. Findings in gabc

**Restricted permissions failed open (fixed on the branch).** `checkFileChange` treated text that is not a JSON object as an empty file. With a "tick only" permission, these were all allowed: replacing or deleting an encrypted file, emptying a JSON array, writing garbage over `{}`. This affects existing shares, encrypted or not, whenever the file is `{}`, an array, or not JSON. Files that already hold records as a JSON object were protected. The fix refuses anything it cannot diff, with tests. **It needs a deploy to take effect.**

**Not changed, for you to decide:**

- **Recipients can revoke.** `/revoke` and `/revoke-member` ask only for the share's secret, which every recipient has. Any one of them can end the share for all. A separate owner secret would fix it.
- **The Worker sees the repo token and the share secret on every call.** Its operator can write to the repo. With a vault that means it can break or delete data, but not read or forge it. Give gabc a fine-grained token for that one repo.
- **The secret must not be reused as a key,** for the same reason. The vault has its own, which is never sent to the Worker.

## 6. How to show that it is secure

No single method is enough. Each row covers what the others cannot.

| Question | Method | Result |
|---|---|---|
| Is the **protocol** sound? | ProVerif, all possible attacks in a model where the host and relay are the attacker | Proved: a removed member, helped by the host, learns nothing that updated devices write later. Everything accepted was written by an owner or writer. The latter also holds when a current reader works with the host |
| Can the **model** find attacks at all? | Two variants weakened on purpose, and one known limit | Attack found in all three |
| Does the **code** do what the protocol says? | Tests with a hostile host: change, delete, swap, replay, fork, replaced vault, forged members, forging reader; 300 random edits | All refused |
| Would the **tests** notice a missing check? | 18 checks removed one at a time | All 18 noticed. The first run missed 3, which led to two new attack tests and a stricter one |
| Does the code match the **specification**? | Second implementation in Python, on OpenSSL, for vault, Argon2id and HPKE | Reads the same vault, refuses the same changes, and seals inbox items the JavaScript opens |
| Does anything **leak**? | Marked content, names, people and messages, searched for in the repo and in all traffic through the real gabc code | None found |
| Does it run in a **browser**? | Chromium: create, reopen from IndexedDB, inbox | Works. Keys not exportable. Unlocking with a passphrase about 0.9 s, 100 files sealed in 0.1 s |

**Why the box should hold up.** HKDF gives each box an independent key if HMAC-SHA256 is a pseudorandom function. A key encrypts one message, so AES-GCM is used once per key and its nonce limits do not apply. The check value is a hash output bound to key and context, so a second key for the same box means a SHA-256 collision. This is an argument, not a written-out proof.

**What this does not show:**

- ProVerif assumes perfect primitives. The model leaves out sequence numbers and anchors (tested instead), sizes, timing and passphrase guessing. It models one file per version.
- It is a model of the specification, not of the JavaScript.
- The same author wrote code, model, tests and Python version, an AI at that. A shared misunderstanding would be in all of them.
- I found no audit of `@hpke/core`, and could not confirm that the [2022 audit of `@noble/hashes`](https://cure53.de/pentest-report_hashing-libs.pdf) covered Argon2.
- Nothing was run against live GitHub, GitLab, Codeberg or the deployed Worker, only fakes and the real Worker code locally. Firefox and Safari were not tried.

**Next steps, by value:** (1) review of `SPEC.md` and `src/`, about 800 lines, by a cryptographer; (2) a live test on a throwaway repo; (3) the tests in Firefox and Safari; (4) a computational proof of the box in CryptoVerif, only if this gets wider use.

## 7. Known limits

- **The page's code is trusted.** Whoever can push to the app's repo, or to a dependency, can send out the data. If the app and data sit under one GitHub account, a stolen account gives the attacker both, and the encryption does not help. Also, all project pages under `you.github.io` share one origin: an XSS in any of them reaches the finance keys. For finance: a domain of its own, a strict CSP without third-party scripts, hardware 2FA, pinned dependencies. Best is an installed build (your starter has Tauri), which removes the "different code on every load" problem. Browser-side code verification ([WEBCAT](https://freedom.press/tech/news/webcat-a-tamper-evident-seal-for-the-open-web/), [WAICT](https://hacks.mozilla.org/2026/05/trustworthy-javascript-for-the-open-web/)) is still experimental.
- **A new device cannot tell old from new.** It has no anchor, so the host can show it an old state. Together with a removed member it gets worse: the device could then write new data under the old key, which that person can read. ProVerif finds this attack. To avoid it, compare `vault.anchor` with an existing device after opening with a code. Invites include the anchor.
- **The host can hide new versions.** A device cannot know that others wrote something it is not shown.
- **Nothing in git can be taken back.** Removed members, leaked codes and old passphrases keep opening the history up to then. [GitHub says](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository) force-pushed commits stay reachable by id, in forks and in caches. There is therefore no "change passphrase": after a leak of an owner's secret, make a new vault in a new repo.
- **Passphrases are guessed offline.** Argon2id with 64 MiB is above [OWASP's minimum](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) of 19 MiB, but a weak one still falls. Better: only the code, or a passkey (PRF support [differs per platform](https://www.corbado.com/blog/passkeys-prf-webauthn)).
- **Visible:** number of files, sizes within about 12%, when and how often you save, who commits, number of members and their roles.
- **Quantum computers.** Vault contents depend on symmetric keys only, so copies made today stay safe. Inbox items use P-256 and would not. Signatures would need replacing by then.
- **Members can harm each other.** A writer can delete or fill with nonsense. The history still has the old state.

## 8. For the finance dashboard

1. Own repo, one vault, `code` plus passkey. Own domain, or the Tauri build.
2. One file per account and year, plus one for recurring items (rent, insurance) and one for balances.
3. CSVs: parse in the page, keep only monthly totals and amounts above a threshold, and never commit the original file. This matches what you want to see, and data that is not stored cannot leak.
4. Bank to inbox by script is possible with `tools/seal.py`. Start with drag and drop: it needs no stored bank login.
