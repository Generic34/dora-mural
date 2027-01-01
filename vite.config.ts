import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import type { IncomingMessage, ServerResponse } from 'http';
import path from 'path';
import { defineConfig, type Plugin } from 'vite';
import {
  validateFediverseApiPath,
  validateFediverseInstance,
} from './server/fediverseGuard';

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  const maxBytes = 1024 * 1024;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new Error('Corpo da requisição muito grande.');
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  const parsed = JSON.parse(raw);
  return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

/**
 * SSRF-hardened dev/preview middleware so WriteFreely & Fediverse CORS proxy routes
 * also work if Vite is started directly (`vite` / `vite preview`) without `server.ts`.
 * When `server.ts` runs, Express handles these routes first.
 */
function writeFreelyDevProxyPlugin(): Plugin {
  const handleMiddleware = async (
    req: IncomingMessage,
    res: ServerResponse,
    next: () => void
  ) => {
    const urlPath = (req.url || '').split('?')[0] || '';
    if (
      req.method !== 'POST' ||
      (urlPath !== '/api/fediverse/writefreely/login' && urlPath !== '/api/fediverse/proxy')
    ) {
      next();
      return;
    }

    try {
      const originHeader = req.headers.origin;
      const hostHeader = req.headers.host;
      if (originHeader && hostHeader) {
        try {
          const parsedOrigin = new URL(originHeader);
          if (parsedOrigin.host !== hostHeader) {
            sendJson(res, 403, { error: 'Origem não autorizada.' });
            return;
          }
        } catch {
          sendJson(res, 403, { error: 'Origem não autorizada.' });
          return;
        }
      }

      const body = await readJsonBody(req);

      if (urlPath === '/api/fediverse/writefreely/login') {
        const instanceOrigin = await validateFediverseInstance(String(body.instance || ''));
        const alias = String(body.username || '').trim();
        const pass = String(body.password || '');
        if (!alias || !pass) {
          sendJson(res, 400, { error: 'Informe seu usuário e senha da conta de blog.' });
          return;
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
          data?: { access_token?: string; user?: { username?: string } };
          error_msg?: string;
        };

        if (!loginResp.ok || !loginData.data?.access_token) {
          sendJson(res, 401, {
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

        sendJson(res, 200, {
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
        return;
      }

      // /api/fediverse/proxy
      const instanceOrigin = await validateFediverseInstance(String(body.instance || ''));
      const apiPath = validateFediverseApiPath(String(body.path || ''));
      const methodRaw = String(body.method || 'GET').toUpperCase();
      const allowedMethods = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
      if (!allowedMethods.has(methodRaw)) {
        sendJson(res, 400, { error: 'Método HTTP não permitido.' });
        return;
      }

      const headers: Record<string, string> = {
        Accept: 'application/json',
        'User-Agent': 'DoraSocial/1.0',
      };
      const token =
        typeof body.token === 'string' && body.token.trim()
          ? body.token.trim()
          : typeof body.accessToken === 'string'
          ? body.accessToken.trim()
          : '';
      const authScheme = body.authScheme === 'Token' ? 'Token' : 'Bearer';
      if (token) {
        headers['Authorization'] = `${authScheme} ${token}`;
      }

      let fetchBody: string | undefined;
      if (methodRaw !== 'GET' && methodRaw !== 'DELETE' && body.body !== undefined) {
        headers['Content-Type'] = 'application/json';
        fetchBody = JSON.stringify(body.body);
      }

      const upstreamResp = await fetch(`${instanceOrigin}${apiPath}`, {
        method: methodRaw,
        redirect: 'manual',
        signal: AbortSignal.timeout(20000),
        headers,
        ...(fetchBody !== undefined ? { body: fetchBody } : {}),
      });

      const rawText = await upstreamResp.text().catch(() => '');
      let parsed: unknown = null;
      if (rawText) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = { raw: rawText.slice(0, 500) };
        }
      }

      sendJson(res, 200, {
        ok: upstreamResp.ok,
        status: upstreamResp.status,
        link: upstreamResp.headers.get('link') || '',
        data: parsed,
        rawText: rawText.slice(0, 1200),
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Erro ao encaminhar requisição para o servidor remoto.';
      sendJson(res, 502, { ok: false, status: 502, error: message, rawText: message });
    }
  };

  return {
    name: 'dora-writefreely-cors-proxy',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        void handleMiddleware(req, res, next);
      });
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        void handleMiddleware(req, res, next);
      });
    },
  };
}

export default defineConfig(() => {
  return {
    base: './',
    plugins: [
      react(),
      tailwindcss(),
      writeFreelyDevProxyPlugin(),
      // Copies src/assets into dist/ so asset paths resolve in production builds.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
