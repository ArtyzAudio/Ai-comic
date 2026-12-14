export const CUSTOM_OPENROUTER_KEY_STORAGE_KEY = 'comix_openrouter_api_key';
const OPENROUTER_PKCE_VERIFIER_KEY = 'comix_openrouter_pkce_verifier';

export function getCustomOpenRouterApiKey(): string {
  if (typeof window === 'undefined') return '';
  try {
    return (
      window.localStorage.getItem(CUSTOM_OPENROUTER_KEY_STORAGE_KEY) || ''
    ).trim();
  } catch {
    return '';
  }
}

export function setCustomOpenRouterApiKey(rawKey: string): void {
  if (typeof window === 'undefined') return;
  try {
    const trimmed = rawKey.trim();
    if (!trimmed) {
      window.localStorage.removeItem(CUSTOM_OPENROUTER_KEY_STORAGE_KEY);
    } else {
      window.localStorage.setItem(CUSTOM_OPENROUTER_KEY_STORAGE_KEY, trimmed);
    }
  } catch {
    // Ignore storage errors
  }
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Starts OpenRouter's official serverless browser OAuth PKCE flow.
 * Redirects to openrouter.ai/auth and returns cleanly to the current origin + pathname.
 */
export async function startOpenRouterOAuth(): Promise<void> {
  if (typeof window === 'undefined') return;
  const randomBytes = new Uint8Array(32);
  window.crypto.getRandomValues(randomBytes);
  const codeVerifier = toBase64Url(randomBytes);
  window.sessionStorage.setItem(OPENROUTER_PKCE_VERIFIER_KEY, codeVerifier);

  const encoded = new TextEncoder().encode(codeVerifier);
  const digest = await window.crypto.subtle.digest('SHA-256', encoded);
  const codeChallenge = toBase64Url(new Uint8Array(digest));

  const callbackUrl = `${window.location.origin}${window.location.pathname}`;
  const authUrl = `https://openrouter.ai/auth?callback_url=${encodeURIComponent(
    callbackUrl
  )}&code_challenge=${encodeURIComponent(codeChallenge)}&code_challenge_method=S256`;

  window.location.assign(authUrl);
}

/**
 * Checks on app mount if we just returned from OpenRouter OAuth (`?code=...`)
 * AND have a matching PKCE `code_verifier` in sessionStorage.
 * Exchanges the code for an API key and saves it to localStorage.
 */
export async function completeOpenRouterOAuthIfPresent(): Promise<{
  connected: boolean;
  error?: string;
}> {
  if (typeof window === 'undefined') return {connected: false};
  const params = new URLSearchParams(window.location.search);
  const code = params.get('code');
  const verifier = window.sessionStorage.getItem(OPENROUTER_PKCE_VERIFIER_KEY);

  if (!code || !verifier) {
    return {connected: false};
  }

  window.sessionStorage.removeItem(OPENROUTER_PKCE_VERIFIER_KEY);
  window.history.replaceState(
    {},
    '',
    window.location.pathname + window.location.hash
  );

  try {
    const res = await fetch('https://openrouter.ai/api/v1/auth/keys', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        code,
        code_verifier: verifier,
        code_challenge_method: 'S256',
      }),
    });

    if (!res.ok) {
      return {connected: false, error: `OpenRouter OAuth HTTP ${res.status}`};
    }

    const data = (await res.json()) as {key?: string};
    const key = (data.key || '').trim();
    if (!key) {
      return {connected: false, error: 'OpenRouter returned an empty key'};
    }

    setCustomOpenRouterApiKey(key);
    return {connected: true};
  } catch (err: unknown) {
    return {
      connected: false,
      error: err instanceof Error ? err.message : 'OpenRouter OAuth failed',
    };
  }
}
