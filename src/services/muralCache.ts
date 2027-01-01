import { FediverseSessions, UnifiedMuralPost } from '../types/fediverse';
import {
  fetchHomeTimeline,
  fetchPublicTimeline,
  fetchPublicWriteFreelyArticlesPage,
  fetchWriteFreelyPosts,
  mergeAndDeduplicateTimelines,
} from './fediverseApi';
import {
  composeMuralBlocks5to1,
  matchesStrictContentLanguage,
  MuralNetworkKey,
} from './muralFeedEngine';

export type MuralCacheTab = 'following' | 'general';

interface PersistedMuralTabPayload {
  version: 1;
  signature: string;
  lang: string;
  savedAt: number;
  items: UnifiedMuralPost[];
}

const CACHE_KEY_PREFIX = 'dora_mural_tab_cache_v1_';
const MAX_CACHED_ITEMS = 25;
const SILENT_PRELOAD_FRESH_MS = 2 * 60 * 1000;

let silentPreloadInFlight = false;

export function buildMuralAccountSignature(sessions: FediverseSessions): string {
  return [
    sessions.mastodon
      ? `m:${sessions.mastodon.instanceOrigin}:${sessions.mastodon.account.id}`
      : 'm:none',
    sessions.writefreely
      ? `wf:${sessions.writefreely.instanceOrigin}:${sessions.writefreely.account.username}`
      : 'wf:none',
  ].join('|');
}

function getStorageKey(tab: MuralCacheTab, signature: string): string {
  // Compact deterministic hash to keep localStorage keys short and separated per account state
  let hash = 5381;
  for (let i = 0; i < signature.length; i += 1) {
    hash = ((hash << 5) + hash) ^ signature.charCodeAt(i);
  }
  const suffix = (hash >>> 0).toString(36);
  return `${CACHE_KEY_PREFIX}${tab}_${suffix}`;
}

export function loadCachedMuralTab(
  tab: MuralCacheTab,
  sessions: FediverseSessions,
  lang: string
): { items: UnifiedMuralPost[]; savedAt: number } | null {
  try {
    const signature = buildMuralAccountSignature(sessions);
    const raw = window.localStorage.getItem(getStorageKey(tab, signature));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedMuralTabPayload>;
    if (
      parsed.version !== 1 ||
      parsed.signature !== signature ||
      parsed.lang !== lang ||
      !Array.isArray(parsed.items) ||
      parsed.items.length === 0
    ) {
      return null;
    }
    return {
      items: parsed.items,
      savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : 0,
    };
  } catch {
    return null;
  }
}

export function saveCachedMuralTab(
  tab: MuralCacheTab,
  sessions: FediverseSessions,
  lang: string,
  items: UnifiedMuralPost[]
): void {
  if (!Array.isArray(items) || items.length === 0) return;
  const signature = buildMuralAccountSignature(sessions);
  const key = getStorageKey(tab, signature);
  const trimmed = items.slice(0, MAX_CACHED_ITEMS);
  const payload: PersistedMuralTabPayload = {
    version: 1,
    signature,
    lang,
    savedAt: Date.now(),
    items: trimmed,
  };
  try {
    window.localStorage.setItem(key, JSON.stringify(payload));
  } catch {
    // Evict only oldest Mural cache entries (never auth/sessions/tokens) and retry
    try {
      const staleKeys: Array<{ k: string; savedAt: number }> = [];
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const k = window.localStorage.key(i);
        if (!k || !k.startsWith(CACHE_KEY_PREFIX) || k === key) continue;
        let savedAt = 0;
        try {
          const parsed = JSON.parse(window.localStorage.getItem(k) || '') as Partial<PersistedMuralTabPayload>;
          if (typeof parsed?.savedAt === 'number') savedAt = parsed.savedAt;
        } catch {
          savedAt = 0;
        }
        staleKeys.push({ k, savedAt });
      }
      staleKeys.sort((a, b) => a.savedAt - b.savedAt);
      for (const item of staleKeys.slice(0, 2)) {
        window.localStorage.removeItem(item.k);
      }
      const compactPayload: PersistedMuralTabPayload = {
        ...payload,
        items: trimmed.slice(0, 14),
      };
      window.localStorage.setItem(key, JSON.stringify(compactPayload));
    } catch {
      // Ignore storage quota errors gracefully
    }
  }
}

/**
 * Creates a child AbortSignal bounded by an individual per-source timeout (default 5000ms)
 * while cleanly forwarding parent aborts without throwing unhandled AbortErrors.
 */
export function createScopedTimeoutSignal(
  parentSignal: AbortSignal | undefined,
  timeoutMs = 5000
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const onParentAbort = () => {
    try {
      controller.abort();
    } catch {
      // Ignore
    }
  };
  if (parentSignal) {
    if (parentSignal.aborted) {
      onParentAbort();
    } else {
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }
  }
  const timer = window.setTimeout(() => {
    try {
      controller.abort();
    } catch {
      // Ignore
    }
  }, timeoutMs);

  const cleanup = () => {
    window.clearTimeout(timer);
    if (parentSignal) {
      parentSignal.removeEventListener('abort', onParentAbort);
    }
  };

  return { signal: controller.signal, cleanup };
}

/**
 * Discreet background preloader scheduled ~3s after app startup (after Matrix/chat stabilizes).
 * Populates localStorage caches for Explorar (and Seguindo when connected) using strict 5000ms
 * per-source timeouts with Promise.allSettled so opening Mural feels instant with zero blank screen.
 */
