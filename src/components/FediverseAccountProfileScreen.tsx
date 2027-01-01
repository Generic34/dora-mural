import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  UserPlus,
  UserCheck,
  Loader2,
  Repeat2,
  Link as LinkIcon,
  CheckCircle2,
  ExternalLink,
} from 'lucide-react';
import {
  MastodonAccount,
  MastodonMediaAttachment,
  MastodonRelationship,
  MastodonSession,
  MastodonStatus,
} from '../types/fediverse';
import {
  fetchAccountRelationships,
  fetchAccountStatuses,
  resolveAccountOnSessionInstance,
  toggleFollowAccount,
  toggleStatusBookmark,
  toggleStatusFavourite,
  toggleStatusReblog,
} from '../services/fediverseApi';
import { getHostFromOrigin } from '../services/fediverseStorage';
import { Avatar } from './BrandAssets';
import { PostActionBar } from './PostActionBar';
import { stopPostSpeech } from '../services/voiceAiAssistantService';
import { PostOverflowMenu } from './PostOverflowMenu';
import { LinkPreviewCard } from './LinkPreviewCard';
import { PhotoLightbox } from './PhotoLightbox';
import { SensitiveMediaGate, SensitiveSpoilerGate } from './SensitiveContentGate';
import { TranslatedBadge, usePostTranslation } from './TranslatableBlock';
import { useI18n } from '../i18n/I18nContext';
import {
  formatCleanLinkLabel,
  formatRelativeTimePtBr,
  htmlToPlainText,
  isSafeHttpUrl,
  SafeFediverseHtml,
} from '../utils/safeHtml';
import { openInAppLink } from '../utils/inAppBrowser';
import { getShareCopiedToast, shareExternally } from '../utils/shareUtils';
import { OrganizingLoader } from './OrganizingLoader';

