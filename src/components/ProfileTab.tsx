import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  RefreshCw,
  Globe,
  FileText,
  Plus,
  LogOut,
  Repeat2,
  MessageCircle,
  Bookmark,
  Loader2,
  AlertCircle,
  Link2,
  Pencil,
  X,
  CheckCircle2,
  Link as LinkIcon,
  UserPlus,
  ChevronDown,
  ChevronUp,
  Paperclip,
  BookOpen,
  Bell,
  ExternalLink,
} from 'lucide-react';
import { stopPostSpeech } from '../services/voiceAiAssistantService';
import { readScreenCache, writeScreenCache } from '../utils/screenCache';
import {
  FediverseOverlayRoute,
  FediverseProvider,
  FediverseSessions,
  MastodonAccount,
  MastodonMediaAttachment,
  MastodonSession,
  MastodonStatus,
  WriteFreelyArticle,
} from '../types/fediverse';
import {
  fetchAccountStatuses,
  fetchMastodonBookmarks,
  fetchMastodonFavourites,
  fetchMastodonNotifications,
  fetchWriteFreelyPosts,
  toggleStatusBookmark,
  toggleStatusFavourite,
  toggleStatusReblog,
  updateMastodonProfile,
  verifyMastodonCompatibleToken,
} from '../services/fediverseApi';
import {
  getHostFromOrigin,
  loadMuralContentLang,
  saveMuralContentLang,
  subscribeContentLang,
} from '../services/fediverseStorage';
import {
  loadCachedProfileData,
  loadCachedProfileOwnPosts,
  loadCachedProfileSaved,
  saveCachedProfileData,
  saveCachedProfileOwnPosts,
  saveCachedProfileSaved,
} from '../services/appTabCache';
import { Avatar } from './BrandAssets';
import { FediverseGuideModal } from './FediverseGuideModal';
import { PostActionBar } from './PostActionBar';
import { PostOverflowMenu } from './PostOverflowMenu';
import { LinkPreviewCard } from './LinkPreviewCard';
import { PhotoLightbox } from './PhotoLightbox';
import { SensitiveMediaGate, SensitiveSpoilerGate, useShowSensitiveContent } from './SensitiveContentGate';
import {
  fetchUnifiedFollowDirectory,
  UnifiedFollowDirectory,
  UnifiedFollowListModal,
} from './UnifiedFollowListModal';
import { useModalBackHandler } from '../utils/backHistory';
import {
  formatCleanLinkLabel,
  formatRelativeTimePtBr,
  htmlToPlainText,
  isSafeHttpUrl,
  SafeFediverseHtml,
} from '../utils/safeHtml';
import { CONTENT_LANGUAGE_OPTIONS, useI18n } from '../i18n/I18nContext';
import { TranslatedBadge, usePostTranslation } from './TranslatableBlock';
import { openInAppLink } from '../utils/inAppBrowser';
import { getShareCopiedToast, shareExternally } from '../utils/shareUtils';
import { OrganizingLoader } from './OrganizingLoader';

type ProfileUnifiedItem =
  | {
      kind: 'status';
      dedupeKey: string;
      createdAtMs: number;
      source: 'mastodon';
      status: MastodonStatus;
    }
  | {
      kind: 'article';
      dedupeKey: string;
      createdAtMs: number;
      article: WriteFreelyArticle;
    };

function normalizeDedupeUrl(raw?: string | null): string {
  if (!raw) return '';
  return raw.trim().toLowerCase().replace(/\/+$/, '');
}

