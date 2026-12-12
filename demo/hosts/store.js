// The store every host shares. An adapter (github.js, gitlab.js, forgejo.js) only translates this small set of calls to its host's API:
//
//   ops.repoInfo()                            -> { defaultBranch, canWrite }   canWrite is undefined when the host does not say
//   ops.branchHead(branch)                    -> commit id, or null when the branch does not exist
//   ops.listFiles(head)                       -> { path: contentId } of every file at that commit (all pages, files only)
//   ops.readBlob(id)                          -> the text of a file
//   ops.commit(branch, head, list, message)   -> new commit id. list is [{ op: 'create' | 'update' | 'delete', path, text, id }],
//                                                id being the current content id of an updated or deleted file.
//                                                One commit for all of it. Throws Conflict when the host says the files or
//                                                the branch are not as the commit assumed
//   ops.createBranch(name, from)              -> true when created, false when it existed
//
// Everything that must behave the same on every host is here and nowhere else: the head check, create versus update, deletes of
// files that are not there, folders, empty repos, a missing repo versus a missing branch, and branches.

import { Conflict, Unsupported } from './errors.js';
import { gitBlobId } from './blob.js';

export function createGitStore({ host, label, ops, branch, folder = '', concurrency }) {
  const trimmed = folder.replace(/^\/+|\/+$/g, '');
  const prefix = trimmed ? `${trimmed}/` : '';
  let last = { revision: null, files: {}, at: 0, primed: false }; // every file of the last fetch, with full paths, when it was current, and whether the caller vouched for it (prime)

  const inFolder = (files) => Object.fromEntries(Object.entries(files).filter(([p]) => p.startsWith(prefix)).map(([p, id]) => [p.slice(prefix.length), id]));
  const emptyRepo = () => new Unsupported(`${label} cannot take the first commit of an empty repo through its API. Add a first commit (a README) on ${label}, then connect.`, { host });

  const store = {
    host,
    label,
    branch,
    folder: trimmed,
    // What this host can do. The conformance suite checks that these are true.
    //   createOnEmpty  can take the first commit of an empty repo (no host does, see emptyRepo)
    //   concurrency    what makes a commit fail when someone else committed between our head check and the host call:
    //                  'branch' the host refuses a commit that is not on top of the branch (git's fast-forward rule)
    //                  'files'  the host refuses a change to a file that changed since we read it (a commit that touches other files goes through)
    capabilities: { createOnEmpty: false, concurrency },

    repoInfo: () => ops.repoInfo(),

    async fetch() {
      const head = await ops.branchHead(branch);
      if (head === null) {
        // No such branch. If the repo itself is missing, say so, instead of calling it empty.
        await ops.repoInfo();
        last = { revision: null, files: {}, at: Date.now(), primed: false };
        return { revision: null, files: {} };
      }
      last = { revision: head, files: await ops.listFiles(head), at: Date.now(), primed: false };
      return { revision: head, files: inFolder(last.files) };
    },

    read: (id) => ops.readBlob(id),

    // Just the branch's head commit, one request. null for a branch with no commits.
    head: () => ops.branchHead(branch),

    // Tells the store what the repo held at `revision` ({ path: contentId } relative to the folder), when the caller already knows it,
    // so a commit does not need a fetch first. Only paths the next commit changes are looked up, so a partial list is enough.
    prime({ revision, files }) {
      last = { revision, files: Object.fromEntries(Object.entries(files).map(([p, id]) => [prefix + p, id])), at: Date.now(), primed: true };
    },

    // The content id the host will list for this text, computed here. Git hosts all use git's own blob id.
    idOf: (text) => gitBlobId(text),

    async commit(expected, changes, message = 'Sync') {
      if (expected === null || expected === undefined) throw emptyRepo();
      // Hosts that refuse a commit that is not on top of the branch say so themselves, so the head is not asked again. The others get the
      // check, unless the caller read the head a moment ago and primed the store with it.
      const fresh = last.primed && last.revision === expected && Date.now() - last.at < 3000;
      if (concurrency !== 'branch' && !fresh && (await ops.branchHead(branch)) !== expected) throw new Conflict();
      if (last.revision !== expected) {
        await store.fetch();
        if (last.revision !== expected) throw new Conflict();
      }
      const list = [];
      for (const [path, text] of Object.entries(changes)) {
        const full = prefix + path;
        const exists = last.files[full] !== undefined;
        const id = last.files[full]; // the content id the host has now, which update and delete name
        if (text === null) { if (exists) list.push({ op: 'delete', path: full, id }); } // deleting what is not there is nothing to do
        else list.push({ op: exists ? 'update' : 'create', path: full, text, id });
      }
      if (!list.length) return expected;
      return ops.commit(branch, expected, list, message);
    },

    // Makes sure the branch exists. A new branch starts from `from` if that branch exists, otherwise from the default branch.
    // Returns true when it had to create it.
    async ensureBranch({ from } = {}) {
      const info = await ops.repoInfo();
      if (branch === info.defaultBranch) return false;
      if ((await ops.branchHead(branch)) !== null) return false;
      const start = from && from !== branch && (await ops.branchHead(from)) !== null ? from : info.defaultBranch;
      if ((await ops.branchHead(start)) === null) throw emptyRepo();
      return ops.createBranch(branch, start);
    },
  };
  return store;
}

