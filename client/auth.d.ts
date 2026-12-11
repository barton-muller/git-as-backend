import type { Store } from './store.js';
export type ProviderId = 'github' | 'gitlab' | 'codeberg';
export interface AuthRepo { id: string; full: string; branch: string }
export interface AuthOptions {
  name?: string;
  github?: { clientId: string; relay: string; appSlug: string; storage?: { get(): unknown; set(v: unknown): unknown; del(): unknown }; cleanUrl?: () => string };
  gitlab?: { clientId: string; scope?: string };
  codeberg?: { clientId: string; scope?: string };
  /** For GitLab and Codeberg: where the host sends the person back. */
  redirectUri?: string;
  /** Where GitLab and Codeberg sign-ins are kept (default localStorage). */
  storage?: { get(): unknown; set(v: unknown): unknown; del(): unknown };
  cleanUrl?: () => string;
  fetchImpl?: typeof fetch;
  [io: string]: unknown;
}
export interface Auth {
  providers: ProviderId[];
  client(id: ProviderId): unknown;
  handleReturn(): Promise<ProviderId | null>;
  active(): Promise<ProviderId | null>;
  signIn(id: ProviderId): Promise<void>;
  signOut(): Promise<void>;
  login(): Promise<string | null>;
  repos(): Promise<AuthRepo[]>;
  createRepo(name: string, options?: { description?: string }): Promise<AuthRepo>;
  store(repoId: string, options?: { /** Default: the app name. Files live at <repo>/<folder>/. */ folder?: string; branch?: string }): Promise<Store>;
  installUrl(): string | null;
}
export const ORDER: ProviderId[];
export function createAuth(options?: AuthOptions): Auth;
