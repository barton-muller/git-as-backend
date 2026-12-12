# Ideas: more than one person

**Not built, not planned. Design notes only.**

None of this is in the library. Statements about GitHub, GitLab, Codeberg and Forgejo permissions, limits and features below are from memory and unverified unless said otherwise. Test with two real accounts on the host before relying on any of it. The list of unverified claims is at the end.

The aim is to sort the ways an app could involve other people, and to say what each way would cost, using three questions:

- **Trust:** who must be trusted beyond the person's git host? Zero is the aim.
- **Ease:** can a non-technical person do it with the app's sign-in alone? Does everyone have to use the same host?
- **Privacy:** what can others see, including old commits?

Leaving a principle behind is possible, but it should be a named trade, not an accident. Anything that needs a server to run is marked **[server]** and collected in [Designs that add a server](#designs-that-add-a-server), because it contradicts "no server to run".

## What the library supports today

`auth.store(repoId, { folder })` gives a store for one repo. Each store syncs on its own, with its own merge base. An app can therefore hold several connections (a personal repo and a group repo) without library changes. Nothing else in this document exists.

The access-token form already accepts a read-only fine-grained token, so an app can open someone else's repo read-only today if that person made the token by hand (see 4d).

## Use cases

### 1. Public content for everyone

Blog, trip page, a public list. Reads need no sign-in.

**1a. Public repo.** The viewer reads files from the repo (the demo's "open a public repo" does this).
- Trust: none beyond the host.
- Ease: best. No sign-in for readers, works on every host.
- Privacy: everything is public, including the whole history and every deleted file.
- Limit: the unauthenticated GitHub API allows about 60 requests an hour per IP. Reading one repo is fine. Do not make a browser fetch many repos. Static file URLs (raw files, Pages) are not that API; their limits and cache times are unverified.

### 2. Public interaction on public content

Likes, comments, reviews, listings, a letterbox, map reviews, Q and A. Many strangers write, one owner's data holds the result.

**2a. Issue or PR as an inbox, with an Action folding it in. No server.** The visitor signs in on the repo's host and opens an issue (or a PR) on the public repo. A CI job in that repo checks it against a schema, appends it to a JSON list such as `comments.json`, and closes the issue. The owner can block an account, delete an item, or edit the rules by editing the workflow.
- Trust: the host only. The job uses the host's own per-run token, so there is no secret to hold. This is the strongest point of the idea.
- Ease: the visitor needs an account on the repo's host. A Codeberg user cannot comment on a GitHub repo without a GitHub account. It needs the host's sign-in with permission to create issues on a repo where the app is not installed (unverified for GitHub App tokens). Latency is seconds to a minute until the job commits, so the app shows the item as pending.
- Privacy: the item is a public issue with the author's account name, forever. Deleting it from the JSON does not delete the issue or the old commit.
- Spam: an account requirement attributes, it does not prevent. Accounts are cheap. Blocking works per account. Add rate limits in the job (per author per day) and a size cap.
- Security: the issue text is untrusted input to a job that has write access. Treat it as data, never put it in a shell command or an expression the shell sees, and validate before writing.
- Races: several issues at once means several jobs committing to one file. Serialise them (a concurrency group) or give each item its own file and let the app merge, which suits the library better.
- Not host-neutral: issue APIs, and above all "run a job when an issue opens", differ per host. GitHub Actions does this. GitLab CI has no issue-opened trigger as far as I know, and Forgejo Actions on Codeberg is a different, newer system (all unverified). The library would need an issues adapter per host.

**2b. Each commenter writes into their own repo, an index collects.** A comment lives in the commenter's own public repo. The content's owner keeps a registry listing who commented, and a scheduled job builds an aggregated `index.json` so browsers do not fetch many repos.
- Trust: none beyond hosts. The owner picks what the registry lists.
- Ease: the commenter needs the app to have a repo and the owner needs a way to learn that a comment exists (a pull request to the registry, or an issue, which is 2a again).
- Privacy: comments are public and tied to the commenter's repo. Cross-host works, because only public reads are needed.

**2c. Gatekeeper Worker. [server]** See D1. Handles any host and any identity rule, and is the only option for anonymous writes. It is the standard answer and the one this project exists to avoid by default.

Likely best default: 2a where all visitors are on one host, D1 where they are not or where anonymity is needed.

### 3. Collaboration: shared to-do, trip plan, group data

Git is built for this.

**3a. Collaborators on a private repo.** The owner adds people as collaborators; everyone signs in with the app on the same host and uses the same repo as a second connection.
- Trust: every collaborator can read and write the whole repo, and can rewrite or delete any record.
- Ease: good for a household or a trip. Everyone needs an account on the host. Whether a collaborator can use the repo through the app without the owner installing the GitHub App on it is unverified.
- Privacy: full read access to all files and the full history from before they joined. Use one repo per group, not a shared `app-data`, because a collaborator sees every app's folder in it.

**3b. Organisation or group with roles.** Same as 3a, with a team per audience, for example read for viewers and write for editors.
- Trust: roles limit the damage a member can do. This is the only way to get true read-only access for a named person on GitHub.
- Ease: someone has to create and run an organisation. Fine for a club, heavy for two friends.
- Privacy: as 3a, limited by role.

**3c. Two connections in one app.** Not a separate model: it is how an app shows personal data and group data together. Moving an item between repos is copy, then tombstone in the source.

### 4. Friends only, no interaction

Polar Steps, Strava or a blog for chosen people. Reading only. (FitoTrack is a modified app that does not use this package. A follower feed is a use case for it, not something this package provides.)

**4a. Private repo, friends as collaborators.** Friends can write, not just read, on personal GitHub repos. Not recommended for readers.
- Trust: high. Any friend can delete or alter the data.

**4b. Private repo in an organisation, friends with the read role.** True read-only.
- Trust: friends cannot change data. Ease: needs the organisation and an invite per friend on the same host. Privacy: whole-repo read, full history.

**4c. Public repo, encrypted files, key in the link.** The content is encrypted in the browser. The key travels in the URL fragment (`#...`), which is never sent to a server. Reading needs no account and no host.
- Trust: none. Nobody but the people with the link can read.
- Ease: the friend opens a link. Works on any host.
- Privacy: file names, sizes and commit times are visible. The ciphertext of every commit stays public, so anyone who has the key can read everything ever posted, including posts from before they were given the key, and a leaked key cannot be undone. Removing a friend means a new key and re-encrypting the current files with it, so they cannot read anything new. They keep the old key and the old commits, so they can still read what they could read before. Nothing takes that back.
- Costs: updates arrive only when the viewer polls (and any cache in front of the file adds delay), and clients need the decrypting code.

**4d. Public or private repo, fine-grained read-only token per friend.** The owner makes a token in the host's web UI (GitHub's fine-grained tokens, unverified that no API can create them) and sends it. The friend pastes it into the app's token form. This works with the library today.
- Trust: the friend must keep the token. One token per friend means revoking one.
- Ease: technical for the owner and the friend. Tokens expire.
- Privacy: whole repo.

**4e. Encrypted feed with per-friend keys.** One content key per post (or per period) is wrapped to each friend's public key. Friends exchange public keys by link or QR code. Adding a friend wraps new content for them. Removing one stops wrapping new content for them.
- Trust: none beyond the owner and the key exchange.
- Ease: more steps than 4c, each friend needs a key pair kept in the app.
- Privacy: as 4c; an account-by-account picture of who can read what is hidden but the number of wrapped keys leaks the audience size.
- Start with 4c's single key, then add this if revoking one friend matters.

**4f. Read proxy or short-lived tokens. [server]** See D2 and D3. It gives live read access that the owner can revoke for everyone at once, at the cost of a server and trust in its operator.

Likely best default: 4c for a blog or a feed that can be a minute behind, 4d for a few technical friends, D3 on the owner's own Worker for live revocable access.

### 5. Interaction on friends-only content

Likes and comments on a private feed. This is where git is weakest: many people, many small writes, each needing a permission check.

**5a. Reactions in each friend's own repo, the owner pulls. No server.** A friend's app writes `reactions/<post-id>.json` in the friend's own repo, shared read-only with the owner by a token (4d) or an organisation role. The owner's app merges them into the owner's repo, which the other friends read.
- Trust: the owner's client acts as the aggregator, so the owner's app must run for reactions to appear.
- Ease: delay, plus every friend must grant the owner read access.
- Privacy: each friend's repo exposes only their reactions to the owner. No other friend sees them until the owner merges.

**5b. Issues on the private repo, an Action folds them in. No server.** Friends are members with a role that can open issues but not push (the read role can open issues in organisation repos, unverified). Same job as 2a.
- Trust: the host only, plus the role setup of 4b.
- Ease: as 4b, plus host-neutrality issues of 2a.
- Privacy: comments are visible to everyone with repo access.

**5c. Issues on a public repo with encrypted bodies.** The body is encrypted with the group key from 4c. The job cannot read it, so it can only limit size and rate, not validate content. The client decrypts and drops bad items.
- Trust: none beyond the group key. Privacy: author, time and size are public.

**5d. Gatekeeper Worker, on the owner's own account. [server]** See D1. It checks an allow list and validates each like or comment, then writes it. Running your own copy removes trust in a third operator and adds a technical step per owner.

Honest view: for a handful of friends 5a or 5b work and are slow. Anything that needs to feel live, such as a feed with comments, is better on a small Worker (5d) than forced into git. If the Worker is the right answer, say so in the app rather than hiding it.

## Designs that add a server

All of these add something to run. Each one holds a credential or validates writes, so its operator is trusted. Encrypting at rest narrows what the operator can read. Running your own Worker removes the third party and adds a deployment per owner.

**D1. Gatekeeper.** Holds a write token, validates each request against rules (allow list, schema, rate), then makes the git call. For anonymous or non-host-account writes (2c, 5d). Without validation it is just an open write endpoint.

**D2. Read proxy.** Holds a read token, serves reads to anyone with a share link, and the owner revokes everyone by deleting the link's entry (for example one KV key). The operator can read all data it proxies.

**D3. Token minter.** Mints short-lived, read-only GitHub App installation tokens for one repo. It cannot turn a user's token into a long-lived read-only token, and fine-grained tokens cannot be made by a Worker, so short-lived tokens or proxying are the only options. It holds the App's private key, so its operator can mint tokens for every installed repo.
- Variant: the credential is stored encrypted by a secret that exists only in the share link. The operator cannot read the stored credential, but could change the code to log future requests, which carry the secret. This narrows trust, it does not remove it.

**D4. Registry job.** A registry repo plus a scheduled Action builds an aggregated `index.json` from many public repos, so browsers do not fetch N repos. It runs on the host's CI, not on a server of yours, and works for public or encrypted-public content only.

## Facts that decide the choice

- Personal GitHub repos have no read-only collaborator role. Read-only needs an organisation, a public repo, or an encrypted public file.
- A server that holds a key means trusting its operator.
- Encrypted public files are the only option that trusts no one. The costs are polling delay, visible commit times, and that nothing can be taken back once a key is shared.
- A job that acts on issues trusts the host and needs a host that can run jobs on issue events.
- Unauthenticated GitHub API access is about 60 requests an hour per IP.

## Concerns once data is shared

- **Privacy boundary:** the repo is the boundary, and the history before a person joined is part of what they can read.
- **Same-record conflicts:** the merge keeps the newer `updatedAt` and drops the other edit without telling anyone.
- **Identity:** the library has no notion of who wrote a record. Apps need their own creator and assignee fields, and anything that is not host-verified can be forged by a collaborator.
- **Write contention:** everyone commits to one branch. Many writers can mean frequent conflicts and retries, and host rate limits on writes (secondary limits unverified).
- **Offboarding:** removing someone does not remove what they already pulled.
- **Moving items between repos:** copy, then tombstone in the source.

## Build first, if ever

1. Multiple connections in the apps (personal plus group repo).
2. A read-only state when a write comes back 403, so a reader sees "view only" rather than a failed sync.
3. The encrypted read-only link (4c with one key).

## Unverified

- Collaborators using a repo through an app without the owner installing the GitHub App on it.
- GitHub having no API to create fine-grained tokens.
- Secondary rate limits on content writes.
- Branch protection on private personal repos on the free plan.
- The read role opening issues and commenting in private organisation repos on a free plan.
- App user tokens creating issues on public repos where the App is not installed.
- Whether GitLab CI and Forgejo Actions on Codeberg can run on an issue event, and what that costs.
- Cache times and limits of raw file URLs and Pages.
- Any Codeberg or Forgejo equivalent of the roles, tokens and limits above.
