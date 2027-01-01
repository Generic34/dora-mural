import 'dotenv/config';
import crypto from 'node:crypto';
import path from 'node:path';
import express from 'express';
import cookieParser from 'cookie-parser';
import { createServer as createViteServer } from 'vite';
import {
  HANDOFF_COOKIE_NAME,
  OAuthProvider,
  STATE_COOKIE_NAME,
  cacheRegisteredApp,
  clearCachedApp,
  consumeOAuthHandoff,
  consumeOAuthState,
  createOAuthState,
  getAppUrl,
  getCachedApp,
  isAllowedRequestOrigin,
  renderOAuthCallbackHtml,
  resolveSafeRedirectUri,
  saveOAuthHandoff,
} from './server/oauthHelpers.ts';
import {
  validateFediverseApiPath,
  validateFediverseInstance,
} from './server/fediverseGuard.ts';

const app = express();

// Trust Nginx reverse proxy (X-Forwarded-Proto: https) so Secure cookies are emitted properly
app.set('trust proxy', 1);
app.use(express.json({ limit: '60mb' }));
app.use(cookieParser());

const STATE_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/auth/callback',
};

const HANDOFF_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/',
};

function getScopesForProvider(provider: OAuthProvider): string {
  if (provider === 'pixelfed') {
    return 'read write follow';
  }
  return 'read write follow';
}

function getRequestHostOrigin(req: express.Request): string | undefined {
  const host = req.get('host');
  if (!host) return undefined;
  const proto = req.protocol === 'https' || req.get('x-forwarded-proto') === 'https' ? 'https' : 'http';
  return `${proto}://${host}`;
}

const ALLOWED_OAUTH_PROXY_PATHS = new Set([
  '/api/v1/apps',
  '/oauth/token',
  '/api/v1/accounts/verify_credentials',
  '/api/v1/media',
  '/api/v1/statuses',
  '/api/auth/login',
  '/api/posts',
]);
const WRITEFREELY_COLLECTION_POSTS_RE = /^\/api\/collections\/[a-zA-Z0-9._-]{1,128}\/posts$/;
function isWriteFreelyPostPath(rawPath: string): boolean {
  const cleaned = rawPath.trim();
  return (
    cleaned === '/api/auth/login' ||
    cleaned === '/api/posts' ||
    WRITEFREELY_COLLECTION_POSTS_RE.test(cleaned)
  );
}
const STATUS_ACTION_PATH_RE =
  /^\/api\/v1\/statuses\/[a-zA-Z0-9_-]{1,128}\/(favourite|unfavourite|reblog|unreblog|bookmark|unbookmark)$/;
function isAllowedStatusActionPath(rawPath: string): boolean {
  return STATUS_ACTION_PATH_RE.test(rawPath.trim());
}
const ALLOWED_OAUTH_PROXY_READ_PREFIXES = [
  '/api/v1/timelines/home',
  '/api/v1/timelines/public',
  '/api/v1/timelines/tag/',
  '/api/v1/statuses/',
  '/api/v1/accounts/verify_credentials',
  '/api/v1/accounts/',
  '/api/v2/search',
  '/api/v1/search/',
  '/api/v1/videos',
  '/api/v1/video-channels/',
  '/api/v1/users/me',
  '/api/me/',
  '/api/posts',
  '/api/read',
  '/api/v3/',
] as const;

function isSafeOAuthProxyReadPath(rawPath: string): boolean {
  const cleaned = rawPath.trim();
  if (!cleaned || cleaned.length > 512 || !cleaned.startsWith('/api/')) return false;
  if (
    cleaned.includes('..') ||
    cleaned.includes('//') ||
    cleaned.includes('\\') ||
    cleaned.includes('@') ||
    /[\r\n\0\s]/.test(cleaned)
  ) {
    return false;
  }
  const pathOnly = cleaned.split('?')[0] || '';
  return ALLOWED_OAUTH_PROXY_READ_PREFIXES.some(
    (prefix) => pathOnly === prefix || pathOnly.startsWith(prefix)
  );
}
const MAX_OAUTH_PROXY_MEDIA_BYTES = 12 * 1024 * 1024;
const ALLOWED_PROXY_VISIBILITIES = new Set(['public', 'unlisted', 'private', 'direct']);
const ALLOWED_OAUTH_APP_FIELDS = ['client_name', 'redirect_uris', 'scopes', 'website'] as const;
const ALLOWED_OAUTH_TOKEN_FIELDS = [
  'grant_type',
  'client_id',
  'client_secret',
  'redirect_uri',
  'code',
  'scope',
  'code_verifier',
] as const;

