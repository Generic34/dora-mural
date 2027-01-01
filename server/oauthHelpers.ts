import crypto from 'node:crypto';

export type OAuthProvider = 'mastodon' | 'pixelfed';

const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_PENDING_STATES = 500;
const HANDOFF_TTL_MS = 5 * 60 * 1000; // 5 minutes one-time handoff
const MAX_HANDOFFS = 500;
const MAX_REGISTERED_APPS = 200;

export interface RegisteredOAuthApp {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  createdAt: number;
}

export interface PendingOAuthState {
  nonceHash: string;
  provider: OAuthProvider;
  instanceOrigin: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  expiresAt: number;
}

export interface OAuthHandoffPayload {
  provider: OAuthProvider;
  instanceOrigin: string;
  accessToken: string;
  account: {
    id: string;
    username: string;
    acct: string;
    display_name: string;
    avatar: string;
    header?: string;
    note: string;
    url: string;
    followers_count: number;
    following_count: number;
    statuses_count: number;
    fields?: Array<{ name: string; value: string; verified_at?: string | null }>;
    source?: {
      note?: string;
      fields?: Array<{ name: string; value: string; verified_at?: string | null }>;
    };
  };
  expiresAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __doraFediPendingStates?: Map<string, PendingOAuthState>;
  __doraFediHandoffs?: Map<string, OAuthHandoffPayload>;
  __doraFediRegisteredApps?: Map<string, RegisteredOAuthApp>;
};

const pendingStates = (globalStore.__doraFediPendingStates ??= new Map());
const handoffs = (globalStore.__doraFediHandoffs ??= new Map());
const registeredApps = (globalStore.__doraFediRegisteredApps ??= new Map());

export const STATE_COOKIE_NAME = 'oauth_state_nonce';
export const HANDOFF_COOKIE_NAME = 'oauth_handoff_id';

export function getAppUrl(): string {
  const raw = process.env['APP_URL'] || 'http://localhost:3000';
  return raw.replace(/\/+$/, '');
}

export function getExpectedOrigin(): string {
  return new URL(getAppUrl()).origin;
}

export function isAllowedRequestOrigin(
  originHeader: string | undefined,
  requestHostOrigin?: string
): boolean {
  if (!originHeader) return false;
  if (originHeader === getExpectedOrigin()) return true;
  if (requestHostOrigin && originHeader === requestHostOrigin) return true;
  if (!process.env['APP_URL'] && originHeader === 'http://localhost:3000') return true;
  // Allow Trusted Web Activity / Capacitor Android WebView origins
  if (originHeader === 'https://localhost' || originHeader === 'capacitor://localhost') {
    return true;
  }
  return false;
}

export function getRedirectUri(callbackPath = '/auth/callback'): string {
  return `${getAppUrl()}${callbackPath}`;
}

/**
 * Validates a client-proposed dynamic redirect_uri (supporting web, subpath, TWA, and APK custom schemes)
 * while strictly blocking open redirects to untrusted external domains.
 */
