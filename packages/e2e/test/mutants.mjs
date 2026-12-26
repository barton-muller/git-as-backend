// Removes one security check at a time and runs the tests: each removal must make them fail. node test/mutants.mjs
import { execFile } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const MUTANTS = [
  ['key commitment', 'seal.js', 'if (!equal(check, raw.subarray(32, 64))) throw fail();', ''],
  ['context in the key and tag', 'seal.js', "const info = encodeList(['gabe1', ...context]);", "const info = encodeList(['gabe1']);"],
  ['keyring signature', 'keyring.js', "!(await verify(owner.publicKey, ['keyring', envelope.body], envelope.sig))", 'false'],
  ['vault id belongs to the owner key', 'keyring.js', 'id !== body.vault || ', ''],
  ['vault id in the unlock box', 'keyring.js', 'identity.vault !== body.vault', 'false'],
  ['pinned vault id', 'vault.js', 'body.vault !== keys.vault', 'false'],
  ['reader role on read', 'vault.js', "!author || author.role === 'reader'", '!author'],
  ['manifest signature', 'vault.js', "!(await verify(author.publicKey, ['manifest', body.vault, body.epoch, by, box], sig))", 'false'],
  ['manifest names its keyring', 'vault.js', 'manifest.keyring !== keyring.digest', 'false'],
  ['version went back', 'vault.js', 'if (gap < 0) throw', 'if (false) throw'],
  ['history is a continuation', 'vault.js', '!== anchor.fingerprint) {', '=== null) {'],
  ['missing file', 'vault.js', 'if (!blobs[f.name]) throw', 'if (false) throw'],
  ['content digest', 'vault.js', '(await digest(box)) !== sha', 'false'],
  ['commit message', 'vault.js', 'inner.commit(expected, changes, MESSAGE)', 'inner.commit(expected, changes, [...puts.values()].join())'],
  ['padding', 'vault.js', 'pad(concat(encodeList([path]), utf8(body)))', 'pad(concat(encodeList([path]), utf8(body)), 0)'],
  ['fine-grained token', 'token.js', 'if (refused) throw', 'if (false) throw'],
  ['token for one repo', 'token.js', 'if (other) throw', 'if (false) throw'],
  ['private repo', 'token.js', 'if (host.isPrivate(repo) === false) throw', 'if (false) throw'],
  ['(control: nothing removed)', 'inbox.js', "const PREFIX = 'gabi1.';", "const PREFIX = 'gabi1.' ;", 'same'],
];

const SUITES = { 'seal.js': ['seal', 'malicious-host'], 'keyring.js': ['malicious-host'], 'vault.js': ['malicious-host'], 'gabc.js': ['gabc'], 'token.js': ['token'], 'inbox.js': ['gabc'], all: ['vault', 'malicious-host', 'gabc', 'seal'] };

const run = ([name, file, from, to, equivalent]) => new Promise((resolve) => {
  const dir = mkdtempSync(join(tmpdir(), 'mutant-'));
  for (const d of ['src', 'test', 'package.json']) cpSync(join(root, d), join(dir, d), { recursive: true });
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'));
  const path = join(dir, 'src', file);
  const src = readFileSync(path, 'utf8');
  if (!src.includes(from)) return resolve([name, 'STALE']);
  writeFileSync(path, src.replaceAll(from, to));
  const env = { ...process.env, GABC_DIR: process.env.GABC_DIR ?? join(root, '../../../git-as-backend-central') };
  execFile(process.execPath, ['--test', '--test-concurrency=1', ...SUITES[equivalent ? 'all' : file].map((t) => `test/${t}.test.mjs`)], { cwd: dir, env }, (err) => {
    rmSync(dir, { recursive: true, force: true });
    resolve([name, err ? (equivalent ? 'BROKEN HARNESS' : 'caught') : equivalent ? 'passes, as it should' : 'SURVIVED']);
  });
});

let bad = 0;
const queue = [...MUTANTS];
await Promise.all([0, 1, 2, 3].map(async () => {
  while (queue.length) {
    const [name, result] = await run(queue.shift());
    if (/^[A-Z]/.test(result)) bad++;
    console.log(`${result.padEnd(24)}${name}`);
  }
}));
process.exit(bad ? 1 : 0);