function parseAccountFieldLink(field: {
  name: string;
  value: string;
  verified_at?: string | null;
}): { label: string; href: string | null; plainText: string; verified: boolean } {
  const rawName = htmlToPlainText(field.name || '').trim();
  const valueHtml = field.value || '';
  const hrefMatch = valueHtml.match(/href\s*=\s*["']([^"']+)["']/i);
  const plainText = htmlToPlainText(valueHtml).trim();
  const urlInTextMatch = plainText.match(/https?:\/\/[^\s<>"']+/i);
  const candidateHref = hrefMatch?.[1] || urlInTextMatch?.[0] || null;
  const safeHref = isSafeHttpUrl(candidateHref);

  if (safeHref) {
    const cleanLabel =
      rawName && !/^https?:\/\//i.test(rawName) ? rawName : formatCleanLinkLabel(safeHref);
    return {
      label: cleanLabel,
      href: safeHref,
      plainText,
      verified: Boolean(field.verified_at),
    };
  }
  return {
    label: rawName,
    href: null,
    plainText,
    verified: Boolean(field.verified_at),
  };
}

function AccountBioWithTranslation({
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
      className="mt-2.5 text-[0.875rem] text-slate-800 dark:text-slate-200 leading-relaxed break-words overflow-hidden"
    >
      {isTranslated ? (
        <p className="whitespace-pre-wrap break-words">{tr.translatedText}</p>
      ) : (
        <SafeFediverseHtml html={html} />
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

function AccountPlainFieldWithTranslation({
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
      className="inline-flex flex-col max-w-full text-[0.875rem] text-slate-700 dark:text-slate-300 bg-transparent border-0 p-0"
    >
      <div className="inline-flex items-center gap-1 max-w-full">
        {label && <span className="font-bold shrink-0">{label}:</span>}
        {plainText && (
          <span className="font-bold break-words">
            {isTranslated ? tr.translatedText : plainText}
          </span>
        )}
        {verified && (
          <CheckCircle2 className="w-3.5 h-3.5 text-[#16794a] dark:text-[#34D399] shrink-0" />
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

interface FediverseAccountProfileScreenProps {
  session: MastodonSession | null;
  account: MastodonAccount;
  onBack: () => void;
  onOpenPostDetail?: (status: MastodonStatus) => void;
  onSearchTag?: (tag: string) => void;
  onRequireMastodonLogin?: () => void;
  onFollowChanged: () => void;
  onShowToast: (msg: string) => void;
}

const FOLLOWING_CACHE_SESSION_KEY = 'dora_mural_following_cache_v6';

function normalizeFullFediverseHandle(
  acc: Pick<MastodonAccount, 'username' | 'acct' | 'url'>,
  fallbackOrigin?: string
): string {
  const fallbackHost = fallbackOrigin ? getHostFromOrigin(fallbackOrigin).toLowerCase() : '';
  const rawAcct = String(acc.acct || '').trim().toLowerCase().replace(/^@+/, '');
  const rawUser = String(acc.username || '').trim().toLowerCase().replace(/^@+/, '');
  if (rawAcct.includes('@')) {
    const [u, h] = rawAcct.split('@');
    const cleanU = (u || '').trim();
    const cleanH = (h || fallbackHost).trim();
    if (cleanU && cleanH) return `${cleanU}@${cleanH}`;
  }
  let urlHost = '';
  if (acc.url) {
    try {
      urlHost = new URL(acc.url).hostname.toLowerCase();
    } catch {
      urlHost = '';
    }
  }
  const user = rawAcct || rawUser;
  const host = urlHost || fallbackHost;
  return user && host ? `${user}@${host}` : user;
}

function isHandleInCachedFollowing(handle: string, accountUrl?: string): boolean {
  if (!handle && !accountUrl) return false;
  try {
    const raw = window.sessionStorage.getItem(FOLLOWING_CACHE_SESSION_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { entries?: string[] };
    if (!Array.isArray(parsed.entries)) return false;
    const set = new Set(parsed.entries.map((e) => String(e).toLowerCase()));
    const cleanHandle = handle.toLowerCase();
    if (cleanHandle && (set.has(cleanHandle) || set.has(`acct:${cleanHandle}`))) {
      return true;
    }
    if (accountUrl) {
      const cleanUrl = accountUrl.trim().toLowerCase().replace(/\/+$/, '');
      if (set.has(`url:${cleanUrl}`)) return true;
    }
    return false;
  } catch {
    return false;
  }
}

function clearCachedFollowingSession(): void {
  try {
    window.sessionStorage.removeItem(FOLLOWING_CACHE_SESSION_KEY);
  } catch {
    // Ignore
  }
}

interface ProfileStatusCardProps {
  status: MastodonStatus;
  session: MastodonSession | null;
  onOpenPostDetail?: (status: MastodonStatus) => void;
  onOpenFullscreen: (images: MastodonMediaAttachment[], index: number) => void;
  onSearchTag?: (tag: string) => void;
  onToggleLike: (display: MastodonStatus) => void;
  onToggleRepost: (display: MastodonStatus) => void;
  onToggleBookmark: (display: MastodonStatus) => void;
  onShare: (display: MastodonStatus) => void;
  onEdited: (updated: MastodonStatus) => void;
  onDeleted: (deletedId: string) => void;
  onMutedAccount: (accId: string) => void;
  onShowToast: (msg: string) => void;
}

function ProfileStatusCard({
  status,
  session,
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
}: ProfileStatusCardProps) {
  const { t } = useI18n();
  const display = status.reblog || status;
  const plainText = useMemo(() => htmlToPlainText(display.content), [display.content]);
  const tr = usePostTranslation({
    text: plainText,
    session,
    statusId: display.id,
    sourceLang: display.language,
  });

  return (
    <article
      ref={tr.containerRef}
      className="bg-white dark:bg-[#151E27] rounded-2xl border border-[#CBD5E1] dark:border-[#24303C] p-4 space-y-2.5 shadow-2xs"
    >
      <div className="flex items-center justify-between gap-2 text-[0.75rem] text-slate-500 dark:text-slate-400">
        <div className="min-w-0 flex items-center gap-1.5 flex-1">
          <span className="truncate font-semibold text-slate-700 dark:text-slate-300">
            {display.account.display_name || display.account.username}
          </span>
          <span>·</span>
          <span className="shrink-0">{formatRelativeTimePtBr(display.created_at)}</span>
        </div>

        <PostOverflowMenu
          status={display}
          mastodonSession={session}
          sourceSession={session}
          onTranslate={() => void tr.translateNow()}
          isTranslated={tr.showTranslated}
          translating={tr.translating}
          onEdited={onEdited}
          onDeleted={onDeleted}
          onMutedAccount={onMutedAccount}
          onShowToast={onShowToast}
        />
      </div>

      {status.reblog && (
        <p className="text-[0.75rem] font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1">
          <Repeat2 className="w-3.5 h-3.5" />
          <span>
            {t.muralRepostedBy} {status.account.display_name}
          </span>
        </p>
      )}

      <SensitiveSpoilerGate
        spoilerText={display.spoiler_text}
        statusKey={`acc-prof-txt-${display.id}`}
      >
        <div
          role={onOpenPostDetail ? 'button' : undefined}
          tabIndex={onOpenPostDetail ? 0 : undefined}
          onClick={(e) => {
            if (!onOpenPostDetail) return;
            if ((e.target as HTMLElement).closest('a, button')) return;
            onOpenPostDetail(display);
          }}
          onKeyDown={(e) => {
            if (onOpenPostDetail && (e.key === 'Enter' || e.key === ' ')) {
              e.preventDefault();
              onOpenPostDetail(display);
            }
          }}
          className={`text-[0.9375rem] text-slate-900 dark:text-slate-100 leading-relaxed break-words ${
            onOpenPostDetail ? 'cursor-pointer' : ''
          }`}
        >
          {tr.showTranslated && tr.translatedText ? (
            <p className="whitespace-pre-wrap break-words">{tr.translatedText}</p>
          ) : (
            <SafeFediverseHtml html={display.content} onTagClick={onSearchTag} />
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

      {display.media_attachments && display.media_attachments.length > 0 && (
        <SensitiveMediaGate
          sensitive={display.sensitive}
          spoilerText={display.spoiler_text}
          statusKey={`acc-prof-img-${display.id}`}
          className="rounded-xl overflow-hidden"
        >
          <div className="grid grid-cols-1 gap-2">
            {display.media_attachments.map((m, idx) => {
              const src = isSafeHttpUrl(m.preview_url || m.url);
              if (!src) return null;
              return (
                <img
                  key={m.id || idx}
                  src={src}
                  alt={m.description || ''}
                  onClick={() => onOpenFullscreen(display.media_attachments, idx)}
                  className="w-full max-h-72 object-cover rounded-xl border border-slate-200 dark:border-slate-800 cursor-pointer"
                  loading="lazy"
                />
              );
            })}
          </div>
        </SensitiveMediaGate>
      )}

      {display.card && (!display.media_attachments || display.media_attachments.length === 0) && (
        <LinkPreviewCard card={display.card} />
      )}

      <PostActionBar
        favourited={display.favourited}
        favouritesCount={display.favourites_count}
        reblogged={display.reblogged}
        reblogsCount={display.reblogs_count}
        repliesCount={display.replies_count}
        bookmarked={display.bookmarked}
        readAloudId={`acc-prof:${display.id}`}
        readAloudText={
          tr.showTranslated && tr.translatedText ? tr.translatedText : display.content
        }
        onToggleLike={() => onToggleLike(display)}
        onToggleRepost={() => onToggleRepost(display)}
        onComment={() => onOpenPostDetail?.(display)}
        onShare={() => onShare(display)}
        onToggleBookmark={() => onToggleBookmark(display)}
      />
    </article>
  );
}

export function FediverseAccountProfileScreen({
  session,
  account,
  onBack,
  onOpenPostDetail,
  onSearchTag,
  onRequireMastodonLogin,
  onFollowChanged,
  onShowToast,
}: FediverseAccountProfileScreenProps) {
  const { t, locale } = useI18n();

  useEffect(() => {
    return () => {
      void stopPostSpeech();
    };
  }, []);

  const accountOrigin = useMemo(() => {
    if (account.url) {
      try {
        return new URL(account.url).origin;
      } catch {
        // Fallback below
      }
    }
    if (account.acct?.includes('@')) {
      const host = account.acct.split('@')[1]?.trim();
      if (host) return `https://${host}`;
    }
    return 'https://mastodon.social';
  }, [account.url, account.acct]);

  const normalizedHandle = useMemo(
    () => normalizeFullFediverseHandle(account, accountOrigin),
    [account, accountOrigin]
  );

  const isSelf = Boolean(
    session &&
      (account.id === session.account.id ||
        normalizeFullFediverseHandle(session.account, session.instanceOrigin) === normalizedHandle)
  );

  const cachedFollowingHit = useMemo(
    () =>
      !isSelf &&
      Boolean(session) &&
      isHandleInCachedFollowing(normalizedHandle, account.url),
    [isSelf, session, normalizedHandle, account.url]
  );

  const [relationship, setRelationship] = useState<MastodonRelationship | null>(() =>
    cachedFollowingHit
      ? {
          id: account.id,
          following: true,
          followed_by: false,
          requested: false,
          blocking: false,
          muting: false,
        }
      : null
  );
  const [checkingRelationship, setCheckingRelationship] = useState<boolean>(
    () => !isSelf && Boolean(session) && !cachedFollowingHit
  );
  const [resolvedTargetId, setResolvedTargetId] = useState<string | null>(null);
  const [statuses, setStatuses] = useState<MastodonStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [togglingFollow, setTogglingFollow] = useState(false);
  const [lightboxState, setLightboxState] = useState<{
    images: MastodonMediaAttachment[];
    index: number;
  } | null>(null);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    const loadRelationship = async (): Promise<{
      rel: MastodonRelationship | null;
      targetId: string | null;
    }> => {
      if (isSelf || !session) {
        return { rel: null, targetId: null };
      }

      const mastoHost = getHostFromOrigin(session.instanceOrigin).toLowerCase();
      const acctHost = getHostFromOrigin(accountOrigin).toLowerCase();
      const sameOrigin = mastoHost === acctHost && !account.id.startsWith('handle-');

      let resolvedId: string | null = sameOrigin ? account.id : null;
      if (!resolvedId) {
        const resolved = await resolveAccountOnSessionInstance(
          session,
          account,
          false,
          5000,
          controller.signal
        ).catch(() => null);
        if (resolved?.id) resolvedId = String(resolved.id);
      }

      const relsMap = resolvedId
        ? await fetchAccountRelationships(session, [resolvedId]).catch(
            () => ({} as Record<string, MastodonRelationship>)
          )
        : ({} as Record<string, MastodonRelationship>);

      return {
        rel: resolvedId ? relsMap[resolvedId] || null : null,
        targetId: resolvedId,
      };
    };

    const loadStatuses = async (): Promise<MastodonStatus[]> => {
      if (account.id.startsWith('handle-')) return [];
      return fetchAccountStatuses(session, account.id, 20, 5000, accountOrigin).catch(() => []);
    };

    const load = async () => {
      setLoading(true);
      if (!cachedFollowingHit && !isSelf && session) {
        setCheckingRelationship(true);
      }
      try {
        const [relResult, posts] = await Promise.all([loadRelationship(), loadStatuses()]);
        if (!active) return;
        setRelationship(relResult.rel);
        setResolvedTargetId(relResult.targetId);
        setStatuses(posts);
      } finally {
        if (active) {
          setLoading(false);
          setCheckingRelationship(false);
        }
      }
    };
    void load();
    return () => {
      active = false;
      controller.abort();
    };
  }, [session, account, isSelf, accountOrigin, normalizedHandle, cachedFollowingHit]);

  // Listen for live updates from PostDetail (e.g. reply count / like / repost changes)
  useEffect(() => {
    const handler = (ev: Event) => {
      const updated = (ev as CustomEvent<MastodonStatus>).detail;
      if (!updated?.id) return;
      setStatuses((prev) =>
        prev.map((p) => {
          if (p.id === updated.id) return { ...p, ...updated };
          if (p.reblog?.id === updated.id) return { ...p, reblog: { ...p.reblog, ...updated } };
          return p;
        })
      );
    };
    window.addEventListener('dora:status-updated', handler);
    return () => window.removeEventListener('dora:status-updated', handler);
  }, []);

  const requireMastodon = () => {
    onShowToast('Entre com sua conta Mastodon para interagir.');
    onRequireMastodonLogin?.();
  };

  const handleToggleFollow = async () => {
    if (isSelf || togglingFollow || checkingRelationship) return;
    if (!session) {
      requireMastodon();
      return;
    }
    setTogglingFollow(true);
    const currentlyFollowing = Boolean(relationship?.following);
    try {
      let targetId = resolvedTargetId || '';
      if (!targetId) {
        const resolved = await resolveAccountOnSessionInstance(session, account, false, 5000);
        targetId = resolved?.id || account.id;
      }
      const updated = await toggleFollowAccount(session, targetId, currentlyFollowing);
      setResolvedTargetId(targetId);
      setRelationship(updated);
      clearCachedFollowingSession();
      onFollowChanged();
      onShowToast(
        updated.following
          ? `${t.searchFollowing} @${account.username}.`
          : `@${account.username}`
      );
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : t.retry);
    } finally {
      setTogglingFollow(false);
    }
  };

  const patchStatus = (targetId: string, updater: (st: MastodonStatus) => MastodonStatus) => {
    setStatuses((prev) =>
      prev.map((p) => {
        if (p.id === targetId) return updater(p);
        if (p.reblog?.id === targetId) return { ...p, reblog: updater(p.reblog) };
        return p;
      })
    );
  };

  const handleToggleLike = async (display: MastodonStatus) => {
    if (!session) {
      requireMastodon();
      return;
    }
    const prevFav = Boolean(display.favourited);
    const prevCount = display.favourites_count;
    patchStatus(display.id, (cur) => ({
      ...cur,
      favourited: !prevFav,
      favourites_count: Math.max(0, cur.favourites_count + (!prevFav ? 1 : -1)),
    }));
    try {
      const updated = await toggleStatusFavourite(session, display.id, prevFav);
      patchStatus(display.id, (cur) => ({
        ...cur,
        favourited: updated.favourited,
        favourites_count: updated.favourites_count,
      }));
    } catch (err) {
      patchStatus(display.id, (cur) => ({
        ...cur,
        favourited: prevFav,
        favourites_count: prevCount,
      }));
      onShowToast(err instanceof Error ? err.message : t.retry);
    }
  };

  const handleToggleRepost = async (display: MastodonStatus) => {
    if (!session) {
      requireMastodon();
      return;
    }
    const prevReb = Boolean(display.reblogged);
    const prevCount = display.reblogs_count;
    patchStatus(display.id, (cur) => ({
      ...cur,
      reblogged: !prevReb,
      reblogs_count: Math.max(0, cur.reblogs_count + (!prevReb ? 1 : -1)),
    }));
    try {
      const updated = await toggleStatusReblog(session, display.id, prevReb);
      patchStatus(display.id, (cur) => ({
        ...cur,
        reblogged: updated.reblogged,
        reblogs_count: updated.reblogs_count,
      }));
    } catch (err) {
      patchStatus(display.id, (cur) => ({
        ...cur,
        reblogged: prevReb,
        reblogs_count: prevCount,
      }));
      onShowToast(err instanceof Error ? err.message : t.retry);
    }
  };

  const handleToggleBookmark = async (display: MastodonStatus) => {
    if (!session) {
      requireMastodon();
      return;
    }
    const prevSaved = Boolean(display.bookmarked);
    patchStatus(display.id, (cur) => ({ ...cur, bookmarked: !prevSaved }));
    try {
      const updated = await toggleStatusBookmark(session, display.id, prevSaved);
      patchStatus(display.id, (cur) => ({ ...cur, bookmarked: updated.bookmarked }));
    } catch (err) {
      patchStatus(display.id, (cur) => ({ ...cur, bookmarked: prevSaved }));
      onShowToast(err instanceof Error ? err.message : t.retry);
    }
  };

  const handleShare = async (display: MastodonStatus) => {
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
    }
  };

  const safeHeader = isSafeHttpUrl(account.header);

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#EEF3F8] dark:bg-[#0C1116]">
      <header className="shrink-0 dora-desktop-header border-b border-[#CBD5E1] dark:border-[#24303C] px-3 py-3 flex items-center gap-2">
        <button
          type="button"
          onClick={onBack}
          aria-label={t.back}
          className="w-9 h-9 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 flex items-center justify-center shrink-0"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <div className="min-w-0">
          <h1 className="font-display font-bold text-[1rem] text-slate-900 dark:text-white truncate">
            {account.display_name || account.username}
          </h1>
          <p className="text-[0.75rem] text-slate-500 dark:text-slate-400 truncate">
            @{account.acct}
          </p>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto pb-8">
        <div className="bg-white dark:bg-[#10171E] border-b border-[#CBD5E1] dark:border-[#24303C]">
          <div className="h-28 bg-gradient-to-br from-[#16794a] via-[#15803D] to-[#1351B4] overflow-hidden">
            {safeHeader && (
              <img
                src={safeHeader}
                alt=""
                className="w-full h-full object-cover"
              />
            )}
          </div>

          <div className="px-4 pb-4">
            {/* Avatar overlaps cover (-mt-10), while Mensagem and Seguir/Seguindo sit comfortably BELOW the cover edge (mt-3.5) matching ProfileTab */}
            <div className="relative z-10 flex items-start justify-between gap-3 mb-2.5">
              <div className="-mt-10 rounded-full ring-4 ring-white dark:ring-[#10171E] bg-white dark:bg-[#10171E] shrink-0">
                <Avatar
                  avatarKey={account.avatar}
                  name={account.display_name || account.username}
                  size={78}
                />
              </div>

              {!isSelf && !account.id.startsWith('handle-') && (
                <div className="mt-3.5 flex items-center gap-2 flex-wrap justify-end">
                  <button
                    type="button"
                    disabled={togglingFollow || checkingRelationship}
                    onClick={() => void handleToggleFollow()}
                    className={`h-9 px-3.5 rounded-full text-[0.8125rem] font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-65 shrink-0 ${
                      relationship?.following || checkingRelationship
                        ? 'bg-[#EEF1F4] dark:bg-slate-800 text-slate-900 dark:text-white hover:bg-slate-200 dark:hover:bg-slate-700'
                        : 'bg-[#16794a] hover:bg-[#115E39] text-white'
                    }`}
                  >
                    {checkingRelationship ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                        <span>...</span>
                      </>
                    ) : relationship?.following ? (
                      <>
                        <UserCheck className="w-4 h-4 shrink-0" />
                        <span>{t.searchFollowing}</span>
                      </>
                    ) : (
                      <>
                        <UserPlus className="w-4 h-4 shrink-0" />
                        <span>{t.searchFollow}</span>
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>

            <h2 className="font-display font-extrabold text-[1.25rem] text-slate-900 dark:text-white leading-tight break-words">
              {account.display_name || account.username}
            </h2>
            <p className="text-[0.8125rem] font-mono text-slate-600 dark:text-slate-400 break-all mt-0.5">
              @{account.acct}
            </p>

            {account.note && (
              <AccountBioWithTranslation
                html={account.note}
                cacheKey={`account-profile-bio:${account.id}:${account.acct}`}
                session={session}
              />
            )}

            {account.fields && account.fields.length > 0 && (
              <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5">
                {account.fields.map((field, idx) => {
                  const parsed = parseAccountFieldLink(field);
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
                        className="inline-flex items-center gap-1.5 max-w-full text-[0.875rem] text-[#16794a] dark:text-[#34D399] font-bold hover:underline bg-transparent border-0 p-0 transition-colors"
                      >
                        <LinkIcon className="w-3.5 h-3.5 shrink-0 opacity-80" />
                        <span className="truncate">{parsed.label}</span>
                        {parsed.verified ? (
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <ExternalLink className="w-3.5 h-3.5 opacity-70 shrink-0" />
                        )}
                      </a>
                    );
                  }
                  if (!parsed.label && !parsed.plainText) return null;
                  return (
                    <AccountPlainFieldWithTranslation
                      key={idx}
                      label={parsed.label}
                      plainText={parsed.plainText}
                      verified={parsed.verified}
                      cacheKey={`account-profile-field:${account.id}:${idx}`}
                      session={session}
                    />
                  );
                })}
              </div>
            )}

            <div className="mt-3.5 flex items-center gap-5 text-[0.8125rem]">
              <div>
                <span className="font-bold text-slate-900 dark:text-white tabular-nums">
                  {account.statuses_count.toLocaleString(locale)}
                </span>{' '}
                <span className="text-slate-600 dark:text-slate-400">{t.profilePostsStat}</span>
              </div>
              <div>
                <span className="font-bold text-slate-900 dark:text-white tabular-nums">
                  {account.following_count.toLocaleString(locale)}
                </span>{' '}
                <span className="text-slate-600 dark:text-slate-400">{t.profileFollowingStat}</span>
              </div>
              <div>
                <span className="font-bold text-slate-900 dark:text-white tabular-nums">
                  {account.followers_count.toLocaleString(locale)}
                </span>{' '}
                <span className="text-slate-600 dark:text-slate-400">{t.profileFollowersStat}</span>
              </div>
            </div>
          </div>
        </div>

        {/* Recent Posts with full interactive PostActionBar & Translate */}
        <div className="p-3.5 space-y-3">
          {loading ? (
            <OrganizingLoader />
          ) : statuses.length === 0 ? (
            <div className="bg-white dark:bg-[#151E27] rounded-2xl border border-[#CBD5E1] dark:border-[#24303C] p-6 text-center text-[0.875rem] text-slate-600 dark:text-slate-400">
              {t.profileNoPostsTitle}
            </div>
          ) : (
            statuses.map((st) => (
              <ProfileStatusCard
                key={st.id}
                status={st}
                session={session}
                onOpenPostDetail={onOpenPostDetail}
                onOpenFullscreen={(images, index) => setLightboxState({ images, index })}
                onSearchTag={onSearchTag}
                onToggleLike={(display) => void handleToggleLike(display)}
                onToggleRepost={(display) => void handleToggleRepost(display)}
                onToggleBookmark={(display) => void handleToggleBookmark(display)}
                onShare={(display) => void handleShare(display)}
                onEdited={(updated) => patchStatus(updated.id, () => updated)}
                onDeleted={(deletedId) =>
                  setStatuses((prev) =>
                    prev.filter((p) => p.id !== deletedId && p.reblog?.id !== deletedId)
                  )
                }
                onMutedAccount={(accId) =>
                  setStatuses((prev) => prev.filter((p) => (p.reblog || p).account.id !== accId))
                }
                onShowToast={onShowToast}
              />
            ))
          )}
        </div>
      </div>

      {lightboxState && (
        <PhotoLightbox
          images={lightboxState.images}
          index={lightboxState.index}
          onChangeIndex={(nextIdx) =>
            setLightboxState((prev) => (prev ? { ...prev, index: nextIdx } : null))
          }
          onClose={() => setLightboxState(null)}
        />
      )}
    </div>
  );
}
