# git-as-backend: to-do (draft, not committed)

## Release and packaging
- Done: changelog, CI (`.github/workflows/test.yml`), SECURITY.md, CONTRIBUTING.md, relay Worker template renamed `git-as-backend-relay`, repo description and topics.
- Your deployed Worker keeps its old name; `GET /` reports the new name only after a redeploy. The demo's relay address and GitHub App slug in `docs/app.js` are your real, existing ones.
- [ ] v0.4.0 is tagged. Changes since are under `Unreleased` in the changelog: bump to 0.5.0, tag and create a GitHub Release when ready.
- [ ] Point Go Find Yourself and PlanHD at the tag instead of commit `5213381` (`git+https://github.com/barton-muller/git-as-backend.git#v0.5.0`; keep the lockfile on https, not ssh).
- [ ] npm: `git-as-backend` is free on the registry (404 today). Once your account works: `npm pack --dry-run` looks right (42 files, 65 kB, includes auth, oauth, signin-ui and all hosts), then `npm publish --provenance --access public` from CI or your machine.

## Verification against real hosts (only fakes so far; do on the laptop with local git servers)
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

## Docs
- [ ] README "How this was built" now says basic flows were tried by hand; update as you test more.
- [ ] Add a short "Which sign-in for which app" table (needs relay or not, repo scope, token lifetime) to the top of README.
- [ ] Diagram `docs/how-it-works.svg`: relay text now says "serverless, e.g. a Cloudflare Worker"; check it renders without overflow in dark mode.

## Yours (I cannot do these)
- [ ] npm account and first publish.
- [ ] Confirm Confidential is unticked on the GitLab and Codeberg apps (done per your message) and keep the new GitLab secret out of the repos.
