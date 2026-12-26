import type { Store } from 'git-as-backend/store';

export type Role = 'owner' | 'writer' | 'reader';
export interface Anchor { seq: number; fingerprint: string }
/** Non-extractable CryptoKeys. Structured-cloneable: keep it in IndexedDB. */
export interface Session { vault: string; member: string; key: CryptoKey; signer: CryptoKey }
export type NewSecret = { raw: Uint8Array } | { code: string };
export type Secret = NewSecret | { session: Session };
export interface AnchorOptions { anchor?: Anchor | null; onAnchor?: (anchor: Anchor) => unknown }

export interface Vault {
  /** Plaintext view of the vault, for syncFiles(). */
  readonly store: Store;
  readonly id: string;
  readonly role: Role;
  readonly anchor: Anchor | null;
  readonly freshness: 'verified' | 'first' | 'gap';
  session(): Session;
  members(): Promise<{ id: string; role: Role; name?: string }[]>;
  invite(options?: { role?: 'writer' | 'reader'; name?: string }): Promise<{ code: string; member: string; anchor: Anchor }>;
  /** Removes a member and re-encrypts everything under a new key. False if there is no such member. */
  revoke(member: string): Promise<boolean>;
  rotate(): Promise<void>;
  addUnlock(current: NewSecret, secret: NewSecret): Promise<void>;
  acceptRollback(): Promise<void>;
}
export function createVault(store: Store, options?: { raw?: Uint8Array; allowExistingFiles?: boolean; onAnchor?: AnchorOptions['onAnchor'] }): Promise<{ vault: Vault; recoveryCode: string }>;
export function openVault(store: Store, secret: Secret, options?: AnchorOptions): Promise<Vault>;

export interface InboxItem { id: string; sealed: string }
export function newInbox(): Promise<{ publicKey: string; privateKey: string }>;
export function sealForInbox(publicKey: string, value: unknown, id?: string): Promise<InboxItem>;
export function openFromInbox(privateKey: string, item: InboxItem): Promise<unknown>;
export function inboxPermission(file: string, maxLength?: number): object;

export interface ShareRef { shareId: string; secret: string }
export function createShare(endpoint: string, options: { repoUrl: string; token: string; permission: unknown; ownerId: string; folder?: string }, fetchImpl?: typeof fetch): Promise<ShareRef>;
/** Throws NotAllowed when the host shows that the token reaches more than this repo, or that the repo is not private. What the host does not tell counts as fine. */
export function checkToken(repoUrl: string, token: string, fetchImpl?: typeof fetch): Promise<void>;
export function invitePerson(vault: Vault, options: { endpoint: string; repoUrl: string; token: string; ownerId: string; folder?: string; role?: 'writer' | 'reader'; name?: string }, fetchImpl?: typeof fetch): Promise<{ share: ShareRef; code: string; member: string }>;
export function removePerson(vault: Vault, options: { endpoint: string; share: ShareRef; member: string }, fetchImpl?: typeof fetch): Promise<void>;
export function revokeShare(endpoint: string, share: ShareRef, fetchImpl?: typeof fetch): Promise<{ ok: boolean }>;
export function gabcStore(options: ShareRef & { endpoint: string; token?: string | (() => string | Promise<string>); callerId?: string; fetch?: typeof fetch }): Store;
export function shareLink(page: string, share: ShareRef): string;
export function parseShareLink(link: string): ShareRef | null;

export class IntegrityError extends Error {}
export class RollbackError extends Error {}
export class LockedError extends Error {}
export class NotAllowed extends Error {}
