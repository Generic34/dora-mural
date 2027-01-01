import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bell,
  RefreshCw,
  Repeat2,
  X,
  AlertCircle,
  BookOpen,
  Plus,
  Lock,
  ExternalLink,
  CornerDownRight,
  LogIn,
} from 'lucide-react';
import { stopPostSpeech } from '../services/voiceAiAssistantService';
import {
  FediverseProvider,
  FediverseSessions,
  MastodonAccount,
  MastodonMediaAttachment,
  MastodonSession,
  MastodonStatus,
  UnifiedMuralPost,
  WriteFreelyArticle,
  WriteFreelySession,
} from '../types/fediverse';
import {
  fetchAllMastodonFollowing,
  fetchHomeTimeline,
  fetchMastodonAccountRecentReplies,
  fetchPublicMastodonTagTimelinePage,
  fetchPublicTimeline,
  fetchPublicWriteFreelyArticlesPage,
  fetchSingleStatus,
  fetchTrendingStatusesPublic,
  fetchWriteFreelyPosts,
  mergeAndDeduplicateTimelines,
  toggleStatusBookmark,
  toggleStatusFavourite,
  toggleStatusReblog,
} from '../services/fediverseApi';
import {
  advanceFeedCycle,
  clearFollowingDepthCursor,
  FeedCycleNumber,
  getFeedCycle,
  getHostFromOrigin,
  isAccountMuted,
  loadMuralContentLang,
  saveFollowingDepthCursor,
  saveMuralContentLang,
  subscribeContentLang,
} from '../services/fediverseStorage';
import {
  composeMuralBlocks5to1,
  getCyclePlan,
  getMastodonInitialMaxId,
  getWriteFreelyInitialPage,
  hasSeenPost,
  markPostSeen,
  matchesStrictContentLanguage,
  MuralNetworkKey,
} from '../services/muralFeedEngine';
import { Avatar } from './BrandAssets';
import { PostActionBar } from './PostActionBar';
import { PostOverflowMenu } from './PostOverflowMenu';
import { LinkPreviewCard } from './LinkPreviewCard';
import { MuralDirectAutoplayVideo } from './MuralAutoplayVideo';
import { OrganizingLoader } from './OrganizingLoader';
import { PhotoLightbox } from './PhotoLightbox';
import { MuralPublishModal, PublishComposerTab } from './MuralPublishModal';
import {
  createScopedTimeoutSignal,
  loadCachedMuralTab,
  saveCachedMuralTab,
} from '../services/muralCache';
import {
  SensitiveMediaGate,
  SensitiveSpoilerGate,
  useMutedUsers,
} from './SensitiveContentGate';
import { TranslatedBadge, usePostTranslation } from './TranslatableBlock';
import { useI18n } from '../i18n/I18nContext';
import { useModalBackHandler } from '../utils/backHistory';
import {
  formatRelativeTimePtBr,
  htmlToPlainText,
  isSafeHttpUrl,
  SafeFediverseHtml,
} from '../utils/safeHtml';
import { getShareCopiedToast, shareExternally } from '../utils/shareUtils';
import { openExternalUrl } from '../utils/doraBridge';

const FOLLOWING_SET_CACHE_KEY = 'dora_mural_following_cache_v7';
const FOLLOWING_SET_CACHE_TTL_MS = 15 * 60 * 1000;
const WRITEFREELY_SAVED_KEY = 'dora_wf_saved_articles_v1';

function loadSavedWriteFreelyKeys(): Set<string> {
  try {
    const raw = window.localStorage.getItem(WRITEFREELY_SAVED_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((v): v is string => typeof v === 'string'));
  } catch {
    return new Set();
  }
}

function saveSavedWriteFreelyKeys(keys: Set<string>): void {
  try {
    window.localStorage.setItem(WRITEFREELY_SAVED_KEY, JSON.stringify(Array.from(keys)));
  } catch {
    // Ignore storage errors
  }
}

interface CachedFollowingPayload {
  signature: string;
  savedAt: number;
  entries: string[];
  mastodonFollowingIds?: string[];
  pixelfedFollowingIds?: string[];
  loaded: { masto: boolean; pixel: boolean; pt: boolean };
}

function buildFollowingCacheSignature(sessions: FediverseSessions): string {
  return [
    sessions.mastodon
      ? `m:${sessions.mastodon.instanceOrigin}:${sessions.mastodon.account.id}`
      : '',
    sessions.writefreely
      ? `wf:${sessions.writefreely.instanceOrigin}:${sessions.writefreely.account.username}`
      : '',
  ].join('|');
}