// 0. Lightweight CORS-free OAuth & Pixelfed upload proxy (mirrors Cloudflare Worker /api/oauth-proxy)
app.post('/api/oauth-proxy', async (req, res) => {
  try {
    if (req.headers.origin && !isAllowedRequestOrigin(req.headers.origin, getRequestHostOrigin(req))) {
      res.status(403).json({ ok: false, status: 403, error: 'Origem não autorizada.' });
      return;
    }

    if (req.body?.action === 'read_article' && typeof req.body?.url === 'string') {
      const result = await fetchReadableArticleServer(req.body.url);
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.status(200).json(result);
      return;
    }

    const instanceOrigin = await validateFediverseInstance(String(req.body?.instance || ''));
    const apiPath = typeof req.body?.path === 'string' ? req.body.path.trim() : '';
    const requestedMethod =
      typeof req.body?.method === 'string' ? req.body.method.trim().toUpperCase() : '';
    const isReadPath = isSafeOAuthProxyReadPath(apiPath);
    const isStatusActionPath = isAllowedStatusActionPath(apiPath);
    const isWfPostPath = isWriteFreelyPostPath(apiPath);
    const isGetRequest =
      requestedMethod === 'GET' ||
      (requestedMethod === '' &&
        (apiPath === '/api/v1/accounts/verify_credentials' ||
          (!ALLOWED_OAUTH_PROXY_PATHS.has(apiPath) && !isStatusActionPath && !isWfPostPath && isReadPath)));

    if (!isGetRequest && !ALLOWED_OAUTH_PROXY_PATHS.has(apiPath) && !isStatusActionPath && !isWfPostPath) {
      res.status(400).json({ ok: false, status: 400, error: 'Endpoint OAuth não permitido.' });
      return;
    }
    if (isGetRequest && !isReadPath) {
      res.status(400).json({ ok: false, status: 400, error: 'Caminho de leitura não permitido.' });
      return;
    }

    const targetUrl = `${instanceOrigin}${apiPath}`;
    let upstreamResp: Response;

    if (isGetRequest) {
      const token =
        typeof req.body?.accessToken === 'string' && req.body.accessToken.trim()
          ? req.body.accessToken.trim()
          : typeof req.body?.token === 'string'
          ? req.body.token.trim()
          : '';
      const authScheme = req.body?.authScheme === 'Token' ? 'Token' : 'Bearer';
      const reqHeaders: Record<string, string> = {
        Accept: 'application/json',
        'User-Agent': 'DoraSocial/1.0',
      };
      if (token) {
        reqHeaders['Authorization'] = `${authScheme} ${token}`;
      }
      upstreamResp = await fetch(targetUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(12000),
        headers: reqHeaders,
      });

      if (
        upstreamResp.status === 301 ||
        upstreamResp.status === 302 ||
        upstreamResp.status === 307 ||
        upstreamResp.status === 308
      ) {
        const loc = upstreamResp.headers.get('location');
        if (loc) {
          try {
            const nextUrl = new URL(loc, targetUrl);
            const nextPath = `${nextUrl.pathname}${nextUrl.search}`;
            if (
              nextUrl.protocol === 'https:' &&
              nextUrl.origin === instanceOrigin &&
              isSafeOAuthProxyReadPath(nextPath)
            ) {
              upstreamResp = await fetch(nextUrl.toString(), {
                method: 'GET',
                redirect: 'manual',
                signal: AbortSignal.timeout(12000),
                headers: reqHeaders,
              });
            }
          } catch {
            // Keep original response if Location header cannot be parsed safely
          }
        }
      }
    } else if (isStatusActionPath) {
      const token =
        typeof req.body?.accessToken === 'string' && req.body.accessToken.trim()
          ? req.body.accessToken.trim()
          : typeof req.body?.token === 'string'
          ? req.body.token.trim()
          : '';
      if (!token) {
        res.status(401).json({ ok: false, status: 401, error: 'Token ausente.' });
        return;
      }
      upstreamResp = await fetch(targetUrl, {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(15000),
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
          'User-Agent': 'DoraSocial/1.0',
        },
      });
    } else if (apiPath === '/api/v1/media') {
      const token = typeof req.body?.accessToken === 'string' ? req.body.accessToken.trim() : '';
      const fileBase64 = typeof req.body?.fileBase64 === 'string' ? req.body.fileBase64 : '';
      if (!token || !fileBase64) {
        res.status(400).json({ ok: false, status: 400, error: 'Token ou arquivo de imagem ausente.' });
        return;
      }
      const rawMime =
        typeof req.body?.fileMimeType === 'string' ? req.body.fileMimeType.trim() : 'image/jpeg';
      const mimeType = /^image\/[a-z0-9.+-]+$/i.test(rawMime) ? rawMime : 'image/jpeg';
      const rawName = typeof req.body?.fileName === 'string' ? req.body.fileName.trim() : 'photo.jpg';
      const safeName = rawName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'photo.jpg';
      const buf = Buffer.from(fileBase64, 'base64');
      if (buf.byteLength > MAX_OAUTH_PROXY_MEDIA_BYTES) {
        res.status(413).json({
          ok: false,
          status: 413,
          error: 'A imagem excede o limite de 12 MB suportado pelo proxy.',
        });
        return;
      }
      const formData = new FormData();
      const blob = new Blob([buf], { type: mimeType });
      formData.append('file', blob, safeName);
      if (typeof req.body?.description === 'string' && req.body.description.trim()) {
        formData.append('description', req.body.description.trim().slice(0, 1500));
      }

      upstreamResp = await fetch(targetUrl, {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(35000),
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
          'User-Agent': 'DoraSocial/1.0',
        },
        body: formData,
      });
    } else if (apiPath === '/api/v1/statuses') {
      const token = typeof req.body?.accessToken === 'string' ? req.body.accessToken.trim() : '';
      if (!token) {
        res.status(400).json({ ok: false, status: 400, error: 'Token ausente.' });
        return;
      }
      const payloadObj =
        req.body?.payload && typeof req.body.payload === 'object'
          ? (req.body.payload as Record<string, unknown>)
          : {};
      const formParams = new URLSearchParams();
      if (typeof payloadObj.status === 'string') {
        formParams.set('status', payloadObj.status.slice(0, 5000));
      }
      if (
        typeof payloadObj.visibility === 'string' &&
        ALLOWED_PROXY_VISIBILITIES.has(payloadObj.visibility)
      ) {
        formParams.set('visibility', payloadObj.visibility);
      }
      if (typeof payloadObj.in_reply_to_id === 'string' && payloadObj.in_reply_to_id.trim()) {
        formParams.set('in_reply_to_id', payloadObj.in_reply_to_id.trim().slice(0, 128));
      }
      if (typeof payloadObj.spoiler_text === 'string' && payloadObj.spoiler_text.trim()) {
        formParams.set('spoiler_text', payloadObj.spoiler_text.trim().slice(0, 500));
      }
      if (Array.isArray(payloadObj.media_ids)) {
        for (const rawId of payloadObj.media_ids.slice(0, 10)) {
          if (typeof rawId === 'string' && rawId.trim()) {
            formParams.append('media_ids[]', rawId.trim().slice(0, 128));
          }
        }
      }

      upstreamResp = await fetch(targetUrl, {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(20000),
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'DoraSocial/1.0',
        },
        body: formParams.toString(),
      });
    } else if (isWfPostPath) {
      const token =
        typeof req.body?.accessToken === 'string' && req.body.accessToken.trim()
          ? req.body.accessToken.trim()
          : typeof req.body?.token === 'string'
          ? req.body.token.trim()
          : '';
      const jsonPayload =
        req.body?.body && typeof req.body.body === 'object'
          ? req.body.body
          : req.body?.payload && typeof req.body.payload === 'object'
          ? req.body.payload
          : {};
      const reqHeaders: Record<string, string> = {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'User-Agent': 'DoraSocial/1.0',
      };
      if (token) {
        const authScheme = req.body?.authScheme === 'Bearer' ? 'Bearer' : 'Token';
        reqHeaders['Authorization'] = `${authScheme} ${token}`;
      }
      upstreamResp = await fetch(targetUrl, {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(15000),
        headers: reqHeaders,
        body: JSON.stringify(jsonPayload),
      });
    } else {
      const payloadObj =
        req.body?.payload && typeof req.body.payload === 'object'
          ? (req.body.payload as Record<string, unknown>)
          : {};
      const allowedKeys =
        apiPath === '/api/v1/apps' ? ALLOWED_OAUTH_APP_FIELDS : ALLOWED_OAUTH_TOKEN_FIELDS;
      const formParams = new URLSearchParams();
      for (const key of allowedKeys) {
        const val = payloadObj[key];
        if (typeof val === 'string' && val.length > 0 && val.length <= 2048) {
          formParams.set(key, val);
        }
      }

      upstreamResp = await fetch(targetUrl, {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(12000),
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'DoraSocial/1.0',
        },
        body: formParams.toString(),
      });
    }

    const rawText = await upstreamResp.text().catch(() => '');
    let parsed: unknown = null;
    if (rawText) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = null;
      }
    }

    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      ok: upstreamResp.ok,
      status: upstreamResp.status,
      link: upstreamResp.headers.get('link') || '',
      data: parsed,
      rawText: rawText.slice(0, 1200),
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Erro de comunicação com o servidor remoto.';
    res.status(502).json({ ok: false, status: 502, error: message, rawText: message });
  }
});

