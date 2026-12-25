export { createVault, openVault } from './vault.js';
export { newRecordKey, recordStore, sealedLength } from './records.js';
export { inboxPermission, newInbox, openFromInbox, sealForInbox } from './inbox.js';
export { createShare, gabcStore, parseShareLink, revokeShare, shareLink } from './gabc.js';
export { IntegrityError, LockedError, NotAllowed, RollbackError } from './errors.js';
