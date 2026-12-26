// A vault written by an earlier version must stay readable: vectors.json is only regenerated when the format changes on purpose.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { memoryStore } from 'git-as-backend/store';
import { openFromInbox } from '../src/inbox.js';
import { openVault } from '../src/index.js';
import { dump } from './helpers.mjs';

test('the stored vault opens with every secret', async () => {
  const v = JSON.parse(readFileSync(new URL('./vectors.json', import.meta.url), 'utf8'));
  const store = memoryStore();
  await store.commit(null, v.files);
  for (const secret of [{ code: v.recoveryCode }, { code: v.readerCode }]) assert.deepEqual(await dump(await openVault(store, secret)), v.expected);
});

test('the stored inbox items open: one sealed here, one sealed by tools/seal.py', async () => {
  const { inbox, pythonItem } = JSON.parse(readFileSync(new URL('./vectors.json', import.meta.url), 'utf8'));
  for (const item of [inbox.item, pythonItem]) assert.deepEqual(await openFromInbox(inbox.privateKey, item), inbox.value);
});
