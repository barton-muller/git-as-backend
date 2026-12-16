export interface OAuthState { login: string; access: string; expiresAt: number; refresh: string | null; refreshExpiresAt: number | null }
export interface OAuthRepo { full: string; branch: string; url: string }
export type OAuthHost = 'gitlab' | 'codeberg' | { kind: 'gitlab' | 'forgejo'; origin: string };
export interface OAuthOptions {
  host: OAuthHost;
  clientId: string;
  /** Where the host sends the person back. Default: this page. Can be another page of the same site that forwards the query. */
  redirectUri?: string | (() => string | Promise<string>);
  /** Default `api` on GitLab, the host's default elsewhere. */
  scope?: string;
  name?: string;
  storage?: { get(): unknown; set(value: OAuthState): unknown; del(): unknown };
  cleanUrl?: () => string;
  fetchImpl?: typeof fetch;
}
export interface OAuth {
  host: string;
  origin: string;
  auth(): Promise<OAuthState | null>;
  signedIn(): Promise<boolean>;
  login(): Promise<string | null>;
  signOut(): Promise<void>;
  signIn(): Promise<void>;
  /** `search` ('?code=...&state=...') finishes a return that arrived some other way; the page's URL is then left alone. */
  handleReturn(search?: string): Promise<OAuthState | null>;
  token(): Promise<string | null>;
  repos(): Promise<OAuthRepo[]>;
  createRepo(name: string, options?: { description?: string }): Promise<OAuthRepo>;
  repoUrl(path: string): string;
}
export function createOAuth(options: OAuthOptions): OAuth;
export const providers: Record<string, unknown>;
