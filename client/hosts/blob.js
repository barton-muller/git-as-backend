// The id git gives a file's content: SHA-1 of "blob <bytes>\0<content>". GitHub, GitLab and Forgejo list files by this id, so a
// client can know the id of what it just wrote without asking the host.
export async function gitBlobId(text) {
  const body = new TextEncoder().encode(text);
  const head = new TextEncoder().encode(`blob ${body.length}\0`);
  const all = new Uint8Array(head.length + body.length);
  all.set(head); all.set(body, head.length);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-1', all));
  return [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
}
