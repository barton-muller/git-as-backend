import type { SignInOptions } from './signin-ui.js';
import type { ProviderId } from './auth.js';
export interface RepoChoice { id: string; full: string; branch: string; provider: ProviderId }
export interface ConnectOptions extends Pick<SignInOptions, 'onToken' | 'tokenHelpUrl' | 'tokenPlaceholder' | 'labels' | 'extra'> {
  /** The object from createAuth(). */
  auth: any;
  /** The person chose a repo, or New made or reused one. */
  onChoose: (repo: RepoChoice, info: { created: boolean; existing: boolean; via: 'select' | 'new' }) => void;
  onSignOut?: () => void;
  /** Runs just before the page leaves for the host's sign-in. */
  beforeSignIn?: (id: ProviderId) => void;
  /** Runs before GitHub's page for adding a repo opens. */
  onInstall?: () => void;
  /** The name New offers in a text field (the person can change it and confirm with the tick), reused when a repo with the chosen name exists. Default app-data. */
  repoName?: string;
  repoDescription?: string;
}
export interface ConnectUi {
  el: HTMLElement;
  signIn: import('./signin-ui.js').SignInUi;
  refresh(): Promise<void>;
  wait(text: string): void;
  setError(error: unknown): void;
  destroy(): void;
}
export function createConnect(options: ConnectOptions): ConnectUi;