function loadCachedFollowingSet(signature: string): {
  set: Set<string>;
  mastodonFollowingIds: string[];
  pixelfedFollowingIds: string[];
  loaded: { masto: boolean; pixel: boolean; pt: boolean };
} | null {
  try {
    const raw = window.sessionStorage.getItem(FOLLOWING_SET_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedFollowingPayload>;
    if (
      parsed.signature !== signature ||
      !Array.isArray(parsed.entries) ||
      typeof parsed.savedAt !== 'number' ||
      Date.now() - parsed.savedAt > FOLLOWING_SET_CACHE_TTL_MS
    ) {
      return null;
    }
    return {
      set: new Set(parsed.entries.filter((v): v is string => typeof v === 'string')),
      mastodonFollowingIds: Array.isArray(parsed.mastodonFollowingIds)
        ? parsed.mastodonFollowingIds.filter(
            (v): v is string => typeof v === 'string' && v.length > 0
          )
        : [],
      pixelfedFollowingIds: Array.isArray(parsed.pixelfedFollowingIds)
        ? parsed.pixelfedFollowingIds.filter(
            (v): v is string => typeof v === 'string' && v.length > 0
          )
        : [],
      loaded: {
        masto: Boolean(parsed.loaded?.masto),
        pixel: Boolean(parsed.loaded?.pixel),
        pt: Boolean(parsed.loaded?.pt),
      },
    };
  } catch {
    return null;
  }
}

function saveCachedFollowingSet(
  signature: string,
  set: Set<string>,
  loaded: { masto: boolean; pixel: boolean; pt: boolean },
  pixelfedFollowingIds: string[] = [],
  mastodonFollowingIds: string[] = []
): void {
  try {
    const payload: CachedFollowingPayload = {
      signature,
      savedAt: Date.now(),
      entries: Array.from(set),
      mastodonFollowingIds,
      pixelfedFollowingIds,
      loaded,
    };
    window.sessionStorage.setItem(FOLLOWING_SET_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage errors
  }
}

function normalizeUrlKey(raw?: string | null): string {
  if (!raw) return '';
  return raw.trim().toLowerCase().replace(/\/+$/, '');
}

function getHostFromAccountUrl(rawUrl?: string | null): string {
  if (!rawUrl) return '';
  try {
    return new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function normalizeFediverseAddress(
  acc: MastodonAccount | null | undefined,
  instanceOrigin: string
): string {
  if (!acc) return '';
  const instanceHost = getHostFromOrigin(instanceOrigin).toLowerCase();
  const rawAcct = String(acc.acct || '').trim().toLowerCase().replace(/^@+/, '');
  const rawUser = String(acc.username || '').trim().toLowerCase().replace(/^@+/, '');

  if (rawAcct.includes('@')) {
    const [u, h] = rawAcct.split('@');
    const cleanU = (u || '').trim();
    const cleanH = (h || instanceHost).trim();
    if (cleanU && cleanH) return `${cleanU}@${cleanH}`;
  }

  const user = rawAcct || rawUser;
  const host = instanceHost || getHostFromAccountUrl(acc.url);
  if (user && host) return `${user}@${host}`;
  return '';
}

function addAccountToFollowingSet(
  set: Set<string>,
  acc: MastodonAccount | null | undefined,
  fallbackOrigin: string
) {
  if (!acc) return;
  const host = getHostFromOrigin(fallbackOrigin).toLowerCase();
  const urlHost = getHostFromAccountUrl(acc.url);
  const rawId = String(acc.id || '').trim();
  if (rawId && host) {
    set.add(`id:${host}:${rawId}`);
  }
  const normalizedAddr = normalizeFediverseAddress(acc, fallbackOrigin);
  if (normalizedAddr) {
    set.add(normalizedAddr);
    set.add(`acct:${normalizedAddr}`);
  }
  const rawAcct = String(acc.acct || '').trim().toLowerCase().replace(/^@+/, '');
  const rawUser = String(acc.username || '').trim().toLowerCase().replace(/^@+/, '');
  if (rawUser && host && (!rawAcct.includes('@') || rawAcct.endsWith(`@${host}`))) {
    set.add(`user:${host}:${rawUser}`);
    set.add(`${rawUser}@${host}`);
    set.add(`acct:${rawUser}@${host}`);
  }
  if (rawUser && urlHost) {
    set.add(`${rawUser}@${urlHost}`);
    set.add(`acct:${rawUser}@${urlHost}`);
  }
  const urlKey = normalizeUrlKey(acc.url);
  if (urlKey) {
    set.add(`url:${urlKey}`);
  }
}

function seedOwnAccountsIntoFollowingSet(set: Set<string>, sessions: FediverseSessions): void {
  if (sessions.mastodon) {
    addAccountToFollowingSet(set, sessions.mastodon.account, sessions.mastodon.instanceOrigin);
  }
  if (sessions.writefreely) {
    const wfHost = sessions.writefreely.account.host.toLowerCase();
    const wfUser = sessions.writefreely.account.username.toLowerCase();
    if (wfUser && wfHost) {
      set.add(`acct:${wfUser}@${wfHost}`);
      set.add(`user:${wfHost}:${wfUser}`);
    }
    for (const col of sessions.writefreely.collections || []) {
      if (col.alias && wfHost) {
        set.add(`acct:${col.alias.toLowerCase()}@${wfHost}`);
      }
      const colUrl = normalizeUrlKey(col.url);
      if (colUrl) set.add(`url:${colUrl}`);
    }
    const wfUrl = normalizeUrlKey(sessions.writefreely.account.url);
    if (wfUrl) set.add(`url:${wfUrl}`);
  }
}

function matchesAccountInFollowingSet(
  set: Set<string>,
  acc: MastodonAccount | null | undefined,
  origin: string
): boolean {
  if (!acc) return false;
  const normalizedAddr = normalizeFediverseAddress(acc, origin);
  if (normalizedAddr && (set.has(normalizedAddr) || set.has(`acct:${normalizedAddr}`))) {
    return true;
  }
  const host = getHostFromOrigin(origin).toLowerCase();
  const urlHost = getHostFromAccountUrl(acc.url);
  const rawId = String(acc.id || '').trim();
  if (rawId && host && set.has(`id:${host}:${rawId}`)) return true;

  const rawAcct = String(acc.acct || '').trim().toLowerCase().replace(/^@+/, '');
  const rawUser = String(acc.username || '').trim().toLowerCase().replace(/^@+/, '');
  if (rawUser && urlHost && (set.has(`${rawUser}@${urlHost}`) || set.has(`acct:${rawUser}@${urlHost}`))) {
    return true;
  }
  if (rawUser && host && (!rawAcct.includes('@') || rawAcct.endsWith(`@${host}`))) {
    if (set.has(`user:${host}:${rawUser}`) || set.has(`acct:${rawUser}@${host}`)) return true;
  }
  const urlKey = normalizeUrlKey(acc.url);
  if (urlKey && set.has(`url:${urlKey}`)) return true;

  return false;
}

function isPostAllowedInFollowing(
  post: UnifiedMuralPost,
  followingSet: Set<string>,
  loaded: { masto: boolean; pixel: boolean; pt: boolean }
): boolean {
  // Ignore third-party boosts whose original author is NOT followed when following set is loaded
  if (post.status.reblog) {
    if (!loaded.masto && post.source === 'mastodon') return false;
    return matchesAccountInFollowingSet(followingSet, post.displayStatus.account, post.instanceOrigin);
  }
  if (post.source === 'mastodon') {
    // Non-reblog posts from Mastodon's authenticated /api/v1/timelines/home are guaranteed
    // to be from followed accounts or own account; never drop them if following list > 240 or timed out.
    return true;
  }
  if (post.source === 'writefreely') {
    return matchesAccountInFollowingSet(followingSet, post.displayStatus.account, post.instanceOrigin);
  }
  return false;
}

interface FediverseMuralScreenProps {
  sessions: FediverseSessions;
  hasUnreadNotifications?: boolean;
  onBack: () => void;
  onOpenNotifications?: () => void;
  onOpenProfile: () => void;
  onOpenLogin: () => void;
  onConnectProvider: (provider: FediverseProvider) => void;
  onOpenAccountProfile: (account: MastodonAccount) => void;
  onOpenPostDetail?: (status: MastodonStatus, remoteOrigin?: string) => void;
  onInlineMastodonConnected?: (session: MastodonSession) => void;
  onInlineWriteFreelyConnected?: (session: WriteFreelySession) => void;
  onSearchTag: (tag: string) => void;
  onShowToast: (msg: string) => void;
}

type MuralScope = 'following' | 'general';

interface TabCursors {
  mastodonOrigin?: string;
  mastodonMaxId?: string;
  mastodonUsedSyntheticMaxId?: boolean;
  mastodonExhausted: boolean;
  mastodonRecentDone?: boolean;
  mastodonTrendsUsed?: boolean;
  mastodonTrendsOffset: number;
  mastodonTagIndex: number;
  mastodonTagMaxId?: string;
  mastodonFollowedReplyOffset: number;
  pixelfedOrigin?: string;
  pixelfedMaxId?: string;
  pixelfedSkipPagesRemaining: number;
  pixelfedExhausted: boolean;
  pixelfedFollowedOffset: number;
  pixelfedPhotoFallbackTagIndex: number;
  pixelfedPhotoFallbackMaxId?: string;
  peertubeOriginIndex: number;
  peertubeStart: number;
  peertubeExhausted: boolean;
  writefreelyPage: number;
  writefreelyExhausted: boolean;
}

const EXPLORE_PUBLIC_TAGS_BY_LANG: Record<string, string[]> = {
  pt: [
    'brasil',
    'fotografia',
    'cultura',
    'tecnologia',
    'arte',
    'natureza',
    'ciencia',
    'musica',
    'cinema',
    'literatura',
    'noticias',
    'fediverso',
  ],
  es: [
    'fotografia',
    'arte',
    'cultura',
    'ciencia',
    'tecnologia',
    'naturaleza',
    'musica',
    'cine',
    'libros',
    'fediverso',
  ],
  default: [
    'photography',
    'art',
    'nature',
    'technology',
    'science',
    'music',
    'cinema',
    'books',
    'travel',
    'design',
    'fediverse',
    'brasil',
  ],
};

interface TabFeedRuntime {
  initialized: boolean;
  cycle: FeedCycleNumber;
  lang: string;
  seenKeys: Set<string>;
  cursors: TabCursors;
  pendingBuckets: Record<MuralNetworkKey, UnifiedMuralPost[]>;
  postsSinceLastVideo: number;
  blocksSinceLastArticle: number;
  followingSet: Set<string>;
  mastodonFollowingIds: string[];
  pixelfedFollowingIds: string[];
  followingLoaded: { masto: boolean; pixel: boolean; pt: boolean };
}

function createEmptyBuckets(): Record<MuralNetworkKey, UnifiedMuralPost[]> {
  return {
    mastodon: [],
    pixelfed: [],
    peertube: [],
    writefreely: [],
  };
}

function createFreshCursors(scope: MuralScope, cycle: FeedCycleNumber): TabCursors {
  const plan = getCyclePlan(cycle);
  const initialMastoMaxId = getMastodonInitialMaxId(plan.temporalities.mastodon);
  if (scope === 'general') {
    return {
      mastodonOrigin: undefined,
      mastodonMaxId: initialMastoMaxId,
      mastodonUsedSyntheticMaxId: Boolean(initialMastoMaxId),
      mastodonExhausted: false,
      mastodonTrendsUsed: false,
      mastodonTrendsOffset: (cycle - 1) * 20,
      mastodonTagIndex: (cycle - 1) % 6,
      mastodonTagMaxId: undefined,
      mastodonFollowedReplyOffset: 0,
      pixelfedOrigin: undefined,
      pixelfedMaxId: undefined,
      pixelfedSkipPagesRemaining: 0,
      pixelfedExhausted: true,
      pixelfedFollowedOffset: 0,
      pixelfedPhotoFallbackTagIndex: 0,
      pixelfedPhotoFallbackMaxId: undefined,
      peertubeOriginIndex: 0,
      peertubeStart: 0,
      peertubeExhausted: true,
      writefreelyPage: getWriteFreelyInitialPage(plan.temporalities.writefreely),
      writefreelyExhausted: false,
    };
  }
  return {
    mastodonOrigin: undefined,
    mastodonMaxId: initialMastoMaxId,
    mastodonUsedSyntheticMaxId: Boolean(initialMastoMaxId),
    mastodonExhausted: false,
    mastodonRecentDone: false,
    mastodonTrendsUsed: false,
    mastodonTrendsOffset: 0,
    mastodonTagIndex: 0,
    mastodonTagMaxId: undefined,
    mastodonFollowedReplyOffset: (cycle - 1) * 4,
    pixelfedOrigin: undefined,
    pixelfedMaxId: undefined,
    pixelfedSkipPagesRemaining: 0,
    pixelfedExhausted: true,
    pixelfedFollowedOffset: 0,
    pixelfedPhotoFallbackTagIndex: 0,
    pixelfedPhotoFallbackMaxId: undefined,
    peertubeOriginIndex: 0,
    peertubeStart: 0,
    peertubeExhausted: true,
    writefreelyPage: getWriteFreelyInitialPage(plan.temporalities.writefreely),
    writefreelyExhausted: false,
  };
}

function createFreshRuntime(scope: MuralScope, cycle: FeedCycleNumber, lang: string): TabFeedRuntime {
  return {
    initialized: false,
    cycle,
    lang,
    seenKeys: new Set<string>(),
    cursors: createFreshCursors(scope, cycle),
    pendingBuckets: createEmptyBuckets(),
    postsSinceLastVideo: 0,
    blocksSinceLastArticle: scope === 'general' ? 1 : 0,
    followingSet: new Set<string>(),
    mastodonFollowingIds: [],
    pixelfedFollowingIds: [],
    followingLoaded: { masto: false, pixel: false, pt: false },
  };
}

function PhotoCarousel({
  images,
  onOpenFullscreen,
}: {
  images: MastodonMediaAttachment[];
  onOpenFullscreen: (index: number) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el || el.clientWidth === 0) return;
    const idx = Math.round(el.scrollLeft / el.clientWidth);
    setActiveIndex(Math.max(0, Math.min(images.length - 1, idx)));
  };

  if (images.length === 1) {
    const src = isSafeHttpUrl(images[0].url || images[0].preview_url);
    if (!src) return null;
    return (
      <button
        type="button"
        onClick={() => onOpenFullscreen(0)}
        className="w-full block bg-slate-100 dark:bg-slate-900 overflow-hidden focus:outline-none"
      >
        <img
          src={src}
          alt={images[0].description || 'Photo'}
          onError={(e) => {
            e.currentTarget.style.display = 'none';
          }}
          className="w-full max-h-[380px] object-cover"
          loading="lazy"
        />
      </button>
    );
  }

  return (
    <div className="relative bg-slate-100 dark:bg-slate-900">
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex overflow-x-auto snap-x snap-mandatory scroll-smooth scrollbar-none"
      >
        {images.map((img, idx) => {
          const src = isSafeHttpUrl(img.url || img.preview_url);
          if (!src) return null;
          return (
            <button
              key={img.id || idx}
              type="button"
              onClick={() => onOpenFullscreen(idx)}
              className="w-full shrink-0 snap-center block focus:outline-none"
            >
              <img
                src={src}
                alt={img.description || `Photo ${idx + 1}`}
                onError={(e) => {
                  e.currentTarget.style.display = 'none';
                }}
                className="w-full h-[320px] object-cover"
                loading="lazy"
              />
            </button>
          );
        })}
      </div>

      <div className="absolute bottom-2.5 inset-x-0 flex items-center justify-center gap-1.5 pointer-events-none">
        {images.map((_, idx) => (
          <span
            key={idx}
            className={`h-1.5 rounded-full transition-all ${
              idx === activeIndex ? 'w-4 bg-white' : 'w-1.5 bg-white/55'
            }`}
          />
        ))}
      </div>
    </div>
  );
}

interface MuralFeedCardProps {
  post: UnifiedMuralPost;
  sessions: FediverseSessions;
  sourceSession: FediverseSessions['mastodon'];
  isCaptionExpanded: boolean;
  onToggleCaptionExpanded: () => void;
  onOpenAccountProfile: (account: MastodonAccount) => void;
  onOpenPostDetail?: (status: MastodonStatus, remoteOrigin?: string) => void;
  onCommentClick: (post: UnifiedMuralPost) => void;
  onOpenFullscreen: (images: MastodonMediaAttachment[], index: number) => void;
  onReadArticle: (post: UnifiedMuralPost) => void;
  onSearchTag: (tag: string) => void;
  onToggleLike: (post: UnifiedMuralPost) => void;
  onToggleBoost: (post: UnifiedMuralPost) => void;
  onQuoteRepost: (post: UnifiedMuralPost) => void;
  onToggleBookmark: (post: UnifiedMuralPost) => void;
  onShare: (post: UnifiedMuralPost) => void;
  onEdited: (updated: MastodonStatus) => void;
  onDeleted: (statusId: string) => void;
  onMutedAccount: (accountId: string) => void;
  onShowToast: (msg: string) => void;
}

function MuralFeedCard({
  post,
  sessions,
  sourceSession,
  isCaptionExpanded,
  onToggleCaptionExpanded,
  onOpenAccountProfile,
  onOpenPostDetail,
  onCommentClick,
  onOpenFullscreen,
  onReadArticle,
  onSearchTag,
  onToggleLike,
  onToggleBoost,
  onQuoteRepost,
  onToggleBookmark,
  onShare,
  onEdited,
  onDeleted,
  onMutedAccount,
  onShowToast,
}: MuralFeedCardProps) {
  const { t } = useI18n();
  const display = post.displayStatus;
  const images = (display.media_attachments || []).filter(
    (m) =>
      (m.type === 'image' || m.type === 'gifv' || m.type === 'unknown') &&
      Boolean(isSafeHttpUrl(m.preview_url || m.url))
  );
  const plainCaption = useMemo(() => htmlToPlainText(display.content), [display.content]);
  const translatableText =
    post.kind === 'article'
      ? `${post.articleTitle ? `${post.articleTitle}\n` : ''}${post.articleExcerpt || plainCaption}`
      : plainCaption;

  const tr = usePostTranslation({
    text: translatableText,
    session: post.source === 'mastodon' ? sessions.mastodon : null,
    statusId: post.source === 'mastodon' ? display.id : undefined,
    source: post.source,
    sourceLang: display.language,
  });

  const isLongCaption = plainCaption.length > 155 || plainCaption.split('\n').length > 3;

  const noteVideos = useMemo(
    () =>
      (display.media_attachments || []).filter(
        (m) => (m.type === 'video' || m.type === 'gifv') && Boolean(isSafeHttpUrl(m.url))
      ),
    [display.media_attachments]
  );

  const openDetailIfAllowed = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('a, button')) return;
    if (post.kind === 'article' && post.source === 'writefreely') {
      onReadArticle(post);
      return;
    }
    if (post.source === 'mastodon') {
      onOpenPostDetail?.(display, post.instanceOrigin);
    }
  };

  const canOpenRepostMenu = post.source === 'mastodon' && Boolean(sessions.mastodon);

  const renderFooter = () => (
    <PostActionBar
      favourited={display.favourited}
      favouritesCount={display.favourites_count}
      reblogged={display.reblogged}
      reblogsCount={display.reblogs_count}
      repliesCount={display.replies_count}
      bookmarked={display.bookmarked}
      showLike={post.source !== 'writefreely'}
      showBookmark={true}
      showRepost={post.source === 'mastodon'}
      showComment={post.source !== 'writefreely'}
      readAloudId={`mural:${post.dedupeKey}`}
      readAloudText={
        tr.showTranslated && tr.translatedText ? tr.translatedText : translatableText
      }
      canOpenRepostMenu={canOpenRepostMenu}
      onToggleLike={() => onToggleLike(post)}
      onToggleRepost={() => onToggleBoost(post)}
      onQuoteRepost={() => onQuoteRepost(post)}
      onComment={() => onCommentClick(post)}
      onShare={() => onShare(post)}
      onToggleBookmark={() => onToggleBookmark(post)}
    />
  );

  // Compact parent thread header when this post is a reply (or reply-to-comment) in Seguindo
  const renderParentThread = () => {
    const ancestorChain: MastodonStatus[] =
      post.ancestorStatuses && post.ancestorStatuses.length > 0
        ? post.ancestorStatuses
        : post.parentStatus
          ? [post.parentStatus]
          : [];

    if (ancestorChain.length > 0) {
      const directParent = ancestorChain[ancestorChain.length - 1];
      const replyingToComment = ancestorChain.length > 1 || Boolean(directParent.in_reply_to_id);

      return (
        <div className="space-y-0">
          {ancestorChain.map((ancestor, idx) => {
            const isDirectParent = idx === ancestorChain.length - 1;
            const ancestorPlain = htmlToPlainText(ancestor.content);
            const ancestorImg = isDirectParent
              ? (ancestor.media_attachments || []).find(
                  (m) => m.type === 'image' && Boolean(isSafeHttpUrl(m.preview_url || m.url))
                )
              : undefined;
            const ancestorImgSrc = ancestorImg
              ? isSafeHttpUrl(ancestorImg.preview_url || ancestorImg.url)
              : null;

            return (
              <div key={`${ancestor.id}-${idx}`} className="flex items-stretch gap-2.5">
                <div className="flex flex-col items-center shrink-0 w-[38px]">
                  <button
                    type="button"
                    onClick={() => onOpenAccountProfile(ancestor.account)}
                    className="shrink-0"
                  >
                    <Avatar
                      avatarKey={ancestor.account.avatar || ''}
                      name={ancestor.account.display_name}
                      size={isDirectParent ? 32 : 28}
                    />
                  </button>
                  <div className="w-[2px] flex-1 min-h-[18px] bg-slate-200 dark:bg-slate-700 my-1 rounded-full" />
                </div>

                <div
                  onClick={(e) => {
                    if ((e.target as HTMLElement).closest('a, button')) return;
                    if (post.source === 'mastodon') {
                      onOpenPostDetail?.(ancestor, post.instanceOrigin);
                    }
                  }}
                  className="min-w-0 flex-1 pb-2.5 cursor-pointer"
                >
                  <div className="flex items-baseline gap-1.5 min-w-0">
                    <button
                      type="button"
                      onClick={() => onOpenAccountProfile(ancestor.account)}
                      className="font-display font-bold text-[0.84375rem] text-slate-800 dark:text-slate-100 truncate hover:underline"
                    >
                      {ancestor.account.display_name}
                    </button>
                    <span className="text-[0.75rem] text-slate-500 dark:text-slate-400 truncate">
                      @{ancestor.account.username}
                    </span>
                    <span className="text-[0.75rem] text-slate-400 dark:text-slate-500 shrink-0">
                      · {formatRelativeTimePtBr(ancestor.created_at)}
                    </span>
                  </div>
                  {ancestorPlain && (
                    <p
                      className={`mt-0.5 text-[0.84375rem] text-slate-600 dark:text-slate-300 leading-[1.45] break-words ${
                        isDirectParent ? 'line-clamp-3' : 'line-clamp-2'
                      }`}
                    >
                      {ancestorPlain}
                    </p>
                  )}
                  {ancestorImgSrc && (
                    <img
                      src={ancestorImgSrc}
                      alt={ancestorImg?.description || 'Anexo'}
                      onError={(e) => {
                        e.currentTarget.style.display = 'none';
                      }}
                      className="mt-1.5 w-full max-h-36 object-cover rounded-xl border border-slate-200 dark:border-slate-800"
                      loading="lazy"
                    />
                  )}
                  {isDirectParent && (
                    <p className="mt-1.5 text-[0.72rem] font-medium text-[#16794a] dark:text-[#34D399] flex items-center gap-1">
                      <CornerDownRight className="w-3 h-3 shrink-0" />
                      <span>
                        {replyingToComment
                          ? `${display.account.display_name} respondeu ao comentário de @${ancestor.account.username}`
                          : `${display.account.display_name} respondeu a @${ancestor.account.username}`}
                      </span>
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      );
    }

    if (display.in_reply_to_id) {
      const replyMention = display.mentions?.[0]?.username;
      return (
        <p className="text-[0.75rem] font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1">
          <CornerDownRight className="w-3.5 h-3.5 shrink-0" />
          <span>{replyMention ? `Em resposta a @${replyMention}` : 'Em resposta a...'}</span>
        </p>
      );
    }

    return null;
  };

  // 1) PHOTO CARD (Mastodon media posts)
  if (post.kind === 'photo' && images.length > 0) {
    return (
      <article
        ref={tr.containerRef}
        className="w-full bg-white dark:bg-[#151E27] rounded-2xl border border-[#CBD5E1] dark:border-[#24303C] overflow-hidden shadow-2xs"
      >
        {(post.parentStatus || display.in_reply_to_id) && (
          <div className="px-3.5 pt-3">{renderParentThread()}</div>
        )}

        <SensitiveMediaGate
          sensitive={display.sensitive}
          spoilerText={display.spoiler_text}
          statusKey={post.dedupeKey}
        >
          <PhotoCarousel
            images={images}
            onOpenFullscreen={(index) => onOpenFullscreen(images, index)}
          />
        </SensitiveMediaGate>

        <div className="p-3.5 space-y-2.5">
          {post.rebloggedBy && (
            <p className="text-[0.75rem] font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1">
              <Repeat2 className="w-3.5 h-3.5" />
              {t.muralRepostedBy} {post.rebloggedBy.display_name}
            </p>
          )}

          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => onOpenAccountProfile(display.account)}
              className="flex items-center gap-2.5 min-w-0 text-left flex-1"
            >
              <Avatar
                avatarKey={display.account.avatar || ''}
                name={display.account.display_name}
                size={34}
              />
              <div className="min-w-0">
                <p className="font-display font-bold text-[0.9375rem] text-slate-900 dark:text-white truncate leading-tight">
                  {display.account.display_name}
                </p>
                <p className="text-[0.75rem] text-slate-500 dark:text-slate-400 truncate">
                  @{display.account.username} · {formatRelativeTimePtBr(display.created_at)}
                </p>
              </div>
            </button>
            <PostOverflowMenu
              status={display}
              source={post.source}
              instanceOrigin={post.instanceOrigin}
              overrideUrl={display.url || display.uri || undefined}
              mastodonSession={sessions.mastodon}
              sourceSession={sourceSession}
              onTranslate={plainCaption ? () => void tr.translateNow() : undefined}
              isTranslated={tr.showTranslated}
              translating={tr.translating}
              onEdited={onEdited}
              onDeleted={onDeleted}
              onMutedAccount={onMutedAccount}
              onShowToast={onShowToast}
            />
          </div>

          {plainCaption && (
            <SensitiveSpoilerGate
              spoilerText={display.spoiler_text}
              statusKey={`${post.dedupeKey}-txt`}
            >
              <div>
                <div
                  onClick={openDetailIfAllowed}
                  className={`text-[0.9375rem] text-slate-800 dark:text-slate-200 leading-[1.52] cursor-pointer ${
                    isLongCaption && !isCaptionExpanded ? 'line-clamp-3' : ''
                  }`}
                >
                  {tr.showTranslated && tr.translatedText ? (
                    <p className="whitespace-pre-wrap break-words">{tr.translatedText}</p>
                  ) : (
                    <SafeFediverseHtml html={display.content} onTagClick={onSearchTag} />
                  )}
                </div>
                <TranslatedBadge
                  showTranslated={tr.showTranslated}
                  hasTranslation={Boolean(tr.translatedText)}
                  translating={tr.translating}
                  onShowOriginal={tr.showOriginal}
                  onShowTranslation={tr.showTranslationAgain}
                  compact
                />
                {isLongCaption && (
                  <button
                    type="button"
                    onClick={onToggleCaptionExpanded}
                    className="mt-1 text-[0.8125rem] font-bold text-[#16794a] dark:text-[#34D399] hover:underline"
                  >
                    {isCaptionExpanded ? t.seeLess : t.seeMore}
                  </button>
                )}
              </div>
            </SensitiveSpoilerGate>
          )}

          {renderFooter()}
        </div>
      </article>
    );
  }

  // 2) ARTICLE CARD
  if (post.kind === 'article') {
    const words = (post.articleFullBody || plainCaption).split(/\s+/).filter(Boolean).length;
    const readMin = Math.max(1, Math.round(words / 180));
    const translatedLines =
      tr.showTranslated && tr.translatedText ? tr.translatedText.split('\n') : null;
    const shownTitle = translatedLines ? translatedLines[0] : post.articleTitle || t.muralArticleTag;
    const shownExcerpt = translatedLines
      ? translatedLines.slice(1).join('\n').trim() || translatedLines[0]
      : post.articleExcerpt || plainCaption;

    return (
      <article
        ref={tr.containerRef}
        className="w-full bg-white dark:bg-[#151E27] rounded-2xl border border-[#CBD5E1] dark:border-[#24303C] p-4 space-y-3 shadow-2xs"
      >
        {post.rebloggedBy && (
          <p className="text-[0.75rem] font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1">
            <Repeat2 className="w-3.5 h-3.5" />
            {t.muralRepostedBy} {post.rebloggedBy.display_name}
          </p>
        )}
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() =>
              post.source !== 'writefreely' && onOpenAccountProfile(display.account)
            }
            className="flex items-center gap-2.5 min-w-0 text-left flex-1"
          >
            <Avatar
              avatarKey={display.account.avatar || ''}
              name={display.account.display_name}
              size={34}
            />
            <div className="min-w-0">
              <p className="font-display font-bold text-[0.9375rem] text-slate-900 dark:text-white truncate leading-tight">
                {display.account.display_name}
              </p>
              <p className="text-[0.75rem] text-slate-500 dark:text-slate-400 truncate">
                {t.muralArticleTag} · {readMin} {t.muralMinRead} ·{' '}
                {formatRelativeTimePtBr(display.created_at)}
              </p>
            </div>
          </button>
          <PostOverflowMenu
            status={display}
            source={post.source}
            instanceOrigin={post.instanceOrigin}
            overrideUrl={post.articleUrl || display.url || display.uri}
            mastodonSession={sessions.mastodon}
            sourceSession={sourceSession}
            isSyntheticArticle={post.source === 'writefreely'}
            onTranslate={() => void tr.translateNow()}
            isTranslated={tr.showTranslated}
            translating={tr.translating}
            onEdited={onEdited}
            onDeleted={onDeleted}
            onMutedAccount={onMutedAccount}
            onShowToast={onShowToast}
          />
        </div>

        <SensitiveSpoilerGate
          spoilerText={display.spoiler_text}
          statusKey={`${post.dedupeKey}-art`}
        >
          <button
            type="button"
            onClick={() => {
              if (post.source === 'writefreely') {
                onReadArticle(post);
              } else if (post.source === 'mastodon') {
                onOpenPostDetail?.(display, post.instanceOrigin);
              }
            }}
            className="w-full text-left rounded-xl bg-[#F6F9FC] dark:bg-[#10171E] border border-[#D6E0EA] dark:border-[#24303C] p-3.5 space-y-1.5 hover:bg-[#EDF2F7] dark:hover:bg-[#17212B] transition-colors"
          >
            <h2 className="font-display font-extrabold text-[1.1875rem] text-slate-900 dark:text-white leading-snug break-words">
              {shownTitle}
            </h2>
            <p className="text-[0.9375rem] text-slate-700 dark:text-slate-300 leading-[1.52] line-clamp-3 break-words">
              {shownExcerpt}
            </p>
            <span className="inline-flex items-center gap-1 pt-1 text-[0.8125rem] font-bold text-[#16794a] dark:text-[#34D399]">
              <BookOpen className="w-3.5 h-3.5" />
              {t.muralReadFullArticle}
            </span>
          </button>
        </SensitiveSpoilerGate>

        <TranslatedBadge
          showTranslated={tr.showTranslated}
          hasTranslation={Boolean(tr.translatedText)}
          translating={tr.translating}
          onShowOriginal={tr.showOriginal}
          onShowTranslation={tr.showTranslationAgain}
          compact
        />

        {display.card && <LinkPreviewCard card={display.card} />}

        {renderFooter()}
      </article>
    );
  }

  // 3) NOTE CARD (with optional connected parent thread above in Seguindo)
  return (
    <article
      ref={tr.containerRef}
      className="w-full bg-white dark:bg-[#151E27] rounded-2xl border border-[#CBD5E1] dark:border-[#24303C] p-4 space-y-2.5 shadow-2xs"
    >
      {post.rebloggedBy && (
        <p className="text-[0.75rem] font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1">
          <Repeat2 className="w-3.5 h-3.5" />
          {t.muralRepostedBy} {post.rebloggedBy.display_name}
        </p>
      )}

      {renderParentThread()}

      {/* Author Header Row */}
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => onOpenAccountProfile(display.account)}
          className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
        >
          <Avatar
            avatarKey={display.account.avatar || ''}
            name={display.account.display_name}
            size={38}
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline gap-2">
              <span className="font-display font-bold text-[0.9375rem] text-slate-900 dark:text-white truncate hover:underline">
                {display.account.display_name}
              </span>
              <span className="text-[0.75rem] text-slate-500 dark:text-slate-400 shrink-0">
                {formatRelativeTimePtBr(display.created_at)}
              </span>
            </div>
            <p className="text-[0.8125rem] text-slate-500 dark:text-slate-400 truncate leading-tight">
              @{display.account.username}
            </p>
          </div>
        </button>

        <PostOverflowMenu
          status={display}
          source={post.source}
          instanceOrigin={post.instanceOrigin}
          overrideUrl={display.url || display.uri || undefined}
          mastodonSession={sessions.mastodon}
          sourceSession={sourceSession}
          onTranslate={plainCaption ? () => void tr.translateNow() : undefined}
          isTranslated={tr.showTranslated}
          translating={tr.translating}
          onEdited={onEdited}
          onDeleted={onDeleted}
          onMutedAccount={onMutedAccount}
          onShowToast={onShowToast}
        />
      </div>

      {/* Note Body — hides raw URL matching the clickable LinkPreviewCard */}
      <SensitiveSpoilerGate spoilerText={display.spoiler_text} statusKey={`${post.dedupeKey}-note`}>
        <div
          onClick={openDetailIfAllowed}
          className="w-full text-[0.9375rem] text-slate-900 dark:text-slate-100 leading-[1.52] break-words cursor-pointer"
        >
          {tr.showTranslated && tr.translatedText ? (
            <p className="whitespace-pre-wrap break-words">
              {display.card && isSafeHttpUrl(display.card.url)
                ? tr.translatedText.replace(display.card.url, '').trim()
                : tr.translatedText}
            </p>
          ) : (
            <SafeFediverseHtml
              html={display.content}
              onTagClick={onSearchTag}
              hideCardUrl={
                display.card && isSafeHttpUrl(display.card.url) ? display.card.url : undefined
              }
            />
          )}
          <TranslatedBadge
            showTranslated={tr.showTranslated}
            hasTranslation={Boolean(tr.translatedText)}
            translating={tr.translating}
            onShowOriginal={tr.showOriginal}
            onShowTranslation={tr.showTranslationAgain}
            compact
          />
        </div>
      </SensitiveSpoilerGate>

      {noteVideos.length > 0 && (
        <SensitiveMediaGate
          sensitive={display.sensitive}
          spoilerText={display.spoiler_text}
          statusKey={`${post.dedupeKey}-vid`}
          className="rounded-xl overflow-hidden"
        >
          <div className="space-y-2">
            {noteVideos.map((vid, idx) => {
              const src = isSafeHttpUrl(vid.url);
              if (!src) return null;
              const poster = isSafeHttpUrl(vid.preview_url) || undefined;
              return (
                <MuralDirectAutoplayVideo
                  key={vid.id || idx}
                  src={src}
                  poster={poster}
                  className="w-full max-h-[360px] rounded-xl bg-black object-cover"
                />
              );
            })}
          </div>
        </SensitiveMediaGate>
      )}

      {display.card && <LinkPreviewCard card={display.card} />}

      {renderFooter()}
    </article>
  );
}

function MuralArticleReaderModal({
  article,
  onClose,
}: {
  article: UnifiedMuralPost;
  onClose: () => void;
}) {
  const { t, lang } = useI18n();
  useModalBackHandler(true, onClose);

  const rawTitle = article.articleTitle || t.muralArticleTag;
  const rawBody = article.articleFullBody || htmlToPlainText(article.displayStatus.content);
  const coverImage = isSafeHttpUrl(
    article.displayStatus.card?.image ||
      article.displayStatus.media_attachments?.[0]?.url ||
      article.displayStatus.media_attachments?.[0]?.preview_url
  );
  const originalUrl = isSafeHttpUrl(
    article.articleUrl || article.displayStatus.url || article.displayStatus.uri
  );
  const openOriginalLabel =
    lang === 'en'
      ? 'Open original page'
      : lang === 'es'
        ? 'Abrir página original'
        : lang === 'zh-CN'
          ? '打开原始页面'
          : 'Abrir página original';
  const tr = usePostTranslation({
    text: `${rawTitle}\n${rawBody}`,
    source: 'writefreely',
    sourceLang: article.displayStatus.language,
  });

  const translatedLines =
    tr.showTranslated && tr.translatedText ? tr.translatedText.split('\n') : null;
  const shownTitle = translatedLines ? translatedLines[0] : rawTitle;
  const shownBody = translatedLines
    ? translatedLines.slice(1).join('\n').trim() || translatedLines[0]
    : rawBody;

  return (
    <div
      ref={tr.containerRef}
      role="dialog"
      aria-modal="true"
      className="absolute inset-0 z-50 bg-white dark:bg-[#0C1116] flex flex-col min-h-0"
    >
      <header className="shrink-0 dora-desktop-header border-b border-[#CBD5E1] dark:border-[#24303C] px-3 py-2.5 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onClose}
          className="h-9 pl-2 pr-3 rounded-full bg-[#EEF1F4] dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-900 dark:text-white text-[0.8125rem] font-bold inline-flex items-center gap-1.5 shrink-0 transition-colors"
        >
          <ArrowLeft className="w-4 h-4 shrink-0" />
          <span>{t.back}</span>
        </button>

        <p className="text-[0.75rem] font-bold uppercase tracking-wider text-[#16794a] dark:text-[#34D399] truncate">
          {t.muralArticleTag}
        </p>

        <button
          type="button"
          onClick={onClose}
          aria-label={t.close}
          className="w-9 h-9 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-700 dark:text-slate-200 shrink-0"
        >
          <X className="w-5 h-5" />
        </button>
      </header>

      <div className="flex-1 overflow-y-auto px-5 py-5">
        <article className="max-w-2xl mx-auto space-y-4 pb-8">
          {coverImage && (
            <div className="rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900">
              <img
                src={coverImage}
                alt={shownTitle}
                onError={(e) => {
                  e.currentTarget.style.display = 'none';
                }}
                className="w-full max-h-64 object-cover"
              />
            </div>
          )}

          <div className="space-y-2">
            <h2 className="font-display font-extrabold text-[1.3125rem] text-slate-900 dark:text-white leading-snug break-words">
              {shownTitle}
            </h2>
            <p className="text-[0.8125rem] text-slate-500 dark:text-slate-400">
              <strong className="text-slate-800 dark:text-slate-200">
                {article.displayStatus.account.display_name}
              </strong>{' '}
              · {formatRelativeTimePtBr(article.displayStatus.created_at)}
            </p>
            <TranslatedBadge
              showTranslated={tr.showTranslated}
              hasTranslation={Boolean(tr.translatedText)}
              translating={tr.translating}
              onShowOriginal={tr.showOriginal}
              onShowTranslation={tr.showTranslationAgain}
            />
          </div>

          <div className="text-[1rem] text-slate-800 dark:text-slate-200 leading-[1.75] whitespace-pre-wrap break-words">
            {shownBody}
          </div>

          {originalUrl && (
            <div className="pt-5 mt-6 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end">
              <a
                href={originalUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => {
                  e.preventDefault();
                  openExternalUrl(originalUrl);
                }}
                className="inline-flex items-center gap-1.5 text-[0.8125rem] font-semibold text-[#16794a] dark:text-[#34D399] hover:underline"
              >
                <span>{openOriginalLabel}</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          )}
        </article>
      </div>
    </div>
  );
}

export function FediverseMuralScreen({
  sessions,
  hasUnreadNotifications = false,
  onBack,
  onOpenNotifications,
  onOpenProfile,
  onOpenLogin,
  onConnectProvider,
  onOpenAccountProfile,
  onOpenPostDetail,
  onInlineMastodonConnected,
  onInlineWriteFreelyConnected,
  onSearchTag,
  onShowToast,
}: FediverseMuralScreenProps) {
  const { t } = useI18n();
  const hasAnyFediverseAccount = Boolean(sessions.mastodon || sessions.writefreely);

  const [activeTab, setActiveTab] = useState<MuralScope>(() =>
    hasAnyFediverseAccount ? 'following' : 'general'
  );
  const [contentLang, setContentLang] = useState<string>(() => loadMuralContentLang());

  useEffect(() => {
    void stopPostSpeech();
  }, [activeTab]);

  useEffect(() => {
    return () => {
      void stopPostSpeech();
    };
  }, []);

  // Hydrate initial posts immediately from persistent localStorage cache (stale-while-revalidate)
  const initialCachedFollowing = useMemo(
    () => (hasAnyFediverseAccount ? loadCachedMuralTab('following', sessions, contentLang) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  const initialCachedGeneral = useMemo(
    () => loadCachedMuralTab('general', sessions, contentLang),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  // Independent per-tab displayed posts & loading states
  const [itemsByTab, setItemsByTab] = useState<Record<MuralScope, UnifiedMuralPost[]>>(() => ({
    following: initialCachedFollowing?.items || [],
    general: initialCachedGeneral?.items || [],
  }));
  const itemsByTabRef = useRef<Record<MuralScope, UnifiedMuralPost[]>>(itemsByTab);
  itemsByTabRef.current = itemsByTab;

  const [pendingFreshByTab, setPendingFreshByTab] = useState<
    Record<MuralScope, UnifiedMuralPost[] | null>
  >({
    following: null,
    general: null,
  });
  const [revalidatingByTab, setRevalidatingByTab] = useState<Record<MuralScope, boolean>>({
    following: false,
    general: false,
  });
  const [loadingByTab, setLoadingByTab] = useState<Record<MuralScope, boolean>>(() => ({
    following: hasAnyFediverseAccount && !(initialCachedFollowing?.items?.length),
    general: !hasAnyFediverseAccount && !(initialCachedGeneral?.items?.length),
  }));
  const [loadingMoreByTab, setLoadingMoreByTab] = useState<Record<MuralScope, boolean>>({
    following: false,
    general: false,
  });
  const [hasMoreByTab, setHasMoreByTab] = useState<Record<MuralScope, boolean>>({
    following: true,
    general: true,
  });
  const [errorByTab, setErrorByTab] = useState<Record<MuralScope, string | null>>({
    following: null,
    general: null,
  });

  // Modals
  const [publishOpen, setPublishOpen] = useState(false);
  const [publishInitialTab, setPublishInitialTab] = useState<PublishComposerTab>('note');
  const [publishQuoteText, setPublishQuoteText] = useState<string | null>(null);
  const [authPrompt, setAuthPrompt] = useState<{
    title: string;
    message: string;
    provider?: FediverseProvider;
  } | null>(null);
  const [readingArticle, setReadingArticle] = useState<UnifiedMuralPost | null>(null);
  const [expandedCaptions, setExpandedCaptions] = useState<Record<string, boolean>>({});
  const [fullscreenState, setFullscreenState] = useState<{
    post: UnifiedMuralPost;
    images: MastodonMediaAttachment[];
    index: number;
  } | null>(null);

  // WriteFreely local bookmarks
  const wfSavedKeysRef = useRef<Set<string>>(loadSavedWriteFreelyKeys());
  const fallbackLangKeysRef = useRef<Set<string>>(new Set());

  const mutedUsers = useMutedUsers();
  const mutedUsersRef = useRef(mutedUsers);
  mutedUsersRef.current = mutedUsers;

  useModalBackHandler(Boolean(authPrompt), () => setAuthPrompt(null));

  // Refs for infinite scroll, pull-to-refresh, and anti-stall cursor locks
  const feedScrollRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const pullStartYRef = useRef<number | null>(null);
  const pullStartXRef = useRef<number | null>(null);
  const [pullDistance, setPullDistance] = useState(0);
  const [pullRefreshing, setPullRefreshing] = useState(false);

  const initialCycleRef = useRef<FeedCycleNumber>(getFeedCycle());
  const runtimesRef = useRef<Record<MuralScope, TabFeedRuntime>>({
    following: createFreshRuntime('following', initialCycleRef.current, contentLang),
    general: createFreshRuntime('general', initialCycleRef.current, contentLang),
  });
  const loadingMoreLockRef = useRef<Record<MuralScope, boolean>>({
    following: false,
    general: false,
  });
  const requestSeqRef = useRef<Record<MuralScope, number>>({ following: 0, general: 0 });
  const abortRef = useRef<Record<MuralScope, AbortController | null>>({
    following: null,
    general: null,
  });

  const activeTabRef = useRef<MuralScope>(activeTab);
  activeTabRef.current = activeTab;
  const contentLangRef = useRef<string>(contentLang);
  contentLangRef.current = contentLang;

  // Keep synced if content language changes from ProfileTab
  useEffect(() => {
    return subscribeContentLang((nextLang) => {
      if (nextLang !== contentLangRef.current) {
        fallbackLangKeysRef.current.clear();
        runtimesRef.current.following.initialized = false;
        runtimesRef.current.general.initialized = false;
        setContentLang(nextLang);
      }
    });
  }, []);

  // If user disconnects all accounts while on Seguindo, fall back cleanly to Explorar
  useEffect(() => {
    if (!hasAnyFediverseAccount && activeTab === 'following') {
      setActiveTab('general');
    }
  }, [hasAnyFediverseAccount, activeTab]);

  // Sync status updates from Post Detail
  useEffect(() => {
    const handler = (ev: Event) => {
      const updated = (ev as CustomEvent<MastodonStatus>).detail;
      if (!updated?.id) return;
      setItemsByTab((prev) => ({
        following: prev.following.map((p) =>
          p.displayStatus.id === updated.id
            ? { ...p, displayStatus: { ...p.displayStatus, ...updated } }
            : p
        ),
        general: prev.general.map((p) =>
          p.displayStatus.id === updated.id
            ? { ...p, displayStatus: { ...p.displayStatus, ...updated } }
            : p
        ),
      }));
    };
    window.addEventListener('dora:status-updated', handler);
    return () => window.removeEventListener('dora:status-updated', handler);
  }, []);

  const updateTabItems = useCallback(
    (tab: MuralScope, updater: (prev: UnifiedMuralPost[]) => UnifiedMuralPost[]) => {
      setItemsByTab((prev) => ({
        ...prev,
        [tab]: updater(prev[tab]),
      }));
    },
    []
  );

  // Hydrate parent AND grandparent (reply-to-comment) context for Mastodon replies in Seguindo
  // using fetchSingleStatus's in-memory cache so no parent/comment is requested twice.
  const attachReplyParents = useCallback(
    async (
      posts: UnifiedMuralPost[],
      signal: AbortSignal
    ): Promise<UnifiedMuralPost[]> => {
      if (!sessions.mastodon) return posts;
      const mastoSession = sessions.mastodon;
      const replyTargets = posts.filter(
        (p) => p.source === 'mastodon' && !p.status.reblog && Boolean(p.displayStatus.in_reply_to_id)
      );
      if (replyTargets.length === 0) return posts;

      const parentMap = new Map<string, MastodonStatus | null>();
      const uniqueParentIds = Array.from(
        new Set(
          replyTargets
            .map((p) => p.displayStatus.in_reply_to_id)
            .filter((id): id is string => Boolean(id))
        )
      ).slice(0, 24);

      const { signal: parentSignal, cleanup: cleanupParent } = createScopedTimeoutSignal(
        signal,
        5000
      );
      try {
        await Promise.allSettled(
          uniqueParentIds.map(async (parentId) => {
            const parent = await fetchSingleStatus(
              mastoSession,
              parentId,
              mastoSession.instanceOrigin,
              parentSignal
            );
            parentMap.set(parentId, parent);
          })
        );
      } finally {
        cleanupParent();
      }

      // Second hop: if a resolved parent is ITSELF a comment (`parent.in_reply_to_id`),
      // fetch its parent too so reply-to-comment chains render with full context (Original -> Comment -> Reply).
      const grandparentIds = Array.from(
        new Set(
          Array.from(parentMap.values())
            .map((parent) => parent?.in_reply_to_id)
            .filter((id): id is string => typeof id === 'string' && id.length > 0 && !parentMap.has(id))
        )
      ).slice(0, 16);

      if (grandparentIds.length > 0 && !signal.aborted) {
        const { signal: gpSignal, cleanup: cleanupGp } = createScopedTimeoutSignal(signal, 5000);
        try {
          await Promise.allSettled(
            grandparentIds.map(async (gpId) => {
              const gp = await fetchSingleStatus(
                mastoSession,
                gpId,
                mastoSession.instanceOrigin,
                gpSignal
              );
              parentMap.set(gpId, gp);
            })
          );
        } finally {
          cleanupGp();
        }
      }

      return posts.map((p) => {
        const pid = p.displayStatus.in_reply_to_id;
        if (p.source === 'mastodon' && !p.status.reblog && pid && parentMap.has(pid)) {
          const directParent = parentMap.get(pid) || null;
          if (!directParent) {
            return { ...p, parentStatus: null };
          }
          const gpId = directParent.in_reply_to_id;
          const grandparent = gpId && gpId !== directParent.id ? parentMap.get(gpId) || null : null;
          const ancestorStatuses = grandparent ? [grandparent, directParent] : [directParent];
          return {
            ...p,
            parentStatus: directParent,
            ancestorStatuses,
          };
        }
        return p;
      });
    },
    [sessions.mastodon]
  );

  // Ensure followingSet is hydrated for Seguindo (each source bounded by 5000ms AbortController timeout)
  const ensureFollowingSet = useCallback(
    async (rt: TabFeedRuntime, signal: AbortSignal) => {
      const cacheSig = buildFollowingCacheSignature(sessions);
      const cached = loadCachedFollowingSet(cacheSig);
      if (cached && rt.followingSet.size === 0) {
        for (const entry of cached.set) rt.followingSet.add(entry);
        rt.mastodonFollowingIds = [...cached.mastodonFollowingIds];
        rt.pixelfedFollowingIds = [...cached.pixelfedFollowingIds];
        rt.followingLoaded = { ...cached.loaded };
      }
      seedOwnAccountsIntoFollowingSet(rt.followingSet, sessions);

      const tasks: Promise<void>[] = [];

      if (sessions.mastodon && (!rt.followingLoaded.masto || rt.mastodonFollowingIds.length === 0)) {
        const ms = sessions.mastodon;
        tasks.push(
          (async () => {
            const { signal: srcSignal, cleanup } = createScopedTimeoutSignal(signal, 5000);
            try {
              const list = await fetchAllMastodonFollowing(ms, 3, srcSignal);
              const ids: string[] = [];
              const seenIds = new Set<string>();
              for (const acc of list) {
                addAccountToFollowingSet(rt.followingSet, acc, ms.instanceOrigin);
                const idStr = String(acc.id || '').trim();
                if (idStr && !seenIds.has(idStr)) {
                  seenIds.add(idStr);
                  ids.push(idStr);
                }
              }
              rt.mastodonFollowingIds = ids;
              rt.followingLoaded.masto = true;
            } catch {
              // Non-blocking: home timeline still proceeds
            } finally {
              cleanup();
            }
          })()
        );
      }

      if (tasks.length > 0) {
        await Promise.allSettled(tasks);
        if (!signal.aborted) {
          saveCachedFollowingSet(
            cacheSig,
            rt.followingSet,
            rt.followingLoaded,
            [],
            rt.mastodonFollowingIds
          );
        }
      }
    },
    [sessions]
  );

  // Fetch one appendable batch across Mastodon and WriteFreely for either 'general' (Explorar) or 'following' (Seguindo).
  const fetchOneFeedBatch = useCallback(
    async (
      tab: MuralScope,
      rt: TabFeedRuntime,
      langFilter: string,
      signal: AbortSignal
    ): Promise<{ added: UnifiedMuralPost[]; anyCursorStillOpen: boolean; hadError?: string }> => {
      const cursors = rt.cursors;
      const plan = getCyclePlan(rt.cycle);
      const mastoOrigin =
        cursors.mastodonOrigin || sessions.mastodon?.instanceOrigin || 'https://mastodon.social';
      const pixelOrigin = 'https://pixelfed.social';
      const muted = mutedUsersRef.current;

      const filteredBuckets: Record<MuralNetworkKey, UnifiedMuralPost[]> = createEmptyBuckets();
      const languageFallbackBuckets: Record<MuralNetworkKey, UnifiedMuralPost[]> =
        createEmptyBuckets();

      const decoratePost = (post: UnifiedMuralPost): UnifiedMuralPost => {
        if (post.source === 'writefreely' && wfSavedKeysRef.current.has(post.dedupeKey)) {
          return {
            ...post,
            displayStatus: {
              ...post.displayStatus,
              bookmarked: true,
            },
          };
        }
        return post;
      };

      const acceptIntoBucket = (net: MuralNetworkKey, candidates: UnifiedMuralPost[]): number => {
        let count = 0;
        for (const rawPost of candidates) {
          const post = decoratePost(rawPost);
          if (isAccountMuted(muted, post.displayStatus.account, post.instanceOrigin)) continue;
          if (hasSeenPost(rt.seenKeys, post)) continue;

          // Photo-centric Pixelfed posts in Explorar often omit declared language or use only emojis/hashtags;
          // allow visual photo posts without a conflicting declared language so public Pixelfed photos show reliably.
          const isVisualPixelfedNoDeclaredLang =
            tab === 'general' &&
            net === 'pixelfed' &&
            post.hasPhoto &&
            !(post.displayStatus.language || post.status.language);

          if (!matchesStrictContentLanguage(post, langFilter) && !isVisualPixelfedNoDeclaredLang) {
            if (langFilter !== 'all' && languageFallbackBuckets[net].length < 10) {
              languageFallbackBuckets[net].push(post);
            }
            continue;
          }
          const finalPost =
            isVisualPixelfedNoDeclaredLang && langFilter !== 'all'
              ? { ...post, isLangFallback: true }
              : post;
          if (finalPost.isLangFallback) {
            fallbackLangKeysRef.current.add(finalPost.dedupeKey);
          }
          markPostSeen(rt.seenKeys, finalPost);
          filteredBuckets[net].push(finalPost);
          count += 1;
        }
        return count;
      };

      const maxPagesPerNetwork = langFilter === 'all' ? 2 : 5;
      let primaryError: string | undefined;

      if (tab === 'general') {
        // EXPLORAR: all 4 public networks independently paginated with staggered cycle temporalities
        // Works seamlessly both logged in AND completely logged out (never stalls on auth-walled origins).
        const tasks: Promise<void>[] = [];

        // 1) Mastodon public (paginated `/api/v1/trends/statuses` + open `/api/v1/timelines/public` + rotating public tags)
        if (!cursors.mastodonExhausted) {
          tasks.push(
            (async () => {
              const { signal: srcSignal, cleanup } = createScopedTimeoutSignal(signal, 6500);
              try {
                const targetCount = 10;

                // Paginated trending statuses work without login across all cycles
                if (cursors.mastodonTrendsOffset < 160 && !srcSignal.aborted) {
                  try {
                    const trends = await fetchTrendingStatusesPublic(
                      sessions.mastodon,
                      25,
                      srcSignal,
                      cursors.mastodonTrendsOffset
                    );
                    cursors.mastodonTrendsOffset += 25;
                    if (trends.length > 0) {
                      const trendOrigin =
                        sessions.mastodon?.instanceOrigin || 'https://mastodon.social';
                      const unifiedTrends = mergeAndDeduplicateTimelines(
                        trends,
                        [],
                        trendOrigin,
                        pixelOrigin
                      );
                      acceptIntoBucket('mastodon', unifiedTrends);
                    }
                  } catch {
                    cursors.mastodonTrendsOffset += 25;
                  }
                }

                // Try open CORS-friendly public timelines (including logged-in instance when available)
                if (!srcSignal.aborted && filteredBuckets.mastodon.length < targetCount) {
                  const candidateOrigins = cursors.mastodonOrigin
                    ? [cursors.mastodonOrigin]
                    : Array.from(
                        new Set(
                          [
                            sessions.mastodon?.instanceOrigin || null,
                            langFilter === 'pt' ? 'https://bolha.us' : null,
                            langFilter === 'pt' ? 'https://ursal.zone' : null,
                            'https://mastodon.online',
                            'https://mas.to',
                            'https://hachyderm.io',
                            'https://fosstodon.org',
                            'https://mastodon.social',
                          ].filter((o): o is string => Boolean(o))
                        )
                      );

                  for (const origin of candidateOrigins) {
                    if (srcSignal.aborted || filteredBuckets.mastodon.length >= targetCount) break;
                    let localMaxId =
                      cursors.mastodonOrigin === origin ? cursors.mastodonMaxId : undefined;
                    if (!cursors.mastodonOrigin && origin === candidateOrigins[0]) {
                      localMaxId = cursors.mastodonMaxId;
                    }
                    let originWorked = false;

                    for (let page = 0; page < Math.min(2, maxPagesPerNetwork); page += 1) {
                      if (srcSignal.aborted || filteredBuckets.mastodon.length >= targetCount) break;
                      try {
                        const useLocal =
                          origin === 'https://ursal.zone' ||
                          origin === 'https://bolha.us' ||
                          origin === 'https://mastodon.com.br';
                        let raw = await fetchPublicTimeline(
                          sessions.mastodon,
                          useLocal,
                          36,
                          localMaxId,
                          3500,
                          srcSignal,
                          origin
                        );
                        if (raw.length === 0 && localMaxId && page === 0) {
                          raw = await fetchPublicTimeline(
                            sessions.mastodon,
                            useLocal,
                            36,
                            undefined,
                            3500,
                            srcSignal,
                            origin
                          );
                        }
                        if (raw.length === 0 && useLocal && page === 0) {
                          raw = await fetchPublicTimeline(
                            sessions.mastodon,
                            false,
                            36,
                            undefined,
                            3500,
                            srcSignal,
                            origin
                          );
                        }

                        if (raw.length === 0) {
                          break;
                        }

                        originWorked = true;
                        cursors.mastodonOrigin = origin;
                        cursors.mastodonUsedSyntheticMaxId = false;
                        const lastId = raw[raw.length - 1]?.id;
                        if (lastId && lastId !== localMaxId) {
                          localMaxId = lastId;
                          cursors.mastodonMaxId = lastId;
                        } else {
                          cursors.mastodonOrigin = undefined;
                          cursors.mastodonMaxId = undefined;
                        }

                        const unified = mergeAndDeduplicateTimelines(raw, [], origin, pixelOrigin);
                        acceptIntoBucket('mastodon', unified);
                      } catch (err) {
                        if (
                          !signal.aborted &&
                          !srcSignal.aborted &&
                          filteredBuckets.mastodon.length === 0
                        ) {
                          primaryError = err instanceof Error ? err.message : undefined;
                        }
                        // If a locked origin returned 401/error, unlock so we try other open origins/tags
                        if (cursors.mastodonOrigin === origin) {
                          cursors.mastodonOrigin = undefined;
                          cursors.mastodonMaxId = undefined;
                        }
                        break;
                      }
                    }

                    if (originWorked && filteredBuckets.mastodon.length >= 4) break;
                  }
                }

                // Guaranteed unauthenticated infinite fallback via public Mastodon hashtag timelines
                if (!srcSignal.aborted && filteredBuckets.mastodon.length < targetCount) {
                  const tagPool =
                    EXPLORE_PUBLIC_TAGS_BY_LANG[langFilter] || EXPLORE_PUBLIC_TAGS_BY_LANG.default;
                  for (let attempt = 0; attempt < 2; attempt += 1) {
                    if (srcSignal.aborted || filteredBuckets.mastodon.length >= targetCount) break;
                    const tag = tagPool[cursors.mastodonTagIndex % tagPool.length];
                    try {
                      const tagPosts = await fetchPublicMastodonTagTimelinePage(
                        'https://mastodon.social',
                        tag,
                        32,
                        cursors.mastodonTagMaxId,
                        false,
                        3500,
                        srcSignal
                      );
                      if (tagPosts.length > 0) {
                        const lastId = tagPosts[tagPosts.length - 1]?.id;
                        if (lastId && lastId !== cursors.mastodonTagMaxId) {
                          cursors.mastodonTagMaxId = lastId;
                        } else {
                          cursors.mastodonTagIndex += 1;
                          cursors.mastodonTagMaxId = undefined;
                        }
                        const unified = mergeAndDeduplicateTimelines(
                          tagPosts,
                          [],
                          'https://mastodon.social',
                          pixelOrigin
                        );
                        const addedNow = acceptIntoBucket('mastodon', unified);
                        if (addedNow === 0) {
                          cursors.mastodonTagIndex += 1;
                          cursors.mastodonTagMaxId = undefined;
                        }
                      } else {
                        cursors.mastodonTagIndex += 1;
                        cursors.mastodonTagMaxId = undefined;
                      }
                    } catch {
                      cursors.mastodonTagIndex += 1;
                      cursors.mastodonTagMaxId = undefined;
                    }
                  }
                }
              } finally {
                cleanup();
              }
            })()
          );
        }

        // WriteFreely public articles (kept light in Explorar so articles never dominate the feed)
        if (!cursors.writefreelyExhausted && rt.pendingBuckets.writefreely.length < 2) {
          tasks.push(
            (async () => {
              const { signal: srcSignal, cleanup } = createScopedTimeoutSignal(signal, 6000);
              try {
                const targetCount = 2;
                let triedPage1Fallback = cursors.writefreelyPage === 1;

                for (let pageAttempt = 0; pageAttempt < 1; pageAttempt += 1) {
                  if (srcSignal.aborted || filteredBuckets.writefreely.length >= targetCount) break;
                  try {
                    const page = cursors.writefreelyPage;
                    const { rawCount, articles } = await fetchPublicWriteFreelyArticlesPage(
                      sessions.writefreely,
                      page,
                      5000,
                      srcSignal
                    );
                    if (rawCount === 0 && articles.length === 0) {
                      if (!triedPage1Fallback) {
                        triedPage1Fallback = true;
                        cursors.writefreelyPage = 1;
                        continue;
                      }
                      cursors.writefreelyExhausted = true;
                      break;
                    }
                    cursors.writefreelyPage = page + 1;
                    const unified = mergeAndDeduplicateTimelines(
                      [],
                      [],
                      mastoOrigin,
                      pixelOrigin,
                      articles,
                      []
                    );
                    acceptIntoBucket('writefreely', unified.slice(0, targetCount));
                    if (filteredBuckets.writefreely.length > targetCount) {
                      filteredBuckets.writefreely = filteredBuckets.writefreely.slice(0, targetCount);
                    }
                    if (rawCount === 0) {
                      cursors.writefreelyExhausted = true;
                      break;
                    }
                  } catch {
                    // Do not permanently exhaust WriteFreely on a single transient timeout
                    break;
                  }
                }
              } finally {
                cleanup();
              }
            })()
          );
        }

        await Promise.allSettled(tasks);
      } else {
        // SEGUINDO: strictly followed accounts across all connected networks (including single-network Mastodon!),
        // applying staggered cycle temporalities (Levels 1/2/3), automatic multi-page max_id backfill when short,
        // and multi-level reply context trees.
        await ensureFollowingSet(rt, signal);
        if (signal.aborted) return { added: [], anyCursorStillOpen: false };

        const depthSig = buildFollowingCacheSignature(sessions);
        const tasks: Promise<void>[] = [];
        const isSingleNetworkFollowing = Boolean(sessions.mastodon) && !sessions.writefreely;

        // 1) Mastodon Home timeline + rotating sample of followed accounts' replies on third-party posts
        if (sessions.mastodon && !cursors.mastodonExhausted) {
          const ms = sessions.mastodon;
          tasks.push(
            (async () => {
              const targetCount = isSingleNetworkFollowing ? 18 : 12;
              const homeMaxPages = isSingleNetworkFollowing ? 6 : 5;
              cursors.mastodonRecentDone = true;

              // Lightweight rotating query of followed accounts (`exclude_replies=false&limit=5`)
              // to surface recent replies by followed accounts on third-party posts & comments.
              if (rt.mastodonFollowingIds.length > 0) {
                const { signal: replySignal, cleanup: cleanupReplies } = createScopedTimeoutSignal(
                  signal,
                  5000
                );
                try {
                  const totalIds = rt.mastodonFollowingIds.length;
                  const sampleSize = Math.min(5, totalIds);
                  const startIdx = cursors.mastodonFollowedReplyOffset % totalIds;
                  const sampledIds: string[] = [];
                  for (let i = 0; i < sampleSize; i += 1) {
                    sampledIds.push(rt.mastodonFollowingIds[(startIdx + i) % totalIds]);
                  }
                  cursors.mastodonFollowedReplyOffset = (startIdx + sampleSize) % totalIds;

                  const settledReplies = await Promise.allSettled(
                    sampledIds.map((accId) =>
                      fetchMastodonAccountRecentReplies(ms, accId, 5, replySignal)
                    )
                  );
                  const replyStatuses: MastodonStatus[] = [];
                  for (const res of settledReplies) {
                    if (res.status !== 'fulfilled') continue;
                    for (const st of res.value) {
                      if (!st.reblog && st.in_reply_to_id) {
                        replyStatuses.push(st);
                      }
                    }
                  }
                  if (replyStatuses.length > 0) {
                    replyStatuses.sort((a, b) => {
                      const aThird = a.in_reply_to_account_id !== a.account.id ? 1 : 0;
                      const bThird = b.in_reply_to_account_id !== b.account.id ? 1 : 0;
                      if (bThird !== aThird) return bThird - aThird;
                      return (
                        (new Date(b.created_at).getTime() || 0) -
                        (new Date(a.created_at).getTime() || 0)
                      );
                    });
                    const unifiedReplies = mergeAndDeduplicateTimelines(
                      replyStatuses.slice(0, 6),
                      [],
                      ms.instanceOrigin
                    ).filter((post) =>
                      isPostAllowedInFollowing(post, rt.followingSet, rt.followingLoaded)
                    );
                    const repliesWithParents = await attachReplyParents(unifiedReplies, signal);
                    acceptIntoBucket('mastodon', repliesWithParents.slice(0, 3));
                  }
                } catch {
                  // Non-blocking: home timeline still proceeds
                } finally {
                  cleanupReplies();
                }
              }

              const homeBoostFallback: UnifiedMuralPost[] = [];
              let homePagesFetched = 0;
              let didSyntheticFallback = false;

              for (let page = 0; page < homeMaxPages; page += 1) {
                if (signal.aborted || filteredBuckets.mastodon.length >= targetCount) break;
                const { signal: pageSignal, cleanup: cleanupPage } = createScopedTimeoutSignal(
                  signal,
                  5000
                );
                try {
                  const prevMaxId = cursors.mastodonMaxId;
                  const wasSynthetic = Boolean(cursors.mastodonUsedSyntheticMaxId);
                  let raw = await fetchHomeTimeline(ms, 40, prevMaxId, 5000, pageSignal);

                  // If staggered synthetic snowflake max_id (~7d / ~21d) returned empty on Mastodon's home timeline,
                  // fall back cleanly to recent home timeline WITHOUT marking exhausted (even if sampled replies already exist!).
                  if (raw.length === 0 && prevMaxId && wasSynthetic && !didSyntheticFallback) {
                    didSyntheticFallback = true;
                    clearFollowingDepthCursor(depthSig);
                    cursors.mastodonMaxId = undefined;
                    cursors.mastodonUsedSyntheticMaxId = false;
                    raw = await fetchHomeTimeline(ms, 40, undefined, 5000, pageSignal);

                    // Preserve staggered temporal depth for Temporality 2/3 by stepping 1 real max_id page deeper if available
                    if (raw.length >= 20 && plan.temporalities.mastodon >= 2 && !pageSignal.aborted) {
                      const stepMaxId = raw[raw.length - 1]?.id;
                      if (stepMaxId) {
                        const deeper = await fetchHomeTimeline(
                          ms,
                          40,
                          stepMaxId,
                          5000,
                          pageSignal
                        ).catch(() => []);
                        if (deeper.length > 0) {
                          raw = deeper;
                        }
                      }
                    }
                  }

                  if (raw.length === 0) {
                    if (homePagesFetched > 0 || !prevMaxId) {
                      cursors.mastodonExhausted = true;
                    }
                    break;
                  }

                  homePagesFetched += 1;
                  cursors.mastodonUsedSyntheticMaxId = false;
                  const lastId = raw[raw.length - 1]?.id;
                  if (lastId && lastId !== prevMaxId) {
                    cursors.mastodonMaxId = lastId;
                  } else {
                    cursors.mastodonExhausted = true;
                  }

                  const allUnified = mergeAndDeduplicateTimelines(
                    raw,
                    [],
                    ms.instanceOrigin
                  );
                  const strictlyAllowed: UnifiedMuralPost[] = [];
                  for (const post of allUnified) {
                    if (isPostAllowedInFollowing(post, rt.followingSet, rt.followingLoaded)) {
                      strictlyAllowed.push(post);
                    } else if (post.status.reblog && homeBoostFallback.length < 24) {
                      // Keep home-timeline boosts by followed accounts as fallback if original posts are scarce
                      homeBoostFallback.push(post);
                    }
                  }

                  const withParents = await attachReplyParents(strictlyAllowed, signal);
                  acceptIntoBucket('mastodon', withParents);

                  if (cursors.mastodonExhausted) break;
                } catch (err) {
                  if (!signal.aborted && !pageSignal.aborted && filteredBuckets.mastodon.length === 0) {
                    primaryError = err instanceof Error ? err.message : undefined;
                  }
                  break;
                } finally {
                  cleanupPage();
                }
              }

              // Guarantee a healthy single-network Seguindo batch if user's followed accounts mostly boost
              if (filteredBuckets.mastodon.length < 15 && homeBoostFallback.length > 0 && !signal.aborted) {
                acceptIntoBucket(
                  'mastodon',
                  homeBoostFallback.slice(0, Math.max(0, 15 - filteredBuckets.mastodon.length))
                );
              }
            })()
          );
        } else {
          cursors.mastodonExhausted = true;
        }

        cursors.pixelfedExhausted = true;
        cursors.peertubeExhausted = true;

        // 2) WriteFreely own articles (staggered slice by temporality level)
        if (sessions.writefreely && !cursors.writefreelyExhausted) {
          const wfs = sessions.writefreely;
          tasks.push(
            (async () => {
              try {
                cursors.writefreelyExhausted = true;
                const own = await fetchWriteFreelyPosts(wfs, 4500);
                const ordered =
                  plan.temporalities.writefreely === 1
                    ? own
                    : plan.temporalities.writefreely === 2 && own.length > 2
                      ? [...own.slice(2), ...own.slice(0, 2)]
                      : plan.temporalities.writefreely === 3 && own.length > 4
                        ? [...own.slice(4), ...own.slice(0, 4)]
                        : own;
                const unified = mergeAndDeduplicateTimelines(
                  [],
                  [],
                  mastoOrigin,
                  pixelOrigin,
                  ordered,
                  []
                ).filter((post) =>
                  isPostAllowedInFollowing(post, rt.followingSet, rt.followingLoaded)
                );
                acceptIntoBucket('writefreely', unified);
              } catch {
                // Non-blocking
              }
            })()
          );
        } else {
          cursors.writefreelyExhausted = true;
        }

        await Promise.allSettled(tasks);

        // Persist depth cursors for Seguindo
        if (!signal.aborted) {
          if (cursors.mastodonExhausted) {
            clearFollowingDepthCursor(depthSig);
          } else {
            saveFollowingDepthCursor(depthSig, {
              mastodonMaxId: cursors.mastodonMaxId,
              peertubeStart: cursors.peertubeExhausted ? 0 : cursors.peertubeStart,
              pixelfedFollowedOffset: cursors.pixelfedExhausted ? 0 : cursors.pixelfedFollowedOffset,
            });
          }
        }
      }

      if (signal.aborted) return { added: [], anyCursorStillOpen: false };

      // Language filter with priority + fallback (Explorar & Seguindo):
      // Matching-language items are always prioritized first; if a network yielded few or zero
      // language-matching items after advancing pages, complete its share from fallback items
      // (tagging `isLangFallback: true` so localStorage cache restoration preserves them cleanly).
      if (langFilter !== 'all') {
        const minTargets: Record<MuralNetworkKey, number> = {
          mastodon:
            tab === 'following' && !sessions.writefreely
              ? 15
              : tab === 'general'
                ? 6
                : 4,
          pixelfed: 0,
          writefreely: tab === 'general' ? 1 : 2,
          peertube: 0,
        };
        for (const net of ['mastodon', 'writefreely'] as MuralNetworkKey[]) {
          const have = filteredBuckets[net].length + rt.pendingBuckets[net].length;
          const needed = Math.max(0, minTargets[net] - have);
          if (needed === 0 || languageFallbackBuckets[net].length === 0) continue;
          let promoted = 0;
          for (const fallbackPost of languageFallbackBuckets[net]) {
            if (promoted >= needed) break;
            if (hasSeenPost(rt.seenKeys, fallbackPost)) continue;
            const taggedPost: UnifiedMuralPost = { ...fallbackPost, isLangFallback: true };
            markPostSeen(rt.seenKeys, taggedPost);
            fallbackLangKeysRef.current.add(taggedPost.dedupeKey);
            filteredBuckets[net].push(taggedPost);
            promoted += 1;
          }
        }
      }

      // Combine carry-over pending buckets with newly fetched buckets and enforce strict 5:1 cadence
      const combinedBuckets: Record<MuralNetworkKey, UnifiedMuralPost[]> = {
        mastodon: [...rt.pendingBuckets.mastodon, ...filteredBuckets.mastodon],
        pixelfed: [...rt.pendingBuckets.pixelfed, ...filteredBuckets.pixelfed],
        peertube: [...rt.pendingBuckets.peertube, ...filteredBuckets.peertube],
        writefreely: [...rt.pendingBuckets.writefreely, ...filteredBuckets.writefreely],
      };

      const {
        items: composed,
        remaining,
        postsSinceLastVideo,
        blocksSinceLastArticle,
      } = composeMuralBlocks5to1(combinedBuckets, {
        postsSinceLastVideo: rt.postsSinceLastVideo,
        isExplore: tab === 'general',
        blocksSinceLastArticle: rt.blocksSinceLastArticle,
      });
      rt.pendingBuckets = remaining;
      rt.postsSinceLastVideo = postsSinceLastVideo;
      rt.blocksSinceLastArticle = blocksSinceLastArticle;

      const hasRenderablePending =
        remaining.mastodon.length > 0 ||
        remaining.pixelfed.length > 0 ||
        remaining.writefreely.length > 0 ||
        (remaining.peertube.length > 0 && postsSinceLastVideo >= 5);

      const staticCursorsOpen =
        !cursors.mastodonExhausted ||
        !cursors.pixelfedExhausted ||
        !cursors.writefreelyExhausted;

      const anyCursorStillOpen =
        staticCursorsOpen ||
        hasRenderablePending ||
        (!cursors.peertubeExhausted && postsSinceLastVideo >= 5);

      return { added: composed, anyCursorStillOpen, hadError: primaryError };
    },
    [sessions, ensureFollowingSet, attachReplyParents]
  );

  // Start a fresh load for a specific tab using stale-while-revalidate:
  // If cached posts exist for this tab, keep them visible immediately (zero blank screen) while
  // fetching fresh posts in the background; offer a "Novas postagens" pill if the user scrolled down.
  const loadFreshTabFeed = useCallback(
    async (
      tab: MuralScope,
      options?: {
        advanceCycle?: boolean;
        langOverride?: string;
        forceReplace?: boolean;
        clearBeforeFetch?: boolean;
      }
    ) => {
      if (tab === 'following' && !hasAnyFediverseAccount) {
        setItemsByTab((prev) => ({ ...prev, following: [] }));
        setPendingFreshByTab((prev) => ({ ...prev, following: null }));
        setLoadingByTab((prev) => ({ ...prev, following: false }));
        setRevalidatingByTab((prev) => ({ ...prev, following: false }));
        setHasMoreByTab((prev) => ({ ...prev, following: false }));
        return;
      }

      abortRef.current[tab]?.abort();
      const controller = new AbortController();
      abortRef.current[tab] = controller;
      const { signal } = controller;
      const reqId = ++requestSeqRef.current[tab];

      const lang = options?.langOverride ?? contentLangRef.current;
      const cycle = options?.advanceCycle !== false ? advanceFeedCycle() : getFeedCycle();

      const freshRt = createFreshRuntime(tab, cycle, lang);
      if (tab === 'following' && cycle === 1) {
        clearFollowingDepthCursor(buildFollowingCacheSignature(sessions));
      }

      freshRt.initialized = true;
      runtimesRef.current[tab] = freshRt;
      loadingMoreLockRef.current[tab] = true;

      // Hydrate from localStorage cache immediately if current tab has no rendered posts yet
      let existingVisible = itemsByTabRef.current[tab];
      if (!options?.clearBeforeFetch && existingVisible.length === 0) {
        const cached = loadCachedMuralTab(tab, sessions, lang);
        if (cached && cached.items.length > 0) {
          existingVisible = cached.items;
          setItemsByTab((prev) => ({ ...prev, [tab]: cached.items }));
        }
      }

      const hasVisibleStale = !options?.clearBeforeFetch && existingVisible.length > 0;

      if (options?.clearBeforeFetch) {
        setItemsByTab((prev) => ({ ...prev, [tab]: [] }));
      }
      setPendingFreshByTab((prev) => ({ ...prev, [tab]: null }));
      setErrorByTab((prev) => ({ ...prev, [tab]: null }));
      setLoadingByTab((prev) => ({ ...prev, [tab]: !hasVisibleStale }));
      setRevalidatingByTab((prev) => ({ ...prev, [tab]: hasVisibleStale }));
      setHasMoreByTab((prev) => ({ ...prev, [tab]: true }));

      try {
        let accumulated: UnifiedMuralPost[] = [];
        let stillOpen = true;
        let lastErr: string | undefined;

        const targetInitialCount = 15;
        const maxOuterPasses = 4;
        for (let pass = 0; pass < maxOuterPasses; pass += 1) {
          if (signal.aborted || requestSeqRef.current[tab] !== reqId) return;
          const res = await fetchOneFeedBatch(tab, freshRt, lang, signal);
          if (signal.aborted || requestSeqRef.current[tab] !== reqId) return;
          if (res.hadError) lastErr = res.hadError;
          if (res.added.length > 0) {
            accumulated = [...accumulated, ...res.added];
          }
          stillOpen = res.anyCursorStillOpen;
          if (accumulated.length >= targetInitialCount || !stillOpen) break;
        }

        if (signal.aborted || requestSeqRef.current[tab] !== reqId) return;

        if (accumulated.length > 0) {
          saveCachedMuralTab(tab, sessions, lang, accumulated);

          const currentRendered = itemsByTabRef.current[tab];
          const isUserScrolledDown =
            activeTabRef.current === tab && (feedScrollRef.current?.scrollTop ?? 0) >= 120;
          const topChanged =
            currentRendered.length > 0 &&
            accumulated[0]?.dedupeKey !== currentRendered[0]?.dedupeKey;

          if (hasVisibleStale && !options?.forceReplace && isUserScrolledDown && topChanged) {
            // Preserve reading position and let user smoothly jump to fresh posts via the discreet top pill
            setPendingFreshByTab((prev) => ({ ...prev, [tab]: accumulated }));
          } else {
            setItemsByTab((prev) => ({ ...prev, [tab]: accumulated }));
            setPendingFreshByTab((prev) => ({ ...prev, [tab]: null }));
          }
          setHasMoreByTab((prev) => ({ ...prev, [tab]: stillOpen }));
        } else if (!hasVisibleStale) {
          setItemsByTab((prev) => ({ ...prev, [tab]: [] }));
          setHasMoreByTab((prev) => ({ ...prev, [tab]: stillOpen }));
          if (lastErr) {
            setErrorByTab((prev) => ({ ...prev, [tab]: lastErr || null }));
          }
        } else {
          // Keep cached stale posts visible if background revalidation returned empty
          setHasMoreByTab((prev) => ({ ...prev, [tab]: stillOpen }));
        }
      } finally {
        if (requestSeqRef.current[tab] === reqId) {
          setLoadingByTab((prev) => ({ ...prev, [tab]: false }));
          setRevalidatingByTab((prev) => ({ ...prev, [tab]: false }));
          loadingMoreLockRef.current[tab] = false;
        }
      }
    },
    [hasAnyFediverseAccount, sessions, fetchOneFeedBatch]
  );

  // Append-only Load More (never reorders already-rendered items!)
  const loadMoreForTab = useCallback(
    async (tab: MuralScope) => {
      if (loadingMoreLockRef.current[tab]) return;
      const rt = runtimesRef.current[tab];
      if (!rt.initialized) return;

      const hasPending =
        rt.pendingBuckets.mastodon.length > 0 ||
        rt.pendingBuckets.pixelfed.length > 0 ||
        rt.pendingBuckets.writefreely.length > 0 ||
        (rt.pendingBuckets.peertube.length > 0 && rt.postsSinceLastVideo >= 5);

      const anyOpen =
        !rt.cursors.mastodonExhausted ||
        !rt.cursors.pixelfedExhausted ||
        !rt.cursors.writefreelyExhausted ||
        (!rt.cursors.peertubeExhausted && rt.postsSinceLastVideo >= 5) ||
        hasPending;
      if (!anyOpen) {
        setHasMoreByTab((prev) => ({ ...prev, [tab]: false }));
        return;
      }

      loadingMoreLockRef.current[tab] = true;
      setLoadingMoreByTab((prev) => ({ ...prev, [tab]: true }));
      const reqId = requestSeqRef.current[tab];
      const signal = abortRef.current[tab]?.signal || new AbortController().signal;
      const lang = contentLangRef.current;

      try {
        let appended: UnifiedMuralPost[] = [];
        let stillOpen = true;
        const maxOuterPasses = 3;

        for (let pass = 0; pass < maxOuterPasses; pass += 1) {
          if (signal.aborted || requestSeqRef.current[tab] !== reqId) return;
          const res = await fetchOneFeedBatch(tab, rt, lang, signal);
          if (signal.aborted || requestSeqRef.current[tab] !== reqId) return;
          if (res.added.length > 0) {
            appended = [...appended, ...res.added];
          }
          stillOpen = res.anyCursorStillOpen;
          if (appended.length >= 10 || !stillOpen) break;
        }

        if (signal.aborted || requestSeqRef.current[tab] !== reqId) return;
        if (appended.length > 0) {
          setItemsByTab((prev) => {
            const existingKeys = new Set(prev[tab].map((item) => item.dedupeKey));
            const uniqueNew = appended.filter((item) => !existingKeys.has(item.dedupeKey));
            const nextList = [...prev[tab], ...uniqueNew];
            saveCachedMuralTab(tab, sessions, lang, nextList);
            return {
              ...prev,
              [tab]: nextList,
            };
          });
        }
        setHasMoreByTab((prev) => ({ ...prev, [tab]: stillOpen }));
      } finally {
        if (requestSeqRef.current[tab] === reqId) {
          setLoadingMoreByTab((prev) => ({ ...prev, [tab]: false }));
          loadingMoreLockRef.current[tab] = false;
        }
      }
    },
    [fetchOneFeedBatch, sessions]
  );

  // Trigger initial load when activeTab is first visited or when contentLang / sessions change
  const sessionsSig = useMemo(() => buildFollowingCacheSignature(sessions), [sessions]);

  useEffect(() => {
    const rt = runtimesRef.current[activeTab];
    if (!rt.initialized || rt.lang !== contentLang) {
      void loadFreshTabFeed(activeTab, { advanceCycle: true, langOverride: contentLang });
    }
  }, [activeTab, contentLang, loadFreshTabFeed]);

  // Reload Seguindo automatically if sessions connect/disconnect while open
  const prevSessionsSigRef = useRef(sessionsSig);
  useEffect(() => {
    if (prevSessionsSigRef.current === sessionsSig) return;
    prevSessionsSigRef.current = sessionsSig;
    runtimesRef.current.following.initialized = false;
    if (activeTabRef.current === 'following' && hasAnyFediverseAccount) {
      void loadFreshTabFeed('following', {
        advanceCycle: false,
        langOverride: contentLangRef.current,
        forceReplace: true,
      });
    }
  }, [sessionsSig, hasAnyFediverseAccount, loadFreshTabFeed]);

  useEffect(() => {
    return () => {
      abortRef.current.following?.abort();
      abortRef.current.general?.abort();
    };
  }, []);

  // IntersectionObserver for smooth append-only infinite scroll
  const activePosts = itemsByTab[activeTab];
  const activePendingFresh = pendingFreshByTab[activeTab];
  const activeRevalidating = revalidatingByTab[activeTab];
  const activeLoading = loadingByTab[activeTab];
  const activeLoadingMore = loadingMoreByTab[activeTab];
  const activeHasMore = hasMoreByTab[activeTab];
  const activeError = errorByTab[activeTab];

  const handleApplyPendingFresh = (tab: MuralScope) => {
    const fresh = pendingFreshByTab[tab];
    if (!fresh || fresh.length === 0) return;
    setItemsByTab((prev) => ({ ...prev, [tab]: fresh }));
    setPendingFreshByTab((prev) => ({ ...prev, [tab]: null }));
    feedScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  useEffect(() => {
    const sentinel = sentinelRef.current;
    const scroller = feedScrollRef.current;
    if (!sentinel || !scroller) return;
    if (activeLoading || activeLoadingMore || !activeHasMore || activePosts.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          void loadMoreForTab(activeTab);
        }
      },
      { root: scroller, rootMargin: '320px 0px' }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [activeTab, activeLoading, activeLoadingMore, activeHasMore, activePosts.length, loadMoreForTab]);

  // Filter live by muted users + priority language (preserving per-network fallback posts & cached items)
  const visiblePosts = useMemo(() => {
    return activePosts.filter(
      (p) =>
        !isAccountMuted(mutedUsers, p.displayStatus.account, p.instanceOrigin) &&
        (Boolean(p.isLangFallback) ||
          fallbackLangKeysRef.current.has(p.dedupeKey) ||
          matchesStrictContentLanguage(p, contentLang))
    );
  }, [activePosts, mutedUsers, contentLang]);

  const handleSelectContentLang = (code: string) => {
    setContentLang(code);
    saveMuralContentLang(code);
    fallbackLangKeysRef.current.clear();
    // Invalidate both tabs so switching tabs later also respects the new language preference
    runtimesRef.current.following.initialized = false;
    runtimesRef.current.general.initialized = false;
    const cachedForNewLang = loadCachedMuralTab(activeTab, sessions, code);
    if (cachedForNewLang && cachedForNewLang.items.length > 0) {
      setItemsByTab((prev) => ({ ...prev, [activeTab]: cachedForNewLang.items }));
      void loadFreshTabFeed(activeTab, {
        advanceCycle: false,
        langOverride: code,
        forceReplace: true,
      });
    } else {
      void loadFreshTabFeed(activeTab, {
        advanceCycle: false,
        langOverride: code,
        forceReplace: true,
        clearBeforeFetch: true,
      });
    }
  };

  const handleSwitchTab = (nextTab: MuralScope) => {
    if (nextTab === 'following' && !hasAnyFediverseAccount) {
      setAuthPrompt({
        title: 'Conecte sua conta',
        message: 'Conecte uma conta do Fediverso para ver as publicações de quem você segue.',
      });
      return;
    }
    if (nextTab === activeTab) {
      // Tapping the active tab triggers a manual refresh and advances feedCycle (1 -> 2 -> 3 -> 4 -> 5 -> 1)
      feedScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      if (!loadingByTab[activeTab] && !revalidatingByTab[activeTab]) {
        void loadFreshTabFeed(activeTab, {
          advanceCycle: true,
          langOverride: contentLangRef.current,
          forceReplace: true,
        });
      }
      return;
    }
    // Hydrate cached items immediately on tab switch (zero blank screen)
    if (itemsByTabRef.current[nextTab].length === 0) {
      const cached = loadCachedMuralTab(nextTab, sessions, contentLangRef.current);
      if (cached && cached.items.length > 0) {
        setItemsByTab((prev) => ({ ...prev, [nextTab]: cached.items }));
        setLoadingByTab((prev) => ({ ...prev, [nextTab]: false }));
      }
    }
    setActiveTab(nextTab);
    feedScrollRef.current?.scrollTo({ top: 0 });
  };

  const requireNetworkSession = (
    source: UnifiedMuralPost['source']
  ): boolean => {
    if (source === 'mastodon') {
      if (sessions.mastodon) return true;
      setAuthPrompt({
        title: 'Conectar Mastodon',
        message: 'Conecte sua conta do Mastodon para curtir, comentar, impulsionar ou salvar esta publicação.',
        provider: 'mastodon',
      });
      return false;
    }
    if (source === 'writefreely') {
      if (sessions.writefreely) return true;
      setAuthPrompt({
        title: 'Conectar WriteFreely',
        message: 'Conecte sua conta do WriteFreely para salvar e interagir com este artigo.',
        provider: 'writefreely',
      });
      return false;
    }
    return false;
  };

  const getSessionForPost = (post: UnifiedMuralPost) => {
    if (post.source === 'mastodon') return sessions.mastodon || null;
    return null;
  };

  const handlePostEdited = (updated: MastodonStatus) => {
    updateTabItems(activeTab, (prev) =>
      prev.map((p) =>
        p.displayStatus.id === updated.id
          ? { ...p, displayStatus: { ...p.displayStatus, ...updated } }
          : p
      )
    );
  };

  const handlePostDeleted = (statusId: string) => {
    updateTabItems(activeTab, (prev) =>
      prev.filter((p) => p.displayStatus.id !== statusId && p.status.id !== statusId)
    );
  };

  const handleAccountMuted = (accountId: string) => {
    const filterFn = (prev: UnifiedMuralPost[]) =>
      prev.filter(
        (p) =>
          p.displayStatus.account.id !== accountId &&
          p.displayStatus.account.acct !== accountId &&
          !isAccountMuted(mutedUsersRef.current, p.displayStatus.account, p.instanceOrigin)
      );
    setItemsByTab((prev) => ({
      following: filterFn(prev.following),
      general: filterFn(prev.general),
    }));
  };

  const handleCommentClick = (post: UnifiedMuralPost) => {
    if (post.source !== 'mastodon') return;
    if (!requireNetworkSession('mastodon')) return;
    onOpenPostDetail?.(post.displayStatus, post.instanceOrigin);
  };

  const handleQuoteRepost = (post: UnifiedMuralPost) => {
    if (post.source !== 'mastodon') return;
    if (!requireNetworkSession('mastodon')) return;
    const excerpt = htmlToPlainText(post.displayStatus.content).replace(/\s+/g, ' ').trim().slice(0, 140);
    const authorHandle = post.displayStatus.account.acct || post.displayStatus.account.username;
    const postUrl = post.displayStatus.url || post.displayStatus.uri || '';
    const quoteBlock = [
      excerpt ? `"${excerpt}" — @${authorHandle}` : `Via @${authorHandle}`,
      postUrl,
    ]
      .filter(Boolean)
      .join('\n');
    setPublishInitialTab('note');
    setPublishQuoteText(`\n\n${quoteBlock}`);
    setPublishOpen(true);
  };

  const handleToggleLike = async (post: UnifiedMuralPost, forceLike = false) => {
    if (post.source !== 'mastodon') return;
    if (!requireNetworkSession('mastodon')) return;

    const currentlyLiked = Boolean(post.displayStatus.favourited);
    if (forceLike && currentlyLiked) return;

    const tab = activeTab;
    updateTabItems(tab, (prev) =>
      prev.map((p) =>
        p.dedupeKey === post.dedupeKey
          ? {
              ...p,
              displayStatus: {
                ...p.displayStatus,
                favourited: !currentlyLiked,
                favourites_count: Math.max(
                  0,
                  p.displayStatus.favourites_count + (currentlyLiked ? -1 : 1)
                ),
              },
            }
          : p
      )
    );

    try {
      const msSession = sessions.mastodon;
      if (!msSession) return;
      await toggleStatusFavourite(msSession, post.displayStatus.id, currentlyLiked);
    } catch (err) {
      updateTabItems(tab, (prev) =>
        prev.map((p) =>
          p.dedupeKey === post.dedupeKey
            ? {
                ...p,
                displayStatus: {
                  ...p.displayStatus,
                  favourited: currentlyLiked,
                  favourites_count: Math.max(
                    0,
                    p.displayStatus.favourites_count + (currentlyLiked ? 1 : -1)
                  ),
                },
              }
            : p
        )
      );
      onShowToast(err instanceof Error ? err.message : 'Erro.');
    }
  };

  const handleToggleBoost = async (post: UnifiedMuralPost) => {
    if (post.source !== 'mastodon') return;
    if (!requireNetworkSession('mastodon')) return;

    const currentlyBoosted = Boolean(post.displayStatus.reblogged);
    const tab = activeTab;

    updateTabItems(tab, (prev) =>
      prev.map((p) =>
        p.dedupeKey === post.dedupeKey
          ? {
              ...p,
              displayStatus: {
                ...p.displayStatus,
                reblogged: !currentlyBoosted,
                reblogs_count: Math.max(
                  0,
                  p.displayStatus.reblogs_count + (currentlyBoosted ? -1 : 1)
                ),
              },
            }
          : p
      )
    );

    try {
      const msSession = sessions.mastodon;
      if (!msSession) return;
      await toggleStatusReblog(msSession, post.displayStatus.id, currentlyBoosted);
    } catch (err) {
      updateTabItems(tab, (prev) =>
        prev.map((p) =>
          p.dedupeKey === post.dedupeKey
            ? {
                ...p,
                displayStatus: {
                  ...p.displayStatus,
                  reblogged: currentlyBoosted,
                  reblogs_count: Math.max(
                    0,
                    p.displayStatus.reblogs_count + (currentlyBoosted ? 1 : -1)
                  ),
                },
              }
            : p
        )
      );
      onShowToast(err instanceof Error ? err.message : 'Erro.');
    }
  };

  const handleToggleBookmark = async (post: UnifiedMuralPost) => {
    if (!requireNetworkSession(post.source)) return;

    if (post.source === 'writefreely') {
      const currentlySaved = Boolean(post.displayStatus.bookmarked);
      const nextSaved = !currentlySaved;
      if (nextSaved) wfSavedKeysRef.current.add(post.dedupeKey);
      else wfSavedKeysRef.current.delete(post.dedupeKey);
      saveSavedWriteFreelyKeys(wfSavedKeysRef.current);
      updateTabItems(activeTab, (prev) =>
        prev.map((p) =>
          p.dedupeKey === post.dedupeKey
            ? { ...p, displayStatus: { ...p.displayStatus, bookmarked: nextSaved } }
            : p
        )
      );
      onShowToast(nextSaved ? `${t.saved} ✓` : `${t.save} ✕`);
      return;
    }

    if (post.source !== 'mastodon') return;

    const currentlySaved = Boolean(post.displayStatus.bookmarked);
    const tab = activeTab;

    updateTabItems(tab, (prev) =>
      prev.map((p) =>
        p.dedupeKey === post.dedupeKey
          ? {
              ...p,
              displayStatus: {
                ...p.displayStatus,
                bookmarked: !currentlySaved,
              },
            }
          : p
      )
    );

    try {
      const msSession = sessions.mastodon;
      if (!msSession) return;
      await toggleStatusBookmark(msSession, post.displayStatus.id, currentlySaved);
      onShowToast(currentlySaved ? `${t.save} ✕` : `${t.saved} ✓`);
    } catch (err) {
      updateTabItems(tab, (prev) =>
        prev.map((p) =>
          p.dedupeKey === post.dedupeKey
            ? {
                ...p,
                displayStatus: {
                  ...p.displayStatus,
                  bookmarked: currentlySaved,
                },
              }
            : p
        )
      );
      onShowToast(err instanceof Error ? err.message : 'Erro.');
    }
  };

  const handleExternalShare = async (post: UnifiedMuralPost) => {
    const shareUrl = post.articleUrl || post.displayStatus.url || post.displayStatus.uri || '';
    const title = post.articleTitle || post.displayStatus.account.display_name;
    const text =
      post.articleExcerpt || htmlToPlainText(post.displayStatus.content).slice(0, 180) || title;
    const author = post.displayStatus.account.acct || post.displayStatus.account.username;

    const outcome = await shareExternally({ title, text, author, url: shareUrl });
    if (outcome === 'copied') {
      onShowToast(getShareCopiedToast());
    } else if (outcome === 'failed') {
      onShowToast('Erro ao compartilhar.');
    }
  };

  const handlePublishedPrepend = (createdPosts: UnifiedMuralPost[]) => {
    if (createdPosts.length === 0) return;
    const rt = runtimesRef.current[activeTab];
    const fresh: UnifiedMuralPost[] = [];
    for (const item of createdPosts) {
      if (!hasSeenPost(rt.seenKeys, item)) {
        markPostSeen(rt.seenKeys, item);
        fresh.push(item);
      }
    }
    if (fresh.length > 0) {
      updateTabItems(activeTab, (prev) => [...fresh, ...prev]);
      feedScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleNotePublished = (status: MastodonStatus) => {
    if (!sessions.mastodon) return;
    const ms = sessions.mastodon;
    const unified = mergeAndDeduplicateTimelines([status], [], ms.instanceOrigin);
    handlePublishedPrepend(unified);

    const hasLink = /https?:\/\//i.test(status.content || '');
    if (hasLink && !status.card) {
      const refreshCard = async (delayMs: number): Promise<boolean> => {
        await new Promise((r) => window.setTimeout(r, delayMs));
        const hydrated = await fetchSingleStatus(ms, status.id, ms.instanceOrigin, undefined, true);
        if (hydrated?.card) {
          setItemsByTab((prev) => ({
            following: prev.following.map((p) =>
              p.displayStatus.id === hydrated.id
                ? { ...p, displayStatus: { ...p.displayStatus, ...hydrated } }
                : p
            ),
            general: prev.general.map((p) =>
              p.displayStatus.id === hydrated.id
                ? { ...p, displayStatus: { ...p.displayStatus, ...hydrated } }
                : p
            ),
          }));
          return true;
        }
        return false;
      };
      void refreshCard(2200).then((ok) => {
        if (!ok) void refreshCard(3500);
      });
    }
  };

  const handleArticlePublished = (article: WriteFreelyArticle) => {
    const mastoOrigin = sessions.mastodon?.instanceOrigin || 'https://mastodon.social';
    const unified = mergeAndDeduplicateTimelines([], [], mastoOrigin, undefined, [article]);
    handlePublishedPrepend(unified);
  };

  const loggedInAvatarKey = sessions.mastodon?.account.avatar || '';
  const loggedInDisplayName =
    sessions.mastodon?.account.display_name ||
    sessions.mastodon?.account.username ||
    sessions.writefreely?.account.displayName ||
    sessions.writefreely?.account.username ||
    'Perfil';

  // Independent Pull-to-Refresh for the active tab (advances feedCycle, clears ONLY active tab)
  const PULL_THRESHOLD = 52;

  const handleFeedTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (activeLoading || pullRefreshing) return;
    const scroller = feedScrollRef.current;
    if (!scroller || scroller.scrollTop > 0) {
      pullStartYRef.current = null;
      pullStartXRef.current = null;
      return;
    }
    const touch = e.touches[0];
    if (!touch) return;
    pullStartYRef.current = touch.clientY;
    pullStartXRef.current = touch.clientX;
  };

  const handleFeedTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (pullStartYRef.current === null || pullStartXRef.current === null) return;
    const scroller = feedScrollRef.current;
    if (!scroller || scroller.scrollTop > 0) {
      pullStartYRef.current = null;
      pullStartXRef.current = null;
      setPullDistance(0);
      return;
    }
    const touch = e.touches[0];
    if (!touch) return;
    const deltaY = touch.clientY - pullStartYRef.current;
    const deltaX = Math.abs(touch.clientX - pullStartXRef.current);
    if (deltaY <= 0 || deltaX > deltaY) {
      if (pullDistance > 0) setPullDistance(0);
      return;
    }
    const damped = Math.min(76, Math.round(deltaY * 0.45));
    setPullDistance(damped);
  };

  const handleFeedTouchEnd = () => {
    const triggered = pullDistance >= PULL_THRESHOLD && !activeLoading && !pullRefreshing;
    pullStartYRef.current = null;
    pullStartXRef.current = null;
    if (triggered) {
      setPullRefreshing(true);
      setPullDistance(44);
      feedScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      void loadFreshTabFeed(activeTab, {
        advanceCycle: true,
        langOverride: contentLangRef.current,
        forceReplace: true,
      }).finally(() => {
        setPullRefreshing(false);
        setPullDistance(0);
      });
    } else {
      setPullDistance(0);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#EEF3F8] dark:bg-[#0C1116] relative">
      {/* Clean Header: ← left | Reference Seguindo/Explorar toggle centered | Bell + clean Gear right */}
      <header className="shrink-0 dora-messenger-header border-b px-3 py-2.5">
        <div className="grid grid-cols-[84px_1fr_84px] items-center gap-1">
          <div className="flex items-center justify-start">
            <button
              type="button"
              onClick={onBack}
              aria-label={t.back}
              className="w-10 h-10 rounded-full hover:bg-black/5 dark:hover:bg-white/10 text-[#1E293B] dark:text-slate-200 flex items-center justify-center shrink-0 active:scale-95 transition-colors"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
          </div>

          <div className="flex items-center justify-center min-w-0">
            <div className="inline-flex items-center p-1 rounded-full bg-[#E5EAF0] dark:bg-[#1A242E]">
              <button
                type="button"
                onClick={() => handleSwitchTab('following')}
                aria-disabled={!hasAnyFediverseAccount}
                className={`px-3.5 py-1.5 rounded-full text-[0.8125rem] whitespace-nowrap inline-flex items-center gap-1 transition-all ${
                  activeTab === 'following' && hasAnyFediverseAccount
                    ? 'bg-white dark:bg-[#273545] text-[#16794A] dark:text-[#34D399] font-bold shadow-xs'
                    : hasAnyFediverseAccount
                      ? 'text-[#475569] dark:text-slate-400 font-semibold hover:text-slate-900 dark:hover:text-slate-200'
                      : 'text-slate-400 dark:text-slate-500 font-semibold opacity-65'
                }`}
              >
                {!hasAnyFediverseAccount && <Lock className="w-3 h-3 shrink-0" />}
                <span>{t.muralScopeFollowing}</span>
              </button>
              <button
                type="button"
                onClick={() => handleSwitchTab('general')}
                className={`px-3.5 py-1.5 rounded-full text-[0.8125rem] whitespace-nowrap transition-all ${
                  activeTab === 'general'
                    ? 'bg-white dark:bg-[#273545] text-[#16794A] dark:text-[#34D399] font-bold shadow-xs'
                    : 'text-[#475569] dark:text-slate-400 font-semibold hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {t.muralScopeGeneral}
              </button>
            </div>
          </div>

          <div className="flex items-center justify-end gap-0.5">
            <button
              type="button"
              onClick={() => {
                if (!sessions.mastodon) {
                  setAuthPrompt({
                    title: 'Conecte sua conta Mastodon',
                    message: 'Conecte sua conta Mastodon para ver suas notificações do Mural.',
                  });
                  return;
                }
                onOpenNotifications?.();
              }}
              aria-label="Notificações"
              className="w-10 h-10 rounded-full hover:bg-black/5 dark:hover:bg-white/10 text-[#1E293B] dark:text-slate-200 flex items-center justify-center shrink-0 relative active:scale-95 transition-colors"
            >
              <Bell className="w-[19px] h-[19px]" strokeWidth={1.95} />
              {hasUnreadNotifications && (
                <span
                  className="absolute top-2 right-2 w-2 h-2 rounded-full bg-rose-500 ring-1 ring-white dark:ring-[#121A22]"
                  aria-label="Notificações não lidas"
                />
              )}
            </button>

            {hasAnyFediverseAccount ? (
              <button
                type="button"
                onClick={onOpenProfile}
                aria-label="Abrir perfil"
                title="Perfil"
                className="w-10 h-10 rounded-full hover:bg-black/5 dark:hover:bg-white/10 flex items-center justify-center shrink-0 active:scale-95 transition-all"
              >
                <span className="rounded-full ring-2 ring-[#16794a]/25 dark:ring-[#34D399]/35">
                  <Avatar
                    avatarKey={loggedInAvatarKey}
                    name={loggedInDisplayName}
                    size={30}
                  />
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onOpenLogin}
                aria-label="Entrar / Conectar conta"
                title="Entrar / Conectar conta"
                className="w-10 h-10 rounded-full bg-[#16794a]/10 hover:bg-[#16794a]/20 dark:bg-[#34D399]/15 dark:hover:bg-[#34D399]/25 text-[#16794a] dark:text-[#34D399] flex items-center justify-center shrink-0 active:scale-95 transition-colors"
              >
                <LogIn className="w-[19px] h-[19px]" strokeWidth={2.1} />
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Floating dark green rounded-square `+` button in bottom-right corner with neutral subtle shadow */}
      <button
        type="button"
        onClick={() => {
          setPublishInitialTab('note');
          setPublishQuoteText(null);
          setPublishOpen(true);
        }}
        aria-label="Criar publicação"
        className="absolute bottom-[calc(20px+env(safe-area-inset-bottom,0px))] right-[20px] z-30 w-[58px] h-[58px] rounded-[18px] bg-[#16794a] hover:bg-[#115E39] text-white shadow-[0_4px_12px_rgba(15,23,42,0.16)] dark:shadow-[0_4px_14px_rgba(0,0,0,0.42)] flex items-center justify-center active:scale-95 transition-all"
      >
        <Plus className="w-7 h-7" strokeWidth={2.5} />
      </button>

      {/* Compact Login / Connect Account Prompt for Logged-out Seguindo or Interactions */}
      {authPrompt && (
        <div
          role="dialog"
          aria-modal="true"
          className="absolute inset-0 z-50 bg-black/45 flex items-center justify-center p-5"
          onClick={() => setAuthPrompt(null)}
        >
          <div
            className="w-full max-w-[320px] bg-white dark:bg-[#151E27] rounded-2xl border border-[#CBD5E1] dark:border-[#24303C] p-5 shadow-2xl space-y-3.5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-1">
              <h2 className="font-display font-extrabold text-[1rem] text-slate-900 dark:text-white">
                {authPrompt.title}
              </h2>
              <p className="text-[0.875rem] text-slate-600 dark:text-slate-300 leading-relaxed">
                {authPrompt.message}
              </p>
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setAuthPrompt(null)}
                className="min-h-[40px] px-3.5 rounded-xl text-[0.8125rem] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                {t.close}
              </button>
              <button
                type="button"
                onClick={() => {
                  const targetProvider = authPrompt.provider || 'mastodon';
                  setAuthPrompt(null);
                  onConnectProvider(targetProvider);
                }}
                className="min-h-[40px] px-4 rounded-xl bg-[#16794a] hover:bg-[#115E39] text-white text-[0.8125rem] font-bold"
              >
                Conectar conta
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Scrollable Feed with independent Pull-to-Refresh & Infinite Scroll */}
      <div
        ref={feedScrollRef}
        onTouchStart={handleFeedTouchStart}
        onTouchMove={handleFeedTouchMove}
        onTouchEnd={handleFeedTouchEnd}
        onTouchCancel={handleFeedTouchEnd}
        className="flex-1 overflow-y-auto overscroll-y-contain pb-[calc(88px+env(safe-area-inset-bottom))]"
      >
        {(pullDistance > 0 || pullRefreshing) && (
          <div
            style={{ height: `${pullRefreshing ? 44 : pullDistance}px` }}
            className="flex items-center justify-center gap-2 overflow-hidden text-[0.75rem] font-semibold text-[#16794a] dark:text-[#34D399] bg-[#EEF3F8] dark:bg-[#0C1116] transition-[height] duration-150"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${
                pullRefreshing
                  ? 'animate-spin'
                  : pullDistance >= PULL_THRESHOLD
                    ? 'rotate-180 transition-transform'
                    : 'transition-transform'
              }`}
            />
            <span>
              {pullRefreshing
                ? 'Atualizando feed...'
                : pullDistance >= PULL_THRESHOLD
                  ? 'Solte para atualizar'
                  : 'Puxe para atualizar'}
            </span>
          </div>
        )}

        {/* Discreet floating "Novas postagens" pill when background revalidation finishes while scrolled down */}
        {activePendingFresh && activePendingFresh.length > 0 && (
          <div className="sticky top-2.5 z-20 flex justify-center pointer-events-none px-4">
            <button
              type="button"
              onClick={() => handleApplyPendingFresh(activeTab)}
              className="pointer-events-auto inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#16794a] hover:bg-[#115E39] text-white text-[0.8125rem] font-semibold shadow-md active:scale-95 transition-all"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Novas postagens</span>
            </button>
          </div>
        )}

        {/* Feed Error */}
        {activeError && (
          <div className="mx-3.5 mt-3 p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 flex items-start gap-2.5 text-rose-800 dark:text-rose-200 text-[0.875rem]">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <p>{activeError}</p>
          </div>
        )}

        {/* Feed Cards */}
        <div className="px-0 py-3 space-y-3">
          {(activeLoading || activeRevalidating) && visiblePosts.length === 0 ? (
            <OrganizingLoader />
          ) : visiblePosts.length === 0 ? (
            <div className="mx-3.5 py-12 px-5 text-center bg-white dark:bg-[#151E27] rounded-2xl border border-[#CBD5E1] dark:border-[#24303C] space-y-2.5">
              <p className="font-display font-bold text-[1rem] text-slate-900 dark:text-white">
                {t.muralEmptyTitle}
              </p>
              <p className="text-[0.875rem] text-slate-600 dark:text-slate-400">
                {contentLang !== 'all' ? t.muralEmptyLangDesc : t.muralEmptyDesc}
              </p>
              <div className="flex items-center justify-center gap-2 pt-1">
                {contentLang !== 'all' && (
                  <button
                    type="button"
                    onClick={() => handleSelectContentLang('all')}
                    className="min-h-[40px] px-4 rounded-xl bg-[#16794a] text-white text-[0.8125rem] font-semibold"
                  >
                    {t.muralClearLangFilter}
                  </button>
                )}
                {activeHasMore && (
                  <button
                    type="button"
                    onClick={() => void loadMoreForTab(activeTab)}
                    disabled={activeLoadingMore}
                    className="min-h-[40px] px-4 rounded-xl bg-[#EEF3F8] dark:bg-[#1E252B] text-slate-800 dark:text-slate-200 text-[0.8125rem] font-semibold"
                  >
                    {activeLoadingMore ? 'Carregando...' : 'Carregar mais'}
                  </button>
                )}
              </div>
            </div>
          ) : (
            <>
              {visiblePosts.map((post) => (
                <MuralFeedCard
                  key={post.dedupeKey}
                  post={post}
                  sessions={sessions}
                  sourceSession={getSessionForPost(post)}
                  isCaptionExpanded={Boolean(expandedCaptions[post.dedupeKey])}
                  onToggleCaptionExpanded={() =>
                    setExpandedCaptions((prev) => ({
                      ...prev,
                      [post.dedupeKey]: !prev[post.dedupeKey],
                    }))
                  }
                  onOpenAccountProfile={onOpenAccountProfile}
                  onOpenPostDetail={onOpenPostDetail}
                  onCommentClick={handleCommentClick}
                  onOpenFullscreen={(images, index) => setFullscreenState({ post, images, index })}
                  onReadArticle={setReadingArticle}
                  onSearchTag={onSearchTag}
                  onToggleLike={(p) => void handleToggleLike(p)}
                  onToggleBoost={(p) => void handleToggleBoost(p)}
                  onQuoteRepost={(p) => handleQuoteRepost(p)}
                  onToggleBookmark={(p) => void handleToggleBookmark(p)}
                  onShare={(p) => void handleExternalShare(p)}
                  onEdited={handlePostEdited}
                  onDeleted={handlePostDeleted}
                  onMutedAccount={handleAccountMuted}
                  onShowToast={onShowToast}
                />
              ))}

              {/* Infinite scroll sentinel + manual "Carregar mais" button */}
              <div ref={sentinelRef} className="pt-2 pb-4 px-4 flex flex-col items-center gap-2">
                {activeLoadingMore ? (
                  <div role="status" aria-label="Carregando" className="py-2 flex items-center justify-center">
                    <span className="w-5 h-5 rounded-full border-2 border-[#16794a]/25 dark:border-[#34D399]/25 border-t-[#16794a] dark:border-t-[#34D399] animate-spin" />
                  </div>
                ) : activeHasMore ? (
                  <button
                    type="button"
                    onClick={() => void loadMoreForTab(activeTab)}
                    className="min-h-[44px] px-5 rounded-xl bg-white dark:bg-[#151E27] border border-[#CBD5E1] dark:border-[#24303C] text-[0.875rem] font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1C2733] active:scale-[0.99] transition-all"
                  >
                    Carregar mais
                  </button>
                ) : (
                  <p className="text-[0.75rem] text-slate-500 dark:text-slate-400 py-2">
                    Você chegou ao fim por enquanto. Puxe para atualizar.
                  </p>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* FULL-SCREEN PUBLICATION COMPOSER (Nota Mastodon & Artigo WriteFreely) */}
      <MuralPublishModal
        open={publishOpen}
        initialTab={publishInitialTab}
        initialQuoteText={publishQuoteText}
        sessions={sessions}
        onClose={() => {
          setPublishOpen(false);
          setPublishQuoteText(null);
        }}
        onInlineMastodonConnected={(session) => {
          onInlineMastodonConnected?.(session);
        }}
        onInlineWriteFreelyConnected={(session) => {
          onInlineWriteFreelyConnected?.(session);
        }}
        onNotePublished={handleNotePublished}
        onArticlePublished={handleArticlePublished}
        onShowToast={onShowToast}
      />

      {/* FULLSCREEN PHOTO LIGHTBOX */}
      {fullscreenState && (
        <PhotoLightbox
          images={fullscreenState.images}
          index={fullscreenState.index}
          onChangeIndex={(nextIdx) =>
            setFullscreenState((prev) => (prev ? { ...prev, index: nextIdx } : null))
          }
          onClose={() => setFullscreenState(null)}
          onSingleTapLike={() => void handleToggleLike(fullscreenState.post, true)}
        />
      )}

      {/* INTERNAL ARTICLE READER MODAL */}
      {readingArticle && (
        <MuralArticleReaderModal
          article={readingArticle}
          onClose={() => setReadingArticle(null)}
        />
      )}
    </div>
  );
}
