# git-as-backend: to-do (draft, not committed)

## Release and packaging
- [ ] Changelog is stale: `Unreleased` still says "vertical demo", "Choose another repo". Rewrite it (desktop layout, auto-sync triggers, new logo, GitLab/Codeberg new repo, sign-in notice, size limits).
- [ ] `package.json` says 0.4.0 but the last tag is v0.3.0 and the last GitHub release is v0.3.0. Tag what 0.4.0 was, or skip to 0.5.0 and tag that.
- [ ] Tag and create a GitHub Release (`v0.5.0`) with the changelog text. This is what "publishing on GitHub" means for installs from git.
- [ ] Point Go Find Yourself and PlanHD at the tag instead of commit `5213381` (`git+https://github.com/barton-muller/git-as-backend.git#v0.5.0`; keep the lockfile on https, not ssh).
- [ ] npm: `git-as-backend` is free on the registry (404 today). Once your account works: `npm pack --dry-run` looks right (42 files, 65 kB, includes auth, oauth, signin-ui and all hosts), then `npm publish --provenance --access public` from CI or your machine.
- [ ] Not needed: GitHub Packages. It needs a token even to install a public package, which is worse for users than installing from git or npm.
- [ ] No CI. Add `.github/workflows/test.yml` running `npm test` on push and PR (Node 20 and 22).
- [ ] Repo settings (the proxy blocks me): set the description, drop the `cloudflare-workers` topic, add `codeberg`, `forgejo`, `oauth`, `pkce`.
- [ ] Add `SECURITY.md` (how to report, what the relay can and cannot see) and short `CONTRIBUTING.md`.

## Naming leftovers
- [ ] `wrangler.toml` name is `pages-storage` and `docs/GUIDE.md` shows `pages-storage.<you>.workers.dev`; your deployed relay is `pages-storage-active`; the relay repo is `pages-storage-active`. Pick one name for the relay and align docs, wrangler config and the deployed worker.
- [ ] Rename the `pages-storage-active` repo or archive it if the relay now lives in this repo.
- [ ] Search both app repos and the home page for old `pages-storage` mentions.

## Verification against real hosts (only fakes so far)
- [ ] Codeberg "New" repo failed for you once. I could not reproduce it. Next time it fails, copy the exact message. Fix shipped: a new repo is selected directly even when the host's list lags.
- [ ] Two devices editing the same list on GitHub, GitLab and Codeberg, offline edits, then merge.
- [ ] A larger file (1, 5, 20 MB) on each host. Limits found in docs/GUIDE.md are from docs only.
- [ ] A self-hosted Forgejo or Gitea with CORS enabled.
- [ ] Token expiry and refresh after 8 hours on GitHub; GitLab and Codeberg refresh tokens.
- [ ] Sign out then sign in again on each host in the demo, Go Find Yourself and PlanHD (the cached-script bug is fixed; confirm).

## FitoTrack (built here, not run on a device)
- [ ] Install the CI build and check: sign-in with Codeberg and GitLab, "Signing in…" message, new repo, first sync.
- [ ] Steps: record steps on two devices (or reinstall) and confirm `fitness/steps/YYYY-MM.json` files appear and merge.
- [ ] Background sync: put the phone offline, record a workout, go online and confirm it uploads within 6 hours or at next launch.
- [ ] Decide whether to shorten the background interval (Android minimum is 15 minutes).
- [ ] GitLab sign-in hit a Cloudflare check; you think it was repeated auth attempts. Leave unless it recurs.

## Speed
- [ ] First sync on a newly picked repo takes several seconds: 4 to 6 requests in sequence plus preflights. Option: read the one JSON file directly (skip the tree listing) on the first sync.
- [ ] Consider a longer preflight cache by sending fewer custom headers (hosts decide this).

## Apps
- [ ] Go Find Yourself and PlanHD: check the repo-choice screen after sign-in is as clear as the demo's now is ("Next: choose a repo", a Select affordance on each repo).
- [ ] Both apps: the "Signing in…" pill appears only for the sign-in return; add a loading state for the repo list if it is slow.
- [ ] README and docs of both apps still describe sync as "Sync now"; the 30 s / focus / reconnect triggers are not documented.

## Docs
- [ ] README "How this was built" now says basic flows were tried by hand; update as you test more.
- [ ] Add a short "Which sign-in for which app" table (needs relay or not, repo scope, token lifetime) to the top of README.
- [ ] Diagram `docs/how-it-works.svg`: relay text now says "serverless, e.g. a Cloudflare Worker"; check it renders without overflow in dark mode.

## Promotion (after the live sign-ins are checked)
- [ ] Short post/README top for Show HN: lead with the demo link and the no-backend claim; be upfront that it is early and mostly AI-written.
- [ ] Add the project to unhosted/remoteStorage-adjacent lists and link from the home page card.
- [ ] Make a 20 s screen recording of the demo (you rejected the GIF; a short mp4 or none).

## Yours (I cannot do these)
- [ ] npm account and first publish.
- [ ] GitHub repo description and topics.
- [ ] Confirm Confidential is unticked on the GitLab and Codeberg apps (done per your message) and keep the new GitLab secret out of the repos.
