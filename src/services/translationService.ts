import { useEffect, useState } from 'react';
import { AppLanguage } from '../i18n/I18nContext';
import { MastodonSession, PixelfedSession } from '../types/fediverse';
import { getTranslationParam } from '../utils/doraBridge';

const AUTO_TRANSLATE_KEY = 'dora_auto_translate_v1';
const TRANSLATION_CACHE_KEY = 'dora_translation_cache_v3';
const AUTO_TRANSLATE_EVENT = 'dora:auto-translate-changed';
const MAX_CACHE_ENTRIES = 500;

interface CacheEntry {
  text: string;
  ts: number;
}

const memoryCache = new Map<string, string>();
let cacheHydrated = false;

function hydrateCache(): void {
  if (cacheHydrated || typeof window === 'undefined') return;
  cacheHydrated = true;
  try {
    // Wipe legacy caches that may contain MyMemory errors or untranslated duplicates
    window.localStorage.removeItem('dora_translation_cache_v1');
    window.localStorage.removeItem('dora_translation_cache_v2');
    const raw = window.localStorage.getItem(TRANSLATION_CACHE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, CacheEntry>;
    if (parsed && typeof parsed === 'object') {
      for (const [k, v] of Object.entries(parsed)) {
        if (
          v &&
          typeof v.text === 'string' &&
          !/INVALID SOURCE LANGUAGE|INVALID TARGET LANGUAGE|INVALID LANGUAGE PAIR|MYMEMORY WARNING/i.test(
            v.text
          )
        ) {
          memoryCache.set(k, v.text);
        }
      }
    }
  } catch {
    // Ignore storage read errors
  }
}

let persistTimer: number | null = null;
function schedulePersistCache(): void {
  if (typeof window === 'undefined') return;
  if (persistTimer !== null) return;
  persistTimer = window.setTimeout(() => {
    persistTimer = null;
    try {
      const entries = Array.from(memoryCache.entries());
      const trimmed = entries.slice(-MAX_CACHE_ENTRIES);
      const obj: Record<string, CacheEntry> = {};
      const now = Date.now();
      for (const [k, v] of trimmed) {
        obj[k] = { text: v, ts: now };
      }
      window.localStorage.setItem(TRANSLATION_CACHE_KEY, JSON.stringify(obj));
    } catch {
      // Ignore quota errors
    }
  }, 600);
}

function hashString(input: string): string {
  let h = 5381;
  for (let i = 0; i < input.length; i += 1) {
    h = ((h << 5) + h) ^ input.charCodeAt(i);
  }
  return (h >>> 0).toString(36);
}

function makeCacheKey(targetLang: AppLanguage, text: string): string {
  const normalized = text.trim();
  return `${targetLang}::${normalized.length}::${hashString(normalized)}`;
}

export function getAutoTranslateEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const rawStored = window.localStorage.getItem(AUTO_TRANSLATE_KEY);
    const param = getTranslationParam();
    if (param !== null) {
      // Explicit URL query parameter `?traducao=true|false` from Dora Core takes precedence
      // unless the user explicitly toggled it in the current runtime session.
      if (!userToggledInRuntime) {
        return param;
      }
    }
    return rawStored === '1';
  } catch {
    return getTranslationParam() ?? false;
  }
}

let userToggledInRuntime = false;

export function setAutoTranslateEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  userToggledInRuntime = true;
  try {
    window.localStorage.setItem(AUTO_TRANSLATE_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore
  }
  window.dispatchEvent(new CustomEvent(AUTO_TRANSLATE_EVENT, { detail: enabled }));
}

