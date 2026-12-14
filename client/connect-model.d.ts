import type { ProviderId } from './auth.js';
import type { RepoChoice } from './connect-ui.js';
export interface ConnectState {
  phase: 'loading' | 'signed-out' | 'signed-in';
  providers: ProviderId[];
  provider: ProviderId | null;
  login: string;
  repos: RepoChoice[];
  busy: '' | 'repos' | 'create' | 'signin';
  error: string;
  installUrl: string | null;
}
export interface ConnectModelOptions {
  /** The object from createAuth(). */
  auth: any;
  repoDescription?: string;
  /** Runs when the person follows the link to GitHub's repo chooser. */
  onInstall?: () => void;
}
export interface ConnectModel {
  readonly state: ConnectState;
  subscribe(listener: () => void): () => void;
  setError(e: unknown): void;
  refresh(): Promise<void>;
  loadRepos(): Promise<RepoChoice[]>;
  signIn(id: ProviderId): Promise<void>;
  signOut(): Promise<void>;
  install(): string | null;
  create(name: string): Promise<{ repo: RepoChoice; created: boolean; existing: boolean } | null>;
}
export const REPO_NAME: RegExp;
export function validRepoName(name: string): boolean;
export function createConnectModel(options: ConnectModelOptions): ConnectModel;
