// The sign-in block for an app: one button per git host, and a "Sign in with access token" button that opens a token form.
// Plain DOM with no dependencies, so it works in any page and in React (mount it into a ref). It only draws and reports clicks;
// the sign-in itself is auth.js.
//
//   const ui = createSignIn({
//     providers: auth.providers,                       // 'github' | 'gitlab' | 'codeberg', in the order to show
//     onProvider: (id) => auth.signIn(id),
//     onToken: ({ url, token, branch }) => connect(url, token, branch),   // leave out to hide the advanced form
//     tokenHelpUrl: 'https://…',                       // optional "How to create a token" link
//     extra: [button],                                 // optional elements shown after the host buttons, before the token form
//   });
//   container.append(ui.el);       the "Sign in with access token" button opens the token form
//          ui.setError('…');  ui.setBusy(true);  ui.destroy();
//
// Colours come from CSS variables with fallbacks, so the block takes on the look of the page:
//   --gab-btn-bg --gab-btn-ink --gab-line --gab-ink --gab-mute --gab-field --gab-accent --gab-error --gab-radius

const ICONS = {
  github: 'M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12',
  gitlab: 'm23.6004 9.5927-.0337-.0862L20.3.9814a.851.851 0 0 0-.3362-.405.8748.8748 0 0 0-.9997.0539.8748.8748 0 0 0-.29.4399l-2.2055 6.748H7.5375l-2.2057-6.748a.8573.8573 0 0 0-.29-.4412.8748.8748 0 0 0-.9997-.0537.8585.8585 0 0 0-.3362.4049L.4332 9.5015l-.0325.0862a6.0657 6.0657 0 0 0 2.0119 7.0105l.0113.0087.03.0213 4.976 3.7264 2.462 1.8633 1.4995 1.1321a1.0085 1.0085 0 0 0 1.2197 0l1.4995-1.1321 2.4619-1.8633 5.006-3.7489.0125-.01a6.0682 6.0682 0 0 0 2.0094-7.003z',
  git: 'M13.09 23.549a1.54 1.54 0 0 1-2.18 0L.451 13.089a1.54 1.54 0 0 1 0-2.179l7.191-7.19 2.733 2.733a1.85 1.85 0 0 0 .964 2.326v6.66a1.849 1.849 0 1 0 1.54 0V8.957l2.508 2.508a1.85 1.85 0 1 0 1.09-1.09l-2.634-2.634a1.85 1.85 0 0 0-2.378-2.377L8.73 2.63 10.91.451a1.54 1.54 0 0 1 2.179 0l10.459 10.46a1.54 1.54 0 0 1 0 2.179z',
  codeberg: 'M11.999.747A11.974 11.974 0 0 0 0 12.75c0 2.254.635 4.465 1.833 6.376L11.837 6.19c.072-.092.251-.092.323 0l4.178 5.402h-2.992l.065.239h3.113l.882 1.138h-3.674l.103.374h3.86l.777 1.003h-4.358l.135.483h4.593l.695.894h-5.038l.165.589h5.326l.609.785h-5.717l.182.65h6.038l.562.727h-6.397l.183.65h6.717A12.003 12.003 0 0 0 24 12.75 11.977 11.977 0 0 0 11.999.747zm3.654 19.104.182.65h5.326c.173-.204.353-.433.513-.65zm.385 1.377.18.65h3.563c.233-.198.485-.428.712-.65zm.383 1.377.182.648h1.203c.356-.204.685-.412 1.042-.648z',
};
export const NAMES = { github: 'GitHub', gitlab: 'GitLab', codeberg: 'Codeberg', git: 'access token' };

