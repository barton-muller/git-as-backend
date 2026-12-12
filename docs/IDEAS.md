# Ideas for interactions between users

Many excellent FOSS apps have been built lately, helped by generative AI lowering the skill and time needed to build them. Sync, though, is still a weak spot. It normally needs a server, a server costs money to run, and that pushes an app towards tracking, ads or a paywall. Self-hosting avoids that but limits reach to technical people, and even as a technical person I can't be bothered to run and maintain a server for every app I use. The [remoteStorage](https://remotestorage.io/) protocol targets exactly this problem, but it needs you to host a storage server, and adoption has been limited.

While building a trip-planning PWA ([Go Find Yourself](https://github.com/barton-muller/find-your-self)) as a static GitHub Pages site, I realised a fine-grained access token would let it use one of my own repos as its sync backend. Making those tokens is a pain, so I built a GitHub App you can sign in to with one click. That needed one small serverless function for the token exchange (a Cloudflare Worker, for example). I then added GitLab and Codeberg, partly because GitHub is owned by Microsoft. The pattern worked well enough that I used it again in a second app, a time-management tool ([PlanHD](https://github.com/barton-muller/planhd)), and git-as-backend was born.

Most technical people have an account on at least one of these hosts, and they are free and easy to make, so the reach could be large. I hope remoteStorage will one day accept git servers. Git also gives you conflict handling that WebDAV doesn't. It isn't the fastest API, but sync runs in the background and apps should be local first anyway. I hope the package helps people add sync to their apps while keeping them free. My expertise is scientific computing, not web development, so all of this is very much vibe coded. I don't expect developers to depend on the code, but I hope it is useful inspiration for adding a git backend to an app.

While adding git sync to FitoTrack, a FOSS fitness tracker, I started wondering how the social features people love in apps like Strava could work on a git backend. Below are five kinds of interaction between users and how git-as-backend might handle each one while keeping privacy, ease and trust in good shape. Some ideas have to give up one of the three, depending on what matters to you and your users. I haven't built any of this or tested whether it works. It's purely dreaming.

I judge each idea on three things: **trust** (who besides the git host you rely on), **ease** (whether someone can just sign in with the app, and whether everyone needs the same host) and **privacy** (what others can see, history included). Needing a Worker is one more trade, like the others, so those ideas sit in the same lists. This is written for open-source apps that don't want to run a server, for privacy or cost reasons. A company can afford a server and a Worker, so I'm not writing for them.

The library already supports one building block: `auth.store(repoId, { folder })` gives a store per repo, and each store syncs on its own. An app can hold a personal repo and a group repo at once today.

## 1. Public content

A blog, a trip page, a public list.

A public repo that anyone can read, with no sign-in. It works on every host and needs no trust. The cost is that everything is public, history included.

## 2. Public likes, comments and reviews

Letterbox, map reviews, Q and A: strangers add to something public.

<details>
<summary><b>Issues as an inbox, with a CI job</b>: trades ease</summary>

A visitor signs in on the repo's host and opens an issue (or a pull request). A job in that repo checks it, adds it to a JSON file, and closes the issue. I can block an account or change the rules by editing the workflow.

- **Trust:** only the host. The job runs with the host's own token, so there is no secret for anyone to hold.
- **Ease:** visitors need an account on the repo's host. Each host's issues and CI differ, so it won't be the same on GitHub, GitLab and Codeberg.
- **Privacy:** comments are public and tied to an account.
- Spam isn't prevented, only attributed to a real account, which I can block.
</details>

<details>
<summary><b>Comments in the commenter's own repo</b>: trades ease</summary>

A comment lives in the commenter's own public repo. A registry lists them, and a scheduled job builds one index so a page doesn't fetch many repos.

- **Trust:** hosts only. **Ease:** needs a way to tell the registry a comment exists. **Privacy:** public.
</details>

<details>
<summary><b>A small Worker that checks and writes</b>: adds a server, trades trust</summary>

A Worker holds a write token, checks each request against rules, then commits. It works across hosts and allows anonymous writes.

- **Trust:** whoever runs the Worker can read and change everything it handles. **Ease:** visitors need nothing. **Privacy:** public content, so little lost.
- Each app owner would have to deploy their own.
</details>

## 3. Collaboration

A shared to-do list, a trip plan, a household budget. Git is built for this.

<details>
<summary><b>Add people to a repo</b>: trades trust and privacy</summary>

The app opens the group's repo as a second connection. Everyone signs in on the same host.

- **Trust:** every member can read and write everything, and rewrite any record.
- **Ease:** easy for a household or a trip. Everyone needs an account on the host.
- **Privacy:** members see all files and the earlier history. Use one repo per group.
</details>

<details>
<summary><b>An organisation or group with roles</b>: trades ease</summary>

Viewers get read access, editors get write. This is the way to get true read-only for named people. Someone has to set up and run the organisation, so it suits clubs more than two friends.
</details>

## 4. Friends-only, without interaction

A Polar Steps or Strava style feed, or a blog, for chosen people. They read, they don't write. (A follower feed would suit FitoTrack, which is a modified app and doesn't use this package.)

<details>
<summary><b>Encrypted files in a public repo, key in the link</b>: trades privacy</summary>

The app encrypts the content in the browser. The key sits in the URL fragment (after `#`), which a browser never sends to a server. A friend opens a link; no account or host is needed.

- **Trust:** nobody except the people with the link.
- **Ease:** a link. Works on any host. Updates arrive when the viewer next fetches.
- **Privacy:** file names, sizes and commit times are visible. A friend who has the key can read every post, old ones included, and once shared a key can't be taken back. Removing someone means a new key and re-encrypting what's current. They keep what they already had.
</details>

<details>
<summary><b>One key per friend</b>: trades ease</summary>

Each post's key is wrapped for every friend's public key, exchanged by link or QR code. I can stop wrapping new posts for one person without changing anyone else's link. It takes more steps for friends, and the number of wrapped keys shows how many people follow.
</details>

<details>
<summary><b>A read-only token per friend</b>: trades ease</summary>

I create a read-only token on the host and send it to a friend, who pastes it into the app's token form. This works with the library today. Revoking one friend is deleting one token. It's technical for both sides, and a token gives read access to the whole repo.
</details>

<details>
<summary><b>A private repo in an organisation, friends with the read role</b>: trades ease</summary>

True read-only on the host's own permissions. Needs an organisation and an invite per friend on the same host. Friends see the whole repo and its history.
</details>

<details>
<summary><b>A Worker that hands out read access</b>: adds a server, trades trust</summary>

A Worker mints short-lived read-only tokens, or proxies reads, for anyone holding a share link. I can cut everyone off at once by deleting one entry. A variant keeps the credential encrypted with a secret that lives only in the share link, so the operator can't read it at rest, though it could change its code to read later requests. Running my own Worker removes that trust and adds a deployment.

- **Trust:** the Worker's operator. **Ease:** a link, live reads. **Privacy:** the operator can see what passes through unless I run it.
</details>

## 5. Interaction on friends-only content

Likes and comments on a private feed. This is the hardest case: many people each making small writes, each needing a permission check.

<details>
<summary><b>Reactions in each friend's own repo</b>: trades ease</summary>

A friend's app writes reactions into their own repo and shares read access with me. My app merges them into my repo, which the others read. Reactions appear only when my app runs, and every friend has to give me read access.
</details>

<details>
<summary><b>Issues on the private repo, with a CI job</b>: trades ease</summary>

Friends join with a role that can open issues but not push. The same job as in section 2 folds them in. Comments are visible to everyone with access, and it needs the organisation setup from section 4.
</details>

<details>
<summary><b>Encrypted comments as public issues</b>: trades privacy</summary>

The comment is encrypted with the group key, so the job can only limit size and rate, and each client drops bad items after decrypting. Author, time and size stay public.
</details>

<details>
<summary><b>A Worker on the owner's account</b>: adds a server, trades trust</summary>

It checks an allow list, validates each like or comment, and writes it. The cleanest user experience here. The cost is a deployment per owner, and the Worker's operator sees what passes through.
</details>

Interaction between friends is the most challenging scenario, and it probably justifies a small, transparent, secure Worker that has to sit on a host you trust. For most small apps it could run for free. It can also be combined with the encrypted-repo approach from section 4, so the Worker handles who may write while the content stays encrypted.
