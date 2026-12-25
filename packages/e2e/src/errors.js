// Conflict (from git-as-backend) keeps its meaning: someone else committed, merge again. These four never mean that.
class E2EError extends Error {
  constructor(message) { super(message); this.name = this.constructor.name; }
}
// The repo holds something no authorised member wrote, or lacks something one did.
export class IntegrityError extends E2EError {}
// Authentic, but older than (or a different branch from) what this device has already seen.
export class RollbackError extends E2EError {}
// Wrong code or passphrase, or this member was removed.
export class LockedError extends E2EError {}
// The caller asked for something this member or this store may not do.
export class NotAllowed extends E2EError {}
