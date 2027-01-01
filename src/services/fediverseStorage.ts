import {
  FediverseSessions,
  PeerTubeVideo,
  ThemePreference,
} from '../types/fediverse';

const SESSIONS_STORAGE_KEY = 'dora_fediverse_sessions_v1';
const THEME_STORAGE_KEY = 'dora_fediverse_theme_v1';
const VIDEO_HISTORY_KEY = 'dora_social_video_history_v1';
const SAVED_VIDEOS_KEY = 'dora_social_saved_videos_v1';
const MURAL_CONTENT_LANG_KEY = 'dora_social_mural_lang_v1';
const VIDEO_CONTENT_LANG_KEY = 'dora_social_video_lang_v1';
const FORUMS_CONTENT_LANG_KEY = 'dora_social_forums_lang_v1';

export const EMPTY_SESSIONS: FediverseSessions = {
  mastodon: null,
  pixelfed: null,
  peertube: null,
  writefreely: null,
  lemmy: null,
};

/**
 * Accepts full Fediverse handles (`nome@mastodon.social`, `@nome@pixelfed.social`),
 * bare instance domains (`mastodon.social`), or full URLs (`https://mastodon.social`).
 */
export function parseFediverseIdentifier(raw: string): {
  username: string;
  host: string;
  instanceOrigin: string;
} {
  const cleaned = raw.trim().replace(/^@+/, '');
  if (!cleaned) {
    throw new Error('Digite seu usuário (ex.: nome@mastodon.social) ou o domínio do servidor.');
  }

  let extractedUser = '';
  let hostCandidate = cleaned;

  // If input is a handle like `user@instance.tld` (and not a URL with userinfo)
  if (!/^https?:\/\//i.test(cleaned) && cleaned.includes('@')) {
    const parts = cleaned.split('@').filter(Boolean);
    if (parts.length >= 2) {
      extractedUser = parts[0].trim();
      hostCandidate = parts[parts.length - 1].trim();
    }
  }

  const withScheme = /^https?:\/\//i.test(hostCandidate)
    ? hostCandidate
    : `https://${hostCandidate}`;

  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new Error('Servidor inválido. Use algo como nome@mastodon.social ou mastodon.social.');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Protocolo inválido. Use HTTPS.');
  }

  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!host || !host.includes('.')) {
    throw new Error('Informe um domínio completo, como nome@mastodon.social ou mastodon.social.');
  }

  return {
    username: extractedUser,
    host,
    instanceOrigin: `https://${host}`,
  };
}

export function normalizeInstanceOrigin(raw: string): string {
  return parseFediverseIdentifier(raw).instanceOrigin;
}

