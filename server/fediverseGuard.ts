import dns from 'node:dns/promises';
import net from 'node:net';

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

function isPrivateOrReservedIPv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b, c] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && c === 2) return true; // TEST-NET-1
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function isPrivateOrReservedIPv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower === '::' || lower === '::1') return true;
  if (lower.startsWith('::ffff:')) {
    const mapped = lower.slice(7);
    if (net.isIPv4(mapped)) return isPrivateOrReservedIPv4(mapped);
    return true;
  }
  const firstHextet = parseInt(lower.split(':')[0] || '0', 16);
  if (Number.isNaN(firstHextet)) return true;
  if ((firstHextet & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((firstHextet & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((firstHextet & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if ((firstHextet & 0xffc0) === 0xfec0) return true; // site-local deprecated
  return false;
}

function isPrivateOrReservedIP(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) return isPrivateOrReservedIPv4(ip);
  if (family === 6) return isPrivateOrReservedIPv6(ip);
  return true;
}

/**
 * Normalizes and strictly validates a user-provided Fediverse instance domain/URL
 * to prevent SSRF against loopback, private networks, and cloud metadata endpoints.
 */
export async function validateFediverseInstance(rawInput: string): Promise<string> {
  const trimmed = (rawInput || '').trim();
  if (!trimmed || trimmed.length > 255) {
    throw new Error('Informe um domínio válido de instância (ex.: mastodon.social).');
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
    throw new Error('Credenciais embutidas na URL não são permitidas.');
  }
  if (parsed.port && parsed.port !== '443') {
    throw new Error('Apenas a porta HTTPS padrão (443) é suportada.');
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (
    !hostname ||
    !hostname.includes('.') ||
    net.isIP(hostname) !== 0 ||
    BLOCKED_HOSTNAMES.has(hostname) ||
    BLOCKED_SUFFIXES.some((suffix) => hostname.endsWith(suffix)) ||
    !/^[a-z0-9.-]+$/.test(hostname)
  ) {
    throw new Error('Domínio da instância inválido ou não permitido.');
  }

  let addresses: Array<{ address: string; family: number }>;
  try {
    addresses = await dns.lookup(hostname, { all: true });
  } catch {
    throw new Error(`Não foi possível localizar o servidor "${hostname}". Verifique o endereço.`);
  }

  if (!addresses.length) {
    throw new Error(`Nenhum endereço público encontrado para "${hostname}".`);
  }

  for (const record of addresses) {
    if (isPrivateOrReservedIP(record.address)) {
      throw new Error('Endereço de rede privada ou reservada não é permitido.');
    }
  }

  return `https://${hostname}`;
}

const ALLOWED_PROXY_PATH_PREFIXES = [
  '/api/v1/',
  '/api/v2/',
  '/api/v3/',
  '/api/auth/',
  '/api/me',
  '/api/posts',
  '/api/read',
  '/api/collections/',
];

export function validateFediverseApiPath(rawPath: string): string {
  const path = (rawPath || '').trim();
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) {
    throw new Error('Caminho de API inválido.');
  }
  if (!ALLOWED_PROXY_PATH_PREFIXES.some((prefix) => path.startsWith(prefix))) {
    throw new Error('Endpoint não permitido pelo proxy.');
  }
  if (path.includes('..')) {
    throw new Error('Caminho de API inválido.');
  }
  return path;
}
