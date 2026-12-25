// Writes test/vectors.json: a vault with fixed secrets, for tools/decrypt.py and any other implementation. Run only on a format change.
import { writeFileSync } from 'node:fs';
import { memoryStore } from 'git-as-backend/store';
import { createVault, newInbox, sealForInbox } from '../src/index.js';
import { put } from './helpers.mjs';

const store = memoryStore();
const passphrase = 'Ünusual staple battery';
const { vault, recoveryCode } = await createVault(store, { passphrase });
const expected = { 'accounts/rent.json': '{"rent":1200}\n', 'ünicode "name".csv': 'date,amount\r\n2026-12-01,-1200,€\r\n', empty: '', 'big.txt': 'line\n'.repeat(5000) };
await put(vault, { ...expected, gone: 'x' });
await put(vault, { gone: null });
const reader = await vault.invite({ role: 'reader', name: 'accountant' });
await vault.revoke((await vault.invite({ role: 'writer' })).member);
const inbox = await newInbox();
const inboxValue = { name: 'ü.csv', text: 'a,b\r\n' };
const item = await sealForInbox(inbox.publicKey, inboxValue, 'item-1');
writeFileSync(new URL('./vectors.json', import.meta.url), `${JSON.stringify({ recoveryCode, passphrase, readerCode: reader.code, expected, files: store.files, inbox: { ...inbox, value: inboxValue, item } }, null, 1)}\n`);
