import type { Store } from 'git-as-backend/store';

export type Role = 'owner' | 'writer' | 'reader';
export interface Anchor { seq: number; fingerprint: string }
/** Non-extractable CryptoKeys. Structured-cloneable: keep it in IndexedDB. */
export interface Session { vault: string; member: string; key: CryptoKey; signer: CryptoKey }
/** Where this device keeps the newest version it has seen of each vault. Without it a rollback is only noticed until the page closes. */
export interface Anchors { get(vaultId: string): Promise<Anchor | undefined>; set(vaultId: string, anchor: Anchor): Promise<unknown> }
export interface Member<Info = unknown> { id: string; role: Role; info: Info }

export interface Vault {
  /** Plaintext view of the vault, for syncFiles(). */
  readonly store: Store;
  readonly role: Role;
  readonly session: Session;
  /** Owner only: the people invited. */
  members<Info = unknown>(): Promise<Member<Info>[]>;
  /** Owner only: returns the new member's code. */
  invite(role: 'writer' | 'reader', info?: unknown): Promise<string>;
  /** Owner only: removes a member and encrypts everything again under a new key. */
  revoke(member: string): Promise<void>;
}
export function createVault(store: Store, options?: { anchors?: Anchors }): Promise<{ vault: Vault; recoveryCode: string }>;
export function openVault(store: Store, secret: { code: string; session?: undefined } | { session: Session; code?: undefined }, options?: { anchors?: Anchors }): Promise<Vault>;

/** Throws NotAllowed when the host shows that the token reaches more than this repo, or that the repo is not private. What the host does not tell counts as fine. */
export function checkToken(repoUrl: string, token: string): Promise<void>;
export interface Repo { repoUrl: string; folder?: string; token: string }
export interface ShareRef { shareId: string; secret: string }
export type Person = Member<{ name: string; share: ShareRef }>;
export function createShare(endpoint: string, options: Repo & { permission: unknown }): Promise<ShareRef>;
export function revokeShare(endpoint: string, share: ShareRef): Promise<unknown>;
export function invitePerson(vault: Vault, endpoint: string, options: Repo & { role: 'writer' | 'reader'; name: string }): Promise<{ share: ShareRef; code: string }>;
export function removePerson(vault: Vault, endpoint: string, person: Person): Promise<void>;
export function gabcStore(endpoint: string, share: ShareRef): Store;
export function shareLink(page: string, share: ShareRef): string;
export function parseShareLink(link: string): ShareRef | null;

/** The repo holds something no authorised member wrote, or lacks something one did. */
export class IntegrityError extends Error {}
/** Authentic, but older than, or a different branch from, what this device has seen. */
export class RollbackError extends Error {}
/** Wrong code, or this member was removed. */
export class LockedError extends Error {}
export class NotAllowed extends Error {}
