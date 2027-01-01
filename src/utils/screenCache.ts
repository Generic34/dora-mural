/**
 * Safe stale-while-revalidate screen cache & recent search history stored in localStorage.
 * Uses a dedicated prefix ("dora_sc_v1:") and ONLY evicts its own oldest entries on quota errors,
 * never touching authentication tokens, sessions, or Matrix chat state.
 */

const CACHE_PREFIX = 'dora_sc_v1:';
const SEARCH_HISTORY_KEY = 'dora_search_history_v1';
const MAX_SEARCH_HISTORY = 10;

interface ScreenCacheEnvelope<T> {
  v: 1;
  savedAt: number;
  data: T;
}

function getAllScreenCacheEntries(): Array<{ key: string; savedAt: number }> {
  const entries: Array<{ key: string; savedAt: number }> = [];
  if (typeof window === 'undefined') return entries;
  try {
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (!key || !key.startsWith(CACHE_PREFIX)) continue;
      let savedAt = 0;
      try {
        const raw = window.localStorage.getItem(key);
        if (raw) {
          const parsed = JSON.parse(raw) as Partial<ScreenCacheEnvelope<unknown>>;
          if (typeof parsed.savedAt === 'number' && Number.isFinite(parsed.savedAt)) {
            savedAt = parsed.savedAt;
          }
        }
      } catch {
        savedAt = 0;
      }
      entries.push({ key, savedAt });
    }
  } catch {
    // Ignore storage enumeration errors
  }
  return entries.sort((a, b) => a.savedAt - b.savedAt);
}

export function readScreenCache<T>(key: string, maxAgeMs?: number): T | null {
  if (typeof window === 'undefined' || !key) return null;
  try {
    const raw = window.localStorage.getItem(`${CACHE_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ScreenCacheEnvelope<T>>;
    if (!parsed || parsed.v !== 1 || parsed.data === undefined) return null;
    if (
      typeof maxAgeMs === 'number' &&
      maxAgeMs > 0 &&
      typeof parsed.savedAt === 'number' &&
      Date.now() - parsed.savedAt > maxAgeMs
    ) {
      return null;
    }
    return parsed.data;
  } catch {
    return null;
  }
}

export function writeScreenCache<T>(key: string, data: T, maxItems?: number): void {
  if (typeof window === 'undefined' || !key) return;
  const fullKey = `${CACHE_PREFIX}${key}`;
  const trimmedData =
    Array.isArray(data) && typeof maxItems === 'number' && maxItems > 0
      ? (data.slice(0, maxItems) as unknown as T)
      : data;

  const payload: ScreenCacheEnvelope<T> = {
    v: 1,
    savedAt: Date.now(),
    data: trimmedData,
  };

  let serialized = '';
  try {
    serialized = JSON.stringify(payload);
  } catch {
    return;
  }

  // Avoid storing excessively large single payloads (> 450 KB)
  if (serialized.length > 450_000) {
    return;
  }

  try {
    window.localStorage.setItem(fullKey, serialized);
    return;
  } catch {
    // QuotaExceededError: evict oldest dora_sc_v1: cache keys only (never sessions/tokens)
  }

  try {
    const existing = getAllScreenCacheEntries().filter((e) => e.key !== fullKey);
    for (const entry of existing) {
      try {
        window.localStorage.removeItem(entry.key);
      } catch {
        // Continue evicting
      }
      try {
        window.localStorage.setItem(fullKey, serialized);
        return;
      } catch {
        // Keep evicting older screen cache keys
      }
    }
  } catch {
    // Non-fatal: cache skip
  }
}

export function removeScreenCache(key: string): void {
  if (typeof window === 'undefined' || !key) return;
  try {
    window.localStorage.removeItem(`${CACHE_PREFIX}${key}`);
  } catch {
    // Ignore storage errors
  }
}

// =================== SEARCH HISTORY (LAST 10, DEDUPLICATED) ===================

export function loadSearchHistory(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(SEARCH_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const clean: string[] = [];
    for (const item of parsed) {
      if (typeof item !== 'string') continue;
      const trimmed = item.trim();
      if (!trimmed) continue;
      const lower = trimmed.toLowerCase();
      if (seen.has(lower)) continue;
      seen.add(lower);
      clean.push(trimmed);
      if (clean.length >= MAX_SEARCH_HISTORY) break;
    }
    return clean;
  } catch {
    return [];
  }
}

function saveSearchHistory(items: string[]): string[] {
  const limited = items.slice(0, MAX_SEARCH_HISTORY);
  try {
    window.localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(limited));
  } catch {
    // Ignore storage errors
  }
  return limited;
}

export function addSearchHistoryItem(term: string): string[] {
  const clean = term.trim();
  if (!clean) return loadSearchHistory();
  const lower = clean.toLowerCase();
  const current = loadSearchHistory().filter((item) => item.toLowerCase() !== lower);
  return saveSearchHistory([clean, ...current]);
}

export function removeSearchHistoryItem(term: string): string[] {
  const lower = term.trim().toLowerCase();
  const next = loadSearchHistory().filter((item) => item.toLowerCase() !== lower);
  return saveSearchHistory(next);
}

export function clearSearchHistory(): string[] {
  try {
    window.localStorage.removeItem(SEARCH_HISTORY_KEY);
  } catch {
    // Ignore storage errors
  }
  return [];
}