export function getHostFromOrigin(origin: string): string {
  try {
    return new URL(origin).host;
  } catch {
    return origin.replace(/^https?:\/\//, '');
  }
}

const CONTENT_LANG_EVENT = 'dora:content-lang-changed';
const FEED_CYCLE_KEY = 'feedCycle';

export type FeedCycleNumber = 1 | 2 | 3 | 4 | 5;

export function getFeedCycle(): FeedCycleNumber {
  try {
    const raw = Number(window.localStorage.getItem(FEED_CYCLE_KEY));
    if (raw >= 1 && raw <= 5) return Math.floor(raw) as FeedCycleNumber;
    return 1;
  } catch {
    return 1;
  }
}

export function advanceFeedCycle(): FeedCycleNumber {
  const current = getFeedCycle();
  const next = ((current % 5) + 1) as FeedCycleNumber;
  try {
    window.localStorage.setItem(FEED_CYCLE_KEY, String(next));
  } catch {
    // Ignore storage errors
  }
  return next;
}

const VIDEO_FEED_CYCLE_KEY = 'videoFeedCycle';
const LAST_SEEN_VIDEO_TS_KEY = 'lastSeenVideoTimestamp';
const PEERTUBE_SESSION_UPDATED_EVENT = 'dora:peertube-session-updated';

export function getVideoFeedCycle(): FeedCycleNumber {
  try {
    const raw = Number(window.localStorage.getItem(VIDEO_FEED_CYCLE_KEY));
    if (raw >= 1 && raw <= 5) return Math.floor(raw) as FeedCycleNumber;
    return 1;
  } catch {
    return 1;
  }
}

export function advanceVideoFeedCycle(): FeedCycleNumber {
  try {
    const rawStr = window.localStorage.getItem(VIDEO_FEED_CYCLE_KEY);
    if (rawStr === null) {
      window.localStorage.setItem(VIDEO_FEED_CYCLE_KEY, '1');
      return 1;
    }
    const current = Number(rawStr);
    const validCurrent = current >= 1 && current <= 5 ? Math.floor(current) : 5;
    const next = ((validCurrent % 5) + 1) as FeedCycleNumber;
    window.localStorage.setItem(VIDEO_FEED_CYCLE_KEY, String(next));
    return next;
  } catch {
    return 1;
  }
}

export function getLastSeenVideoTimestamp(): number {
  try {
    const raw = Number(window.localStorage.getItem(LAST_SEEN_VIDEO_TS_KEY));
    return Number.isFinite(raw) && raw > 0 ? raw : 0;
  } catch {
    return 0;
  }
}

export function saveLastSeenVideoTimestamp(timestampMs: number): void {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) return;
  try {
    const existing = getLastSeenVideoTimestamp();
    const next = Math.max(existing, Math.floor(timestampMs));
    window.localStorage.setItem(LAST_SEEN_VIDEO_TS_KEY, String(next));
  } catch {
    // Ignore storage errors
  }
}

export function updateStoredPeerTubeTokens(
  instanceOrigin: string,
  accessToken: string,
  refreshToken?: string
): void {
  try {
    const sessions = loadFediverseSessions();
    if (!sessions.peertube) return;
    const cleanOrigin = instanceOrigin.replace(/\/+$/, '').toLowerCase();
    const storedOrigin = sessions.peertube.instanceOrigin.replace(/\/+$/, '').toLowerCase();
    if (cleanOrigin !== storedOrigin) return;

    const updated = {
      ...sessions.peertube,
      accessToken,
      refreshToken: refreshToken || sessions.peertube.refreshToken,
    };
    saveFediverseSessions({
      ...sessions,
      peertube: updated,
    });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent(PEERTUBE_SESSION_UPDATED_EVENT, { detail: updated })
      );
    }
  } catch {
    // Ignore storage errors
  }
}


const LAST_SEEN_NOTIF_PREFIX = 'dora_mastodon_last_notif_v1:';
const NOTIF_READ_EVENT = 'dora:mastodon-notifications-read';

export function getLastSeenNotificationId(origin: string, accountId: string): string | null {
  try {
    return window.localStorage.getItem(`${LAST_SEEN_NOTIF_PREFIX}${origin}::${accountId}`) || null;
  } catch {
    return null;
  }
}

export function saveLastSeenNotificationId(
  origin: string,
  accountId: string,
  notifId: string
): void {
  const clean = String(notifId || '').trim();
  if (!clean) return;
  try {
    window.localStorage.setItem(`${LAST_SEEN_NOTIF_PREFIX}${origin}::${accountId}`, clean);
  } catch {
    // Ignore storage errors
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent<{ origin: string; accountId: string; notifId: string }>(NOTIF_READ_EVENT, {
        detail: { origin, accountId, notifId: clean },
      })
    );
  }
}

export function subscribeNotificationsRead(
  cb: (detail: { origin: string; accountId: string; notifId: string }) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = (ev: Event) => {
    const detail = (ev as CustomEvent<{ origin: string; accountId: string; notifId: string }>)
      .detail;
    if (detail) cb(detail);
  };
  window.addEventListener(NOTIF_READ_EVENT, handler);
  return () => window.removeEventListener(NOTIF_READ_EVENT, handler);
}

const FOLLOWING_DEPTH_PREFIX = 'dora_mural_following_depth_v1:';