export function resolveSafeRedirectUri(
  requestedRedirectUri: string | undefined,
  requestOrigin?: string
): string {
  const fallback = getRedirectUri('/auth/callback');
  if (!requestedRedirectUri || typeof requestedRedirectUri !== 'string') {
    return fallback;
  }

  const trimmed = requestedRedirectUri.trim();
  if (!trimmed || trimmed.length > 512) return fallback;

  // Support Android APK custom deep-link schemes (e.g., dorasocial://auth/callback)
  if (
    trimmed === 'dorasocial://auth/callback' ||
    trimmed === 'app.dorasocial://auth/callback'
  ) {
    return trimmed;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return fallback;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return fallback;
  }

  const allowedOrigins = new Set<string>([getExpectedOrigin()]);
  if (requestOrigin) {
    try {
      allowedOrigins.add(new URL(requestOrigin).origin);
    } catch {
      // Ignore malformed origin
    }
  }
  if (!process.env['APP_URL']) {
    allowedOrigins.add('http://localhost:3000');
  }

  if (!allowedOrigins.has(parsed.origin)) {
    return fallback;
  }

  // Must route to our /auth/callback endpoint (allowing optional subpath prefix)
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  if (!cleanPath.endsWith('/auth/callback')) {
    return `${parsed.origin}/auth/callback`;
  }

  return `${parsed.origin}${cleanPath}`;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function getCachedApp(
  provider: OAuthProvider,
  instanceOrigin: string,
  redirectUri: string
): RegisteredOAuthApp | null {
  const key = `${provider}::${instanceOrigin}::${redirectUri}`;
  return registeredApps.get(key) || null;
}

export function cacheRegisteredApp(
  provider: OAuthProvider,
  instanceOrigin: string,
  app: RegisteredOAuthApp
): void {
  const key = `${provider}::${instanceOrigin}::${app.redirectUri}`;
  while (registeredApps.size >= MAX_REGISTERED_APPS) {
    const oldestKey = registeredApps.keys().next().value;
    if (!oldestKey) break;
    registeredApps.delete(oldestKey);
  }
  registeredApps.set(key, app);
}

export function clearCachedApp(provider: OAuthProvider, instanceOrigin: string): void {
  const prefix = `${provider}::${instanceOrigin}::`;
  for (const key of Array.from(registeredApps.keys())) {
    if (key.startsWith(prefix)) {
      registeredApps.delete(key);
    }
  }
}

export function createOAuthState(payload: {
  provider: OAuthProvider;
  instanceOrigin: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}): { state: string; nonce: string } {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingStates.keys().next().value;
    if (!oldestKey) break;
    pendingStates.delete(oldestKey);
  }

  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    provider: payload.provider,
    instanceOrigin: payload.instanceOrigin,
    clientId: payload.clientId,
    clientSecret: payload.clientSecret,
    redirectUri: payload.redirectUri,
    expiresAt: now + STATE_TTL_MS,
  });

  return { state, nonce };
}

export function consumeOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined
): PendingOAuthState | null {
  if (!incomingState || !cookieNonce) return null;
  const entry = pendingStates.get(incomingState);
  if (!entry) return null;
  pendingStates.delete(incomingState); // Single-use
  if (entry.expiresAt <= Date.now()) return null;

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
    return null;
  }
  return entry;
}

export function saveOAuthHandoff(
  handoffId: string,
  payload: Omit<OAuthHandoffPayload, 'expiresAt'>
): void {
  const now = Date.now();
  for (const [key, entry] of handoffs.entries()) {
    if (entry.expiresAt <= now) handoffs.delete(key);
  }
  while (handoffs.size >= MAX_HANDOFFS) {
    const oldestKey = handoffs.keys().next().value;
    if (!oldestKey) break;
    handoffs.delete(oldestKey);
  }
  handoffs.set(handoffId, {
    ...payload,
    expiresAt: now + HANDOFF_TTL_MS,
  });
}

export function consumeOAuthHandoff(handoffId: string | undefined): OAuthHandoffPayload | null {
  if (!handoffId) return null;
  const entry = handoffs.get(handoffId);
  if (!entry) return null;
  handoffs.delete(handoffId); // Single-use handoff
  if (entry.expiresAt <= Date.now()) return null;
  return entry;
}

export function renderOAuthCallbackHtml(
  success: boolean,
  provider?: OAuthProvider,
  errorMessage?: string
): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS', provider: provider || 'mastodon' }
    : {
        type: 'OAUTH_AUTH_ERROR',
        provider: provider || 'mastodon',
        error: errorMessage || 'Falha na autenticação OAuth2.',
      };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'Autenticação concluída com sucesso! Redirecionando para o Dora Social...'
    : 'Não foi possível concluir a autenticação. Você pode fechar esta janela e tentar novamente.';
  const fallbackHref = success ? '/?oauth_complete=1' : '/';

  return `<!doctype html>
<html lang="pt-BR">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Dora Social · Autenticação</title>
    <style>
      body { font-family: -apple-system, BlinkMacSystemFont, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; background: #F4F6F8; color: #0F172A; padding: 24px; text-align: center; }
      .card { background: #fff; border: 1px solid #CBD5E1; border-radius: 16px; padding: 24px; max-width: 360px; box-shadow: 0 8px 24px rgba(15,23,42,0.08); }
      h1 { font-size: 18px; margin: 0 0 8px; color: #166534; }
      p { font-size: 14px; color: #334155; margin: 0; line-height: 1.5; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>Dora Social</h1>
      <p>${statusText}</p>
    </div>
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.replace('${fallbackHref}');
        }
      })();
    </script>
  </body>
</html>`;
}