const ALLOWED_LEMMY_METHODS = new Set(['GET', 'POST', 'PUT']);

function isSafeLemmyApiPath(rawPath: string): boolean {
  const cleaned = rawPath.trim();
  if (!cleaned || cleaned.length > 512 || !cleaned.startsWith('/api/v3/')) return false;
  if (
    cleaned.includes('..') ||
    cleaned.includes('//') ||
    cleaned.includes('\\') ||
    /[\r\n\0\s]/.test(cleaned)
  ) {
    return false;
  }
  return true;
}

// 0b. Dedicated CORS-safe proxy for Lemmy v3 API (login, reading, voting, commenting, creating groups)
app.post('/api/lemmy-proxy', async (req, res) => {
  try {
    if (req.headers.origin && !isAllowedRequestOrigin(req.headers.origin, getRequestHostOrigin(req))) {
      res.status(403).json({ ok: false, status: 403, error: 'Origem não autorizada.' });
      return;
    }

    const instanceOrigin = await validateFediverseInstance(String(req.body?.instance || ''));
    const apiPath = typeof req.body?.path === 'string' ? req.body.path.trim() : '';
    const method =
      typeof req.body?.method === 'string' ? req.body.method.trim().toUpperCase() : 'GET';

    if (!ALLOWED_LEMMY_METHODS.has(method) || !isSafeLemmyApiPath(apiPath)) {
      res.status(400).json({ ok: false, status: 400, error: 'Endpoint Lemmy inválido.' });
      return;
    }

    const token =
      typeof req.body?.accessToken === 'string' && req.body.accessToken.trim()
        ? req.body.accessToken.trim()
        : '';

    const headers: Record<string, string> = {
      Accept: 'application/json',
      'User-Agent': 'DoraSocial/1.0',
    };
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    let bodyStr: string | undefined;
    if (method !== 'GET' && req.body?.payload && typeof req.body.payload === 'object') {
      headers['Content-Type'] = 'application/json';
      bodyStr = JSON.stringify(req.body.payload);
    }

    const upstreamResp = await fetch(`${instanceOrigin}${apiPath}`, {
      method,
      redirect: 'manual',
      signal: AbortSignal.timeout(12000),
      headers,
      ...(bodyStr !== undefined ? { body: bodyStr } : {}),
    });

    const rawText = await upstreamResp.text().catch(() => '');
    let parsed: unknown = null;
    if (rawText) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = null;
      }
    }

    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      ok: upstreamResp.ok,
      status: upstreamResp.status,
      data: parsed,
      rawText: rawText.slice(0, 1200),
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Não foi possível conectar ao servidor de fóruns.';
    res.status(502).json({ ok: false, status: 502, error: message, rawText: message });
  }
});

// 1. Dynamically register OAuth2 app on Mastodon/Pixelfed instance and return provider authorize URL
app.post('/api/fediverse/oauth/start', async (req, res) => {
  try {
    const providerRaw = req.body?.provider;
    const instanceRaw = req.body?.instance;
    const requestedRedirectUri =
      typeof req.body?.redirectUri === 'string' ? req.body.redirectUri : undefined;

    if (providerRaw !== 'mastodon' && providerRaw !== 'pixelfed') {
      res.status(400).json({ error: 'Provedor OAuth inválido. Use mastodon ou pixelfed.' });
      return;
    }
    const provider: OAuthProvider = providerRaw;
    const instanceOrigin = await validateFediverseInstance(String(instanceRaw || ''));
    const requestOrigin = req.headers.origin || getRequestHostOrigin(req);
    const redirectUri = resolveSafeRedirectUri(requestedRedirectUri, requestOrigin);
    const scopes = getScopesForProvider(provider);

    const forceFresh = req.body?.forceFresh === true;
    if (forceFresh) {
      clearCachedApp(provider, instanceOrigin);
    }

    let registered = getCachedApp(provider, instanceOrigin, redirectUri);

    if (!registered) {
      const appRegResp = await fetch(`${instanceOrigin}/api/v1/apps`, {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(12000),
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          client_name: 'Dora Social',
          redirect_uris: redirectUri,
          scopes,
          website: (requestOrigin || getAppUrl()).replace(/\/+$/, ''),
        }),
      });

      if (!appRegResp.ok) {
        clearCachedApp(provider, instanceOrigin);
        const errText = await appRegResp.text().catch(() => '');
        res.status(400).json({
          error: `A instância ${instanceOrigin} recusou o registro automático OAuth2 (HTTP ${appRegResp.status}).`,
          details: `POST /api/v1/apps → HTTP ${appRegResp.status}${errText ? `: ${errText.slice(0, 260)}` : ''}`,
        });
        return;
      }

      const appData = (await appRegResp.json()) as {
        client_id?: string;
        client_secret?: string;
      };

      if (!appData.client_id || !appData.client_secret) {
        clearCachedApp(provider, instanceOrigin);
        res.status(400).json({
          error: `A instância ${instanceOrigin} não retornou credenciais OAuth2 válidas.`,
          details: `POST /api/v1/apps → missing client_id/client_secret`,
        });
        return;
      }

      registered = {
        clientId: appData.client_id,
        clientSecret: appData.client_secret,
        redirectUri,
        createdAt: Date.now(),
      };
      cacheRegisteredApp(provider, instanceOrigin, registered);
    }

    const { state, nonce } = createOAuthState({
      provider,
      instanceOrigin,
      clientId: registered.clientId,
      clientSecret: registered.clientSecret,
      redirectUri,
    });

    res.cookie(STATE_COOKIE_NAME, nonce, {
      ...STATE_COOKIE_BASE,
      maxAge: 10 * 60 * 1000,
    });

    const params = new URLSearchParams({
      client_id: registered.clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: scopes,
      state,
    });

    res.json({
      url: `${instanceOrigin}/oauth/authorize?${params.toString()}`,
      instanceOrigin,
      redirectUri,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Erro ao iniciar autenticação OAuth2.';
    res.status(400).json({ error: message });
  }
});

