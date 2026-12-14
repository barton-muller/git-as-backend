// Tests for connect-model.js with a fake auth object. Node only, no browser.
import { createConnectModel, validRepoName } from './connect-model.js';

let failed = 0;
const check = (name, ok) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`); if (!ok) failed++; };

const make = (o = {}) => {
  const st = { provider: null, repos: [{ id: '1', full: 'alice/data', branch: 'main' }], calls: [], createFails: '', lag: false, ...o };
  const auth = {
    providers: ['github', 'gitlab'],
    installUrl: () => (st.provider === 'github' ? 'https://github.com/apps/x/installations/select_target' : null),
    signIn: async (id) => { st.calls.push(`signIn:${id}`); if (st.signInFails) throw new Error('blocked'); },
    signOut: async () => { st.provider = null; st.calls.push('signOut'); },
    active: async () => st.provider,
    login: async () => 'alice',
    repos: async () => st.repos.slice(),
    createRepo: async (name) => {
      st.calls.push(`create:${name}`);
      if (st.createFails) throw new Error(st.createFails);
      const r = { id: `n-${name}`, full: `alice/${name}`, branch: 'main' };
      if (!st.lag) st.repos = [...st.repos, r];
      return r;
    },
  };
  return { st, model: createConnectModel({ auth, onInstall: () => st.calls.push('install') }) };
};

{
  const { model } = make();
  let notes = 0;
  model.subscribe(() => notes++);
  check('starts in the loading phase', model.state.phase === 'loading');
  await model.refresh();
  check('signed out when there is no sign-in', model.state.phase === 'signed-out' && model.state.providers.join() === 'github,gitlab' && notes > 0);
}
{
  const { st, model } = make({ provider: 'github' });
  await model.refresh();
  check('signed in: login, provider and repos are loaded', model.state.phase === 'signed-in' && model.state.login === 'alice' && model.state.provider === 'github' && model.state.repos[0].provider === 'github' && model.state.busy === '');
  check('install link is offered on GitHub and noted when followed', model.state.installUrl?.includes('select_target') && model.install() === model.state.installUrl && st.calls.includes('install'));
  const r = await model.create('app-data');
  check('create makes a repo and returns it', r?.created === true && r.repo.full === 'alice/app-data' && model.state.repos.length === 2);
  const again = await model.create('data');
  check('create reuses a repo that has the name', again?.existing === true && again.repo.full === 'alice/data' && !st.calls.includes('create:data'));
  check('a bad name is refused without calling the host', (await model.create('no spaces')) === null && /letters, numbers/.test(model.state.error) && !st.calls.includes('create:no spaces'));
  await model.signOut();
  check('sign out returns to signed-out', model.state.phase === 'signed-out' && model.state.repos.length === 0);
}
{
  const { model } = make({ provider: 'github', createFails: 'boom' });
  await model.refresh();
  check('create failure is reported and clears busy', (await model.create('x')) === null && model.state.error === 'boom' && model.state.busy === '');
}
{
  const { model } = make({ provider: 'github', lag: true });
  await model.refresh();
  check('GitHub: a repo missing from the list asks for Add existing', (await model.create('late')) === null && /Add existing/.test(model.state.error));
}
{
  const { model } = make({ provider: 'gitlab', lag: true });
  await model.refresh();
  const r = await model.create('late');
  check('GitLab: a repo missing from the list is used directly', r?.created === true && r.repo.full === 'alice/late' && r.repo.provider === 'gitlab');
}
{
  const { model } = make({ signInFails: true });
  await model.signIn('github');
  check('sign-in start errors land in state.error', model.state.error === 'blocked' && model.state.busy === '');
}
check('validRepoName', validRepoName('app-data') && validRepoName('a.b_c') && !validRepoName('') && !validRepoName('a/b'));

console.log(failed ? `${failed} FAILED` : 'connect-model checks passed');
process.exit(failed ? 1 : 0);
