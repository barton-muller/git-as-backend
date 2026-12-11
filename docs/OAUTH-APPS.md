# Registering sign-in apps and creating tokens

Each git host needs the app to be registered once before people can sign in to it. This page covers all of them. You do the registration, not your users. Client IDs are public and go in your page's code.

| Host | What you register | Needs a relay | Secret | Per-repo access |
|---|---|---|---|---|
| GitHub | A **GitHub App** | Yes, one tiny serverless function ([where to run it](RELAY.md)) | Yes, held by the relay | Yes, the person picks repos |
| GitLab (gitlab.com) | An **OAuth application**, not confidential | No | None | No, every repo the person can write to |
| Codeberg | An **OAuth2 application**, not confidential | No | None | No, an all-access API token |
| Another Forgejo, Gitea or GitLab server | The same as above, on that server | No | None | As the server allows |
| Any host, no registration | The person makes an **access token** | No | None | Yes, if they scope the token to one repo |

The "Sign in with access token" button needs no registration at all, so it works from the first minute on any host. Add the others when you want a one-click sign-in.

## One registration for several sites

GitLab and Codeberg match the redirect address exactly, but let you list several. If your sites live under one address, such as `https://you.github.io/`, register just that home page as the redirect address and put the forwarder from [`examples/pages-home`](../examples/pages-home) on it. The page that starts a sign-in remembers itself, the host sends the person to your home page, and the forwarder sends them back with the code. Then a new app needs no change on the host.

Pass the same address as `redirectUri` to `createAuth()`. For local tests also register `http://127.0.0.1:<port>/` and leave `redirectUri` out when you run there.

## GitHub

GitHub's token endpoint has no CORS and needs a secret, so sign-in goes through the relay. Make a **GitHub App**, not an OAuth App: it is installed only on the repos the person picks. The steps, with every field, are in the [guide](GUIDE.md#set-up): [1. Make a GitHub App](GUIDE.md#1-make-a-github-app), [2. Deploy the relay](GUIDE.md#2-deploy-the-relay). You end up with a Client ID, an app slug and the relay's address, which go in `createAuth({ github: { clientId, relay, appSlug } })`.

## GitLab

1. Open **https://gitlab.com/-/user_settings/applications**. On a phone the settings menu is hidden behind the hamburger button, so the direct link is easier. Press **Add new application**.
2. **Name:** what people will see when they approve, for example `my-app`.
3. **Redirect URI:** your home page, one per line, plus `http://127.0.0.1:<port>/` for local tests.
4. **Confidential:** **untick it.** This makes it a public client, which is what lets a web page sign in with PKCE and no secret.
5. **Scopes:** tick `api`. The commit API this library uses needs it. `write_repository` only covers git over HTTP, not the API.
6. Save. Copy the **Application ID**. That is your `clientId`. If GitLab also shows a secret, the app is still confidential: edit it, untick Confidential, and renew the secret so the old one is dead.

GitLab cannot limit a token to chosen repos. Someone who signs in lets your site reach every project they can write to, so say so in your UI. Access tokens last 2 hours and are renewed behind the scenes with a refresh token.

A group-owned or self-hosted application is the same form under the group's or the server's **Applications**. For a server of your own use `createOAuth({ host: { kind: 'gitlab', origin: 'https://git.example.org' }, clientId })`.

## Codeberg

1. Open **https://codeberg.org/user/settings/applications**, scroll to **Manage OAuth2 applications**, and press **Create a new OAuth2 application**.
2. **Application name:** what people will see.
3. **Redirect URIs:** your home page, plus the local address, one per line.
4. **Confidential client:** **untick it.** If it stays ticked, Codeberg expects a secret and the browser sign-in fails.
5. Create. Copy the **Client ID** (a UUID). Ignore any client secret shown.

A Codeberg sign-in gives an all-access API token, so a signed-in site can reach everything the person can. Say so in your UI.

For another Forgejo or Gitea server, register the same way on that server and use `createOAuth({ host: { kind: 'forgejo', origin: 'https://git.example.org' }, clientId })`. The server has to allow web pages to call its token endpoint (CORS). Codeberg does.

## Access tokens

For the "Sign in with access token" button. The person pastes the repo address and a token. Keep the repo private, since the files in it are not encrypted. The token stays in the browser tab or on the device, depending on your app.

- **GitHub:** Settings, Developer settings, *Fine-grained personal access tokens*, *Generate new token*. Under *Repository access* choose *Only select repositories* and pick the one repo. Under *Repository permissions* set **Contents** to *Read and write*.
- **GitLab:** the project's *Settings, Access tokens*, *Add new token*. Role *Developer* or higher, scope `api`. A personal access token with `api` also works but covers every project.
- **Codeberg, Forgejo, Gitea:** *Settings, Applications*, *Generate new token*. Give it read and write access to *repository*.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| The host says the redirect URI is invalid | The address does not match one registered, character for character, including the trailing `/` |
| `invalid_client` after returning | The app is still confidential, or the Client ID was copied wrongly |
| Nothing happens after approving | The home page has no forwarder, or the sign-in started in a different browser tab or private window |
| "Could not reach …" | No network, or the server does not allow web pages to call its token endpoint |
| Sign-in works but writing fails with 403 | GitLab: the `api` scope is missing. GitHub: the app is not installed on that repo |