// 2. OAuth2 Callback Handler — register BOTH /auth/callback and /auth/callback/
app.get(['/auth/callback', '/auth/callback/'], async (req, res) => {
  const error = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
  const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
  const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
  const stateNonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

  res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_BASE);

  if (error) {
    res
      .status(400)
      .type('html')
      .send(renderOAuthCallbackHtml(false, undefined, `Autorização recusada: ${error}`));
    return;
  }

  const pending = consumeOAuthState(state, stateNonce);
  if (!code || !pending) {
    res
      .status(400)
      .type('html')
      .send(
        renderOAuthCallbackHtml(
          false,
          undefined,
          'Estado OAuth inválido ou expirado. Tente entrar novamente.'
        )
      );
    return;
  }

  try {
    const tokenResp = await fetch(`${pending.instanceOrigin}/oauth/token`, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(12000),
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: pending.clientId,
        client_secret: pending.clientSecret,
        code,
        redirect_uri: pending.redirectUri,
        scope: getScopesForProvider(pending.provider),
      }),
    });

    const tokenRawText = await tokenResp.text().catch(() => '');
    let tokenData: {
      access_token?: string;
      error?: string;
      error_description?: string;
    } = {};
    try {
      tokenData = tokenRawText ? JSON.parse(tokenRawText) : {};
    } catch {
      tokenData = {};
    }

    if (!tokenResp.ok || !tokenData.access_token) {
      clearCachedApp(pending.provider, pending.instanceOrigin);
      const detail =
        tokenData.error_description ||
        tokenData.error ||
        tokenRawText.slice(0, 240) ||
        `HTTP ${tokenResp.status}`;
      throw new Error(`POST /oauth/token → HTTP ${tokenResp.status}: ${detail}`);
    }

    // Verify credentials immediately against the instance
    const verifyResp = await fetch(
      `${pending.instanceOrigin}/api/v1/accounts/verify_credentials`,
      {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(12000),
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${tokenData.access_token}`,
        },
      }
    );

    if (!verifyResp.ok) {
      throw new Error(`Não foi possível validar sua conta (HTTP ${verifyResp.status}).`);
    }

    const accountRaw = (await verifyResp.json()) as Record<string, unknown>;
    const username = String(accountRaw.username || '');
    const host = new URL(pending.instanceOrigin).host;
    const rawAcct = String(accountRaw.acct || username);
    const fullAcct = rawAcct.includes('@') ? rawAcct : `${rawAcct}@${host}`;

    const handoffId = crypto.randomBytes(32).toString('hex');
    saveOAuthHandoff(handoffId, {
      provider: pending.provider,
      instanceOrigin: pending.instanceOrigin,
      accessToken: tokenData.access_token,
      account: {
        id: String(accountRaw.id || ''),
        username,
        acct: fullAcct,
        display_name: String(accountRaw.display_name || username),
        avatar: String(accountRaw.avatar || ''),
        header: accountRaw.header ? String(accountRaw.header) : undefined,
        note: String(accountRaw.note || ''),
        url: String(accountRaw.url || `${pending.instanceOrigin}/@${username}`),
        followers_count: Number(accountRaw.followers_count || 0),
        following_count: Number(accountRaw.following_count || 0),
        statuses_count: Number(accountRaw.statuses_count || 0),
        fields: Array.isArray(accountRaw.fields)
          ? (accountRaw.fields as Array<{
              name: string;
              value: string;
              verified_at?: string | null;
            }>)
          : [],
        source:
          accountRaw.source && typeof accountRaw.source === 'object'
            ? (accountRaw.source as {
                note?: string;
                fields?: Array<{ name: string; value: string; verified_at?: string | null }>;
              })
            : undefined,
      },
    });

    res.cookie(HANDOFF_COOKIE_NAME, handoffId, {
      ...HANDOFF_COOKIE_BASE,
      maxAge: 5 * 60 * 1000,
    });

    res.type('html').send(renderOAuthCallbackHtml(true, pending.provider));
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erro na troca de token OAuth2.';
    res.status(500).type('html').send(renderOAuthCallbackHtml(false, pending.provider, message));
  }
});

// 3. Redeem one-time OAuth handoff into the browser's localStorage session
app.get('/api/fediverse/oauth/handoff', (req, res) => {
  const handoffId = req.cookies?.[HANDOFF_COOKIE_NAME] as string | undefined;
  res.clearCookie(HANDOFF_COOKIE_NAME, HANDOFF_COOKIE_BASE);

  const payload = consumeOAuthHandoff(handoffId);
  if (!payload) {
    res.json({ hasResult: false });
    return;
  }

  res.json({
    hasResult: true,
    provider: payload.provider,
    instanceOrigin: payload.instanceOrigin,
    accessToken: payload.accessToken,
    account: payload.account,
  });
});

// 4. PeerTube OAuth2 Local Client Flow (/api/v1/oauth-clients/local -> /api/v1/users/token)
app.post('/api/fediverse/peertube/oauth', async (req, res) => {
  try {
    const instanceOrigin = await validateFediverseInstance(String(req.body?.instance || ''));
    const username = String(req.body?.username || '').trim();
    const password = String(req.body?.password || '');

    if (!username || !password) {
      res.status(400).json({ error: 'Informe seu usuário (ou e-mail) e senha.' });
      return;
    }

    const clientResp = await fetch(`${instanceOrigin}/api/v1/oauth-clients/local`, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(12000),
      headers: { Accept: 'application/json' },
    });

    if (!clientResp.ok) {
      res.status(400).json({
        error: `Não foi possível obter cliente OAuth2 em ${instanceOrigin} (HTTP ${clientResp.status}).`,
      });
      return;
    }

    const clientData = (await clientResp.json()) as {
      client_id?: string;
      client_secret?: string;
    };

    if (!clientData.client_id || !clientData.client_secret) {
      res.status(400).json({ error: 'Resposta OAuth2 inválida desta instância.' });
      return;
    }

    const tokenResp = await fetch(`${instanceOrigin}/api/v1/users/token`, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(12000),
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        client_id: clientData.client_id,
        client_secret: clientData.client_secret,
        grant_type: 'password',
        response_type: 'code',
        username,
        password,
      }),
    });

    const tokenData = (await tokenResp.json().catch(() => ({}))) as {
      access_token?: string;
      refresh_token?: string;
      error_description?: string;
      error?: string;
    };

    if (!tokenResp.ok || !tokenData.access_token) {
      res.status(401).json({
        error:
          tokenData.error_description ||
          'Usuário ou senha inválidos nesta instância (se usar 2FA, use Token de Acesso).',
      });
      return;
    }

    const meResp = await fetch(`${instanceOrigin}/api/v1/users/me`, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(12000),
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${tokenData.access_token}`,
      },
    });

    if (!meResp.ok) {
      res.status(400).json({ error: 'Token obtido, mas falha ao carregar perfil.' });
      return;
    }

    const meData = (await meResp.json()) as {
      id?: number | string;
      username?: string;
      videoChannels?: Array<{ id: number; name: string; displayName: string }>;
      account?: {
        id?: number | string;
        name?: string;
        displayName?: string;
        host?: string;
        avatars?: Array<{ path: string }>;
        url?: string;
        description?: string;
      };
    };

    const host = new URL(instanceOrigin).host;
    const avatarPath = meData.account?.avatars?.[0]?.path;
    const avatarUrl = avatarPath
      ? avatarPath.startsWith('http')
        ? avatarPath
        : `${instanceOrigin}${avatarPath}`
      : '';

    res.json({
      instanceOrigin,
      accessToken: tokenData.access_token,
      refreshToken: tokenData.refresh_token || '',
      channels: Array.isArray(meData.videoChannels)
        ? meData.videoChannels.map((c) => ({
            id: c.id,
            name: c.name,
            displayName: c.displayName || c.name,
          }))
        : [],
      account: {
        id: String(meData.account?.id || meData.id || ''),
        username: String(meData.username || meData.account?.name || username),
        displayName: String(meData.account?.displayName || meData.username || username),
        host: meData.account?.host || host,
        avatar: avatarUrl,
        url: meData.account?.url || `${instanceOrigin}/a/${meData.username || username}`,
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erro ao conectar à instância de vídeos.';
    res.status(400).json({ error: message });
  }
});

