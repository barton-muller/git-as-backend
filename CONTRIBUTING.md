# Contributing

Issues and pull requests are welcome.

- `npm test` runs everything: the relay, the client, the merge rules, the demo backend and every host adapter against a fake server of its host. It needs Node 18 or newer and no network.
- A change to `client/` also needs `npm run sync-docs`, which copies the files the demo page serves into `docs/demo/`. A test fails when they differ. The demo is served by Pages (Settings, Pages, Source: deploy from branch `main`, folder `/docs`).
- A host difference belongs in `client/hosts/` with its fake in `client/testing/fakes/` and a case in the conformance suite, not in the shared store.
- Keep the library small and free of dependencies. Prefer plain sentences in docs, no hype.
- Most of the code was written with an AI assistant. Review it as you would anything else.
