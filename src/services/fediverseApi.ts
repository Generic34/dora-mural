import {
  LemmyAccount,
  LemmyCommentView,
  LemmyCommunity,
  LemmyPostView,
  LemmySession,
  MastodonAccount,
  MastodonConversation,
  MastodonMediaAttachment,
  MastodonNotification,
  MastodonRelationship,
  MastodonSearchResult,
  MastodonSession,
  MastodonStatus,
  PeerTubeAccount,
  PeerTubeChannelRef,
  PeerTubeComment,
  PeerTubeSession,
  PeerTubeSubscription,
  PeerTubeVideo,
  PixelfedSession,
  UnifiedMuralPost,
  WriteFreelyArticle,
  WriteFreelyCollection,
  WriteFreelySession,
} from '../types/fediverse';
import {
  FeedCycleNumber,
  getHostFromOrigin,
  loadFediverseSessions,
  loadVideoContentLang,
  normalizeInstanceOrigin,
  updateStoredPeerTubeTokens,
} from './fediverseStorage';
import {
  getCorsProxyBaseUrl,
  nativeCorsHttpRequest,
  nativeCorsUploadMedia,
} from './nativeCorsHttp';

const PUBLIC_FALLBACK_ORIGIN = 'https://mastodon.social';

export class FediverseApiError extends Error {
  status: number;
  isCorsOrNetwork: boolean;

  constructor(message: string, status = 0, isCorsOrNetwork = false) {
    super(message);
    this.name = 'FediverseApiError';
    this.status = status;
    this.isCorsOrNetwork = isCorsOrNetwork;
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  token?: string;
  authScheme?: 'Bearer' | 'Token';
  body?: unknown;
  useProxyFallback?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
}

interface ApiResult<T> {
  data: T;
  linkHeader?: string;
}

function extractNextMaxId(linkHeader?: string): string | null {
  if (!linkHeader) return null;
  const match = linkHeader.match(/<[^>]*[?&]max_id=([^&>]+)[^>]*>;\s*rel="next"/i);
  return match ? decodeURIComponent(match[1]) : null;
}

function friendlyStatusError(status: number, instanceOrigin: string, rawMsg?: string): string {
  const host = getHostFromOrigin(instanceOrigin);
  if (status === 401) {
    return `Sessão expirada ou sem permissão em ${host}. Reconecte sua conta no Perfil.`;
  }
  if (status === 403) {
    return `Acesso negado pelo servidor ${host}. Verifique as permissões da sua conta.`;
  }
  if (status === 404) {
    return `Recurso não encontrado em ${host}.`;
  }
  if (status === 422) {
    return rawMsg || `O servidor ${host} rejeitou os dados enviados.`;
  }
  if (status === 429) {
    return `Muitas requisições seguidas. Aguarde alguns segundos e tente novamente.`;
  }
  if (status >= 500) {
    return `O servidor ${host} está temporariamente indisponível (HTTP ${status}).`;
  }
  return rawMsg || `Erro ao se comunicar com ${host} (HTTP ${status}).`;
}

async function fediverseRequest<T>(
  instanceOrigin: string,
  path: string,
  options: RequestOptions = {}
): Promise<ApiResult<T>> {
  const method = options.method || 'GET';
  const useProxyFallback = options.useProxyFallback !== false;
  const authScheme = options.authScheme || 'Bearer';

  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (options.token) {
    headers['Authorization'] = `${authScheme} ${options.token}`;
  }
  let bodyStr: string | undefined;
  if (options.body !== undefined && method !== 'GET' && method !== 'DELETE') {
    headers['Content-Type'] = 'application/json';
    bodyStr = JSON.stringify(options.body);
  }

  const timeoutMs = options.timeoutMs;
  const externalSignal = options.signal;
  let timedOutDirect = false;

  if (externalSignal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  try {
    const controller = timeoutMs || externalSignal ? new AbortController() : null;
    const onExternalAbort = () => controller?.abort();
    if (controller && externalSignal) {
      if (externalSignal.aborted) {
        controller.abort();
      } else {
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }
    const timer =
      controller && timeoutMs
        ? window.setTimeout(() => {
            timedOutDirect = true;
            controller.abort();
          }, timeoutMs)
        : null;

    let resp: Response;
    try {
      resp = await fetch(`${instanceOrigin}${path}`, {
        method,
        headers,
        body: bodyStr,
        signal: controller?.signal,
      });
    } finally {
      if (timer !== null) window.clearTimeout(timer);
      if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
    }

    const linkHeader = resp.headers.get('link') || undefined;
    const text = await resp.text();
    let json: unknown = null;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
    }

    if (!resp.ok) {
      const errObj = (json || {}) as { error?: string; detail?: string; error_msg?: string };
      throw new FediverseApiError(
        friendlyStatusError(
          resp.status,
          instanceOrigin,
          errObj.error || errObj.detail || errObj.error_msg
        ),
        resp.status,
        false
      );
    }

    return { data: json as T, linkHeader };
  } catch (err) {
    if (externalSignal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    if (err instanceof FediverseApiError) {
      throw err;
    }

    // If the server explicitly timed out (e.g. >3.5s), fail fast so slow servers never stall the UI
    if (timedOutDirect) {
      throw new FediverseApiError(
        `Tempo esgotado ao conectar em ${getHostFromOrigin(instanceOrigin)}.`,
        0,
        true
      );
    }

    throw new FediverseApiError(
      `Não foi possível conectar a ${getHostFromOrigin(instanceOrigin)}. Verifique sua conexão.`,
      0,
      true
    );
  }
}

function resolveInstanceUrl(rawUrl: unknown, instanceOrigin: string): string {
  if (typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  if (trimmed.startsWith('/')) return `${instanceOrigin.replace(/\/+$/, '')}${trimmed}`;
  return '';
}

function normalizeIsoDate(raw: unknown): string {
  if (typeof raw !== 'string') return new Date().toISOString();
  const trimmed = raw.trim();
  if (!trimmed) return new Date().toISOString();
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(trimmed)) {
    const withT = trimmed.replace(' ', 'T');
    return /[zZ]|[+-]\d{2}:?\d{2}$/.test(withT) ? withT : `${withT}Z`;
  }
  return trimmed;
}

function normalizeMediaAttachment(
  raw: unknown,
  instanceOrigin: string
): MastodonMediaAttachment | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const resolvedUrl =
    resolveInstanceUrl(obj.url, instanceOrigin) ||
    resolveInstanceUrl(obj.remote_url, instanceOrigin) ||
    resolveInstanceUrl(obj.preview_url, instanceOrigin) ||
    resolveInstanceUrl(obj.text_url, instanceOrigin);
  const resolvedPreview =
    resolveInstanceUrl(obj.preview_url, instanceOrigin) ||
    resolveInstanceUrl(obj.url, instanceOrigin) ||
    resolveInstanceUrl(obj.remote_url, instanceOrigin);

  if (!resolvedUrl && !resolvedPreview) return null;

  const rawType = typeof obj.type === 'string' ? obj.type.toLowerCase().trim() : '';
  const checkUrl = (resolvedPreview || resolvedUrl).toLowerCase();
  let normalizedType: MastodonMediaAttachment['type'] = 'unknown';

  if (rawType === 'image' || rawType === 'photo' || rawType === 'picture') {
    normalizedType = 'image';
  } else if (rawType === 'video') {
    normalizedType = 'video';
  } else if (rawType === 'gifv') {
    normalizedType = 'gifv';
  } else if (rawType === 'audio') {
    normalizedType = 'audio';
  } else if (!/\.(mp4|webm|mov|m3u8|mp3|ogg|wav|m4a)(\?|#|$)/i.test(checkUrl)) {
    normalizedType = 'image';
  }

  return {
    id: String(obj.id || resolvedPreview || resolvedUrl),
    type: normalizedType,
    url: resolvedUrl || resolvedPreview,
    preview_url: resolvedPreview || resolvedUrl,
    description: typeof obj.description === 'string' ? obj.description : null,
  };
}

function extractStatusArray(raw: unknown): MastodonStatus[] {
  if (Array.isArray(raw)) {
    return raw.filter((item): item is MastodonStatus => Boolean(item && typeof item === 'object'));
  }
  if (!raw || typeof raw !== 'object') return [];
  const obj = raw as Record<string, unknown>;
  if (Array.isArray(obj.data)) {
    return obj.data.filter((item): item is MastodonStatus => Boolean(item && typeof item === 'object'));
  }
  if (Array.isArray(obj.statuses)) {
    return obj.statuses.filter((item): item is MastodonStatus =>
      Boolean(item && typeof item === 'object')
    );
  }
  if (obj.data && typeof obj.data === 'object') {
    const inner = obj.data as Record<string, unknown>;
    if (Array.isArray(inner.statuses)) {
      return inner.statuses.filter((item): item is MastodonStatus =>
        Boolean(item && typeof item === 'object')
      );
    }
    if (Array.isArray(inner.data)) {
      return inner.data.filter((item): item is MastodonStatus =>
        Boolean(item && typeof item === 'object')
      );
    }
  }
  return [];
}

function extractObjectPayload<T>(raw: unknown): T | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data)) {
    return obj.data as T;
  }
  return raw as T;
}

/**
 * Pixelfed-safe direct HTTPS GET helper (no backend proxy route in static APK builds).
 */
async function pixelfedGetRequest<T>(
  instanceOrigin: string,
  path: string,
  token?: string,
  timeoutMs = 5500,
  externalSignal?: AbortSignal
): Promise<ApiResult<T>> {
  return pixelfedProxyGetRequest<T>(
    instanceOrigin,
    path,
    token,
    timeoutMs,
    externalSignal
  );
}

/**
 * Direct HTTPS GET helper for Pixelfed endpoints (forwards `Authorization: Bearer <token>`
 * directly to the instance origin without any backend proxy route).
 */
async function pixelfedProxyGetRequest<T>(
  instanceOrigin: string,
  path: string,
  token?: string,
  timeoutMs = 6500,
  externalSignal?: AbortSignal
): Promise<ApiResult<T>> {
  if (externalSignal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const headers: Record<string, string> = {};
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  if (isCapacitorNativePlatform()) {
    headers['User-Agent'] = 'DoraSocialApp/1.0 (https://dorasocial.app)';
  }

  let res: Awaited<ReturnType<typeof nativeCorsHttpRequest>>;
  try {
    res = await nativeCorsHttpRequest({
      url: `${instanceOrigin}${path}`,
      method: 'GET',
      headers: Object.keys(headers).length > 0 ? headers : undefined,
      timeoutMs,
      signal: externalSignal,
    });
  } catch {
    if (externalSignal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    throw new FediverseApiError(
      `Não foi possível conectar a ${getHostFromOrigin(instanceOrigin)}.`,
      0,
      true
    );
  }

  const parsed = res.data;
  if (!res.ok || parsed === null || parsed === undefined) {
    const upstreamErr =
      (parsed as { error?: string; detail?: string; message?: string } | null)?.error ||
      (parsed as { error?: string; detail?: string; message?: string } | null)?.detail ||
      (parsed as { error?: string; detail?: string; message?: string } | null)?.message;
    throw new FediverseApiError(
      res.status > 0
        ? friendlyStatusError(res.status, instanceOrigin, upstreamErr)
        : upstreamErr || `Não foi possível ler dados de ${getHostFromOrigin(instanceOrigin)}.`,
      res.status,
      res.status === 0
    );
  }

  return {
    data: parsed as T,
    linkHeader: res.headers['link'] || undefined,
  };
}

function normalizeAccount(
  raw: MastodonAccount | null | undefined,
  instanceOrigin: string
): MastodonAccount {
  const host = getHostFromOrigin(instanceOrigin);
  const safe = raw && typeof raw === 'object' ? raw : ({} as Partial<MastodonAccount>);
  const username = String(safe.username || safe.acct || 'usuario').split('@')[0] || 'usuario';
  const acct =
    safe.acct && String(safe.acct).includes('@') ? String(safe.acct) : `${username}@${host}`;
  return {
    ...safe,
    id: String(safe.id || username),
    username,
    acct,
    display_name: (safe.display_name && String(safe.display_name).trim()) || username,
    avatar: resolveInstanceUrl(safe.avatar, instanceOrigin) || String(safe.avatar || ''),
    avatar_static:
      resolveInstanceUrl(safe.avatar_static, instanceOrigin) ||
      resolveInstanceUrl(safe.avatar, instanceOrigin) ||
      undefined,
    header: resolveInstanceUrl(safe.header, instanceOrigin) || String(safe.header || ''),
    note: String(safe.note || ''),
    url: resolveInstanceUrl(safe.url, instanceOrigin) || `${instanceOrigin}/@${username}`,
    followers_count: Number(safe.followers_count || 0),
    following_count: Number(safe.following_count || 0),
    statuses_count: Number(safe.statuses_count || 0),
    fields: Array.isArray(safe.fields) ? safe.fields : [],
  };
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Falha ao ler arquivo selecionado.'));
    reader.onload = () => {
      const result = String(reader.result || '');
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      resolve(base64);
    };
    reader.readAsDataURL(file);
  });
}

// =========================================================================
// DYNAMIC OAUTH2 REDIRECT URI + DIRECT CLIENT-SIDE OAUTH2 (PKCE) & IFRAME FLOW
// =========================================================================

export class FediverseOAuthError extends Error {
  technicalDetail: string;
  status: number;

  constructor(friendlyMessage: string, technicalDetail: string, status = 0) {
    super(friendlyMessage);
    this.name = 'FediverseOAuthError';
    this.technicalDetail = technicalDetail;
    this.status = status;
  }
}

export type DirectOAuthProvider = 'mastodon' | 'pixelfed' | 'peertube';

interface CachedOAuthAppEntry {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  createdAt: number;
}

interface PendingDirectOAuthState {
  state: string;
  provider: DirectOAuthProvider;
  instanceOrigin: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  scopes: string;
  codeVerifier?: string;
  createdAt: number;
}

const OAUTH_APPS_CACHE_KEY = 'dora_social_oauth_apps_v2';
const OAUTH_PENDING_KEY = 'dora_social_oauth_pending_v1';
const OAUTH_LAST_FAILED_KEY = 'dora_social_oauth_failed_v1';
const OAUTH_PENDING_TTL_MS = 15 * 60 * 1000;
const OAUTH_SCOPES = 'read write follow';

function truncateTechText(input: string, maxLen = 280): string {
  const cleaned = input.replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen)}…` : cleaned;
}

function formatHttpErrorDetail(
  endpointLabel: string,
  status: number,
  rawBody: string,
  parsedJson: unknown
): string {
  const obj = (parsedJson && typeof parsedJson === 'object' ? parsedJson : null) as Record<
    string,
    unknown
  > | null;
  const parts: string[] = [];
  if (obj?.error) parts.push(String(obj.error));
  if (obj?.error_description) parts.push(String(obj.error_description));
  if (obj?.detail) parts.push(String(obj.detail));
  if (obj?.message) parts.push(String(obj.message));
  const detailText =
    parts.length > 0 ? parts.join(' — ') : truncateTechText(rawBody) || 'Sem detalhes do servidor';
  return `${endpointLabel} → HTTP ${status}: ${truncateTechText(detailText)}`;
}

function cacheKeyForApp(provider: DirectOAuthProvider, instanceOrigin: string): string {
  return `${provider}::${instanceOrigin}`;
}

function readCachedAppsMap(): Record<string, CachedOAuthAppEntry> {
  try {
    const raw = window.localStorage.getItem(OAUTH_APPS_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, CachedOAuthAppEntry>) : {};
  } catch {
    return {};
  }
}

function writeCachedAppsMap(map: Record<string, CachedOAuthAppEntry>): void {
  try {
    window.localStorage.setItem(OAUTH_APPS_CACHE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

function readFailedFlags(): Record<string, number> {
  try {
    const raw = window.localStorage.getItem(OAUTH_LAST_FAILED_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function writeFailedFlags(flags: Record<string, number>): void {
  try {
    window.localStorage.setItem(OAUTH_LAST_FAILED_KEY, JSON.stringify(flags));
  } catch {
    // Ignore
  }
}

export function clearCachedOAuthApp(
  provider?: DirectOAuthProvider,
  instanceOrigin?: string
): void {
  try {
    if (provider && instanceOrigin) {
      const map = readCachedAppsMap();
      delete map[cacheKeyForApp(provider, instanceOrigin)];
      writeCachedAppsMap(map);
    } else {
      window.localStorage.removeItem(OAUTH_APPS_CACHE_KEY);
    }
    // Also clean up any stale legacy client_id / client_secret cache entries if present
    for (let i = window.localStorage.length - 1; i >= 0; i -= 1) {
      const key = window.localStorage.key(i);
      if (!key) continue;
      if (
        key !== OAUTH_APPS_CACHE_KEY &&
        key !== OAUTH_PENDING_KEY &&
        key !== OAUTH_LAST_FAILED_KEY &&
        /oauth_app|client_id|client_secret/i.test(key)
      ) {
        window.localStorage.removeItem(key);
      }
    }
  } catch {
    // Ignore storage errors
  }
}

export function markOAuthAttemptFailed(
  provider: DirectOAuthProvider,
  instanceOrigin: string
): void {
  clearCachedOAuthApp(provider, instanceOrigin);
  const flags = readFailedFlags();
  flags[cacheKeyForApp(provider, instanceOrigin)] = Date.now();
  writeFailedFlags(flags);
}

export function consumeOAuthFailedFlag(
  provider: DirectOAuthProvider,
  instanceOrigin: string
): boolean {
  const flags = readFailedFlags();
  const key = cacheKeyForApp(provider, instanceOrigin);
  const hadFailure = Boolean(flags[key]);
  if (hadFailure) {
    delete flags[key];
    writeFailedFlags(flags);
  }
  return hadFailure;
}

export function peekPendingDirectOAuth(): PendingDirectOAuthState | null {
  try {
    const raw = window.localStorage.getItem(OAUTH_PENDING_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingDirectOAuthState;
    if (!parsed || !parsed.state || !parsed.instanceOrigin || !parsed.redirectUri) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearPendingDirectOAuth(): void {
  try {
    window.localStorage.removeItem(OAUTH_PENDING_KEY);
  } catch {
    // Ignore
  }
}

function randomBase64Url(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  window.crypto.getRandomValues(bytes);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function createPkcePair(): Promise<{ verifier?: string; challenge?: string }> {
  try {
    if (!window.crypto?.subtle) return {};
    const verifier = randomBase64Url(32);
    const data = new TextEncoder().encode(verifier);
    const digest = await window.crypto.subtle.digest('SHA-256', data);
    const bytes = new Uint8Array(digest);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 1) {
      binary += String.fromCharCode(bytes[i]);
    }
    const challenge = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return { verifier, challenge };
  } catch {
    return {};
  }
}

export const CAPACITOR_OAUTH_REDIRECT_URI = 'dorasocial://oauth';

export interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  Plugins?: {
    Browser?: {
      open?: (options: { url: string }) => Promise<void> | void;
      close?: () => Promise<void> | void;
    };
    App?: {
      addListener?: (
        eventName: 'appUrlOpen',
        listenerFunc: (event: { url?: string }) => void
      ) =>
        | Promise<{ remove?: () => Promise<void> | void }>
        | { remove?: () => Promise<void> | void };
      getLaunchUrl?: () => Promise<{ url?: string } | null | undefined>;
    };
  };
}

export function getCapacitorGlobal(): CapacitorGlobal | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
}

export function isCapacitorNativePlatform(): boolean {
  try {
    return getCapacitorGlobal()?.isNativePlatform?.() === true;
  } catch {
    return false;
  }
}

export async function openCapacitorOAuthBrowser(url: string): Promise<void> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new FediverseOAuthError('URL de autorização inválida.', 'URL malformada.');
  }
  if (parsed.protocol !== 'https:') {
    throw new FediverseOAuthError(
      'URL de autorização insegura.',
      `Protocolo não permitido: ${parsed.protocol}`
    );
  }

  const safeUrl = parsed.toString();
  const browserOpen = getCapacitorGlobal()?.Plugins?.Browser?.open;
  if (typeof browserOpen === 'function') {
    try {
      await browserOpen({ url: safeUrl });
      return;
    } catch {
      // Fallback to window.open if Capacitor Browser plugin fails
    }
  }
  window.open(safeUrl, '_blank');
}

export async function closeCapacitorOAuthBrowser(): Promise<void> {
  try {
    await getCapacitorGlobal()?.Plugins?.Browser?.close?.();
  } catch {
    // Ignore if already closed or unavailable
  }
}

/**
 * Exact redirect URI for direct OAuth2:
 * Dynamically computes `window.location.origin + window.location.pathname` (preserving subpaths
 * like `https://generic34.github.io/dora-mural/` without query/hash).
 */
export function getExactOriginRedirectUri(): string {
  if (typeof window === 'undefined') return '';
  if (isCapacitorNativePlatform()) {
    return CAPACITOR_OAUTH_REDIRECT_URI;
  }
  const { protocol, origin, pathname } = window.location;
  if (protocol === 'dorasocial:' || protocol === 'app.dorasocial:' || protocol === 'capacitor:') {
    return CAPACITOR_OAUTH_REDIRECT_URI;
  }
  const cleanOrigin = origin.replace(/\/+$/, '');
  const cleanPath = pathname || '/';
  return `${cleanOrigin}${cleanPath}`;
}

/**
 * Callback URI fallback helper preserving current subpath.
 */
export function buildDynamicOAuthRedirectUri(): string {
  return getExactOriginRedirectUri();
}

interface OAuthProxyResult {
  ok: boolean;
  status: number;
  data: unknown;
  rawText: string;
  error?: string;
}

/**
 * Pixelfed-only OAuth HTTP helper:
 * - On native Android/iOS Capacitor builds, routes Pixelfed OAuth endpoints through
 *   `nativeCorsHttpRequest` (`CapacitorHttp.request`) to bypass WebView CORS cleanly.
 * - On web/preview builds, returns null so existing direct fetch fallback runs unchanged.
 */
async function callOAuthProxy(
  instanceOrigin: string,
  path: '/api/v1/apps' | '/oauth/token' | '/api/v1/accounts/verify_credentials',
  payload?: Record<string, string>,
  accessToken?: string
): Promise<OAuthProxyResult | null> {
  if (!isCapacitorNativePlatform()) {
    return null;
  }

  try {
    const cleanOrigin = instanceOrigin.replace(/\/+$/, '');
    const url = `${cleanOrigin}${path}`;
    if (path === '/api/v1/accounts/verify_credentials') {
      const res = await nativeCorsHttpRequest({
        url,
        method: 'GET',
        headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined,
        timeoutMs: 12000,
      });
      return {
        ok: res.ok,
        status: res.status,
        data: res.data,
        rawText: res.rawText,
      };
    }

    const sanitizedPayload: Record<string, string> = { ...(payload || {}) };
    if (
      path === '/api/v1/apps' &&
      sanitizedPayload.website &&
      !/^https?:\/\//i.test(sanitizedPayload.website)
    ) {
      sanitizedPayload.website = 'https://dora.social';
    }

    const res = await nativeCorsHttpRequest({
      url,
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(sanitizedPayload),
      timeoutMs: 12000,
    });
    return {
      ok: res.ok,
      status: res.status,
      data: res.data,
      rawText: res.rawText,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: null,
      rawText: err instanceof Error ? err.message : String(err),
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Direct client-side OAuth2 + PKCE flow for production deployments (*.workers.dev, *.pages.dev, custom domains, mobile).
 * Registers against `POST https://<instance>/api/v1/apps` with `redirect_uris: window.location.origin`.
 * For Pixelfed, routes through `/api/oauth-proxy` first to avoid browser CORS blocks (with direct fallback).
 */
export async function startDirectFediverseOAuth(
  provider: 'mastodon' | 'pixelfed',
  rawInstance: string,
  options?: { redirectUriOverride?: string }
): Promise<{ url: string; instanceOrigin: string; redirectUri: string; state: string }> {
  const instanceOrigin = normalizeInstanceOrigin(rawInstance);
  const host = getHostFromOrigin(instanceOrigin);
  const redirectUri = options?.redirectUriOverride?.trim() || getExactOriginRedirectUri();

  if (!redirectUri) {
    throw new FediverseOAuthError(
      `Não foi possível determinar a URL de retorno para ${host}.`,
      'window.location.origin está vazio.'
    );
  }

  // Always clear cached client_id / client_secret if a prior attempt failed
  const hadPriorFailure = consumeOAuthFailedFlag(provider, instanceOrigin);
  if (hadPriorFailure) {
    clearCachedOAuthApp(provider, instanceOrigin);
  }

  const appKey = cacheKeyForApp(provider, instanceOrigin);
  const cachedMap = readCachedAppsMap();
  let appEntry = cachedMap[appKey];

  // Invalidate cache if redirectUri changed (e.g. domain switch or stale subpath) or credentials incomplete
  if (
    !appEntry ||
    !appEntry.clientId ||
    !appEntry.clientSecret ||
    appEntry.redirectUri !== redirectUri
  ) {
    clearCachedOAuthApp(provider, instanceOrigin);
    const registerUrl = `${instanceOrigin}/api/v1/apps`;

    let status = 0;
    let ok = false;
    let rawText = '';
    let parsed: { client_id?: string; client_secret?: string } | null = null;
    let usedProxy = false;

    if (provider === 'pixelfed') {
      const proxyRes = await callOAuthProxy(instanceOrigin, '/api/v1/apps', {
        client_name: 'Dora Social',
        redirect_uris: redirectUri,
        scopes: OAUTH_SCOPES,
        website: redirectUri,
      });

      if (proxyRes) {
        usedProxy = true;
        ok = proxyRes.ok;
        status = proxyRes.status;
        rawText = proxyRes.rawText;
        parsed =
          proxyRes.data && typeof proxyRes.data === 'object'
            ? (proxyRes.data as { client_id?: string; client_secret?: string })
            : null;
      }
    }

    if (!usedProxy) {
      const appWebsite = /^https?:\/\//i.test(redirectUri)
        ? redirectUri
        : 'https://dora.social';
      let resp: Response;
      try {
        if (provider === 'pixelfed') {
          // Direct fallback when /api/oauth-proxy is unavailable
          const formParams = new URLSearchParams({
            client_name: 'Dora Social',
            redirect_uris: redirectUri,
            scopes: OAUTH_SCOPES,
            website: appWebsite,
          });
          resp = await fetch(registerUrl, {
            method: 'POST',
            body: formParams,
          });
        } else {
          resp = await fetch(registerUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'application/json',
            },
            body: JSON.stringify({
              client_name: 'Dora Social',
              redirect_uris: redirectUri,
              scopes: OAUTH_SCOPES,
              website: appWebsite,
            }),
          });
        }
      } catch (networkErr) {
        markOAuthAttemptFailed(provider, instanceOrigin);
        const errMsg = networkErr instanceof Error ? networkErr.message : String(networkErr);
        throw new FediverseOAuthError(
          `Não foi possível registrar o aplicativo no servidor ${host}.`,
          `POST ${registerUrl} → Erro de rede/CORS: ${truncateTechText(errMsg)}`
        );
      }

      ok = resp.ok;
      status = resp.status;
      rawText = await resp.text().catch(() => '');
      try {
        parsed = rawText ? (JSON.parse(rawText) as { client_id?: string; client_secret?: string }) : null;
      } catch {
        parsed = null;
      }
    }

    if (!ok || !parsed?.client_id || !parsed?.client_secret) {
      markOAuthAttemptFailed(provider, instanceOrigin);
      throw new FediverseOAuthError(
        `O servidor ${host} recusou o registro do aplicativo.`,
        formatHttpErrorDetail(`POST ${registerUrl}`, status, rawText, parsed),
        status
      );
    }

    appEntry = {
      clientId: String(parsed.client_id),
      clientSecret: String(parsed.client_secret),
      redirectUri,
      createdAt: Date.now(),
    };
    const nextMap = readCachedAppsMap();
    nextMap[appKey] = appEntry;
    writeCachedAppsMap(nextMap);
  }

  const state = randomBase64Url(32);
  // Mastodon supports PKCE with client_secret; Laravel Passport (Pixelfed) can reject PKCE on confidential clients
  const pkce = provider === 'mastodon' ? await createPkcePair() : {};

  const pending: PendingDirectOAuthState = {
    state,
    provider,
    instanceOrigin,
    clientId: appEntry.clientId,
    clientSecret: appEntry.clientSecret,
    redirectUri,
    scopes: OAUTH_SCOPES,
    codeVerifier: pkce.verifier,
    createdAt: Date.now(),
  };

  try {
    window.localStorage.setItem(OAUTH_PENDING_KEY, JSON.stringify(pending));
  } catch (storageErr) {
    throw new FediverseOAuthError(
      'Não foi possível preparar a sessão de login no navegador.',
      `localStorage.setItem falhou: ${
        storageErr instanceof Error ? storageErr.message : String(storageErr)
      }`
    );
  }

  const authParams = new URLSearchParams({
    client_id: appEntry.clientId,
    scope: OAUTH_SCOPES,
    redirect_uri: redirectUri,
    response_type: 'code',
    state,
  });

  if (pkce.challenge) {
    authParams.set('code_challenge', pkce.challenge);
    authParams.set('code_challenge_method', 'S256');
  }

  return {
    url: `${instanceOrigin}/oauth/authorize?${authParams.toString()}`,
    instanceOrigin,
    redirectUri,
    state,
  };
}

/**
 * Fetches PeerTube's public OAuth client (`GET /api/v1/oauth-clients/local`) directly from the instance,
 * automatically clearing stale cached credentials if a previous login attempt failed.
 */
export async function fetchPeerTubeLocalOAuthClient(
  instanceOrigin: string
): Promise<{ clientId: string; clientSecret: string }> {
  const host = getHostFromOrigin(instanceOrigin);
  const redirectUri = getExactOriginRedirectUri();
  const hadPriorFailure = consumeOAuthFailedFlag('peertube', instanceOrigin);
  if (hadPriorFailure) {
    clearCachedOAuthApp('peertube', instanceOrigin);
  }

  const appKey = cacheKeyForApp('peertube', instanceOrigin);
  const cachedMap = readCachedAppsMap();
  const cached = cachedMap[appKey];
  if (cached && cached.clientId && cached.clientSecret && cached.redirectUri === redirectUri) {
    return { clientId: cached.clientId, clientSecret: cached.clientSecret };
  }

  clearCachedOAuthApp('peertube', instanceOrigin);
  const clientUrl = `${instanceOrigin}/api/v1/oauth-clients/local`;

  let resp: Response;
  try {
    resp = await fetch(clientUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
  } catch (networkErr) {
    markOAuthAttemptFailed('peertube', instanceOrigin);
    const errMsg = networkErr instanceof Error ? networkErr.message : String(networkErr);
    throw new FediverseOAuthError(
      `Não foi possível consultar as credenciais OAuth2 em ${host}.`,
      `GET ${clientUrl} → Erro de rede/CORS: ${truncateTechText(errMsg)}`
    );
  }

  const rawText = await resp.text().catch(() => '');
  let parsed: { client_id?: string; client_secret?: string } | null = null;
  try {
    parsed = rawText ? (JSON.parse(rawText) as { client_id?: string; client_secret?: string }) : null;
  } catch {
    parsed = null;
  }

  if (!resp.ok || !parsed?.client_id || !parsed?.client_secret) {
    markOAuthAttemptFailed('peertube', instanceOrigin);
    throw new FediverseOAuthError(
      `O servidor ${host} não retornou um cliente OAuth2 válido.`,
      formatHttpErrorDetail(`GET ${clientUrl}`, resp.status, rawText, parsed),
      resp.status
    );
  }

  const nextMap = readCachedAppsMap();
  nextMap[appKey] = {
    clientId: String(parsed.client_id),
    clientSecret: String(parsed.client_secret),
    redirectUri,
    createdAt: Date.now(),
  };
  writeCachedAppsMap(nextMap);

  return {
    clientId: String(parsed.client_id),
    clientSecret: String(parsed.client_secret),
  };
}

/**
 * Starts PeerTube OAuth2 redirect flow (`GET /api/v1/oauth-clients/local` -> `/oauth/authorize`
 * with `redirect_uri: window.location.origin`).
 */
export async function startDirectPeerTubeOAuth(
  rawInstance: string
): Promise<{ url: string; instanceOrigin: string; redirectUri: string }> {
  const instanceOrigin = normalizeInstanceOrigin(rawInstance);
  const host = getHostFromOrigin(instanceOrigin);
  const redirectUri = getExactOriginRedirectUri();

  if (!redirectUri) {
    throw new FediverseOAuthError(
      `Não foi possível determinar a URL de retorno para ${host}.`,
      'window.location.origin está vazio.'
    );
  }

  const { clientId, clientSecret } = await fetchPeerTubeLocalOAuthClient(instanceOrigin);
  const state = randomBase64Url(32);

  const pending: PendingDirectOAuthState = {
    state,
    provider: 'peertube',
    instanceOrigin,
    clientId,
    clientSecret,
    redirectUri,
    scopes: '',
    createdAt: Date.now(),
  };

  try {
    window.localStorage.setItem(OAUTH_PENDING_KEY, JSON.stringify(pending));
  } catch (storageErr) {
    throw new FediverseOAuthError(
      'Não foi possível preparar a sessão de login no navegador.',
      `localStorage.setItem falhou: ${
        storageErr instanceof Error ? storageErr.message : String(storageErr)
      }`
    );
  }

  const authParams = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    state,
  });

  return {
    url: `${instanceOrigin}/oauth/authorize?${authParams.toString()}`,
    instanceOrigin,
    redirectUri,
  };
}

export type DirectOAuthCallbackResult =
  | {
      provider: 'mastodon' | 'pixelfed';
      instanceOrigin: string;
      accessToken: string;
      account: MastodonAccount;
    }
  | {
      provider: 'peertube';
      session: PeerTubeSession;
    };

/**
 * Completes the direct client-side OAuth2 authorization code exchange
 * (`POST /oauth/token` for Mastodon/Pixelfed or `POST /api/v1/users/token` for PeerTube)
 * using the exact same `redirect_uri` stored during registration/authorization.
 */
export async function completeDirectFediverseOAuthCallback(
  code: string,
  incomingState: string | null,
  overrideRedirectUri?: string
): Promise<DirectOAuthCallbackResult> {
  const pending = peekPendingDirectOAuth();
  // Single-use: remove pending state immediately before exchanging code
  clearPendingDirectOAuth();

  if (!pending) {
    throw new FediverseOAuthError(
      'Sessão de login expirada ou não encontrada. Tente entrar novamente.',
      'Estado OAuth pendente ausente no localStorage (verifique se os dados do site não foram limpos durante o redirecionamento).'
    );
  }

  const host = getHostFromOrigin(pending.instanceOrigin);

  if (Date.now() - pending.createdAt > OAUTH_PENDING_TTL_MS) {
    markOAuthAttemptFailed(pending.provider, pending.instanceOrigin);
    throw new FediverseOAuthError(
      'O tempo de autorização expirou. Tente entrar novamente.',
      `Estado OAuth expirado (> 15 min) para ${host}.`
    );
  }

  if (!incomingState || incomingState !== pending.state) {
    markOAuthAttemptFailed(pending.provider, pending.instanceOrigin);
    throw new FediverseOAuthError(
      'Falha na verificação de segurança do login. Tente entrar novamente.',
      `Parâmetro state inválido ou divergente no retorno de ${host}.`
    );
  }

  const isPeerTube = pending.provider === 'peertube';
  const tokenUrl = isPeerTube
    ? `${pending.instanceOrigin}/api/v1/users/token`
    : `${pending.instanceOrigin}/oauth/token`;
  const effectiveRedirectUri = overrideRedirectUri || pending.redirectUri;

  const tokenPayload: Record<string, string> = {
    grant_type: 'authorization_code',
    client_id: pending.clientId,
    client_secret: pending.clientSecret,
    redirect_uri: effectiveRedirectUri,
    code,
  };
  if (pending.scopes) {
    tokenPayload.scope = pending.scopes;
  }
  if (pending.codeVerifier) {
    tokenPayload.code_verifier = pending.codeVerifier;
  }

  let ok = false;
  let status = 0;
  let rawText = '';
  let parsed: { access_token?: string; refresh_token?: string } | null = null;
  let usedProxy = false;

  if (pending.provider === 'pixelfed') {
    const proxyRes = await callOAuthProxy(pending.instanceOrigin, '/oauth/token', tokenPayload);
    if (proxyRes) {
      usedProxy = true;
      ok = proxyRes.ok;
      status = proxyRes.status;
      rawText = proxyRes.rawText;
      parsed =
        proxyRes.data && typeof proxyRes.data === 'object'
          ? (proxyRes.data as { access_token?: string; refresh_token?: string })
          : null;
    }
  }

  if (!usedProxy) {
    const formBody = new URLSearchParams(tokenPayload);
    let resp: Response;
    try {
      // Pass URLSearchParams directly without custom headers so the browser sends a
      // CORS-safelisted application/x-www-form-urlencoded POST without preflight.
      resp = await fetch(tokenUrl, {
        method: 'POST',
        body: formBody,
      });
    } catch (networkErr) {
      markOAuthAttemptFailed(pending.provider, pending.instanceOrigin);
      const errMsg = networkErr instanceof Error ? networkErr.message : String(networkErr);
      throw new FediverseOAuthError(
        `Não foi possível concluir a autenticação com ${host}.`,
        `POST ${tokenUrl} → Erro de rede/CORS: ${truncateTechText(errMsg)}`
      );
    }

    ok = resp.ok;
    status = resp.status;
    rawText = await resp.text().catch(() => '');
    try {
      parsed = rawText
        ? (JSON.parse(rawText) as { access_token?: string; refresh_token?: string })
        : null;
    } catch {
      parsed = null;
    }
  }

  if (!ok || !parsed?.access_token) {
    markOAuthAttemptFailed(pending.provider, pending.instanceOrigin);
    throw new FediverseOAuthError(
      `O servidor ${host} recusou a troca do código de acesso.`,
      formatHttpErrorDetail(
        `POST ${tokenUrl} (redirect_uri=${pending.redirectUri})`,
        status,
        rawText,
        parsed
      ),
      status
    );
  }

  const accessToken = String(parsed.access_token);

  if (pending.provider === 'peertube') {
    try {
      const verified = await verifyPeerTubeToken(pending.instanceOrigin, accessToken);
      return {
        provider: 'peertube',
        session: {
          ...verified,
          refreshToken: parsed.refresh_token ? String(parsed.refresh_token) : undefined,
        },
      };
    } catch (verifyErr) {
      markOAuthAttemptFailed('peertube', pending.instanceOrigin);
      const detail = verifyErr instanceof Error ? verifyErr.message : String(verifyErr);
      throw new FediverseOAuthError(
        `Login autorizado, mas não foi possível carregar seu perfil em ${host}.`,
        `GET ${pending.instanceOrigin}/api/v1/users/me → ${truncateTechText(detail)}`
      );
    }
  }

  try {
    const verified = await verifyMastodonCompatibleToken(pending.instanceOrigin, accessToken);
    return {
      provider: pending.provider,
      instanceOrigin: verified.instanceOrigin,
      accessToken,
      account: verified.account,
    };
  } catch (verifyErr) {
    if (pending.provider === 'pixelfed') {
      const proxyVerify = await callOAuthProxy(
        pending.instanceOrigin,
        '/api/v1/accounts/verify_credentials',
        undefined,
        accessToken
      );
      if (proxyVerify?.ok && proxyVerify.data && typeof proxyVerify.data === 'object') {
        const rawAcct = proxyVerify.data as MastodonAccount;
        if (rawAcct.id) {
          return {
            provider: pending.provider,
            instanceOrigin: pending.instanceOrigin,
            accessToken,
            account: normalizeAccount(rawAcct, pending.instanceOrigin),
          };
        }
      }
    }

    markOAuthAttemptFailed(pending.provider, pending.instanceOrigin);
    const detail = verifyErr instanceof Error ? verifyErr.message : String(verifyErr);
    throw new FediverseOAuthError(
      `Login autorizado, mas não foi possível carregar seu perfil em ${host}.`,
      `GET ${pending.instanceOrigin}/api/v1/accounts/verify_credentials → ${truncateTechText(detail)}`
    );
  }
}

export async function startFediverseOAuth(
  provider: 'mastodon' | 'pixelfed',
  rawInstance: string
): Promise<{ url: string; instanceOrigin: string; redirectUri: string }> {
  return startDirectFediverseOAuth(provider, rawInstance);
}

export async function redeemFediverseOAuthHandoff(): Promise<{
  hasResult: boolean;
  provider?: 'mastodon' | 'pixelfed';
  instanceOrigin?: string;
  accessToken?: string;
  account?: MastodonAccount;
}> {
  return { hasResult: false };
}

// =========================================================================
// MASTODON & PIXELFED CREDENTIALS + PROFILE EDIT + API
// =========================================================================

export async function verifyMastodonCompatibleToken(
  rawInstance: string,
  accessToken: string
): Promise<{ instanceOrigin: string; account: MastodonAccount }> {
  const instanceOrigin = normalizeInstanceOrigin(rawInstance);
  const token = accessToken.trim();
  if (!token) {
    throw new Error('Token de acesso inválido.');
  }

  const { data } = await fediverseRequest<MastodonAccount>(
    instanceOrigin,
    '/api/v1/accounts/verify_credentials',
    { token }
  );

  if (!data || !data.id) {
    throw new Error(`O servidor ${getHostFromOrigin(instanceOrigin)} não retornou um perfil válido.`);
  }

  return {
    instanceOrigin,
    account: normalizeAccount(data, instanceOrigin),
  };
}

export async function updateMastodonProfile(
  session: MastodonSession,
  payload: {
    displayName: string;
    bio: string;
    fields: Array<{ name: string; value: string }>;
    avatarFile?: File | null;
    headerFile?: File | null;
  }
): Promise<MastodonAccount> {
  const formData = new FormData();
  formData.append('display_name', payload.displayName.trim());
  formData.append('note', payload.bio.trim());

  const cleanFields = payload.fields.slice(0, 4);
  cleanFields.forEach((f, idx) => {
    formData.append(`fields_attributes[${idx}][name]`, f.name.trim());
    formData.append(`fields_attributes[${idx}][value]`, f.value.trim());
  });

  if (payload.avatarFile) {
    formData.append('avatar', payload.avatarFile);
  }
  if (payload.headerFile) {
    formData.append('header', payload.headerFile);
  }

  try {
    const resp = await fetch(`${session.instanceOrigin}/api/v1/accounts/update_credentials`, {
      method: 'PATCH',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${session.accessToken}`,
      },
      body: formData,
    });

    if (resp.ok) {
      const updated = (await resp.json()) as MastodonAccount;
      return normalizeAccount(updated, session.instanceOrigin);
    }
    const errData = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new FediverseApiError(
      friendlyStatusError(resp.status, session.instanceOrigin, errData.error),
      resp.status
    );
  } catch (err) {
    if (err instanceof FediverseApiError) throw err;
    throw new FediverseApiError('Não foi possível salvar alterações do perfil.', 0, true);
  }
}

export async function fetchMastodonConversations(
  session: MastodonSession,
  limit = 30
): Promise<MastodonConversation[]> {
  const { data } = await fediverseRequest<MastodonConversation[]>(
    session.instanceOrigin,
    `/api/v1/conversations?limit=${limit}`,
    { token: session.accessToken }
  );
  if (!Array.isArray(data)) return [];
  return data.map((conv) => ({
    ...conv,
    accounts: (conv.accounts || []).map((a) => normalizeAccount(a, session.instanceOrigin)),
    last_status: conv.last_status
      ? {
          ...conv.last_status,
          account: normalizeAccount(conv.last_status.account, session.instanceOrigin),
        }
      : null,
  }));
}

export async function markConversationRead(
  session: MastodonSession,
  conversationId: string
): Promise<void> {
  await fediverseRequest(
    session.instanceOrigin,
    `/api/v1/conversations/${encodeURIComponent(conversationId)}/read`,
    { method: 'POST', token: session.accessToken }
  );
}

export async function fetchStatusContext(
  session: MastodonSession | PixelfedSession | null,
  statusId: string,
  originOverride?: string,
  useNativeCorsBypass = false
): Promise<{ ancestors: MastodonStatus[]; descendants: MastodonStatus[] }> {
  const origin = session?.instanceOrigin || originOverride || PUBLIC_FALLBACK_ORIGIN;
  let data: { ancestors?: MastodonStatus[]; descendants?: MastodonStatus[] } | null = null;

  if (useNativeCorsBypass) {
    const res = await nativeCorsHttpRequest({
      url: `${origin}/api/v1/statuses/${encodeURIComponent(statusId)}/context`,
      method: 'GET',
      headers: session?.accessToken ? { Authorization: `Bearer ${session.accessToken}` } : undefined,
      timeoutMs: 8000,
    });
    if (res.ok && res.data && typeof res.data === 'object') {
      data = res.data as { ancestors?: MastodonStatus[]; descendants?: MastodonStatus[] };
    }
  } else {
    const resp = await fediverseRequest<{
      ancestors: MastodonStatus[];
      descendants: MastodonStatus[];
    }>(
      origin,
      `/api/v1/statuses/${encodeURIComponent(statusId)}/context`,
      { token: session?.accessToken }
    );
    data = resp.data;
  }

  return {
    ancestors: Array.isArray(data?.ancestors)
      ? data.ancestors.map((s) => ({
          ...s,
          account: normalizeAccount(s.account, origin),
        }))
      : [],
    descendants: Array.isArray(data?.descendants)
      ? data.descendants.map((s) => ({
          ...s,
          account: normalizeAccount(s.account, origin),
        }))
      : [],
  };
}

export async function sendDirectMessage(
  session: MastodonSession,
  payload: {
    recipientAccts: string[];
    text: string;
    inReplyToId?: string | null;
  }
): Promise<MastodonStatus> {
  const trimmed = payload.text.trim();
  const mentionHandles = payload.recipientAccts
    .filter(Boolean)
    .map((acct) => (acct.startsWith('@') ? acct : `@${acct}`));

  const missingMentions = mentionHandles.filter(
    (handle) => !trimmed.toLowerCase().includes(handle.toLowerCase())
  );
  const fullStatus =
    missingMentions.length > 0 ? `${missingMentions.join(' ')} ${trimmed}` : trimmed;

  const { data } = await fediverseRequest<MastodonStatus>(
    session.instanceOrigin,
    '/api/v1/statuses',
    {
      method: 'POST',
      token: session.accessToken,
      body: {
        status: fullStatus,
        visibility: 'direct',
        in_reply_to_id: payload.inReplyToId || undefined,
      },
    }
  );

  return {
    ...data,
    account: normalizeAccount(data.account, session.instanceOrigin),
  };
}

export async function fetchMastodonFollowing(
  session: MastodonSession,
  accountId: string,
  maxId?: string | null,
  signal?: AbortSignal
): Promise<{ accounts: MastodonAccount[]; nextMaxId: string | null }> {
  const params = new URLSearchParams({ limit: '80' });
  if (maxId) params.set('max_id', maxId);

  const { data, linkHeader } = await fediverseRequest<MastodonAccount[]>(
    session.instanceOrigin,
    `/api/v1/accounts/${encodeURIComponent(accountId)}/following?${params.toString()}`,
    { token: session.accessToken, timeoutMs: 6000, signal }
  );

  return {
    accounts: Array.isArray(data)
      ? data.map((acc) => normalizeAccount(acc, session.instanceOrigin))
      : [],
    nextMaxId: extractNextMaxId(linkHeader),
  };
}

/**
 * Fetches the Mastodon user's followed accounts list (`GET /api/v1/accounts/:id/following?limit=80`),
 * paginating up to `maxPages` (up to 240 accounts) for strict Following-tab whitelisting.
 */
export async function fetchAllMastodonFollowing(
  session: MastodonSession,
  maxPages = 3,
  signal?: AbortSignal
): Promise<MastodonAccount[]> {
  const accountId = String(session.account?.id || '').trim();
  if (!accountId) return [];

  const collected: MastodonAccount[] = [];
  const seen = new Set<string>();
  let nextMaxId: string | null = null;

  for (let page = 0; page < maxPages; page += 1) {
    if (signal?.aborted) break;
    const res = await fetchMastodonFollowing(session, accountId, nextMaxId, signal);
    for (const acc of res.accounts) {
      const k = `${acc.id}:${acc.acct.toLowerCase()}`;
      if (!seen.has(k)) {
        seen.add(k);
        collected.push(acc);
      }
    }
    if (!res.nextMaxId || res.accounts.length < 80) break;
    nextMaxId = res.nextMaxId;
  }

  return collected;
}

export async function fetchMastodonFollowers(
  session: MastodonSession,
  accountId: string,
  maxId?: string | null,
  signal?: AbortSignal
): Promise<{ accounts: MastodonAccount[]; nextMaxId: string | null }> {
  const params = new URLSearchParams({ limit: '80' });
  if (maxId) params.set('max_id', maxId);

  const { data, linkHeader } = await fediverseRequest<MastodonAccount[]>(
    session.instanceOrigin,
    `/api/v1/accounts/${encodeURIComponent(accountId)}/followers?${params.toString()}`,
    { token: session.accessToken, timeoutMs: 6000, signal }
  );

  return {
    accounts: Array.isArray(data)
      ? data.map((acc) => normalizeAccount(acc, session.instanceOrigin))
      : [],
    nextMaxId: extractNextMaxId(linkHeader),
  };
}

/**
 * Fetches the Mastodon user's followers list (`GET /api/v1/accounts/:id/followers?limit=80`),
 * paginating up to `maxPages`.
 */
export async function fetchAllMastodonFollowers(
  session: MastodonSession,
  maxPages = 3,
  signal?: AbortSignal
): Promise<MastodonAccount[]> {
  const accountId = String(session.account?.id || '').trim();
  if (!accountId) return [];

  const collected: MastodonAccount[] = [];
  const seen = new Set<string>();
  let nextMaxId: string | null = null;

  for (let page = 0; page < maxPages; page += 1) {
    if (signal?.aborted) break;
    const res = await fetchMastodonFollowers(session, accountId, nextMaxId, signal);
    for (const acc of res.accounts) {
      const k = `${acc.id}:${acc.acct.toLowerCase()}`;
      if (!seen.has(k)) {
        seen.add(k);
        collected.push(acc);
      }
    }
    if (!res.nextMaxId || res.accounts.length < 80) break;
    nextMaxId = res.nextMaxId;
  }

  return collected;
}

/**
 * Fetches the Pixelfed user's followed accounts list (`GET /api/v1/accounts/:id/following?limit=80`)
 * strictly through `/api/oauth-proxy` with `Authorization: Bearer <token>`, paginating up to 3 pages
 * so strict Following-tab whitelisting includes all followed Pixelfed accounts.
 */
export async function fetchPixelfedFollowing(
  session: PixelfedSession,
  timeoutMs = 6500,
  signal?: AbortSignal
): Promise<MastodonAccount[]> {
  let accountId = String(session.account?.id || '').trim();
  if (!accountId) {
    const { data } = await pixelfedProxyGetRequest<unknown>(
      session.instanceOrigin,
      '/api/v1/accounts/verify_credentials',
      session.accessToken,
      timeoutMs,
      signal
    );
    const verified = extractObjectPayload<MastodonAccount>(data);
    if (verified?.id) accountId = String(verified.id).trim();
  }
  if (!accountId) {
    throw new Error('Pixelfed account ID unavailable for following list');
  }

  const parseAccounts = (payload: unknown): MastodonAccount[] => {
    const rawList: unknown[] = Array.isArray(payload)
      ? payload
      : payload && typeof payload === 'object' && Array.isArray((payload as { data?: unknown[] }).data)
        ? (payload as { data: unknown[] }).data
        : payload && typeof payload === 'object' && Array.isArray((payload as { accounts?: unknown[] }).accounts)
          ? (payload as { accounts: unknown[] }).accounts
          : [];
    return rawList
      .filter((item): item is MastodonAccount => Boolean(item && typeof item === 'object'))
      .map((acc) => normalizeAccount(acc, session.instanceOrigin));
  };

  const collected: MastodonAccount[] = [];
  const seen = new Set<string>();
  let nextMaxId: string | undefined;

  for (let page = 0; page < 3; page += 1) {
    if (signal?.aborted) break;
    const params = new URLSearchParams({ limit: '80' });
    if (nextMaxId) params.set('max_id', nextMaxId);

    let accounts: MastodonAccount[] = [];
    let nextFromLink: string | null = null;

    try {
      const { data, linkHeader } = await pixelfedProxyGetRequest<unknown>(
        session.instanceOrigin,
        `/api/v1/accounts/${encodeURIComponent(accountId)}/following?${params.toString()}`,
        session.accessToken,
        timeoutMs,
        signal
      );
      accounts = parseAccounts(data);
      nextFromLink = extractNextMaxId(linkHeader);
    } catch (err) {
      if (signal?.aborted) throw err;
      if (page === 0) {
        // Fallback without limit=80 for Pixelfed instances with lower limit caps
        try {
          const { data, linkHeader } = await pixelfedProxyGetRequest<unknown>(
            session.instanceOrigin,
            `/api/v1/accounts/${encodeURIComponent(accountId)}/following?limit=40`,
            session.accessToken,
            timeoutMs,
            signal
          );
          accounts = parseAccounts(data);
          nextFromLink = extractNextMaxId(linkHeader);
        } catch (err2) {
          if (signal?.aborted) throw err2;
          const { data } = await pixelfedProxyGetRequest<unknown>(
            session.instanceOrigin,
            `/api/v1/accounts/${encodeURIComponent(accountId)}/following`,
            session.accessToken,
            timeoutMs,
            signal
          );
          accounts = parseAccounts(data);
        }
      } else {
        break;
      }
    }

    let addedOnPage = 0;
    for (const acc of accounts) {
      const k = `${acc.id}:${acc.acct.toLowerCase()}`;
      if (!seen.has(k)) {
        seen.add(k);
        collected.push(acc);
        addedOnPage += 1;
      }
    }

    if (addedOnPage === 0) break;
    if (nextFromLink && nextFromLink !== nextMaxId) {
      nextMaxId = nextFromLink;
    } else if (accounts.length >= 40) {
      const tailId = String(accounts[accounts.length - 1]?.id || '').trim();
      if (!tailId || tailId === nextMaxId) break;
      nextMaxId = tailId;
    } else {
      break;
    }
  }

  return collected;
}

/**
 * Fetches the Pixelfed user's followers list (`GET /api/v1/accounts/:id/followers?limit=80`)
 * strictly through `/api/oauth-proxy` with `Authorization: Bearer <token>`, paginating up to 3 pages.
 */
export async function fetchPixelfedFollowers(
  session: PixelfedSession,
  timeoutMs = 6500,
  signal?: AbortSignal
): Promise<MastodonAccount[]> {
  let accountId = String(session.account?.id || '').trim();
  if (!accountId) {
    const { data } = await pixelfedProxyGetRequest<unknown>(
      session.instanceOrigin,
      '/api/v1/accounts/verify_credentials',
      session.accessToken,
      timeoutMs,
      signal
    );
    const verified = extractObjectPayload<MastodonAccount>(data);
    if (verified?.id) accountId = String(verified.id).trim();
  }
  if (!accountId) {
    throw new Error('Pixelfed account ID unavailable for followers list');
  }

  const parseAccounts = (payload: unknown): MastodonAccount[] => {
    const rawList: unknown[] = Array.isArray(payload)
      ? payload
      : payload && typeof payload === 'object' && Array.isArray((payload as { data?: unknown[] }).data)
        ? (payload as { data: unknown[] }).data
        : payload && typeof payload === 'object' && Array.isArray((payload as { accounts?: unknown[] }).accounts)
          ? (payload as { accounts: unknown[] }).accounts
          : [];
    return rawList
      .filter((item): item is MastodonAccount => Boolean(item && typeof item === 'object'))
      .map((acc) => normalizeAccount(acc, session.instanceOrigin));
  };

  const collected: MastodonAccount[] = [];
  const seen = new Set<string>();
  let nextMaxId: string | undefined;

  for (let page = 0; page < 3; page += 1) {
    if (signal?.aborted) break;
    const params = new URLSearchParams({ limit: '80' });
    if (nextMaxId) params.set('max_id', nextMaxId);

    let accounts: MastodonAccount[] = [];
    let nextFromLink: string | null = null;

    try {
      const { data, linkHeader } = await pixelfedProxyGetRequest<unknown>(
        session.instanceOrigin,
        `/api/v1/accounts/${encodeURIComponent(accountId)}/followers?${params.toString()}`,
        session.accessToken,
        timeoutMs,
        signal
      );
      accounts = parseAccounts(data);
      nextFromLink = extractNextMaxId(linkHeader);
    } catch (err) {
      if (signal?.aborted) throw err;
      if (page === 0) {
        try {
          const { data, linkHeader } = await pixelfedProxyGetRequest<unknown>(
            session.instanceOrigin,
            `/api/v1/accounts/${encodeURIComponent(accountId)}/followers?limit=40`,
            session.accessToken,
            timeoutMs,
            signal
          );
          accounts = parseAccounts(data);
          nextFromLink = extractNextMaxId(linkHeader);
        } catch (err2) {
          if (signal?.aborted) throw err2;
          const { data } = await pixelfedProxyGetRequest<unknown>(
            session.instanceOrigin,
            `/api/v1/accounts/${encodeURIComponent(accountId)}/followers`,
            session.accessToken,
            timeoutMs,
            signal
          );
          accounts = parseAccounts(data);
        }
      } else {
        break;
      }
    }

    let addedOnPage = 0;
    for (const acc of accounts) {
      const k = `${acc.id}:${acc.acct.toLowerCase()}`;
      if (!seen.has(k)) {
        seen.add(k);
        collected.push(acc);
        addedOnPage += 1;
      }
    }

    if (addedOnPage === 0) break;
    if (nextFromLink && nextFromLink !== nextMaxId) {
      nextMaxId = nextFromLink;
    } else if (accounts.length >= 40) {
      const tailId = String(accounts[accounts.length - 1]?.id || '').trim();
      if (!tailId || tailId === nextMaxId) break;
      nextMaxId = tailId;
    } else {
      break;
    }
  }

  return collected;
}

/**
 * Fetches recent posts directly from a specific followed Pixelfed account profile
 * (`GET /api/v1/accounts/:id/statuses?limit=5`) strictly through `/api/oauth-proxy`
 * with `Authorization: Bearer <token>`, avoiding Pixelfed's `/timelines/home` discovery leak.
 */
export async function fetchPixelfedAccountStatusesViaProxy(
  session: PixelfedSession,
  accountId: string,
  limit = 5,
  timeoutMs = 4500,
  signal?: AbortSignal
): Promise<MastodonStatus[]> {
  const cleanId = String(accountId || '').trim();
  if (!cleanId) return [];
  const safeLimit = Math.max(1, Math.min(limit, 20));
  const path = `/api/v1/accounts/${encodeURIComponent(cleanId)}/statuses?limit=${safeLimit}`;

  try {
    const { data } = await pixelfedProxyGetRequest<unknown>(
      session.instanceOrigin,
      path,
      session.accessToken,
      timeoutMs,
      signal
    );
    return normalizeStatusList(data, session.instanceOrigin).filter((s) => !s.reblog);
  } catch (err) {
    if (signal?.aborted) throw err;
    const { data } = await pixelfedProxyGetRequest<unknown>(
      session.instanceOrigin,
      `/api/v1/accounts/${encodeURIComponent(cleanId)}/statuses`,
      session.accessToken,
      timeoutMs,
      signal
    );
    return normalizeStatusList(data, session.instanceOrigin)
      .filter((s) => !s.reblog)
      .slice(0, safeLimit);
  }
}

export async function fetchAccountStatuses(
  session: MastodonSession | PixelfedSession | null,
  accountId: string,
  limit = 25,
  timeoutMs?: number,
  originOverride?: string
): Promise<MastodonStatus[]> {
  const origin = session?.instanceOrigin || originOverride || PUBLIC_FALLBACK_ORIGIN;
  const { data } = await fediverseRequest<MastodonStatus[]>(
    origin,
    `/api/v1/accounts/${encodeURIComponent(accountId)}/statuses?limit=${limit}&exclude_replies=false`,
    { token: session?.accessToken, timeoutMs }
  );
  if (!Array.isArray(data)) return [];
  return data.map((s) => ({
    ...s,
    account: normalizeAccount(s.account, origin),
    media_attachments: Array.isArray(s.media_attachments) ? s.media_attachments : [],
  }));
}

/**
 * Fetches recent replies authored by a specific followed Mastodon account
 * (`exclude_replies=false`) so the Seguindo tab can surface replies on third-party
 * posts that Mastodon's `home` timeline omits.
 */
export async function fetchMastodonAccountRecentReplies(
  session: MastodonSession,
  accountId: string,
  limit = 5,
  signal?: AbortSignal
): Promise<MastodonStatus[]> {
  if (!accountId || signal?.aborted) return [];
  const safeLimit = Math.max(1, Math.min(limit, 10));
  try {
    const { data } = await fediverseRequest<MastodonStatus[]>(
      session.instanceOrigin,
      `/api/v1/accounts/${encodeURIComponent(accountId)}/statuses?exclude_replies=false&limit=${safeLimit}`,
      { token: session.accessToken, timeoutMs: 5000, signal }
    );
    return normalizeStatusList(data, session.instanceOrigin).filter(
      (s) => !s.reblog && Boolean(s.in_reply_to_id)
    );
  } catch {
    return [];
  }
}

/**
 * Fetches the authenticated Pixelfed user's home timeline via direct GET with automatic
 * `/api/oauth-proxy` fallback (forwarding `Authorization: Bearer <token>`).
 * Uses Pixelfed-safe `limit` (<= 25) and supports both `[...]` arrays and `{ data: [...] }` envelopes.
 */
export async function fetchPixelfedHomeTimeline(
  session: PixelfedSession,
  limit = 25,
  maxId?: string,
  timeoutMs = 7000,
  signal?: AbortSignal
): Promise<MastodonStatus[]> {
  const safeLimit = Math.max(1, Math.min(limit, 25));
  const params = new URLSearchParams({ limit: String(safeLimit) });
  if (maxId) params.set('max_id', maxId);

  try {
    const { data } = await pixelfedGetRequest<unknown>(
      session.instanceOrigin,
      `/api/v1/timelines/home?${params.toString()}`,
      session.accessToken,
      timeoutMs,
      signal
    );
    const list = normalizeStatusList(data, session.instanceOrigin);
    if (list.length > 0 || maxId) return list;
  } catch (err) {
    if (signal?.aborted) throw err;
    if (maxId) throw err;
  }

  // Fallback without query parameters for Pixelfed versions that reject limit params
  const { data } = await pixelfedGetRequest<unknown>(
    session.instanceOrigin,
    '/api/v1/timelines/home',
    session.accessToken,
    timeoutMs,
    signal
  );
  return normalizeStatusList(data, session.instanceOrigin);
}

/**
 * Fetches the connected Pixelfed instance's public timeline via direct GET with automatic
 * `/api/oauth-proxy` fallback. Defaults to `local=true&limit=20` which is universally supported
 * on Pixelfed servers (with fallback without `local` if empty).
 */
export async function fetchPixelfedPublicTimeline(
  session: PixelfedSession,
  local = true,
  limit = 20,
  maxId?: string,
  timeoutMs = 7000,
  signal?: AbortSignal
): Promise<MastodonStatus[]> {
  const safeLimit = Math.max(1, Math.min(limit, 24));
  const params = new URLSearchParams({
    local: local ? 'true' : 'false',
    limit: String(safeLimit),
  });
  if (maxId) params.set('max_id', maxId);

  try {
    const { data } = await pixelfedGetRequest<unknown>(
      session.instanceOrigin,
      `/api/v1/timelines/public?${params.toString()}`,
      session.accessToken,
      timeoutMs,
      signal
    );
    const list = normalizeStatusList(data, session.instanceOrigin);
    if (list.length > 0 || maxId || !local) return list;
  } catch (err) {
    if (signal?.aborted) throw err;
    if (maxId) throw err;
  }

  // Fallback without local=true flag
  const fallbackParams = new URLSearchParams({ limit: String(safeLimit) });
  const { data } = await pixelfedGetRequest<unknown>(
    session.instanceOrigin,
    `/api/v1/timelines/public?${fallbackParams.toString()}`,
    session.accessToken,
    timeoutMs,
    signal
  );
  return normalizeStatusList(data, session.instanceOrigin);
}

/**
 * Fetches a page of public Pixelfed photos even when no Pixelfed account is connected
 * (falls back to https://pixelfed.social). Returns raw items before any client-side filtering
 * so callers can advance `max_id` reliably without stalling.
 */
export async function fetchPublicPixelfedTimelinePage(
  session: PixelfedSession | null,
  limit = 16,
  maxId?: string,
  timeoutMs = 5000,
  signal?: AbortSignal,
  originOverride?: string
): Promise<{ raw: MastodonStatus[]; origin: string }> {
  const safeLimit = Math.max(1, Math.min(limit, 24));
  const safeTimeout = Math.min(timeoutMs, 5000);
  const candidateOrigins = originOverride
    ? [originOverride]
    : Array.from(
        new Set(
          [
            session?.instanceOrigin,
            'https://pixelfed.social',
            'https://pixelfed.de',
            'https://gram.social',
            'https://pixelfed.uno',
          ].filter((o): o is string => Boolean(o))
        )
      );

  const hasPhotoAttachment = (s: MastodonStatus): boolean => {
    const target = s.reblog || s;
    return (target.media_attachments || []).some((m) => {
      const url = m.preview_url || m.url || '';
      return (m.type === 'image' || m.type === 'gifv' || m.type === 'unknown') && /^https?:\/\//i.test(url);
    });
  };

  const trySingleOrigin = async (
    origin: string
  ): Promise<{ raw: MastodonStatus[]; origin: string } | null> => {
    const tokenForOrigin =
      session && session.instanceOrigin === origin ? session.accessToken : undefined;
    const attemptTimeout = Math.min(2600, safeTimeout);

    const fetchLocalPublic = async (): Promise<{ raw: MastodonStatus[]; origin: string } | null> => {
      const params = new URLSearchParams({
        local: 'true',
        limit: String(safeLimit),
      });
      if (maxId) params.set('max_id', maxId);
      try {
        const { data } = await pixelfedGetRequest<unknown>(
          origin,
          `/api/v1/timelines/public?${params.toString()}`,
          tokenForOrigin,
          attemptTimeout,
          signal
        );
        const list = normalizeStatusList(data, origin).filter(hasPhotoAttachment);
        return list.length > 0 ? { raw: list, origin } : null;
      } catch (err) {
        if (signal?.aborted) throw err;
        return null;
      }
    };

    const fetchTrendingDiscover = async (): Promise<{ raw: MastodonStatus[]; origin: string } | null> => {
      if (maxId) return null;
      try {
        const { data } = await pixelfedGetRequest<unknown>(
          origin,
          '/api/v1.1/discover/posts/trending?range=daily',
          tokenForOrigin,
          attemptTimeout,
          signal
        );
        const rawPayload =
          data && typeof data === 'object' && Array.isArray((data as { posts?: unknown[] }).posts)
            ? (data as { posts: unknown[] }).posts
            : data;
        const list = normalizeStatusList(rawPayload, origin).filter(hasPhotoAttachment);
        return list.length > 0 ? { raw: list.slice(0, safeLimit), origin } : null;
      } catch (err) {
        if (signal?.aborted) throw err;
        return null;
      }
    };

    // On initial anonymous fetch, race local public timeline and discover trending in parallel
    // so an auth-walled `/timelines/public` never burns the timeout before discover runs.
    if (!tokenForOrigin && !maxId) {
      const [localRes, trendRes] = await Promise.all([
        fetchLocalPublic(),
        fetchTrendingDiscover(),
      ]);
      if (localRes && localRes.raw.length > 0) return localRes;
      if (trendRes && trendRes.raw.length > 0) return trendRes;
    } else {
      const localRes = await fetchLocalPublic();
      if (localRes && localRes.raw.length > 0) return localRes;
    }

    try {
      const fallbackParams = new URLSearchParams({ limit: String(safeLimit) });
      if (maxId) fallbackParams.set('max_id', maxId);
      const { data } = await pixelfedGetRequest<unknown>(
        origin,
        `/api/v1/timelines/public?${fallbackParams.toString()}`,
        tokenForOrigin,
        attemptTimeout,
        signal
      );
      const list = normalizeStatusList(data, origin).filter(hasPhotoAttachment);
      if (list.length > 0) {
        return { raw: list, origin };
      }
    } catch (err) {
      if (signal?.aborted) throw err;
    }

    if (tokenForOrigin && !maxId) {
      const trendRes = await fetchTrendingDiscover();
      if (trendRes && trendRes.raw.length > 0) return trendRes;
    }

    return null;
  };

  // On initial Explorar discovery (no locked origin / maxId), query public instances in parallel
  // with Promise.allSettled so a slow/blocked Pixelfed server never delays or blanks out photos.
  if (!originOverride && !maxId && candidateOrigins.length > 1) {
    const settled = await Promise.allSettled(candidateOrigins.map((origin) => trySingleOrigin(origin)));
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    const preferredOrder = settled
      .map((res) => (res.status === 'fulfilled' ? res.value : null))
      .filter((v): v is { raw: MastodonStatus[]; origin: string } => Boolean(v && v.raw.length > 0));
    if (preferredOrder.length > 0) {
      // Combine photos from up to 2 responsive public instances if the primary returned very few
      const first = preferredOrder[0];
      if (first.raw.length >= 6 || preferredOrder.length === 1) {
        return first;
      }
      const merged = [...first.raw, ...preferredOrder[1].raw.slice(0, 8)];
      return { raw: merged, origin: first.origin };
    }
    return { raw: [], origin: candidateOrigins[0] || 'https://pixelfed.social' };
  }

  for (const origin of candidateOrigins) {
    const result = await trySingleOrigin(origin);
    if (result && result.raw.length > 0) {
      return result;
    }
    if (maxId) {
      return { raw: [], origin };
    }
  }

  return { raw: [], origin: candidateOrigins[0] || 'https://pixelfed.social' };
}

/**
 * Fetches the authenticated Pixelfed user's own photos:
 * Uses direct GET with automatic `/api/oauth-proxy` fallback for both
 * `GET /api/v1/accounts/verify_credentials` and `GET /api/v1/accounts/:id/statuses`.
 * Runs in parallel when a cached `account.id` is available so it finishes in 1 round-trip.
 */
export async function fetchPixelfedOwnStatuses(
  session: PixelfedSession,
  limit = 25,
  timeoutMs = 5500
): Promise<MastodonStatus[]> {
  const cachedId = String(session.account?.id || '').trim();

  const verifyPromise = pixelfedGetRequest<unknown>(
    session.instanceOrigin,
    '/api/v1/accounts/verify_credentials',
    session.accessToken,
    timeoutMs
  )
    .then(({ data }) => {
      const acct = extractObjectPayload<MastodonAccount>(data);
      return acct?.id ? String(acct.id).trim() : '';
    })
    .catch(() => '');

  const cachedStatusesPromise = cachedId
    ? pixelfedGetRequest<unknown>(
        session.instanceOrigin,
        `/api/v1/accounts/${encodeURIComponent(cachedId)}/statuses?limit=${limit}`,
        session.accessToken,
        timeoutMs
      )
        .then(({ data }) => normalizeStatusList(data, session.instanceOrigin))
        .catch(() => null)
    : Promise.resolve(null);

  const [verifiedId, cachedList] = await Promise.all([verifyPromise, cachedStatusesPromise]);

  if (cachedList && cachedList.length > 0 && (!verifiedId || verifiedId === cachedId)) {
    return cachedList;
  }

  const targetId = verifiedId || cachedId;
  if (!targetId) return [];

  if (cachedList !== null && targetId === cachedId) {
    return cachedList;
  }

  const { data } = await pixelfedGetRequest<unknown>(
    session.instanceOrigin,
    `/api/v1/accounts/${encodeURIComponent(targetId)}/statuses?limit=${limit}`,
    session.accessToken,
    timeoutMs
  );
  return normalizeStatusList(data, session.instanceOrigin);
}

const PUBLIC_PIXELFED_INSTANCES = [
  'https://pixelfed.social',
  'https://pixelfed.de',
  'https://gram.social',
];

/**
 * Searches Pixelfed photo posts across the user's connected Pixelfed instance (if any) and
 * open instances (`pixelfed.social`, etc.) via `GET /api/v2/search?q=<term>` (statuses +
 * matching user accounts) and `GET /api/v1/timelines/tag/<term>`.
 * Routes transparently through `/api/oauth-proxy` whenever CORS blocks direct browser reads.
 */
export async function searchPublicPixelfedImages(
  query: string,
  connectedPixelfed?: PixelfedSession | null,
  limit = 24,
  timeoutMs = 5000
): Promise<MastodonStatus[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const origins = Array.from(
    new Set(
      [connectedPixelfed?.instanceOrigin, ...PUBLIC_PIXELFED_INSTANCES].filter(
        (v): v is string => Boolean(v)
      )
    )
  );

  const cleanTag = trimmed
    .replace(/^[#@]+/, '')
    .split(/[\s@]+/)[0]
    ?.replace(/[^\p{L}\p{N}_-]/gu, '')
    .toLowerCase();

  const hasValidImage = (s: MastodonStatus): boolean => {
    const target = s.reblog || s;
    return (target.media_attachments || []).some((m) => {
      const url = m.preview_url || m.url || '';
      return (m.type === 'image' || m.type === 'gifv') && /^https?:\/\//i.test(url);
    });
  };

  const tasks: Array<Promise<MastodonStatus[]>> = [];

  for (const origin of origins) {
    const token =
      connectedPixelfed && connectedPixelfed.instanceOrigin === origin
        ? connectedPixelfed.accessToken
        : undefined;

    // 1. GET /api/v2/search?q=<term>&limit=18 (returns both statuses AND matching accounts for username queries)
    tasks.push(
      (async (): Promise<MastodonStatus[]> => {
        try {
          const { data } = await pixelfedGetRequest<unknown>(
            origin,
            `/api/v2/search?q=${encodeURIComponent(trimmed)}&limit=18`,
            token,
            timeoutMs
          );
          const payload = extractObjectPayload<{
            statuses?: unknown;
            accounts?: unknown;
          }>(data);
          const directStatuses = normalizeStatusList(
            payload?.statuses !== undefined ? payload.statuses : data,
            origin
          ).filter(hasValidImage);

          const rawAccounts = Array.isArray(payload?.accounts)
            ? (payload.accounts as Array<{ id?: string | number }>)
            : [];

          if (rawAccounts.length === 0) {
            return directStatuses;
          }

          // When searching a username, also load recent photo posts from up to 2 matched accounts
          const accountPhotoTasks = rawAccounts
            .filter((a) => a && a.id !== undefined && a.id !== null && String(a.id).trim() !== '')
            .slice(0, 2)
            .map((a) =>
              pixelfedGetRequest<unknown>(
                origin,
                `/api/v1/accounts/${encodeURIComponent(String(a.id).trim())}/statuses?limit=12`,
                token,
                Math.min(timeoutMs, 3500)
              )
                .then(({ data: accStatuses }) =>
                  normalizeStatusList(accStatuses, origin).filter(hasValidImage)
                )
                .catch(() => [] as MastodonStatus[])
            );

          const accSettled = await Promise.allSettled(accountPhotoTasks);
          const accPosts = accSettled.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
          return [...directStatuses, ...accPosts];
        } catch {
          return [];
        }
      })()
    );

    // 2. GET /api/v1/timelines/tag/<term> (open public hashtag photos — works with zero login)
    if (cleanTag && cleanTag.length >= 2) {
      tasks.push(
        pixelfedGetRequest<unknown>(
          origin,
          `/api/v1/timelines/tag/${encodeURIComponent(cleanTag)}?limit=18`,
          token,
          timeoutMs
        )
          .then(({ data }) => normalizeStatusList(data, origin).filter(hasValidImage))
          .catch(() => [])
      );
    }
  }

  const settled = await Promise.allSettled(tasks);
  const seen = new Set<string>();
  const out: MastodonStatus[] = [];

  for (const res of settled) {
    if (res.status !== 'fulfilled') continue;
    for (const s of res.value) {
      const key = (s.uri || s.url || `${s.account?.acct}:${s.id}`).toLowerCase().replace(/\/+$/, '');
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(s);
    }
  }

  out.sort(
    (a, b) => (new Date(b.created_at).getTime() || 0) - (new Date(a.created_at).getTime() || 0)
  );
  return out.slice(0, limit);
}

export async function fetchMastodonBookmarks(
  session: MastodonSession,
  limit = 30
): Promise<MastodonStatus[]> {
  const { data } = await fediverseRequest<MastodonStatus[]>(
    session.instanceOrigin,
    `/api/v1/bookmarks?limit=${limit}`,
    { token: session.accessToken }
  );
  if (!Array.isArray(data)) return [];
  return data.map((s) => ({
    ...s,
    account: normalizeAccount(s.account, session.instanceOrigin),
    media_attachments: Array.isArray(s.media_attachments) ? s.media_attachments : [],
  }));
}

export async function fetchMastodonFavourites(
  session: MastodonSession,
  limit = 30,
  timeoutMs = 7000
): Promise<MastodonStatus[]> {
  const { data } = await fediverseRequest<MastodonStatus[]>(
    session.instanceOrigin,
    `/api/v1/favourites?limit=${Math.max(1, Math.min(limit, 40))}`,
    { token: session.accessToken, timeoutMs }
  );
  if (!Array.isArray(data)) return [];
  return normalizeStatusList(data, session.instanceOrigin);
}

export async function toggleStatusBookmark(
  session: MastodonSession | PixelfedSession,
  statusId: string,
  currentlyBookmarked: boolean
): Promise<MastodonStatus> {
  const action = currentlyBookmarked ? 'unbookmark' : 'bookmark';
  const { data } = await fediverseRequest<MastodonStatus>(
    session.instanceOrigin,
    `/api/v1/statuses/${encodeURIComponent(statusId)}/${action}`,
    { method: 'POST', token: session.accessToken }
  );
  return data;
}

export async function fetchAccountRelationships(
  session: MastodonSession,
  accountIds: string[]
): Promise<Record<string, MastodonRelationship>> {
  if (!accountIds.length) return {};
  const qs = accountIds.map((id) => `id[]=${encodeURIComponent(id)}`).join('&');
  const { data } = await fediverseRequest<MastodonRelationship[]>(
    session.instanceOrigin,
    `/api/v1/accounts/relationships?${qs}`,
    { token: session.accessToken }
  );
  const map: Record<string, MastodonRelationship> = {};
  if (Array.isArray(data)) {
    for (const rel of data) {
      map[String(rel.id)] = rel;
    }
  }
  return map;
}

export async function toggleFollowAccount(
  session: MastodonSession,
  accountId: string,
  currentlyFollowing: boolean
): Promise<MastodonRelationship> {
  const action = currentlyFollowing ? 'unfollow' : 'follow';
  const { data } = await fediverseRequest<MastodonRelationship>(
    session.instanceOrigin,
    `/api/v1/accounts/${encodeURIComponent(accountId)}/${action}`,
    { method: 'POST', token: session.accessToken }
  );
  return data;
}

/**
 * Fetches Pixelfed account relationships (`GET /api/v1/accounts/relationships?id[]=...`)
 * through `nativeCorsHttpRequest` so both Web and native Android APK get real follow state.
 */
export async function fetchPixelfedAccountRelationships(
  session: PixelfedSession,
  accountIds: string[],
  timeoutMs = 5000,
  signal?: AbortSignal
): Promise<Record<string, MastodonRelationship>> {
  const cleanIds = accountIds.map((id) => String(id || '').trim()).filter(Boolean);
  if (cleanIds.length === 0) return {};
  const qs = cleanIds.map((id) => `id[]=${encodeURIComponent(id)}`).join('&');
  const { data } = await pixelfedProxyGetRequest<unknown>(
    session.instanceOrigin,
    `/api/v1/accounts/relationships?${qs}`,
    session.accessToken,
    timeoutMs,
    signal
  );
  const rawList: unknown[] = Array.isArray(data)
    ? data
    : data && typeof data === 'object' && Array.isArray((data as { data?: unknown[] }).data)
      ? (data as { data: unknown[] }).data
      : [];
  const map: Record<string, MastodonRelationship> = {};
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const rel = item as MastodonRelationship;
    if (rel.id !== undefined && rel.id !== null) {
      map[String(rel.id)] = {
        ...rel,
        id: String(rel.id),
        following: Boolean(rel.following),
        followed_by: Boolean(rel.followed_by),
        requested: Boolean(rel.requested),
        blocking: Boolean(rel.blocking),
        muting: Boolean(rel.muting),
      };
    }
  }
  return map;
}

/**
 * Follows or unfollows an account on the user's connected Pixelfed instance via `nativeCorsHttpRequest`.
 */
export async function togglePixelfedFollowAccount(
  session: PixelfedSession,
  accountId: string,
  currentlyFollowing: boolean
): Promise<MastodonRelationship> {
  const action = currentlyFollowing ? 'unfollow' : 'follow';
  const apiPath = `/api/v1/accounts/${encodeURIComponent(accountId)}/${action}`;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${session.accessToken}`,
  };
  if (isCapacitorNativePlatform()) {
    headers['User-Agent'] = 'DoraSocialApp/1.0 (https://dorasocial.app)';
  }
  const res = await nativeCorsHttpRequest({
    url: `${session.instanceOrigin}${apiPath}`,
    method: 'POST',
    headers,
    timeoutMs: 8000,
  });
  const payload =
    res.data && typeof res.data === 'object'
      ? (res.data as MastodonRelationship & { error?: string; message?: string })
      : null;
  if (!res.ok) {
    throw new Error(payload?.error || payload?.message || `HTTP ${res.status}`);
  }
  return {
    id: String(payload?.id || accountId),
    following: payload?.following !== undefined ? Boolean(payload.following) : !currentlyFollowing,
    followed_by: Boolean(payload?.followed_by),
    requested: Boolean(payload?.requested),
    blocking: Boolean(payload?.blocking),
    muting: Boolean(payload?.muting),
  };
}

/**
 * Resolves a remote or local Fediverse account handle (`username@host` or profile URL)
 * to its local numeric/string ID on a specific Mastodon or Pixelfed session instance.
 */
export async function resolveAccountOnSessionInstance(
  session: MastodonSession | PixelfedSession,
  account: MastodonAccount,
  isPixelfedSession: boolean,
  timeoutMs = 5000,
  signal?: AbortSignal
): Promise<MastodonAccount | null> {
  const sessionHost = getHostFromOrigin(session.instanceOrigin).toLowerCase();
  const rawAcct = String(account.acct || '').trim().toLowerCase().replace(/^@+/, '');
  const rawUser = String(account.username || '').trim().toLowerCase().replace(/^@+/, '');
  let accountHost = '';
  if (rawAcct.includes('@')) {
    accountHost = rawAcct.split('@')[1]?.trim() || '';
  }
  if (!accountHost && account.url) {
    try {
      accountHost = new URL(account.url).hostname.toLowerCase();
    } catch {
      accountHost = '';
    }
  }

  const normalizedHandle = rawUser && accountHost ? `${rawUser}@${accountHost}` : rawAcct || rawUser;
  if (!normalizedHandle) return null;

  // If account already lives on the same instance and has a real ID, return directly
  if (
    accountHost &&
    accountHost === sessionHost &&
    account.id &&
    !account.id.startsWith('handle-')
  ) {
    return account;
  }

  const matchesTarget = (candidate: MastodonAccount): boolean => {
    const cAcct = String(candidate.acct || '').trim().toLowerCase().replace(/^@+/, '');
    const cUser = String(candidate.username || '').trim().toLowerCase().replace(/^@+/, '');
    let cHost = cAcct.includes('@') ? cAcct.split('@')[1]?.trim() || '' : sessionHost;
    if (!cHost && candidate.url) {
      try {
        cHost = new URL(candidate.url).hostname.toLowerCase();
      } catch {
        cHost = sessionHost;
      }
    }
    const cHandle = cUser && cHost ? `${cUser}@${cHost}` : cAcct;
    if (cHandle === normalizedHandle) return true;
    if (account.url && candidate.url) {
      return (
        account.url.trim().toLowerCase().replace(/\/+$/, '') ===
        candidate.url.trim().toLowerCase().replace(/\/+$/, '')
      );
    }
    return false;
  };

  if (isPixelfedSession) {
    try {
      const { data } = await pixelfedProxyGetRequest<unknown>(
        session.instanceOrigin,
        `/api/v1/accounts/lookup?acct=${encodeURIComponent(normalizedHandle)}`,
        session.accessToken,
        timeoutMs,
        signal
      );
      const found = extractObjectPayload<MastodonAccount>(data);
      if (found?.id) return normalizeAccount(found, session.instanceOrigin);
    } catch {
      // Fallback to v2 search
    }
    try {
      const { data } = await pixelfedProxyGetRequest<unknown>(
        session.instanceOrigin,
        `/api/v2/search?q=${encodeURIComponent(account.url || `@${normalizedHandle}`)}&type=accounts&resolve=true&limit=5`,
        session.accessToken,
        timeoutMs,
        signal
      );
      const payload = extractObjectPayload<{ accounts?: MastodonAccount[] }>(data);
      const list = Array.isArray(payload?.accounts)
        ? payload.accounts.map((a) => normalizeAccount(a, session.instanceOrigin))
        : [];
      return list.find(matchesTarget) || list[0] || null;
    } catch {
      return null;
    }
  }

  // Mastodon lookup -> v2 search resolve
  try {
    const { data } = await fediverseRequest<MastodonAccount>(
      session.instanceOrigin,
      `/api/v1/accounts/lookup?acct=${encodeURIComponent(normalizedHandle)}`,
      { token: session.accessToken, timeoutMs, signal }
    );
    if (data?.id) return normalizeAccount(data, session.instanceOrigin);
  } catch {
    // Fallback to v2 search with resolve=true
  }
  try {
    const { data } = await fediverseRequest<{ accounts?: MastodonAccount[] }>(
      session.instanceOrigin,
      `/api/v2/search?q=${encodeURIComponent(account.url || `@${normalizedHandle}`)}&type=accounts&resolve=true&limit=5`,
      { token: session.accessToken, timeoutMs, signal }
    );
    const list = Array.isArray(data?.accounts)
      ? data.accounts.map((a) => normalizeAccount(a, session.instanceOrigin))
      : [];
    return list.find(matchesTarget) || list[0] || null;
  } catch {
    return null;
  }
}

function normalizeStatusList(
  raw: unknown,
  instanceOrigin: string
): MastodonStatus[] {
  const list = extractStatusArray(raw);
  if (list.length === 0) return [];

  const normalizeSingle = (s: MastodonStatus): MastodonStatus => {
    const rawAttachments = Array.isArray(s.media_attachments) ? s.media_attachments : [];
    const attachments = rawAttachments
      .map((m) => normalizeMediaAttachment(m, instanceOrigin))
      .filter((m): m is MastodonMediaAttachment => Boolean(m));

    return {
      ...s,
      id: String(s.id ?? ''),
      uri: String(s.uri || s.url || `${instanceOrigin}/p/${s.id}`),
      url: s.url ? resolveInstanceUrl(s.url, instanceOrigin) || s.url : s.url,
      created_at: normalizeIsoDate(s.created_at),
      content: typeof s.content === 'string' ? s.content : '',
      replies_count: Number(s.replies_count || 0),
      reblogs_count: Number(s.reblogs_count || 0),
      favourites_count: Number(s.favourites_count || 0),
      account: normalizeAccount(s.account, instanceOrigin),
      media_attachments: attachments,
      reblog: s.reblog ? normalizeSingle(s.reblog) : null,
    };
  };

  return list.filter((s) => Boolean(s && (s.id !== undefined || s.uri || s.url))).map(normalizeSingle);
}

export async function fetchHomeTimeline(
  session: MastodonSession | PixelfedSession,
  limit = 40,
  maxId?: string,
  timeoutMs?: number,
  signal?: AbortSignal
): Promise<MastodonStatus[]> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (maxId) params.set('max_id', maxId);
  const { data } = await fediverseRequest<MastodonStatus[]>(
    session.instanceOrigin,
    `/api/v1/timelines/home?${params.toString()}`,
    { token: session.accessToken, timeoutMs, signal }
  );
  return normalizeStatusList(data, session.instanceOrigin);
}

export async function fetchPublicTimeline(
  session: MastodonSession | PixelfedSession | null,
  local = false,
  limit = 40,
  maxId?: string,
  timeoutMs?: number,
  signal?: AbortSignal,
  originOverride?: string
): Promise<MastodonStatus[]> {
  const origin = originOverride || session?.instanceOrigin || PUBLIC_FALLBACK_ORIGIN;
  const tokenForOrigin =
    session && session.instanceOrigin === origin ? session.accessToken : undefined;
  const params = new URLSearchParams({
    limit: String(limit),
  });
  if (local) params.set('local', 'true');
  if (maxId) params.set('max_id', maxId);
  const { data } = await fediverseRequest<MastodonStatus[]>(
    origin,
    `/api/v1/timelines/public?${params.toString()}`,
    { token: tokenForOrigin, timeoutMs, signal }
  );
  return normalizeStatusList(data, origin);
}

/**
 * Fetches Mastodon notifications (`GET /api/v1/notifications`) for the connected account.
 */
export async function fetchMastodonNotifications(
  session: MastodonSession,
  limit = 30,
  maxId?: string,
  signal?: AbortSignal
): Promise<MastodonNotification[]> {
  const safeLimit = Math.max(1, Math.min(limit, 40));
  const params = new URLSearchParams({ limit: String(safeLimit) });
  if (maxId) params.set('max_id', maxId);

  const { data } = await fediverseRequest<MastodonNotification[]>(
    session.instanceOrigin,
    `/api/v1/notifications?${params.toString()}`,
    { token: session.accessToken, timeoutMs: 8000, signal }
  );

  if (!Array.isArray(data)) return [];
  return data
    .filter((item) => item && item.id && item.account)
    .map((item) => ({
      ...item,
      account: normalizeAccount(item.account, session.instanceOrigin),
      status: item.status
        ? normalizeStatusList([item.status], session.instanceOrigin)[0] || null
        : null,
    }));
}

/**
 * Fetches Pixelfed notifications (`GET /api/v1/notifications`) for the connected Pixelfed account.
 */
export async function fetchPixelfedNotifications(
  session: PixelfedSession,
  limit = 25,
  timeoutMs = 6500,
  signal?: AbortSignal
): Promise<MastodonNotification[]> {
  const safeLimit = Math.max(1, Math.min(limit, 40));
  const { data } = await pixelfedGetRequest<unknown>(
    session.instanceOrigin,
    `/api/v1/notifications?limit=${safeLimit}`,
    session.accessToken,
    timeoutMs,
    signal
  );

  const rawList: unknown[] = Array.isArray(data)
    ? data
    : data && typeof data === 'object' && Array.isArray((data as { data?: unknown[] }).data)
      ? (data as { data: unknown[] }).data
      : [];

  return rawList
    .filter(
      (item): item is MastodonNotification =>
        Boolean(item && typeof item === 'object' && (item as MastodonNotification).id)
    )
    .map((item) => ({
      ...item,
      account: item.account
        ? normalizeAccount(item.account, session.instanceOrigin)
        : normalizeAccount({} as MastodonAccount, session.instanceOrigin),
      status: item.status
        ? normalizeStatusList([item.status], session.instanceOrigin)[0] || null
        : null,
    }));
}

/**
 * Fetches Pixelfed liked/favourited posts (`GET /api/v1/favourites`) for the connected Pixelfed account.
 */
export async function fetchPixelfedFavourites(
  session: PixelfedSession,
  limit = 20,
  timeoutMs = 6500,
  signal?: AbortSignal
): Promise<MastodonStatus[]> {
  const safeLimit = Math.max(1, Math.min(limit, 40));
  const { data } = await pixelfedGetRequest<unknown>(
    session.instanceOrigin,
    `/api/v1/favourites?limit=${safeLimit}`,
    session.accessToken,
    timeoutMs,
    signal
  );
  return normalizeStatusList(data, session.instanceOrigin);
}

const SINGLE_STATUS_CACHE = new Map<string, MastodonStatus | null>();

/**
 * Fetches a single status (`GET /api/v1/statuses/:id`) with an in-memory cache so
 * parent-reply resolution in "Seguindo" never repeats requests for the same post.
 */
export async function fetchSingleStatus(
  session: MastodonSession | PixelfedSession | null,
  statusId: string,
  originOverride?: string,
  signal?: AbortSignal,
  bypassCache = false
): Promise<MastodonStatus | null> {
  const cleanId = String(statusId || '').trim();
  if (!cleanId) return null;
  const origin = originOverride || session?.instanceOrigin || PUBLIC_FALLBACK_ORIGIN;
  const cacheKey = `${origin}::${cleanId}`;
  if (!bypassCache && SINGLE_STATUS_CACHE.has(cacheKey)) {
    return SINGLE_STATUS_CACHE.get(cacheKey) || null;
  }

  try {
    const { data } = await fediverseRequest<MastodonStatus>(
      origin,
      `/api/v1/statuses/${encodeURIComponent(cleanId)}`,
      {
        token: session && session.instanceOrigin === origin ? session.accessToken : undefined,
        timeoutMs: 5000,
        signal,
      }
    );
    const normalized = normalizeStatusList(data ? [data] : [], origin)[0] || null;
    if (!signal?.aborted) {
      SINGLE_STATUS_CACHE.set(cacheKey, normalized);
    }
    return normalized;
  } catch (err) {
    // Only cache negative lookup on definitive 404/410 so transient timeouts can recover
    const isDefinitiveMissing =
      err instanceof FediverseApiError && (err.status === 404 || err.status === 410);
    if (!signal?.aborted && !bypassCache && isDefinitiveMissing) {
      SINGLE_STATUS_CACHE.set(cacheKey, null);
    }
    return null;
  }
}

function stripTagsQuick(html?: string): string {
  if (!html) return '';
  return html
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/p>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function pickBestFeaturedStatus(
  list: MastodonStatus[],
  preferredLangCode?: string
): MastodonStatus | null {
  const candidates = list
    .map((s) => s.reblog || s)
    .filter((s) => {
      if (!s || s.sensitive || (s.spoiler_text && s.spoiler_text.trim().length > 0)) return false;
      if (s.visibility && s.visibility !== 'public') return false;
      const text = stripTagsQuick(s.content);
      return text.length >= 28;
    });

  if (candidates.length === 0) return null;

  if (preferredLangCode) {
    const langPrefix = preferredLangCode.split('-')[0].toLowerCase();
    const langMatch = candidates.find((s) => {
      const l = (s.language || '').toLowerCase();
      return l === langPrefix || l.startsWith(`${langPrefix}-`) || l.startsWith(`${langPrefix}_`);
    });
    if (langMatch) return langMatch;
  }

  return candidates[0];
}

/**
 * Fetches a single trending/featured public Fediverse post for the Chat welcome highlight.
 * Prefers the user's own instance trends/public timeline so interactions work natively,
 * with a public fallback to mastodon.social trends.
 */
export async function fetchFeaturedFediverseStatus(
  session: MastodonSession | null,
  preferredLangCode?: string
): Promise<{ status: MastodonStatus; origin: string } | null> {
  if (session) {
    // 1. User's own instance trending statuses
    try {
      const { data } = await fediverseRequest<MastodonStatus[]>(
        session.instanceOrigin,
        '/api/v1/trends/statuses?limit=12',
        { token: session.accessToken }
      );
      const normalized = normalizeStatusList(data, session.instanceOrigin);
      const best = pickBestFeaturedStatus(normalized, preferredLangCode);
      if (best) {
        return { status: best, origin: session.instanceOrigin };
      }
    } catch {
      // Instance may have trends disabled; try public timeline
    }

    // 2. User's own instance public timeline (local or federated, ranked by engagement)
    try {
      const pubList = await fetchPublicTimeline(session, false, 20);
      const ranked = [...pubList].sort(
        (a, b) =>
          b.favourites_count +
          b.reblogs_count +
          b.replies_count -
          (a.favourites_count + a.reblogs_count + a.replies_count)
      );
      const best = pickBestFeaturedStatus(ranked, preferredLangCode);
      if (best) {
        return { status: best, origin: session.instanceOrigin };
      }
    } catch {
      // Fallback to public trending endpoint
    }
  }

  // 3. Public fallback: mastodon.social trending statuses (resolved into user's instance when opened)
  try {
    const resp = await fetch('https://mastodon.social/api/v1/trends/statuses?limit=10', {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
    if (resp.ok) {
      const raw = (await resp.json()) as MastodonStatus[];
      const normalized = normalizeStatusList(raw, 'https://mastodon.social');
      const best = pickBestFeaturedStatus(normalized, preferredLangCode);
      if (best) {
        return { status: best, origin: 'https://mastodon.social' };
      }
    }
  } catch {
    // Silent fallback
  }

  return null;
}

function statusMatchesLanguageCode(status: MastodonStatus, languageCode: string): boolean {
  if (!languageCode || languageCode === 'all') return true;
  const target = status.reblog || status;
  const lang = (target.language || '').toLowerCase();
  if (!lang) return false;
  return lang === languageCode || lang.startsWith(`${languageCode}-`) || lang.startsWith(`${languageCode}_`);
}

/**
 * Fetches public timeline statuses specifically matched to a content language.
 * Paginates local timeline, falls back to federated public timeline and search `lang:<code>`
 * so multilingual instances still return rich results in the selected language.
 */
export async function fetchPublicTimelineByLanguage(
  session: MastodonSession,
  languageCode: string,
  targetCount = 24
): Promise<MastodonStatus[]> {
  if (!languageCode || languageCode === 'all') {
    return fetchPublicTimeline(session, true, 35);
  }

  const collected = new Map<string, MastodonStatus>();
  const addMatching = (items: MastodonStatus[]) => {
    for (const st of items) {
      if (!statusMatchesLanguageCode(st, languageCode)) continue;
      const key = (st.reblog?.uri || st.uri || st.url || st.id).toLowerCase();
      if (!collected.has(key)) {
        collected.set(key, st);
      }
    }
  };

  // 1. Paginate local public timeline (up to 3 pages)
  let maxId: string | undefined;
  for (let page = 0; page < 3 && collected.size < targetCount; page++) {
    try {
      const batch = await fetchPublicTimeline(session, true, 40, maxId);
      if (batch.length === 0) break;
      addMatching(batch);
      maxId = batch[batch.length - 1]?.id;
      if (batch.length < 25) break;
    } catch {
      break;
    }
  }

  // 2. If local timeline had few posts in that language, scan federated public timeline + search lang:<code>
  if (collected.size < targetCount) {
    const [fedRes, searchRes] = await Promise.allSettled([
      fetchPublicTimeline(session, false, 40),
      searchMastodonFediverse(session, `lang:${languageCode}`, {
        type: 'statuses',
        limit: 30,
      }),
    ]);

    if (fedRes.status === 'fulfilled') {
      addMatching(fedRes.value);
      // One extra federated page if still sparse
      if (collected.size < targetCount && fedRes.value.length >= 25) {
        try {
          const nextFed = await fetchPublicTimeline(
            session,
            false,
            40,
            fedRes.value[fedRes.value.length - 1]?.id
          );
          addMatching(nextFed);
        } catch {
          // Ignore pagination error
        }
      }
    }
    if (searchRes.status === 'fulfilled') {
      addMatching(searchRes.value.statuses);
    }
  }

  return Array.from(collected.values()).sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );
}

export async function fetchTagTimeline(
  session: MastodonSession | null,
  tag: string,
  limit = 20
): Promise<MastodonStatus[]> {
  const origin = session?.instanceOrigin || PUBLIC_FALLBACK_ORIGIN;
  const cleanTag = tag.replace(/^#/, '').trim();
  const { data } = await fediverseRequest<MastodonStatus[]>(
    origin,
    `/api/v1/timelines/tag/${encodeURIComponent(cleanTag)}?limit=${limit}`,
    { token: session?.accessToken }
  );
  return normalizeStatusList(data, origin);
}

/**
 * Fetches a paginated public Mastodon hashtag timeline (works without login and supports `max_id`
 * and `only_media=true`), enabling reliable infinite Explore discovery even when logged out.
 */
export async function fetchPublicMastodonTagTimelinePage(
  origin: string,
  tag: string,
  limit = 30,
  maxId?: string,
  onlyMedia = false,
  timeoutMs = 4500,
  signal?: AbortSignal
): Promise<MastodonStatus[]> {
  const cleanTag = tag.replace(/^#/, '').trim();
  if (!cleanTag) return [];
  const params = new URLSearchParams({
    limit: String(Math.max(1, Math.min(limit, 40))),
  });
  if (maxId) params.set('max_id', maxId);
  if (onlyMedia) params.set('only_media', 'true');
  const { data } = await fediverseRequest<MastodonStatus[]>(
    origin,
    `/api/v1/timelines/tag/${encodeURIComponent(cleanTag)}?${params.toString()}`,
    { timeoutMs, signal }
  );
  return normalizeStatusList(data, origin);
}

function extractExactServerError(
  parsed: unknown,
  rawText: string,
  status: number,
  fallback: string
): string {
  if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    if (typeof obj.error_description === 'string' && obj.error_description.trim()) {
      return obj.error_description.trim();
    }
    if (typeof obj.error === 'string' && obj.error.trim()) {
      return obj.error.trim();
    }
    if (typeof obj.message === 'string' && obj.message.trim()) {
      if (obj.errors && typeof obj.errors === 'object') {
        const details: string[] = [];
        for (const [k, v] of Object.entries(obj.errors as Record<string, unknown>)) {
          if (Array.isArray(v)) {
            details.push(`${k}: ${v.map(String).join(', ')}`);
          } else if (v) {
            details.push(`${k}: ${String(v)}`);
          }
        }
        if (details.length > 0) {
          return `${obj.message.trim()} (${details.join(' | ')})`;
        }
      }
      return obj.message.trim();
    }
    if (obj.errors && typeof obj.errors === 'object') {
      const details: string[] = [];
      for (const [k, v] of Object.entries(obj.errors as Record<string, unknown>)) {
        if (Array.isArray(v)) {
          details.push(`${k}: ${v.map(String).join(', ')}`);
        } else if (v) {
          details.push(`${k}: ${String(v)}`);
        }
      }
      if (details.length > 0) return details.join(' | ');
    }
  }

  const cleanedRaw = (rawText || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleanedRaw) {
    return status > 0 ? `HTTP ${status}: ${cleanedRaw.slice(0, 260)}` : cleanedRaw.slice(0, 260);
  }
  return status > 0 ? `${fallback} (HTTP ${status})` : fallback;
}

export async function uploadFediverseMedia(
  session: MastodonSession | PixelfedSession,
  file: File,
  description?: string,
  useNativeCorsBypass = false
): Promise<MastodonMediaAttachment> {
  // 1. Upload to POST https://<instance>/api/v1/media
  // When `useNativeCorsBypass` is true (Pixelfed), uses native CapacitorHttp on Android APK.
  try {
    let ok = false;
    let status = 0;
    let rawText = '';
    let parsed: unknown = null;

    if (useNativeCorsBypass && isCapacitorNativePlatform()) {
      const res = await nativeCorsUploadMedia({
        url: `${session.instanceOrigin}/api/v1/media`,
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
        },
        file,
        fileField: 'file',
        extraFields: description?.trim() ? { description: description.trim() } : undefined,
      });
      ok = res.ok;
      status = res.status;
      rawText = res.rawText;
      parsed = res.data;
    } else {
      const formData = new FormData();
      formData.append('file', file, file.name || 'photo.jpg');
      if (description?.trim()) {
        formData.append('description', description.trim());
      }
      const resp = await fetch(`${session.instanceOrigin}/api/v1/media`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${session.accessToken}`,
        },
        body: formData,
      });
      ok = resp.ok;
      status = resp.status;
      rawText = await resp.text().catch(() => '');
      if (rawText) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = null;
        }
      }
    }

    if (ok && parsed && typeof parsed === 'object' && (parsed as MastodonMediaAttachment).id) {
      return parsed as MastodonMediaAttachment;
    }

    // Server answered with an explicit error (e.g. file too large, unsupported format, 422, 413, 401):
    // surface the exact server error message directly to the user.
    const exactMsg = extractExactServerError(
      parsed,
      rawText,
      status,
      'Não foi possível enviar a foto.'
    );
    throw new FediverseApiError(exactMsg, status);
  } catch (err) {
    if (err instanceof FediverseApiError) throw err;
    const msg = err instanceof Error ? err.message : 'Falha de conexão ao enviar imagem.';
    throw new FediverseApiError(msg, 0, true);
  }
}

export async function publishFediverseStatus(
  session: MastodonSession | PixelfedSession,
  payload: {
    status: string;
    mediaIds?: string[];
    visibility?: 'public' | 'unlisted' | 'private';
    inReplyToId?: string;
    useNativeCorsBypass?: boolean;
  }
): Promise<MastodonStatus> {
  const formParams = new URLSearchParams();
  formParams.set('status', payload.status);
  formParams.set('visibility', payload.visibility || 'public');
  if (payload.inReplyToId) {
    formParams.set('in_reply_to_id', payload.inReplyToId);
  }
  if (payload.mediaIds && payload.mediaIds.length > 0) {
    for (const id of payload.mediaIds) {
      formParams.append('media_ids[]', id);
    }
  }

  // 1. POST /api/v1/statuses using URLSearchParams (uses nativeCorsHttpRequest on Android APK for Pixelfed)
  try {
    let ok = false;
    let status = 0;
    let rawText = '';
    let parsed: unknown = null;

    if (payload.useNativeCorsBypass && isCapacitorNativePlatform()) {
      const res = await nativeCorsHttpRequest({
        url: `${session.instanceOrigin}/api/v1/statuses`,
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: formParams,
        timeoutMs: 15000,
      });
      ok = res.ok;
      status = res.status;
      rawText = res.rawText;
      parsed = res.data;
    } else {
      const resp = await fetch(`${session.instanceOrigin}/api/v1/statuses`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${session.accessToken}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: formParams.toString(),
      });
      ok = resp.ok;
      status = resp.status;
      rawText = await resp.text().catch(() => '');
      if (rawText) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = null;
        }
      }
    }

    if (ok && parsed && typeof parsed === 'object') {
      const data = parsed as MastodonStatus;
      return {
        ...data,
        account: normalizeAccount(data.account, session.instanceOrigin),
        media_attachments: Array.isArray(data.media_attachments) ? data.media_attachments : [],
      };
    }

    const exactMsg = extractExactServerError(
      parsed,
      rawText,
      status,
      'Não foi possível publicar.'
    );
    throw new FediverseApiError(exactMsg, status);
  } catch (err) {
    if (err instanceof FediverseApiError) throw err;
    const msg = err instanceof Error ? err.message : 'Não foi possível publicar.';
    throw new FediverseApiError(msg, 0, true);
  }
}

export async function fetchTrendingTags(
  session: MastodonSession | null,
  limit = 3
): Promise<Array<{ name: string; url: string }>> {
  if (session) {
    try {
      const { data } = await fediverseRequest<Array<{ name: string; url: string }>>(
        session.instanceOrigin,
        `/api/v1/trends/tags?limit=${limit}`,
        { token: session.accessToken }
      );
      if (Array.isArray(data) && data.length > 0) {
        return data.slice(0, limit);
      }
    } catch {
      // Try public mastodon.social fallback
    }
  }

  try {
    const resp = await fetch(`https://mastodon.social/api/v1/trends/tags?limit=${limit}`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
    if (resp.ok) {
      const data = (await resp.json()) as Array<{ name: string; url: string }>;
      if (Array.isArray(data) && data.length > 0) {
        return data.slice(0, limit);
      }
    }
  } catch {
    // Ignore
  }

  return [];
}

export async function fetchTrendingStatusesPublic(
  session: MastodonSession | null,
  limit = 20,
  signal?: AbortSignal,
  offset = 0
): Promise<MastodonStatus[]> {
  if (signal?.aborted) return [];
  const safeLimit = Math.max(1, Math.min(limit, 40));
  const safeOffset = Math.max(0, offset);
  const query = `limit=${safeLimit}${safeOffset > 0 ? `&offset=${safeOffset}` : ''}`;

  if (session) {
    try {
      const { data } = await fediverseRequest<MastodonStatus[]>(
        session.instanceOrigin,
        `/api/v1/trends/statuses?${query}`,
        { token: session.accessToken, timeoutMs: 4500, signal }
      );
      const list = normalizeStatusList(data, session.instanceOrigin);
      if (list.length > 0) return list;
    } catch {
      if (signal?.aborted) return [];
    }
  }

  const publicTrendOrigins = [
    'https://mastodon.social',
    'https://mastodon.online',
    'https://hachyderm.io',
    'https://fosstodon.org',
  ];

  for (const origin of publicTrendOrigins) {
    if (signal?.aborted) return [];
    try {
      const controller = new AbortController();
      const onAbort = () => controller.abort();
      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }
      const timer = window.setTimeout(() => controller.abort(), 3800);
      try {
        const resp = await fetch(`${origin}/api/v1/trends/statuses?${query}`, {
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        });
        if (resp.ok) {
          const data = (await resp.json()) as MastodonStatus[];
          const normalized = normalizeStatusList(data, origin);
          if (normalized.length > 0) return normalized;
        }
      } finally {
        window.clearTimeout(timer);
        if (signal) signal.removeEventListener('abort', onAbort);
      }
    } catch {
      if (signal?.aborted) return [];
    }
  }

  if (safeOffset === 0) {
    try {
      return await fetchPublicTimeline(session, false, safeLimit, undefined, 4000, signal);
    } catch {
      return [];
    }
  }
  return [];
}

export async function fetchShoppingStatuses(
  session: MastodonSession | null,
  query: string,
  limit = 40,
  pixelfedSession?: PixelfedSession | null
): Promise<{ exact: MastodonStatus[]; related: MastodonStatus[] }> {
  const cleanTerm = query
    .replace(/(^|\s)#shoppingdora\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const normText = (str?: string | null): string =>
    (str || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ')
      .trim();

  const normalizedTerm = normText(cleanTerm);
  const normalizedCompact = normalizedTerm.replace(/[\s_.-]+/g, '');

  const hasShoppingDoraHashtag = (st: MastodonStatus): boolean => {
    if (!st || typeof st.id !== 'string' || typeof st.content !== 'string' || !st.account) {
      return false;
    }
    const hasInTags = (st.tags || []).some(
      (tg) => (tg.name || '').replace(/^#+/, '').trim().toLowerCase() === 'shoppingdora'
    );
    if (hasInTags) return true;
    const inlineClean = (st.content || '').replace(/<\/?(span|a|b|i|em|strong)[^>]*>/gi, '');
    const plain = stripTagsQuick(inlineClean);
    return /(^|[^\p{L}\p{N}_])#shoppingdora(?![\p{L}\p{N}_])/iu.test(plain);
  };

  // Query directly /api/v1/timelines/tag/shoppingdora?limit=40 on Mastodon (home + public) AND connected Pixelfed
  const [tagLocalRes, tagPublicRes, tagPixelfedRes] = await Promise.allSettled([
    session ? fetchTagTimeline(session, 'shoppingdora', limit) : Promise.resolve([] as MastodonStatus[]),
    (async () => {
      const resp = await fetch(
        `https://mastodon.social/api/v1/timelines/tag/shoppingdora?limit=${limit}`,
        { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8000) }
      );
      if (!resp.ok) return [] as MastodonStatus[];
      const raw = (await resp.json()) as MastodonStatus[];
      return normalizeStatusList(raw, 'https://mastodon.social');
    })(),
    pixelfedSession
      ? (async () => {
          const { data } = await fediverseRequest<MastodonStatus[]>(
            pixelfedSession.instanceOrigin,
            `/api/v1/timelines/tag/shoppingdora?limit=${limit}`,
            { token: pixelfedSession.accessToken, timeoutMs: 6000 }
          );
          return Array.isArray(data)
            ? normalizeStatusList(data, pixelfedSession.instanceOrigin)
            : [];
        })()
      : Promise.resolve([] as MastodonStatus[]),
  ]);

  const dedupeMap = new Map<string, MastodonStatus>();
  const addItems = (items: MastodonStatus[]) => {
    for (const st of items) {
      const target = st.reblog || st;
      // Mandatory strict #shoppingdora gate — never allow ordinary posts without #shoppingdora
      if (!hasShoppingDoraHashtag(target)) continue;
      const key = (target.uri || target.url || target.id).toLowerCase();
      if (!dedupeMap.has(key)) dedupeMap.set(key, target);
    }
  };

  if (tagLocalRes.status === 'fulfilled') addItems(tagLocalRes.value);
  if (tagPixelfedRes.status === 'fulfilled') addItems(tagPixelfedRes.value);
  if (tagPublicRes.status === 'fulfilled') addItems(tagPublicRes.value);

  const allVerifiedShopping = Array.from(dedupeMap.values()).sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );

  // If the user searched ONLY "#shoppingdora", return all verified #shoppingdora items
  if (!normalizedTerm) {
    return { exact: allVerifiedShopping, related: [] };
  }

  const scoredExact: Array<{ status: MastodonStatus; score: number }> = [];

  for (const st of allVerifiedShopping) {
    const cleanBodyNoShopping = stripTagsQuick(st.content).replace(
      /(^|[^\p{L}\p{N}_])#shoppingdora(?![\p{L}\p{N}_])/giu,
      ' '
    );
    const contentText = normText(cleanBodyNoShopping);
    const cardTitle = normText(st.card?.title);
    const cardDesc = normText(st.card?.description);
    const mediaAlt = normText((st.media_attachments || []).map((m) => m.description || '').join(' '));
    const tagsText = normText(
      (st.tags || [])
        .map((tg) => tg.name)
        .filter((name) => name.replace(/^#+/, '').trim().toLowerCase() !== 'shoppingdora')
        .join(' ')
    );
    const authorText = normText(
      `${st.account?.display_name || ''} ${st.account?.username || ''} ${st.account?.acct || ''}`
    );

    const combinedText = `${cardTitle} ${contentText} ${cardDesc} ${mediaAlt} ${tagsText} ${authorText}`.trim();
    const combinedCompact = combinedText.replace(/[\s_.-]+/g, '');

    const hasExactPhrase =
      combinedText.includes(normalizedTerm) ||
      (normalizedCompact.length >= 4 && combinedCompact.includes(normalizedCompact));

    if (!hasExactPhrase) continue;

    let score = 0;
    if (cardTitle.includes(normalizedTerm)) score += 400;
    if (authorText.includes(normalizedTerm)) score += 300;
    if (contentText.includes(normalizedTerm)) score += 200;
    if (tagsText.includes(normalizedTerm)) score += 120;
    scoredExact.push({ status: st, score });
  }

  scoredExact.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return new Date(b.status.created_at).getTime() - new Date(a.status.created_at).getTime();
  });

  return {
    exact: scoredExact.map((item) => item.status),
    related: [],
  };
}

export async function toggleStatusFavourite(
  session: MastodonSession | PixelfedSession,
  statusId: string,
  currentlyFavourited: boolean
): Promise<MastodonStatus> {
  const action = currentlyFavourited ? 'unfavourite' : 'favourite';
  const { data } = await fediverseRequest<MastodonStatus>(
    session.instanceOrigin,
    `/api/v1/statuses/${encodeURIComponent(statusId)}/${action}`,
    { method: 'POST', token: session.accessToken }
  );
  return data;
}

export async function togglePixelfedStatusFavouriteViaProxy(
  session: PixelfedSession,
  statusId: string,
  currentlyFavourited: boolean
): Promise<MastodonStatus | null> {
  const action = currentlyFavourited ? 'unfavourite' : 'favourite';
  const apiPath = `/api/v1/statuses/${encodeURIComponent(statusId)}/${action}`;
  const res = await nativeCorsHttpRequest({
    url: `${session.instanceOrigin}${apiPath}`,
    method: 'POST',
    headers: {
      Authorization: `Bearer ${session.accessToken}`,
    },
    timeoutMs: 10000,
  });
  const payload =
    res.data && typeof res.data === 'object'
      ? (res.data as MastodonStatus & { error?: string })
      : null;

  if (!res.ok) {
    throw new Error(payload?.error || `HTTP ${res.status}`);
  }
  return payload || null;
}

export async function togglePixelfedStatusReblogViaProxy(
  session: PixelfedSession,
  statusId: string,
  currentlyReblogged: boolean
): Promise<MastodonStatus | null> {
  const action = currentlyReblogged ? 'unreblog' : 'reblog';
  const apiPath = `/api/v1/statuses/${encodeURIComponent(statusId)}/${action}`;
  const res = await nativeCorsHttpRequest({
    url: `${session.instanceOrigin}${apiPath}`,
    method: 'POST',
    headers: {
      Authorization: `Bearer ${session.accessToken}`,
    },
    timeoutMs: 10000,
  });
  const payload =
    res.data && typeof res.data === 'object'
      ? (res.data as MastodonStatus & { error?: string })
      : null;

  if (!res.ok) {
    throw new Error(payload?.error || `HTTP ${res.status}`);
  }
  return payload || null;
}

export async function togglePixelfedStatusBookmarkViaProxy(
  session: PixelfedSession,
  statusId: string,
  currentlyBookmarked: boolean
): Promise<MastodonStatus | null> {
  const action = currentlyBookmarked ? 'unbookmark' : 'bookmark';
  const apiPath = `/api/v1/statuses/${encodeURIComponent(statusId)}/${action}`;
  const res = await nativeCorsHttpRequest({
    url: `${session.instanceOrigin}${apiPath}`,
    method: 'POST',
    headers: {
      Authorization: `Bearer ${session.accessToken}`,
    },
    timeoutMs: 10000,
  });
  const payload =
    res.data && typeof res.data === 'object'
      ? (res.data as MastodonStatus & { error?: string })
      : null;

  if (!res.ok) {
    throw new Error(payload?.error || `HTTP ${res.status}`);
  }
  return payload || null;
}

export async function resolveAndToggleMastodonFavourite(
  mastodonSession: MastodonSession,
  statusUrl: string,
  currentlyFavourited: boolean
): Promise<MastodonStatus> {
  const cleanUrl = (statusUrl || '').trim();
  if (!cleanUrl) {
    throw new Error('URL da postagem indisponível para curtida federada.');
  }
  const { data: searchData } = await fediverseRequest<{ statuses?: MastodonStatus[] }>(
    mastodonSession.instanceOrigin,
    `/api/v2/search?q=${encodeURIComponent(cleanUrl)}&resolve=true&type=statuses&limit=1`,
    { method: 'GET', token: mastodonSession.accessToken }
  );
  const federatedStatus = Array.isArray(searchData?.statuses) ? searchData.statuses[0] : null;
  if (!federatedStatus?.id) {
    throw new Error('Não foi possível resolver esta foto no Fediverso.');
  }
  return toggleStatusFavourite(mastodonSession, federatedStatus.id, currentlyFavourited);
}

export async function toggleStatusReblog(
  session: MastodonSession | PixelfedSession,
  statusId: string,
  currentlyReblogged: boolean
): Promise<MastodonStatus> {
  const action = currentlyReblogged ? 'unreblog' : 'reblog';
  const { data } = await fediverseRequest<MastodonStatus>(
    session.instanceOrigin,
    `/api/v1/statuses/${encodeURIComponent(statusId)}/${action}`,
    { method: 'POST', token: session.accessToken }
  );
  return data;
}

export async function fetchFediverseStatusSource(
  session: MastodonSession | PixelfedSession,
  statusId: string
): Promise<{ id: string; text: string; spoiler_text?: string }> {
  const { data } = await fediverseRequest<{
    id?: string;
    text?: string;
    spoiler_text?: string;
  }>(session.instanceOrigin, `/api/v1/statuses/${encodeURIComponent(statusId)}/source`, {
    method: 'GET',
    token: session.accessToken,
  });
  return {
    id: data?.id || statusId,
    text: typeof data?.text === 'string' ? data.text : '',
    spoiler_text: typeof data?.spoiler_text === 'string' ? data.spoiler_text : undefined,
  };
}

export async function editFediverseStatus(
  session: MastodonSession | PixelfedSession,
  statusId: string,
  newStatusText: string,
  options?: { mediaIds?: string[]; spoilerText?: string }
): Promise<MastodonStatus> {
  const payload: Record<string, unknown> = {
    status: newStatusText.trim(),
  };
  if (options?.mediaIds && options.mediaIds.length > 0) {
    payload.media_ids = options.mediaIds;
  }
  if (typeof options?.spoilerText === 'string' && options.spoilerText.length > 0) {
    payload.spoiler_text = options.spoilerText;
  }

  const { data } = await fediverseRequest<MastodonStatus>(
    session.instanceOrigin,
    `/api/v1/statuses/${encodeURIComponent(statusId)}`,
    {
      method: 'PUT',
      token: session.accessToken,
      body: payload,
    }
  );
  return {
    ...data,
    account: normalizeAccount(data.account, session.instanceOrigin),
    media_attachments: Array.isArray(data.media_attachments) ? data.media_attachments : [],
  };
}

export async function deleteFediverseStatus(
  session: MastodonSession | PixelfedSession,
  statusId: string
): Promise<void> {
  await fediverseRequest(
    session.instanceOrigin,
    `/api/v1/statuses/${encodeURIComponent(statusId)}`,
    {
      method: 'DELETE',
      token: session.accessToken,
    }
  );
}

export async function muteMastodonAccount(
  session: MastodonSession,
  accountId: string
): Promise<MastodonRelationship> {
  const { data } = await fediverseRequest<MastodonRelationship>(
    session.instanceOrigin,
    `/api/v1/accounts/${encodeURIComponent(accountId)}/mute`,
    {
      method: 'POST',
      token: session.accessToken,
      body: { notifications: true },
    }
  );
  return data;
}

export async function searchMastodonFediverse(
  session: MastodonSession | null,
  query: string,
  options?: {
    type?: 'accounts' | 'statuses' | 'hashtags';
    offset?: number;
    maxId?: string;
    limit?: number;
  }
): Promise<MastodonSearchResult> {
  const trimmed = query.trim();
  if (!trimmed) return { accounts: [], statuses: [], hashtags: [] };

  const origin = session?.instanceOrigin || PUBLIC_FALLBACK_ORIGIN;
  const params = new URLSearchParams({
    q: trimmed,
    limit: String(options?.limit || 15),
  });
  if (session) {
    params.set('resolve', 'true');
  }
  if (options?.type) params.set('type', options.type);
  if (options?.offset && options.offset > 0) params.set('offset', String(options.offset));
  if (options?.maxId) params.set('max_id', options.maxId);

  try {
    const { data } = await fediverseRequest<MastodonSearchResult>(
      origin,
      `/api/v2/search?${params.toString()}`,
      { token: session?.accessToken }
    );

    return {
      accounts: Array.isArray(data?.accounts)
        ? data.accounts.map((a) => normalizeAccount(a, origin))
        : [],
      statuses: Array.isArray(data?.statuses)
        ? normalizeStatusList(data.statuses, origin)
        : [],
      hashtags: Array.isArray(data?.hashtags) ? data.hashtags : [],
    };
  } catch (err) {
    if (session) throw err;

    // Public unauthenticated fallback when /api/v2/search is restricted on an instance
    const cleanWord = trimmed
      .replace(/^[#@]+/, '')
      .split(/\s+/)[0]
      ?.replace(/[^\p{L}\p{N}_-]/gu, '');
    const statuses: MastodonStatus[] = [];
    if (cleanWord && cleanWord.length >= 2 && (!options?.type || options.type === 'statuses')) {
      try {
        const tagPosts = await fetchTagTimeline(null, cleanWord, options?.limit || 18);
        statuses.push(...tagPosts);
      } catch {
        // Ignore tag fallback error
      }
    }
    return {
      accounts: [],
      statuses,
      hashtags: cleanWord ? [{ name: cleanWord, url: `${origin}/tags/${encodeURIComponent(cleanWord)}` }] : [],
    };
  }
}

// =========================================================================
// WRITEFREELY API (Articles / Blog)
// =========================================================================

export async function loginWriteFreely(
  rawInstance: string,
  username: string,
  password: string
): Promise<WriteFreelySession> {
  const instanceOrigin = normalizeInstanceOrigin(rawInstance);
  const host = getHostFromOrigin(instanceOrigin);
  const alias = username.trim();
  const loginUrl = `${instanceOrigin}/api/auth/login`;
  const proxyBase = getCorsProxyBaseUrl();

  // 1. Primary path: dedicated CORS-free server/worker WriteFreely login proxy
  if (typeof window !== 'undefined' && /^https?:$/.test(window.location.protocol)) {
    try {
      const proxyResp = await fetch(`${proxyBase}/api/fediverse/writefreely/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          instance: instanceOrigin,
          username: alias,
          password,
        }),
      });
      const contentType = (proxyResp.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('application/json')) {
        const payload = (await proxyResp.json().catch(() => null)) as {
          instanceOrigin?: string;
          accessToken?: string;
          account?: {
            username: string;
            displayName: string;
            host: string;
            url?: string;
          };
          collections?: WriteFreelyCollection[];
          error?: string;
        } | null;

        if (proxyResp.ok && payload?.accessToken && payload?.account) {
          const resolvedOrigin = payload.instanceOrigin || instanceOrigin;
          const resolvedUsername = payload.account.username || alias;
          return {
            instanceOrigin: resolvedOrigin,
            accessToken: payload.accessToken,
            account: {
              username: resolvedUsername,
              displayName: payload.account.displayName || resolvedUsername,
              host: payload.account.host || host,
              url: payload.account.url || `${resolvedOrigin}/${resolvedUsername}`,
            },
            collections: Array.isArray(payload.collections) ? payload.collections : [],
            connectedAt: Date.now(),
          };
        }

        if (
          payload?.error &&
          (proxyResp.status === 400 || proxyResp.status === 401 || proxyResp.status === 403)
        ) {
          throw new FediverseOAuthError(
            payload.error,
            formatHttpErrorDetail(
              `POST /api/fediverse/writefreely/login (${host})`,
              proxyResp.status,
              payload.error,
              payload
            ),
            proxyResp.status
          );
        }
      }
    } catch (proxyErr) {
      if (proxyErr instanceof FediverseOAuthError) {
        throw proxyErr;
      }
      // Proxy route unavailable -> fall through to /api/fediverse/proxy / direct fallback below
    }
  }

  // 2. Fallback path: route through /api/fediverse/proxy -> /api/oauth-proxy -> direct fetch
  try {
    const res = await nativeCorsHttpRequest({
      url: loginUrl,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: { alias, pass: password },
      timeoutMs: 12000,
      preferProxy: true,
    });

    type WriteFreelyLoginResponse = {
      data?: { access_token?: string; user?: { username?: string } };
      error_msg?: string;
    };
    const parsed =
      res.data && typeof res.data === 'object' ? (res.data as WriteFreelyLoginResponse) : null;

    if (!res.ok || !parsed?.data?.access_token) {
      throw new FediverseOAuthError(
        parsed?.error_msg || `Usuário ou senha inválidos em ${host}.`,
        formatHttpErrorDetail(`POST ${loginUrl}`, res.status, res.rawText, parsed),
        res.status
      );
    }

    const token = parsed.data.access_token;
    const finalUsername = parsed.data.user?.username || alias;
    let collections: WriteFreelyCollection[] = [];

    try {
      const colRes = await nativeCorsHttpRequest({
        url: `${instanceOrigin}/api/me/collections`,
        method: 'GET',
        headers: {
          Authorization: `Token ${token}`,
        },
        timeoutMs: 8000,
        preferProxy: true,
      });
      if (colRes.ok && colRes.data && typeof colRes.data === 'object') {
        const colJson = colRes.data as {
          data?: Array<{ alias: string; title?: string; url?: string }>;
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

    return {
      instanceOrigin,
      accessToken: token,
      account: {
        username: finalUsername,
        displayName: collections[0]?.title || finalUsername,
        host,
        url: collections[0]?.url || `${instanceOrigin}/${finalUsername}`,
      },
      collections,
      connectedAt: Date.now(),
    };
  } catch (directErr) {
    if (directErr instanceof FediverseOAuthError) {
      throw directErr;
    }

    const errMsg = directErr instanceof Error ? directErr.message : String(directErr);
    throw new FediverseOAuthError(
      `Não foi possível conectar à conta de artigos em ${host}.`,
      `POST ${loginUrl} → Erro de rede/CORS: ${truncateTechText(errMsg)}`
    );
  }
}

export async function fetchWriteFreelyPosts(
  session: WriteFreelySession,
  timeoutMs = 8000
): Promise<WriteFreelyArticle[]> {
  const res = await nativeCorsHttpRequest({
    url: `${session.instanceOrigin}/api/me/posts`,
    method: 'GET',
    headers: {
      Authorization: `Token ${session.accessToken}`,
    },
    timeoutMs,
    preferProxy: true,
  });

  if (!res.ok) {
    throw new FediverseApiError(
      friendlyStatusError(res.status, session.instanceOrigin),
      res.status,
      res.status === 0
    );
  }

  const data = (res.data || {}) as {
    data?: Array<{
      id: string;
      slug?: string;
      title?: string;
      body?: string;
      created?: string;
      collection?: { alias?: string; url?: string };
    }>;
  };

  const list = Array.isArray(data?.data) ? data.data : [];
  return list.map((item) => {
    const body = item.body || '';
    const firstLine = body.split('\n').find((l) => l.trim()) || 'Artigo sem título';
    const title = item.title?.trim() || firstLine.replace(/^#+\s*/, '').slice(0, 90);
    const colAlias = item.collection?.alias || session.collections[0]?.alias;
    const url =
      colAlias && item.slug
        ? `${session.instanceOrigin}/${colAlias}/${item.slug}`
        : `${session.instanceOrigin}/${item.id}`;
    return {
      id: String(item.id),
      slug: item.slug,
      title,
      body,
      created: item.created || new Date().toISOString(),
      collection: colAlias,
      url,
      authorName: session.account.displayName || session.account.username,
      authorHandle: `${session.account.username}@${session.account.host}`,
      instanceOrigin: session.instanceOrigin,
    };
  });
}

/**
 * Fetches paginated public WriteFreely articles (Read.write.as Reader API) plus the user's
 * own WriteFreely posts on page 1 when connected. Returns `rawCount` from the API payload
 * before language filtering so the page cursor always advances cleanly.
 */
export async function fetchPublicWriteFreelyArticlesPage(
  session: WriteFreelySession | null,
  page = 1,
  timeoutMs = 6000,
  signal?: AbortSignal
): Promise<{ rawCount: number; articles: WriteFreelyArticle[] }> {
  const safePage = Math.max(1, Math.floor(page));
  const collected: WriteFreelyArticle[] = [];
  let rawCount = 0;

  if (session && safePage === 1) {
    try {
      const own = await fetchWriteFreelyPosts(session, Math.min(timeoutMs, 4500));
      collected.push(...own);
    } catch {
      // Non-blocking
    }
  }

  type RawWfItem = {
    id?: string;
    slug?: string;
    title?: string;
    body?: string;
    created?: string;
    author?: string;
    collection?: { alias?: string; title?: string; url?: string };
    url?: string;
  };

  const endpoints: string[] = [
    `https://read.write.as/api/posts?page=${safePage}`,
    `https://write.as/api/read?p=${safePage}`,
  ];
  if (session?.instanceOrigin && !/write\.as$/i.test(session.instanceOrigin)) {
    endpoints.unshift(`${session.instanceOrigin.replace(/\/+$/, '')}/api/read?p=${safePage}`);
  }

  for (const endpointUrl of endpoints) {
    if (signal?.aborted) break;
    try {
      const res = await nativeCorsHttpRequest({
        url: endpointUrl,
        method: 'GET',
        timeoutMs,
        signal,
        preferProxy: true,
      });
      if (!res.ok || !res.data || typeof res.data !== 'object') {
        continue;
      }
      const data = res.data as {
        data?: RawWfItem[] | { posts?: RawWfItem[] };
        posts?: RawWfItem[];
      };

      const list: RawWfItem[] = Array.isArray(data?.data)
        ? data.data
        : Array.isArray(data?.posts)
          ? data.posts
          : Array.isArray((data?.data as { posts?: RawWfItem[] } | undefined)?.posts)
            ? ((data?.data as { posts?: RawWfItem[] }).posts as RawWfItem[])
            : [];

      if (list.length === 0) continue;
      rawCount = Math.max(rawCount, list.length);

      for (const item of list) {
        const body = String(item.body || '').trim();
        if (!body) continue;
        const firstLine = body.split('\n').find((l) => l.trim()) || 'Artigo';
        const title =
          String(item.title || '').trim() || firstLine.replace(/^#+\s*/, '').slice(0, 96);
        const colAlias = item.collection?.alias || '';
        const authorName =
          item.collection?.title || item.author || colAlias || 'Write.as';
        const url =
          item.url ||
          (item.collection?.url && item.slug
            ? `${item.collection.url.replace(/\/+$/, '')}/${item.slug}`
            : item.id
              ? `https://write.as/${item.id}`
              : undefined);
        let articleOrigin = 'https://write.as';
        if (url) {
          try {
            articleOrigin = new URL(url).origin;
          } catch {
            // Keep default
          }
        }
        const host = getHostFromOrigin(articleOrigin);
        const handleUser = (colAlias || item.author || 'writer')
          .toLowerCase()
          .replace(/[^a-z0-9._-]/g, '');

        collected.push({
          id: String(item.id || `${safePage}-${collected.length}`),
          slug: item.slug,
          title,
          body,
          created: item.created || new Date().toISOString(),
          collection: colAlias || undefined,
          url,
          authorName,
          authorHandle: `${handleUser || 'writer'}@${host}`,
          instanceOrigin: articleOrigin,
        });
      }

      if (rawCount > 0) {
        break;
      }
    } catch {
      // Try next public WriteFreely reader endpoint without stalling other networks
    }
  }

  return { rawCount: Math.max(rawCount, collected.length), articles: collected };
}

export async function publishWriteFreelyArticle(
  session: WriteFreelySession,
  payload: {
    title: string;
    body: string;
    collectionAlias?: string;
  }
): Promise<WriteFreelyArticle> {
  const alias = payload.collectionAlias || session.collections[0]?.alias;
  const path = alias
    ? `/api/collections/${encodeURIComponent(alias)}/posts`
    : '/api/posts';

  const res = await nativeCorsHttpRequest({
    url: `${session.instanceOrigin}${path}`,
    method: 'POST',
    headers: {
      Authorization: `Token ${session.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: {
      title: payload.title.trim(),
      body: payload.body.trim(),
    },
    timeoutMs: 15000,
    preferProxy: true,
  });

  if (!res.ok) {
    const errMsg =
      (res.data && typeof res.data === 'object'
        ? (res.data as { error_msg?: string; error?: string }).error_msg ||
          (res.data as { error?: string }).error
        : undefined) || friendlyStatusError(res.status, session.instanceOrigin);
    throw new FediverseApiError(errMsg, res.status, res.status === 0);
  }

  const data = (res.data || {}) as {
    data?: {
      id: string;
      slug?: string;
      title?: string;
      body?: string;
      created?: string;
    };
  };

  const created = data?.data;
  const id = String(created?.id || `wf-${Date.now()}`);
  const slug = created?.slug;
  const url =
    alias && slug
      ? `${session.instanceOrigin}/${alias}/${slug}`
      : `${session.instanceOrigin}/${id}`;

  return {
    id,
    slug,
    title: created?.title || payload.title.trim(),
    body: created?.body || payload.body.trim(),
    created: created?.created || new Date().toISOString(),
    collection: alias,
    url,
    authorName: session.account.displayName || session.account.username,
    authorHandle: `${session.account.username}@${session.account.host}`,
    instanceOrigin: session.instanceOrigin,
  };
}

// =========================================================================
// UNIFIED TIMELINE MERGER & DEDUPLICATOR (Notes + Articles + Photos)
// =========================================================================

function canonicalPostKey(status: MastodonStatus): string {
  const target = status.reblog || status;
  const raw = (target.uri || target.url || target.id || '').trim().toLowerCase();
  return raw.replace(/\/+$/, '');
}

function stripHtmlForDetection(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

function detectFederatedArticle(status: MastodonStatus): {
  isArticle: boolean;
  title?: string;
  excerpt?: string;
  fullBody?: string;
} {
  const html = status.content || '';
  const headingMatch = html.match(/<h[1-3][^>]*>(.*?)<\/h[1-3]>/i);
  const plain = stripHtmlForDetection(html);
  const paragraphs = plain
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  // Detect federated WriteFreely / Plume / WordPress / long-form posts
  if (headingMatch) {
    const title = stripHtmlForDetection(headingMatch[1]).slice(0, 120);
    const bodyWithoutHeading = stripHtmlForDetection(html.replace(headingMatch[0], '')).trim();
    return {
      isArticle: true,
      title,
      excerpt: bodyWithoutHeading.slice(0, 220),
      fullBody: bodyWithoutHeading || plain,
    };
  }

  if (plain.length >= 460 && paragraphs.length >= 2) {
    const first = paragraphs[0];
    const looksLikeTitle = first.length >= 8 && first.length <= 100 && !first.endsWith(',');
    return {
      isArticle: true,
      title: looksLikeTitle ? first : `${first.slice(0, 72)}…`,
      excerpt: (looksLikeTitle ? paragraphs.slice(1).join('\n\n') : plain).slice(0, 220),
      fullBody: plain,
    };
  }

  return { isArticle: false };
}

export function mergeAndDeduplicateTimelines(
  mastodonStatuses: MastodonStatus[],
  pixelfedStatuses: MastodonStatus[],
  mastodonOrigin: string,
  pixelfedOrigin?: string,
  writeFreelyArticles: WriteFreelyArticle[] = [],
  peertubeVideos: PeerTubeVideo[] = []
): UnifiedMuralPost[] {
  const map = new Map<string, UnifiedMuralPost>();

  // 1. WriteFreely articles
  for (const art of writeFreelyArticles) {
    const key = (art.url || `${art.instanceOrigin}/wf/${art.id}`).toLowerCase().replace(/\/+$/, '');
    const syntheticStatus: MastodonStatus = {
      id: `wf-${art.id}`,
      uri: key,
      url: art.url,
      created_at: art.created,
      content: `<p>${art.body.replace(/</g, '&lt;').replace(/\n/g, '<br/>')}</p>`,
      visibility: 'public',
      replies_count: 0,
      reblogs_count: 0,
      favourites_count: 0,
      account: {
        id: `wf-author-${art.authorHandle}`,
        username: art.authorHandle.split('@')[0] || art.authorName,
        acct: art.authorHandle,
        display_name: art.authorName,
        avatar: '',
        note: '',
        url: art.instanceOrigin,
        followers_count: 0,
        following_count: 0,
        statuses_count: 0,
      },
      media_attachments: [],
    };

    map.set(key, {
      dedupeKey: key,
      kind: 'article',
      source: 'writefreely',
      instanceOrigin: art.instanceOrigin,
      status: syntheticStatus,
      displayStatus: syntheticStatus,
      rebloggedBy: null,
      createdAtMs: new Date(art.created).getTime() || 0,
      hasPhoto: false,
      articleTitle: art.title,
      articleExcerpt: art.body.slice(0, 240),
      articleFullBody: art.body,
      articleUrl: art.url,
    });
  }

  // 1b. PeerTube subscribed videos
  for (const vid of peertubeVideos) {
    const key = (vid.url || `${vid.instanceOrigin}/w/${vid.shortUUID || vid.uuid}`)
      .toLowerCase()
      .replace(/\/+$/, '');
    if (!key || map.has(key)) continue;
    const channelHost = vid.channel?.host || getHostFromOrigin(vid.instanceOrigin);
    const channelName = vid.channel?.name || vid.account?.name || 'canal';
    const channelDisplay = vid.channel?.displayName || vid.account?.displayName || channelName;
    const avatarPath = vid.channel?.avatars?.[0]?.path || vid.channel?.avatar?.path || '';
    const avatarUrl = avatarPath ? resolvePeerTubeAsset(vid.instanceOrigin, avatarPath) : '';
    const syntheticStatus: MastodonStatus = {
      id: `pt-${vid.uuid || vid.id}`,
      uri: key,
      url: vid.url || `${vid.instanceOrigin}/w/${vid.shortUUID || vid.uuid}`,
      created_at: normalizeIsoDate(vid.publishedAt),
      content: vid.description ? `<p>${vid.description.replace(/</g, '&lt;')}</p>` : '',
      visibility: 'public',
      replies_count: 0,
      reblogs_count: 0,
      favourites_count: Number(vid.likes || 0),
      account: {
        id: `pt-ch-${vid.channel?.id || channelName}`,
        username: channelName,
        acct: `${channelName}@${channelHost}`,
        display_name: channelDisplay,
        avatar: avatarUrl,
        note: '',
        url: vid.channel?.url || `https://${channelHost}/c/${channelName}`,
        followers_count: 0,
        following_count: 0,
        statuses_count: 0,
      },
      media_attachments: [],
    };

    map.set(key, {
      dedupeKey: key,
      kind: 'video',
      source: 'peertube',
      instanceOrigin: vid.instanceOrigin,
      status: syntheticStatus,
      displayStatus: syntheticStatus,
      rebloggedBy: null,
      createdAtMs: new Date(syntheticStatus.created_at).getTime() || 0,
      hasPhoto: false,
      video: vid,
    });
  }

  // 2. Pixelfed photos first so cross-federated photos keep rich photo layout
  if (pixelfedOrigin) {
    for (const status of pixelfedStatuses) {
      const displayStatus = status.reblog || status;
      const key = canonicalPostKey(status);
      if (!key || map.has(key)) continue;
      const images = (displayStatus.media_attachments || []).filter(
        (m) => m.type === 'image' || m.type === 'gifv' || m.type === 'video'
      );
      map.set(key, {
        dedupeKey: key,
        kind: images.length > 0 ? 'photo' : 'note',
        source: 'pixelfed',
        instanceOrigin: pixelfedOrigin,
        status,
        displayStatus,
        rebloggedBy: status.reblog ? status.account : null,
        createdAtMs: new Date(status.created_at).getTime() || 0,
        hasPhoto: images.length > 0,
      });
    }
  }

  // 3. Mastodon statuses (Notes, Photos, or Federated Long-form Articles)
  for (const status of mastodonStatuses) {
    const displayStatus = status.reblog || status;
    const key = canonicalPostKey(status);
    if (!key || map.has(key)) continue;

    const images = (displayStatus.media_attachments || []).filter(
      (m) => m.type === 'image' || m.type === 'gifv'
    );
    const hasPhoto = images.length > 0;
    const articleInfo = !hasPhoto ? detectFederatedArticle(displayStatus) : { isArticle: false };

    map.set(key, {
      dedupeKey: key,
      kind: hasPhoto ? 'photo' : articleInfo.isArticle ? 'article' : 'note',
      source: 'mastodon',
      instanceOrigin: mastodonOrigin,
      status,
      displayStatus,
      rebloggedBy: status.reblog ? status.account : null,
      createdAtMs: new Date(status.created_at).getTime() || 0,
      hasPhoto,
      articleTitle: articleInfo.title,
      articleExcerpt: articleInfo.excerpt,
      articleFullBody: articleInfo.fullBody,
      articleUrl: displayStatus.url || undefined,
    });
  }

  return Array.from(map.values()).sort((a, b) => b.createdAtMs - a.createdAtMs);
}

// =========================================================================
// PEERTUBE API (Videos, Categories, Shorts, Upload, History, My Videos)
// =========================================================================

/**
 * Resolves any PeerTube thumbnail, preview, or avatar URL/path against an instance host or origin.
 * Relative paths (starting with `/`) are automatically prefixed with `https://${cleanHost}`.
 */
export function resolvePeerTubeMediaUrl(
  pathOrUrl: string | null | undefined,
  instanceHost: string
): string {
  if (!pathOrUrl) return '';
  const trimmed = pathOrUrl.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('https://')) {
    return trimmed;
  }
  if (trimmed.startsWith('http://')) {
    return trimmed.replace(/^http:\/\//i, 'https://');
  }
  if (trimmed.startsWith('//')) {
    return `https:${trimmed}`;
  }
  const cleanHost = (instanceHost || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
  if (!cleanHost) return '';
  return `https://${cleanHost}${trimmed.startsWith('/') ? '' : '/'}${trimmed}`;
}

export function resolvePeerTubeAsset(
  instanceOrigin: string,
  pathOrUrl?: string | null
): string {
  return resolvePeerTubeMediaUrl(pathOrUrl, instanceOrigin);
}

export function resolvePeerTubeVideoOrigin(
  video: Partial<Pick<PeerTubeVideo, 'instanceOrigin' | 'account' | 'channel' | 'url'>>,
  fallbackOrigin?: string
): string {
  const tryHost = (rawHost?: string | null): string => {
    if (!rawHost) return '';
    const cleaned = rawHost.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase();
    if (
      !cleaned ||
      !cleaned.includes('.') ||
      cleaned.endsWith('.onion') ||
      cleaned.endsWith('.local') ||
      cleaned.startsWith('localhost') ||
      cleaned.startsWith('127.') ||
      /\s/.test(cleaned)
    ) {
      return '';
    }
    try {
      const parsed = new URL(`https://${cleaned}`);
      return parsed.protocol === 'https:' ? parsed.origin : '';
    } catch {
      return '';
    }
  };

  // Always prefer the video's true original host (account.host -> channel.host -> video.url -> fallback)
  const fromAccount = tryHost(video.account?.host);
  if (fromAccount) return fromAccount;

  const fromChannel = tryHost(video.channel?.host);
  if (fromChannel) return fromChannel;

  if (video.url) {
    try {
      const parsed = new URL(video.url);
      if (parsed.protocol === 'https:') {
        const valid = tryHost(parsed.host);
        if (valid) return valid;
      }
    } catch {
      // Ignore invalid url
    }
  }

  return tryHost(video.instanceOrigin) || tryHost(fallbackOrigin) || '';
}

/**
 * Normalizes a PeerTube video returned from any listing/search instance so that:
 * - Thumbnails & avatars stay resolved against the responsive listing server if relative
 * - `instanceOrigin` ALWAYS points to the video's true original host (`video.account.host`)
 */
export function normalizePeerTubeVideo(
  raw: PeerTubeVideo,
  listingOrigin: string
): PeerTubeVideo {
  const trueOrigin = resolvePeerTubeVideoOrigin(raw, listingOrigin) || listingOrigin;
  const resolvedPreview =
    raw.previewUrl ||
    (raw.previewPath ? resolvePeerTubeAsset(listingOrigin, raw.previewPath) : '');
  const resolvedThumb =
    raw.thumbnailUrl ||
    (raw.thumbnailPath ? resolvePeerTubeAsset(listingOrigin, raw.thumbnailPath) : '');

  const channelAvatarPath = raw.channel?.avatars?.[0]?.path || raw.channel?.avatar?.path;
  const resolvedAvatar = channelAvatarPath
    ? resolvePeerTubeAsset(listingOrigin, channelAvatarPath)
    : '';

  return {
    ...raw,
    nsfw: Boolean(raw.nsfw),
    instanceOrigin: trueOrigin,
    previewUrl: resolvedPreview || raw.previewUrl,
    thumbnailUrl: resolvedThumb || raw.thumbnailUrl,
    channel: raw.channel
      ? {
          ...raw.channel,
          avatar: resolvedAvatar ? { path: resolvedAvatar } : raw.channel.avatar,
          avatars: resolvedAvatar
            ? [{ path: resolvedAvatar }, ...(raw.channel.avatars || []).slice(1)]
            : raw.channel.avatars,
        }
      : raw.channel,
  };
}

/**
 * Builds an ordered, deduplicated list of absolute `https://` thumbnail/preview candidate URLs
 * for any PeerTube video, strictly prioritizing direct origin-instance URLs
 * (`https://${videoHost}${thumbnailPath}` / `${previewPath}`) BEFORE any
 * `sepiasearch.org/images-proxy` URL (which frequently returns HTTP 403).
 */
export function getVideoThumbnailCandidates(
  video:
    | Partial<
        Pick<
          PeerTubeVideo,
          | 'instanceOrigin'
          | 'thumbnailUrl'
          | 'thumbnailPath'
          | 'previewUrl'
          | 'previewPath'
          | 'account'
          | 'channel'
          | 'url'
        >
      >
    | null
    | undefined,
  instanceOrigin?: string
): string[] {
  if (!video) return [];
  const urls: string[] = [];
  const seen = new Set<string>();

  const toHttpsAbsolute = (raw?: string | null): string => {
    if (!raw || typeof raw !== 'string') return '';
    const trimmed = raw.trim();
    if (!trimmed) return '';
    if (/^https:\/\//i.test(trimmed)) return trimmed;
    if (/^http:\/\//i.test(trimmed)) return trimmed.replace(/^http:\/\//i, 'https://');
    if (trimmed.startsWith('//')) return `https:${trimmed}`;
    return '';
  };

  const isSepiaProxyUrl = (url: string): boolean => {
    const lower = url.toLowerCase();
    return lower.includes('sepiasearch.org/images-proxy') || lower.includes('/images-proxy/');
  };

  const toHttpsOrigin = (raw?: string | null): string => {
    if (!raw || typeof raw !== 'string') return '';
    const host = raw
      .trim()
      .replace(/^https?:\/\//i, '')
      .replace(/\/.*$/, '')
      .replace(/\/+$/, '')
      .toLowerCase();
    if (!host || !host.includes('.') || host === 'sepiasearch.org' || host.endsWith('.sepiasearch.org')) {
      return '';
    }
    return `https://${host}`;
  };

  const toRelativePath = (raw?: string | null): string => {
    if (!raw || typeof raw !== 'string') return '';
    const trimmed = raw.trim();
    if (!trimmed || /^https?:\/\//i.test(trimmed)) return '';
    return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  };

  const push = (url: string) => {
    if (!url || !url.startsWith('https://')) return;
    if (seen.has(url)) return;
    seen.add(url);
    urls.push(url);
  };

  const originList: string[] = [];
  const addOrigin = (raw?: string | null) => {
    const o = toHttpsOrigin(raw);
    if (o && !originList.includes(o)) originList.push(o);
  };

  // True video origin hosts first (`account.host`, `channel.host`, `video.url` origin, `video.instanceOrigin`, listing `instanceOrigin`)
  addOrigin(video.account?.host);
  addOrigin(video.channel?.host);
  if (video.url) {
    try {
      const parsed = new URL(video.url);
      addOrigin(parsed.host);
    } catch {
      // Ignore malformed video.url
    }
  }
  addOrigin(video.instanceOrigin);
  addOrigin(instanceOrigin);

  const thumbPath = toRelativePath(video.thumbnailPath);
  const previewPath = toRelativePath(video.previewPath);
  const rawThumbUrl =
    video.thumbnailUrl && /^https?:\/\//i.test(video.thumbnailUrl.trim())
      ? toHttpsAbsolute(video.thumbnailUrl)
      : '';
  const rawPreviewUrl =
    video.previewUrl && /^https?:\/\//i.test(video.previewUrl.trim())
      ? toHttpsAbsolute(video.previewUrl)
      : '';

  // 1. Direct instance-origin thumbnailPath URLs (always before any sepiasearch.org proxy)
  if (thumbPath) {
    for (const origin of originList) {
      push(`${origin}${thumbPath}`);
    }
  }
  // 2. Direct non-proxy thumbnailUrl
  if (rawThumbUrl && !isSepiaProxyUrl(rawThumbUrl)) {
    push(rawThumbUrl);
  }
  // 3. Direct instance-origin previewPath URLs (always before any sepiasearch.org proxy)
  if (previewPath) {
    for (const origin of originList) {
      push(`${origin}${previewPath}`);
    }
  }
  // 4. Direct non-proxy previewUrl
  if (rawPreviewUrl && !isSepiaProxyUrl(rawPreviewUrl)) {
    push(rawPreviewUrl);
  }
  // 5. Fallback to SepiaSearch proxy URLs only if direct instance URLs fail
  if (rawThumbUrl && isSepiaProxyUrl(rawThumbUrl)) {
    push(rawThumbUrl);
  }
  if (rawPreviewUrl && isSepiaProxyUrl(rawPreviewUrl)) {
    push(rawPreviewUrl);
  }

  return urls;
}

export function resolvePeerTubeVideoThumbnail(
  video: Pick<
    PeerTubeVideo,
    | 'instanceOrigin'
    | 'thumbnailUrl'
    | 'previewUrl'
    | 'thumbnailPath'
    | 'previewPath'
    | 'channel'
    | 'url'
  > & { account?: PeerTubeVideo['account'] }
): string {
  return getVideoThumbnailCandidates(video, video.instanceOrigin)[0] || '';
}

/**
 * Builds the official PeerTube instance iframe embed URL using the video's true original host:
 * https://<video.account.host>/videos/embed/<uuid>
 * Validated strictly to prevent untrusted origins or path traversal.
 */
export function buildSafePeerTubeEmbedUrl(
  video: Pick<PeerTubeVideo, 'instanceOrigin' | 'uuid' | 'embedPath' | 'account' | 'channel' | 'url'>,
  options?: {
    autoplay?: boolean;
    muted?: boolean;
    loop?: boolean;
    controls?: boolean;
  }
): string {
  const safeOrigin = resolvePeerTubeVideoOrigin(video, video.instanceOrigin);
  if (!safeOrigin || !video.uuid) return '';

  const basePath =
    video.embedPath && /^\/videos\/embed\/[a-zA-Z0-9_-]+$/.test(video.embedPath)
      ? video.embedPath
      : `/videos/embed/${encodeURIComponent(video.uuid)}`;

  const params = new URLSearchParams({
    autoplay: options?.autoplay === false ? '0' : '1',
    muted: options?.muted ? '1' : '0',
    warningTitle: '0',
    peertubeLink: '0',
    api: '1',
  });
  if (options?.loop) params.set('loop', '1');
  if (options?.controls === false) params.set('controls', '0');

  return `${safeOrigin}${basePath}?${params.toString()}`;
}

const PEERTUBE_REQUEST_TIMEOUT_MS = 3500;
const RANDOM_PEERTUBE_START_OFFSETS = [0, 20, 40, 60] as const;

function pickRandomPeerTubeStart(): number {
  return RANDOM_PEERTUBE_START_OFFSETS[
    Math.floor(Math.random() * RANDOM_PEERTUBE_START_OFFSETS.length)
  ];
}

const RELIABLE_PEERTUBE_HOME_INSTANCES = [
  'https://tilvids.com',
  'https://framatube.org',
  'https://peertube.tv',
  'https://makertube.net',
  'https://diode.zone',
  'https://clip.place',
];

const PUBLIC_PEERTUBE_FEDIVERSE_INSTANCES = [
  'https://clip.place',
  'https://tilvids.com',
  'https://peertube.tv',
  'https://framatube.org',
  'https://makertube.net',
  'https://diode.zone',
];

const RELIABLE_PEERTUBE_HOST_SET = new Set(
  RELIABLE_PEERTUBE_HOME_INSTANCES.map((o) => getHostFromOrigin(o).toLowerCase())
);

const KNOWN_BLOCKED_OR_SLOW_PEERTUBE_HOSTS = new Set<string>([
  'video.ploud.fr',
  'peertube.cpy.re',
  'tube.tchncs.de',
  'video.lqdn.fr',
]);

const PEERTUBE_SLOW_HOST_TTL_MS = 10 * 60 * 1000;
const slowPeerTubeHostExpiry = new Map<string, number>();

function normalizePeerTubeHostKey(originOrHost: string): string {
  const raw = (originOrHost || '').trim().toLowerCase();
  if (!raw) return '';
  if (raw.startsWith('http://') || raw.startsWith('https://')) {
    return getHostFromOrigin(raw).toLowerCase();
  }
  return raw.replace(/\/+$/, '');
}

export function markPeerTubeHostSlow(
  originOrHost: string,
  ttlMs = PEERTUBE_SLOW_HOST_TTL_MS
): void {
  const host = normalizePeerTubeHostKey(originOrHost);
  if (!host) return;
  slowPeerTubeHostExpiry.set(host, Date.now() + ttlMs);
}

export function isPeerTubeHostSlow(originOrHost: string): boolean {
  const host = normalizePeerTubeHostKey(originOrHost);
  if (!host) return true;
  if (KNOWN_BLOCKED_OR_SLOW_PEERTUBE_HOSTS.has(host)) return true;
  const expiresAt = slowPeerTubeHostExpiry.get(host);
  if (expiresAt !== undefined) {
    if (Date.now() < expiresAt) return true;
    slowPeerTubeHostExpiry.delete(host);
  }
  return false;
}

const SEPIA_SEARCH_ORIGIN = 'https://sepiasearch.org';

/**
 * Returns the host (lowercase `hostname[:port]`) of the currently logged-in PeerTube account,
 * or `null` if no PeerTube account is connected.
 */
function getLoggedPeerTubeHost(): string | null {
  try {
    const pt = loadFediverseSessions().peertube;
    if (!pt?.instanceOrigin) return null;
    return new URL(pt.instanceOrigin).host.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Strictly checks whether a PeerTube `Authorization: Bearer <token>` header may be attached:
 * ONLY when `new URL(targetUrl).host === loggedPeerTubeHost`.
 * External PeerTube instances (SepiaSearch, federated hosts like peertube.org, spectra.video,
 * makertube.net, aitv.hulo.site, etc.) NEVER receive `Authorization`.
 */
function canSendPeerTubeAuth(targetUrl: string, token?: string): boolean {
  if (!token || !token.trim()) return false;
  const loggedHost = getLoggedPeerTubeHost();
  if (!loggedHost) return false;
  try {
    return new URL(targetUrl).host.toLowerCase() === loggedHost;
  } catch {
    return false;
  }
}

/**
 * Clean PeerTube public GET helper:
 * - Only attaches `Authorization: Bearer <token>` when `new URL(targetUrl).host === loggedPeerTubeHost`.
 * - For ANY other host, performs a completely CLEAN `fetch(url)` with NO `Authorization` and NO
 *   custom headers (avoiding CORS preflight OPTIONS and HTTP 401 errors).
 * - If an authenticated call to the user's own instance returns HTTP 401, automatically retries
 *   once WITHOUT `Authorization` (clean `fetch(url)`).
 */
async function peerTubePublicGetRequest<T>(
  instanceOrigin: string,
  path: string,
  options: { token?: string; timeoutMs?: number; signal?: AbortSignal } = {}
): Promise<ApiResult<T>> {
  const cleanOrigin = instanceOrigin.replace(/\/+$/, '');
  const targetUrl = `${cleanOrigin}${path}`;
  const externalSignal = options.signal;
  const timeoutMs = options.timeoutMs;

  if (externalSignal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const execute = async (attachAuth: boolean): Promise<ApiResult<T>> => {
    let timedOutDirect = false;
    const controller = timeoutMs || externalSignal ? new AbortController() : null;
    const onExternalAbort = () => controller?.abort();
    if (controller && externalSignal) {
      if (externalSignal.aborted) {
        controller.abort();
      } else {
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }
    const timer =
      controller && timeoutMs
        ? window.setTimeout(() => {
            timedOutDirect = true;
            controller.abort();
          }, timeoutMs)
        : null;

    let resp: Response;
    try {
      // Clean fetch(url) with ZERO custom headers for public/external PeerTube requests
      const init: RequestInit | undefined = attachAuth
        ? {
            headers: {
              Authorization: `Bearer ${options.token!.trim()}`,
            },
            signal: controller?.signal,
          }
        : controller
          ? { signal: controller.signal }
          : undefined;
      resp = await fetch(targetUrl, init);
    } catch (err) {
      if (externalSignal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      if (timedOutDirect) {
        throw new FediverseApiError(
          `Tempo esgotado ao conectar em ${getHostFromOrigin(cleanOrigin)}.`,
          0,
          true
        );
      }
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      throw new FediverseApiError(
        `Não foi possível conectar a ${getHostFromOrigin(cleanOrigin)}. Verifique sua conexão.`,
        0,
        true
      );
    } finally {
      if (timer !== null) window.clearTimeout(timer);
      if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
    }

    const linkHeader = resp.headers.get('link') || undefined;
    const text = await resp.text().catch(() => '');
    let json: unknown = null;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
    }

    if (!resp.ok) {
      const errObj = (json || {}) as { error?: string; detail?: string; error_msg?: string };
      throw new FediverseApiError(
        friendlyStatusError(
          resp.status,
          cleanOrigin,
          errObj.error || errObj.detail || errObj.error_msg
        ),
        resp.status,
        false
      );
    }

    return { data: json as T, linkHeader };
  };

  // NEVER send Authorization on public GET /api/v1/videos or GET /api/v1/search/videos
  // (including when the target host is the user's own PeerTube instance) to avoid 401 errors
  // on public listings, details, and comment threads.
  const isPublicVideoOrSearchPath = /^\/api\/v1\/(videos|search\/videos)(\/|\?|$)/i.test(path);
  if (isPublicVideoOrSearchPath) {
    return execute(false);
  }

  const shouldAuth = canSendPeerTubeAuth(targetUrl, options.token);
  if (!shouldAuth) {
    return execute(false);
  }

  try {
    return await execute(true);
  } catch (err) {
    if (
      !externalSignal?.aborted &&
      err instanceof FediverseApiError &&
      err.status === 401
    ) {
      // Automatic retry WITHOUT Authorization header if own instance rejects token with 401
      return execute(false);
    }
    throw err;
  }
}

const reachablePeerTubeHostCache = new Map<string, boolean>();

function markPeerTubeHostReachable(origin: string, ok: boolean): void {
  if (!origin) return;
  reachablePeerTubeHostCache.set(origin.replace(/\/+$/, '').toLowerCase(), ok);
}

async function isPeerTubeHostResponsive(origin: string): Promise<boolean> {
  const key = origin.replace(/\/+$/, '').toLowerCase();
  if (!key) return false;
  if (reachablePeerTubeHostCache.has(key)) {
    return Boolean(reachablePeerTubeHostCache.get(key));
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 2800);
  try {
    // Clean headerless GET to avoid CORS preflight
    const resp = await fetch(`${key}/api/v1/config`, {
      signal: controller.signal,
    });
    const ok = resp.ok;
    markPeerTubeHostReachable(key, ok);
    return ok;
  } catch {
    markPeerTubeHostReachable(key, false);
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

export function isPlayablePublicPeerTubeVideo(video: PeerTubeVideo): boolean {
  if (!video || !(video.uuid || video.shortUUID) || !video.name) return false;
  const anyVideo = video as PeerTubeVideo & {
    state?: { id?: number };
    blacklisted?: boolean;
    blocked?: boolean;
    nsfw?: boolean;
    isLive?: boolean;
    waitTranscoding?: boolean;
    liveSchedules?: unknown[];
  };
  // Never require video.files or streamingPlaylists in raw listing responses;
  // only exclude live/offline streams, private/blocked items, slow hosts, or explicitly empty stream metadata
  if (anyVideo.isLive === true) return false;
  if (Array.isArray(anyVideo.liveSchedules) && anyVideo.liveSchedules.length > 0) return false;
  if (anyVideo.blacklisted || anyVideo.blocked || anyVideo.nsfw === true) return false;
  if (video.privacy && typeof video.privacy.id === 'number' && video.privacy.id !== 1) {
    return false;
  }
  if (anyVideo.state && typeof anyVideo.state.id === 'number' && anyVideo.state.id !== 1) {
    return false;
  }
  if (typeof video.duration === 'number' && video.duration <= 0) {
    return false;
  }
  if (
    Array.isArray(video.files) &&
    Array.isArray(video.streamingPlaylists) &&
    video.files.length === 0 &&
    video.streamingPlaylists.length === 0
  ) {
    return false;
  }
  const trueOrigin = resolvePeerTubeVideoOrigin(video, video.instanceOrigin);
  if (!trueOrigin) return false;
  if (isPeerTubeHostSlow(trueOrigin)) return false;
  if (reachablePeerTubeHostCache.get(trueOrigin.replace(/\/+$/, '').toLowerCase()) === false) {
    return false;
  }
  return true;
}

async function filterGuaranteedPlayableVideos(videos: PeerTubeVideo[]): Promise<PeerTubeVideo[]> {
  const valid = videos.filter((v) => isPlayablePublicPeerTubeVideo(v));
  const unknownOrigins = Array.from(
    new Set(
      valid
        .map((v) => v.instanceOrigin.replace(/\/+$/, '').toLowerCase())
        .filter((o) => o && !reachablePeerTubeHostCache.has(o))
    )
  ).slice(0, 12);

  if (unknownOrigins.length > 0) {
    await Promise.allSettled(unknownOrigins.map((o) => isPeerTubeHostResponsive(o)));
  }

  return valid.filter((v) => {
    const key = v.instanceOrigin.replace(/\/+$/, '').toLowerCase();
    // Keep videos whose origin host is verified responsive
    return reachablePeerTubeHostCache.get(key) === true;
  });
}

export function isVerticalPeerTubeVideo(video: PeerTubeVideo): boolean {
  if (typeof video.aspectRatio === 'number' && video.aspectRatio > 0) {
    return video.aspectRatio < 1;
  }
  const allFiles = [
    ...(video.files || []),
    ...(video.streamingPlaylists?.[0]?.files || []),
  ];
  for (const f of allFiles) {
    if (typeof f.width === 'number' && typeof f.height === 'number' && f.width > 0 && f.height > 0) {
      return f.height > f.width;
    }
  }
  return false;
}

export function isShortTaggedPeerTubeVideo(video: PeerTubeVideo): boolean {
  const tags = Array.isArray(video.tags) ? video.tags.join(' ') : '';
  const hay = `${video.name || ''} ${video.description || ''} ${tags}`.toLowerCase();
  return /(#shorts?\b|#vertical\b|#reels?\b|\bshorts\b|\bvertical\b)/i.test(hay);
}

export function isHorizontalPeerTubeVideo(video: PeerTubeVideo): boolean {
  // Show videos normally in Home, hiding ONLY those confirmed vertical (aspectRatio < 1 or height > width)
  return !isVerticalPeerTubeVideo(video);
}

export function shufflePeerTubeVideos<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function getPeerTubeCreatorSignature(video: PeerTubeVideo): {
  channelKey: string;
  accountKey: string;
} {
  const origin = (video.instanceOrigin || '').toLowerCase();
  const chId = video.channel?.id !== undefined && video.channel?.id !== null ? String(video.channel.id) : '';
  const chHandle = `${(video.channel?.name || '').toLowerCase()}@${(video.channel?.host || origin).toLowerCase()}`;
  const accId = video.account?.id !== undefined && video.account?.id !== null ? String(video.account.id) : '';
  const accHandle = `${(video.account?.name || '').toLowerCase()}@${(video.account?.host || origin).toLowerCase()}`;
  return {
    channelKey: chId ? `${origin}:ch:${chId}` : `ch:${chHandle}`,
    accountKey: accId ? `${origin}:acc:${accId}` : `acc:${accHandle}`,
  };
}

function isSamePeerTubeCreator(a: PeerTubeVideo | null | undefined, b: PeerTubeVideo | null | undefined): boolean {
  if (!a || !b) return false;
  if (
    a.channel?.id !== undefined &&
    b.channel?.id !== undefined &&
    a.channel.id === b.channel.id &&
    (a.channel.host || a.instanceOrigin) === (b.channel.host || b.instanceOrigin)
  ) {
    return true;
  }
  if (
    a.account?.id !== undefined &&
    b.account?.id !== undefined &&
    a.account.id === b.account.id &&
    (a.account.host || a.instanceOrigin) === (b.account.host || b.instanceOrigin)
  ) {
    return true;
  }
  const sigA = getPeerTubeCreatorSignature(a);
  const sigB = getPeerTubeCreatorSignature(b);
  return sigA.channelKey === sigB.channelKey || sigA.accountKey === sigB.accountKey;
}

/**
 * Fisher-Yates shuffles videos and enforces that NO two consecutive videos belong
 * to the same channel (`video.channel.id`) or author (`video.account.id`),
 * preserving true randomness while moving same-channel collisions further down the queue.
 */
export function enforceNoConsecutiveChannel(
  items: PeerTubeVideo[],
  prevLastVideo?: PeerTubeVideo | null
): PeerTubeVideo[] {
  if (items.length <= 1) return [...items];

  const remaining = shufflePeerTubeVideos(items);
  const result: PeerTubeVideo[] = [];
  let lastPlaced: PeerTubeVideo | null = prevLastVideo || null;

  while (remaining.length > 0) {
    // Only prioritize a creator if it reaches the pigeonhole threshold (>= half of remaining),
    // preventing end-of-queue deadlocks without causing A-B-A-B ping-ponging.
    const counts = new Map<string, number>();
    let maxKey = '';
    let maxCount = 0;
    for (const v of remaining) {
      const k = getPeerTubeCreatorSignature(v).channelKey;
      const nextCount = (counts.get(k) || 0) + 1;
      counts.set(k, nextCount);
      if (nextCount > maxCount) {
        maxCount = nextCount;
        maxKey = k;
      }
    }

    const mustSpreadKey =
      maxCount >= Math.ceil(remaining.length / 2) && maxCount > 1 ? maxKey : '';

    let chosenIdx = -1;
    if (mustSpreadKey) {
      for (let i = 0; i < remaining.length; i += 1) {
        const candidate = remaining[i];
        if (
          getPeerTubeCreatorSignature(candidate).channelKey === mustSpreadKey &&
          !isSamePeerTubeCreator(lastPlaced, candidate)
        ) {
          chosenIdx = i;
          break;
        }
      }
    }

    const lastOrigin = (lastPlaced?.instanceOrigin || '').toLowerCase();

    if (chosenIdx === -1) {
      // Soft preference: among shuffled non-colliding creators, prefer a different instance/host
      // than `lastPlaced` so long streaks from the same server don't cluster together.
      if (lastOrigin) {
        for (let i = 0; i < remaining.length; i += 1) {
          const candidate = remaining[i];
          if (
            !isSamePeerTubeCreator(lastPlaced, candidate) &&
            (candidate.instanceOrigin || '').toLowerCase() !== lastOrigin
          ) {
            chosenIdx = i;
            break;
          }
        }
      }
      if (chosenIdx === -1) {
        for (let i = 0; i < remaining.length; i += 1) {
          if (!isSamePeerTubeCreator(lastPlaced, remaining[i])) {
            chosenIdx = i;
            break;
          }
        }
      }
    }

    if (chosenIdx !== -1) {
      const [chosen] = remaining.splice(chosenIdx, 1);
      result.push(chosen);
      lastPlaced = chosen;
      continue;
    }

    // Fallback: move the colliding video into an earlier valid slot between two different channels
    const [stuck] = remaining.splice(0, 1);
    let inserted = false;
    for (let pos = 0; pos < result.length; pos += 1) {
      const before = pos === 0 ? prevLastVideo || null : result[pos - 1];
      const after = result[pos];
      if (!isSamePeerTubeCreator(before, stuck) && !isSamePeerTubeCreator(after, stuck)) {
        result.splice(pos, 0, stuck);
        inserted = true;
        break;
      }
    }
    if (!inserted) {
      result.push(stuck);
      lastPlaced = stuck;
    }
  }

  return result;
}

function normalizeSafeMediaUrl(instanceOrigin: string, raw?: string): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const resolved = trimmed.startsWith('http://') || trimmed.startsWith('https://')
      ? new URL(trimmed)
      : trimmed.startsWith('/')
        ? new URL(`${instanceOrigin.replace(/\/+$/, '')}${trimmed}`)
        : null;
    if (!resolved) return null;
    if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') return null;
    if (resolved.pathname.toLowerCase().endsWith('.torrent')) return null;
    return resolved.toString();
  } catch {
    return null;
  }
}

function isDirectMp4Url(url: string): boolean {
  try {
    const parsed = new URL(url);
    const pathname = parsed.pathname.toLowerCase();
    if (pathname.endsWith('.m3u8') || pathname.endsWith('.torrent')) return false;
    return pathname.endsWith('.mp4');
  } catch {
    const lower = url.toLowerCase().split(/[?#]/)[0] || '';
    if (lower.endsWith('.m3u8') || lower.endsWith('.torrent')) return false;
    return lower.endsWith('.mp4');
  }
}

function pickMobileFriendlyMp4(
  candidates: Array<{ url: string; res: number }>,
  requireStrictMp4Extension = false
): string | null {
  const mp4Candidates = candidates.filter((c) => isDirectMp4Url(c.url));
  const nonHlsCandidates = candidates.filter((c) => {
    const lower = c.url.toLowerCase();
    return !lower.includes('.m3u8') && !lower.endsWith('.torrent');
  });

  const pool =
    mp4Candidates.length > 0
      ? mp4Candidates
      : requireStrictMp4Extension
      ? []
      : nonHlsCandidates;

  if (pool.length === 0) return null;

  // Priority:
  // 1. Mobile-friendly resolutions between 480p and 720p (480p -> ... -> 720p)
  // 2. Smallest available positive resolution (e.g. 240p, 360p, 1080p...)
  // 3. Unknown resolution (0) last
  const inPreferredBand = (res: number) => res >= 480 && res <= 720;

  const ranked = [...pool].sort((a, b) => {
    const aPref = inPreferredBand(a.res);
    const bPref = inPreferredBand(b.res);
    if (aPref !== bPref) return aPref ? -1 : 1;
    const aRes = a.res > 0 ? a.res : 99999;
    const bRes = b.res > 0 ? b.res : 99999;
    return aRes - bRes;
  });

  return ranked[0]?.url || null;
}

export interface PeerTubeResolvedStream {
  url: string;
  kind: 'mp4' | 'hls';
  mp4Url: string | null;
  hlsUrl: string | null;
  fallbackFileUrl: string | null;
  host: string;
}

/**
 * Extracts playable stream URLs from PeerTube video details (`GET /api/v1/videos/:uuid`):
 * 1. PRIORITY 1 — Progressive MP4 (`data.files` with valid `fileUrl`, 480p–720p preferred, else smallest).
 * 2. PRIORITY 2 — HLS (`data.streamingPlaylists[0].playlistUrl` `.m3u8`).
 * 3. PRIORITY 3 — Fallback (`data.streamingPlaylists[0].files[0].fileUrl`).
 */
export function extractPeerTubeDirectStream(video: PeerTubeVideo): {
  mp4Url: string | null;
  hlsUrl: string | null;
  fallbackFileUrl: string | null;
  bestStream: PeerTubeResolvedStream | null;
} {
  const origin = video.instanceOrigin || resolvePeerTubeVideoOrigin(video, video.instanceOrigin);

  // Exclude ONLY explicitly audio-only tracks (`resolution.id === 0` or audio file extensions)
  const extractVideoCandidates = (
    list?: Array<{
      fileUrl?: string;
      fileDownloadUrl?: string;
      height?: number;
      resolution?: { id: number; label: string };
    }>
  ) =>
    (list || [])
      .filter((f) => {
        const rawUrl = f?.fileUrl || f?.fileDownloadUrl;
        if (!f || !rawUrl) return false;
        if (/\.(mp3|m4a|ogg|opus|wav)(\?|#|$)/i.test(rawUrl)) return false;
        if (f.resolution && typeof f.resolution.id === 'number' && f.resolution.id === 0) {
          return false;
        }
        return true;
      })
      .map((f) => ({
        url: normalizeSafeMediaUrl(origin, f.fileUrl || f.fileDownloadUrl),
        res: Number(f.resolution?.id ?? f.height ?? 0),
      }))
      .filter((item): item is { url: string; res: number } => Boolean(item.url));

  // PRIORITY 1: Progressive video MP4 (`detail.files` with resolution.id > 0) — prefer 480p..720p, else smallest
  const progressiveFiles = extractVideoCandidates(video.files);
  const mp4Url = pickMobileFriendlyMp4(progressiveFiles, true) || pickMobileFriendlyMp4(progressiveFiles, false);

  // PRIORITY 2: HLS playlist (`streamingPlaylists[].playlistUrl`) via hls.js
  // Prefer playlists that contain video tracks (skip playlists whose files are explicitly all audio-only)
  const playlists = Array.isArray(video.streamingPlaylists) ? video.streamingPlaylists : [];
  let hlsUrl: string | null = null;
  for (const pl of playlists) {
    const plFiles = Array.isArray(pl?.files) ? pl.files : [];
    const isExplicitlyAudioOnlyPlaylist =
      plFiles.length > 0 &&
      plFiles.every((f) => {
        const resId = Number(f?.resolution?.id ?? 0);
        return !Number.isFinite(resId) || resId <= 0;
      });
    if (isExplicitlyAudioOnlyPlaylist) continue;
    const candidate = normalizeSafeMediaUrl(origin, pl?.playlistUrl);
    if (candidate) {
      hlsUrl = candidate;
      break;
    }
  }

  // PRIORITY 3: Fallback video file from `streamingPlaylists[0].files` (strictly resolution.id > 0)
  const firstPlaylistFiles = extractVideoCandidates(playlists[0]?.files);
  const fallbackFileUrl =
    pickMobileFriendlyMp4(firstPlaylistFiles, true) ||
    pickMobileFriendlyMp4(firstPlaylistFiles, false) ||
    null;

  let bestStream: PeerTubeResolvedStream | null = null;
  if (mp4Url) {
    bestStream = {
      url: mp4Url,
      kind: 'mp4',
      mp4Url,
      hlsUrl,
      fallbackFileUrl,
      host: origin,
    };
  } else if (hlsUrl) {
    bestStream = {
      url: hlsUrl,
      kind: 'hls',
      mp4Url: null,
      hlsUrl,
      fallbackFileUrl,
      host: origin,
    };
  } else if (fallbackFileUrl) {
    bestStream = {
      url: fallbackFileUrl,
      kind: 'mp4',
      mp4Url: fallbackFileUrl,
      hlsUrl: null,
      fallbackFileUrl,
      host: origin,
    };
  }

  return { mp4Url, hlsUrl, fallbackFileUrl, bestStream };
}

export async function loginPeerTubeWithOAuth(
  rawInstance: string,
  username: string,
  password: string
): Promise<PeerTubeSession> {
  const instanceOrigin = normalizeInstanceOrigin(rawInstance);
  const host = getHostFromOrigin(instanceOrigin);
  const cleanUser = username.trim();

  if (!cleanUser || !password) {
    throw new FediverseOAuthError(
      'Informe seu usuário (ou e-mail) e senha da conta de vídeos.',
      'Credenciais incompletas antes do envio.'
    );
  }

  // Step 1: Fetch public OAuth2 client_id & client_secret directly from the PeerTube instance
  const { clientId, clientSecret } = await fetchPeerTubeLocalOAuthClient(instanceOrigin);

  // Step 2: Exchange username/password for access_token directly via POST /api/v1/users/token
  const tokenUrl = `${instanceOrigin}/api/v1/users/token`;
  let tokenResp: Response;
  try {
    tokenResp = await fetch(tokenUrl, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: 'password',
        response_type: 'code',
        username: cleanUser,
        password,
      }).toString(),
    });
  } catch (networkErr) {
    markOAuthAttemptFailed('peertube', instanceOrigin);
    const errMsg = networkErr instanceof Error ? networkErr.message : String(networkErr);
    throw new FediverseOAuthError(
      `Não foi possível autenticar na instância ${host}.`,
      `POST ${tokenUrl} → Erro de rede/CORS: ${truncateTechText(errMsg)}`
    );
  }

  const rawText = await tokenResp.text().catch(() => '');
  type PeerTubeTokenResponse = {
    access_token?: string;
    refresh_token?: string;
    error_description?: string;
    error?: string;
    detail?: string;
  };
  let tokenData: PeerTubeTokenResponse | null = null;
  try {
    tokenData = rawText ? (JSON.parse(rawText) as PeerTubeTokenResponse) : null;
  } catch {
    tokenData = null;
  }

  if (!tokenResp.ok || !tokenData?.access_token) {
    markOAuthAttemptFailed('peertube', instanceOrigin);
    const friendly =
      tokenResp.status === 400 || tokenResp.status === 401
        ? `Usuário ou senha recusados por ${host}. Verifique os dados e tente novamente.`
        : `O servidor ${host} recusou o login da conta de vídeos.`;
    throw new FediverseOAuthError(
      friendly,
      formatHttpErrorDetail(`POST ${tokenUrl}`, tokenResp.status, rawText, tokenData),
      tokenResp.status
    );
  }

  // Step 3: Load user account & channels via GET /api/v1/users/me
  try {
    const verified = await verifyPeerTubeToken(instanceOrigin, tokenData.access_token);
    return {
      ...verified,
      refreshToken: tokenData.refresh_token ? String(tokenData.refresh_token) : undefined,
    };
  } catch (meErr) {
    markOAuthAttemptFailed('peertube', instanceOrigin);
    const detail = meErr instanceof Error ? meErr.message : String(meErr);
    throw new FediverseOAuthError(
      `Login aceito, mas não foi possível carregar seu perfil em ${host}.`,
      `GET ${instanceOrigin}/api/v1/users/me → ${truncateTechText(detail)}`
    );
  }
}

export async function verifyPeerTubeToken(
  rawInstance: string,
  accessToken: string
): Promise<PeerTubeSession> {
  const instanceOrigin = normalizeInstanceOrigin(rawInstance);
  const token = accessToken.trim();
  if (!token) {
    throw new Error('Token inválido.');
  }

  const { data } = await fediverseRequest<{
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
    };
  }>(instanceOrigin, '/api/v1/users/me', { token });

  if (!data || (!data.username && !data.account?.name)) {
    throw new Error('Token inválido para esta instância.');
  }

  const host = getHostFromOrigin(instanceOrigin);
  const avatarPath = data.account?.avatars?.[0]?.path;
  return {
    instanceOrigin,
    accessToken: token,
    channels: Array.isArray(data.videoChannels)
      ? data.videoChannels.map((c) => ({
          id: c.id,
          name: c.name,
          displayName: c.displayName || c.name,
        }))
      : [],
    account: {
      id: String(data.account?.id || data.id || ''),
      username: String(data.username || data.account?.name || ''),
      displayName: String(data.account?.displayName || data.username || ''),
      host: data.account?.host || host,
      avatar: resolvePeerTubeAsset(instanceOrigin, avatarPath),
      url: data.account?.url || `${instanceOrigin}/a/${data.username || ''}`,
    },
    connectedAt: Date.now(),
  };
}

export async function fetchPeerTubeCategories(
  instanceOrigin: string
): Promise<Array<{ id: number; label: string }>> {
  const { data } = await peerTubePublicGetRequest<Record<string, string>>(
    instanceOrigin,
    '/api/v1/videos/categories'
  );
  if (!data || typeof data !== 'object') return [];
  return Object.entries(data)
    .map(([id, label]) => ({ id: Number(id), label: String(label) }))
    .filter((c) => !Number.isNaN(c.id))
    .sort((a, b) => a.id - b.id);
}

export async function fetchPeerTubePrivacies(
  instanceOrigin: string
): Promise<Array<{ id: number; label: string }>> {
  const { data } = await peerTubePublicGetRequest<Record<string, string>>(
    instanceOrigin,
    '/api/v1/videos/privacies'
  );
  if (!data || typeof data !== 'object') return [];
  return Object.entries(data)
    .map(([id, label]) => ({ id: Number(id), label: String(label) }))
    .filter((c) => !Number.isNaN(c.id))
    .sort((a, b) => a.id - b.id);
}

export async function fetchPeerTubeMyChannels(
  session: PeerTubeSession
): Promise<PeerTubeChannelRef[]> {
  const { data } = await fediverseRequest<{
    videoChannels?: Array<{ id: number; name: string; displayName: string }>;
  }>(session.instanceOrigin, '/api/v1/users/me', { token: session.accessToken });
  if (!Array.isArray(data?.videoChannels)) return session.channels || [];
  return data.videoChannels.map((c) => ({
    id: c.id,
    name: c.name,
    displayName: c.displayName || c.name,
  }));
}

export async function fetchPeerTubeSubscriptionVideos(
  session: PeerTubeSession,
  count = 30,
  timeoutMs?: number,
  signal?: AbortSignal
): Promise<PeerTubeVideo[]> {
  const { data } = await fediverseRequest<{ data: PeerTubeVideo[] }>(
    session.instanceOrigin,
    `/api/v1/users/me/subscriptions/videos?count=${count}&sort=-publishedAt`,
    { token: session.accessToken, timeoutMs, signal }
  );
  markPeerTubeHostReachable(session.instanceOrigin, true);
  const list = Array.isArray(data?.data) ? data.data : [];
  return list
    .map((item) => unwrapPeerTubeVideoEntry(item))
    .filter((v): v is PeerTubeVideo => Boolean(v && (v.uuid || v.shortUUID) && v.name))
    .map((v) => normalizePeerTubeVideo(v, session.instanceOrigin));
}

/**
 * Refreshes an expired PeerTube OAuth2 `access_token` using `refresh_token` if available,
 * updating the in-memory session object and persisting the refreshed token in storage.
 */
export async function refreshPeerTubeAccessToken(
  session: PeerTubeSession
): Promise<PeerTubeSession | null> {
  const refreshToken = session.refreshToken?.trim();
  if (!refreshToken) return null;
  const instanceOrigin = session.instanceOrigin.replace(/\/+$/, '');

  try {
    const { clientId, clientSecret } = await fetchPeerTubeLocalOAuthClient(instanceOrigin);
    const resp = await fetch(`${instanceOrigin}/api/v1/users/token`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
      }).toString(),
    });
    if (!resp.ok) return null;

    const json = (await resp.json().catch(() => null)) as {
      access_token?: string;
      refresh_token?: string;
    } | null;
    if (!json?.access_token) return null;

    const nextAccessToken = String(json.access_token);
    const nextRefreshToken = json.refresh_token ? String(json.refresh_token) : refreshToken;
    session.accessToken = nextAccessToken;
    session.refreshToken = nextRefreshToken;
    updateStoredPeerTubeTokens(instanceOrigin, nextAccessToken, nextRefreshToken);

    return {
      ...session,
      accessToken: nextAccessToken,
      refreshToken: nextRefreshToken,
    };
  } catch {
    return null;
  }
}

/**
 * Converts any UI language code (e.g. `pt-BR`, `en-US`, `es-ES`, `fr`) into a strict
 * 2-letter ISO 639-1 code (`pt`, `en`, `es`, `fr`) accepted natively by PeerTube & SepiaSearch.
 */
export function normalizePeerTubeLanguageIso2(rawLang?: string | null): string | null {
  if (!rawLang) return null;
  const cleaned = rawLang.trim().toLowerCase();
  if (!cleaned || cleaned === 'all') return null;
  const iso2 = cleaned.split(/[-_]/)[0] || '';
  return /^[a-z]{2}$/.test(iso2) ? iso2 : null;
}

/**
 * Validates official PeerTube numeric category IDs (1 to 18) for `categoryOneOf`.
 */
export function normalizePeerTubeCategoryId(rawCat?: number | string | null): number | null {
  if (rawCat === null || rawCat === undefined || rawCat === '') return null;
  const n = Number(rawCat);
  if (!Number.isInteger(n) || n < 1 || n > 18) return null;
  return n;
}

function unwrapPeerTubeVideoEntry(entry: unknown): PeerTubeVideo | null {
  if (!entry || typeof entry !== 'object') return null;
  const maybeWrapped = entry as { video?: PeerTubeVideo | null } & Partial<PeerTubeVideo>;
  const candidate =
    maybeWrapped.video && typeof maybeWrapped.video === 'object'
      ? maybeWrapped.video
      : (maybeWrapped as PeerTubeVideo);
  if (!candidate || !candidate.uuid) return null;
  return candidate;
}

async function fetchPeerTubeSubscribedChannelsFallbackVideos(
  session: PeerTubeSession,
  activeToken: string,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<{ videos: PeerTubeVideo[]; hadSubscriptions: boolean }> {
  const allSubs: PeerTubeSubscription[] = [];
  for (let subStart = 0; subStart < 200; subStart += 100) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const { data: subsData } = await fediverseRequest<{ data?: PeerTubeSubscription[] }>(
      session.instanceOrigin,
      `/api/v1/users/me/subscriptions?count=100&start=${subStart}`,
      { token: activeToken, timeoutMs, signal }
    );
    const batchSubs = Array.isArray(subsData?.data) ? subsData.data : [];
    allSubs.push(...batchSubs);
    if (batchSubs.length < 100) break;
  }

  if (allSubs.length === 0) {
    return { videos: [], hadSubscriptions: false };
  }

  const byUuid = new Map<string, PeerTubeVideo>();
  const BATCH_SIZE = 8;

  for (let i = 0; i < allSubs.length; i += BATCH_SIZE) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const batch = allSubs.slice(i, i + BATCH_SIZE);

    await Promise.allSettled(
      batch.map(async (ch) => {
        if (!ch?.name) return;
        const chHost = (ch.host || getHostFromOrigin(session.instanceOrigin)).trim();
        const handle = chHost ? `${ch.name}@${chHost}` : ch.name;

        let rawList: PeerTubeVideo[] = [];
        try {
          const { data } = await fediverseRequest<{ data?: PeerTubeVideo[] }>(
            session.instanceOrigin,
            `/api/v1/video-channels/${encodeURIComponent(handle)}/videos?count=6&sort=-publishedAt`,
            { token: activeToken, timeoutMs: Math.min(timeoutMs, 10000), signal }
          );
          rawList = Array.isArray(data?.data) ? data.data : [];
        } catch {
          // Secondary rescue directly on channel's origin host if federated lookup failed
          if (chHost) {
            const remoteOrigin = `https://${chHost.replace(/^https?:\/\//i, '').replace(/\/+$/, '')}`;
            const { data } = await peerTubePublicGetRequest<{ data?: PeerTubeVideo[] }>(
              remoteOrigin,
              `/api/v1/video-channels/${encodeURIComponent(ch.name)}/videos?count=6&sort=-publishedAt`,
              { timeoutMs: 8000, signal }
            );
            rawList = Array.isArray(data?.data) ? data.data : [];
          }
        }

        for (const row of rawList) {
          const v = unwrapPeerTubeVideoEntry(row);
          if (!v || !(v.uuid || v.shortUUID) || !v.name) continue;
          const normalized = normalizePeerTubeVideo(v, session.instanceOrigin);
          if (!byUuid.has(normalized.uuid)) {
            byUuid.set(normalized.uuid, normalized);
          }
        }
      })
    );
  }

  const sorted = Array.from(byUuid.values()).sort(
    (a, b) => (Date.parse(b.publishedAt || '') || 0) - (Date.parse(a.publishedAt || '') || 0)
  );
  return { videos: sorted, hadSubscriptions: true };
}

/**
 * Paginated PeerTube subscriptions fetch using the authenticated endpoint:
 * `GET https://${instanceHost}/api/v1/users/me/subscriptions/videos?count=30&start=${offset}&sort=-publishedAt`
 * - Never filters by reliable/slow instances, language, category, or time window so ALL subscribed channels appear.
 * - Default timeout: 20 seconds (20000 ms), with refresh_token renewal on HTTP 401 and 1 retry.
 */
export async function fetchPeerTubeSubscriptionVideosPage(
  session: PeerTubeSession,
  start = 0,
  count = 30,
  timeoutMs = 20000,
  signal?: AbortSignal
): Promise<{
  rawCount: number;
  total?: number;
  videos: PeerTubeVideo[];
  usedChannelFallback?: boolean;
}> {
  const safeStart = Math.max(0, Math.floor(start));
  const safeCount = Math.max(1, Math.min(count, 50));
  const effectiveTimeoutMs = Math.max(timeoutMs, 20000);
  const path = `/api/v1/users/me/subscriptions/videos?count=${safeCount}&start=${safeStart}&sort=-publishedAt`;

  let activeToken = session.accessToken;
  let refreshedOnce = false;
  let lastError: unknown = null;
  let primarySucceededEmpty = false;

  const parseList = (rawList: unknown[]): PeerTubeVideo[] =>
    rawList
      .map((item) => unwrapPeerTubeVideoEntry(item))
      .filter((v): v is PeerTubeVideo => Boolean(v && (v.uuid || v.shortUUID) && v.name))
      .map((v) => normalizePeerTubeVideo(v, session.instanceOrigin));

  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    try {
      const { data } = await fediverseRequest<{ total?: number; data: PeerTubeVideo[] }>(
        session.instanceOrigin,
        path,
        { token: activeToken, timeoutMs: effectiveTimeoutMs, signal }
      );
      markPeerTubeHostReachable(session.instanceOrigin, true);
      const rawList = Array.isArray(data?.data) ? data.data : [];
      const videos = parseList(rawList);
      const total = typeof data?.total === 'number' ? data.total : undefined;
      if (rawList.length > 0 || safeStart > 0) {
        return { rawCount: rawList.length, total, videos };
      }
      primarySucceededEmpty = true;
      break;
    } catch (err) {
      if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        throw err;
      }
      lastError = err;

      // On HTTP 401, attempt to renew access_token via refresh_token if available
      if (err instanceof FediverseApiError && err.status === 401 && !refreshedOnce) {
        refreshedOnce = true;
        const refreshed = await refreshPeerTubeAccessToken(session);
        if (refreshed?.accessToken) {
          activeToken = refreshed.accessToken;
          try {
            const { data } = await fediverseRequest<{ total?: number; data: PeerTubeVideo[] }>(
              session.instanceOrigin,
              path,
              { token: activeToken, timeoutMs: effectiveTimeoutMs, signal }
            );
            markPeerTubeHostReachable(session.instanceOrigin, true);
            const rawList = Array.isArray(data?.data) ? data.data : [];
            const videos = parseList(rawList);
            const total = typeof data?.total === 'number' ? data.total : undefined;
            if (rawList.length > 0 || safeStart > 0) {
              return { rawCount: rawList.length, total, videos };
            }
            primarySucceededEmpty = true;
            break;
          } catch (retryAfterRefreshErr) {
            lastError = retryAfterRefreshErr;
          }
        }
      }

      if (attempt === 0) {
        await new Promise((resolve) => window.setTimeout(resolve, 600));
      }
    }
  }

  // Automatic fallback on page 0 when primary endpoint failed, timed out, or returned empty
  if (safeStart === 0) {
    try {
      const fallback = await fetchPeerTubeSubscribedChannelsFallbackVideos(
        session,
        activeToken,
        effectiveTimeoutMs,
        signal
      );
      if (fallback.videos.length > 0 || primarySucceededEmpty) {
        return {
          rawCount: fallback.videos.length,
          total: fallback.videos.length,
          videos: fallback.videos,
          usedChannelFallback: true,
        };
      }
      if (!fallback.hadSubscriptions && primarySucceededEmpty) {
        return { rawCount: 0, total: 0, videos: [], usedChannelFallback: true };
      }
    } catch {
      if (primarySucceededEmpty) {
        return { rawCount: 0, total: 0, videos: [] };
      }
    }
  } else if (primarySucceededEmpty) {
    return { rawCount: 0, videos: [] };
  }

  throw lastError instanceof Error
    ? lastError
    : new FediverseApiError(
        `Tempo esgotado ao carregar inscrições de ${getHostFromOrigin(session.instanceOrigin)}.`,
        0,
        true
      );
}

function normalizeSepiaSearchVideo(raw: PeerTubeVideo): PeerTubeVideo | null {
  if (!raw || !raw.uuid || !raw.name) return null;
  const trueOrigin = resolvePeerTubeVideoOrigin(raw);
  if (!trueOrigin) return null;
  const embedPath =
    raw.embedPath && /^\/videos\/embed\/[a-zA-Z0-9_-]+$/.test(raw.embedPath)
      ? raw.embedPath
      : `/videos/embed/${encodeURIComponent(raw.uuid)}`;
  return normalizePeerTubeVideo(
    {
      ...raw,
      embedPath,
      instanceOrigin: trueOrigin,
    },
    trueOrigin
  );
}

const PEERTUBE_NATIVE_LANGUAGE_POOL = ['pt', 'en', 'es', 'fr', 'de', 'ja', 'zh'] as const;
const PEERTUBE_NATIVE_CATEGORY_POOL = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18] as const;

let relevantSortToggleCounter = 0;

function nextRelevantPeerTubeSort(pageIndex: number): '-likes' | '-views' {
  relevantSortToggleCounter += 1;
  return (relevantSortToggleCounter + pageIndex) % 2 === 0 ? '-views' : '-likes';
}

function pickRandomNativePeerTubeFilter(): {
  languageCode: string | null;
  categoryId: number | null;
} {
  const modeRoll = Math.random();
  const randomLang =
    PEERTUBE_NATIVE_LANGUAGE_POOL[Math.floor(Math.random() * PEERTUBE_NATIVE_LANGUAGE_POOL.length)];
  const randomCat =
    PEERTUBE_NATIVE_CATEGORY_POOL[Math.floor(Math.random() * PEERTUBE_NATIVE_CATEGORY_POOL.length)];

  if (modeRoll < 0.4) {
    return { languageCode: randomLang, categoryId: null };
  }
  if (modeRoll < 0.8) {
    return { languageCode: null, categoryId: randomCat };
  }
  return { languageCode: randomLang, categoryId: randomCat };
}

/**
 * Interleaves two video pools in a strict 4:3 ratio (4 recent for every 3 liked/viewed)
 * without duplicates.
 */
export function interleavePeerTubeVideos4to3<T>(
  recentList: T[],
  relevantList: T[],
  getKey: (item: T) => string
): T[] {
  const seen = new Set<string>();
  const result: T[] = [];
  let iA = 0;
  let iB = 0;

  const takeFrom = (list: T[], startIdx: number, maxCount: number): number => {
    let idx = startIdx;
    let taken = 0;
    while (idx < list.length && taken < maxCount) {
      const item = list[idx++];
      const key = getKey(item);
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(item);
      taken += 1;
    }
    return idx;
  };

  while (iA < recentList.length || iB < relevantList.length) {
    iA = takeFrom(recentList, iA, 4);
    iB = takeFrom(relevantList, iB, 3);
  }

  return result;
}

/**
 * Native PeerTube 4:3 feed loader for "Início":
 * - Uses ONLY native PeerTube parameters (`languageOneOf`, `categoryOneOf`, `isLive=false`).
 * - Never checks `video.files` or `streamingPlaylists` on listing responses.
 * - Without user filter: randomizes native language and/or category, fetches Lote A (`sort=-publishedAt`)
 *   and Lote B (alternating `sort=-likes` / `sort=-views`) in parallel via `Promise.allSettled`.
 *   If fewer than 6 videos are returned, performs 1 immediate fallback without language/category filters
 *   (`sort=-publishedAt` + `sort=-likes`).
 * - With user filter: fixes user's language and/or category and keeps the exact same 4:3 interleaving.
 */
export async function fetchPeerTubeHomeCyclePage(
  instanceOrigin: string,
  token: string | undefined,
  options: {
    cycle?: FeedCycleNumber;
    pageIndex: number;
    count?: number;
    categoryId?: number | null;
    languageCode?: string | null;
    freshCheckOnly?: boolean;
    timeoutMs?: number;
    signal?: AbortSignal;
  }
): Promise<{ rawCount: number; videos: PeerTubeVideo[] }> {
  const safePage = Math.max(0, Math.floor(options.pageIndex));
  const safeCount = Math.max(1, Math.min(options.count ?? 20, 40));
  const timeoutMs = options.timeoutMs ?? 8000;
  const userLang = normalizePeerTubeLanguageIso2(options.languageCode);
  const userCategoryId = normalizePeerTubeCategoryId(options.categoryId);
  const hasUserFilter = Boolean(userLang || userCategoryId !== null);

  const allHomeInstances = Array.from(
    new Set([instanceOrigin, ...RELIABLE_PEERTUBE_HOME_INSTANCES])
  );
  const healthyInstances = allHomeInstances.filter((origin) => !isPeerTubeHostSlow(origin));
  const baseInstances = healthyInstances.length > 0 ? healthyInstances : RELIABLE_PEERTUBE_HOME_INSTANCES;
  const rotateOffset = options.freshCheckOnly ? 0 : ((options.cycle ?? 1) - 1 + safePage) % baseInstances.length;
  const targetInstances = [
    ...baseInstances.slice(rotateOffset),
    ...baseInstances.slice(0, rotateOffset),
  ].slice(0, 4);

  const fetchBatch = async (
    sort: '-publishedAt' | '-likes' | '-views',
    lang: string | null,
    catId: number | null,
    pageStart: number
  ): Promise<{ rawCount: number; videos: PeerTubeVideo[] }> => {
    const seen = new Set<string>();
    const reliableCollected: PeerTubeVideo[] = [];
    const federatedCollected: PeerTubeVideo[] = [];
    let maxRaw = 0;

    const absorb = (video: PeerTubeVideo | null, fromReliableOrigin = false) => {
      if (!video || video.isLive) return;
      if (!isPlayablePublicPeerTubeVideo(video)) return;
      if (!isHorizontalPeerTubeVideo(video)) return;
      const trueOrigin = resolvePeerTubeVideoOrigin(video, video.instanceOrigin);
      if (!trueOrigin || isPeerTubeHostSlow(trueOrigin)) return;
      const key = video.uuid || video.url || `${video.instanceOrigin}:${video.id}`;
      if (seen.has(key)) return;
      seen.add(key);
      const host = getHostFromOrigin(trueOrigin).toLowerCase();
      if (fromReliableOrigin || RELIABLE_PEERTUBE_HOST_SET.has(host)) {
        reliableCollected.push(video);
      } else {
        federatedCollected.push(video);
      }
    };

    const instanceTasks = targetInstances.map(async (origin) => {
      const params = new URLSearchParams({
        count: String(safeCount),
        start: String(pageStart),
        sort,
        nsfw: 'false',
        isLive: 'false',
      });
      if (catId !== null) params.set('categoryOneOf', String(catId));
      if (lang) params.set('languageOneOf', lang);

      try {
        const { data } = await peerTubePublicGetRequest<{ data: PeerTubeVideo[] }>(
          origin,
          `/api/v1/videos?${params.toString()}`,
          {
            token,
            timeoutMs,
            signal: options.signal,
          }
        );
        markPeerTubeHostReachable(origin, true);
        const rawList = Array.isArray(data?.data) ? data.data : [];
        if (rawList.length > maxRaw) maxRaw = rawList.length;
        const isReliableOrigin = RELIABLE_PEERTUBE_HOST_SET.has(getHostFromOrigin(origin).toLowerCase());
        for (const item of rawList) {
          if (item.isLive) continue;
          absorb(normalizePeerTubeVideo(item, origin), isReliableOrigin);
        }
      } catch (err) {
        if (options.signal?.aborted) return;
        const status = err instanceof FediverseApiError ? err.status : 0;
        if (status === 0 || status === 403 || status >= 500) {
          markPeerTubeHostSlow(origin);
          markPeerTubeHostReachable(origin, false);
        }
      }
    });

    const sepiaTask = (async () => {
      const sepiaParams = new URLSearchParams({
        count: String(safeCount),
        start: String(pageStart),
        sort,
        nsfw: 'false',
        isLive: 'false',
      });
      if (catId !== null) sepiaParams.set('categoryOneOf', String(catId));
      if (lang) sepiaParams.set('languageOneOf', lang);

      const { data } = await peerTubePublicGetRequest<{ data: PeerTubeVideo[] }>(
        SEPIA_SEARCH_ORIGIN,
        `/api/v1/search/videos?${sepiaParams.toString()}`,
        { timeoutMs, signal: options.signal }
      );
      const rawList = Array.isArray(data?.data) ? data.data : [];
      if (rawList.length > maxRaw) maxRaw = rawList.length;
      for (const item of rawList) {
        if (item.isLive) continue;
        absorb(normalizeSepiaSearchVideo(item), false);
      }
    })();

    await Promise.allSettled([...instanceTasks, sepiaTask]);
    // Prioritize CORS-friendly reliable instances first; supplement with non-slow federated videos only if needed
    const combined =
      reliableCollected.length >= safeCount
        ? reliableCollected
        : [...reliableCollected, ...federatedCollected];
    return { rawCount: maxRaw, videos: combined };
  };

  if (options.freshCheckOnly) {
    return fetchBatch('-publishedAt', userLang, userCategoryId, 0);
  }

  const effectiveFilter = hasUserFilter
    ? { languageCode: userLang, categoryId: userCategoryId }
    : pickRandomNativePeerTubeFilter();

  const relevantSort = nextRelevantPeerTubeSort(safePage);
  const pageStart = safePage * safeCount;

  const [recentRes, relevantRes] = await Promise.allSettled([
    fetchBatch('-publishedAt', effectiveFilter.languageCode, effectiveFilter.categoryId, pageStart),
    fetchBatch(relevantSort, effectiveFilter.languageCode, effectiveFilter.categoryId, pageStart),
  ]);

  let recentVideos = recentRes.status === 'fulfilled' ? recentRes.value.videos : [];
  let relevantVideos = relevantRes.status === 'fulfilled' ? relevantRes.value.videos : [];
  let rawCount = Math.max(
    recentRes.status === 'fulfilled' ? recentRes.value.rawCount : 0,
    relevantRes.status === 'fulfilled' ? relevantRes.value.rawCount : 0
  );

  let interleaved = interleavePeerTubeVideos4to3(
    recentVideos,
    relevantVideos,
    (v) => v.uuid || v.url || `${v.instanceOrigin}:${v.id}`
  );

  // Without user filter: if randomized native combination returns < 6 videos,
  // run 1 immediate fallback without language/category filters (sort=-publishedAt + sort=-likes)
  if (!hasUserFilter && interleaved.length < 6) {
    const [fbRecentRes, fbLikesRes] = await Promise.allSettled([
      fetchBatch('-publishedAt', null, null, pageStart),
      fetchBatch('-likes', null, null, pageStart),
    ]);
    const fbRecent = fbRecentRes.status === 'fulfilled' ? fbRecentRes.value.videos : [];
    const fbLikes = fbLikesRes.status === 'fulfilled' ? fbLikesRes.value.videos : [];
    rawCount = Math.max(
      rawCount,
      fbRecentRes.status === 'fulfilled' ? fbRecentRes.value.rawCount : 0,
      fbLikesRes.status === 'fulfilled' ? fbLikesRes.value.rawCount : 0
    );
    recentVideos = [...recentVideos, ...fbRecent];
    relevantVideos = [...relevantVideos, ...fbLikes];
    interleaved = interleavePeerTubeVideos4to3(
      recentVideos,
      relevantVideos,
      (v) => v.uuid || v.url || `${v.instanceOrigin}:${v.id}`
    );
  }

  return { rawCount, videos: interleaved };
}

export interface FluxoVideoCandidate {
  video: PeerTubeVideo;
  confirmedVertical: boolean;
}

/**
 * Native PeerTube candidate fetcher for the vertical "Fluxo" feed:
 * - Uses ONLY native PeerTube parameters (`categoryOneOf`, `languageOneOf`, `isLive=false`, `durationMax=120`).
 * - Never discards videos for missing `files`/`streamingPlaylists` on listing.
 * - When user selects language and/or category: strictly enforces `languageOneOf` / `categoryOneOf`
 *   in BOTH PeerTube API and SepiaSearch (never silently falling back to another filter).
 * - When "All languages" & "All categories" are selected: queries across SepiaSearch and multiple
 *   shuffled Fediverse PeerTube instances without locking to a single language or server.
 * - Always shuffles with `shufflePeerTubeVideos` and applies `enforceNoConsecutiveChannel`.
 */
export async function fetchPeerTubeFluxoCandidatesPage(
  instanceOrigin: string,
  token: string | undefined,
  options: {
    pageIndex: number;
    languageCode?: string | null;
    categoryId?: number | null;
    timeoutMs?: number;
    signal?: AbortSignal;
  }
): Promise<{ rawCount: number; candidates: FluxoVideoCandidate[] }> {
  const safePage = Math.max(0, Math.floor(options.pageIndex));
  const timeoutMs = Math.min(options.timeoutMs ?? 4500, 5000);
  const userLang = normalizePeerTubeLanguageIso2(options.languageCode);
  const userCategoryId = normalizePeerTubeCategoryId(options.categoryId);

  const origins = shufflePeerTubeVideos(
    Array.from(new Set([instanceOrigin, ...PUBLIC_PEERTUBE_FEDIVERSE_INSTANCES]))
  ).slice(0, 4);

  const evaluateCandidate = (video: PeerTubeVideo | null): FluxoVideoCandidate | null => {
    if (!video || video.isLive) return null;
    if (!isPlayablePublicPeerTubeVideo(video)) return null;
    if (typeof video.duration === 'number' && video.duration > 125) {
      return null;
    }

    // Strict client-side guard when API returns explicit language/category metadata
    if (userLang) {
      const videoLangRaw =
        typeof video.language === 'object' && video.language !== null
          ? video.language.id
          : typeof video.language === 'string'
            ? video.language
            : null;
      const videoLangIso = normalizePeerTubeLanguageIso2(
        videoLangRaw !== null && videoLangRaw !== undefined ? String(videoLangRaw) : null
      );
      if (videoLangIso && videoLangIso !== userLang) {
        return null;
      }
    }
    if (userCategoryId !== null) {
      const videoCatRaw =
        typeof video.category === 'object' && video.category !== null
          ? video.category.id
          : typeof video.category === 'number'
            ? video.category
            : null;
      const videoCatId = normalizePeerTubeCategoryId(videoCatRaw);
      if (videoCatId !== null && videoCatId !== userCategoryId) {
        return null;
      }
    }

    let confirmedVertical = false;
    if (typeof video.aspectRatio === 'number' && video.aspectRatio > 0) {
      if (video.aspectRatio >= 0.98) {
        return null;
      }
      confirmedVertical = true;
    }

    return { video, confirmedVertical };
  };

  const fetchBatch = async (
    sort: '-publishedAt' | '-likes' | '-views',
    lang: string | null,
    catId: number | null
  ): Promise<{ rawCount: number; candidates: FluxoVideoCandidate[] }> => {
    const seen = new Set<string>();
    const list: FluxoVideoCandidate[] = [];
    let maxRaw = 0;

    const absorb = (video: PeerTubeVideo | null) => {
      const evaluated = evaluateCandidate(video);
      if (!evaluated) return;
      const key =
        evaluated.video.uuid ||
        evaluated.video.url ||
        `${evaluated.video.instanceOrigin}:${evaluated.video.id}`;
      if (seen.has(key)) return;
      seen.add(key);
      list.push(evaluated);
    };

    const sepiaTask = (async () => {
      const params = new URLSearchParams({
        count: '36',
        start: String(safePage * 36),
        durationMax: '120',
        sort,
        nsfw: 'false',
        isLive: 'false',
      });
      if (lang) params.set('languageOneOf', lang);
      if (catId !== null) params.set('categoryOneOf', String(catId));

      const { data } = await peerTubePublicGetRequest<{ data: PeerTubeVideo[] }>(
        SEPIA_SEARCH_ORIGIN,
        `/api/v1/search/videos?${params.toString()}`,
        { timeoutMs, signal: options.signal }
      );
      const rawList = Array.isArray(data?.data) ? data.data : [];
      if (rawList.length > maxRaw) maxRaw = rawList.length;
      for (const item of rawList) {
        if (item.isLive) continue;
        absorb(normalizeSepiaSearchVideo(item));
      }
    })();

    const instanceTasks = origins.map(async (origin) => {
      const params = new URLSearchParams({
        count: '24',
        start: String(safePage * 24),
        sort,
        nsfw: 'false',
        isLive: 'false',
        durationMax: '120',
      });
      if (lang) params.set('languageOneOf', lang);
      if (catId !== null) params.set('categoryOneOf', String(catId));

      const { data } = await peerTubePublicGetRequest<{ data: PeerTubeVideo[] }>(
        origin,
        `/api/v1/videos?${params.toString()}`,
        {
          token,
          timeoutMs,
          signal: options.signal,
        }
      );
      markPeerTubeHostReachable(origin, true);
      const rawList = Array.isArray(data?.data) ? data.data : [];
      if (rawList.length > maxRaw) maxRaw = rawList.length;
      for (const item of rawList) {
        if (item.isLive) continue;
        absorb(normalizePeerTubeVideo(item, origin));
      }
    });

    await Promise.allSettled([sepiaTask, ...instanceTasks]);
    return { rawCount: maxRaw, candidates: list };
  };

  // Strictly respect user's selected filters; when "All languages" & "All categories" are selected,
  // pass null/null so the feed stays open across all languages and multiple shuffled servers.
  const relevantSort = nextRelevantPeerTubeSort(safePage);

  const [recentRes, relevantRes] = await Promise.allSettled([
    fetchBatch('-publishedAt', userLang, userCategoryId),
    fetchBatch(relevantSort, userLang, userCategoryId),
  ]);

  const recentCandidates = recentRes.status === 'fulfilled' ? recentRes.value.candidates : [];
  const relevantCandidates = relevantRes.status === 'fulfilled' ? relevantRes.value.candidates : [];
  const rawCount = Math.max(
    recentRes.status === 'fulfilled' ? recentRes.value.rawCount : 0,
    relevantRes.status === 'fulfilled' ? relevantRes.value.rawCount : 0
  );

  // Deduplicate, shuffle genuinely, and enforce no consecutive same-channel/author repeats
  const seenKeys = new Set<string>();
  const confirmedPool: PeerTubeVideo[] = [];
  const restPool: PeerTubeVideo[] = [];
  for (const item of [...recentCandidates, ...relevantCandidates]) {
    const key =
      item.video.uuid || item.video.url || `${item.video.instanceOrigin}:${item.video.id}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    if (item.confirmedVertical) {
      confirmedPool.push(item.video);
    } else {
      restPool.push(item.video);
    }
  }

  const orderedConfirmed = enforceNoConsecutiveChannel(shufflePeerTubeVideos(confirmedPool));
  const orderedRest = enforceNoConsecutiveChannel(
    shufflePeerTubeVideos(restPool),
    orderedConfirmed[orderedConfirmed.length - 1] || null
  );

  const candidates: FluxoVideoCandidate[] = [
    ...orderedConfirmed.map((video) => ({ video, confirmedVertical: true })),
    ...orderedRest.map((video) => ({ video, confirmedVertical: false })),
  ];

  return {
    rawCount,
    candidates,
  };
}

/**
 * Paginated PeerTube public catalog fetch across open instances using an explicit `start`
 * offset. Never discards videos for missing `files`/`streamingPlaylists`; excludes only `isLive`.
 */
export async function fetchPeerTubeVideosPage(
  instanceOrigin: string,
  token?: string,
  options?: {
    start?: number;
    count?: number;
    sort?: string;
    categoryId?: number | null;
    languageCode?: string | null;
    horizontalOnly?: boolean;
    timeoutMs?: number;
    signal?: AbortSignal;
  }
): Promise<{ rawCount: number; videos: PeerTubeVideo[] }> {
  const safeStart = Math.max(0, Math.floor(options?.start ?? 0));
  const safeCount = Math.max(1, Math.min(options?.count ?? 20, 40));
  const sort = options?.sort || '-publishedAt';
  const horizontalOnly = options?.horizontalOnly !== false;
  const timeoutMs = options?.timeoutMs ?? PEERTUBE_REQUEST_TIMEOUT_MS;
  const origins = Array.from(
    new Set([instanceOrigin, ...PUBLIC_PEERTUBE_FEDIVERSE_INSTANCES])
  ).slice(0, 4);

  let maxRawCount = 0;
  const seen = new Set<string>();
  const videos: PeerTubeVideo[] = [];

  const fetchOne = async (origin: string) => {
    const params = new URLSearchParams({
      count: String(safeCount),
      start: String(safeStart),
      sort,
      nsfw: 'false',
      isLive: 'false',
    });
    const catId = normalizePeerTubeCategoryId(options?.categoryId);
    const langIso = normalizePeerTubeLanguageIso2(options?.languageCode);
    if (catId !== null) {
      params.set('categoryOneOf', String(catId));
    }
    if (langIso) {
      params.set('languageOneOf', langIso);
    }
    const { data } = await peerTubePublicGetRequest<{ data: PeerTubeVideo[] }>(
      origin,
      `/api/v1/videos?${params.toString()}`,
      {
        token,
        timeoutMs,
        signal: options?.signal,
      }
    );
    markPeerTubeHostReachable(origin, true);
    const rawList = Array.isArray(data?.data) ? data.data : [];
    if (rawList.length > maxRawCount) {
      maxRawCount = rawList.length;
    }
    for (const item of rawList) {
      if (item.isLive) continue;
      const normalized = normalizePeerTubeVideo(item, origin);
      if (!isPlayablePublicPeerTubeVideo(normalized)) continue;
      if (horizontalOnly && !isHorizontalPeerTubeVideo(normalized)) continue;
      const key = normalized.uuid || normalized.url || `${normalized.instanceOrigin}:${normalized.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      videos.push(normalized);
    }
  };

  await Promise.allSettled(origins.map((origin) => fetchOne(origin)));
  return { rawCount: maxRawCount, videos };
}

export async function fetchPeerTubeSubscriptions(
  session: PeerTubeSession,
  timeoutMs?: number,
  signal?: AbortSignal
): Promise<PeerTubeSubscription[]> {
  const run = async (token: string) => {
    const { data } = await fediverseRequest<{ data: PeerTubeSubscription[] }>(
      session.instanceOrigin,
      '/api/v1/users/me/subscriptions?count=80',
      { token, timeoutMs, signal }
    );
    return Array.isArray(data?.data) ? data.data : [];
  };

  try {
    return await run(session.accessToken);
  } catch (err) {
    if (err instanceof FediverseApiError && err.status === 401 && session.refreshToken) {
      const refreshed = await refreshPeerTubeAccessToken(session);
      if (refreshed?.accessToken) {
        return run(refreshed.accessToken);
      }
    }
    throw err;
  }
}

export async function fetchPeerTubeMyFollowers(
  session: PeerTubeSession,
  timeoutMs = 7000,
  signal?: AbortSignal
): Promise<Array<{ name: string; displayName: string; host: string; url?: string; description?: string; avatarUrl?: string }>> {
  type RawFollowerRow = {
    follower?: {
      name?: string;
      displayName?: string;
      host?: string;
      url?: string;
      description?: string | null;
      avatars?: Array<{ path: string }>;
      avatar?: { path: string } | null;
    };
  };

  const results = new Map<
    string,
    { name: string; displayName: string; host: string; url?: string; description?: string; avatarUrl?: string }
  >();

  const collect = (rows: RawFollowerRow[]) => {
    for (const row of rows) {
      const f = row?.follower;
      if (!f?.name) continue;
      const host = (f.host || getHostFromOrigin(session.instanceOrigin)).toLowerCase();
      const key = `${f.name.toLowerCase()}@${host}`;
      if (results.has(key)) continue;
      const avatarPath = f.avatars?.[0]?.path || f.avatar?.path;
      results.set(key, {
        name: f.name,
        displayName: f.displayName || f.name,
        host,
        url: f.url,
        description: f.description || undefined,
        avatarUrl: avatarPath ? resolvePeerTubeAsset(session.instanceOrigin, avatarPath) : undefined,
      });
    }
  };

  const channelNames = new Set<string>();
  for (const ch of session.channels || []) {
    if (ch?.name) channelNames.add(ch.name);
  }
  if (channelNames.size === 0) {
    try {
      const { data: meData } = await fediverseRequest<{
        videoChannels?: Array<{ name?: string }>;
      }>(session.instanceOrigin, '/api/v1/users/me', {
        token: session.accessToken,
        timeoutMs,
        signal,
      });
      for (const ch of meData?.videoChannels || []) {
        if (ch?.name) channelNames.add(ch.name);
      }
    } catch {
      // Ignore fallback error
    }
  }

  const endpoints: string[] = [];
  if (session.account?.username) {
    endpoints.push(`/api/v1/accounts/${encodeURIComponent(session.account.username)}/followers?count=80`);
  }
  for (const chName of channelNames) {
    endpoints.push(`/api/v1/video-channels/${encodeURIComponent(chName)}/followers?count=80`);
  }

  await Promise.allSettled(
    endpoints.map(async (ep) => {
      const { data } = await fediverseRequest<{ data?: RawFollowerRow[] }>(
        session.instanceOrigin,
        ep,
        { token: session.accessToken, timeoutMs, signal }
      );
      if (Array.isArray(data?.data)) {
        collect(data.data);
      }
    })
  );

  return Array.from(results.values());
}

export async function fetchPeerTubeSubscriptionVideosFast(
  session: PeerTubeSession,
  count = 30,
  options?: {
    timeoutMs?: number;
    knownSubscriptions?: PeerTubeSubscription[];
    onProgress?: (partialVideos: PeerTubeVideo[]) => void;
  }
): Promise<PeerTubeVideo[]> {
  const maxTimeoutMs = options?.timeoutMs ?? 3500;
  const controller = new AbortController();
  const timeoutId = globalThis.setTimeout(() => controller.abort(), maxTimeoutMs);

  const byKey = new Map<string, PeerTubeVideo>();
  const getSortedList = (): PeerTubeVideo[] =>
    Array.from(byKey.values())
      .sort((a, b) => {
        const ta = Date.parse(b.publishedAt || '') || 0;
        const tb = Date.parse(a.publishedAt || '') || 0;
        return ta - tb;
      })
      .slice(0, count);

  const mergeAndNotify = (incoming: PeerTubeVideo[]) => {
    let added = false;
    for (const v of incoming) {
      const key = `${v.uuid}`;
      if (!byKey.has(key)) {
        byKey.set(key, v);
        added = true;
      }
    }
    if (added && options?.onProgress) {
      const snapshot = getSortedList();
      if (snapshot.length > 0) {
        options.onProgress(snapshot);
      }
    }
  };

  try {
    const fetchAggregatedTask = async () => {
      const videos = await fetchPeerTubeSubscriptionVideos(
        session,
        count,
        maxTimeoutMs,
        controller.signal
      );
      mergeAndNotify(videos);
    };

    const fetchChannelsParallelTask = async () => {
      let subs = options?.knownSubscriptions || [];
      if (subs.length === 0) {
        subs = await fetchPeerTubeSubscriptions(
          session,
          Math.min(2000, maxTimeoutMs),
          controller.signal
        );
      }
      if (subs.length === 0 || controller.signal.aborted) return;

      const selectedSubs = subs.slice(0, 12);
      await Promise.allSettled(
        selectedSubs.map(async (sub) => {
          if (controller.signal.aborted) return;
          const subOrigin = sub.host ? `https://${sub.host}` : session.instanceOrigin;
          const handleOnOwnOrigin = encodeURIComponent(sub.name);
          const { data } = await peerTubePublicGetRequest<{ data: PeerTubeVideo[] }>(
            subOrigin,
            `/api/v1/video-channels/${handleOnOwnOrigin}/videos?count=6&sort=-publishedAt&nsfw=false`,
            {
              token: session.accessToken,
              timeoutMs: maxTimeoutMs,
              signal: controller.signal,
            }
          );
          const rawList = Array.isArray(data?.data) ? data.data : [];
          const playable = await filterGuaranteedPlayableVideos(
            rawList.map((v) => normalizePeerTubeVideo(v, subOrigin))
          );
          mergeAndNotify(playable);
        })
      );
    };

    await Promise.allSettled([fetchAggregatedTask(), fetchChannelsParallelTask()]);
    return getSortedList();
  } finally {
    globalThis.clearTimeout(timeoutId);
  }
}

export async function fetchPeerTubeInstanceVideos(
  instanceOrigin: string,
  token?: string,
  count = 40,
  categoryId?: number | null,
  languageCode?: string | null,
  options?: {
    onProgress?: (partialVideos: PeerTubeVideo[]) => void;
    randomize?: boolean;
  }
): Promise<PeerTubeVideo[]> {
  const origins = Array.from(
    new Set([instanceOrigin, ...PUBLIC_PEERTUBE_FEDIVERSE_INSTANCES])
  );
  const shouldRandomize = options?.randomize !== false;

  const fetchFromOrigin = async (
    origin: string,
    sort: string,
    limit: number,
    startOffset: number
  ): Promise<PeerTubeVideo[]> => {
    const runQuery = async (start: number): Promise<PeerTubeVideo[]> => {
      const params = new URLSearchParams({
        count: String(limit),
        start: String(start),
        sort,
        nsfw: 'false',
        isLive: 'false',
      });
      if (categoryId) {
        params.set('categoryOneOf', String(categoryId));
      }
      if (languageCode && languageCode !== 'all') {
        params.set('languageOneOf', languageCode);
      }
      const { data } = await peerTubePublicGetRequest<{ data: PeerTubeVideo[] }>(
        origin,
        `/api/v1/videos?${params.toString()}`,
        {
          token,
          timeoutMs: PEERTUBE_REQUEST_TIMEOUT_MS,
        }
      );
      markPeerTubeHostReachable(origin, true);
      const list = Array.isArray(data?.data) ? data.data : [];
      return list
        .filter((v) => !v.isLive)
        .map((v) => normalizePeerTubeVideo(v, origin))
        .filter((v) => isPlayablePublicPeerTubeVideo(v) && isHorizontalPeerTubeVideo(v));
    };

    const batch = await runQuery(startOffset);
    // If a randomized page offset returned empty on a smaller instance, immediately fall back to start=0
    if (batch.length === 0 && startOffset > 0) {
      return runQuery(0);
    }
    return batch;
  };

  const seen = new Set<string>();
  const progressiveMerged: PeerTubeVideo[] = [];

  const absorbBatch = (batch: PeerTubeVideo[]) => {
    if (batch.length === 0) return;
    const shuffledBatch = shouldRandomize ? shufflePeerTubeVideos(batch) : batch;
    let added = 0;
    for (const v of shuffledBatch) {
      const key = v.uuid || v.url || `${v.instanceOrigin}:${v.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      progressiveMerged.push(v);
      added += 1;
    }
    if (added > 0) {
      options?.onProgress?.([...progressiveMerged]);
    }
  };

  // Fire parallel 3.5s-timeout requests across open public instances with strict isLocal=true,
  // count=30, and randomized page starts (0, 20, 40, 60) across recent, trending & historic (-views) catalogs
  const pageSize = Math.max(count, 30);
  const requests: Array<Promise<void>> = [];
  origins.forEach((origin) => {
    const startRecent = shouldRandomize ? pickRandomPeerTubeStart() : 0;
    const startTrending = shouldRandomize ? pickRandomPeerTubeStart() : 0;
    const startHistoric = shouldRandomize ? pickRandomPeerTubeStart() : 0;

    requests.push(
      fetchFromOrigin(origin, '-publishedAt', pageSize, startRecent)
        .then(absorbBatch)
        .catch(() => {})
    );
    requests.push(
      fetchFromOrigin(origin, '-trending', pageSize, startTrending)
        .then(absorbBatch)
        .catch(() => {})
    );
    requests.push(
      fetchFromOrigin(origin, '-views', pageSize, startHistoric)
        .then(absorbBatch)
        .catch(() => {})
    );
  });

  await Promise.allSettled(requests);

  // If a language/category filter returned too few videos on randomized deeper pages,
  // pull start=0 across both historic (-views) and recent (-publishedAt) so dozens of videos appear
  if (progressiveMerged.length < 15) {
    const refillRequests: Array<Promise<void>> = [];
    origins.forEach((origin) => {
      refillRequests.push(
        fetchFromOrigin(origin, '-views', pageSize, 0)
          .then(absorbBatch)
          .catch(() => {})
      );
      refillRequests.push(
        fetchFromOrigin(origin, '-publishedAt', pageSize, 0)
          .then(absorbBatch)
          .catch(() => {})
      );
    });
    await Promise.allSettled(refillRequests);
  }

  return shouldRandomize ? shufflePeerTubeVideos(progressiveMerged) : [...progressiveMerged];
}

export async function fetchPeerTubeShortVideos(
  instanceOrigin: string,
  token?: string,
  count = 50,
  languageCode?: string | null,
  options?: {
    onProgress?: (partialVideos: PeerTubeVideo[]) => void;
    categoryId?: number | null;
  }
): Promise<PeerTubeVideo[]> {
  const origins = shufflePeerTubeVideos(
    Array.from(new Set([instanceOrigin, ...PUBLIC_PEERTUBE_FEDIVERSE_INSTANCES]))
  );
  const categoryId = options?.categoryId ?? null;

  const randomInt = (min: number, max: number): number =>
    Math.floor(Math.random() * (max - min + 1)) + min;

  const FLUXO_SORT_MODES = ['-publishedAt', '-views', '-likes'] as const;

  const queryVideos = async (
    origin: string,
    opts: { sort: string; lang?: string | null; start: number }
  ): Promise<PeerTubeVideo[]> => {
    const runQuery = async (start: number): Promise<PeerTubeVideo[]> => {
      const params = new URLSearchParams({
        count: String(count),
        start: String(start),
        sort: opts.sort,
        nsfw: 'false',
        isLive: 'false',
      });
      if (opts.lang && opts.lang !== 'all') {
        params.set('languageOneOf', opts.lang);
      }
      if (categoryId !== null && categoryId !== undefined) {
        params.set('categoryOneOf', String(categoryId));
      }
      const { data } = await peerTubePublicGetRequest<{ data: PeerTubeVideo[] }>(
        origin,
        `/api/v1/videos?${params.toString()}`,
        {
          token,
          timeoutMs: PEERTUBE_REQUEST_TIMEOUT_MS,
        }
      );
      markPeerTubeHostReachable(origin, true);
      const list = Array.isArray(data?.data) ? data.data : [];
      return list
        .filter((v) => !v.isLive)
        .map((v) => normalizePeerTubeVideo(v, origin))
        .filter((v) => isPlayablePublicPeerTubeVideo(v));
    };

    const batch = await runQuery(opts.start);
    if (batch.length === 0 && opts.start > 35) {
      const midFallback = await runQuery(randomInt(0, 30));
      if (midFallback.length > 0) return midFallback;
      return runQuery(0);
    }
    if (batch.length === 0 && opts.start > 0) {
      return runQuery(0);
    }
    return batch;
  };

  const runDiscovery = async (
    lang: string | null | undefined,
    emitProgress: boolean,
    excludeKeys?: Set<string>
  ): Promise<PeerTubeVideo[]> => {
    const seen = new Set<string>(excludeKeys ? Array.from(excludeKeys) : []);
    const collected: PeerTubeVideo[] = [];
    const progressiveEmitted: PeerTubeVideo[] = [];
    let absorbedBatches = 0;

    const absorb = (batch: PeerTubeVideo[]) => {
      if (batch.length === 0) return;
      const shuffled = shufflePeerTubeVideos(batch);
      let newlyAdded = 0;

      for (const v of shuffled) {
        const key = v.uuid || v.url || `${v.instanceOrigin}:${v.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        collected.push(v);
        progressiveEmitted.push(v);
        newlyAdded += 1;
      }

      if (newlyAdded > 0) {
        absorbedBatches += 1;
        // Wait until at least 2 parallel batches arrive (or enough diversity) before the first paint
        // so even the very first Fluxo slide mixes eras & instances cleanly.
        if (
          emitProgress &&
          progressiveEmitted.length > 0 &&
          (absorbedBatches >= 2 || progressiveEmitted.length >= 25)
        ) {
          options?.onProgress?.(enforceNoConsecutiveChannel(progressiveEmitted));
        }
      }
    };

    const tasks: Array<Promise<void>> = [];
    origins.forEach((origin) => {
      // Shuffle the 3 sort modes per instance and pair with 3 distinct era offset buckets:
      // recent (0..30), medium-age (40..120), and deep archive (130..300) in parallel.
      const sorts = shufflePeerTubeVideos([...FLUXO_SORT_MODES]);
      const eraStarts = [
        randomInt(0, 30),
        randomInt(40, 120),
        randomInt(130, 300),
      ];

      eraStarts.forEach((startOffset, idx) => {
        tasks.push(
          queryVideos(origin, {
            sort: sorts[idx % sorts.length],
            lang,
            start: startOffset,
          })
            .then(absorb)
            .catch(() => {})
        );
      });
    });

    await Promise.allSettled(tasks);
    return enforceNoConsecutiveChannel(collected);
  };

  const hasPriorityLang = Boolean(languageCode && languageCode !== 'all');
  const primaryPool = await runDiscovery(languageCode, true);

  if (!hasPriorityLang) {
    return enforceNoConsecutiveChannel(primaryPool);
  }

  // Priority language appears first (Fisher-Yates shuffled, no consecutive channel repeats);
  // supplement with other languages (also shuffled & non-repeating, including across the boundary).
  const primaryOrdered = enforceNoConsecutiveChannel(primaryPool);
  const primaryKeys = new Set(primaryOrdered.map((v) => v.uuid || v.url || `${v.instanceOrigin}:${v.id}`));
  const secondaryPool = await runDiscovery('all', primaryOrdered.length === 0, primaryKeys);
  const secondaryOrdered = enforceNoConsecutiveChannel(
    secondaryPool,
    primaryOrdered[primaryOrdered.length - 1] || null
  );

  return [...primaryOrdered, ...secondaryOrdered];
}

export async function fetchPeerTubeMyVideos(
  session: PeerTubeSession,
  count = 25,
  timeoutMs = 8000
): Promise<PeerTubeVideo[]> {
  const origin = session.instanceOrigin;
  const normalizeList = (rawList: unknown[]): PeerTubeVideo[] =>
    rawList
      .map((row) => unwrapPeerTubeVideoEntry(row))
      .filter((v): v is PeerTubeVideo => Boolean(v && !v.isLive))
      .map((v) => normalizePeerTubeVideo(v, origin));

  // 1. Primary authenticated endpoint: GET /api/v1/users/me/videos
  try {
    const { data } = await fediverseRequest<{ data: unknown[] }>(
      origin,
      `/api/v1/users/me/videos?count=${count}&sort=-createdAt&isLive=false`,
      { token: session.accessToken, timeoutMs }
    );
    const list = Array.isArray(data?.data) ? normalizeList(data.data) : [];
    if (list.length > 0) {
      return list;
    }
  } catch (err) {
    if (err instanceof FediverseApiError && err.status === 401 && session.refreshToken) {
      const refreshed = await refreshPeerTubeAccessToken(session);
      if (refreshed?.accessToken) {
        try {
          const { data } = await fediverseRequest<{ data: unknown[] }>(
            origin,
            `/api/v1/users/me/videos?count=${count}&sort=-createdAt&isLive=false`,
            { token: refreshed.accessToken, timeoutMs }
          );
          const list = Array.isArray(data?.data) ? normalizeList(data.data) : [];
          if (list.length > 0) return list;
        } catch {
          // Fall through to public endpoints
        }
      }
    }
  }

  // 2. Fallback: GET /api/v1/accounts/<username>/videos (works even without private scope)
  const username = session.account?.username?.trim();
  if (username) {
    try {
      const { data } = await peerTubePublicGetRequest<{ data: unknown[] }>(
        origin,
        `/api/v1/accounts/${encodeURIComponent(username)}/videos?count=${count}&sort=-publishedAt&isLive=false`,
        { timeoutMs }
      );
      const list = Array.isArray(data?.data) ? normalizeList(data.data) : [];
      if (list.length > 0) {
        return list;
      }
    } catch {
      // Fall through to channel videos fallback
    }
  }

  // 3. Secondary fallback: first user channel's public videos
  const firstChannelName = session.channels?.[0]?.name?.trim();
  if (firstChannelName) {
    try {
      const { data } = await peerTubePublicGetRequest<{ data: unknown[] }>(
        origin,
        `/api/v1/video-channels/${encodeURIComponent(firstChannelName)}/videos?count=${count}&sort=-publishedAt&isLive=false`,
        { timeoutMs }
      );
      return Array.isArray(data?.data) ? normalizeList(data.data) : [];
    } catch {
      return [];
    }
  }

  return [];
}

export async function fetchPeerTubeMyHistory(
  session: PeerTubeSession,
  count = 20,
  timeoutMs = 8000
): Promise<Array<PeerTubeVideo & { watchedAt?: string }>> {
  const run = async (token: string) => {
    const { data } = await fediverseRequest<{ data: unknown[] }>(
      session.instanceOrigin,
      `/api/v1/users/me/history/videos?count=${count}`,
      { token, timeoutMs }
    );
    const list = Array.isArray(data?.data) ? data.data : [];
    const results: Array<PeerTubeVideo & { watchedAt?: string }> = [];
    for (const row of list) {
      const video = unwrapPeerTubeVideoEntry(row);
      if (!video) continue;
      const rowObj = row as { updatedAt?: string; createdAt?: string };
      const normalized = normalizePeerTubeVideo(video, session.instanceOrigin);
      results.push({
        ...normalized,
        watchedAt:
          rowObj.updatedAt ||
          (video as PeerTubeVideo & { updatedAt?: string }).updatedAt ||
          rowObj.createdAt ||
          normalized.publishedAt,
      });
    }
    return results;
  };

  try {
    return await run(session.accessToken);
  } catch (err) {
    if (err instanceof FediverseApiError && err.status === 401 && session.refreshToken) {
      const refreshed = await refreshPeerTubeAccessToken(session);
      if (refreshed?.accessToken) {
        return run(refreshed.accessToken);
      }
    }
    throw err;
  }
}

export interface PeerTubeUserNotification {
  id: number;
  type: number;
  read?: boolean;
  createdAt?: string;
  updatedAt?: string;
  video?: PeerTubeVideo | null;
  comment?: {
    id?: number;
    text?: string;
    account?: { name?: string; displayName?: string; host?: string };
    video?: PeerTubeVideo | null;
  } | null;
  actorFollow?: {
    follower?: { name?: string; displayName?: string; host?: string; url?: string };
  } | null;
  videoImport?: { video?: PeerTubeVideo | null } | null;
}

export async function fetchPeerTubeNotifications(
  session: PeerTubeSession,
  count = 20,
  timeoutMs = 7000
): Promise<PeerTubeUserNotification[]> {
  const run = async (token: string) => {
    const { data } = await fediverseRequest<{ data: PeerTubeUserNotification[] }>(
      session.instanceOrigin,
      `/api/v1/users/me/notifications?count=${Math.max(1, Math.min(count, 40))}`,
      { token, timeoutMs }
    );
    const list = Array.isArray(data?.data) ? data.data : [];
    return list.map((n) => ({
      ...n,
      video: n.video ? normalizePeerTubeVideo(n.video, session.instanceOrigin) : null,
      comment: n.comment
        ? {
            ...n.comment,
            video: n.comment.video
              ? normalizePeerTubeVideo(n.comment.video, session.instanceOrigin)
              : null,
          }
        : null,
    }));
  };

  try {
    return await run(session.accessToken);
  } catch (err) {
    if (err instanceof FediverseApiError && err.status === 401 && session.refreshToken) {
      const refreshed = await refreshPeerTubeAccessToken(session);
      if (refreshed?.accessToken) {
        return run(refreshed.accessToken);
      }
    }
    throw err;
  }
}

export async function uploadPeerTubeVideo(
  session: PeerTubeSession,
  payload: {
    videoFile: File;
    thumbnailFile?: File | null;
    channelId: number;
    name: string;
    description?: string;
    category?: number;
    privacy: number;
    tags?: string[];
  }
): Promise<{ id: number; uuid: string }> {
  const formData = new FormData();
  formData.append('videofile', payload.videoFile);
  formData.append('channelId', String(payload.channelId));
  formData.append('name', payload.name.trim());
  formData.append('privacy', String(payload.privacy));
  if (payload.description?.trim()) {
    formData.append('description', payload.description.trim());
  }
  if (payload.category) {
    formData.append('category', String(payload.category));
  }
  if (payload.tags && payload.tags.length > 0) {
    payload.tags.slice(0, 5).forEach((t) => {
      if (t.trim()) formData.append('tags[]', t.trim());
    });
  }
  if (payload.thumbnailFile) {
    formData.append('thumbnailfile', payload.thumbnailFile);
  }

  try {
    const resp = await fetch(`${session.instanceOrigin}/api/v1/videos/upload`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${session.accessToken}`,
      },
      body: formData,
    });

    if (resp.ok) {
      const json = (await resp.json()) as { video?: { id: number; uuid: string } };
      if (json?.video?.uuid) return json.video;
      throw new FediverseApiError('Resposta inválida ao enviar o vídeo.', resp.status);
    } else {
      const errData = (await resp.json().catch(() => ({}))) as { detail?: string; error?: string };
      throw new FediverseApiError(
        friendlyStatusError(resp.status, session.instanceOrigin, errData.detail || errData.error),
        resp.status
      );
    }
  } catch (err) {
    if (err instanceof FediverseApiError) throw err;
    throw new FediverseApiError(
      err instanceof Error ? err.message : 'Não foi possível enviar o vídeo.',
      0,
      true
    );
  }
}

const peerTubeDetailsCache = new Map<string, PeerTubeVideo>();
const peerTubeMp4UrlCache = new Map<string, string>();
const peerTubeStreamCache = new Map<string, PeerTubeResolvedStream>();

function buildPeerTubeVideoCacheKey(instanceOrigin: string, videoUuid: string): string {
  return `${instanceOrigin.replace(/\/+$/, '').toLowerCase()}::${videoUuid}`;
}

function getPeerTubeVideoStableUuid(video: PeerTubeVideo): string | null {
  const uuid = typeof video.uuid === 'string' ? video.uuid.trim() : '';
  if (uuid) return uuid;
  const shortUuid = typeof video.shortUUID === 'string' ? video.shortUUID.trim() : '';
  return shortUuid || null;
}

/**
 * Returns ordered unique candidate origins for `GET https://<origin>/api/v1/videos/<uuid>`:
 * 1. The listing origin (`video.instanceOrigin`) and `new URL(video.url).origin` (same instance where listed).
 * 2. Fallback to `https://${video.account.host}` and `https://${video.channel.host}` if primary fails.
 */
function buildPeerTubeDetailsOriginCandidates(video: PeerTubeVideo): string[] {
  const origins: string[] = [];
  const pushOrigin = (raw?: string | null) => {
    if (!raw || typeof raw !== 'string') return;
    const trimmed = raw.trim();
    if (!trimmed) return;
    let normalized = '';
    try {
      const parsed = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        normalized = parsed.origin.replace(/\/+$/, '');
      }
    } catch {
      return;
    }
    if (normalized && !origins.includes(normalized)) {
      origins.push(normalized);
    }
  };

  // Primary: instance where the item was listed & canonical video.url origin
  pushOrigin(video.instanceOrigin);
  if (video.url) {
    pushOrigin(video.url);
  }
  // Fallback: account.host, then channel.host
  if (video.account?.host) {
    pushOrigin(`https://${video.account.host}`);
  }
  if (video.channel?.host) {
    pushOrigin(`https://${video.channel.host}`);
  }
  return origins;
}

export function getCachedPeerTubeVideoDetails(
  instanceOrigin: string,
  videoIdOrUuid: string | number
): PeerTubeVideo | null {
  const idStr = String(videoIdOrUuid);
  return (
    peerTubeDetailsCache.get(buildPeerTubeVideoCacheKey(instanceOrigin, idStr)) ||
    peerTubeDetailsCache.get(`${instanceOrigin.replace(/\/+$/, '')}::${idStr}`) ||
    peerTubeDetailsCache.get(`uuid::${idStr}`) ||
    null
  );
}

export function getCachedPeerTubeStream(video: PeerTubeVideo): PeerTubeResolvedStream | null {
  const uuid = getPeerTubeVideoStableUuid(video);
  if (!uuid) return null;
  const cachedByUuid = peerTubeStreamCache.get(`uuid::${uuid}`);
  if (cachedByUuid) return cachedByUuid;

  const origins = buildPeerTubeDetailsOriginCandidates(video);
  for (const origin of origins) {
    const cached = peerTubeStreamCache.get(buildPeerTubeVideoCacheKey(origin, uuid));
    if (cached) return cached;
  }

  const inline = extractPeerTubeDirectStream(video).bestStream;
  if (inline) {
    peerTubeStreamCache.set(`uuid::${uuid}`, inline);
    if (origins[0]) {
      peerTubeStreamCache.set(buildPeerTubeVideoCacheKey(origins[0], uuid), inline);
    }
    return inline;
  }
  return null;
}

export function getCachedPeerTubeMp4Url(video: PeerTubeVideo): string | null {
  const cachedStream = getCachedPeerTubeStream(video);
  if (cachedStream) return cachedStream.url;
  const uuid = getPeerTubeVideoStableUuid(video);
  if (!uuid) return null;
  const origins = buildPeerTubeDetailsOriginCandidates(video);
  for (const origin of origins) {
    const cached = peerTubeMp4UrlCache.get(buildPeerTubeVideoCacheKey(origin, uuid));
    if (cached) return cached;
  }
  return null;
}

export async function fetchPeerTubeVideoDetails(
  instanceOrigin: string,
  videoIdOrUuid: string | number,
  token?: string,
  timeoutMs = 6000,
  forceRefresh = false,
  externalSignal?: AbortSignal
): Promise<PeerTubeVideo> {
  const cleanOrigin = instanceOrigin.replace(/\/+$/, '');
  const idStr = String(videoIdOrUuid);
  const cacheKey = buildPeerTubeVideoCacheKey(cleanOrigin, idStr);
  if (!forceRefresh) {
    const cached = peerTubeDetailsCache.get(cacheKey);
    if (cached) return cached;
  }

  const boundedTimeoutMs = Math.min(Math.max(timeoutMs, 1000), 6000);
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer = window.setTimeout(() => controller.abort(), boundedTimeoutMs);

  try {
    const { data } = await peerTubePublicGetRequest<PeerTubeVideo>(
      cleanOrigin,
      `/api/v1/videos/${encodeURIComponent(idStr)}`,
      { token, timeoutMs: boundedTimeoutMs, signal: controller.signal }
    );
    if (!data || (!data.uuid && !data.shortUUID)) {
      throw new Error('empty_video_payload');
    }
    if ((data as PeerTubeVideo & { isLive?: boolean }).isLive === true) {
      throw new Error('video_is_live');
    }
    const full = normalizePeerTubeVideo(data, cleanOrigin);
    markPeerTubeHostReachable(full.instanceOrigin, true);
    peerTubeDetailsCache.set(cacheKey, full);
    const stableUuid = getPeerTubeVideoStableUuid(full);
    if (stableUuid) {
      peerTubeDetailsCache.set(buildPeerTubeVideoCacheKey(full.instanceOrigin, stableUuid), full);
      peerTubeDetailsCache.set(`uuid::${stableUuid}`, full);
    }
    const { bestStream } = extractPeerTubeDirectStream(full);
    if (bestStream) {
      peerTubeStreamCache.set(cacheKey, bestStream);
      peerTubeMp4UrlCache.set(cacheKey, bestStream.url);
      if (stableUuid) {
        peerTubeStreamCache.set(`uuid::${stableUuid}`, bestStream);
        peerTubeMp4UrlCache.set(
          buildPeerTubeVideoCacheKey(full.instanceOrigin, stableUuid),
          bestStream.url
        );
      }
    }
    return full;
  } finally {
    window.clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

/**
 * Dedicated cached PeerTube stream resolver (MP4 progressive -> HLS .m3u8 -> playlist file fallback):
 * - Always requests `GET https://<origin>/api/v1/videos/<uuid>` using `video.uuid` / `video.shortUUID`
 *   (NEVER numeric `id`).
 * - Tries the listing instance origin first (`video.instanceOrigin` / `new URL(video.url).origin`),
 *   falling back to `video.account.host` / `video.channel.host` if primary fails.
 * - Enforces a strict max 6-second timeout (`AbortController`) per attempt.
 * - Logs `console.warn('[Fluxo]', { uuid, host, reason })` on failure for quick diagnosis.
 */
export async function resolvePeerTubePlayableStream(
  video: PeerTubeVideo,
  token?: string,
  options?: { timeoutMs?: number; forceRefresh?: boolean; signal?: AbortSignal }
): Promise<{ stream: PeerTubeResolvedStream | null; details: PeerTubeVideo | null; reason?: string }> {
  const uuid = getPeerTubeVideoStableUuid(video);
  const origins = buildPeerTubeDetailsOriginCandidates(video);

  if (!uuid || origins.length === 0) {
    console.warn('[Fluxo]', {
      uuid: uuid || String(video.id ?? ''),
      host: origins[0] || video.instanceOrigin || '',
      reason: 'missing_uuid_or_origin',
    });
    return { stream: null, details: null, reason: 'missing_uuid_or_origin' };
  }

  const forceRefresh = Boolean(options?.forceRefresh);
  if (!forceRefresh) {
    const cachedStream = getCachedPeerTubeStream(video);
    if (cachedStream) {
      const cachedDetails = getCachedPeerTubeVideoDetails(origins[0], uuid);
      return { stream: cachedStream, details: cachedDetails };
    }
  } else {
    peerTubeStreamCache.delete(`uuid::${uuid}`);
    for (const origin of origins) {
      const k = buildPeerTubeVideoCacheKey(origin, uuid);
      peerTubeStreamCache.delete(k);
      peerTubeMp4UrlCache.delete(k);
    }
  }

  const timeoutMs = Math.min(options?.timeoutMs ?? 6000, 6000);
  let lastReason = 'unknown';
  let lastHost = origins[0];

  for (const origin of origins) {
    if (options?.signal?.aborted) {
      return { stream: null, details: null, reason: 'aborted' };
    }
    lastHost = origin;
    try {
      const full = await fetchPeerTubeVideoDetails(
        origin,
        uuid,
        canSendPeerTubeAuth(`${origin}/api/v1/videos/${encodeURIComponent(uuid)}`, token)
          ? token
          : undefined,
        timeoutMs,
        forceRefresh,
        options?.signal
      );
      const { bestStream } = extractPeerTubeDirectStream(full);
      if (bestStream) {
        const resolved: PeerTubeResolvedStream = {
          ...bestStream,
          host: origin,
        };
        peerTubeStreamCache.set(`uuid::${uuid}`, resolved);
        peerTubeStreamCache.set(buildPeerTubeVideoCacheKey(origin, uuid), resolved);
        peerTubeMp4UrlCache.set(buildPeerTubeVideoCacheKey(origin, uuid), resolved.url);
        return { stream: resolved, details: full };
      }
      lastReason = 'no_playable_stream_in_details';
    } catch (err) {
      if (options?.signal?.aborted) {
        return { stream: null, details: null, reason: 'aborted' };
      }
      if (err instanceof FediverseApiError) {
        lastReason = err.status > 0 ? `HTTP_${err.status}` : err.message || 'network_error';
        if (err.status === 0 || err.status === 403 || err.status >= 500) {
          markPeerTubeHostSlow(origin);
        }
      } else if (err instanceof DOMException && err.name === 'AbortError') {
        lastReason = 'timeout_6s';
        markPeerTubeHostSlow(origin);
      } else if (err instanceof Error) {
        lastReason = err.message || 'fetch_error';
        markPeerTubeHostSlow(origin);
      } else {
        lastReason = String(err || 'fetch_error');
      }
    }
  }

  console.warn('[Fluxo]', { uuid, host: lastHost, reason: lastReason });
  return { stream: null, details: null, reason: lastReason };
}

export async function resolvePeerTubePlayableMp4Url(
  video: PeerTubeVideo,
  token?: string,
  options?: { timeoutMs?: number; forceRefresh?: boolean; signal?: AbortSignal }
): Promise<{ mp4Url: string | null; details: PeerTubeVideo | null }> {
  const res = await resolvePeerTubePlayableStream(video, token, options);
  return {
    mp4Url: res.stream?.url || null,
    details: res.details,
  };
}

// =========================================================================
// SINGLETON LIGHTWEIGHT FLUXO WARM-UP (LIST PAGE 0 + VIDEO 0 STREAM + THUMB 0)
// =========================================================================

const DEFAULT_FLUXO_PUBLIC_ORIGIN = 'https://clip.place';
const FLUXO_WARM_SWR_TTL_MS = 10 * 60 * 1000;

interface FluxoWarmCacheEntry {
  cacheKey: string;
  videos: PeerTubeVideo[];
  warmedAt: number;
}

const fluxoWarmCache = new Map<string, FluxoWarmCacheEntry>();
const fluxoWarmInFlight = new Map<string, Promise<PeerTubeVideo[]>>();
let fluxoWarmSessionDoneKey: string | null = null;
let fluxoWarmGeneration = 0;
const fluxoWarmPreloadedImages = new Set<HTMLImageElement>();

export function invalidateFluxoWarmCache(cacheKey?: string): void {
  fluxoWarmGeneration += 1;
  if (cacheKey) {
    fluxoWarmCache.delete(cacheKey);
    fluxoWarmInFlight.delete(cacheKey);
    if (fluxoWarmSessionDoneKey === cacheKey) {
      fluxoWarmSessionDoneKey = null;
    }
    return;
  }
  fluxoWarmCache.clear();
  fluxoWarmInFlight.clear();
  fluxoWarmSessionDoneKey = null;
}

export function buildFluxoCacheKey(
  instanceOrigin: string,
  categoryId?: number | null,
  languageCode?: string | null
): string {
  const origin = (instanceOrigin || DEFAULT_FLUXO_PUBLIC_ORIGIN).replace(/\/+$/, '');
  const lang = languageCode && languageCode.trim() ? languageCode.trim() : 'all';
  return `${origin}|${categoryId ?? 'all'}|${lang}`;
}

export function getWarmedFluxoVideos(cacheKey: string): PeerTubeVideo[] | null {
  const entry = fluxoWarmCache.get(cacheKey);
  if (!entry || entry.videos.length === 0) return null;
  if (Date.now() - entry.warmedAt > FLUXO_WARM_SWR_TTL_MS) {
    fluxoWarmCache.delete(cacheKey);
    return null;
  }
  return entry.videos;
}

export function getInFlightFluxoWarmUp(cacheKey: string): Promise<PeerTubeVideo[]> | null {
  return fluxoWarmInFlight.get(cacheKey) || null;
}

/**
 * Lightweight singleton warm-up for the vertical Fluxo feed (never mounts any `<video>` element):
 * 1. Fetches page 0 of the Fluxo listing in the background and saves it in memory cache.
 * 2. Shuffles with `shufflePeerTubeVideos` and applies `enforceNoConsecutiveChannel`.
 * 3. Resolves ONLY index 0's playable stream (`GET /api/v1/videos/:uuid` via clean host-safe fetch)
 *    and caches it in `peerTubeStreamCache`.
 * 4. Preloads index 0's direct thumbnail in browser memory via `new Image()` (`referrerPolicy = 'no-referrer'`).
 */
export function warmUpFluxo(options?: {
  instanceOrigin?: string;
  token?: string;
  languageCode?: string | null;
  categoryId?: number | null;
}): Promise<PeerTubeVideo[]> {
  try {
    const storedSession = loadFediverseSessions().peertube;
    const effectiveOrigin = (
      options?.instanceOrigin ||
      storedSession?.instanceOrigin ||
      DEFAULT_FLUXO_PUBLIC_ORIGIN
    ).replace(/\/+$/, '');
    const effectiveToken = options?.token ?? storedSession?.accessToken;
    const effectiveLang =
      options?.languageCode !== undefined ? options.languageCode : loadVideoContentLang();
    const effectiveCategoryId = options?.categoryId ?? null;
    const cacheKey = buildFluxoCacheKey(effectiveOrigin, effectiveCategoryId, effectiveLang);

    // Respect SWR cache if already warm and fresh
    const existingWarm = getWarmedFluxoVideos(cacheKey);
    if (existingWarm && existingWarm.length > 0) {
      return Promise.resolve(existingWarm);
    }

    // Singleton guard: deduplicate concurrent or repeated calls for the same session key
    const inFlight = fluxoWarmInFlight.get(cacheKey);
    if (inFlight) return inFlight;
    if (fluxoWarmSessionDoneKey === cacheKey) {
      return Promise.resolve([]);
    }
    fluxoWarmSessionDoneKey = cacheKey;
    const runGen = fluxoWarmGeneration;

    const task = (async (): Promise<PeerTubeVideo[]> => {
      try {
        const page = await fetchPeerTubeFluxoCandidatesPage(effectiveOrigin, effectiveToken, {
          pageIndex: 0,
          languageCode: effectiveLang,
          categoryId: effectiveCategoryId,
          timeoutMs: 4500,
        });

        // Abort writing stale warm-up if filters/caches were invalidated while in-flight
        if (runGen !== fluxoWarmGeneration) {
          return [];
        }

        const confirmed: PeerTubeVideo[] = [];
        const rest: PeerTubeVideo[] = [];
        const seen = new Set<string>();
        for (const item of page.candidates) {
          const v = item.video;
          const k = v.uuid || v.url || `${v.instanceOrigin}:${v.id}`;
          if (seen.has(k)) continue;
          seen.add(k);
          if (item.confirmedVertical) confirmed.push(v);
          else rest.push(v);
        }

        const orderedConfirmed = enforceNoConsecutiveChannel(shufflePeerTubeVideos(confirmed));
        const orderedRest = enforceNoConsecutiveChannel(
          shufflePeerTubeVideos(rest),
          orderedConfirmed[orderedConfirmed.length - 1] || null
        );
        const ordered = [...orderedConfirmed, ...orderedRest];
        if (ordered.length === 0) {
          if (fluxoWarmSessionDoneKey === cacheKey) fluxoWarmSessionDoneKey = null;
          return [];
        }

        fluxoWarmCache.set(cacheKey, {
          cacheKey,
          videos: ordered,
          warmedAt: Date.now(),
        });

        const firstVideo = ordered[0];
        if (firstVideo) {
          // Preload ONLY video 0's direct thumbnail in memory (no <video> mounted)
          if (typeof Image !== 'undefined') {
            const candidates = getVideoThumbnailCandidates(firstVideo, firstVideo.instanceOrigin);
            const firstThumb = candidates[0];
            if (firstThumb) {
              const img = new Image();
              img.decoding = 'async';
              img.referrerPolicy = 'no-referrer';
              const cleanup = () => {
                fluxoWarmPreloadedImages.delete(img);
              };
              img.onload = cleanup;
              img.onerror = cleanup;
              fluxoWarmPreloadedImages.add(img);
              img.src = firstThumb;
            }
          }

          // Resolve ONLY video 0's playable stream (index 0) and store in peerTubeStreamCache
          await resolvePeerTubePlayableStream(firstVideo, effectiveToken, {
            timeoutMs: 6000,
          }).catch(() => {});
        }

        return ordered;
      } catch {
        if (fluxoWarmSessionDoneKey === cacheKey) fluxoWarmSessionDoneKey = null;
        return [];
      } finally {
        if (runGen === fluxoWarmGeneration) {
          fluxoWarmInFlight.delete(cacheKey);
        }
      }
    })();

    fluxoWarmInFlight.set(cacheKey, task);
    return task;
  } catch {
    return Promise.resolve([]);
  }
}

export async function fetchPeerTubeComments(
  instanceOrigin: string,
  videoIdOrUuid: string | number,
  token?: string
): Promise<PeerTubeComment[]> {
  const { data } = await peerTubePublicGetRequest<{ data: PeerTubeComment[] }>(
    instanceOrigin,
    `/api/v1/videos/${encodeURIComponent(String(videoIdOrUuid))}/comment-threads?count=25&sort=-createdAt`,
    { token, timeoutMs: PEERTUBE_REQUEST_TIMEOUT_MS }
  );
  return Array.isArray(data?.data) ? data.data : [];
}

interface RawPeerTubeCommentTreeNode {
  comment: PeerTubeComment;
  children?: RawPeerTubeCommentTreeNode[];
}

function flattenPeerTubeCommentTreeNode(node: RawPeerTubeCommentTreeNode): PeerTubeComment {
  return {
    ...node.comment,
    children: Array.isArray(node.children)
      ? node.children
          .filter((child) => child?.comment && !child.comment.isDeleted)
          .map(flattenPeerTubeCommentTreeNode)
      : [],
  };
}

export async function fetchPeerTubeCommentThread(
  instanceOrigin: string,
  videoIdOrUuid: string | number,
  threadId: number,
  token?: string
): Promise<PeerTubeComment | null> {
  try {
    const { data } = await peerTubePublicGetRequest<RawPeerTubeCommentTreeNode>(
      instanceOrigin,
      `/api/v1/videos/${encodeURIComponent(String(videoIdOrUuid))}/comment-threads/${threadId}`,
      { token, timeoutMs: PEERTUBE_REQUEST_TIMEOUT_MS }
    );
    if (!data?.comment) return null;
    return flattenPeerTubeCommentTreeNode(data);
  } catch {
    return null;
  }
}

const localPeerTubeVideoIdCache = new Map<string, string | number>();

async function peerTubeAuthWriteRequest<T>(
  session: PeerTubeSession,
  path: string,
  method: 'POST' | 'PUT' | 'DELETE',
  body?: unknown,
  timeoutMs = 10000
): Promise<T> {
  const cleanOrigin = session.instanceOrigin.replace(/\/+$/, '');
  const targetUrl = `${cleanOrigin}${path}`;

  const runOnce = async (token: string) => {
    const resp = await nativeCorsHttpRequest({
      url: targetUrl,
      method,
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      timeoutMs,
    });
    return resp;
  };

  let resp = await runOnce(session.accessToken);
  if (resp.status === 401) {
    const refreshed = await refreshPeerTubeAccessToken(session);
    if (refreshed?.accessToken) {
      resp = await runOnce(refreshed.accessToken);
    }
  }

  if (resp.status < 200 || resp.status >= 300) {
    const errObj = (resp.data && typeof resp.data === 'object' ? resp.data : {}) as {
      error?: string;
      detail?: string;
      error_msg?: string;
    };
    throw new FediverseApiError(
      friendlyStatusError(
        resp.status,
        cleanOrigin,
        errObj.error || errObj.detail || errObj.error_msg
      ),
      resp.status,
      resp.status === 0
    );
  }

  return resp.data as T;
}

/**
 * Resolves the local video ID/UUID on the user's connected PeerTube instance so federated
 * interactions (`PUT /api/v1/videos/{localId}/rate`, `POST /api/v1/videos/{localId}/comment-threads`)
 * work even when the video originates from another PeerTube instance.
 */
export async function resolveLocalPeerTubeVideoId(
  video: PeerTubeVideo,
  session: PeerTubeSession
): Promise<string | number> {
  const loggedOrigin = session.instanceOrigin.replace(/\/+$/, '');
  const loggedHost = getHostFromOrigin(loggedOrigin).toLowerCase();
  const videoOrigin = (
    resolvePeerTubeVideoOrigin(video, video.instanceOrigin) ||
    video.instanceOrigin ||
    ''
  ).replace(/\/+$/, '');
  const videoHost = videoOrigin ? getHostFromOrigin(videoOrigin).toLowerCase() : '';

  // Same instance — local UUID/ID is already valid directly
  if (!videoHost || videoHost === loggedHost) {
    return video.uuid || video.id;
  }

  const canonicalUrl =
    video.url && /^https?:\/\//i.test(video.url)
      ? video.url
      : videoOrigin && (video.shortUUID || video.uuid)
      ? `${videoOrigin}/w/${video.shortUUID || video.uuid}`
      : '';

  const cacheKey = `${loggedHost}::${video.uuid || canonicalUrl || video.id}`;
  const cached = localPeerTubeVideoIdCache.get(cacheKey);
  if (cached !== undefined) return cached;

  if (canonicalUrl) {
    const searchUrl = `${loggedOrigin}/api/v1/search/videos?search=${encodeURIComponent(canonicalUrl)}&count=5`;
    const runSearch = async (token: string) =>
      nativeCorsHttpRequest({
        url: searchUrl,
        method: 'GET',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
        },
        timeoutMs: 8000,
      });

    try {
      let resp = await runSearch(session.accessToken);
      if (resp.status === 401) {
        const refreshed = await refreshPeerTubeAccessToken(session);
        if (refreshed?.accessToken) {
          resp = await runSearch(refreshed.accessToken);
        }
      }
      if (resp.status >= 200 && resp.status < 300) {
        const payload = resp.data as { data?: Array<{ id?: number; uuid?: string; url?: string }> } | null;
        const list = Array.isArray(payload?.data) ? payload.data : [];
        const match =
          list.find((item) => item?.uuid && video.uuid && item.uuid === video.uuid) ||
          list.find((item) => item?.url && item.url === canonicalUrl) ||
          list[0];
        const resolved = match?.id ?? match?.uuid;
        if (resolved !== undefined && resolved !== null && String(resolved).trim() !== '') {
          localPeerTubeVideoIdCache.set(cacheKey, resolved);
          return resolved;
        }
      }
    } catch {
      // Fall through to direct UUID fallback
    }
  }

  return video.uuid || video.id;
}

export async function postPeerTubeComment(
  session: PeerTubeSession,
  videoIdOrUuid: string | number,
  text: string,
  replyToCommentId?: number
): Promise<PeerTubeComment> {
  const cleanText = text.trim();
  const encodedVideo = encodeURIComponent(String(videoIdOrUuid));
  const path = replyToCommentId
    ? `/api/v1/videos/${encodedVideo}/comments/${replyToCommentId}`
    : `/api/v1/videos/${encodedVideo}/comment-threads`;

  const data = await peerTubeAuthWriteRequest<{ comment?: PeerTubeComment } & PeerTubeComment>(
    session,
    path,
    'POST',
    { text: cleanText },
    10000
  );
  const created = data?.comment || data;
  return {
    id: created?.id || Date.now(),
    text: created?.text || cleanText,
    createdAt: created?.createdAt || new Date().toISOString(),
    threadId: created?.threadId,
    inReplyToCommentId: replyToCommentId ?? created?.inReplyToCommentId ?? null,
    totalReplies: 0,
    children: [],
    account: created?.account || {
      name: session.account.username,
      displayName: session.account.displayName || session.account.username,
      host: session.account.host,
    },
  };
}

export interface PeerTubePlaylist {
  id: number;
  uuid: string;
  displayName: string;
  videosLength: number;
  type?: { id: number; label: string };
  thumbnailPath?: string;
}

export interface PeerTubePlaylistVideoItem {
  playlistElementId: number;
  playlistId: number;
  video: PeerTubeVideo;
}

export async function ratePeerTubeVideo(
  session: PeerTubeSession,
  videoId: number | string,
  rating: 'like' | 'dislike' | 'none'
): Promise<void> {
  await peerTubeAuthWriteRequest(
    session,
    `/api/v1/videos/${encodeURIComponent(String(videoId))}/rate`,
    'PUT',
    { rating },
    10000
  );
}

export async function fetchPeerTubeMyVideoRating(
  session: PeerTubeSession,
  videoIdOrUuid: number | string
): Promise<'like' | 'dislike' | 'none'> {
  try {
    const { data } = await fediverseRequest<{ rating?: string }>(
      session.instanceOrigin,
      `/api/v1/users/me/videos/${encodeURIComponent(String(videoIdOrUuid))}/rating`,
      {
        method: 'GET',
        token: session.accessToken,
        timeoutMs: 4500,
      }
    );
    if (data?.rating === 'like' || data?.rating === 'dislike') {
      return data.rating;
    }
    return 'none';
  } catch {
    return 'none';
  }
}

export async function recordPeerTubeVideoView(
  session: PeerTubeSession,
  videoIdOrUuid: number | string,
  currentTime = 1
): Promise<void> {
  const encoded = encodeURIComponent(String(videoIdOrUuid));
  // Record in authenticated user's watch history (`GET /api/v1/users/me/history/videos`)
  await fediverseRequest(
    session.instanceOrigin,
    `/api/v1/users/me/videos/${encoded}/watching`,
    {
      method: 'PUT',
      token: session.accessToken,
      body: { currentTime: Math.max(1, Math.floor(currentTime)) },
      timeoutMs: 5000,
    }
  ).catch(() => {});

  // Also register a view hit on the video endpoint (best-effort)
  await fediverseRequest(
    session.instanceOrigin,
    `/api/v1/videos/${encoded}/views`,
    {
      method: 'POST',
      token: session.accessToken,
      body: { currentTime: Math.max(1, Math.floor(currentTime)) },
      timeoutMs: 4000,
    }
  ).catch(() => {});
}

export async function fetchPeerTubeMyPlaylists(
  session: PeerTubeSession,
  timeoutMs = 8000
): Promise<PeerTubePlaylist[]> {
  const username = session.account.username;
  const host = getHostFromOrigin(session.instanceOrigin);
  const paths = [
    `/api/v1/accounts/${encodeURIComponent(username)}/video-playlists?count=50`,
    `/api/v1/accounts/${encodeURIComponent(`${username}@${host}`)}/video-playlists?count=50`,
  ];

  let token = session.accessToken;
  let refreshedOnce = false;

  for (const path of paths) {
    try {
      const { data } = await fediverseRequest<{ data?: PeerTubePlaylist[] }>(
        session.instanceOrigin,
        path,
        {
          method: 'GET',
          token,
          timeoutMs,
        }
      );
      if (Array.isArray(data?.data)) {
        return data.data;
      }
    } catch (err) {
      if (err instanceof FediverseApiError && err.status === 401 && !refreshedOnce && session.refreshToken) {
        refreshedOnce = true;
        const refreshed = await refreshPeerTubeAccessToken(session);
        if (refreshed?.accessToken) {
          token = refreshed.accessToken;
          try {
            const { data } = await fediverseRequest<{ data?: PeerTubePlaylist[] }>(
              session.instanceOrigin,
              path,
              { method: 'GET', token, timeoutMs }
            );
            if (Array.isArray(data?.data)) return data.data;
          } catch {
            // Try next path
          }
        }
      }
    }
  }

  return [];
}

export async function createPeerTubePlaylist(
  session: PeerTubeSession,
  displayName: string
): Promise<PeerTubePlaylist> {
  const formData = new FormData();
  formData.append('displayName', displayName.trim());
  formData.append('privacy', '3'); // Private playlist

  const resp = await fetch(`${session.instanceOrigin}/api/v1/video-playlists`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${session.accessToken}`,
    },
    body: formData,
  });

  if (!resp.ok) {
    throw new FediverseApiError(
      friendlyStatusError(resp.status, session.instanceOrigin),
      resp.status
    );
  }

  const json = (await resp.json().catch(() => ({}))) as {
    videoPlaylist?: { id: number; uuid: string };
  };
  return {
    id: Number(json.videoPlaylist?.id || 0),
    uuid: String(json.videoPlaylist?.uuid || ''),
    displayName: displayName.trim(),
    videosLength: 0,
    type: { id: 1, label: 'Regular' },
  };
}

export async function fetchPeerTubePlaylistVideos(
  session: PeerTubeSession,
  playlistId: number | string,
  count = 50,
  timeoutMs = 5500
): Promise<PeerTubePlaylistVideoItem[]> {
  const { data } = await fediverseRequest<{
    data?: Array<{ id: number; video?: PeerTubeVideo | null }>;
  }>(
    session.instanceOrigin,
    `/api/v1/video-playlists/${encodeURIComponent(String(playlistId))}/videos?count=${count}`,
    {
      method: 'GET',
      token: session.accessToken,
      timeoutMs,
    }
  );
  const rows = Array.isArray(data?.data) ? data.data : [];
  const items: PeerTubePlaylistVideoItem[] = [];
  for (const row of rows) {
    if (!row?.video || !row.video.uuid) continue;
    items.push({
      playlistElementId: Number(row.id),
      playlistId: Number(playlistId),
      video: normalizePeerTubeVideo(row.video, session.instanceOrigin),
    });
  }
  return items;
}

export async function addVideoToPeerTubePlaylist(
  session: PeerTubeSession,
  playlistId: number | string,
  videoIdOrUuid: number | string
): Promise<number> {
  let numericVideoId: number | null =
    typeof videoIdOrUuid === 'number' && Number.isFinite(videoIdOrUuid)
      ? videoIdOrUuid
      : /^\d+$/.test(String(videoIdOrUuid))
        ? Number(videoIdOrUuid)
        : null;

  // PeerTube `/video-playlists/{id}/videos` requires the instance-local numeric `videoId`.
  if (numericVideoId === null) {
    const cleanOrigin = session.instanceOrigin.replace(/\/+$/, '');
    const lookupUrl = `${cleanOrigin}/api/v1/videos/${encodeURIComponent(String(videoIdOrUuid))}`;
    const runLookup = (token: string) =>
      nativeCorsHttpRequest({
        url: lookupUrl,
        method: 'GET',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
        },
        timeoutMs: 7000,
      });

    let resp = await runLookup(session.accessToken);
    if (resp.status === 401) {
      const refreshed = await refreshPeerTubeAccessToken(session);
      if (refreshed?.accessToken) {
        resp = await runLookup(refreshed.accessToken);
      }
    }
    const resolvedVideo = resp.data as { id?: number } | null;
    if (resp.status >= 200 && resp.status < 300 && resolvedVideo?.id && Number.isFinite(resolvedVideo.id)) {
      numericVideoId = Number(resolvedVideo.id);
    }
  }

  if (numericVideoId === null) {
    throw new FediverseApiError(
      'Este vídeo ainda não está indexado na sua instância do PeerTube.',
      404
    );
  }

  const data = await peerTubeAuthWriteRequest<{ videoPlaylistElement?: { id: number } }>(
    session,
    `/api/v1/video-playlists/${encodeURIComponent(String(playlistId))}/videos`,
    'POST',
    { videoId: numericVideoId },
    10000
  );

  return Number(data?.videoPlaylistElement?.id || 0);
}

export async function removeVideoFromPeerTubePlaylist(
  session: PeerTubeSession,
  playlistId: number | string,
  playlistElementId: number | string
): Promise<void> {
  await peerTubeAuthWriteRequest(
    session,
    `/api/v1/video-playlists/${encodeURIComponent(String(playlistId))}/videos/${encodeURIComponent(String(playlistElementId))}`,
    'DELETE',
    undefined,
    10000
  );
}

export async function togglePeerTubeSubscription(
  session: PeerTubeSession,
  channelUri: string,
  currentlySubscribed: boolean
): Promise<void> {
  if (currentlySubscribed) {
    await fediverseRequest(
      session.instanceOrigin,
      `/api/v1/users/me/subscriptions/${encodeURIComponent(channelUri)}`,
      { method: 'DELETE', token: session.accessToken }
    );
  } else {
    await fediverseRequest(session.instanceOrigin, '/api/v1/users/me/subscriptions', {
      method: 'POST',
      token: session.accessToken,
      body: { uri: channelUri },
    });
  }
}

export async function togglePeerTubeLikeViaMastodon(
  mastodonSession: MastodonSession,
  video: Pick<PeerTubeVideo, 'instanceOrigin' | 'uuid' | 'shortUUID' | 'url'>,
  currentlyLiked: boolean
): Promise<{ synced: boolean; statusId?: string }> {
  const canonicalUrl =
    video.url || `${video.instanceOrigin.replace(/\/+$/, '')}/w/${video.shortUUID || video.uuid}`;
  try {
    const params = new URLSearchParams({
      q: canonicalUrl,
      type: 'statuses',
      resolve: 'true',
      limit: '1',
    });
    const { data } = await fediverseRequest<{ statuses?: MastodonStatus[] }>(
      mastodonSession.instanceOrigin,
      `/api/v2/search?${params.toString()}`,
      { token: mastodonSession.accessToken }
    );
    const resolvedStatus = Array.isArray(data?.statuses) ? data.statuses[0] : null;
    if (!resolvedStatus?.id) {
      return { synced: false };
    }
    await toggleStatusFavourite(mastodonSession, resolvedStatus.id, currentlyLiked);
    return { synced: true, statusId: resolvedStatus.id };
  } catch {
    return { synced: false };
  }
}

export interface PeerTubeCreatorProfileData {
  channelName: string;
  displayName: string;
  host: string;
  description: string;
  followersCount?: number;
  avatarUrl: string;
  bannerUrl: string;
  instanceOrigin: string;
  videos: PeerTubeVideo[];
}

export async function fetchPeerTubeCreatorProfile(
  instanceOrigin: string,
  channel: {
    name: string;
    displayName?: string;
    host?: string;
    avatarUrl?: string;
  },
  accountName?: string,
  token?: string
): Promise<PeerTubeCreatorProfileData> {
  const cleanChannelName = channel.name.trim();
  const handleWithHost =
    channel.host && !cleanChannelName.includes('@')
      ? `${cleanChannelName}@${channel.host}`
      : cleanChannelName;

  // Prefer querying the channel's native host when available, falling back to instanceOrigin
  const candidateOrigins = Array.from(
    new Set(
      [
        channel.host ? `https://${channel.host.replace(/^https?:\/\//i, '').replace(/\/+$/, '')}` : '',
        instanceOrigin,
      ].filter(Boolean)
    )
  );

  type RawChannelInfo = {
    name?: string;
    displayName?: string;
    host?: string;
    description?: string | null;
    followersCount?: number;
    avatar?: { path?: string } | null;
    avatars?: Array<{ path?: string }>;
    banners?: Array<{ path?: string }>;
  };

  let resolvedOrigin = instanceOrigin;
  let channelInfo: RawChannelInfo | null = null;
  let videos: PeerTubeVideo[] = [];

  for (const origin of candidateOrigins) {
    const isNativeHost =
      channel.host && origin.toLowerCase().includes(channel.host.toLowerCase());
    const lookupHandle = isNativeHost ? cleanChannelName : handleWithHost;
    const authToken = origin === instanceOrigin ? token : undefined;

    const [infoRes, vidsRes] = await Promise.allSettled([
      peerTubePublicGetRequest<RawChannelInfo>(
        origin,
        `/api/v1/video-channels/${encodeURIComponent(lookupHandle)}`,
        { token: authToken }
      ),
      peerTubePublicGetRequest<{ data?: PeerTubeVideo[] }>(
        origin,
        `/api/v1/video-channels/${encodeURIComponent(lookupHandle)}/videos?count=30&sort=-publishedAt&nsfw=false`,
        { token: authToken }
      ),
    ]);

    if (infoRes.status === 'fulfilled' && infoRes.value.data) {
      channelInfo = infoRes.value.data;
      resolvedOrigin = origin;
    }
    if (vidsRes.status === 'fulfilled' && Array.isArray(vidsRes.value.data?.data)) {
      const list = vidsRes.value.data.data
        .map((v) => ({ ...v, instanceOrigin: origin }))
        .filter((v) => isPlayablePublicPeerTubeVideo(v));
      if (list.length > 0) {
        videos = list;
        resolvedOrigin = origin;
      }
    }

    if (channelInfo || videos.length > 0) break;
  }

  // Fallback: fetch by account name if channel endpoint returned no videos
  if (videos.length === 0 && accountName) {
    const accHandle =
      channel.host && !accountName.includes('@')
        ? `${accountName}@${channel.host}`
        : accountName;
    try {
      const { data } = await peerTubePublicGetRequest<{ data?: PeerTubeVideo[] }>(
        resolvedOrigin,
        `/api/v1/accounts/${encodeURIComponent(accHandle)}/videos?count=30&sort=-publishedAt&nsfw=false`,
        { token: resolvedOrigin === instanceOrigin ? token : undefined }
      );
      if (Array.isArray(data?.data)) {
        videos = data.data
          .map((v) => ({ ...v, instanceOrigin: resolvedOrigin }))
          .filter((v) => isPlayablePublicPeerTubeVideo(v));
      }
    } catch {
      // Ignore fallback error
    }
  }

  const avatarPath = channelInfo?.avatars?.[0]?.path || channelInfo?.avatar?.path;
  const bannerPath = channelInfo?.banners?.[0]?.path;

  return {
    channelName: channelInfo?.name || cleanChannelName,
    displayName: channelInfo?.displayName || channel.displayName || cleanChannelName,
    host: channelInfo?.host || channel.host || getHostFromOrigin(resolvedOrigin),
    description: (channelInfo?.description || '').trim(),
    followersCount: channelInfo?.followersCount,
    avatarUrl:
      resolvePeerTubeAsset(resolvedOrigin, avatarPath) || channel.avatarUrl || '',
    bannerUrl: resolvePeerTubeAsset(resolvedOrigin, bannerPath) || '',
    instanceOrigin: resolvedOrigin,
    videos,
  };
}

function normalizeSearchText(str?: string | null): string {
  if (!str) return '';
  return str
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function scorePeerTubeSearchMatch(video: PeerTubeVideo, rawQuery: string): number {
  const q = normalizeSearchText(rawQuery.trim());
  if (!q) return 0;
  const terms = q.split(/\s+/).filter(Boolean);
  const title = normalizeSearchText(video.name);
  const desc = normalizeSearchText(video.description);
  const chanDisplay = normalizeSearchText(video.channel?.displayName);
  const chanName = normalizeSearchText(video.channel?.name);
  const accDisplay = normalizeSearchText(video.account?.displayName);
  const accName = normalizeSearchText(video.account?.name);

  let score = 0;
  if (title.includes(q)) score += 10;
  if (chanDisplay.includes(q) || chanName.includes(q)) score += 12;
  if (accDisplay.includes(q) || accName.includes(q)) score += 10;
  if (desc.includes(q)) score += 5;

  for (const term of terms) {
    if (title.includes(term)) score += 3;
    if (chanDisplay.includes(term) || chanName.includes(term)) score += 4;
    if (accDisplay.includes(term) || accName.includes(term)) score += 3;
    if (desc.includes(term)) score += 1;
  }
  return score;
}

export async function searchPeerTubeVideosPaginated(
  instanceOrigin: string,
  query: string,
  token?: string,
  options?: { start?: number; count?: number; languageCode?: string | null }
): Promise<{ videos: PeerTubeVideo[]; total: number }> {
  const trimmed = query.trim();
  if (!trimmed) return { videos: [], total: 0 };

  const count = Math.max(options?.count || 40, 40);
  const start = options?.start || 0;

  // On initial page, query user's connected instance + clip.place + public instances
  const origins =
    start === 0
      ? Array.from(
          new Set([instanceOrigin, 'https://clip.place', ...PUBLIC_PEERTUBE_FEDIVERSE_INSTANCES])
        )
      : [instanceOrigin];

  const normalizedCompact = normalizeSearchText(trimmed).replace(/[\s_.-]+/g, '');

  const searchVideosOnOrigin = async (
    origin: string
  ): Promise<{ videos: PeerTubeVideo[]; total: number }> => {
    const params = new URLSearchParams({
      search: trimmed,
      count: String(count),
      start: String(start),
      sort: '-match',
    });
    const { data } = await peerTubePublicGetRequest<{ total?: number; data?: PeerTubeVideo[] }>(
      origin,
      `/api/v1/search/videos?${params.toString()}`,
      {
        token,
        timeoutMs: 5000,
      }
    );
    markPeerTubeHostReachable(origin, true);
    const list = (Array.isArray(data?.data) ? data.data : [])
      .map((v) => normalizePeerTubeVideo(v, origin))
      .filter((v) => isPlayablePublicPeerTubeVideo(v));
    return {
      videos: list,
      total: typeof data?.total === 'number' ? data.total : list.length,
    };
  };

  const fetchChannelVideos = async (
    origin: string,
    channelHandle: string,
    channelHost?: string
  ): Promise<PeerTubeVideo[]> => {
    const originHost = origin.replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase();
    const cleanHost = (channelHost || '')
      .trim()
      .replace(/^https?:\/\//i, '')
      .replace(/\/.*$/, '');
    const isOnSameHost = !cleanHost || cleanHost.toLowerCase() === originHost;
    const targetOrigin = isOnSameHost ? origin : `https://${cleanHost}`;

    try {
      const { data } = await peerTubePublicGetRequest<{ data?: PeerTubeVideo[] }>(
        targetOrigin,
        `/api/v1/video-channels/${encodeURIComponent(channelHandle)}/videos?count=20&sort=-publishedAt`,
        {
          token,
          timeoutMs: 5000,
        }
      );
      const list = (Array.isArray(data?.data) ? data.data : [])
        .map((v) => normalizePeerTubeVideo(v, targetOrigin))
        .filter((v) => isPlayablePublicPeerTubeVideo(v));
      if (list.length > 0) return list;
    } catch {
      // Fallback to federated handle on queried origin
    }

    const fallbackHandle =
      cleanHost && !channelHandle.includes('@') ? `${channelHandle}@${cleanHost}` : channelHandle;
    const { data: fallbackData } = await peerTubePublicGetRequest<{ data?: PeerTubeVideo[] }>(
      origin,
      `/api/v1/video-channels/${encodeURIComponent(fallbackHandle)}/videos?count=20&sort=-publishedAt`,
      {
        token,
        timeoutMs: 5000,
      }
    );
    return (Array.isArray(fallbackData?.data) ? fallbackData.data : [])
      .map((v) => normalizePeerTubeVideo(v, origin))
      .filter((v) => isPlayablePublicPeerTubeVideo(v));
  };

  const searchChannelVideosOnOrigin = async (origin: string): Promise<PeerTubeVideo[]> => {
    if (start > 0) return [];
    const channelTerms = Array.from(
      new Set(
        [
          trimmed,
          normalizedCompact.length >= 3 && normalizedCompact !== trimmed.toLowerCase()
            ? normalizedCompact
            : '',
        ].filter(Boolean)
      )
    );

    const channelSearchResults = await Promise.allSettled(
      channelTerms.map(async (term) => {
        const params = new URLSearchParams({
          search: term,
          count: '10',
        });
        const { data } = await peerTubePublicGetRequest<{
          data?: Array<{ name: string; host?: string; displayName?: string }>;
        }>(origin, `/api/v1/search/video-channels?${params.toString()}`, {
          token,
          timeoutMs: 5000,
        });
        markPeerTubeHostReachable(origin, true);
        return Array.isArray(data?.data) ? data.data : [];
      })
    );

    const uniqueChannels = new Map<string, { name: string; host?: string }>();
    for (const res of channelSearchResults) {
      if (res.status !== 'fulfilled') continue;
      for (const ch of res.value) {
        if (!ch?.name) continue;
        const key = `${ch.name.toLowerCase()}@${(ch.host || '').toLowerCase()}`;
        if (!uniqueChannels.has(key)) {
          uniqueChannels.set(key, { name: ch.name, host: ch.host });
        }
      }
    }

    const channelList = Array.from(uniqueChannels.values()).slice(0, 6);
    if (channelList.length === 0) return [];

    const fetched = await Promise.allSettled(
      channelList.map((ch) => fetchChannelVideos(origin, ch.name, ch.host))
    );

    const out: PeerTubeVideo[] = [];
    for (const res of fetched) {
      if (res.status === 'fulfilled') out.push(...res.value);
    }
    return out;
  };

  const [videoSearchResults, channelSearchResults] = await Promise.all([
    Promise.allSettled(origins.map((o) => searchVideosOnOrigin(o))),
    Promise.allSettled(origins.map((o) => searchChannelVideosOnOrigin(o))),
  ]);

  const seen = new Set<string>();
  const merged: PeerTubeVideo[] = [];
  let maxTotal = 0;

  for (const res of videoSearchResults) {
    if (res.status !== 'fulfilled') continue;
    maxTotal = Math.max(maxTotal, res.value.total);
    for (const v of res.value.videos) {
      const key = v.uuid || v.url || `${v.instanceOrigin}:${v.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(v);
    }
  }

  for (const res of channelSearchResults) {
    if (res.status !== 'fulfilled') continue;
    for (const v of res.value) {
      const key = v.uuid || v.url || `${v.instanceOrigin}:${v.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(v);
    }
  }

  // Exact 4-tier relevance ranking (same engine as Videos Home search):
  // 1) Exact phrase/word in Title
  // 2) Exact channel name or author ID
  // 3) Exact phrase/word in Description/Tags
  // 4) Fragmented words (Title first, then Description)
  merged.sort((a, b) => {
    const rankA = rankPeerTubeHomeVideoSearch(a, trimmed);
    const rankB = rankPeerTubeHomeVideoSearch(b, trimmed);
    if (rankB.tier !== rankA.tier) return rankB.tier - rankA.tier;
    if (rankB.subScore !== rankA.subScore) return rankB.subScore - rankA.subScore;
    return (b.views || 0) - (a.views || 0);
  });

  return {
    videos: merged,
    total: Math.max(maxTotal, merged.length),
  };
}

function rankPeerTubeHomeVideoSearch(
  video: PeerTubeVideo,
  rawQuery: string
): { tier: number; subScore: number } {
  const q = normalizeSearchText(rawQuery.trim());
  if (!q) return { tier: 0, subScore: 0 };

  const qCompact = q.replace(/[\s_.-]+/g, '');
  const terms = Array.from(new Set(q.split(/\s+/).filter((w) => w.length > 0)));

  const title = normalizeSearchText(video.name);
  const titleCompact = title.replace(/[\s_.-]+/g, '');
  const desc = normalizeSearchText(video.description);
  const tags = Array.isArray(video.tags)
    ? video.tags.map((tag) => normalizeSearchText(tag)).join(' ')
    : '';
  const chanDisplay = normalizeSearchText(video.channel?.displayName);
  const chanName = normalizeSearchText(video.channel?.name);
  const accDisplay = normalizeSearchText(video.account?.displayName);
  const accName = normalizeSearchText(video.account?.name);

  const authorFields = [chanDisplay, chanName, accDisplay, accName].filter(Boolean);
  const authorJoined = authorFields.join(' ');
  const authorCompacts = authorFields.map((f) => f.replace(/[\s_.-]+/g, ''));

  const exactTitleMatch =
    title.includes(q) || (qCompact.length >= 4 && titleCompact.includes(qCompact));
  const exactAuthorMatch =
    authorJoined.includes(q) ||
    (qCompact.length >= 3 && authorCompacts.some((c) => c.includes(qCompact)));
  const exactDescOrTagsMatch =
    desc.includes(q) ||
    tags.includes(q) ||
    (qCompact.length >= 4 && tags.replace(/[\s_.-]+/g, '').includes(qCompact));

  let titleWordHits = 0;
  let authorWordHits = 0;
  let descTagWordHits = 0;
  for (const term of terms) {
    if (title.includes(term)) titleWordHits += 1;
    if (authorJoined.includes(term)) authorWordHits += 1;
    if (desc.includes(term) || tags.includes(term)) descTagWordHits += 1;
  }

  // 1st priority: Exact phrase/word in Title
  if (exactTitleMatch) {
    let subScore = 0;
    if (title === q) subScore += 500;
    else if (title.startsWith(q)) subScore += 250;
    if (exactAuthorMatch) subScore += 100;
    if (exactDescOrTagsMatch) subScore += 40;
    subScore += titleWordHits * 15;
    return { tier: 4, subScore };
  }

  // 2nd priority: Channel name or Author ID matches the term
  if (exactAuthorMatch) {
    let subScore = 0;
    if (
      chanDisplay === q ||
      accDisplay === q ||
      (qCompact.length >= 3 && authorCompacts.some((c) => c === qCompact))
    ) {
      subScore += 400;
    }
    if (exactDescOrTagsMatch) subScore += 80;
    subScore += titleWordHits * 30 + descTagWordHits * 10;
    return { tier: 3, subScore };
  }

  // 3rd priority: Exact phrase/word in Description or Tags
  if (exactDescOrTagsMatch) {
    let subScore = 0;
    if (tags.includes(q)) subScore += 120;
    if (desc.includes(q)) subScore += 100;
    subScore += titleWordHits * 30 + authorWordHits * 20;
    return { tier: 2, subScore };
  }

  // 4th priority (a): Fragmented words in Title first
  if (titleWordHits > 0) {
    return {
      tier: 1,
      subScore: titleWordHits * 100 + authorWordHits * 40 + descTagWordHits * 10,
    };
  }

  // 4th priority (b): Fragmented words in Author / Description / Tags
  if (authorWordHits > 0 || descTagWordHits > 0) {
    return {
      tier: 0,
      subScore: authorWordHits * 50 + descTagWordHits * 20,
    };
  }

  return { tier: -1, subScore: 0 };
}

export async function searchPeerTubeVideos(
  instanceOrigin: string,
  query: string,
  token?: string,
  _languageCode?: string | null
): Promise<PeerTubeVideo[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  // Always include user's connected instance AND clip.place + other public instances
  const origins = Array.from(
    new Set([instanceOrigin, 'https://clip.place', ...PUBLIC_PEERTUBE_FEDIVERSE_INSTANCES])
  );

  const normalizedCompact = normalizeSearchText(trimmed).replace(/[\s_.-]+/g, '');

  const searchVideosOnOrigin = async (origin: string): Promise<PeerTubeVideo[]> => {
    const params = new URLSearchParams({
      search: trimmed,
      count: '40',
      sort: '-match',
    });
    const { data } = await peerTubePublicGetRequest<{ data?: PeerTubeVideo[] }>(
      origin,
      `/api/v1/search/videos?${params.toString()}`,
      {
        token,
        timeoutMs: 5000,
      }
    );
    markPeerTubeHostReachable(origin, true);
    return (Array.isArray(data?.data) ? data.data : [])
      .map((v) => normalizePeerTubeVideo(v, origin))
      .filter((v) => isPlayablePublicPeerTubeVideo(v));
  };

  const fetchChannelVideos = async (
    origin: string,
    channelHandle: string,
    channelHost?: string
  ): Promise<PeerTubeVideo[]> => {
    const originHost = origin.replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase();
    const cleanHost = (channelHost || '')
      .trim()
      .replace(/^https?:\/\//i, '')
      .replace(/\/.*$/, '');
    const isOnSameHost = !cleanHost || cleanHost.toLowerCase() === originHost;
    const targetOrigin = isOnSameHost ? origin : `https://${cleanHost}`;

    try {
      const { data } = await peerTubePublicGetRequest<{ data?: PeerTubeVideo[] }>(
        targetOrigin,
        `/api/v1/video-channels/${encodeURIComponent(channelHandle)}/videos?count=20&sort=-publishedAt`,
        {
          token,
          timeoutMs: 5000,
        }
      );
      const list = (Array.isArray(data?.data) ? data.data : [])
        .map((v) => normalizePeerTubeVideo(v, targetOrigin))
        .filter((v) => isPlayablePublicPeerTubeVideo(v));
      if (list.length > 0) return list;
    } catch {
      // Fallback to federated handle on queried origin
    }

    const fallbackHandle = cleanHost && !channelHandle.includes('@')
      ? `${channelHandle}@${cleanHost}`
      : channelHandle;
    const { data: fallbackData } = await peerTubePublicGetRequest<{ data?: PeerTubeVideo[] }>(
      origin,
      `/api/v1/video-channels/${encodeURIComponent(fallbackHandle)}/videos?count=20&sort=-publishedAt`,
      {
        token,
        timeoutMs: 5000,
      }
    );
    return (Array.isArray(fallbackData?.data) ? fallbackData.data : [])
      .map((v) => normalizePeerTubeVideo(v, origin))
      .filter((v) => isPlayablePublicPeerTubeVideo(v));
  };

  const searchChannelsOnOrigin = async (origin: string): Promise<PeerTubeVideo[]> => {
    const channelTerms = Array.from(
      new Set(
        [trimmed, normalizedCompact.length >= 3 && normalizedCompact !== trimmed.toLowerCase() ? normalizedCompact : '']
          .filter(Boolean)
      )
    );

    const channelSearchResults = await Promise.allSettled(
      channelTerms.map(async (term) => {
        const params = new URLSearchParams({
          search: term,
          count: '10',
        });
        const { data } = await peerTubePublicGetRequest<{
          data?: Array<{ name: string; host?: string; displayName?: string }>;
        }>(origin, `/api/v1/search/video-channels?${params.toString()}`, {
          token,
          timeoutMs: 5000,
        });
        markPeerTubeHostReachable(origin, true);
        return Array.isArray(data?.data) ? data.data : [];
      })
    );

    const uniqueChannels = new Map<string, { name: string; host?: string }>();
    for (const res of channelSearchResults) {
      if (res.status !== 'fulfilled') continue;
      for (const ch of res.value) {
        if (!ch?.name) continue;
        const key = `${ch.name.toLowerCase()}@${(ch.host || '').toLowerCase()}`;
        if (!uniqueChannels.has(key)) {
          uniqueChannels.set(key, { name: ch.name, host: ch.host });
        }
      }
    }

    const channelList = Array.from(uniqueChannels.values()).slice(0, 6);
    if (channelList.length === 0) return [];

    const fetched = await Promise.allSettled(
      channelList.map((ch) => fetchChannelVideos(origin, ch.name, ch.host))
    );

    const videos: PeerTubeVideo[] = [];
    for (const res of fetched) {
      if (res.status === 'fulfilled') videos.push(...res.value);
    }
    return videos;
  };

  const [videoSearchResults, channelSearchResults] = await Promise.all([
    Promise.allSettled(origins.map((o) => searchVideosOnOrigin(o))),
    Promise.allSettled(origins.map((o) => searchChannelsOnOrigin(o))),
  ]);

  const seen = new Set<string>();
  const merged: PeerTubeVideo[] = [];

  for (const res of [...videoSearchResults, ...channelSearchResults]) {
    if (res.status !== 'fulfilled') continue;
    for (const v of res.value) {
      const key = v.uuid || v.url || `${v.instanceOrigin}:${v.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(v);
    }
  }

  // Sort strictly by 4-tier relevance:
  // 1) Exact phrase in Title
  // 2) Channel name / Author ID match
  // 3) Exact phrase in Description / Tags
  // 4) Fragmented words (Title first, then Description/Tags)
  merged.sort((a, b) => {
    const rankA = rankPeerTubeHomeVideoSearch(a, trimmed);
    const rankB = rankPeerTubeHomeVideoSearch(b, trimmed);
    if (rankB.tier !== rankA.tier) return rankB.tier - rankA.tier;
    if (rankB.subScore !== rankA.subScore) return rankB.subScore - rankA.subScore;
    return (b.views || 0) - (a.views || 0);
  });

  return merged;
}

// =========================================================================
// LEMMY v3 API (Open Forums Reading + Authenticated Voting/Comments/Posts/Groups)
// =========================================================================

function normalizeLemmyOrigin(rawInstance: string): string {
  const cleaned = String(rawInstance || '').trim().replace(/^@+/, '');
  if (!cleaned) {
    throw new FediverseOAuthError(
      'Informe o endereço da instância do Fórum (ex.: lemmy.world).',
      'Instância vazia.'
    );
  }
  // If user pasted "user@instance.tld" into the instance field, extract the host part
  const withoutUser = cleaned.includes('@') && !cleaned.includes('://')
    ? cleaned.slice(cleaned.lastIndexOf('@') + 1)
    : cleaned;
  const trimmedHost = withoutUser.replace(/\/+$/, '');
  return normalizeInstanceOrigin(trimmedHost);
}

function mapLemmyErrorMessage(errCode: string, host: string, fallbackMessage: string): string {
  const code = errCode.trim().toLowerCase();
  switch (code) {
    case 'incorrect_login':
    case 'incorrect_password':
    case 'couldnt_find_that_username_or_email':
    case 'invalid_password':
      return `Usuário/e-mail ou senha incorretos em ${host}.`;
    case 'missing_totp_token':
    case 'incorrect_totp_token':
      return `Esta conta em ${host} exige código de verificação em duas etapas (2FA).`;
    case 'email_not_verified':
      return `Verifique seu e-mail antes de entrar em ${host}.`;
    case 'registration_application_is_pending':
      return `Seu cadastro em ${host} ainda aguarda aprovação da moderação.`;
    case 'not_logged_in':
    case 'invalid_token':
    case 'token_expired':
      return `Sua sessão em ${host} expirou. Conecte novamente sua conta do Fórum.`;
    case 'community_already_exists':
      return `Já existe um grupo com esse identificador em ${host}. Escolha outro nome curto.`;
    case 'invalid_community_name':
      return 'O identificador do grupo deve conter apenas letras minúsculas, números e underline (_), sem espaços.';
    case 'community_title_length_overflow':
      return 'O título do grupo é muito longo.';
    case 'rate_limit_error':
    case 'rate_limited':
      return `Muitas tentativas em ${host}. Aguarde alguns instantes e tente novamente.`;
    case 'only_admins_can_create_communities':
    case 'no_permission':
      return `A instância ${host} restringe a criação de novos grupos para esta conta.`;
    default:
      return fallbackMessage;
  }
}

interface LemmyRequestOptions {
  method?: 'GET' | 'POST' | 'PUT';
  token?: string;
  body?: Record<string, unknown>;
  timeoutMs?: number;
  signal?: AbortSignal;
}

async function callLemmyProxyFallback(
  instanceOrigin: string,
  path: string,
  options: LemmyRequestOptions
): Promise<{ ok: boolean; status: number; data: unknown; rawText: string } | null> {
  if (
    typeof window === 'undefined' ||
    !/^https?:$/.test(window.location.protocol) ||
    options.signal?.aborted
  ) {
    return null;
  }
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  if (options.signal) {
    options.signal.addEventListener('abort', onAbort, { once: true });
  }
  const timer = window.setTimeout(() => controller.abort(), options.timeoutMs ?? 12000);
  try {
    const resp = await fetch('/api/lemmy-proxy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        instance: instanceOrigin,
        path,
        method: options.method || 'GET',
        ...(options.token ? { accessToken: options.token } : {}),
        ...(options.body ? { payload: options.body } : {}),
      }),
      signal: controller.signal,
    });
    const envelope = (await resp.json().catch(() => null)) as {
      ok?: boolean;
      status?: number;
      data?: unknown;
      rawText?: string;
      error?: string;
    } | null;
    if (envelope && typeof envelope === 'object' && typeof envelope.status === 'number') {
      return {
        ok: Boolean(envelope.ok),
        status: envelope.status,
        data: envelope.data ?? null,
        rawText: typeof envelope.rawText === 'string' ? envelope.rawText : '',
      };
    }
    return null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
    if (options.signal) {
      options.signal.removeEventListener('abort', onAbort);
    }
  }
}

async function lemmyApiRequest<T>(
  rawOrigin: string,
  path: string,
  options: LemmyRequestOptions = {}
): Promise<{ data: T; status: number }> {
  const instanceOrigin = normalizeLemmyOrigin(rawOrigin);
  const host = getHostFromOrigin(instanceOrigin);
  const method = options.method || 'GET';
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const fullUrl = `${instanceOrigin}${normalizedPath}`;
  const timeoutMs = options.timeoutMs ?? 10000;

  const headers: Record<string, string> = {};
  if (options.token) {
    headers['Authorization'] = `Bearer ${options.token}`;
  }
  if (method !== 'GET') {
    headers['Accept'] = 'application/json';
    if (options.body) {
      headers['Content-Type'] = 'application/json';
    }
  }

  let res: { ok: boolean; status: number; data: unknown; rawText: string } | null = null;
  let directError: unknown = null;

  try {
    res = await nativeCorsHttpRequest({
      url: fullUrl,
      method,
      headers: Object.keys(headers).length > 0 ? headers : undefined,
      body: method !== 'GET' ? options.body : undefined,
      timeoutMs,
      signal: options.signal,
    });
  } catch (err) {
    directError = err;
    if (options.signal?.aborted) {
      throw err;
    }
    // On web preview / PWA, direct browser requests may be blocked by instance CORS policy.
    // Fall back transparently to the dedicated same-origin /api/lemmy-proxy route.
    res = await callLemmyProxyFallback(instanceOrigin, normalizedPath, options);
  }

  if (!res) {
    const errMsg = directError instanceof Error ? directError.message : String(directError || '');
    throw new FediverseOAuthError(
      `Não foi possível conectar ao servidor de fóruns ${host}. Verifique o endereço da instância ou tente novamente.`,
      `${method} ${fullUrl} → ${truncateTechText(errMsg)}`
    );
  }

  if (!res.ok) {
    const payload =
      res.data && typeof res.data === 'object' ? (res.data as Record<string, unknown>) : null;
    const errCode = typeof payload?.error === 'string' ? payload.error : '';
    const errMessage = typeof payload?.message === 'string' ? payload.message : '';
    const defaultFriendly =
      res.status === 401 || res.status === 403
        ? `Sessão expirada ou sem permissão em ${host}.`
        : res.status === 404
        ? `Recurso não encontrado no servidor ${host}.`
        : `Não foi possível concluir a ação em ${host} (HTTP ${res.status}).`;
    const friendly = mapLemmyErrorMessage(errCode || errMessage, host, defaultFriendly);
    throw new FediverseOAuthError(
      friendly,
      formatHttpErrorDetail(`${method} ${fullUrl}`, res.status, res.rawText, payload),
      res.status
    );
  }

  return { data: res.data as T, status: res.status };
}

export async function loginLemmy(
  rawInstance: string,
  username: string,
  password: string
): Promise<LemmySession> {
  const instanceOrigin = normalizeLemmyOrigin(rawInstance);
  const host = getHostFromOrigin(instanceOrigin);
  const usernameOrEmail = username.trim();

  if (!usernameOrEmail || !password) {
    throw new FediverseOAuthError(
      'Informe sua instância, usuário (ou e-mail) e senha.',
      'Credenciais incompletas antes do envio.'
    );
  }

  type LemmyLoginResponse = {
    jwt?: string;
    error?: string;
    message?: string;
    verify_email_sent?: boolean;
    registration_created?: boolean;
  };

  const { data: loginData } = await lemmyApiRequest<LemmyLoginResponse>(
    instanceOrigin,
    '/api/v3/user/login',
    {
      method: 'POST',
      body: {
        username_or_email: usernameOrEmail,
        password,
      },
      timeoutMs: 12000,
    }
  );

  if (!loginData?.jwt) {
    const errCode = String(loginData?.error || '');
    const friendly = loginData?.verify_email_sent
      ? `Verifique seu e-mail para ativar a conta em ${host}.`
      : mapLemmyErrorMessage(errCode, host, `Não foi possível entrar na instância ${host}.`);
    throw new FediverseOAuthError(friendly, `POST ${instanceOrigin}/api/v3/user/login sem JWT.`);
  }

  const jwt = String(loginData.jwt);
  let personId = '';
  let resolvedUsername = usernameOrEmail.includes('@')
    ? usernameOrEmail.split('@')[0]
    : usernameOrEmail;
  let displayName = resolvedUsername;
  let avatar = '';
  let profileUrl = `${instanceOrigin}/u/${encodeURIComponent(resolvedUsername)}`;

  try {
    const { data: siteJson } = await lemmyApiRequest<{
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
    }>(instanceOrigin, '/api/v3/site', {
      method: 'GET',
      token: jwt,
      timeoutMs: 8000,
    });

    const person = siteJson?.my_user?.local_user_view?.person;
    if (person) {
      if (person.id !== undefined) personId = String(person.id);
      if (person.name) resolvedUsername = person.name;
      displayName = person.display_name || resolvedUsername;
      avatar = person.avatar || '';
      profileUrl = person.actor_id || `${instanceOrigin}/u/${encodeURIComponent(resolvedUsername)}`;
    }
  } catch {
    // Non-blocking profile enrichment; JWT login already succeeded
  }

  return {
    instanceOrigin,
    accessToken: jwt,
    account: {
      id: personId || resolvedUsername,
      username: resolvedUsername,
      displayName,
      host,
      avatar,
      url: profileUrl,
    },
    connectedAt: Date.now(),
  };
}

const lemmyLangCache = new Map<string, Record<string, number>>();

export async function fetchLemmyLanguageMap(
  instanceOrigin: string,
  timeoutMs = 5000,
  signal?: AbortSignal
): Promise<Record<string, number>> {
  const normalized = normalizeLemmyOrigin(instanceOrigin);
  const cached = lemmyLangCache.get(normalized);
  if (cached) return cached;

  try {
    const { data } = await lemmyApiRequest<{
      all_languages?: Array<{ id: number; code: string; name: string }>;
    }>(normalized, '/api/v3/site', { timeoutMs, signal });
    const map: Record<string, number> = {};
    if (Array.isArray(data?.all_languages)) {
      for (const l of data.all_languages) {
        if (l.code && typeof l.id === 'number') {
          map[l.code.toLowerCase()] = l.id;
        }
      }
    }
    if (Object.keys(map).length > 0) {
      lemmyLangCache.set(normalized, map);
    }
    return map;
  } catch {
    return {};
  }
}

export async function fetchLemmyPosts(
  instanceOrigin: string,
  options?: {
    sort?: 'Hot' | 'New' | 'Active' | 'TopWeek';
    type?: 'All' | 'Local' | 'Subscribed';
    communityName?: string;
    limit?: number;
    page?: number;
    token?: string;
    timeoutMs?: number;
    signal?: AbortSignal;
  }
): Promise<LemmyPostView[]> {
  const normalized = normalizeLemmyOrigin(instanceOrigin);
  const params = new URLSearchParams({
    sort: options?.sort || 'Hot',
    limit: String(options?.limit || 20),
    page: String(options?.page || 1),
  });
  if (options?.communityName) {
    params.set('community_name', options.communityName);
  } else {
    params.set('type_', options?.type || 'All');
  }

  const { data } = await lemmyApiRequest<{ posts?: Array<Omit<LemmyPostView, 'instanceOrigin'>> }>(
    normalized,
    `/api/v3/post/list?${params.toString()}`,
    {
      token: options?.token,
      timeoutMs: options?.timeoutMs ?? 8000,
      signal: options?.signal,
    }
  );

  const list = Array.isArray(data?.posts) ? data.posts : [];
  return list.map((item) => ({
    ...item,
    instanceOrigin: normalized,
  }));
}

export async function fetchLemmyPostComments(
  instanceOrigin: string,
  postId: number,
  token?: string
): Promise<LemmyCommentView[]> {
  const normalized = normalizeLemmyOrigin(instanceOrigin);
  const params = new URLSearchParams({
    post_id: String(postId),
    sort: 'Hot',
    max_depth: '6',
    limit: '100',
  });
  const { data } = await lemmyApiRequest<{ comments?: LemmyCommentView[] }>(
    normalized,
    `/api/v3/comment/list?${params.toString()}`,
    { token, timeoutMs: 10000 }
  );
  return Array.isArray(data?.comments) ? data.comments : [];
}

export async function voteLemmyPost(
  session: LemmySession,
  postId: number,
  score: 1 | 0 | -1
): Promise<LemmyPostView> {
  const { data } = await lemmyApiRequest<{ post_view: Omit<LemmyPostView, 'instanceOrigin'> }>(
    session.instanceOrigin,
    '/api/v3/post/like',
    {
      method: 'POST',
      token: session.accessToken,
      body: { post_id: postId, score },
    }
  );
  return {
    ...data.post_view,
    instanceOrigin: session.instanceOrigin,
  };
}

export async function voteLemmyComment(
  session: LemmySession,
  commentId: number,
  score: 1 | 0 | -1
): Promise<LemmyCommentView> {
  const { data } = await lemmyApiRequest<{ comment_view: LemmyCommentView }>(
    session.instanceOrigin,
    '/api/v3/comment/like',
    {
      method: 'POST',
      token: session.accessToken,
      body: { comment_id: commentId, score },
    }
  );
  return data.comment_view;
}

export async function createLemmyComment(
  session: LemmySession,
  postId: number,
  content: string,
  parentId?: number
): Promise<LemmyCommentView> {
  const { data } = await lemmyApiRequest<{ comment_view: LemmyCommentView }>(
    session.instanceOrigin,
    '/api/v3/comment',
    {
      method: 'POST',
      token: session.accessToken,
      body: {
        post_id: postId,
        content: content.trim(),
        ...(parentId ? { parent_id: parentId } : {}),
      },
    }
  );
  return data.comment_view;
}

export async function fetchLemmyCommunities(
  instanceOrigin: string,
  query?: string,
  token?: string
): Promise<LemmyCommunity[]> {
  const normalized = normalizeLemmyOrigin(instanceOrigin);
  const trimmed = (query || '').trim();
  if (trimmed) {
    const params = new URLSearchParams({
      q: trimmed,
      type_: 'Communities',
      limit: '20',
    });
    const { data } = await lemmyApiRequest<{
      communities?: Array<{
        community: LemmyCommunity;
        counts?: { subscribers?: number };
      }>;
    }>(normalized, `/api/v3/search?${params.toString()}`, { token });
    const list = Array.isArray(data?.communities) ? data.communities : [];
    return list.map((c) => ({
      ...c.community,
      subscribers: c.counts?.subscribers,
    }));
  }

  const params = new URLSearchParams({
    type_: 'All',
    sort: 'TopAll',
    limit: '25',
  });
  const { data } = await lemmyApiRequest<{
    communities?: Array<{
      community: LemmyCommunity;
      counts?: { subscribers?: number };
    }>;
  }>(normalized, `/api/v3/community/list?${params.toString()}`, { token });

  const list = Array.isArray(data?.communities) ? data.communities : [];
  return list.map((c) => ({
    ...c.community,
    subscribers: c.counts?.subscribers,
  }));
}

export interface LemmySearchCommunityResult {
  instanceOrigin: string;
  community: LemmyCommunity;
  subscribed?: 'Subscribed' | 'NotSubscribed' | 'Pending';
  counts?: {
    subscribers?: number;
    posts?: number;
  };
}

export async function searchLemmy(
  instanceOrigin: string,
  query: string,
  token?: string,
  options?: {
    type?: 'All' | 'Posts' | 'Communities';
    sort?: 'TopAll' | 'New' | 'Hot' | 'Active';
    limit?: number;
    page?: number;
    timeoutMs?: number;
    signal?: AbortSignal;
  }
): Promise<{
  posts: LemmyPostView[];
  communities: LemmySearchCommunityResult[];
}> {
  const normalized = normalizeLemmyOrigin(instanceOrigin);
  const trimmed = query.trim();
  if (!trimmed) return { posts: [], communities: [] };

  const params = new URLSearchParams({
    q: trimmed,
    type_: options?.type || 'All',
    sort: options?.sort || 'TopAll',
    limit: String(options?.limit || 20),
    page: String(options?.page || 1),
  });

  const { data } = await lemmyApiRequest<{
    posts?: Array<Omit<LemmyPostView, 'instanceOrigin'>>;
    communities?: Array<{
      community: LemmyCommunity;
      subscribed?: 'Subscribed' | 'NotSubscribed' | 'Pending';
      counts?: { subscribers?: number; posts?: number };
    }>;
  }>(normalized, `/api/v3/search?${params.toString()}`, {
    token,
    timeoutMs: options?.timeoutMs ?? 8000,
    signal: options?.signal,
  });

  const posts: LemmyPostView[] = Array.isArray(data?.posts)
    ? data.posts.map((p) => ({ ...p, instanceOrigin: normalized }))
    : [];

  const communities: LemmySearchCommunityResult[] = Array.isArray(data?.communities)
    ? data.communities.map((c) => ({
        instanceOrigin: normalized,
        community: {
          ...c.community,
          subscribers: c.counts?.subscribers,
        },
        subscribed: c.subscribed,
        counts: c.counts,
      }))
    : [];

  return { posts, communities };
}

export interface LemmyPersonDetails {
  instanceOrigin: string;
  person: {
    id: number;
    name: string;
    display_name?: string;
    avatar?: string;
    banner?: string;
    bio?: string;
    actor_id?: string;
  };
  counts: {
    post_count: number;
    comment_count: number;
  };
  posts: LemmyPostView[];
  moderates: LemmyCommunity[];
}

export async function fetchLemmyUserDetails(
  instanceOrigin: string,
  username: string,
  options?: {
    sort?: 'Hot' | 'New' | 'TopAll';
    limit?: number;
    page?: number;
    token?: string;
  }
): Promise<LemmyPersonDetails | null> {
  const normalized = normalizeLemmyOrigin(instanceOrigin);
  const params = new URLSearchParams({
    username: username.trim(),
    sort: options?.sort || 'New',
    limit: String(options?.limit || 25),
    page: String(options?.page || 1),
  });

  const { data } = await lemmyApiRequest<{
    person_view?: {
      person?: LemmyPersonDetails['person'];
      counts?: { post_count?: number; comment_count?: number };
    };
    posts?: Array<Omit<LemmyPostView, 'instanceOrigin'>>;
    moderates?: Array<{ community?: LemmyCommunity }>;
  }>(normalized, `/api/v3/user?${params.toString()}`, {
    token: options?.token,
    timeoutMs: 8000,
  });

  if (!data?.person_view?.person) return null;

  const posts: LemmyPostView[] = Array.isArray(data.posts)
    ? data.posts.map((p) => ({ ...p, instanceOrigin: normalized }))
    : [];

  const moderates: LemmyCommunity[] = Array.isArray(data.moderates)
    ? data.moderates
        .map((m) => m.community)
        .filter((c): c is LemmyCommunity => Boolean(c && c.id && c.name))
    : [];

  return {
    instanceOrigin: normalized,
    person: data.person_view.person,
    counts: {
      post_count: data.person_view.counts?.post_count ?? posts.length,
      comment_count: data.person_view.counts?.comment_count ?? 0,
    },
    posts,
    moderates,
  };
}

export async function followLemmyCommunity(
  session: LemmySession,
  community: { id: number; name: string; actor_id?: string },
  follow: boolean,
  sourceInstanceOrigin: string
): Promise<'Subscribed' | 'NotSubscribed' | 'Pending'> {
  const sessionOrigin = normalizeLemmyOrigin(session.instanceOrigin);
  const sourceOrigin = normalizeLemmyOrigin(sourceInstanceOrigin);
  let targetCommunityId = community.id;

  // If the post was fetched from a different open instance than the user's logged-in Lemmy server,
  // resolve the community on the user's own instance first to get its local community_id.
  if (sourceOrigin !== sessionOrigin) {
    const sourceHost = getHostFromOrigin(sourceOrigin);
    let lookupName = `${community.name}@${sourceHost}`;
    if (community.actor_id) {
      try {
        const actorUrl = new URL(community.actor_id);
        lookupName = `${community.name}@${actorUrl.host}`;
      } catch {
        // Keep fallback name@host
      }
    }

    const { data: resolved } = await lemmyApiRequest<{
      community_view?: { community?: { id: number } };
    }>(
      sessionOrigin,
      `/api/v3/community?name=${encodeURIComponent(lookupName)}`,
      { token: session.accessToken }
    );

    if (resolved?.community_view?.community?.id) {
      targetCommunityId = resolved.community_view.community.id;
    } else {
      throw new Error('Não foi possível localizar esta comunidade no seu servidor.');
    }
  }

  const { data } = await lemmyApiRequest<{
    community_view?: { subscribed?: 'Subscribed' | 'NotSubscribed' | 'Pending' };
  }>(sessionOrigin, '/api/v3/community/follow', {
    method: 'POST',
    token: session.accessToken,
    body: {
      community_id: targetCommunityId,
      follow,
    },
  });

  return data?.community_view?.subscribed || (follow ? 'Subscribed' : 'NotSubscribed');
}

export async function createLemmyPost(
  session: LemmySession,
  payload: {
    communityId: number;
    name: string;
    body?: string;
    url?: string;
  }
): Promise<LemmyPostView> {
  const { data } = await lemmyApiRequest<{ post_view: Omit<LemmyPostView, 'instanceOrigin'> }>(
    session.instanceOrigin,
    '/api/v3/post',
    {
      method: 'POST',
      token: session.accessToken,
      body: {
        community_id: payload.communityId,
        name: payload.name.trim(),
        ...(payload.body?.trim() ? { body: payload.body.trim() } : {}),
        ...(payload.url?.trim() ? { url: payload.url.trim() } : {}),
      },
    }
  );
  return {
    ...data.post_view,
    instanceOrigin: session.instanceOrigin,
  };
}

export async function createLemmyCommunity(
  session: LemmySession,
  payload: {
    name: string;
    title: string;
    description?: string;
    nsfw?: boolean;
  }
): Promise<LemmyCommunity> {
  const slug = payload.name
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 20);
  const title = payload.title.trim().slice(0, 100);
  const description = payload.description?.trim() || undefined;

  if (!slug || slug.length < 3) {
    throw new Error('O identificador do grupo precisa ter pelo menos 3 caracteres (letras ou números).');
  }
  if (!title) {
    throw new Error('Informe o título do grupo.');
  }

  const body: Record<string, unknown> = {
    name: slug,
    title,
    ...(description ? { description } : {}),
    ...(typeof payload.nsfw === 'boolean' ? { nsfw: payload.nsfw } : {}),
  };

  const { data } = await lemmyApiRequest<{
    community_view?: {
      community?: LemmyCommunity;
      counts?: { subscribers?: number };
    };
  }>(session.instanceOrigin, '/api/v3/community', {
    method: 'POST',
    token: session.accessToken,
    body,
    timeoutMs: 12000,
  });

  const community = data?.community_view?.community;
  if (!community || !community.name) {
    throw new Error('O servidor não retornou os dados do grupo criado.');
  }

  return {
    ...community,
    subscribers: data?.community_view?.counts?.subscribers ?? 1,
  };
}

export async function fetchLemmySubscribedCommunities(
  session: LemmySession,
  timeoutMs = 7000,
  signal?: AbortSignal
): Promise<LemmyCommunity[]> {
  const { data } = await lemmyApiRequest<{
    communities?: Array<{ community?: LemmyCommunity; counts?: { subscribers?: number } }>;
  }>(session.instanceOrigin, '/api/v3/community/list?type_=Subscribed&limit=50', {
    token: session.accessToken,
    timeoutMs,
    signal,
  });

  if (!Array.isArray(data?.communities)) return [];
  const out: LemmyCommunity[] = [];
  for (const row of data.communities) {
    const c = row?.community;
    if (c && c.id && c.name) {
      out.push({
        ...c,
        subscribers: row.counts?.subscribers ?? c.subscribers,
      });
    }
  }
  return out;
}

export interface LemmyMyGroupItem {
  community: LemmyCommunity;
  instanceOrigin: string;
  isModerator: boolean;
  isSubscribed: boolean;
}

export async function fetchLemmyMyGroups(
  session: LemmySession,
  timeoutMs = 8000,
  signal?: AbortSignal
): Promise<LemmyMyGroupItem[]> {
  const sessionOrigin = normalizeLemmyOrigin(session.instanceOrigin);
  const [siteResult, subscribedResult] = await Promise.allSettled([
    lemmyApiRequest<{
      my_user?: {
        follows?: Array<{ community?: LemmyCommunity }>;
        moderates?: Array<{ community?: LemmyCommunity }>;
      };
    }>(sessionOrigin, '/api/v3/site', {
      token: session.accessToken,
      timeoutMs,
      signal,
    }),
    fetchLemmySubscribedCommunities(session, timeoutMs, signal),
  ]);

  if (siteResult.status === 'rejected' && subscribedResult.status === 'rejected') {
    throw siteResult.reason || subscribedResult.reason;
  }

  const byId = new Map<number, LemmyMyGroupItem>();

  const upsert = (
    c: LemmyCommunity | undefined,
    flags: { isModerator?: boolean; isSubscribed?: boolean }
  ) => {
    if (!c || !c.id || !c.name) return;
    const existing = byId.get(c.id);
    if (existing) {
      existing.isModerator = existing.isModerator || Boolean(flags.isModerator);
      existing.isSubscribed = existing.isSubscribed || Boolean(flags.isSubscribed);
      if (typeof c.subscribers === 'number' && c.subscribers > (existing.community.subscribers ?? -1)) {
        existing.community = { ...existing.community, ...c };
      }
    } else {
      byId.set(c.id, {
        community: c,
        instanceOrigin: sessionOrigin,
        isModerator: Boolean(flags.isModerator),
        isSubscribed: Boolean(flags.isSubscribed),
      });
    }
  };

  if (subscribedResult.status === 'fulfilled') {
    for (const c of subscribedResult.value) {
      upsert(c, { isSubscribed: true });
    }
  }

  if (siteResult.status === 'fulfilled') {
    const myUser = siteResult.value.data?.my_user;
    if (Array.isArray(myUser?.follows)) {
      for (const f of myUser.follows) {
        upsert(f?.community, { isSubscribed: true });
      }
    }
    if (Array.isArray(myUser?.moderates)) {
      for (const m of myUser.moderates) {
        upsert(m?.community, { isModerator: true, isSubscribed: true });
      }
    }
  }

  return Array.from(byId.values()).sort((a, b) => {
    if (a.isModerator !== b.isModerator) return a.isModerator ? -1 : 1;
    return (b.community.subscribers || 0) - (a.community.subscribers || 0);
  });
}