// 5. WriteFreely Login Flow (/api/auth/login -> /api/me/collections)
app.post('/api/fediverse/writefreely/login', async (req, res) => {
  try {
    if (req.headers.origin && !isAllowedRequestOrigin(req.headers.origin, getRequestHostOrigin(req))) {
      res.status(403).json({ error: 'Origem não autorizada.' });
      return;
    }

    const instanceOrigin = await validateFediverseInstance(String(req.body?.instance || ''));
    const alias = String(req.body?.username || '').trim();
    const pass = String(req.body?.password || '');

    if (!alias || !pass) {
      res.status(400).json({ error: 'Informe seu usuário e senha da conta de blog.' });
      return;
    }

    const loginResp = await fetch(`${instanceOrigin}/api/auth/login`, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(12000),
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ alias, pass }),
    });

    const loginData = (await loginResp.json().catch(() => ({}))) as {
      data?: {
        access_token?: string;
        user?: { username?: string; email?: string };
      };
      error_msg?: string;
    };

    if (!loginResp.ok || !loginData.data?.access_token) {
      res.status(401).json({
        error: loginData.error_msg || 'Usuário ou senha inválidos nesta instância WriteFreely.',
      });
      return;
    }

    const token = loginData.data.access_token;
    const username = loginData.data.user?.username || alias;

    let collections: Array<{ alias: string; title: string; url?: string }> = [];
    try {
      const colResp = await fetch(`${instanceOrigin}/api/me/collections`, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(10000),
        headers: {
          Accept: 'application/json',
          Authorization: `Token ${token}`,
        },
      });
      if (colResp.ok) {
        const colJson = (await colResp.json()) as {
          data?: Array<{ alias: string; title: string; url?: string }>;
        };
        if (Array.isArray(colJson.data)) {
          collections = colJson.data.map((c) => ({
            alias: c.alias,
            title: c.title || c.alias,
            url: c.url,
          }));
        }
      }
    } catch {
      // Optional collections list
    }

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      instanceOrigin,
      accessToken: token,
      account: {
        username,
        displayName: collections[0]?.title || username,
        host: new URL(instanceOrigin).host,
        url: collections[0]?.url || `${instanceOrigin}/${username}`,
      },
      collections,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erro ao conectar à conta WriteFreely.';
    res.status(400).json({ error: message });
  }
});

