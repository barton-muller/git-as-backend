import type { ProviderId } from './auth.js';
export interface SignInOptions {
  providers?: ProviderId[];
  onProvider?: (id: ProviderId) => void;
  /** Shows the "Advanced: connect with a token" form when given. */
  onToken?: (value: { url: string; token: string; branch: string }) => void;
  tokenHelpUrl?: string;
  tokenPlaceholder?: string;
  labels?: Partial<Record<ProviderId | 'token', string>>;
  /** Extra elements shown after the host buttons and before the token form. */
  extra?: HTMLElement[];
}
export interface SignInUi { el: HTMLElement; setError(message: string): void; setBusy(busy: boolean): void; destroy(): void }
export const NAMES: Record<ProviderId | 'git', string>;
export function createSignIn(options?: SignInOptions): SignInUi;
