import {
  MastodonAccount,
  MastodonStatus,
  PeerTubeVideo,
  WriteFreelyArticle,
} from '../types/fediverse';
import type { PeerTubePlaylist, PeerTubePlaylistVideoItem } from './fediverseApi';
import type { WatchedVideoRecord } from './fediverseStorage';

const CACHE_VERSION = 1;
const KEY_PREFIX = `dora_tab_cache_v${CACHE_VERSION}:`;

interface CacheEnvelope<T> {
  v: number;
  savedAt: number;
  data: T;
}

function safeKey(namespace: string, scope: string): string {
  return `${KEY_PREFIX}${namespace}:${scope}`;
}

function readCache<T>(namespace: string, scope: string): T | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(safeKey(namespace, scope));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CacheEnvelope<T> | null;
    if (!parsed || parsed.v !== CACHE_VERSION || parsed.data === undefined) {
      return null;
    }
    return parsed.data;
  } catch {
    return null;
  }
}

function evictOldestTabCacheEntries(excludeKey: string, count = 2): void {
  if (typeof window === 'undefined') return;
  try {
    const candidates: Array<{ key: string; savedAt: number }> = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (!k || !k.startsWith(KEY_PREFIX) || k === excludeKey) continue;
      let savedAt = 0;
      try {
        const parsed = JSON.parse(window.localStorage.getItem(k) || '') as Partial<CacheEnvelope<unknown>>;
        if (typeof parsed?.savedAt === 'number') savedAt = parsed.savedAt;
      } catch {
        savedAt = 0;
      }
      candidates.push({ key: k, savedAt });
    }
    candidates.sort((a, b) => a.savedAt - b.savedAt);
    for (const item of candidates.slice(0, count)) {
      window.localStorage.removeItem(item.key);
    }
  } catch {
    // Ignore storage inspection failures
  }
}

function writeCache<T>(namespace: string, scope: string, data: T, fallbackCompact?: () => T): void {
  if (typeof window === 'undefined') return;
  const key = safeKey(namespace, scope);
  const envelope: CacheEnvelope<T> = {
    v: CACHE_VERSION,
    savedAt: Date.now(),
    data,
  };
  try {
    window.localStorage.setItem(key, JSON.stringify(envelope));
  } catch {
    evictOldestTabCacheEntries(key, 3);
    try {
      window.localStorage.setItem(key, JSON.stringify(envelope));
      return;
    } catch {
      // Fall back to compact payload
    }
    if (fallbackCompact) {
      try {
        const compactEnvelope: CacheEnvelope<T> = {
          v: CACHE_VERSION,
          savedAt: Date.now(),
          data: fallbackCompact(),
        };
        window.localStorage.setItem(key, JSON.stringify(compactEnvelope));
      } catch {
        // Ignore storage quota errors silently
      }
    }
  }
}

function stripHeavyVideoFields(video: PeerTubeVideo): PeerTubeVideo {
  const { files: _files, streamingPlaylists: _playlists, ...rest } = video;
  return rest;
}

// ==================== VÍDEOS: INÍCIO & INSCRIÇÕES ====================

export function loadCachedVideosHome(cacheKey: string): PeerTubeVideo[] {
  const data = readCache<PeerTubeVideo[]>('videos_home', cacheKey);
  return Array.isArray(data) ? data : [];
}

export function saveCachedVideosHome(cacheKey: string, videos: PeerTubeVideo[]): void {
  const trimmed = videos.slice(0, 25).map(stripHeavyVideoFields);
  writeCache('videos_home', cacheKey, trimmed, () => trimmed.slice(0, 15));
}

// ==================== VÍDEOS: MEU CANAL ====================

export interface CachedVideosMyChannelData {
  myVideos: PeerTubeVideo[];
  watchHistory: WatchedVideoRecord[];
  myPlaylists: PeerTubePlaylist[];
  syncedFavorites: PeerTubePlaylistVideoItem[];
}

export function loadCachedVideosMyChannel(accountKey: string): CachedVideosMyChannelData | null {
  const data = readCache<CachedVideosMyChannelData>('videos_channel', accountKey);
  if (!data || typeof data !== 'object') return null;
  return {
    myVideos: Array.isArray(data.myVideos) ? data.myVideos : [],
    watchHistory: Array.isArray(data.watchHistory) ? data.watchHistory : [],
    myPlaylists: Array.isArray(data.myPlaylists) ? data.myPlaylists : [],
    syncedFavorites: Array.isArray(data.syncedFavorites) ? data.syncedFavorites : [],
  };
}