// 5b. Lemmy v3 Login Flow (/api/v3/user/login -> /api/v3/site)
app.post('/api/fediverse/lemmy/login', async (req, res) => {
  try {
    const instanceOrigin = await validateFediverseInstance(String(req.body?.instance || ''));
    const usernameOrEmail = String(req.body?.username || '').trim();
    const password = String(req.body?.password || '');

    if (!usernameOrEmail || !password) {
      res.status(400).json({ error: 'Informe seu usuário (ou e-mail) e senha da conta de fóruns.' });
      return;
    }

    const loginResp = await fetch(`${instanceOrigin}/api/v3/user/login`, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(12000),
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        username_or_email: usernameOrEmail,
        password,
      }),
    });

    const loginData = (await loginResp.json().catch(() => ({}))) as {
      jwt?: string;
      error?: string;
      message?: string;
    };

    if (!loginResp.ok || !loginData.jwt) {
      res.status(401).json({
        error:
          loginData.message ||
          loginData.error ||
          'Usuário ou senha inválidos nesta instância de fóruns.',
      });
      return;
    }

    const jwt = loginData.jwt;
    const host = new URL(instanceOrigin).host;
    let personId = '';
    let username = usernameOrEmail.includes('@')
      ? usernameOrEmail.split('@')[0]
      : usernameOrEmail;
    let displayName = username;
    let avatar = '';
    let profileUrl = `${instanceOrigin}/u/${encodeURIComponent(username)}`;

    try {
      const siteResp = await fetch(`${instanceOrigin}/api/v3/site`, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(10000),
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${jwt}`,
        },
      });
      if (siteResp.ok) {
        const siteJson = (await siteResp.json()) as {
          my_user?: {
            local_user_view?: {
              person?: {
                id?: number;
                name?: string;
                display_name?: string;
                avatar?: string;
                actor_id?: string;
              };
            };
          };
        };
        const person = siteJson.my_user?.local_user_view?.person;
        if (person?.name) {
          personId = String(person.id || '');
          username = person.name;
          displayName = person.display_name || person.name;
          avatar = person.avatar || '';
          profileUrl = person.actor_id || `${instanceOrigin}/u/${encodeURIComponent(person.name)}`;
        }
      }
    } catch {
      // Optional site profile lookup
    }

    res.json({
      instanceOrigin,
      accessToken: jwt,
      account: {
        id: personId,
        username,
        displayName,
        host,
        avatar,
        url: profileUrl,
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erro ao conectar à conta de fóruns.';
    res.status(400).json({ error: message });
  }
});

// 6. SSRF-hardened CORS fallback proxy for Fediverse REST APIs
app.post('/api/fediverse/proxy', async (req, res) => {
  try {
    if (req.headers.origin && !isAllowedRequestOrigin(req.headers.origin, getRequestHostOrigin(req))) {
      res.status(403).json({ error: 'Origem não autorizada.' });
      return;
    }

    const instanceOrigin = await validateFediverseInstance(String(req.body?.instance || ''));
    const apiPath = validateFediverseApiPath(String(req.body?.path || ''));
    const methodRaw = String(req.body?.method || 'GET').toUpperCase();
    const allowedMethods = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
    if (!allowedMethods.has(methodRaw)) {
      res.status(400).json({ error: 'Método HTTP não permitido.' });
      return;
    }

    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const authScheme = req.body?.authScheme === 'Token' ? 'Token' : 'Bearer';
    if (token) {
      headers['Authorization'] = `${authScheme} ${token}`;
    }

    let body: BodyInit | undefined;
    if (methodRaw !== 'GET' && methodRaw !== 'DELETE') {
      // Multipart form-data support (media uploads, avatar/header updates, video uploads)
      if (req.body?.multipart && typeof req.body.multipart === 'object') {
        const formData = new FormData();
        const mp = req.body.multipart as {
          fields?: Record<string, string | string[]>;
          files?: Array<{
            fieldName: string;
            base64: string;
            mimeType: string;
            fileName: string;
          }>;
        };
        if (mp.fields && typeof mp.fields === 'object') {
          for (const [k, v] of Object.entries(mp.fields)) {
            if (Array.isArray(v)) {
              for (const item of v) {
                formData.append(k, String(item));
              }
            } else if (v !== undefined && v !== null) {
              formData.append(k, String(v));
            }
          }
        }
        if (Array.isArray(mp.files)) {
          for (const f of mp.files) {
            if (f.fieldName && f.base64) {
              const buf = Buffer.from(f.base64, 'base64');
              const blob = new Blob([buf], { type: f.mimeType || 'application/octet-stream' });
              formData.append(f.fieldName, blob, f.fileName || 'upload.bin');
            }
          }
        }
        body = formData;
      } else if (req.body?.fileBase64 && typeof req.body.fileBase64 === 'string') {
        const mimeType = String(req.body?.fileMimeType || 'image/jpeg');
        const fileName = String(req.body?.fileName || 'photo.jpg');
        const formData = new FormData();
        const buffer = Buffer.from(req.body.fileBase64, 'base64');
        const blob = new Blob([buffer], { type: mimeType });
        formData.append('file', blob, fileName);
        if (typeof req.body?.description === 'string' && req.body.description.trim()) {
          formData.append('description', req.body.description.trim());
        }
        body = formData;
      } else if (req.body?.body !== undefined) {
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify(req.body.body);
      }
    }

    const upstreamResp = await fetch(`${instanceOrigin}${apiPath}`, {
      method: methodRaw,
      redirect: 'manual',
      signal: AbortSignal.timeout(45000),
      headers,
      body,
    });

    const contentType = upstreamResp.headers.get('content-type') || '';
    const linkHeader = upstreamResp.headers.get('link') || '';
    const text = await upstreamResp.text();

    let parsed: unknown = null;
    if (contentType.includes('application/json') || text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = { raw: text.slice(0, 500) };
      }
    }

    res.status(200).json({
      ok: upstreamResp.ok,
      status: upstreamResp.status,
      link: linkHeader,
      data: parsed,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Erro de comunicação com a instância.';
    res.status(400).json({ ok: false, status: 0, error: message });
  }
});

function decodeHtmlEntitiesBasic(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&hellip;/gi, '…')
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff ? String.fromCodePoint(code) : '';
    });
}

function stripTagsClean(html: string): string {
  return decodeHtmlEntitiesBasic(
    html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/[ \t\r\f\v]+/g, ' ')
      .replace(/\n\s+/g, '\n')
      .trim()
  );
}

function extractMetaContent(html: string, names: string[]): string {
  for (const name of names) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re1 = new RegExp(
      `<meta[^>]+(?:property|name)=["']${escaped}["'][^>]+content=["']([^"']+)["']`,
      'i'
    );
    const m1 = html.match(re1);
    if (m1?.[1]) return decodeHtmlEntitiesBasic(m1[1].trim());
    const re2 = new RegExp(
      `<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${escaped}["']`,
      'i'
    );
    const m2 = html.match(re2);
    if (m2?.[1]) return decodeHtmlEntitiesBasic(m2[1].trim());
  }
  return '';
}

function extractReadableArticle(html: string, baseUrl: string): {
  title: string;
  author: string;
  image: string;
  description: string;
  paragraphs: string[];
} {
  const ogTitle = extractMetaContent(html, ['og:title', 'twitter:title']);
  const titleTagMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const titleTag = titleTagMatch?.[1] ? stripTagsClean(titleTagMatch[1]) : '';
  const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const h1Text = h1Match?.[1] ? stripTagsClean(h1Match[1]) : '';
  const title = ogTitle || h1Text || titleTag;

  let author = extractMetaContent(html, ['author', 'article:author', 'twitter:creator']);
  if (!author) {
    const jsonLdAuthor = html.match(/"author"\s*:\s*\{[^}]*"name"\s*:\s*"([^"]{2,100})"/i);
    if (jsonLdAuthor?.[1]) author = decodeHtmlEntitiesBasic(jsonLdAuthor[1].trim());
  }

  let image = extractMetaContent(html, ['og:image', 'twitter:image', 'twitter:image:src']);
  if (image) {
    try {
      const resolved = new URL(image, baseUrl);
      image = resolved.protocol === 'https:' || resolved.protocol === 'http:' ? resolved.toString() : '';
    } catch {
      image = '';
    }
  }

  const description = extractMetaContent(html, ['og:description', 'description', 'twitter:description']);

  // Focus on <article> or <main> if present, otherwise <body>
  const articleMatch = html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i);
  const mainMatch = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  const bodyMatch = html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  let region = articleMatch?.[1] || mainMatch?.[1] || bodyMatch?.[1] || html;

  // Strip non-article boilerplate
  region = region
    .replace(/<(script|style|noscript|svg|nav|footer|aside|form|button|iframe)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');

  const blockRegex = /<(h2|h3|p|blockquote|li)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  const paragraphs: string[] = [];
  const seen = new Set<string>();
  let match: RegExpExecArray | null;

  while ((match = blockRegex.exec(region)) !== null) {
    const tag = match[1].toLowerCase();
    const text = stripTagsClean(match[2]);
    if (!text) continue;
    if (tag === 'p' && text.length < 20) continue;
    if (tag === 'li' && text.length < 15) continue;
    if (seen.has(text)) continue;
    seen.add(text);
    paragraphs.push(tag === 'h2' || tag === 'h3' ? `## ${text}` : text);
    if (paragraphs.length >= 60) break;
  }

  return { title, author, image, description, paragraphs };
}

