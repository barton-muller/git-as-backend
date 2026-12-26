# Security

Report a problem privately through GitHub's "Report a vulnerability" on this repository's Security tab, or open an issue that says only that you have a report and no details.

What to know when you assess a report:

- The library runs in the page. It holds the person's access token in the browser, so any script on the page can read it. Protect the page from XSS first: see the Security section of `docs/GUIDE.md`.
- The relay holds the GitHub App's client secret and nothing else. It keeps no data and no tokens, and only answers the origins you list.
- Files in the person's repo are not encrypted. Whoever can read the repo can read them. The separate package [git-as-backend-e2e](https://github.com/barton-muller/git-as-backend-e2e) encrypts them end to end.
- GitLab and Codeberg sign-in use public OAuth clients with PKCE. There is no secret to leak, but their tokens are not limited to one repo; use an access token scoped to one repo where that matters.

This is early software. There is no bug bounty.