export function useAutoTranslateEnabled(): [boolean, (next: boolean) => void] {
  const [enabled, setEnabled] = useState<boolean>(() => getAutoTranslateEnabled());

  useEffect(() => {
    const handler = (ev: Event) => {
      const detail = (ev as CustomEvent<boolean>).detail;
      setEnabled(typeof detail === 'boolean' ? detail : getAutoTranslateEnabled());
    };
    const storageHandler = (ev: StorageEvent) => {
      if (ev.key === AUTO_TRANSLATE_KEY) {
        setEnabled(ev.newValue === '1');
      }
    };
    window.addEventListener(AUTO_TRANSLATE_EVENT, handler);
    window.addEventListener('storage', storageHandler);
    return () => {
      window.removeEventListener(AUTO_TRANSLATE_EVENT, handler);
      window.removeEventListener('storage', storageHandler);
    };
  }, []);

  return [enabled, setAutoTranslateEnabled];
}

function toMyMemoryTargetCode(lang: AppLanguage): string {
  switch (lang) {
    case 'pt-BR':
      return 'pt-BR';
    case 'en':
      return 'en';
    case 'es':
      return 'es';
    case 'zh-CN':
      return 'zh-CN';
    default:
      return 'pt-BR';
  }
}

function toMastodonTargetCode(lang: AppLanguage): string {
  switch (lang) {
    case 'pt-BR':
      return 'pt';
    case 'en':
      return 'en';
    case 'es':
      return 'es';
    case 'zh-CN':
      return 'zh';
    default:
      return 'pt';
  }
}

function langBase(code?: string | null): string {
  return (code || '').trim().toLowerCase().split(/[-_]/)[0] || '';
}

function normalizeMyMemorySourceCode(code?: string | null): string | null {
  const clean = (code || '').trim().toLowerCase();
  if (!clean) return null;
  if (clean === 'zh' || clean === 'zh-cn' || clean === 'zh_cn' || clean === 'zh-hans') {
    return 'zh-CN';
  }
  if (clean === 'zh-tw' || clean === 'zh_tw' || clean === 'zh-hant') {
    return 'zh-TW';
  }
  const base = langBase(clean);
  if (/^[a-z]{2}$/.test(base)) {
    return base;
  }
  return null;
}

/**
 * Lightweight heuristic to detect if text is very likely already in the target language
 * (used in auto-translate mode to avoid unnecessary network calls).
 */
export function isLikelySameLanguage(
  text: string,
  targetLang: AppLanguage,
  declaredSourceLang?: string | null
): boolean {
  const targetBase = langBase(targetLang);
  const declaredBase = langBase(declaredSourceLang);
  if (declaredBase && declaredBase === targetBase) {
    return true;
  }

  const trimmed = text.trim();
  if (trimmed.length < 4) return true;

  const hasCjk = /[\u4e00-\u9fff]/.test(trimmed);
  if (targetBase === 'zh') {
    return hasCjk;
  }
  if (hasCjk) {
    return false;
  }

  const lower = ` ${trimmed.toLowerCase()} `;
  if (targetBase === 'pt') {
    if (/[ãõ]/.test(lower)) return true;
    const ptHits = [' que ', ' não ', ' para ', ' com ', ' uma ', ' você ', ' mais ', ' muito ', ' está '].filter(
      (w) => lower.includes(w)
    ).length;
    if (ptHits >= 2) return true;
  } else if (targetBase === 'es') {
    if (/[ñ¿¡]/.test(lower)) return true;
    const esHits = [' que ', ' para ', ' con ', ' una ', ' los ', ' las ', ' pero ', ' está ', ' muy '].filter(
      (w) => lower.includes(w)
    ).length;
    if (esHits >= 2) return true;
  } else if (targetBase === 'en') {
    const enHits = [' the ', ' and ', ' with ', ' that ', ' this ', ' from ', ' have ', ' are ', ' you '].filter(
      (w) => lower.includes(w)
    ).length;
    if (enHits >= 2 && !/[ãõçñáéíóú]/i.test(lower)) return true;
  }

  return false;
}

/**
 * Detects a valid ISO/RFC3066 source language code for MyMemory.
 * MyMemory `/get` rejects `autodetect`, so this ALWAYS returns a valid language code
 * distinct from `targetLang`.
 */