async function fetchReadableArticleServer(rawUrl: string): Promise<Record<string, unknown>> {
  try {
    let currentUrl: URL;
    try {
      currentUrl = new URL(rawUrl.trim());
    } catch {
      return { ok: false, error: 'URL inválida.' };
    }
    if (currentUrl.protocol !== 'https:' && currentUrl.protocol !== 'http:') {
      return { ok: false, error: 'Protocolo não permitido.' };
    }

    let upstreamResp: Response | null = null;
    for (let hop = 0; hop < 4; hop += 1) {
      await validateFediverseInstance(currentUrl.hostname);
      const resp = await fetch(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(9000),
        headers: {
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'User-Agent': 'Mozilla/5.0 (compatible; DoraSocialReader/1.0)',
        },
      });
      if (resp.status >= 300 && resp.status < 400) {
        const loc = resp.headers.get('location');
        if (!loc) {
          upstreamResp = resp;
          break;
        }
        const next = new URL(loc, currentUrl);
        if (next.protocol !== 'https:' && next.protocol !== 'http:') break;
        currentUrl = next;
        continue;
      }
      upstreamResp = resp;
      break;
    }

    let extracted = {
      title: '',
      author: '',
      image: '',
      description: '',
      paragraphs: [] as string[],
    };

    if (upstreamResp && upstreamResp.ok) {
      const contentType = (upstreamResp.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('application/json') || contentType.includes('activity+json')) {
        const jsonObj = (await upstreamResp.json().catch(() => null)) as Record<string, unknown> | null;
        if (jsonObj) {
          const contentHtml =
            typeof jsonObj.content === 'string'
              ? jsonObj.content
              : typeof (jsonObj.data as Record<string, unknown> | undefined)?.body === 'string'
                ? String((jsonObj.data as Record<string, unknown>).body)
                : '';
          const parsed = extractReadableArticle(contentHtml, currentUrl.toString());
          extracted = {
            title:
              (typeof jsonObj.name === 'string' ? jsonObj.name : '') ||
              (typeof jsonObj.title === 'string' ? jsonObj.title : '') ||
              parsed.title,
            author: parsed.author,
            image: parsed.image,
            description: parsed.description,
            paragraphs:
              parsed.paragraphs.length > 0
                ? parsed.paragraphs
                : stripTagsClean(contentHtml)
                    .split(/\n{2,}/)
                    .map((p) => p.trim())
                    .filter(Boolean),
          };
        }
      } else if (contentType.includes('text/html') || contentType.includes('application/xhtml')) {
        const html = (await upstreamResp.text()).slice(0, 600_000);
        extracted = extractReadableArticle(html, currentUrl.toString());
      }
    }

    if (extracted.paragraphs.length < 2) {
      try {
        await validateFediverseInstance(currentUrl.hostname);
        const apResp = await fetch(currentUrl.toString(), {
          method: 'GET',
          redirect: 'manual',
          signal: AbortSignal.timeout(6000),
          headers: {
            Accept: 'application/activity+json, application/ld+json; profile="https://www.w3.org/ns/activitystreams"',
            'User-Agent': 'DoraSocialReader/1.0',
          },
        });
        if (apResp.ok) {
          const apJson = (await apResp.json().catch(() => null)) as Record<string, unknown> | null;
          const apContent = typeof apJson?.content === 'string' ? apJson.content : '';
          if (apContent) {
            const apExtracted = extractReadableArticle(apContent, currentUrl.toString());
            const fallbackParas =
              apExtracted.paragraphs.length > 0
                ? apExtracted.paragraphs
                : stripTagsClean(apContent)
                    .split(/\n{2,}/)
                    .map((p) => p.trim())
                    .filter(Boolean);
            if (fallbackParas.length > extracted.paragraphs.length) {
              extracted = {
                title:
                  extracted.title ||
                  (typeof apJson?.name === 'string' ? apJson.name : '') ||
                  apExtracted.title,
                author: extracted.author || apExtracted.author,
                image: extracted.image || apExtracted.image,
                description: extracted.description || apExtracted.description,
                paragraphs: fallbackParas,
              };
            }
          }
        }
      } catch {
        // Optional ActivityPub fallback
      }
    }

    if (!extracted.title && !extracted.description && extracted.paragraphs.length === 0) {
      return { ok: false };
    }

    return {
      ok: true,
      finalUrl: currentUrl.toString(),
      ...extracted,
    };
  } catch {
    return { ok: false };
  }
}