export function saveCachedVideosMyChannel(
  accountKey: string,
  payload: CachedVideosMyChannelData
): void {
  const normalized: CachedVideosMyChannelData = {
    myVideos: payload.myVideos.slice(0, 40).map(stripHeavyVideoFields),
    watchHistory: payload.watchHistory.slice(0, 40).map((item) => ({
      ...item,
      video: stripHeavyVideoFields(item.video),
    })),
    myPlaylists: payload.myPlaylists.slice(0, 25),
    syncedFavorites: payload.syncedFavorites.slice(0, 50).map((item) => ({
      ...item,
      video: stripHeavyVideoFields(item.video),
    })),
  };
  writeCache('videos_channel', accountKey, normalized, () => ({
    ...normalized,
    myVideos: normalized.myVideos.slice(0, 15),
    watchHistory: normalized.watchHistory.slice(0, 15),
    syncedFavorites: normalized.syncedFavorites.slice(0, 20),
  }));
}

// ==================== PERFIL: DADOS, MINHAS POSTAGENS & SALVOS ====================

export function loadCachedProfileData(accountKey: string): MastodonAccount | null {
  const data = readCache<MastodonAccount>('profile_account', accountKey);
  return data && typeof data === 'object' && data.id ? data : null;
}

export function saveCachedProfileData(accountKey: string, account: MastodonAccount): void {
  writeCache('profile_account', accountKey, account);
}

export interface CachedProfileOwnPostsData {
  mastoPosts: MastodonStatus[];
  pixelfedPosts: MastodonStatus[];
  myVideos: PeerTubeVideo[];
  wfArticles: WriteFreelyArticle[];
}

export function loadCachedProfileOwnPosts(accountKey: string): CachedProfileOwnPostsData | null {
  const data = readCache<CachedProfileOwnPostsData>('profile_posts', accountKey);
  if (!data || typeof data !== 'object') return null;
  return {
    mastoPosts: Array.isArray(data.mastoPosts) ? data.mastoPosts : [],
    pixelfedPosts: Array.isArray(data.pixelfedPosts) ? data.pixelfedPosts : [],
    myVideos: Array.isArray(data.myVideos) ? data.myVideos : [],
    wfArticles: Array.isArray(data.wfArticles) ? data.wfArticles : [],
  };
}

export function saveCachedProfileOwnPosts(
  accountKey: string,
  payload: CachedProfileOwnPostsData
): void {
  const normalized: CachedProfileOwnPostsData = {
    mastoPosts: payload.mastoPosts.slice(0, 35),
    pixelfedPosts: payload.pixelfedPosts.slice(0, 30),
    myVideos: payload.myVideos.slice(0, 30).map(stripHeavyVideoFields),
    wfArticles: payload.wfArticles.slice(0, 25),
  };
  writeCache('profile_posts', accountKey, normalized, () => ({
    mastoPosts: normalized.mastoPosts.slice(0, 15),
    pixelfedPosts: normalized.pixelfedPosts.slice(0, 12),
    myVideos: normalized.myVideos.slice(0, 12),
    wfArticles: normalized.wfArticles.slice(0, 10),
  }));
}

export interface CachedProfileSavedData {
  bookmarks: MastodonStatus[];
  savedVideos: PeerTubeVideo[];
}

export function loadCachedProfileSaved(accountKey: string): CachedProfileSavedData | null {
  const data = readCache<CachedProfileSavedData>('profile_saved', accountKey);
  if (!data || typeof data !== 'object') return null;
  return {
    bookmarks: Array.isArray(data.bookmarks) ? data.bookmarks : [],
    savedVideos: Array.isArray(data.savedVideos) ? data.savedVideos : [],
  };
}

export function saveCachedProfileSaved(
  accountKey: string,
  payload: CachedProfileSavedData
): void {
  const normalized: CachedProfileSavedData = {
    bookmarks: payload.bookmarks.slice(0, 40),
    savedVideos: payload.savedVideos.slice(0, 40).map(stripHeavyVideoFields),
  };
  writeCache('profile_saved', accountKey, normalized, () => ({
    bookmarks: normalized.bookmarks.slice(0, 15),
    savedVideos: normalized.savedVideos.slice(0, 15),
  }));
}
