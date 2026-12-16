import type { Store } from './store.js';
export type ProviderId = 'github' | 'gitlab' | 'codeberg';
export interface AuthRepo { id: string; full: string; branch: string }
export interface AuthOptions {
  name?: string;
  github?: { clientId: string; relay: string; appSlug: string; storage?: { get(): unknown; set(v: unknown): unknown; del(): unknown }; cleanUrl?: () => string;
    /** Where GitHub sends the person back. A function is called at each sign-in (loopback address for an app that signs in through the system browser). Default: this page. */
    redirectUri?: string | (() => string | Promise<string>) };
  gitlab?: { clientId: string; scope?: string };
  codeberg?: { clientId: string; scope?: string };
  /** For GitLab and Codeberg: where the host sends the person back. */
  redirectUri?: string | (() => string | Promise<string>);
  /** How to open the host's sign-in page. Default: navigate this page. Shared by all hosts. */
  navigate?: (url: string) => unknown;
  /** Where the pending sign-in is kept. Default sessionStorage; pass localStorage if the sign-in leaves for another program. */
  session?: { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void };
  cleanUrl?: () => string;
  fetchImpl?: typeof fetch;
  [io: string]: unknown;
}
export interface Auth {
  providers: ProviderId[];
  /** The per-host client: token(), signedIn(), and on GitHub history(), read(), writeMany(). */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client(id: ProviderId): any;
  /** Finish a sign-in the URL carries, or (with `search`, '?code=...&state=...') one that arrived some other way. */
  handleReturn(search?: string): Promise<ProviderId | null>;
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