function detectSourceLangForMyMemory(
  text: string,
  targetLang: AppLanguage,
  declaredSourceLang?: string | null
): string {
  const targetBase = langBase(targetLang);
  const declared = normalizeMyMemorySourceCode(declaredSourceLang);
  if (declared && langBase(declared) !== targetBase) {
    return declared;
  }

  if (/[\u3040-\u30ff]/.test(text)) return 'ja';
  if (/[\uac00-\ud7af]/.test(text)) return 'ko';
  if (/[\u4e00-\u9fff]/.test(text)) return targetBase === 'zh' ? 'en' : 'zh-CN';
  if (/[\u0400-\u04ff]/.test(text)) return 'ru';
  if (/[\u0600-\u06ff]/.test(text)) return 'ar';
  if (/[\u0370-\u03ff]/.test(text)) return 'el';
  if (/[äöüß]/i.test(text)) return 'de';
  if (/[ãõ]/i.test(text)) return targetBase === 'pt' ? 'en' : 'pt';
  if (/[ñ¿¡]/i.test(text)) return targetBase === 'es' ? 'en' : 'es';

  const lower = ` ${text.toLowerCase()} `;
  const frHits = [' le ', ' la ', ' les ', ' des ', ' avec ', ' pour ', ' dans ', ' une ', ' est ', ' sur '].filter(
    (w) => lower.includes(w)
  ).length;
  if (frHits >= 2 || /\b(c'est|j'ai|d'un|l'on|bonjour|merci)\b/i.test(text)) {
    return 'fr';
  }

  const deHits = [' der ', ' die ', ' das ', ' und ', ' nicht ', ' mit ', ' für ', ' ich ', ' ein '].filter(
    (w) => lower.includes(w)
  ).length;
  if (deHits >= 2) return 'de';

  const itHits = [' che ', ' per ', ' con ', ' della ', ' sono ', ' anche ', ' questo ', ' tutto '].filter(
    (w) => lower.includes(w)
  ).length;
  if (itHits >= 2) return 'it';

  const esHits = [' los ', ' las ', ' pero ', ' para ', ' con ', ' una ', ' muy ', ' también ', ' gracias '].filter(
    (w) => lower.includes(w)
  ).length;
  if (esHits >= 2 && targetBase !== 'es') return 'es';

  const ptHits = [' não ', ' você ', ' para ', ' muito ', ' também ', ' obrigado ', ' tudo '].filter(
    (w) => lower.includes(w)
  ).length;
  if (ptHits >= 2 && targetBase !== 'pt') return 'pt';

  return targetBase === 'en' ? 'pt' : 'en';
}

