import { createHash } from 'node:crypto';
import { Controller, Get, Header } from '@nestjs/common';
import { AUTH_BASE_PATH, CONSENT_PATH, SIGN_IN_PATH } from './better-auth';

/*
 * The two pages Better Auth's OAuth server sends a person to while an MCP
 * client (Claude, say) signs them in. They are plain HTML with a small script,
 * served by the api until the web app has real pages (proof of concept).
 *
 * The OAuth server hands each page a signed query. Every POST back must carry
 * it as `oauth_query`, and the answer says where to go next ({ url }).
 * signedOAuthQuery() does what Better Auth's oauthProviderClient() plugin does
 * in a browser (@better-auth/oauth-provider 1.7.30, buildSignedOAuthQuery).
 * Nothing from the request is written into the HTML.
 */

const SHARED_SCRIPT = `
const AUTH = '${AUTH_BASE_PATH}';
function signedOAuthQuery() {
  const params = new URLSearchParams(location.search);
  if (!params.has('sig')) return undefined;
  const names = new Set(params.getAll('ba_param'));
  if (!names.size) return undefined;
  const signed = new URLSearchParams();
  for (const [key, value] of params.entries()) {
    if (key === 'sig' || key === 'ba_param' || names.has(key)) signed.append(key, value);
  }
  return signed.toString();
}
async function post(path, body) {
  const response = await fetch(AUTH + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ ...body, oauth_query: signedOAuthQuery() }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.message || 'Something went wrong');
  return result;
}
function follow(result) {
  if (result && result.url) location.assign(result.url);
}
function showError(error) {
  const box = document.getElementById('error');
  box.textContent = error.message;
  box.hidden = false;
}
`;

interface Page {
  html: string;
  /** Allows only this page's own script, by its hash. */
  csp: string;
}

function page(title: string, body: string, script: string): Page {
  const fullScript = SHARED_SCRIPT + script;
  const hash = createHash('sha256').update(fullScript).digest('base64');
  const csp = [
    "default-src 'none'",
    `script-src 'sha256-${hash}'`,
    "style-src 'unsafe-inline'",
    "connect-src 'self'",
    "frame-ancestors 'none'",
    "form-action 'none'",
    "base-uri 'none'",
  ].join('; ');
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Spaced Rep</title>
<style>
  :root { color-scheme: light dark; font-family: system-ui, sans-serif; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 16px; }
  main { width: 100%; max-width: 360px; display: grid; gap: 12px; }
  h1 { font-size: 1.4rem; margin: 0 0 4px; }
  p { margin: 0; line-height: 1.5; }
  label { display: grid; gap: 4px; font-size: .9rem; }
  input { font: inherit; padding: 10px; border-radius: 8px; border: 1px solid #8888; }
  button { font: inherit; padding: 10px; border-radius: 8px; border: 0; cursor: pointer; }
  .primary { background: #2f6fed; color: #fff; }
  .secondary { background: #8882; color: inherit; }
  .row { display: flex; gap: 8px; } .row > * { flex: 1; }
  #error { color: #c0392b; }
</style>
</head>
<body>
<main>
${body}
<p id="error" role="alert" hidden></p>
</main>
<script>${fullScript}</script>
</body>
</html>`;
  return { html, csp };
}

const SIGN_IN_PAGE = page(
  'Sign in',
  `<h1>Sign in to Spaced Rep</h1>
<p>To connect your AI assistant to your decks.</p>
<form id="form">
  <div style="display:grid;gap:12px">
    <label id="name-field" hidden>Name <input name="name" autocomplete="name"></label>
    <label>Email <input name="email" type="email" autocomplete="email" required></label>
    <label>Password <input name="password" type="password" autocomplete="current-password" minlength="8" required></label>
    <button class="primary" type="submit" id="submit">Sign in</button>
    <button class="secondary" type="button" id="toggle">New here? Create an account</button>
  </div>
</form>`,
  `
let creating = false;
document.getElementById('toggle').addEventListener('click', () => {
  creating = !creating;
  document.getElementById('name-field').hidden = !creating;
  document.getElementById('submit').textContent = creating ? 'Create account' : 'Sign in';
  document.getElementById('toggle').textContent = creating ? 'Have an account? Sign in' : 'New here? Create an account';
});
document.getElementById('form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const data = new FormData(event.target);
  const email = String(data.get('email'));
  const password = String(data.get('password'));
  try {
    const result = creating
      ? await post('/sign-up/email', { name: String(data.get('name') || email), email, password })
      : await post('/sign-in/email', { email, password });
    follow(result);
    // Signed up without a redirect: continue the authorization explicitly.
    if (!result.url) follow(await post('/oauth2/continue', { created: true }));
  } catch (error) {
    showError(error);
  }
});
`,
);

const CONSENT_PAGE = page(
  'Allow access',
  `<h1>Allow access?</h1>
<p><strong id="client">An app</strong> wants to read your decks and add cards to them on your behalf.</p>
<p>If you allow it, you go back to <strong id="return-host"></strong>. Allow only an app you just connected.</p>
<div class="row">
  <button class="secondary" type="button" id="deny">Deny</button>
  <button class="primary" type="button" id="allow">Allow</button>
</div>`,
  `
// Who is asking, from the client's registration, and where the answer goes,
// from the signed request. Written as text, never as HTML.
const params = new URLSearchParams(location.search);
try {
  document.getElementById('return-host').textContent = new URL(params.get('redirect_uri')).host;
} catch (error) {
  document.getElementById('return-host').textContent = 'an unknown address';
}
fetch(AUTH + '/oauth2/public-client?client_id=' + encodeURIComponent(params.get('client_id') || ''), {
  credentials: 'same-origin',
})
  .then((response) => (response.ok ? response.json() : {}))
  .then((client) => {
    if (client.client_name) document.getElementById('client').textContent = client.client_name;
  })
  .catch(() => {});
async function answer(accept) {
  try { follow(await post('/oauth2/consent', { accept })); } catch (error) { showError(error); }
}
document.getElementById('allow').addEventListener('click', () => answer(true));
document.getElementById('deny').addEventListener('click', () => answer(false));
`,
);

@Controller()
export class SignInPagesController {
  @Get(SIGN_IN_PATH.slice(1))
  @Header('Content-Type', 'text/html; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  @Header('Content-Security-Policy', SIGN_IN_PAGE.csp)
  @Header('X-Frame-Options', 'DENY')
  // The page's address carries the signed OAuth request.
  @Header('Referrer-Policy', 'no-referrer')
  signIn(): string {
    return SIGN_IN_PAGE.html;
  }

  @Get(CONSENT_PATH.slice(1))
  @Header('Content-Type', 'text/html; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  @Header('Content-Security-Policy', CONSENT_PAGE.csp)
  @Header('X-Frame-Options', 'DENY')
  @Header('Referrer-Policy', 'no-referrer')
  consent(): string {
    return CONSENT_PAGE.html;
  }
}