export interface PersistedFollowingDepth {
  mastodonMaxId?: string;
  peertubeStart?: number;
  pixelfedFollowedOffset?: number;
  updatedAt: number;
}

export function loadFollowingDepthCursor(sig: string): PersistedFollowingDepth | null {
  try {
    const raw = window.localStorage.getItem(`${FOLLOWING_DEPTH_PREFIX}${sig}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedFollowingDepth;
    // Expire saved depth after 6 hours so stale cursors don't drift forever
    if (!parsed || typeof parsed.updatedAt !== 'number' || Date.now() - parsed.updatedAt > 6 * 60 * 60 * 1000) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveFollowingDepthCursor(
  sig: string,
  cursor: Omit<PersistedFollowingDepth, 'updatedAt'>
): void {
  try {
    window.localStorage.setItem(
      `${FOLLOWING_DEPTH_PREFIX}${sig}`,
      JSON.stringify({ ...cursor, updatedAt: Date.now() })
    );
  } catch {
    // Ignore storage errors
  }
}

export function clearFollowingDepthCursor(sig: string): void {
  try {
    window.localStorage.removeItem(`${FOLLOWING_DEPTH_PREFIX}${sig}`);
  } catch {
    // Ignore storage errors
  }
}

export function loadMuralContentLang(): string {
  try {
    return (
      window.localStorage.getItem(MURAL_CONTENT_LANG_KEY) ||
      window.localStorage.getItem(VIDEO_CONTENT_LANG_KEY) ||
      'all'
    );
  } catch {
    return 'all';
  }
}

export function saveMuralContentLang(langCode: string): void {
  const normalized = langCode || 'all';
  try {
    window.localStorage.setItem(MURAL_CONTENT_LANG_KEY, normalized);
    window.localStorage.setItem(VIDEO_CONTENT_LANG_KEY, normalized);
  } catch {
    // Ignore storage errors
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<string>(CONTENT_LANG_EVENT, { detail: normalized }));
  }
}

export function loadVideoContentLang(): string {
  try {
    return (
      window.localStorage.getItem(VIDEO_CONTENT_LANG_KEY) ||
      window.localStorage.getItem(MURAL_CONTENT_LANG_KEY) ||
      'all'
    );
  } catch {
    return 'all';
  }
}

export function saveVideoContentLang(langCode: string): void {
  const normalized = langCode || 'all';
  try {
    window.localStorage.setItem(VIDEO_CONTENT_LANG_KEY, normalized);
    window.localStorage.setItem(MURAL_CONTENT_LANG_KEY, normalized);
  } catch {
    // Ignore storage errors
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<string>(CONTENT_LANG_EVENT, { detail: normalized }));
  }
}

export function subscribeContentLang(cb: (langCode: string) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onCustom = (ev: Event) => {
    const detail = (ev as CustomEvent<string>).detail;
    cb(typeof detail === 'string' && detail ? detail : loadMuralContentLang());
  };
  const onStorage = (ev: StorageEvent) => {
    if (ev.key === MURAL_CONTENT_LANG_KEY || ev.key === VIDEO_CONTENT_LANG_KEY) {
      cb(ev.newValue || 'all');
    }
  };
  window.addEventListener(CONTENT_LANG_EVENT, onCustom);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(CONTENT_LANG_EVENT, onCustom);
    window.removeEventListener('storage', onStorage);
  };
}

export function loadForumsContentLang(): string {
  try {
    return window.localStorage.getItem(FORUMS_CONTENT_LANG_KEY) || 'all';
  } catch {
    return 'all';
  }
}

export function saveForumsContentLang(langCode: string): void {
  try {
    window.localStorage.setItem(FORUMS_CONTENT_LANG_KEY, langCode);
  } catch {
    // Ignore storage errors
  }
}

export function loadFediverseSessions(): FediverseSessions {
  try {
    const raw = window.localStorage.getItem(SESSIONS_STORAGE_KEY);
    if (!raw) return EMPTY_SESSIONS;
    const parsed = JSON.parse(raw) as Partial<FediverseSessions>;
    return {
      mastodon:
        parsed.mastodon?.instanceOrigin && parsed.mastodon?.accessToken && parsed.mastodon?.account
          ? parsed.mastodon
          : null,
      pixelfed:
        parsed.pixelfed?.instanceOrigin && parsed.pixelfed?.accessToken && parsed.pixelfed?.account
          ? parsed.pixelfed
          : null,
      peertube:
        parsed.peertube?.instanceOrigin && parsed.peertube?.accessToken && parsed.peertube?.account
          ? parsed.peertube
          : null,
      writefreely:
        parsed.writefreely?.instanceOrigin &&
        parsed.writefreely?.accessToken &&
        parsed.writefreely?.account
          ? parsed.writefreely
          : null,
      lemmy:
        parsed.lemmy?.instanceOrigin && parsed.lemmy?.accessToken && parsed.lemmy?.account
          ? parsed.lemmy
          : null,
    };
  } catch {
    return EMPTY_SESSIONS;
  }
}

export function saveFediverseSessions(sessions: FediverseSessions): void {
  try {
    window.localStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify(sessions));
  } catch {
    // Ignore storage quota errors in restricted browsing modes
  }
}

export function saveFediverseSession<K extends keyof FediverseSessions>(
  provider: K,
  session: FediverseSessions[K]
): FediverseSessions {
  const current = loadFediverseSessions();
  const next: FediverseSessions = {
    ...current,
    [provider]: session,
  };
  saveFediverseSessions(next);
  return next;
}

export function clearFediverseProviderSession(
  provider: 'mastodon' | 'pixelfed' | 'peertube' | 'writefreely' | 'lemmy'
): FediverseSessions {
  const current = loadFediverseSessions();
  const next: FediverseSessions = {
    ...current,
    [provider]: null,
  };
  saveFediverseSessions(next);
  return next;
}

export function clearAllFediverseSessions(): void {
  try {
    window.localStorage.removeItem(SESSIONS_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function loadThemePreference(): ThemePreference {
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === 'light' || raw === 'dark' || raw === 'system') return raw;
    return 'light';
  } catch {
    return 'light';
  }
}

export function saveThemePreference(theme: ThemePreference): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Ignore storage errors
  }
}

export interface WatchedVideoRecord {
  video: PeerTubeVideo;
  watchedAt: number;
}

export function loadVideoWatchHistory(): WatchedVideoRecord[] {
  try {
    const raw = window.localStorage.getItem(VIDEO_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as WatchedVideoRecord[]) : [];
  } catch {
    return [];
  }
}

export function recordVideoWatch(video: PeerTubeVideo): WatchedVideoRecord[] {
  const existing = loadVideoWatchHistory().filter((r) => r.video.uuid !== video.uuid);
  const next: WatchedVideoRecord[] = [{ video, watchedAt: Date.now() }, ...existing].slice(0, 40);
  try {
    window.localStorage.setItem(VIDEO_HISTORY_KEY, JSON.stringify(next));
  } catch {
    // Ignore quota errors
  }
  return next;
}

export function loadSavedVideos(): PeerTubeVideo[] {
  try {
    const raw = window.localStorage.getItem(SAVED_VIDEOS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PeerTubeVideo[]) : [];
  } catch {
    return [];
  }
}

export function toggleSavedVideo(video: PeerTubeVideo): {
  saved: boolean;
  videos: PeerTubeVideo[];
} {
  const existing = loadSavedVideos();
  const exists = existing.some((v) => v.uuid === video.uuid);
  const next = exists
    ? existing.filter((v) => v.uuid !== video.uuid)
    : [video, ...existing].slice(0, 80);
  try {
    window.localStorage.setItem(SAVED_VIDEOS_KEY, JSON.stringify(next));
  } catch {
    // Ignore quota errors
  }
  return { saved: !exists, videos: next };
}

// ============================================================================
// SENSITIVE CONTENT (NSFW / Content Warning) PREFERENCE (default: false)
// ============================================================================

const SHOW_SENSITIVE_KEY = 'dora_show_sensitive_content_v1';
const SHOW_SENSITIVE_EVENT = 'dora:show-sensitive-changed';

export function getShowSensitiveContent(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(SHOW_SENSITIVE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setShowSensitiveContent(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SHOW_SENSITIVE_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage errors
  }
  window.dispatchEvent(new CustomEvent<boolean>(SHOW_SENSITIVE_EVENT, { detail: enabled }));
}

export function subscribeShowSensitiveContent(cb: (enabled: boolean) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onCustom = (ev: Event) => {
    const detail = (ev as CustomEvent<boolean>).detail;
    cb(typeof detail === 'boolean' ? detail : getShowSensitiveContent());
  };
  const onStorage = (ev: StorageEvent) => {
    if (ev.key === SHOW_SENSITIVE_KEY) {
      cb(ev.newValue === '1');
    }
  };
  window.addEventListener(SHOW_SENSITIVE_EVENT, onCustom);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(SHOW_SENSITIVE_EVENT, onCustom);
    window.removeEventListener('storage', onStorage);
  };
}

// ============================================================================
// LOCAL MUTED USERS LIST (Cross-network mute for Pixelfed, PeerTube, WriteFreely & Mastodon)
// ============================================================================

const MUTED_USERS_KEY = 'dora_muted_users_v1';
const MUTED_USERS_EVENT = 'dora:muted-users-changed';

export function normalizeMutedKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/^@+/, '').replace(/\/+$/, '');
}

export function loadMutedUsers(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(MUTED_USERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      : [];
  } catch {
    return [];
  }
}

export function addMutedUsers(keys: string[]): string[] {
  const existing = loadMutedUsers();
  const set = new Set(existing.map(normalizeMutedKey).filter(Boolean));
  for (const k of keys) {
    const norm = normalizeMutedKey(k);
    if (norm) set.add(norm);
  }
  const next = Array.from(set);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(MUTED_USERS_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
    window.dispatchEvent(new CustomEvent<string[]>(MUTED_USERS_EVENT, { detail: next }));
  }
  return next;
}

export function buildMutedKeysForAccount(
  account: { id?: string; acct?: string; username?: string; url?: string } | null | undefined,
  instanceOrigin?: string
): string[] {
  if (!account) return [];
  const host = instanceOrigin ? getHostFromOrigin(instanceOrigin).toLowerCase() : '';
  const keys: string[] = [];
  const rawAcct = normalizeMutedKey(account.acct || '');
  const rawUser = normalizeMutedKey(account.username || '');
  const rawUrl = normalizeMutedKey(account.url || '');

  if (rawAcct) {
    keys.push(rawAcct);
    if (!rawAcct.includes('@') && host) {
      keys.push(`${rawAcct}@${host}`);
    }
  }
  if (rawUser && host) {
    keys.push(`${rawUser}@${host}`);
  }
  if (rawUrl) {
    keys.push(rawUrl);
  }
  return Array.from(new Set(keys));
}

export function isAccountMuted(
  mutedList: string[],
  account: { id?: string; acct?: string; username?: string; url?: string } | null | undefined,
  instanceOrigin?: string
): boolean {
  if (!mutedList.length || !account) return false;
  const mutedSet = new Set(mutedList.map(normalizeMutedKey));
  const candidates = buildMutedKeysForAccount(account, instanceOrigin);
  return candidates.some((c) => mutedSet.has(c));
}

export function subscribeMutedUsers(cb: (muted: string[]) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onCustom = (ev: Event) => {
    const detail = (ev as CustomEvent<string[]>).detail;
    cb(Array.isArray(detail) ? detail : loadMutedUsers());
  };
  const onStorage = (ev: StorageEvent) => {
    if (ev.key === MUTED_USERS_KEY) {
      cb(loadMutedUsers());
    }
  };
  window.addEventListener(MUTED_USERS_EVENT, onCustom);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(MUTED_USERS_EVENT, onCustom);
    window.removeEventListener('storage', onStorage);
  };
}

