export interface NativeCorsHttpOptions {
  url: string;
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
  headers?: Record<string, string>;
  body?: string | Record<string, unknown> | URLSearchParams;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** When true, try same-origin CORS proxy (/api/fediverse/proxy -> /api/oauth-proxy) before direct fetch. */
  preferProxy?: boolean;
}

export interface NativeCorsHttpResult {
  ok: boolean;
  status: number;
  data: unknown;
  rawText: string;
  headers: Record<string, string>;
}

/**
 * Optional external proxy origin (e.g. Cloudflare Worker) when hosted on a pure static site.
 * Defaults to same-origin (''), calling `/api/fediverse/proxy`, `/api/fediverse/writefreely/login`,
 * and `/api/oauth-proxy`.
 */
export function getCorsProxyBaseUrl(): string {
  try {
    const raw = (import.meta as unknown as { env?: Record<string, string | undefined> }).env
      ?.VITE_DORA_PROXY_URL;
    return typeof raw === 'string' ? raw.trim().replace(/\/+$/, '') : '';
  } catch {
    return '';
  }
}

function normalizeHeaders(
  input?: Record<string, string> | Headers | null
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!input) return out;
  if (input instanceof Headers) {
    input.forEach((value, key) => {
      out[key.toLowerCase()] = value;
    });
    return out;
  }
  for (const [key, value] of Object.entries(input)) {
    if (typeof value === 'string') {
      out[key.toLowerCase()] = value;
    }
  }
  return out;
}

function parseMaybeJson(raw: unknown): { data: unknown; rawText: string } {
  if (raw === null || raw === undefined) {
    return { data: null, rawText: '' };
  }
  if (typeof raw === 'string') {
    if (!raw.trim()) return { data: null, rawText: '' };
    try {
      return { data: JSON.parse(raw), rawText: raw };
    } catch {
      return { data: null, rawText: raw };
    }
  }
  try {
    return { data: raw, rawText: JSON.stringify(raw) };
  } catch {
    return { data: raw, rawText: String(raw) };
  }
}

function stripHeaderCaseInsensitive(
  input: Record<string, string>,
  headerName: string
): Record<string, string> {
  const lower = headerName.toLowerCase();
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(input)) {
    if (k.toLowerCase() !== lower) {
      out[k] = v;
    }
  }
  return out;
}

async function tryServerCorsProxy(params: {
  url: string;
  method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
  headers: Record<string, string>;
  body?: string | Record<string, unknown> | URLSearchParams;
  signal: AbortSignal;
}): Promise<NativeCorsHttpResult | null> {
  if (typeof window === 'undefined' || !/^https?:$/.test(window.location.protocol)) {
    return null;
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(params.url);
  } catch {
    return null;
  }

  const authHeader = Object.entries(params.headers).find(
    ([k]) => k.toLowerCase() === 'authorization'
  )?.[1];
  let accessToken: string | undefined;
  let authScheme: 'Bearer' | 'Token' = 'Bearer';
  if (authHeader) {
    if (/^Token\s+/i.test(authHeader)) {
      authScheme = 'Token';
      accessToken = authHeader.replace(/^Token\s+/i, '').trim();
    } else {
      accessToken = authHeader.replace(/^Bearer\s+/i, '').trim();
    }
  }

  let jsonBody: Record<string, unknown> | undefined;
  if (params.method !== 'GET' && params.method !== 'DELETE' && params.body !== undefined) {
    if (params.body instanceof URLSearchParams) {
      const obj: Record<string, string> = {};
      params.body.forEach((v, k) => {
        obj[k] = v;
      });
      jsonBody = obj;
    } else if (typeof params.body === 'string') {
      try {
        const parsed = JSON.parse(params.body);
        if (parsed && typeof parsed === 'object') {
          jsonBody = parsed as Record<string, unknown>;
        }
      } catch {
        // Non-JSON string body not supported by JSON proxy
        return null;
      }
    } else if (params.body && typeof params.body === 'object') {
      jsonBody = params.body;
    }
  }

  const proxyBase = getCorsProxyBaseUrl();
  const proxyPayload = {
    instance: parsedUrl.origin,
    path: `${parsedUrl.pathname}${parsedUrl.search}`,
    method: params.method,
    ...(accessToken ? { token: accessToken, accessToken, authScheme } : {}),
    ...(jsonBody !== undefined ? { body: jsonBody, payload: jsonBody } : {}),
  };

  const candidates = [`${proxyBase}/api/fediverse/proxy`, `${proxyBase}/api/oauth-proxy`];

  for (const endpoint of candidates) {
    if (params.signal.aborted) return null;
    try {
      const proxyResp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(proxyPayload),
        signal: params.signal,
      });

      const contentType = (proxyResp.headers.get('content-type') || '').toLowerCase();
      if (!contentType.includes('application/json')) {
        // Static host SPA fallback (index.html) or unavailable endpoint
        continue;
      }

      if (!proxyResp.ok) {
        // Endpoint rejected route or unavailable; try next candidate
        continue;
      }

      const envelope = (await proxyResp.json().catch(() => null)) as {
        ok?: boolean;
        status?: number;
        data?: unknown;
        rawText?: string;
        link?: string;
        headers?: Record<string, string>;
      } | null;

      if (envelope && typeof envelope === 'object' && 'status' in envelope) {
        const parsed = parseMaybeJson(envelope.data ?? envelope.rawText);
        const outHeaders = normalizeHeaders(envelope.headers);
        if (envelope.link && !outHeaders['link']) {
          outHeaders['link'] = envelope.link;
        }
        return {
          ok: Boolean(envelope.ok),
          status: Number(envelope.status || 0),
          data: parsed.data,
          rawText: envelope.rawText || parsed.rawText,
          headers: outHeaders,
        };
      }
    } catch {
      // Try next candidate
    }
  }

  return null;
}