function TranslatableProfileBio({
  html,
  cacheKey,
  session,
}: {
  html: string;
  cacheKey: string;
  session?: MastodonSession | null;
}) {
  const plainText = useMemo(() => htmlToPlainText(html).trim(), [html]);
  const tr = usePostTranslation({
    text: plainText,
    session,
    cacheKey,
  });
  const isTranslated = tr.showTranslated && Boolean(tr.translatedText);

  return (
    <div
      ref={tr.containerRef}
      className="mt-3 text-[0.9375rem] text-slate-800 dark:text-slate-200 leading-relaxed break-words overflow-hidden"
    >
      {isTranslated ? (
        <p className="whitespace-pre-wrap break-words">{tr.translatedText}</p>
      ) : (
        <SafeFediverseHtml html={html} hideRawUrls />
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
  );
}

function TranslatableProfilePlainField({
  label,
  plainText,
  verified,
  cacheKey,
  session,
}: {
  label: string;
  plainText: string;
  verified: boolean;
  cacheKey: string;
  session?: MastodonSession | null;
}) {
  const tr = usePostTranslation({
    text: plainText,
    session,
    cacheKey,
  });
  const isTranslated = tr.showTranslated && Boolean(tr.translatedText);

  return (
    <div
      ref={tr.containerRef}
      className="inline-flex flex-col max-w-full text-[0.9375rem] text-slate-700 dark:text-slate-300 bg-transparent border-0 p-0"
    >
      <div className="inline-flex items-center gap-1 max-w-full">
        {label && <span className="font-bold shrink-0">{label}:</span>}
        {plainText && (
          <span className="font-bold break-words">
            {isTranslated ? tr.translatedText : plainText}
          </span>
        )}
        {verified && (
          <CheckCircle2 className="w-4 h-4 text-[#16794a] dark:text-[#34D399] shrink-0" />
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
    </div>
  );
}

interface ProfileActivityItem {
  id: string;
  kind: 'like' | 'repost' | 'reply' | 'follow' | 'mention' | 'post';
  network: 'Mastodon';
  text: string;
  sensitive?: boolean;
  spoilerText?: string | null;
  timestampMs: number;
  createdAtIso: string;
  onOpen: () => void;
}

type CachedProfileActivityItem = Omit<ProfileActivityItem, 'onOpen'>;

function parseProfileFieldLink(field: {
  name: string;
  value: string;
  verified_at?: string | null;
}): {
  href: string | null;
  label: string;
  plainText: string;
  verified: boolean;
} {
  const cleanName = htmlToPlainText(field.name || '').trim();
  const plainValue = htmlToPlainText(field.value || '').trim();
  let href: string | null = null;

  // 1) Try extracting <a href="..."> from Mastodon HTML field value
  if (typeof window !== 'undefined' && typeof DOMParser !== 'undefined' && field.value) {
    try {
      const doc = new DOMParser().parseFromString(field.value, 'text/html');
      const anchor = doc.body.querySelector('a[href]');
      if (anchor) {
        href = isSafeHttpUrl(anchor.getAttribute('href'));
      }
    } catch {
      // Ignore DOMParser errors
    }
  }

  // 2) Fallback: detect plain-text URL or www. domain
  if (!href && plainValue) {
    const urlMatch = plainValue.match(/((?:https?:\/\/|www\.)[^\s<>()]+)/i);
    if (urlMatch) {
      const candidate = /^https?:\/\//i.test(urlMatch[1])
        ? urlMatch[1]
        : `https://${urlMatch[1]}`;
      href = isSafeHttpUrl(candidate);
    } else if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/[^\s]*)?$/i.test(plainValue)) {
      href = isSafeHttpUrl(`https://${plainValue}`);
    }
  }

  if (href) {
    const label = cleanName || formatCleanLinkLabel(href);
    return {
      href,
      label,
      plainText: '',
      verified: Boolean(field.verified_at),
    };
  }

  return {
    href: null,
    label: cleanName,
    plainText: plainValue,
    verified: Boolean(field.verified_at),
  };
}

interface ProfileStatusItemProps {
  status: MastodonStatus;
  source: 'mastodon';
  mastodonSession: MastodonSession | null;
  sourceSession?: MastodonSession | null;
  photoCardFirst?: boolean;
  showAuthorAvatar?: boolean;
  onOpenPostDetail: (status: MastodonStatus) => void;
  onOpenFullscreen: (images: MastodonMediaAttachment[], index: number, status: MastodonStatus) => void;
  onSearchTag: (tag: string) => void;
  onToggleLike: (display: MastodonStatus) => void;
  onToggleRepost: (display: MastodonStatus) => void;
  onToggleBookmark: (display: MastodonStatus) => void;
  onShare: (display: MastodonStatus) => void;
  onEdited: (updated: MastodonStatus) => void;
  onDeleted: (deletedId: string) => void;
  onMutedAccount: (accId: string) => void;
  onShowToast: (msg: string) => void;
}

function ProfileWriteFreelyArticleItem({
  article,
  authorAvatar,
  authorName,
  mastodonSession,
  onShowToast,
}: {
  article: WriteFreelyArticle;
  authorAvatar: string;
  authorName: string;
  mastodonSession: MastodonSession | null;
  onShowToast: (msg: string) => void;
}) {
  const { t } = useI18n();
  const body = (article.body || '').trim();
  const words = body.split(/\s+/).filter(Boolean).length;
  const readMin = Math.max(1, Math.round(words / 180));
  const combinedForTranslation = `${article.title ? `${article.title}\n` : ''}${body}`;

  const tr = usePostTranslation({
    text: combinedForTranslation,
    source: 'writefreely',
    cacheKey: `profile-wf:${article.id}`,
  });

  const translatedLines =
    tr.showTranslated && tr.translatedText ? tr.translatedText.split('\n') : null;
  const shownTitle = translatedLines ? translatedLines[0] : article.title || t.muralArticleTag;
  const shownBody = translatedLines
    ? translatedLines.slice(1).join('\n').trim() || translatedLines[0]
    : body;

  const syntheticStatus: MastodonStatus = {
    id: `wf-${article.id}`,
    uri: article.url || `wf:${article.id}`,
    url: article.url || null,
    created_at: article.created,
    content: body,
    visibility: 'public',
    replies_count: 0,
    reblogs_count: 0,
    favourites_count: 0,
    media_attachments: [],
    account: {
      id: article.authorHandle || authorName,
      username: article.authorHandle || authorName,
      acct: article.authorHandle || authorName,
      display_name: authorName,
      avatar: authorAvatar,
      note: '',
      url: article.url || '',
      followers_count: 0,
      following_count: 0,
      statuses_count: 0,
    },
  };

  return (
    <article
      ref={tr.containerRef}
      className="bg-white dark:bg-[#151E27] rounded-2xl border border-[#CBD5E1] dark:border-[#24303C] p-4 space-y-3 shadow-2xs overflow-hidden"
    >
      <div className="flex items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <Avatar avatarKey={authorAvatar} name={authorName} size={34} />
          <div className="min-w-0 flex-1">
            <p className="font-display font-bold text-[0.9375rem] text-slate-900 dark:text-white truncate leading-tight">
              {authorName}
            </p>
            <p className="text-[0.75rem] text-slate-500 dark:text-slate-400 truncate">
              {t.muralArticleTag} · {readMin} {t.muralMinRead} ·{' '}
              {formatRelativeTimePtBr(article.created)}
            </p>
          </div>
        </div>
        <PostOverflowMenu
          status={syntheticStatus}
          source="writefreely"
          instanceOrigin={article.instanceOrigin}
          overrideUrl={article.url}
          mastodonSession={mastodonSession}
          isSyntheticArticle
          onTranslate={combinedForTranslation ? () => void tr.translateNow() : undefined}
          isTranslated={tr.showTranslated}
          translating={tr.translating}
          onShowToast={onShowToast}
        />
      </div>

      <div className="rounded-xl bg-[#F8FAFC] dark:bg-[#10171E] border-l-4 border-[#16794a] dark:border-[#34D399] p-3.5 space-y-2">
        <h3 className="font-display font-extrabold text-[1.0625rem] text-slate-900 dark:text-white leading-snug break-words">
          {shownTitle}
        </h3>
        {shownBody && (
          <p className="text-[0.9375rem] text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap break-words line-clamp-3">
            {shownBody}
          </p>
        )}
        <button
          type="button"
          onClick={() =>
            openInAppLink({
              url: article.url || article.instanceOrigin,
              title: shownTitle,
              author: authorName,
              body: shownBody,
              publishedAt: article.created,
            })
          }
          className="inline-flex items-center gap-1.5 pt-0.5 text-[0.8125rem] font-bold text-[#16794a] dark:text-[#34D399] hover:underline"
        >
          <BookOpen className="w-3.5 h-3.5" />
          <span>{t.muralReadFullArticle}</span>
        </button>
      </div>

      <TranslatedBadge
        showTranslated={tr.showTranslated}
        hasTranslation={Boolean(tr.translatedText)}
        translating={tr.translating}
        onShowOriginal={tr.showOriginal}
        onShowTranslation={tr.showTranslationAgain}
        compact
      />
    </article>
  );
}

function ProfileStatusItem({
  status,
  source,
  mastodonSession,
  sourceSession,
  photoCardFirst = false,
  showAuthorAvatar = true,
  onOpenPostDetail,
  onOpenFullscreen,
  onSearchTag,
  onToggleLike,
  onToggleRepost,
  onToggleBookmark,
  onShare,
  onEdited,
  onDeleted,
  onMutedAccount,
  onShowToast,
}: ProfileStatusItemProps) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const display = status.reblog || status;
  const plainText = htmlToPlainText(display.content);
  const effectiveSession = sourceSession || mastodonSession;
  const tr = usePostTranslation({
    text: plainText,
    session: mastodonSession,
    statusId: display.id,
    source: 'mastodon',
    sourceLang: display.language,
    cacheKey: `profile-st:${source}:${display.id}`,
    onError: onShowToast,
  });

  const mediaImages = (display.media_attachments || []).filter(
    (m) =>
      (m.type === 'image' || m.type === 'gifv' || m.type === 'unknown') &&
      Boolean(isSafeHttpUrl(m.preview_url || m.url))
  );
  const mediaVideos = (display.media_attachments || []).filter(
    (m) => m.type === 'video' && Boolean(isSafeHttpUrl(m.url))
  );
  const renderTopPhoto = photoCardFirst && mediaImages.length > 0;

  const activePlain = tr.showTranslated && tr.translatedText ? tr.translatedText : plainText;
  const nonEmptyLines = activePlain
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const isLongPost =
    plainText.length > 220 ||
    plainText.split('\n').filter((l) => l.trim()).length > 3 ||
    Boolean(display.card?.title && plainText.length > 140);
  const firstLine = nonEmptyLines[0] || '';
  const hasInlineTitle =
    !display.card?.title && nonEmptyLines.length > 1 && firstLine.length > 0 && firstLine.length <= 120;
  const collapsedTitle = display.card?.title || (hasInlineTitle ? firstLine : '');
  const collapsedBody = hasInlineTitle ? nonEmptyLines.slice(1).join('\n') : activePlain;

  const handleOpenDetail = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('a, button, input, textarea, img, video')) return;
    onOpenPostDetail(display);
  };

  return (
    <article
      ref={tr.containerRef}
      className="bg-white dark:bg-[#151E27] rounded-2xl border border-[#CBD5E1] dark:border-[#24303C] overflow-hidden shadow-2xs"
    >
      {/* Mural-style edge-to-edge top photo when this is a Photo post */}
      {renderTopPhoto && (
        <SensitiveMediaGate
          sensitive={display.sensitive}
          spoilerText={display.spoiler_text}
          statusKey={`prof-top-${source}-${display.id}`}
        >
          <div
            className={
              mediaImages.length > 1 ? 'grid grid-cols-2 gap-0.5 bg-slate-900' : 'bg-slate-900'
            }
          >
            {mediaImages.map((media, idx) => {
              const src = isSafeHttpUrl(media.url || media.preview_url);
              if (!src) return null;
              return (
                <img
                  key={media.id || idx}
                  src={src}
                  alt={media.description || ''}
                  onClick={() => onOpenFullscreen(mediaImages, idx, display)}
                  className={`w-full object-cover cursor-pointer ${
                    mediaImages.length > 1 ? 'aspect-square' : 'max-h-[420px]'
                  }`}
                  loading="lazy"
                />
              );
            })}
          </div>
        </SensitiveMediaGate>
      )}

      <div className="p-4 space-y-2.5">
        {status.reblog && (
          <p className="text-[0.75rem] font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1">
            <Repeat2 className="w-3.5 h-3.5" />
            <span>
              {t.muralRepostedBy} @{display.account.username}
            </span>
          </p>
        )}

        <div className="flex items-center justify-between gap-2 text-[0.75rem] text-slate-500 dark:text-slate-400">
          {showAuthorAvatar ? (
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <Avatar
                avatarKey={display.account.avatar || ''}
                name={display.account.display_name}
                size={34}
              />
              <div className="min-w-0">
                <span className="font-display font-bold text-[0.9375rem] text-slate-900 dark:text-white truncate block leading-tight">
                  {display.account.display_name}
                </span>
                <span className="text-[0.75rem] text-slate-500 dark:text-slate-400 truncate block">
                  @{display.account.username} · {formatRelativeTimePtBr(display.created_at)}
                </span>
              </div>
            </div>
          ) : (
            <div className="min-w-0 flex items-center gap-1.5 flex-1">
              <span className="truncate font-semibold text-slate-700 dark:text-slate-300">
                {display.account.display_name}
              </span>
              <span>·</span>
              <span className="shrink-0">{formatRelativeTimePtBr(display.created_at)}</span>
            </div>
          )}
          <PostOverflowMenu
            status={display}
            source={source}
            instanceOrigin={effectiveSession?.instanceOrigin}
            mastodonSession={mastodonSession}
            sourceSession={effectiveSession}
            onTranslate={plainText ? () => void tr.translateNow() : undefined}
            isTranslated={tr.showTranslated}
            translating={tr.translating}
            onEdited={onEdited}
            onDeleted={onDeleted}
            onMutedAccount={onMutedAccount}
            onShowToast={onShowToast}
          />
        </div>

        {plainText && (
          <SensitiveSpoilerGate
            spoilerText={display.spoiler_text}
            statusKey={`prof-txt-${source}-${display.id}`}
          >
            <div
              onClick={handleOpenDetail}
              className="text-[0.9375rem] text-slate-900 dark:text-slate-100 leading-relaxed break-words overflow-hidden cursor-pointer space-y-1.5"
            >
              {isLongPost && !expanded ? (
                <>
                  {collapsedTitle && (
                    <h3 className="font-display font-bold text-[1rem] text-slate-900 dark:text-white leading-snug line-clamp-2 break-words">
                      {collapsedTitle}
                    </h3>
                  )}
                  <p className="text-[0.9375rem] text-slate-800 dark:text-slate-200 leading-relaxed line-clamp-3 break-words">
                    {collapsedBody}
                  </p>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setExpanded(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#EBF7F1] dark:bg-[#16794a]/25 text-[#115E39] dark:text-[#86EFAC] text-[0.75rem] font-bold hover:opacity-90 transition-opacity"
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    <span>{t.searchReadContent}</span>
                  </button>
                </>
              ) : (
                <>
                  {tr.showTranslated && tr.translatedText ? (
                    <p className="whitespace-pre-wrap break-words">{tr.translatedText}</p>
                  ) : (
                    <SafeFediverseHtml html={display.content} onTagClick={onSearchTag} />
                  )}
                  {isLongPost && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setExpanded(false);
                      }}
                      className="text-[0.8125rem] font-bold text-[#16794a] dark:text-[#34D399] hover:underline"
                    >
                      {t.seeLess}
                    </button>
                  )}
                </>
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
        )}

        {!renderTopPhoto && mediaImages.length > 0 && (
          <SensitiveMediaGate
            sensitive={display.sensitive}
            spoilerText={display.spoiler_text}
            statusKey={`prof-img-${source}-${display.id}`}
            className="rounded-xl overflow-hidden"
          >
            <div
              className={
                mediaImages.length > 1 ? 'grid grid-cols-2 gap-1.5' : 'grid grid-cols-1 gap-2'
              }
            >
              {mediaImages.map((media, idx) => {
                const src = isSafeHttpUrl(media.preview_url || media.url);
                if (!src) return null;
                return (
                  <img
                    key={media.id || idx}
                    src={src}
                    alt={media.description || ''}
                    onClick={() => onOpenFullscreen(mediaImages, idx, display)}
                    className={`w-full object-cover rounded-xl border border-slate-200 dark:border-slate-800 cursor-pointer ${
                      mediaImages.length > 1 ? 'aspect-square' : 'max-h-72'
                    }`}
                    loading="lazy"
                  />
                );
              })}
            </div>
          </SensitiveMediaGate>
        )}

        {mediaVideos.length > 0 && (
          <SensitiveMediaGate
            sensitive={display.sensitive}
            spoilerText={display.spoiler_text}
            statusKey={`prof-vid-${source}-${display.id}`}
            className="rounded-xl overflow-hidden"
          >
            <div className="space-y-2">
              {mediaVideos.map((vid, idx) => {
                const src = isSafeHttpUrl(vid.url);
                if (!src) return null;
                return (
                  <video
                    key={vid.id || idx}
                    src={src}
                    controls
                    playsInline
                    preload="metadata"
                    className="w-full max-h-72 rounded-xl bg-black"
                  />
                );
              })}
            </div>
          </SensitiveMediaGate>
        )}

        {display.card && mediaImages.length === 0 && <LinkPreviewCard card={display.card} />}

        {/* Exact same interactive PostActionBar as Mural — preserves real favourited/reblogged/bookmarked states */}
        <PostActionBar
          favourited={Boolean(display.favourited)}
          favouritesCount={display.favourites_count}
          reblogged={Boolean(display.reblogged)}
          reblogsCount={display.reblogs_count}
          repliesCount={display.replies_count}
          bookmarked={Boolean(display.bookmarked)}
          readAloudId={`profile:${source}:${display.id}`}
          readAloudText={activePlain}
          onToggleLike={() => onToggleLike(display)}
          onToggleRepost={() => onToggleRepost(display)}
          onComment={() => onOpenPostDetail(display)}
          onShare={() => onShare(display)}
          onToggleBookmark={() => onToggleBookmark(display)}
        />
      </div>
    </article>
  );
}

