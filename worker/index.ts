interface AssetsBinding {
  fetch(request: Request): Promise<Response>;
}

interface WorkerEnv {
  ASSETS: AssetsBinding;
}

const ASSET_LINKS_JSON = [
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
];

const ALLOWED_OAUTH_POST_PATHS = new Set([
  '/api/v1/apps',
  '/oauth/token',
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

const ALLOWED_SAFE_READ_PATH_PREFIXES = [
  '/api/v1/timelines/home',
  '/api/v1/timelines/public',
  '/api/v1/timelines/tag/',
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

function isSafeFediverseApiPath(rawPath: string): boolean {
  const path = rawPath.trim();
  if (!path || path.length > 512 || !path.startsWith('/api/')) return false;
  if (
    path.includes('..') ||
    path.includes('//') ||
    path.includes('\\') ||
    path.includes('@') ||
    /[\r\n\0\s]/.test(path)
  ) {
    return false;
  }
  const pathOnly = path.split('?')[0] || '';
  return ALLOWED_SAFE_READ_PATH_PREFIXES.some(
    (prefix) => pathOnly === prefix || pathOnly.startsWith(prefix)
  );
}

const MAX_PROXY_MEDIA_BYTES = 12 * 1024 * 1024;
const ALLOWED_VISIBILITIES = new Set(['public', 'unlisted', 'private', 'direct']);

const ALLOWED_APP_FIELDS = ['client_name', 'redirect_uris', 'scopes', 'website'] as const;
const ALLOWED_TOKEN_FIELDS = [
  'grant_type',
  'client_id',
  'client_secret',
  'redirect_uri',
  'code',
  'scope',
  'code_verifier',
] as const;

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata',
]);

const BLOCKED_SUFFIXES = [
  '.localhost',
  '.local',
  '.localdomain',
  '.internal',
  '.arpa',
  '.home',
  '.lan',
];

function isIpLiteralHostname(hostname: string): boolean {
  // Reject IPv6 brackets, colons, standard IPv4, and numeric/hex/octal IP shorthands
  if (hostname.includes(':') || hostname.startsWith('[')) return true;
  if (/^\d+(\.\d+){0,3}$/.test(hostname)) return true;
  if (/^0x[0-9a-f]+$/i.test(hostname)) return true;
  return false;
}

function validatePublicInstanceOrigin(rawInstance: string): string {
  const trimmed = (rawInstance || '').trim();
  if (!trimmed || trimmed.length > 255) {
    throw new Error('Instância inválida.');
  }

  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new Error('URL da instância inválida.');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Apenas instâncias com HTTPS são suportadas.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Credenciais na URL não são permitidas.');
  }
  if (parsed.port && parsed.port !== '443') {
    throw new Error('Apenas a porta HTTPS padrão (443) é suportada.');
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (
    !hostname ||
    !hostname.includes('.') ||
    isIpLiteralHostname(hostname) ||
    BLOCKED_HOSTNAMES.has(hostname) ||
    BLOCKED_SUFFIXES.some((suffix) => hostname.endsWith(suffix)) ||
    !/^[a-z0-9.-]+$/.test(hostname)
  ) {
    throw new Error('Domínio da instância inválido ou não permitido.');
  }

  return `https://${hostname}`;
}

function decodeHtmlEntitiesWorker(input: string): string {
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

function stripTagsWorker(html: string): string {
  return decodeHtmlEntitiesWorker(
    html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/[ \t\r\f\v]+/g, ' ')
      .replace(/\n\s+/g, '\n')
      .trim()
  );
}

function extractMetaWorker(html: string, names: string[]): string {
  for (const name of names) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re1 = new RegExp(
      `<meta[^>]+(?:property|name)=["']${escaped}["'][^>]+content=["']([^"']+)["']`,
      'i'
    );
    const m1 = html.match(re1);
    if (m1?.[1]) return decodeHtmlEntitiesWorker(m1[1].trim());
    const re2 = new RegExp(
      `<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${escaped}["']`,
      'i'
    );
    const m2 = html.match(re2);
    if (m2?.[1]) return decodeHtmlEntitiesWorker(m2[1].trim());
  }
  return '';
}

