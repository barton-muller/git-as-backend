# Ideas for interactions between users

Many incredible FOSS apps have been built especially since generative AI has reduced the skill and time barrier to development. However I found the sync functionalities very limited. It requires a server which costs to run which means the app needs to therefore be monetised either with tracking, ads, or a pay wall. There are many self hosted apps but that limits reach to tech forward people and even as tech literate person I can't be bothered to run a server for every app I want and maintain it all. The RemoteStorage protocol addresses this exact problem but it requires you to host a remote storage server and adoption has been very limited unfortunately. Whilst building a trip planning PWA using a GitHub static I realised I could use an fine grained access token to use one of my repos as a sync backend. Making fine grained tokens was a pain and so I made a GitHub app that you can sign into with one click unfortunately this needed a small function on a server (cloudflare or ...) for token exchange. I've also expanded it to accept other git hosts like ... since GitHub is run by Microsoft... I found this git-as-backend pattern worked very well and used it in a 2nd time management project (link) and thus to git-as-backend was born.  I think most tech forward people have at least one of these accounts and they are free and easy to make so reaching a large audience should be possible. I hope one day remote storage accepts git servers but git does also provide useful features for conflict handling over webDAV for example. It's not the fastest API but sync always happens in background and apps should be built local first. I hope this package which can help people add this sync functionality to their apps whilst keeping them free. My expertise is in scientific computing not web development and so this is all very much vibe coded. So I don't expect developers to use this code but it hopefully makes a good inspiration to help you include a git-as-backend easily in apps.

Whilst adding a git backend sync to Fitotrack (Foss fitness tracker) I was thinking about how you could implement the social features (like Strava) that people love using a git-as-backend.
Here I explore 5 cases of interactions between users and how a git-as-backend could be used for all of them in future whilst preserving privacy, ease and requiring minimal trust. For some you need to sacrifice one of the 3 depending on what's important to you and the users. I haven't built any of this or tested that implementation ideas could work, purely dreaming.

> [!NOTE]
> Here are my ideas for how git-as-backend could be used for apps where users can interact whilst preserving privacy, ease and requiring minimal trust. I haven't built any of this or tested that implementation ideas could work.

git-as-backend gives each person their own storage. My apps are single-user today, but people ask what happens when someone else is involved: a shared trip, a friend following a run, a comment on a post. These are the ways I think it could work, written for open-source apps that don't want to run a server, for privacy or for cost. A company can afford a server and a Worker, so I'm not writing for them.

I judge each idea on three things: **trust** (who besides the git host do you rely on), **ease** (can someone just sign in with the app, and does everyone need the same host), and **privacy** (what can others see, history included). Needing a Worker is one more trade, like the others, so those ideas sit in the same lists.

The library already helps with one thing: `auth.store(repoId, { folder })` gives a store per repo, and each store syncs on its own. An app can hold a personal repo and a group repo at once today.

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