export async function preloadMuralTabsSilently(
  sessions: FediverseSessions,
  lang: string
): Promise<void> {
  if (silentPreloadInFlight) return;
  silentPreloadInFlight = true;

  try {
    const now = Date.now();
    const hasAnyAccount = Boolean(sessions.mastodon || sessions.writefreely);

    const existingGeneral = loadCachedMuralTab('general', sessions, lang);
    const shouldPreloadGeneral =
      !existingGeneral || now - existingGeneral.savedAt > SILENT_PRELOAD_FRESH_MS;

    const existingFollowing = hasAnyAccount
      ? loadCachedMuralTab('following', sessions, lang)
      : null;
    const shouldPreloadFollowing =
      hasAnyAccount &&
      (!existingFollowing || now - existingFollowing.savedAt > SILENT_PRELOAD_FRESH_MS);

    if (!shouldPreloadGeneral && !shouldPreloadFollowing) return;

    const mastoOrigin = sessions.mastodon?.instanceOrigin || 'https://mastodon.social';

    const filterWithFallback = (
      posts: UnifiedMuralPost[],
      minKeep: number
    ): UnifiedMuralPost[] => {
      if (lang === 'all') return posts;
      const exact = posts.filter((p) => matchesStrictContentLanguage(p, lang));
      if (exact.length >= minKeep) return exact;
      const seen = new Set(exact.map((p) => p.dedupeKey));
      const extras: UnifiedMuralPost[] = [];
      for (const p of posts) {
        if (exact.length + extras.length >= minKeep) break;
        if (seen.has(p.dedupeKey)) continue;
        extras.push({ ...p, isLangFallback: true });
      }
      return [...exact, ...extras];
    };

    const preloadTasks: Promise<void>[] = [];

    if (shouldPreloadGeneral) {
      preloadTasks.push(
        (async () => {
          const buckets: Record<MuralNetworkKey, UnifiedMuralPost[]> = {
            mastodon: [],
            pixelfed: [],
            peertube: [],
            writefreely: [],
          };

          const mastoOriginForLang =
            lang === 'pt'
              ? 'https://ursal.zone'
              : sessions.mastodon?.instanceOrigin || 'https://mastodon.social';

          const subTasks = [
            (async () => {
              const { signal, cleanup } = createScopedTimeoutSignal(undefined, 5000);
              try {
                const raw = await fetchPublicTimeline(
                  sessions.mastodon,
                  mastoOriginForLang === 'https://ursal.zone',
                  24,
                  undefined,
                  5000,
                  signal,
                  mastoOriginForLang
                );
                const unified = mergeAndDeduplicateTimelines(
                  raw,
                  [],
                  mastoOriginForLang
                );
                buckets.mastodon = filterWithFallback(unified, 6).slice(0, 12);
              } finally {
                cleanup();
              }
            })(),
            (async () => {
              const { signal, cleanup } = createScopedTimeoutSignal(undefined, 5000);
              try {
                const { articles } = await fetchPublicWriteFreelyArticlesPage(
                  sessions.writefreely,
                  1,
                  5000,
                  signal
                );
                const unified = mergeAndDeduplicateTimelines(
                  [],
                  [],
                  mastoOrigin,
                  undefined,
                  articles,
                  []
                );
                buckets.writefreely = filterWithFallback(unified, 2).slice(0, 4);
              } finally {
                cleanup();
              }
            })(),
          ];

          await Promise.allSettled(subTasks);
          const composed = composeMuralBlocks5to1(buckets, { postsSinceLastVideo: 0 }).items;
          if (composed.length > 0) {
            saveCachedMuralTab('general', sessions, lang, composed);
          }
        })()
      );
    }

    if (shouldPreloadFollowing) {
      preloadTasks.push(
        (async () => {
          const buckets: Record<MuralNetworkKey, UnifiedMuralPost[]> = {
            mastodon: [],
            pixelfed: [],
            peertube: [],
            writefreely: [],
          };

          const subTasks: Promise<void>[] = [];

          if (sessions.mastodon) {
            const ms = sessions.mastodon;
            subTasks.push(
              (async () => {
                const { signal, cleanup } = createScopedTimeoutSignal(undefined, 5000);
                try {
                  const raw = await fetchHomeTimeline(ms, 30, undefined, 5000, signal);
                  const nonBoosts = raw.filter((s) => !s.reblog);
                  const chosen = nonBoosts.length >= 6 ? nonBoosts : raw;
                  const unified = mergeAndDeduplicateTimelines(
                    chosen,
                    [],
                    ms.instanceOrigin
                  );
                  buckets.mastodon = filterWithFallback(unified, 10).slice(0, 18);
                } finally {
                  cleanup();
                }
              })()
            );
          }

          if (sessions.writefreely) {
            const wfs = sessions.writefreely;
            subTasks.push(
              (async () => {
                try {
                  const articles = await fetchWriteFreelyPosts(wfs, 4500);
                  const unified = mergeAndDeduplicateTimelines(
                    [],
                    [],
                    mastoOrigin,
                    undefined,
                    articles,
                    []
                  );
                  buckets.writefreely = filterWithFallback(unified, 2).slice(0, 4);
                } catch {
                  // Ignore
                }
              })()
            );
          }

          await Promise.allSettled(subTasks);
          const composed = composeMuralBlocks5to1(buckets, { postsSinceLastVideo: 0 }).items;
          if (composed.length > 0) {
            saveCachedMuralTab('following', sessions, lang, composed);
          }
        })()
      );
    }

    await Promise.allSettled(preloadTasks);
  } finally {
    silentPreloadInFlight = false;
  }
}