function resolveHttpUrlWorker(raw: string, baseUrl: string): string {
  if (!raw) return '';
  try {
    const resolved = new URL(raw, baseUrl);
    return resolved.protocol === 'https:' || resolved.protocol === 'http:' ? resolved.toString() : '';
  } catch {
    return '';
  }
}

function extractReadableArticleWorker(html: string, baseUrl: string): {
  title: string;
  author: string;
  image: string;
  description: string;
  paragraphs: string[];
} {
  const ogTitle = extractMetaWorker(html, ['og:title', 'twitter:title']);
  const titleTagMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const titleTag = titleTagMatch?.[1] ? stripTagsWorker(titleTagMatch[1]) : '';
  const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const h1Text = h1Match?.[1] ? stripTagsWorker(h1Match[1]) : '';
  const title = ogTitle || h1Text || titleTag;

  let author = extractMetaWorker(html, ['author', 'article:author', 'twitter:creator']);
  if (!author) {
    const jsonLdAuthor = html.match(/"author"\s*:\s*\{[^}]*"name"\s*:\s*"([^"]{2,100})"/i);
    if (jsonLdAuthor?.[1]) author = decodeHtmlEntitiesWorker(jsonLdAuthor[1].trim());
  }

  let image = resolveHttpUrlWorker(
    extractMetaWorker(html, ['og:image', 'twitter:image', 'twitter:image:src']),
    baseUrl
  );

  const description = extractMetaWorker(html, [
    'og:description',
    'description',
    'twitter:description',
  ]);

  const articleMatch = html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i);
  const mainMatch = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  const bodyMatch = html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  let region = articleMatch?.[1] || mainMatch?.[1] || bodyMatch?.[1] || html;

  if (!image) {
    const imgMatch = region.match(/<img[^>]+src=["']([^"']+)["']/i);
    if (imgMatch?.[1]) {
      image = resolveHttpUrlWorker(decodeHtmlEntitiesWorker(imgMatch[1].trim()), baseUrl);
    }
  }

  region = region
    .replace(/<(script|style|noscript|svg|nav|footer|aside|form|button|iframe)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');

  const blockRegex = /<(h2|h3|p|blockquote|li)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  const paragraphs: string[] = [];
  const seen = new Set<string>();
  let match: RegExpExecArray | null;

  while ((match = blockRegex.exec(region)) !== null) {
    const tag = match[1].toLowerCase();
    const text = stripTagsWorker(match[2]);
    if (!text) continue;
    if (tag === 'p' && text.length < 18) continue;
    if (tag === 'li' && text.length < 14) continue;
    if (seen.has(text)) continue;
    seen.add(text);
    paragraphs.push(tag === 'h2' || tag === 'h3' ? `## ${text}` : text);
    if (paragraphs.length >= 120) break;
  }

  return { title, author, image, description, paragraphs };
}