// 7. Native Article Reader extraction endpoint (SSRF-hardened, no iframe required)
app.post('/api/article-reader', async (req, res) => {
  if (req.headers.origin && !isAllowedRequestOrigin(req.headers.origin, getRequestHostOrigin(req))) {
    res.status(403).json({ ok: false, error: 'Origem não autorizada.' });
    return;
  }
  const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
  const result = await fetchReadableArticleServer(rawUrl);
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.status(200).json(result);
});

// 7b. GIPHY search & trending proxy (keeps GIPHY_API_KEY strictly server-side with 5m memory cache)
interface GiphyCachedResult {
  expiresAt: number;
  items: Array<{
    id: string;
    title: string;
    previewUrl: string;
    url: string;
    width: number;
    height: number;
  }>;
}
const giphyServerCache = new Map<string, GiphyCachedResult>();

function isSafeGiphyMediaUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (host === 'giphy.com' || host.endsWith('.giphy.com')) {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

app.get('/api/giphy', async (req, res) => {
  try {
    if (req.headers.origin && !isAllowedRequestOrigin(req.headers.origin, getRequestHostOrigin(req))) {
      res.status(403).json({ ok: false, configured: false, items: [] });
      return;
    }

    const apiKey = (process.env['GIPHY_API_KEY'] || '').trim();
    if (!apiKey) {
      res.setHeader('Cache-Control', 'private, max-age=60');
      res.status(200).json({ ok: true, configured: false, items: [] });
      return;
    }

    const rawQ = typeof req.query['q'] === 'string' ? req.query['q'].trim().slice(0, 100) : '';
    const cacheKey = rawQ.toLowerCase();
    const now = Date.now();
    const cached = giphyServerCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      res.setHeader('Cache-Control', 'private, max-age=180');
      res.status(200).json({ ok: true, configured: true, items: cached.items });
      return;
    }

    const params = new URLSearchParams({
      api_key: apiKey,
      limit: '20',
      rating: 'pg-13',
      lang: 'pt',
    });
    const endpoint = rawQ
      ? `https://api.giphy.com/v1/gifs/search?${params.toString()}&q=${encodeURIComponent(rawQ)}`
      : `https://api.giphy.com/v1/gifs/trending?${params.toString()}`;

    const upstream = await fetch(endpoint, {
      method: 'GET',
      signal: AbortSignal.timeout(7000),
      headers: { Accept: 'application/json' },
    });

    if (!upstream.ok) {
      res.status(200).json({ ok: false, configured: true, items: [] });
      return;
    }

    const json = (await upstream.json()) as {
      data?: Array<{
        id?: string;
        title?: string;
        images?: {
          fixed_width?: { url?: string; width?: string; height?: string };
          fixed_width_small?: { url?: string; width?: string; height?: string };
          downsized_medium?: { url?: string; width?: string; height?: string };
          original?: { url?: string; width?: string; height?: string };
        };
      }>;
    };

    const items = (Array.isArray(json.data) ? json.data : [])
      .map((entry) => {
        const preview =
          isSafeGiphyMediaUrl(entry?.images?.fixed_width?.url) ||
          isSafeGiphyMediaUrl(entry?.images?.fixed_width_small?.url);
        const full =
          isSafeGiphyMediaUrl(entry?.images?.downsized_medium?.url) ||
          isSafeGiphyMediaUrl(entry?.images?.fixed_width?.url) ||
          isSafeGiphyMediaUrl(entry?.images?.original?.url);
        if (!preview || !full || typeof entry?.id !== 'string') return null;
        return {
          id: entry.id,
          title: typeof entry.title === 'string' ? entry.title.slice(0, 80) : 'GIF',
          previewUrl: preview,
          url: full,
          width: Number(entry?.images?.fixed_width?.width) || 200,
          height: Number(entry?.images?.fixed_width?.height) || 150,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);

    // Keep server cache bounded
    if (giphyServerCache.size > 120) {
      giphyServerCache.clear();
    }
    giphyServerCache.set(cacheKey, { expiresAt: now + 5 * 60 * 1000, items });

    res.setHeader('Cache-Control', 'private, max-age=180');
    res.status(200).json({ ok: true, configured: true, items });
  } catch {
    res.status(200).json({ ok: false, configured: true, items: [] });
  }
});

// 8. Android Digital Asset Links route
app.get('/.well-known/assetlinks.json', (_req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.status(200).json([
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app',
        package_name: 'dev.workers.ninorhamos.dora_social_app.twa',
        sha256_cert_fingerprints: [
          '3C:44:75:EA:4B:77:85:A9:ED:6E:FA:67:10:D4:02:FA:F2:37:C8:0D:AC:8E:09:BB:3D:5C:01:24:90:2C:F6:D7',
        ],
      },
    },
  ]);
});

// Mount Vite middleware in dev, or serve dist/ + SPA fallback in production on 0.0.0.0:3000
async function startServer() {
  const port = Number(process.env['PORT'] || 3000);
  if (process.env['NODE_ENV'] !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve('dist');
    app.use(express.static(distPath));
    app.get(/.*/, (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Dora Social server listening on http://0.0.0.0:${port}`);
  });
}

startServer();