/**
 * Web-safe HTTP request helper for Fediverse/WriteFreely API calls.
 * Uses standard browser `fetch(...)` without unnecessary headers on public GET
 * (preventing CORS preflight OPTIONS errors), with SSRF-hardened proxy routing
 * via `/api/fediverse/proxy` and `/api/oauth-proxy` whenever CORS blocks direct
 * browser requests (or immediately when `preferProxy: true`, such as WriteFreely).
 */
export async function nativeCorsHttpRequest(
  options: NativeCorsHttpOptions
): Promise<NativeCorsHttpResult> {
  const {
    url,
    method = 'GET',
    headers: rawHeaders,
    body,
    timeoutMs = 10000,
    signal,
    preferProxy = false,
  } = options;

  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const upperMethod = method.toUpperCase() as 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
  const isGet = upperMethod === 'GET';

  const controller = new AbortController();
  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  let headers: Record<string, string> = { ...(rawHeaders || {}) };
  if (isGet) {
    headers = stripHeaderCaseInsensitive(headers, 'content-type');
  } else if (!Object.keys(headers).some((k) => k.toLowerCase() === 'accept')) {
    headers['Accept'] = 'application/json';
  }

  let fetchBody: BodyInit | undefined = undefined;
  if (!isGet) {
    if (body instanceof URLSearchParams) {
      fetchBody = body;
    } else if (typeof body === 'string') {
      fetchBody = body;
    } else if (body && typeof body === 'object') {
      fetchBody = JSON.stringify(body);
      if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
        headers['Content-Type'] = 'application/json';
      }
    }
  }

  const hasHeaders = Object.keys(headers).length > 0;

  try {
    if (preferProxy) {
      const proxied = await tryServerCorsProxy({
        url,
        method: upperMethod,
        headers,
        body,
        signal: controller.signal,
      });
      if (proxied) {
        return proxied;
      }
    }

    const resp = await fetch(url, {
      method: upperMethod,
      ...(hasHeaders ? { headers } : {}),
      ...(fetchBody !== undefined ? { body: fetchBody } : {}),
      signal: controller.signal,
    });

    let parsedData: unknown = null;
    let rawText = '';
    try {
      const cloned = resp.clone();
      parsedData = await resp.json();
      rawText = await cloned.text().catch(() => '');
    } catch {
      rawText = await resp.text().catch(() => '');
      parsedData = parseMaybeJson(rawText).data;
    }

    return {
      ok: resp.ok,
      status: resp.status,
      data: parsedData,
      rawText,
      headers: normalizeHeaders(resp.headers),
    };
  } catch (err) {
    if (!preferProxy && !signal?.aborted && !controller.signal.aborted) {
      const proxied = await tryServerCorsProxy({
        url,
        method: upperMethod,
        headers,
        body,
        signal: controller.signal,
      });
      if (proxied) {
        return proxied;
      }
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

export async function nativeCorsUploadMedia(options: {
  url: string;
  headers?: Record<string, string>;
  file: File;
  fileField?: string;
  extraFields?: Record<string, string>;
  timeoutMs?: number;
}): Promise<NativeCorsHttpResult> {
  const { url, headers: rawHeaders, file, fileField = 'file', extraFields } = options;

  const formData = new FormData();
  formData.append(fileField, file, file.name || 'photo.jpg');
  if (extraFields) {
    for (const [key, value] of Object.entries(extraFields)) {
      if (value !== undefined && value !== '') {
        formData.append(key, value);
      }
    }
  }

  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      ...(rawHeaders || {}),
    },
    body: formData,
  });
  const rawText = await resp.text().catch(() => '');
  const { data: parsedData } = parseMaybeJson(rawText);
  return {
    ok: resp.ok,
    status: resp.status,
    data: parsedData,
    rawText,
    headers: normalizeHeaders(resp.headers),
  };
}
