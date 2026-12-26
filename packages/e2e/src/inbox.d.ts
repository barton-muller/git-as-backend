export interface InboxItem { id: string; sealed: string }
export function newInbox(): Promise<{ publicKey: string; privateKey: string }>;
export function sealForInbox(publicKey: string, value: unknown, id?: string): Promise<InboxItem>;
export function openFromInbox(privateKey: string, item: InboxItem): Promise<unknown>;
export function inboxPermission(file: string, maxLength?: number): object;