function stripHtmlForTranslation(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function splitIntoChunks(text: string, maxLen = 420): string[] {
  if (text.length <= maxLen) return [text];
  const chunks: string[] = [];
  const paragraphs = text.split(/(\n+)/);
  let current = '';

  const flush = () => {
    if (current.trim()) {
      chunks.push(current);
      current = '';
    }
  };

  for (const part of paragraphs) {
    if ((current + part).length <= maxLen) {
      current += part;
      continue;
    }
    flush();
    if (part.length <= maxLen) {
      current = part;
      continue;
    }
    const sentences = part.split(/(?<=[.!?。！？])\s+/);
    for (const sentence of sentences) {
      if ((current + (current ? ' ' : '') + sentence).length <= maxLen) {
        current = current ? `${current} ${sentence}` : sentence;
      } else {
        flush();
        if (sentence.length <= maxLen) {
          current = sentence;
        } else {
          for (let i = 0; i < sentence.length; i += maxLen) {
            chunks.push(sentence.slice(i, i + maxLen));
          }
        }
      }
    }
  }
  flush();
  return chunks.length > 0 ? chunks : [text.slice(0, maxLen)];
}

// Sequential translation queue with 250ms spacing between requests to prevent API rate-limiting
const REQUEST_GAP_MS = 250;
let queueTail: Promise<void> = Promise.resolve();
let lastRequestFinishedAt = 0;

function enqueueTranslationTask<T>(task: () => Promise<T>): Promise<T> {
  const run = async (): Promise<T> => {
    const elapsed = Date.now() - lastRequestFinishedAt;
    if (lastRequestFinishedAt > 0 && elapsed < REQUEST_GAP_MS) {
      await new Promise<void>((resolve) =>
        window.setTimeout(resolve, REQUEST_GAP_MS - elapsed)
      );
    }
    try {
      return await task();
    } finally {
      lastRequestFinishedAt = Date.now();
    }
  };

  const resultPromise = queueTail.then(run, run);
  queueTail = resultPromise.then(
    () => undefined,
    () => undefined
  );
  return resultPromise;
}

const inFlight = new Map<string, Promise<string>>();

async function fetchWithAbortTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 7000
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

async function translateViaMastodon(
  session: MastodonSession | PixelfedSession,
  statusId: string,
  targetLang: AppLanguage
): Promise<string | null> {
  try {
    const mastodonLang = toMastodonTargetCode(targetLang);
    const resp = await fetchWithAbortTimeout(
      `${session.instanceOrigin}/api/v1/statuses/${encodeURIComponent(statusId)}/translate`,
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${session.accessToken}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ lang: mastodonLang }).toString(),
      },
      6000
    );
    if (!resp.ok) return null;
    const data = (await resp.json().catch(() => null)) as { content?: string } | null;
    if (data?.content && typeof data.content === 'string') {
      const cleaned = stripHtmlForTranslation(data.content);
      if (cleaned) return cleaned;
    }
    return null;
  } catch {
    return null;
  }
}

async function translateChunkMyMemory(
  chunk: string,
  sourceCode: string,
  targetCode: string
): Promise<string | null> {
  try {
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(
      chunk
    )}&langpair=${encodeURIComponent(`${sourceCode}|${targetCode}`)}`;
    const resp = await fetchWithAbortTimeout(
      url,
      { headers: { Accept: 'application/json' } },
      7000
    );
    if (!resp.ok) return null;
    const data = (await resp.json().catch(() => null)) as {
      responseStatus?: number | string;
      responseData?: { translatedText?: string };
    } | null;
    const statusNum = Number(data?.responseStatus);
    if (statusNum && statusNum !== 200) return null;
    const translated = data?.responseData?.translatedText;
    if (!translated || typeof translated !== 'string') return null;
    if (
      /PLEASE SELECT TWO DISTINCT LANGUAGES|INVALID SOURCE LANGUAGE|INVALID TARGET LANGUAGE|INVALID LANGUAGE PAIR|MYMEMORY WARNING|QUERY LENGTH LIMIT/i.test(
        translated
      )
    ) {
      return null;
    }
    return translated.trim();
  } catch {
    return null;
  }
}

async function translateViaMyMemory(
  text: string,
  targetLang: AppLanguage,
  sourceLang?: string | null
): Promise<string | null> {
  const targetCode = toMyMemoryTargetCode(targetLang);
  const targetBase = langBase(targetLang);
  const primarySource = detectSourceLangForMyMemory(text, targetLang, sourceLang);

  const chunks = splitIntoChunks(text, 420);
  const translatedParts: string[] = [];
  let anySucceeded = false;

  for (const chunk of chunks) {
    let result = await translateChunkMyMemory(chunk, primarySource, targetCode);
    // If primary guessed language wasn't English and didn't change the chunk, retry with English
    if (
      (!result || result.toLowerCase() === chunk.trim().toLowerCase()) &&
      primarySource !== 'en' &&
      targetBase !== 'en'
    ) {
      const enRetry = await translateChunkMyMemory(chunk, 'en', targetCode);
      if (enRetry) result = enRetry;
    }
    if (result) {
      anySucceeded = true;
      translatedParts.push(result);
    } else {
      translatedParts.push(chunk);
    }
  }

  if (!anySucceeded) return null;
  return translatedParts.join('\n').trim();
}

async function translateChunkGoogleGtx(
  chunk: string,
  targetCode: string
): Promise<string | null> {
  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(
      targetCode
    )}&dt=t&q=${encodeURIComponent(chunk)}`;
    const resp = await fetchWithAbortTimeout(
      url,
      { headers: { Accept: 'application/json' } },
      7000
    );
    if (!resp.ok) return null;
    const data = (await resp.json().catch(() => null)) as unknown;
    if (!Array.isArray(data) || !Array.isArray(data[0])) return null;
    const joined = (data[0] as unknown[])
      .map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
      .join('')
      .trim();
    return joined || null;
  } catch {
    return null;
  }
}