const CSS = `
.gab-signin { display: grid; gap: 10px; font: inherit; color: var(--gab-ink, inherit); }
.gab-btn { display: flex; align-items: center; justify-content: center; gap: 10px; width: 100%; min-height: 48px; padding: 0 14px; border-radius: var(--gab-radius, 10px); border: 1px solid var(--gab-line, #6e7781); background: var(--gab-btn-bg, #24292f); color: var(--gab-btn-ink, #fff); font: inherit; font-weight: 600; cursor: pointer; }
.gab-btn:hover:not(:disabled) { filter: brightness(1.15); }
.gab-btn:disabled, .gab-connect:disabled { opacity: .55; cursor: not-allowed; }
.gab-btn svg { width: 22px; height: 22px; fill: currentColor; flex: none; }
.gab-btn { position: relative; }
.gab-btn .gab-chev { position: absolute; right: 14px; width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; transition: transform .15s; }
.gab-tok.open .gab-chev { transform: rotate(180deg); }
.gab-tok { border: 1px solid transparent; border-radius: var(--gab-radius, 10px); }
.gab-tok.open { border-color: var(--gab-line, #cfccbd); padding-bottom: 14px; }
.gab-tok.open > .gab-btn { border-bottom-left-radius: 0; border-bottom-right-radius: 0; margin: -1px -1px 0; width: calc(100% + 2px); }
.gab-tok .gab-adv { padding: 0 14px; }
@media (prefers-color-scheme: dark) { .gab-btn { background: var(--gab-btn-bg, #f2f0e5); color: var(--gab-btn-ink, #100f0f); border-color: var(--gab-line, #cfccbd); } }
.gab-adv { display: grid; }
.gab-adv[hidden] { display: none; }
.gab-adv p { color: var(--gab-mute, #878580); font-size: .92em; margin: .5em 0; }
.gab-adv a { color: var(--gab-accent, #24837b); }
.gab-adv label { display: block; margin-top: .6em; color: var(--gab-mute, #878580); font-size: .92em; }
.gab-adv input { display: block; width: 100%; margin-top: .25em; padding: .6em .75em; font: inherit; color: var(--gab-ink, inherit); background: var(--gab-field, transparent); border: 1px solid var(--gab-line, #cfccbd); border-radius: var(--gab-radius, 10px); }
.gab-connect { margin-top: .8em; padding: .6em 1.1em; font: inherit; font-weight: 600; border-radius: var(--gab-radius, 10px); border: 1px solid var(--gab-accent, #24837b); background: var(--gab-accent, #24837b); color: #fff; cursor: pointer; }
.gab-error { color: var(--gab-error, #d14d41); font-size: .92em; margin: 0; }
.gab-error:empty { display: none; }
`;
let styled = false;
function addStyles() {
  if (styled || typeof document === 'undefined') return;
  styled = true;
  try { const s = new CSSStyleSheet(); s.replaceSync(CSS); document.adoptedStyleSheets = [...document.adoptedStyleSheets, s]; return; } catch { /* older browsers */ }
  const el = document.createElement('style'); el.textContent = CSS; document.head.append(el);
}

const SVG = 'http://www.w3.org/2000/svg';
const chevron = () => {
  const s = document.createElementNS(SVG, 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.setAttribute('class', 'gab-chev');
  const p = document.createElementNS(SVG, 'path'); p.setAttribute('d', 'M6 9l6 6 6-6'); s.append(p);
  return s;
};
const icon = (id) => {
  const s = document.createElementNS(SVG, 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(SVG, 'path'); p.setAttribute('d', ICONS[id]); s.append(p);
  return s;
};
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };

export function createSignIn({ providers = ['github', 'gitlab', 'codeberg'], onProvider, onToken, tokenHelpUrl, tokenPlaceholder = 'https://github.com/you/data.git', labels = {}, extra = [] } = {}) {
  addStyles();
  const root = el('div', { className: 'gab-signin' });
  const buttons = providers.filter((id) => ICONS[id]).map((id) => {
    const b = el('button', { type: 'button', className: 'gab-btn' }, icon(id), labels[id] ?? `Sign in with ${NAMES[id]}`);
    b.dataset.provider = id;
    b.onclick = () => onProvider?.(id);
    return b;
  });
  const error = el('p', { className: 'gab-error', role: 'alert' });
  root.append(...buttons, ...extra, error);

  let connect = null;
  if (onToken) {
    const url = el('input', { placeholder: tokenPlaceholder, autocapitalize: 'off', autocomplete: 'off', spellcheck: false, type: 'url' });
    const token = el('input', { type: 'password', autocomplete: 'off' });
    const branch = el('input', { autocapitalize: 'off', autocomplete: 'off', spellcheck: false });
    connect = el('button', { type: 'button', className: 'gab-connect', textContent: 'Connect' });
    connect.onclick = () => {
      if (!url.value.trim() || !token.value.trim()) return ui.setError('Enter the repo address and an access token.');
      ui.setError('');
      onToken({ url: url.value.trim(), token: token.value.trim(), branch: branch.value.trim() });
      token.value = '';
    };
    const help = tokenHelpUrl ? el('a', { href: tokenHelpUrl, target: '_blank', rel: 'noopener', textContent: 'How to create a token' }) : null;
    const adv = el('div', { className: 'gab-adv', hidden: true },
      el('p', { textContent: 'Use an access token instead of signing in. Paste the address of a repo on GitHub, GitLab, Codeberg or a Forgejo or Gitea server, and a token that can write to it. The token stays on this device.' }),
      ...(help ? [el('p', {}, help)] : []),
      el('label', { textContent: 'Repository address' }, url),
      el('label', { textContent: 'Access token' }, token),
      el('label', { textContent: 'Branch, empty for the default' }, branch),
      connect);
    const open = el('button', { type: 'button', className: 'gab-btn', ariaExpanded: 'false' }, icon('git'), labels.token ?? 'Sign in with access token', chevron());
    open.dataset.provider = 'token';
    const tok = el('div', { className: 'gab-tok' }, open, adv);
    open.onclick = () => { adv.hidden = !adv.hidden; tok.classList.toggle('open', !adv.hidden); open.ariaExpanded = String(!adv.hidden); if (!adv.hidden) url.focus(); };
    buttons.push(open);
    root.insertBefore(tok, error);
  }

  const ui = {
    el: root,
    setError: (msg) => { error.textContent = msg || ''; },
    setBusy: (busy) => { for (const b of buttons) b.disabled = !!busy; if (connect) connect.disabled = !!busy; },
    destroy: () => root.remove(),
  };
  return ui;
}