interface ProfileTabProps {
  sessions: FediverseSessions;
  onBack: () => void;
  onRefreshAccount: () => Promise<void>;
  onProfileUpdated: (account: MastodonAccount) => void;
  onNavigateOverlay: (route: FediverseOverlayRoute) => void;
  onDisconnectProvider: (provider: FediverseProvider) => void;
  onShowToast: (msg: string) => void;
}

export function ProfileTab({
  sessions,
  onBack,
  onRefreshAccount,
  onProfileUpdated,
  onNavigateOverlay,
  onDisconnectProvider,
  onShowToast,
}: ProfileTabProps) {
  const { t, locale } = useI18n();
  const mastodon = sessions.mastodon;
  const writefreely = sessions.writefreely;
  const profileAccountKey = mastodon
    ? `${mastodon.instanceOrigin}:${mastodon.account.id}`
    : writefreely
      ? `wf:${writefreely.instanceOrigin}:${writefreely.account.username}`
      : '';
  const multiAccountCacheKey = [
    sessions.mastodon
      ? `m:${sessions.mastodon.instanceOrigin}:${sessions.mastodon.account.id}`
      : '',
    sessions.writefreely
      ? `wf:${sessions.writefreely.instanceOrigin}:${sessions.writefreely.account.username}`
      : '',
  ]
    .filter(Boolean)
    .join('|');
  const [activeSubTab, setActiveSubTab] = useState<'posts' | 'saved' | 'activities'>('posts');
  const [connectionsOpen, setConnectionsOpen] = useState(!mastodon);
  const [refreshingProfile, setRefreshingProfile] = useState(false);
  const [contentLang, setContentLang] = useState<string>(() => loadMuralContentLang());

  useEffect(() => {
    return subscribeContentLang((nextLang) => {
      setContentLang(nextLang);
    });
  }, []);

  const handleChangeContentLang = (nextLang: string) => {
    setContentLang(nextLang);
    saveMuralContentLang(nextLang);
  };

  // Unified Following / Followers directory (Mastodon)
  const [followDirectory, setFollowDirectory] = useState<UnifiedFollowDirectory | null>(() =>
    multiAccountCacheKey
      ? readScreenCache<UnifiedFollowDirectory>(`profile:follows:${multiAccountCacheKey}`)
      : null
  );
  const followDirectoryRef = useRef<UnifiedFollowDirectory | null>(followDirectory);
  followDirectoryRef.current = followDirectory;
  const [loadingFollowDirectory, setLoadingFollowDirectory] = useState(false);
  const [followModalTab, setFollowModalTab] = useState<'following' | 'followers' | null>(null);

  // Chronological Mastodon activities (instant cache hydration)
  const [activities, setActivities] = useState<ProfileActivityItem[]>(() => {
    if (!multiAccountCacheKey) return [];
    const cached = readScreenCache<CachedProfileActivityItem[]>(
      `profile:activities:${multiAccountCacheKey}`
    );
    if (!Array.isArray(cached) || cached.length === 0) return [];
    return cached.map((item) => ({ ...item, onOpen: () => {} }));
  });
  const activitiesRef = useRef<ProfileActivityItem[]>(activities);
  activitiesRef.current = activities;
  const [loadingActivities, setLoadingActivities] = useState(false);
  const activitiesReqSeqRef = useRef(0);
  const [showSensitiveAuto] = useShowSensitiveContent();

  useEffect(() => {
    void stopPostSpeech();
  }, [activeSubTab]);

  useEffect(() => {
    return () => {
      void stopPostSpeech();
    };
  }, []);

  // Cached profile data (stale-while-revalidate)
  const [profileAccount, setProfileAccount] = useState<MastodonAccount | null>(() => {
    if (!mastodon) return null;
    return loadCachedProfileData(profileAccountKey) || mastodon.account;
  });

  // Unified Own Posts (hydrated immediately from localStorage cache)
  const initialOwnPostsCache = useMemo(
    () => (profileAccountKey ? loadCachedProfileOwnPosts(profileAccountKey) : null),
    [profileAccountKey]
  );
  const [mastoPosts, setMastoPosts] = useState<MastodonStatus[]>(
    () => initialOwnPostsCache?.mastoPosts || []
  );
  const [wfArticles, setWfArticles] = useState<WriteFreelyArticle[]>(
    () => initialOwnPostsCache?.wfArticles || []
  );
  const [loadingPosts, setLoadingPosts] = useState(false);
  const [postsError, setPostsError] = useState<string | null>(null);

  // Saved / Bookmarks (/api/v1/bookmarks — hydrated immediately from localStorage cache)
  const initialSavedCache = useMemo(
    () => (profileAccountKey ? loadCachedProfileSaved(profileAccountKey) : null),
    [profileAccountKey]
  );
  const [bookmarks, setBookmarks] = useState<MastodonStatus[]>(
    () => initialSavedCache?.bookmarks || []
  );
  const [loadingSaved, setLoadingSaved] = useState(false);

  const ownPostsRef = useRef({
    mastoPosts,
    wfArticles,
  });
  useEffect(() => {
    ownPostsRef.current = { mastoPosts, wfArticles };
  }, [mastoPosts, wfArticles]);

  const savedRef = useRef({ bookmarks });
  useEffect(() => {
    savedRef.current = { bookmarks };
  }, [bookmarks]);

  // Hydrate cached account, posts, and saved items immediately on account switch without clearing UI
  useEffect(() => {
    if (!profileAccountKey) return;
    if (mastodon) {
      const cachedAcc = loadCachedProfileData(profileAccountKey);
      const nextAcc = mastodon.account || cachedAcc;
      setProfileAccount(nextAcc);
      if (mastodon.account) {
        saveCachedProfileData(profileAccountKey, mastodon.account);
      }
    } else {
      setProfileAccount(null);
    }

    const cachedPosts = loadCachedProfileOwnPosts(profileAccountKey);
    if (cachedPosts) {
      setMastoPosts(cachedPosts.mastoPosts);
      setWfArticles(cachedPosts.wfArticles);
    }

    const cachedSaved = loadCachedProfileSaved(profileAccountKey);
    if (cachedSaved) {
      setBookmarks(cachedSaved.bookmarks);
    }

    if (!mastodon) return;

    // Silent background revalidation of profile header/stats/bio
    let cancelled = false;
    verifyMastodonCompatibleToken(mastodon.instanceOrigin, mastodon.accessToken)
      .then((verified) => {
        if (cancelled) return;
        setProfileAccount(verified.account);
        saveCachedProfileData(profileAccountKey, verified.account);
        onProfileUpdated(verified.account);
      })
      .catch(() => {
        // Keep cached account silently when offline
      });

    return () => {
      cancelled = true;
    };
  }, [profileAccountKey, mastodon?.instanceOrigin, mastodon?.accessToken]);

  // Disconnect confirmation & Signup Picker
  const [confirmDisconnect, setConfirmDisconnect] = useState<FediverseProvider | null>(null);
  const [signupProvider, setSignupProvider] = useState<'mastodon' | 'writefreely' | null>(null);

  // Edit Profile Modal
  const [editOpen, setEditOpen] = useState(false);
  const [editDisplayName, setEditDisplayName] = useState('');
  const [editBio, setEditBio] = useState('');
  const [editFields, setEditFields] = useState<Array<{ name: string; value: string }>>([
    { name: '', value: '' },
    { name: '', value: '' },
  ]);
  const [editAvatarFile, setEditAvatarFile] = useState<File | null>(null);
  const [editHeaderFile, setEditHeaderFile] = useState<File | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);

  // Fullscreen photo lightbox with pinch-to-zoom
  const [fullscreenState, setFullscreenState] = useState<{
    images: MastodonMediaAttachment[];
    index: number;
    status: MastodonStatus;
    source: 'mastodon';
  } | null>(null);

  useModalBackHandler(editOpen, () => setEditOpen(false));
  useModalBackHandler(Boolean(signupProvider), () => setSignupProvider(null));

  const avatarInputRef = useRef<HTMLInputElement>(null);
  const headerInputRef = useRef<HTMLInputElement>(null);
  const postsRequestSeqRef = useRef(0);

  const loadOwnPosts = useCallback(async () => {
    if (!mastodon && !sessions.writefreely) {
      setLoadingPosts(false);
      return;
    }
    const reqId = ++postsRequestSeqRef.current;
    const ACCOUNT_TIMEOUT_MS = 4000;

    const existing = ownPostsRef.current;
    const hasCachedPosts =
      existing.mastoPosts.length > 0 || existing.wfArticles.length > 0;

    if (!hasCachedPosts) {
      setLoadingPosts(true);
    }
    setPostsError(null);

    const safetyTimer = window.setTimeout(() => {
      if (postsRequestSeqRef.current === reqId) {
        setLoadingPosts(false);
      }
    }, ACCOUNT_TIMEOUT_MS + 500);

    const guardTimeout = <T,>(promise: Promise<T>, ms = ACCOUNT_TIMEOUT_MS): Promise<T> =>
      new Promise<T>((resolve, reject) => {
        const timer = window.setTimeout(() => reject(new Error('timeout')), ms);
        promise.then(
          (val) => {
            window.clearTimeout(timer);
            resolve(val);
          },
          (err) => {
            window.clearTimeout(timer);
            reject(err);
          }
        );
      });

    let mastodonFailedError: string | null = null;
    let receivedAnyPosts = hasCachedPosts;
    let nextMasto = mastodon ? existing.mastoPosts : [];
    let nextArticles = sessions.writefreely ? existing.wfArticles : [];

    const tasks: Array<Promise<void>> = [];

    if (mastodon) {
      tasks.push(
        guardTimeout(fetchAccountStatuses(mastodon, mastodon.account.id, 25, ACCOUNT_TIMEOUT_MS))
          .then((list) => {
            if (postsRequestSeqRef.current !== reqId) return;
            nextMasto = list;
            setMastoPosts(list);
            if (list.length > 0) receivedAnyPosts = true;
            setLoadingPosts(false);
          })
          .catch((err) => {
            if (postsRequestSeqRef.current !== reqId) return;
            mastodonFailedError = err instanceof Error ? err.message : t.retry;
          })
      );
    } else {
      setMastoPosts([]);
    }

    if (sessions.writefreely) {
      const wf = sessions.writefreely;
      tasks.push(
        guardTimeout(fetchWriteFreelyPosts(wf, ACCOUNT_TIMEOUT_MS))
          .then((list) => {
            if (postsRequestSeqRef.current !== reqId) return;
            nextArticles = list;
            setWfArticles(list);
            if (list.length > 0) {
              receivedAnyPosts = true;
              setLoadingPosts(false);
            }
          })
          .catch(() => {
            // Preserve cached WriteFreely articles on transient network error
          })
      );
    } else {
      setWfArticles([]);
    }

    try {
      await Promise.allSettled(tasks);
      if (postsRequestSeqRef.current === reqId) {
        if (profileAccountKey) {
          saveCachedProfileOwnPosts(profileAccountKey, {
            mastoPosts: nextMasto,
            pixelfedPosts: [],
            myVideos: [],
            wfArticles: nextArticles,
          });
        }
        if (mastodonFailedError && !receivedAnyPosts) {
          setPostsError(mastodonFailedError);
        }
      }
    } finally {
      window.clearTimeout(safetyTimer);
      if (postsRequestSeqRef.current === reqId) {
        setLoadingPosts(false);
      }
    }
  }, [mastodon, profileAccountKey, sessions.writefreely, t.retry]);

  const unifiedOwnFeed = useMemo<ProfileUnifiedItem[]>(() => {
    const items: ProfileUnifiedItem[] = [];
    const seenKeys = new Set<string>();
    const externalUrls = new Set<string>();

    // 1. Articles (WriteFreely / Blog)
    for (const art of wfArticles) {
      const artUrl = normalizeDedupeUrl(art.url);
      const key = `art:${art.id}`;
      if (seenKeys.has(key) || (artUrl && seenKeys.has(artUrl))) continue;
      seenKeys.add(key);
      if (artUrl) {
        seenKeys.add(artUrl);
        externalUrls.add(artUrl);
      }
      items.push({
        kind: 'article',
        dedupeKey: key,
        createdAtMs: new Date(art.created).getTime() || 0,
        article: art,
      });
    }

    // 2. Notes & Media (Mastodon) — deduplicate against Blog URLs
    for (const s of mastoPosts) {
      const display = s.reblog || s;
      const uriKey = normalizeDedupeUrl(display.uri || display.url || `m:${s.id}`);
      const cardUrl = normalizeDedupeUrl(display.card?.url);
      if (seenKeys.has(uriKey) || (cardUrl && externalUrls.has(cardUrl))) continue;
      if (display.url && externalUrls.has(normalizeDedupeUrl(display.url))) continue;

      const contentLower = (display.content || '').toLowerCase();
      let duplicatesExternal = false;
      for (const extUrl of externalUrls) {
        if (extUrl.length > 16 && contentLower.includes(extUrl)) {
          duplicatesExternal = true;
          break;
        }
      }
      if (duplicatesExternal) continue;

      seenKeys.add(uriKey);
      items.push({
        kind: 'status',
        dedupeKey: `m:${s.id}`,
        createdAtMs: new Date(s.created_at).getTime() || 0,
        source: 'mastodon',
        status: s,
      });
    }

    items.sort((a, b) => b.createdAtMs - a.createdAtMs);
    return items;
  }, [mastoPosts, wfArticles]);

  const loadSaved = useCallback(async () => {
    if (!mastodon) {
      setLoadingSaved(false);
      return;
    }
    const hasCachedSaved = savedRef.current.bookmarks.length > 0;
    if (!hasCachedSaved) {
      setLoadingSaved(true);
    }
    try {
      const list = await fetchMastodonBookmarks(mastodon, 30);
      setBookmarks(list);
      if (profileAccountKey) {
        saveCachedProfileSaved(profileAccountKey, {
          bookmarks: list,
          savedVideos: [],
        });
      }
    } catch {
      // Keep cached bookmarks silently when offline
    } finally {
      setLoadingSaved(false);
    }
  }, [mastodon, profileAccountKey]);

  const loadFollowDirectory = useCallback(async () => {
    if (!sessions.mastodon) {
      setFollowDirectory(null);
      return;
    }
    const followsCacheKey = multiAccountCacheKey ? `profile:follows:${multiAccountCacheKey}` : '';
    const cachedDir = followsCacheKey
      ? readScreenCache<UnifiedFollowDirectory>(followsCacheKey)
      : null;
    if (cachedDir && !followDirectoryRef.current) {
      setFollowDirectory(cachedDir);
    }
    const hasCachedDir = Boolean(cachedDir || followDirectoryRef.current);
    if (!hasCachedDir) {
      setLoadingFollowDirectory(true);
    }
    try {
      const dir = await fetchUnifiedFollowDirectory(sessions);
      setFollowDirectory(dir);
      if (followsCacheKey) {
        writeScreenCache(followsCacheKey, dir);
      }
    } catch {
      // Keep previous cached directory if any
    } finally {
      setLoadingFollowDirectory(false);
    }
  }, [sessions, multiAccountCacheKey]);

  useEffect(() => {
    void loadFollowDirectory();
  }, [sessions.mastodon?.account.id, loadFollowDirectory]);

  const loadActivities = useCallback(async () => {
    const reqId = ++activitiesReqSeqRef.current;
    const activitiesCacheKey = multiAccountCacheKey
      ? `profile:activities:${multiAccountCacheKey}`
      : '';
    const cachedActivities = activitiesCacheKey
      ? readScreenCache<CachedProfileActivityItem[]>(activitiesCacheKey)
      : null;
    if (cachedActivities && cachedActivities.length > 0 && activitiesRef.current.length === 0) {
      setActivities(cachedActivities.map((item) => ({ ...item, onOpen: () => {} })));
    }
    const hasCachedActivities =
      (cachedActivities && cachedActivities.length > 0) || activitiesRef.current.length > 0;
    if (!hasCachedActivities) {
      setLoadingActivities(true);
    }

    const collected = new Map<string, ProfileActivityItem>();
    const addItem = (item: ProfileActivityItem) => {
      if (!collected.has(item.id)) {
        collected.set(item.id, item);
      }
    };

    const compactSnippet = (raw: string | undefined | null, fallback = ''): string => {
      const clean = htmlToPlainText(raw || '').replace(/\s+/g, ' ').trim();
      return clean || fallback;
    };

    const parseActivityTs = (raw?: string | null): number => {
      if (!raw || typeof raw !== 'string') return 0;
      const trimmed = raw.trim();
      if (!trimmed) return 0;
      const direct = Date.parse(trimmed);
      if (Number.isFinite(direct)) return direct;
      // Handle SQL-style "YYYY-MM-DD HH:MM:SS" strings sometimes returned by Pixelfed
      const isoish = trimmed.includes(' ')
        ? `${trimmed.replace(' ', 'T')}${/[zZ]|[+-]\d{2}:?\d{2}$/.test(trimmed) ? '' : 'Z'}`
        : trimmed;
      const parsed = Date.parse(isoish);
      return Number.isFinite(parsed) ? parsed : 0;
    };

    const tasks: Array<Promise<void>> = [];

    // 1. Mastodon notifications (likes, boosts, replies, mentions, follows)
    if (mastodon) {
      tasks.push(
        fetchMastodonNotifications(mastodon, 30)
          .then((notifs) => {
            for (const n of notifs) {
              const handle = n.account?.username
                ? `@${n.account.username}`
                : n.account?.display_name || 'Alguém';
              const snippet = n.status
                ? compactSnippet(n.status.content || n.status.spoiler_text)
                : '';
              const ts = Date.parse(n.created_at || '') || 0;
              const isSensitive = Boolean(n.status?.sensitive || n.status?.spoiler_text?.trim());

              let kind: ProfileActivityItem['kind'] = 'mention';
              let text = `${handle} interagiu com você`;
              if (n.type === 'favourite') {
                kind = 'like';
                text = snippet
                  ? `${handle} curtiu sua postagem · ${snippet}`
                  : `${handle} curtiu sua postagem`;
              } else if (n.type === 'reblog') {
                kind = 'repost';
                text = snippet
                  ? `${handle} compartilhou sua postagem · ${snippet}`
                  : `${handle} compartilhou sua postagem`;
              } else if (n.type === 'follow') {
                kind = 'follow';
                text = `${handle} começou a seguir você`;
              } else if (n.type === 'mention') {
                kind = 'reply';
                text = snippet
                  ? `${handle} mencionou você · ${snippet}`
                  : `${handle} mencionou você`;
              } else {
                continue;
              }

              addItem({
                id: `m-notif:${n.id}`,
                kind,
                network: 'Mastodon',
                text,
                sensitive: isSensitive,
                spoilerText: n.status?.spoiler_text,
                timestampMs: ts,
                createdAtIso: n.created_at || '',
                onOpen: () => {
                  if (n.status) {
                    onNavigateOverlay({ type: 'post-detail', status: n.status });
                  } else if (n.account) {
                    onNavigateOverlay({
                      type: 'account-profile',
                      account: n.account,
                      source: 'mastodon',
                    });
                  }
                },
              });
            }
          })
          .catch(() => {
            // Non-fatal
          })
      );

      // 2. Mastodon user's own likes (/api/v1/favourites)
      tasks.push(
        fetchMastodonFavourites(mastodon, 25, 7000)
          .then((favs) => {
            for (const st of favs) {
              const display = st.reblog || st;
              const snippet = compactSnippet(
                display.content || display.spoiler_text,
                display.media_attachments?.length ? 'Publicação com mídia' : 'Publicação'
              );
              const ts = Date.parse(display.created_at || '') || 0;
              addItem({
                id: `m-fav:${display.id}`,
                kind: 'like',
                network: 'Mastodon',
                text: `Você curtiu: ${snippet}`,
                sensitive: Boolean(display.sensitive || display.spoiler_text?.trim()),
                spoilerText: display.spoiler_text,
                timestampMs: ts,
                createdAtIso: display.created_at || '',
                onOpen: () => onNavigateOverlay({ type: 'post-detail', status: display }),
              });
            }
          })
          .catch(() => {
            // Non-fatal
          })
      );

      // 3. Mastodon user's own posts, boosts, and replies
      tasks.push(
        fetchAccountStatuses(mastodon, mastodon.account.id, 30, 7000)
          .then((statuses) => {
            for (const st of statuses) {
              const ts = Date.parse(st.created_at || '') || 0;
              if (st.reblog) {
                const target = st.reblog;
                const snippet = compactSnippet(
                  target.content || target.spoiler_text,
                  target.media_attachments?.length ? 'Publicação com mídia' : 'Publicação'
                );
                addItem({
                  id: `m-reblog:${st.id}`,
                  kind: 'repost',
                  network: 'Mastodon',
                  text: `Você compartilhou: ${snippet}`,
                  sensitive: Boolean(target.sensitive || target.spoiler_text?.trim()),
                  spoilerText: target.spoiler_text,
                  timestampMs: ts,
                  createdAtIso: st.created_at || '',
                  onOpen: () => onNavigateOverlay({ type: 'post-detail', status: target }),
                });
              } else {
                const snippet = compactSnippet(
                  st.content || st.spoiler_text,
                  st.media_attachments?.length ? 'Publicação com mídia' : 'Publicação'
                );
                addItem({
                  id: `m-post:${st.id}`,
                  kind: st.in_reply_to_id ? 'reply' : 'post',
                  network: 'Mastodon',
                  text: `Você publicou: ${snippet}`,
                  sensitive: Boolean(st.sensitive || st.spoiler_text?.trim()),
                  spoilerText: st.spoiler_text,
                  timestampMs: ts,
                  createdAtIso: st.created_at || '',
                  onOpen: () => onNavigateOverlay({ type: 'post-detail', status: st }),
                });
              }
            }
          })
          .catch(() => {
            // Non-fatal
          })
      );
    }

    try {
      await Promise.allSettled(tasks);
      if (activitiesReqSeqRef.current === reqId) {
        const sorted = Array.from(collected.values()).sort(
          (a, b) => b.timestampMs - a.timestampMs
        );
        if (sorted.length > 0 || activitiesRef.current.length === 0) {
          setActivities(sorted);
        }
        if (activitiesCacheKey && sorted.length > 0) {
          const serializable: CachedProfileActivityItem[] = sorted
            .slice(0, 25)
            .map(({ onOpen: _ignored, ...rest }) => rest);
          writeScreenCache(activitiesCacheKey, serializable, 25);
        }
      }
    } finally {
      if (activitiesReqSeqRef.current === reqId) {
        setLoadingActivities(false);
      }
    }
  }, [mastodon, multiAccountCacheKey, onNavigateOverlay]);

  useEffect(() => {
    if (activeSubTab === 'posts') {
      void loadOwnPosts();
    } else if (activeSubTab === 'saved') {
      void loadSaved();
    } else {
      void loadActivities();
    }
  }, [activeSubTab, loadOwnPosts, loadSaved, loadActivities]);

  // Keep favourited / reblogged / bookmarked states synced with PostDetail & Mural
  useEffect(() => {
    const patchList = (
      setter: React.Dispatch<React.SetStateAction<MastodonStatus[]>>,
      updated: MastodonStatus
    ) => {
      setter((prev) =>
        prev.map((p) => {
          if (p.id === updated.id) return { ...p, ...updated };
          if (p.reblog?.id === updated.id) return { ...p, reblog: { ...p.reblog, ...updated } };
          return p;
        })
      );
    };
    const handler = (ev: Event) => {
      const updated = (ev as CustomEvent<MastodonStatus>).detail;
      if (!updated?.id) return;
      patchList(setMastoPosts, updated);
      patchList(setBookmarks, updated);
    };
    window.addEventListener('dora:status-updated', handler);
    return () => window.removeEventListener('dora:status-updated', handler);
  }, []);

  const patchStatusAcrossLists = useCallback(
    (
      _source: 'mastodon',
      targetId: string,
      updater: (cur: MastodonStatus) => MastodonStatus
    ) => {
      const apply = (prev: MastodonStatus[]) =>
        prev.map((p) => {
          if (p.id === targetId) return updater(p);
          if (p.reblog?.id === targetId) return { ...p, reblog: updater(p.reblog) };
          return p;
        });
      setMastoPosts(apply);
      setBookmarks(apply);
    },
    []
  );

  const handleToggleLikeStatus = useCallback(
    async (display: MastodonStatus, source: 'mastodon', forceLike = false) => {
      const targetSession = sessions.mastodon;
      if (!targetSession) return;
      const prevFav = Boolean(display.favourited);
      if (forceLike && prevFav) return;
      const prevCount = display.favourites_count;
      const nextFav = !prevFav;

      patchStatusAcrossLists(source, display.id, (cur) => ({
        ...cur,
        favourited: nextFav,
        favourites_count: Math.max(0, cur.favourites_count + (nextFav ? 1 : -1)),
      }));

      try {
        const updated = await toggleStatusFavourite(targetSession, display.id, prevFav);
        patchStatusAcrossLists(source, display.id, (cur) => ({
          ...cur,
          favourited: updated.favourited,
          favourites_count: updated.favourites_count,
        }));
        window.dispatchEvent(new CustomEvent('dora:status-updated', { detail: updated }));
      } catch (err) {
        patchStatusAcrossLists(source, display.id, (cur) => ({
          ...cur,
          favourited: prevFav,
          favourites_count: prevCount,
        }));
        onShowToast(err instanceof Error ? err.message : t.retry);
      }
    },
    [sessions.mastodon, patchStatusAcrossLists, onShowToast, t.retry]
  );

  const handleToggleRepostStatus = useCallback(
    async (display: MastodonStatus, source: 'mastodon') => {
      const targetSession = sessions.mastodon;
      if (!targetSession) return;
      const prevReb = Boolean(display.reblogged);
      const prevCount = display.reblogs_count;
      const nextReb = !prevReb;

      patchStatusAcrossLists(source, display.id, (cur) => ({
        ...cur,
        reblogged: nextReb,
        reblogs_count: Math.max(0, cur.reblogs_count + (nextReb ? 1 : -1)),
      }));

      try {
        const updated = await toggleStatusReblog(targetSession, display.id, prevReb);
        patchStatusAcrossLists(source, display.id, (cur) => ({
          ...cur,
          reblogged: updated.reblogged,
          reblogs_count: updated.reblogs_count,
        }));
        window.dispatchEvent(new CustomEvent('dora:status-updated', { detail: updated }));
      } catch (err) {
        patchStatusAcrossLists(source, display.id, (cur) => ({
          ...cur,
          reblogged: prevReb,
          reblogs_count: prevCount,
        }));
        onShowToast(err instanceof Error ? err.message : t.retry);
      }
    },
    [sessions.mastodon, patchStatusAcrossLists, onShowToast, t.retry]
  );

  const handleToggleBookmarkStatus = useCallback(
    async (display: MastodonStatus, source: 'mastodon') => {
      const targetSession = sessions.mastodon;
      if (!targetSession) return;
      const prevSaved = Boolean(display.bookmarked);

      patchStatusAcrossLists(source, display.id, (cur) => ({
        ...cur,
        bookmarked: !prevSaved,
      }));

      try {
        const updated = await toggleStatusBookmark(targetSession, display.id, prevSaved);
        patchStatusAcrossLists(source, display.id, (cur) => ({
          ...cur,
          bookmarked: updated.bookmarked,
        }));
        onShowToast(prevSaved ? `${t.save} ✕` : `${t.saved} ✓`);
        window.dispatchEvent(new CustomEvent('dora:status-updated', { detail: updated }));
      } catch (err) {
        patchStatusAcrossLists(source, display.id, (cur) => ({
          ...cur,
          bookmarked: prevSaved,
        }));
        onShowToast(err instanceof Error ? err.message : t.retry);
      }
    },
    [sessions.mastodon, patchStatusAcrossLists, onShowToast, t.retry, t.save, t.saved]
  );

  const handleShareStatus = useCallback(
    async (display: MastodonStatus) => {
      const url = display.url || display.uri || '';
      if (!url) return;
      const outcome = await shareExternally({
        title: display.account.display_name,
        author: display.account.acct || display.account.username,
        text: htmlToPlainText(display.content).slice(0, 140),
        url,
      });
      if (outcome === 'copied') {
        onShowToast(getShareCopiedToast());
      } else if (outcome === 'failed') {
        onShowToast(t.retry);
      }
    },
    [onShowToast, t.retry]
  );

  const account: MastodonAccount = profileAccount ||
    mastodon?.account || {
      id: writefreely?.account.username || 'guest',
      username: writefreely?.account.username || 'conta',
      acct: writefreely
        ? `${writefreely.account.username}@${writefreely.account.host}`
        : '',
      display_name: writefreely?.account.displayName || writefreely?.account.username || t.profileTitle,
      avatar: '',
      note: '',
      url: writefreely?.account.url || '',
      followers_count: 0,
      following_count: 0,
      statuses_count: wfArticles.length,
    };
  const safeHeader = isSafeHttpUrl(account.header);
  const connectedCount = [sessions.mastodon, sessions.writefreely].filter(Boolean).length;

  const openEditModal = () => {
    setEditDisplayName(account.display_name || '');
    setEditBio(account.source?.note ?? htmlToPlainText(account.note));
    const sourceFields = account.source?.fields || account.fields || [];
    const normalizedFields = sourceFields.slice(0, 4).map((f) => ({
      name: f.name || '',
      value: htmlToPlainText(f.value || ''),
    }));
    while (normalizedFields.length < 2) {
      normalizedFields.push({ name: '', value: '' });
    }
    setEditFields(normalizedFields);
    setEditAvatarFile(null);
    setEditHeaderFile(null);
    setEditOpen(true);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mastodon) return;
    setSavingProfile(true);
    try {
      const updated = await updateMastodonProfile(mastodon, {
        displayName: editDisplayName,
        bio: editBio,
        fields: editFields.filter((f) => f.name.trim() || f.value.trim()),
        avatarFile: editAvatarFile,
        headerFile: editHeaderFile,
      });
      setProfileAccount(updated);
      if (profileAccountKey) {
        saveCachedProfileData(profileAccountKey, updated);
      }
      onProfileUpdated(updated);
      setEditOpen(false);
      onShowToast(t.profileSaveChanges);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : t.retry);
    } finally {
      setSavingProfile(false);
    }
  };

  const handleRefreshProfile = async () => {
    setRefreshingProfile(true);
    try {
      if (mastodon) {
        const verified = await verifyMastodonCompatibleToken(
          mastodon.instanceOrigin,
          mastodon.accessToken
        );
        setProfileAccount(verified.account);
        if (profileAccountKey) {
          saveCachedProfileData(profileAccountKey, verified.account);
        }
        await onRefreshAccount();
        void loadFollowDirectory();
        if (activeSubTab === 'activities') {
          void loadActivities();
        }
      } else {
        await loadOwnPosts();
      }
      onShowToast(t.profileTitle);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : t.retry);
    } finally {
      setRefreshingProfile(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#EEF3F8] dark:bg-[#0C1116] relative overflow-x-hidden">
      {/* Header with Back arrow to Mural */}
      <header className="shrink-0 dora-desktop-header border-b border-[#CBD5E1] dark:border-[#24303C] px-3 py-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label={t.back}
            className="w-10 h-10 rounded-full hover:bg-black/5 dark:hover:bg-white/10 text-[#1E293B] dark:text-slate-200 flex items-center justify-center shrink-0 active:scale-95 transition-colors"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h1 className="font-display font-extrabold text-[1.25rem] text-slate-900 dark:text-white tracking-tight leading-none truncate">
            {t.profileTitle}
          </h1>
        </div>
        <button
          type="button"
          onClick={() => void handleRefreshProfile()}
          disabled={refreshingProfile}
          aria-label={t.retry}
          className="w-10 h-10 rounded-full bg-[#EEF1F4] dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center justify-center transition-colors disabled:opacity-50 shrink-0"
        >
          <RefreshCw className={`w-4 h-4 ${refreshingProfile ? 'animate-spin' : ''}`} />
        </button>
      </header>

      <div className="flex-1 overflow-y-auto overflow-x-hidden pb-8">
        {/* Account Hero Card */}
        <section className="bg-white dark:bg-[#10171E] border-b border-[#CBD5E1] dark:border-[#24303C]">
          {/* Cover behind avatar (z-0) */}
          <div className="relative z-0 h-28 bg-gradient-to-r from-[#16794a] to-[#115E39] overflow-hidden">
            {safeHeader && !safeHeader.includes('missing.png') && (
              <img src={safeHeader} alt="" className="w-full h-full object-cover" />
            )}
          </div>

          <div className="px-4 pb-4">
            {/* Avatar overlaps cover (-mt-10), while Editar Perfil sits comfortably BELOW the cover edge (mt-3.5) */}
            <div className="relative z-10 flex items-start justify-between gap-3">
              <div className="-mt-10 rounded-full ring-4 ring-white dark:ring-[#10171E] bg-white dark:bg-[#10171E] shrink-0">
                <Avatar avatarKey={account.avatar || ''} name={account.display_name} size={78} />
              </div>

              {mastodon && (
                <button
                  type="button"
                  onClick={openEditModal}
                  className="mt-3.5 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#EEF1F4] dark:bg-slate-800 text-slate-900 dark:text-white text-[0.8125rem] font-semibold hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors shrink-0"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>{t.profileEditBtn}</span>
                </button>
              )}
            </div>

            <div className="mt-2.5">
              <h2 className="font-display font-extrabold text-[1.25rem] text-slate-900 dark:text-white leading-tight break-words">
                {account.display_name}
              </h2>
              <p className="text-[0.875rem] font-mono text-slate-600 dark:text-slate-400 break-all mt-0.5">
                @{account.username}
              </p>
            </div>

            {account.note && (
              <TranslatableProfileBio
                html={account.note}
                cacheKey={`own-profile-bio:${account.id}:${account.acct}`}
                session={sessions.mastodon}
              />
            )}

            {/* Clickable External Profile Links (clean borderless text only — no pills or boxes) */}
            {account.fields && account.fields.length > 0 && (
              <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5">
                {account.fields.map((field, idx) => {
                  const parsed = parseProfileFieldLink(field);
                  if (parsed.href) {
                    return (
                      <a
                        key={idx}
                        href={parsed.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => {
                          e.preventDefault();
                          openInAppLink({ url: parsed.href!, title: parsed.label });
                        }}
                        className="inline-flex items-center gap-1.5 max-w-full text-[0.9375rem] text-[#16794a] dark:text-[#34D399] font-bold hover:underline bg-transparent border-0 p-0 transition-colors"
                      >
                        <LinkIcon className="w-4 h-4 shrink-0 opacity-80" />
                        <span className="truncate">{parsed.label}</span>
                        {parsed.verified ? (
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                        ) : (
                          <ExternalLink className="w-3.5 h-3.5 opacity-70 shrink-0" />
                        )}
                      </a>
                    );
                  }

                  if (!parsed.label && !parsed.plainText) return null;
                  return (
                    <TranslatableProfilePlainField
                      key={idx}
                      label={parsed.label}
                      plainText={parsed.plainText}
                      verified={parsed.verified}
                      cacheKey={`own-profile-field:${account.id}:${idx}`}
                      session={sessions.mastodon}
                    />
                  );
                })}
              </div>
            )}

            {/* Metrics */}
            <div className="mt-4 grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setActiveSubTab('posts')}
                className="rounded-xl bg-[#EEF3F8] dark:bg-[#151E27] hover:bg-[#E2EBF4] dark:hover:bg-[#1B2632] border border-slate-200 dark:border-slate-800 py-2.5 px-2 text-center transition-colors"
              >
                <p className="font-display font-extrabold text-[1.0625rem] text-slate-900 dark:text-white tabular-nums">
                  {account.statuses_count.toLocaleString(locale)}
                </p>
                <p className="text-[0.75rem] font-medium text-slate-600 dark:text-slate-400">
                  {t.profilePostsStat}
                </p>
              </button>
              <button
                type="button"
                onClick={() => setFollowModalTab('following')}
                className="rounded-xl bg-[#EEF3F8] dark:bg-[#151E27] hover:bg-[#E2EBF4] dark:hover:bg-[#1B2632] border border-slate-200 dark:border-slate-800 py-2.5 px-2 text-center transition-colors"
              >
                <p className="font-display font-extrabold text-[1.0625rem] text-slate-900 dark:text-white tabular-nums">
                  {(followDirectory
                    ? followDirectory.following.length
                    : account.following_count
                  ).toLocaleString(locale)}
                </p>
                <p className="text-[0.75rem] font-medium text-slate-600 dark:text-slate-400">
                  {t.profileFollowingStat}
                </p>
              </button>
              <button
                type="button"
                onClick={() => setFollowModalTab('followers')}
                className="rounded-xl bg-[#EEF3F8] dark:bg-[#151E27] hover:bg-[#E2EBF4] dark:hover:bg-[#1B2632] border border-slate-200 dark:border-slate-800 py-2.5 px-2 text-center transition-colors"
              >
                <p className="font-display font-extrabold text-[1.0625rem] text-slate-900 dark:text-white tabular-nums">
                  {(followDirectory
                    ? followDirectory.followers.length
                    : account.followers_count
                  ).toLocaleString(locale)}
                </p>
                <p className="text-[0.75rem] font-medium text-slate-600 dark:text-slate-400">
                  {t.profileFollowersStat}
                </p>
              </button>
            </div>
          </div>
        </section>

        {/* CONTAS CONECTADAS (Mastodon & WriteFreely) */}
        <section className="mx-3.5 mt-3.5 bg-white dark:bg-[#151E27] rounded-2xl border border-[#CBD5E1] dark:border-[#24303C] overflow-hidden shadow-2xs">
          <button
            type="button"
            onClick={() => setConnectionsOpen((prev) => !prev)}
            className="w-full px-4 py-3.5 flex items-center justify-between gap-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-[#EBF7F1] dark:bg-[#16794a]/25 text-[#16794a] dark:text-[#34D399] flex items-center justify-center shrink-0">
                <Link2 className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="font-display font-bold text-[0.9375rem] text-slate-900 dark:text-white">
                  {t.profileConnectionsTitle}
                </p>
                <p className="text-[0.75rem] text-slate-600 dark:text-slate-400 truncate">
                  {connectedCount}/2 · Mastodon & WriteFreely
                </p>
              </div>
            </div>
            {connectionsOpen ? (
              <ChevronUp className="w-4 h-4 text-slate-500 shrink-0" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
            )}
          </button>

          {connectionsOpen && (
            <div className="px-4 pb-4 pt-1 border-t border-slate-200 dark:border-slate-800 space-y-3">
              {/* 1. Mastodon */}
              <div className="rounded-xl bg-[#F8FAFC] dark:bg-[#10171E] border border-slate-200 dark:border-slate-800 p-3 space-y-2.5">
                <div className="flex items-start gap-2.5">
                  <div className="w-9 h-9 rounded-lg bg-[#16794a] text-white flex items-center justify-center shrink-0">
                    <Globe className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-display font-bold text-[0.9375rem] text-slate-900 dark:text-white">
                        Mastodon
                      </span>
                      {mastodon && (
                        <span className="px-2 py-0.5 rounded-full bg-[#EBF7F1] dark:bg-[#16794a]/30 text-[#115E39] dark:text-[#86EFAC] text-[0.6875rem] font-bold">
                          {t.profilePrimaryBadge}
                        </span>
                      )}
                    </div>
                    <p className="text-[0.75rem] font-mono text-slate-600 dark:text-slate-400 truncate">
                      {mastodon ? `@${mastodon.account.acct}` : t.profileNotConnected}
                    </p>
                  </div>
                </div>

                {mastodon ? (
                  confirmDisconnect === 'mastodon' ? (
                    <div className="rounded-lg bg-rose-50 dark:bg-rose-950/35 border border-rose-200 dark:border-rose-900 p-2.5 space-y-2">
                      <p className="text-[0.75rem] text-rose-900 dark:text-rose-200">
                        {t.profileSignOutMastodonConfirm}
                      </p>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmDisconnect(null);
                            onDisconnectProvider('mastodon');
                          }}
                          className="flex-1 py-1.5 rounded-lg bg-rose-600 text-white text-[0.75rem] font-semibold"
                        >
                          {t.profileConfirmSignOut}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDisconnect(null)}
                          className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-[#CBD5E1] dark:border-[#2D3B49] text-[0.75rem] font-semibold"
                        >
                          {t.cancel}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          onNavigateOverlay({ type: 'connect-account', provider: 'mastodon' })
                        }
                        className="flex-1 py-1.5 px-2.5 rounded-lg bg-white dark:bg-slate-800 border border-[#CBD5E1] dark:border-[#2D3B49] text-[0.75rem] font-semibold text-slate-800 dark:text-slate-200"
                      >
                        {t.switchAccount}
                      </button>
                      <button
                        type="button"
                        onClick={() => setSignupProvider('mastodon')}
                        className="py-1.5 px-2.5 rounded-lg bg-[#EBF7F1] dark:bg-[#16794a]/25 text-[#115E39] dark:text-[#86EFAC] text-[0.75rem] font-semibold inline-flex items-center gap-1"
                      >
                        <UserPlus className="w-3 h-3" />
                        <span>{t.connectCreateAccount}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDisconnect('mastodon')}
                        className="py-1.5 px-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-950/60 border border-rose-200 dark:border-rose-900/60 text-rose-700 dark:text-rose-300 text-[0.75rem] font-semibold inline-flex items-center gap-1 transition-colors"
                      >
                        <LogOut className="w-3 h-3 shrink-0" />
                        <span>{t.disconnect}</span>
                      </button>
                    </div>
                  )
                ) : (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        onNavigateOverlay({ type: 'connect-account', provider: 'mastodon' })
                      }
                      className="flex-1 py-1.5 px-2.5 rounded-lg bg-[#16794a] text-white text-[0.75rem] font-semibold inline-flex items-center justify-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{t.connectBtnConnect}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSignupProvider('mastodon')}
                      className="py-1.5 px-2.5 rounded-lg bg-white dark:bg-slate-800 border border-[#CBD5E1] dark:border-[#2D3B49] text-[0.75rem] font-semibold text-slate-800 dark:text-slate-200"
                    >
                      {t.connectCreateAccount}
                    </button>
                  </div>
                )}
              </div>

              {/* 2. WriteFreely (Blog / Artigos) */}
              <div className="rounded-xl bg-[#F8FAFC] dark:bg-[#10171E] border border-slate-200 dark:border-slate-800 p-3 space-y-2.5">
                <div className="flex items-start gap-2.5">
                  <div className="w-9 h-9 rounded-lg bg-[#1351B4] text-white flex items-center justify-center shrink-0">
                    <FileText className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="font-display font-bold text-[0.9375rem] text-slate-900 dark:text-white">
                        WriteFreely
                      </span>
                      <span className="text-[0.6875rem] font-semibold text-slate-500 dark:text-slate-400">
                        · {t.loginArticlesRole}
                      </span>
                    </div>
                    <p className="text-[0.75rem] text-slate-600 dark:text-slate-400 truncate">
                      {sessions.writefreely
                        ? `@${sessions.writefreely.account.username}@${sessions.writefreely.account.host}`
                        : t.profileNotConnected}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  {sessions.writefreely ? (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          onNavigateOverlay({ type: 'connect-account', provider: 'writefreely' })
                        }
                        className="flex-1 py-1.5 px-2.5 rounded-lg bg-white dark:bg-slate-800 border border-[#CBD5E1] dark:border-[#2D3B49] text-[0.75rem] font-semibold text-slate-800 dark:text-slate-200"
                      >
                        {t.switchAccount}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDisconnectProvider('writefreely')}
                        className="py-1.5 px-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-950/60 border border-rose-200 dark:border-rose-900/60 text-rose-700 dark:text-rose-300 text-[0.75rem] font-semibold inline-flex items-center gap-1 transition-colors"
                      >
                        <LogOut className="w-3 h-3 shrink-0" />
                        <span>{t.disconnect}</span>
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          onNavigateOverlay({ type: 'connect-account', provider: 'writefreely' })
                        }
                        className="flex-1 py-1.5 px-2.5 rounded-lg bg-[#1351B4] text-white text-[0.75rem] font-semibold inline-flex items-center justify-center gap-1"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>{t.connectBtnConnect}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setSignupProvider('writefreely')}
                        className="py-1.5 px-2.5 rounded-lg bg-white dark:bg-slate-800 border border-[#CBD5E1] dark:border-[#2D3B49] text-[0.75rem] font-semibold text-slate-800 dark:text-slate-200"
                      >
                        {t.connectCreateAccount}
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Minimalist & discreet Language Filter for Mural */}
        <div className="mx-3.5 mt-2.5 px-3.5 py-2.5 bg-white dark:bg-[#151E27] rounded-2xl border border-[#CBD5E1] dark:border-[#24303C] flex items-center justify-between gap-3 shadow-2xs">
          <label
            htmlFor="dora-mural-content-lang"
            className="flex items-center gap-2 text-[0.8125rem] font-semibold text-slate-700 dark:text-slate-300 min-w-0"
          >
            <Globe className="w-4 h-4 text-[#16794a] dark:text-[#34D399] shrink-0" />
            <span className="truncate">{t.contentLanguage}</span>
          </label>
          <select
            id="dora-mural-content-lang"
            value={contentLang}
            onChange={(e) => handleChangeContentLang(e.target.value)}
            className="h-8 px-2.5 rounded-lg bg-[#EEF3F8] dark:bg-[#10171E] border border-[#CBD5E1] dark:border-[#2D3B49] text-[0.8125rem] font-semibold text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#16794a]"
          >
            {CONTENT_LANGUAGE_OPTIONS.map((opt) => (
              <option key={opt.code} value={opt.code}>
                {opt.code === 'all' ? t.allLanguages : opt.nativeLabel}
              </option>
            ))}
          </select>
        </div>

        {/* SUB-TABS: Minhas Postagens | Salvos | Atividades (matching reference card layout) */}
        <div className="mx-3.5 mt-3.5 bg-white dark:bg-[#10171E] rounded-2xl border border-[#CBD5E1] dark:border-[#24303C] grid grid-cols-3 overflow-hidden shadow-2xs">
          <button
            type="button"
            onClick={() => setActiveSubTab('posts')}
            className={`py-3.5 px-1.5 text-[0.75rem] sm:text-[0.875rem] font-semibold border-b-2 transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap ${
              activeSubTab === 'posts'
                ? 'border-[#16794a] text-[#16794a] dark:border-[#34D399] dark:text-[#34D399]'
                : 'border-transparent text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/40'
            }`}
          >
            <MessageCircle className="w-4 h-4 shrink-0" />
            <span className="truncate">{t.profileMyPostsTab}</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveSubTab('saved')}
            className={`py-3.5 px-1.5 text-[0.75rem] sm:text-[0.875rem] font-semibold border-b-2 transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap ${
              activeSubTab === 'saved'
                ? 'border-[#16794a] text-[#16794a] dark:border-[#34D399] dark:text-[#34D399]'
                : 'border-transparent text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/40'
            }`}
          >
            <Bookmark className="w-4 h-4 shrink-0" />
            <span className="truncate">{t.profileSavedTab}</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveSubTab('activities')}
            className={`py-3.5 px-1.5 text-[0.75rem] sm:text-[0.875rem] font-semibold border-b-2 transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap ${
              activeSubTab === 'activities'
                ? 'border-[#16794a] text-[#16794a] dark:border-[#34D399] dark:text-[#34D399]'
                : 'border-transparent text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/40'
            }`}
          >
            <Bell className="w-4 h-4 shrink-0" />
            <span className="truncate">
              {locale.startsWith('en')
                ? 'Activity'
                : locale.startsWith('es')
                  ? 'Actividad'
                  : locale.startsWith('zh')
                    ? '活动'
                    : 'Atividades'}
            </span>
          </button>
        </div>

        {/* TAB 1: MINHAS POSTAGENS (UNIFIED CHRONOLOGICAL FEED: NOTES + PHOTOS + VIDEOS + ARTICLES) */}
        {activeSubTab === 'posts' && (
          <div className="p-3.5 space-y-3">
            {postsError && (
              <div className="flex items-start gap-2.5 rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/60 p-3.5 text-rose-800 dark:text-rose-200 text-[0.875rem]">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <p>{postsError}</p>
              </div>
            )}

            {loadingPosts && unifiedOwnFeed.length === 0 ? (
              <OrganizingLoader />
            ) : unifiedOwnFeed.length === 0 ? (
              <div className="py-10 text-center bg-white dark:bg-[#151E27] rounded-2xl border border-[#CBD5E1] dark:border-[#24303C] p-5">
                <p className="font-display font-bold text-[1rem] text-slate-900 dark:text-white">
                  {t.profileNoPostsTitle}
                </p>
                <p className="text-[0.875rem] text-slate-600 dark:text-slate-400 mt-1">
                  {t.profileNoPostsDesc}
                </p>
              </div>
            ) : (
              unifiedOwnFeed.map((item) => {
                if (item.kind === 'article') {
                  return (
                    <ProfileWriteFreelyArticleItem
                      key={item.dedupeKey}
                      article={item.article}
                      authorAvatar={account.avatar || ''}
                      authorName={item.article.authorName || account.display_name}
                      mastodonSession={sessions.mastodon}
                      onShowToast={onShowToast}
                    />
                  );
                }

                return (
                  <ProfileStatusItem
                    key={item.dedupeKey}
                    status={item.status}
                    source="mastodon"
                    mastodonSession={sessions.mastodon}
                    sourceSession={sessions.mastodon}
                    showAuthorAvatar
                    onOpenPostDetail={(st) =>
                      onNavigateOverlay({
                        type: 'post-detail',
                        status: st,
                      })
                    }
                    onOpenFullscreen={(images, index, st) =>
                      setFullscreenState({ images, index, status: st, source: 'mastodon' })
                    }
                    onSearchTag={(tag) =>
                      onNavigateOverlay({ type: 'search', initialQuery: tag })
                    }
                    onToggleLike={(display) => void handleToggleLikeStatus(display, 'mastodon')}
                    onToggleRepost={(display) => void handleToggleRepostStatus(display, 'mastodon')}
                    onToggleBookmark={(display) =>
                      void handleToggleBookmarkStatus(display, 'mastodon')
                    }
                    onShare={(display) => void handleShareStatus(display)}
                    onEdited={(updated) =>
                      setMastoPosts((prev) =>
                        prev.map((p) =>
                          p.id === updated.id
                            ? { ...p, ...updated }
                            : p.reblog?.id === updated.id
                              ? { ...p, reblog: { ...p.reblog, ...updated } }
                              : p
                        )
                      )
                    }
                    onDeleted={(deletedId) =>
                      setMastoPosts((prev) =>
                        prev.filter((p) => p.id !== deletedId && p.reblog?.id !== deletedId)
                      )
                    }
                    onMutedAccount={(accId) =>
                      setMastoPosts((prev) =>
                        prev.filter((p) => (p.reblog || p).account.id !== accId)
                      )
                    }
                    onShowToast={onShowToast}
                  />
                );
              })
            )}
          </div>
        )}

        {/* TAB 2: SALVOS */}
        {activeSubTab === 'saved' && (
          <div className="p-3.5 space-y-3">
            {loadingSaved && bookmarks.length === 0 ? (
              <OrganizingLoader />
            ) : bookmarks.length === 0 ? (
              <div className="py-10 text-center bg-white dark:bg-[#151E27] rounded-2xl border border-[#CBD5E1] dark:border-[#24303C] p-5">
                <Bookmark className="w-8 h-8 text-slate-400 mx-auto mb-2" />
                <p className="font-display font-bold text-[1rem] text-slate-900 dark:text-white">
                  {t.profileNoSavedTitle}
                </p>
                <p className="text-[0.875rem] text-slate-600 dark:text-slate-400 mt-1">
                  {t.profileNoSavedDesc}
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {bookmarks.map((s) => (
                  <ProfileStatusItem
                    key={s.id}
                    status={s}
                    source="mastodon"
                    mastodonSession={sessions.mastodon}
                    sourceSession={sessions.mastodon}
                    showAuthorAvatar
                    onOpenPostDetail={(st) =>
                      onNavigateOverlay({ type: 'post-detail', status: st })
                    }
                    onOpenFullscreen={(images, index, st) =>
                      setFullscreenState({ images, index, status: st, source: 'mastodon' })
                    }
                    onSearchTag={(tag) =>
                      onNavigateOverlay({ type: 'search', initialQuery: tag })
                    }
                    onToggleLike={(display) => void handleToggleLikeStatus(display, 'mastodon')}
                    onToggleRepost={(display) =>
                      void handleToggleRepostStatus(display, 'mastodon')
                    }
                    onToggleBookmark={(display) =>
                      void handleToggleBookmarkStatus(display, 'mastodon')
                    }
                    onShare={(display) => void handleShareStatus(display)}
                    onEdited={(updated) =>
                      setBookmarks((prev) =>
                        prev.map((b) => (b.id === updated.id ? { ...b, ...updated } : b))
                      )
                    }
                    onDeleted={(deletedId) =>
                      setBookmarks((prev) => prev.filter((b) => b.id !== deletedId))
                    }
                    onMutedAccount={(accId) =>
                      setBookmarks((prev) => prev.filter((b) => b.account.id !== accId))
                    }
                    onShowToast={onShowToast}
                  />
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 3: ATIVIDADES */}
        {activeSubTab === 'activities' && (
          <div className="p-3.5">
            {loadingActivities && activities.length === 0 ? (
              <OrganizingLoader />
            ) : activities.length === 0 ? (
              <div className="py-10 text-center bg-white dark:bg-[#151E27] rounded-2xl border border-[#CBD5E1] dark:border-[#24303C] p-5">
                <Bell className="w-8 h-8 text-slate-400 mx-auto mb-2" />
                <p className="font-display font-bold text-[1rem] text-slate-900 dark:text-white">
                  Nenhuma atividade recente
                </p>
                <p className="text-[0.875rem] text-slate-600 dark:text-slate-400 mt-1">
                  Suas curtidas, compartilhamentos, publicações e interações aparecerão aqui.
                </p>
              </div>
            ) : (
              <div className="bg-white dark:bg-[#151E27] rounded-2xl border border-[#CBD5E1] dark:border-[#24303C] divide-y divide-slate-100 dark:divide-slate-800/80 overflow-hidden shadow-2xs">
                {activities.map((item) => {
                  const dotColor = 'bg-[#16794a]';

                  const maskSensitiveText = Boolean(item.sensitive) && !showSensitiveAuto;
                  const displayLine = maskSensitiveText
                    ? item.spoilerText?.trim()
                      ? `Conteúdo sensível · ${item.spoilerText.trim()}`
                      : 'Conteúdo sensível · Toque para abrir'
                    : item.text;

                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={item.onOpen}
                      className="w-full px-4 py-3.5 flex items-center gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <span
                        className={`w-2.5 h-2.5 rounded-full shrink-0 ${dotColor}`}
                        aria-hidden="true"
                      />
                      <span
                        className={`min-w-0 flex-1 truncate text-[0.875rem] leading-snug ${
                          maskSensitiveText
                            ? 'text-slate-500 dark:text-slate-400 italic'
                            : 'text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {displayLine}
                      </span>
                      <span className="shrink-0 flex items-center gap-2.5 text-[0.75rem] text-slate-400 dark:text-slate-500">
                        <span>{item.network}</span>
                        {item.createdAtIso && (
                          <span className="tabular-nums min-w-[24px] text-right">
                            {formatRelativeTimePtBr(item.createdAtIso)}
                          </span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* EDIT PROFILE MODAL */}
      {editOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="absolute inset-0 z-50 bg-black/55 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setEditOpen(false)}
        >
          <div
            className="w-full max-h-[92%] bg-white dark:bg-[#10171E] rounded-t-3xl sm:rounded-3xl border border-[#CBD5E1] dark:border-[#24303C] shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <header className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="font-display font-extrabold text-[1.125rem] text-slate-900 dark:text-white">
                {t.profileEditModalTitle}
              </h2>
              <button
                type="button"
                onClick={() => setEditOpen(false)}
                aria-label={t.close}
                className="w-9 h-9 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-700 dark:text-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </header>

            <form onSubmit={handleSaveProfile} className="flex-1 overflow-y-auto p-5 space-y-3.5">
              {/* Custom Avatar File Picker */}
              <div>
                <label className="block text-[0.8125rem] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  {t.profileAvatarLabel}
                </label>
                <input
                  ref={avatarInputRef}
                  type="file"
                  accept="image/*"
                  onChange={(e) => setEditAvatarFile(e.target.files?.[0] || null)}
                  className="hidden"
                />
                <div className="flex items-center gap-2 p-2 rounded-xl bg-slate-50 dark:bg-[#1E252B] border border-[#CBD5E1] dark:border-[#2D3B49]">
                  <button
                    type="button"
                    onClick={() => avatarInputRef.current?.click()}
                    className="px-3 py-1.5 rounded-lg bg-[#EBF7F1] dark:bg-[#16794a]/30 text-[#115E39] dark:text-[#86EFAC] text-[0.75rem] font-semibold inline-flex items-center gap-1.5 shrink-0"
                  >
                    <Paperclip className="w-3.5 h-3.5" />
                    <span>{t.videosChooseFile}</span>
                  </button>
                  <span className="text-[0.8125rem] text-slate-600 dark:text-slate-400 truncate select-none no-underline">
                    {editAvatarFile ? editAvatarFile.name : t.videosNoFileChosen}
                  </span>
                </div>
              </div>

              {/* Custom Header File Picker */}
              <div>
                <label className="block text-[0.8125rem] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  {t.profileHeaderLabel}
                </label>
                <input
                  ref={headerInputRef}
                  type="file"
                  accept="image/*"
                  onChange={(e) => setEditHeaderFile(e.target.files?.[0] || null)}
                  className="hidden"
                />
                <div className="flex items-center gap-2 p-2 rounded-xl bg-slate-50 dark:bg-[#1E252B] border border-[#CBD5E1] dark:border-[#2D3B49]">
                  <button
                    type="button"
                    onClick={() => headerInputRef.current?.click()}
                    className="px-3 py-1.5 rounded-lg bg-[#EBF7F1] dark:bg-[#16794a]/30 text-[#115E39] dark:text-[#86EFAC] text-[0.75rem] font-semibold inline-flex items-center gap-1.5 shrink-0"
                  >
                    <Paperclip className="w-3.5 h-3.5" />
                    <span>{t.videosChooseFile}</span>
                  </button>
                  <span className="text-[0.8125rem] text-slate-600 dark:text-slate-400 truncate select-none no-underline">
                    {editHeaderFile ? editHeaderFile.name : t.videosNoFileChosen}
                  </span>
                </div>
              </div>

              <div>
                <label className="block text-[0.8125rem] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  {t.profileDisplayNameLabel}
                </label>
                <input
                  type="text"
                  value={editDisplayName}
                  onChange={(e) => setEditDisplayName(e.target.value)}
                  required
                  className="w-full h-11 px-3.5 rounded-xl bg-slate-50 dark:bg-[#1E252B] border border-[#CBD5E1] dark:border-[#2D3B49] text-[0.9375rem] text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-[0.8125rem] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  {t.profileBioLabel}
                </label>
                <textarea
                  rows={3}
                  value={editBio}
                  onChange={(e) => setEditBio(e.target.value)}
                  className="w-full p-3 rounded-xl bg-slate-50 dark:bg-[#1E252B] border border-[#CBD5E1] dark:border-[#2D3B49] text-[0.9375rem] text-slate-900 dark:text-white"
                />
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-[0.8125rem] font-semibold text-slate-700 dark:text-slate-300">
                    {t.profileLinksLabel}
                  </label>
                  {editFields.length < 4 && (
                    <button
                      type="button"
                      onClick={() => setEditFields((prev) => [...prev, { name: '', value: '' }])}
                      className="text-[0.75rem] font-bold text-[#16794a] dark:text-[#34D399]"
                    >
                      +
                    </button>
                  )}
                </div>

                {editFields.map((f, idx) => (
                  <div key={idx} className="grid grid-cols-5 gap-2">
                    <input
                      type="text"
                      value={f.name}
                      onChange={(e) =>
                        setEditFields((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, name: e.target.value } : item
                          )
                        )
                      }
                      placeholder={t.profileLinkNamePlaceholder}
                      className="col-span-2 h-10 px-2.5 rounded-xl bg-slate-50 dark:bg-[#1E252B] border border-[#CBD5E1] dark:border-[#2D3B49] text-[0.8125rem] text-slate-900 dark:text-white"
                    />
                    <input
                      type="text"
                      value={f.value}
                      onChange={(e) =>
                        setEditFields((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, value: e.target.value } : item
                          )
                        )
                      }
                      placeholder={t.profileLinkValuePlaceholder}
                      className="col-span-3 h-10 px-2.5 rounded-xl bg-slate-50 dark:bg-[#1E252B] border border-[#CBD5E1] dark:border-[#2D3B49] text-[0.8125rem] text-slate-900 dark:text-white"
                    />
                  </div>
                ))}
              </div>

              <button
                type="submit"
                disabled={savingProfile}
                className="w-full h-12 rounded-xl bg-[#16794a] hover:bg-[#115E39] text-white font-display font-bold text-[0.9375rem] flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {savingProfile && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>{savingProfile ? t.saving : t.profileSaveChanges}</span>
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Quick Create Account Modal for any of the 4 networks */}
      {signupProvider && (
        <FediverseGuideModal
          initialProvider={signupProvider}
          onlySignupPicker
          onClose={() => setSignupProvider(null)}
        />
      )}

      {/* Fullscreen Photo Lightbox with Pinch-to-Zoom */}
      {fullscreenState && (
        <PhotoLightbox
          images={fullscreenState.images}
          index={fullscreenState.index}
          onChangeIndex={(nextIdx) =>
            setFullscreenState((prev) => (prev ? { ...prev, index: nextIdx } : null))
          }
          onClose={() => setFullscreenState(null)}
          onSingleTapLike={() =>
            void handleToggleLikeStatus(fullscreenState.status, fullscreenState.source, true)
          }
        />
      )}

      {/* Unified Following / Followers Modal across all connected accounts */}
      <UnifiedFollowListModal
        open={followModalTab !== null}
        initialTab={followModalTab || 'following'}
        accountDisplayName={account.display_name || account.username}
        accountHandle={
          account.acct.includes('@')
            ? `@${account.acct}`
            : mastodon
              ? `@${account.username}@${getHostFromOrigin(mastodon.instanceOrigin)}`
              : `@${account.username}`
        }
        accountAvatar={account.avatar || ''}
        sessions={sessions}
        directory={followDirectory}
        loadingDirectory={loadingFollowDirectory}
        onDirectoryUpdated={setFollowDirectory}
        onRefreshDirectory={loadFollowDirectory}
        onNavigateOverlay={onNavigateOverlay}
        onShowToast={onShowToast}
        onClose={() => setFollowModalTab(null)}
      />
    </div>
  );
}