async function translateViaGoogleGtx(
  text: string,
  targetLang: AppLanguage
): Promise<string | null> {
  const targetCode = toMyMemoryTargetCode(targetLang);
  const chunks = splitIntoChunks(text, 900);
  const translatedParts: string[] = [];
  let anySucceeded = false;

  for (const chunk of chunks) {
    const result = await translateChunkGoogleGtx(chunk, targetCode);
    if (result) {
      anySucceeded = true;
      translatedParts.push(result);
    } else {
      translatedParts.push(chunk);
    }
  }

  if (!anySucceeded) return null;
  return translatedParts.join('\n').trim();
}

export type TranslationSourceNetwork =
  | 'mastodon'
  | 'pixelfed'
  | 'peertube'
  | 'writefreely'
  | 'lemmy';

export async function translateText(options: {
  text: string;
  targetLang: AppLanguage;
  session?: MastodonSession | PixelfedSession | null;
  statusId?: string;
  source?: TranslationSourceNetwork;
  sourceLang?: string | null;
}): Promise<string> {
  hydrateCache();
  const cleanText = stripHtmlForTranslation(options.text);
  if (!cleanText) return '';

  const cacheKey = makeCacheKey(options.targetLang, cleanText);
  const cached = memoryCache.get(cacheKey);
  if (cached) return cached;

  const existing = inFlight.get(cacheKey);
  if (existing) return existing;

  const canUseMastodonNative = Boolean(
    options.session &&
      options.statusId &&
      (options.source === 'mastodon' || options.source === undefined)
  );

  const promise = enqueueTranslationTask(async () => {
    // Re-check cache in case an identical text finished while queued
    const cachedAfterWait = memoryCache.get(cacheKey);
    if (cachedAfterWait) return cachedAfterWait;

    try {
      // 1. Only use Mastodon native /api/v1/statuses/:id/translate for actual Mastodon posts
      if (canUseMastodonNative && options.session && options.statusId) {
        const nativeResult = await translateViaMastodon(
          options.session,
          options.statusId,
          options.targetLang
        );
        if (nativeResult && nativeResult.trim() !== cleanText) {
          memoryCache.set(cacheKey, nativeResult);
          schedulePersistCache();
          return nativeResult;
        }
      }

      // 2. Primary universal auto-detect translator for Pixelfed, PeerTube, WriteFreely, Lemmy & fallback
      const gtxResult = await translateViaGoogleGtx(cleanText, options.targetLang);
      if (gtxResult && gtxResult.trim() !== cleanText) {
        memoryCache.set(cacheKey, gtxResult);
        schedulePersistCache();
        return gtxResult;
      }

      // 3. Secondary universal fallback (MyMemory)
      const fallbackResult = await translateViaMyMemory(
        cleanText,
        options.targetLang,
        options.sourceLang
      );
      if (fallbackResult && fallbackResult.trim() !== cleanText) {
        memoryCache.set(cacheKey, fallbackResult);
        schedulePersistCache();
        return fallbackResult;
      }
      return gtxResult || fallbackResult || cleanText;
    } catch {
      return cleanText;
    } finally {
      inFlight.delete(cacheKey);
    }
  });

  inFlight.set(cacheKey, promise);
  return promise;
}