async function handleReadArticle(rawUrl: string): Promise<Response> {
  try {
    let currentUrl: URL;
    try {
      currentUrl = new URL(rawUrl.trim());
    } catch {
      return jsonResponse({ ok: false, error: 'URL inválida.' }, 400);
    }
    if (currentUrl.protocol !== 'https:' && currentUrl.protocol !== 'http:') {
      return jsonResponse({ ok: false, error: 'Protocolo não permitido.' }, 400);
    }

    let upstreamResp: Response | null = null;
    for (let hop = 0; hop < 4; hop += 1) {
      validatePublicInstanceOrigin(currentUrl.hostname);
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
          const parsedFromJson = extractReadableArticleWorker(contentHtml, currentUrl.toString());
          extracted = {
            title:
              (typeof jsonObj.name === 'string' ? jsonObj.name : '') ||
              (typeof jsonObj.title === 'string' ? jsonObj.title : '') ||
              parsedFromJson.title,
            author: parsedFromJson.author,
            image: parsedFromJson.image,
            description: parsedFromJson.description,
            paragraphs:
              parsedFromJson.paragraphs.length > 0
                ? parsedFromJson.paragraphs
                : stripTagsWorker(contentHtml)
                    .split(/\n{2,}/)
                    .map((p) => p.trim())
                    .filter(Boolean),
          };
        }
      } else if (contentType.includes('text/html') || contentType.includes('application/xhtml')) {
        const html = (await upstreamResp.text()).slice(0, 600_000);
        extracted = extractReadableArticleWorker(html, currentUrl.toString());
      }
    }

    // ActivityPub JSON fallback for WriteFreely / Fediverse blogs when HTML body is sparse
    if (extracted.paragraphs.length < 2) {
      try {
        validatePublicInstanceOrigin(currentUrl.hostname);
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
            const apExtracted = extractReadableArticleWorker(apContent, currentUrl.toString());
            const fallbackParas =
              apExtracted.paragraphs.length > 0
                ? apExtracted.paragraphs
                : stripTagsWorker(apContent)
                    .split(/\n{2,}/)
                    .map((p) => p.trim())
                    .filter(Boolean);
            if (fallbackParas.length > extracted.paragraphs.length) {
              extracted = {
                title: extracted.title || (typeof apJson?.name === 'string' ? apJson.name : '') || apExtracted.title,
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
      return jsonResponse({ ok: false });
    }

    return jsonResponse({
      ok: true,
      finalUrl: currentUrl.toString(),
      ...extracted,
    });
  } catch {
    return jsonResponse({ ok: false });
  }
}

function decodeBase64ToBytes(base64: string): Uint8Array {
  const cleaned = base64.replace(/\s+/g, '');
  const estimatedBytes = Math.floor((cleaned.length * 3) / 4);
  if (estimatedBytes > MAX_PROXY_MEDIA_BYTES) {
    throw new Error('A imagem excede o limite de 12 MB suportado pelo proxy.');
  }
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  if (bytes.byteLength > MAX_PROXY_MEDIA_BYTES) {
    throw new Error('A imagem excede o limite de 12 MB suportado pelo proxy.');
  }
  return bytes;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

async function handleOAuthProxy(request: Request): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204 });
  }

  if (request.method !== 'POST') {
    return jsonResponse({ ok: false, status: 405, error: 'Método não permitido.' }, 405);
  }

  let body: {
    action?: unknown;
    url?: unknown;
    instance?: unknown;
    path?: unknown;
    method?: unknown;
    payload?: unknown;
    body?: unknown;
    accessToken?: unknown;
    token?: unknown;
    authScheme?: unknown;
    fileBase64?: unknown;
    fileMimeType?: unknown;
    fileName?: unknown;
    description?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ ok: false, status: 400, error: 'Corpo JSON inválido.' }, 400);
  }

  if (body?.action === 'read_article' && typeof body?.url === 'string') {
    return handleReadArticle(body.url);
  }

  let instanceOrigin: string;
  try {
    instanceOrigin = validatePublicInstanceOrigin(String(body?.instance || ''));
  } catch (err) {
    return jsonResponse(
      { ok: false, status: 400, error: err instanceof Error ? err.message : 'Instância inválida.' },
      400
    );
  }

  const apiPath = typeof body?.path === 'string' ? body.path.trim() : '';
  const requestedMethod =
    typeof body?.method === 'string' ? body.method.trim().toUpperCase() : '';
  const isReadPath = isSafeFediverseApiPath(apiPath);
  const isStatusActionPath = isAllowedStatusActionPath(apiPath);
  const isWfPostPath = isWriteFreelyPostPath(apiPath);
  const isGetRequest =
    requestedMethod === 'GET' ||
    (requestedMethod === '' &&
      (apiPath === '/api/v1/accounts/verify_credentials' ||
        (!ALLOWED_OAUTH_POST_PATHS.has(apiPath) && !isStatusActionPath && !isWfPostPath && isReadPath)));

  if (!isGetRequest && !ALLOWED_OAUTH_POST_PATHS.has(apiPath) && !isStatusActionPath && !isWfPostPath) {
    return jsonResponse(
      { ok: false, status: 400, error: 'Endpoint OAuth não permitido.' },
      400
    );
  }
  if (isGetRequest && !isReadPath) {
    return jsonResponse(
      { ok: false, status: 400, error: 'Caminho de leitura não permitido.' },
      400
    );
  }

  const targetUrl = `${instanceOrigin}${apiPath}`;

  try {
    let upstreamResp: Response;

    if (isGetRequest) {
      const token =
        typeof body?.accessToken === 'string' && body.accessToken.trim()
          ? body.accessToken.trim()
          : typeof body?.token === 'string'
          ? body.token.trim()
          : '';
      const authScheme = body?.authScheme === 'Token' ? 'Token' : 'Bearer';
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
              isSafeFediverseApiPath(nextPath)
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
        typeof body?.accessToken === 'string' && body.accessToken.trim()
          ? body.accessToken.trim()
          : typeof body?.token === 'string'
          ? body.token.trim()
          : '';
      if (!token) {
        return jsonResponse({ ok: false, status: 401, error: 'Token ausente.' }, 401);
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
      const token = typeof body?.accessToken === 'string' ? body.accessToken.trim() : '';
      const fileBase64 = typeof body?.fileBase64 === 'string' ? body.fileBase64 : '';
      if (!token || !fileBase64) {
        return jsonResponse(
          { ok: false, status: 400, error: 'Token ou arquivo de imagem ausente.' },
          400
        );
      }

      const rawMime = typeof body?.fileMimeType === 'string' ? body.fileMimeType.trim() : 'image/jpeg';
      const mimeType = /^image\/[a-z0-9.+-]+$/i.test(rawMime) ? rawMime : 'image/jpeg';
      const rawName = typeof body?.fileName === 'string' ? body.fileName.trim() : 'photo.jpg';
      const safeName = rawName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'photo.jpg';

      let bytes: Uint8Array;
      try {
        bytes = decodeBase64ToBytes(fileBase64);
      } catch (err) {
        return jsonResponse(
          { ok: false, status: 413, error: err instanceof Error ? err.message : 'Imagem muito grande.' },
          413
        );
      }

      const formData = new FormData();
      const blob = new Blob([bytes.slice().buffer], { type: mimeType });
      formData.append('file', blob, safeName);
      if (typeof body?.description === 'string' && body.description.trim()) {
        formData.append('description', body.description.trim().slice(0, 1500));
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
      const token = typeof body?.accessToken === 'string' ? body.accessToken.trim() : '';
      if (!token) {
        return jsonResponse({ ok: false, status: 400, error: 'Token ausente.' }, 400);
      }

      const payloadObj =
        body?.payload && typeof body.payload === 'object'
          ? (body.payload as Record<string, unknown>)
          : {};
      const formParams = new URLSearchParams();
      if (typeof payloadObj.status === 'string') {
        formParams.set('status', payloadObj.status.slice(0, 5000));
      }
      if (
        typeof payloadObj.visibility === 'string' &&
        ALLOWED_VISIBILITIES.has(payloadObj.visibility)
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
        typeof body?.accessToken === 'string' && body.accessToken.trim()
          ? body.accessToken.trim()
          : typeof body?.token === 'string'
          ? body.token.trim()
          : '';
      const jsonPayload =
        body?.body && typeof body.body === 'object'
          ? body.body
          : body?.payload && typeof body.payload === 'object'
          ? body.payload
          : {};
      const reqHeaders: Record<string, string> = {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'User-Agent': 'DoraSocial/1.0',
      };
      if (token) {
        const authScheme = body?.authScheme === 'Bearer' ? 'Bearer' : 'Token';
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
        body?.payload && typeof body.payload === 'object'
          ? (body.payload as Record<string, unknown>)
          : {};
      const allowedKeys = apiPath === '/api/v1/apps' ? ALLOWED_APP_FIELDS : ALLOWED_TOKEN_FIELDS;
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

    return jsonResponse({
      ok: upstreamResp.ok,
      status: upstreamResp.status,
      link: upstreamResp.headers.get('link') || '',
      data: parsed,
      rawText: rawText.slice(0, 1200),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erro de comunicação com o servidor remoto.';
    return jsonResponse(
      {
        ok: false,
        status: 502,
        error: msg,
        rawText: msg,
      },
      502
    );
  }
}

async function handleLemmyProxy(request: Request): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
  }
  if (request.method !== 'POST') {
    return jsonResponse({ ok: false, status: 405, error: 'Método não permitido.' }, 405);
  }

  try {
    const originHeader = request.headers.get('origin');
    const requestOrigin = new URL(request.url).origin;
    if (originHeader && originHeader !== requestOrigin) {
      return jsonResponse({ ok: false, status: 403, error: 'Origem não autorizada.' }, 403);
    }

    const body = (await request.json()) as {
      instance?: string;
      path?: string;
      method?: string;
      accessToken?: string;
      payload?: Record<string, unknown>;
    };

    const instanceOrigin = validatePublicInstanceOrigin(String(body?.instance || ''));
    const apiPath = typeof body?.path === 'string' ? body.path.trim() : '';
    const method = typeof body?.method === 'string' ? body.method.trim().toUpperCase() : 'GET';

    if (
      (method !== 'GET' && method !== 'POST' && method !== 'PUT') ||
      !apiPath ||
      apiPath.length > 512 ||
      !apiPath.startsWith('/api/v3/') ||
      apiPath.includes('..') ||
      apiPath.includes('//') ||
      apiPath.includes('\\') ||
      /[\r\n\0\s]/.test(apiPath)
    ) {
      return jsonResponse({ ok: false, status: 400, error: 'Endpoint Lemmy inválido.' }, 400);
    }

    const token = typeof body?.accessToken === 'string' ? body.accessToken.trim() : '';
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'User-Agent': 'DoraSocial/1.0',
    };
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    let bodyStr: string | undefined;
    if (method !== 'GET' && body?.payload && typeof body.payload === 'object') {
      headers['Content-Type'] = 'application/json';
      bodyStr = JSON.stringify(body.payload);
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

    return jsonResponse({
      ok: upstreamResp.ok,
      status: upstreamResp.status,
      data: parsed,
      rawText: rawText.slice(0, 1200),
    });
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : 'Não foi possível conectar ao servidor de fóruns.';
    return jsonResponse({ ok: false, status: 502, error: msg, rawText: msg }, 502);
  }
}

async function handleWriteFreelyLogin(request: Request): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
  }
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Método não permitido.' }, 405);
  }
  try {
    const originHeader = request.headers.get('origin');
    const requestOrigin = new URL(request.url).origin;
    if (originHeader && originHeader !== requestOrigin) {
      return jsonResponse({ error: 'Origem não autorizada.' }, 403);
    }

    const body = (await request.json()) as {
      instance?: string;
      username?: string;
      password?: string;
    };
    const instanceOrigin = validatePublicInstanceOrigin(String(body?.instance || ''));
    const alias = String(body?.username || '').trim();
    const pass = String(body?.password || '');

    if (!alias || !pass) {
      return jsonResponse({ error: 'Informe seu usuário e senha da conta de blog.' }, 400);
    }

    const loginResp = await fetch(`${instanceOrigin}/api/auth/login`, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(12000),
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'User-Agent': 'DoraSocial/1.0',
      },
      body: JSON.stringify({ alias, pass }),
    });

    const loginData = (await loginResp.json().catch(() => ({}))) as {
      data?: {
        access_token?: string;
        user?: { username?: string };
      };
      error_msg?: string;
    };

    if (!loginResp.ok || !loginData.data?.access_token) {
      return jsonResponse(
        { error: loginData.error_msg || 'Usuário ou senha inválidos nesta instância WriteFreely.' },
        401
      );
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
          'User-Agent': 'DoraSocial/1.0',
        },
      });
      if (colResp.ok) {
        const colJson = (await colResp.json()) as {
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

    return jsonResponse({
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
    return jsonResponse({ error: message }, 400);
  }
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);

    // Explicitly serve Android Digital Asset Links JSON (prevent SPA index.html fallback)
    if (url.pathname === '/.well-known/assetlinks.json') {
      return new Response(JSON.stringify(ASSET_LINKS_JSON, null, 2), {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'public, max-age=3600',
        },
      });
    }

    if (url.pathname === '/api/article-reader' && request.method === 'POST') {
      try {
        const payload = (await request.json()) as { url?: unknown };
        if (typeof payload?.url === 'string') {
          return handleReadArticle(payload.url);
        }
      } catch {
        // Invalid JSON
      }
      return jsonResponse({ ok: false, error: 'URL inválida.' }, 400);
    }

    if (url.pathname === '/api/lemmy-proxy') {
      return handleLemmyProxy(request);
    }

    if (url.pathname === '/api/fediverse/writefreely/login') {
      return handleWriteFreelyLogin(request);
    }

    if (url.pathname === '/api/oauth-proxy' || url.pathname === '/api/fediverse/proxy') {
      return handleOAuthProxy(request);
    }
    return env.ASSETS.fetch(request);
  },
};
