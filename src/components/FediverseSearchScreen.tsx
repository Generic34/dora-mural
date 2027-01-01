import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Search,
  X,
  UserPlus,
  UserCheck,
  Hash,
  Loader2,
  AlertCircle,
  TrendingUp,
  Clock,
} from 'lucide-react';
import {
  FediverseSessions,
  MastodonAccount,
  MastodonMediaAttachment,
  MastodonRelationship,
  MastodonStatus,
} from '../types/fediverse';
import {
  fetchAccountRelationships,
  fetchTagTimeline,
  fetchTrendingStatusesPublic,
  fetchTrendingTags,
  searchMastodonFediverse,
  toggleFollowAccount,
  toggleStatusBookmark,
  toggleStatusFavourite,
  toggleStatusReblog,
} from '../services/fediverseApi';
import { Avatar } from './BrandAssets';
import { PostActionBar } from './PostActionBar';
import { PostOverflowMenu } from './PostOverflowMenu';
import { LinkPreviewCard } from './LinkPreviewCard';
import { OrganizingLoader } from './OrganizingLoader';
import { PhotoLightbox } from './PhotoLightbox';
import { SensitiveMediaGate, SensitiveSpoilerGate } from './SensitiveContentGate';
import { TranslatedBadge, usePostTranslation } from './TranslatableBlock';
import { stopPostSpeech } from '../services/voiceAiAssistantService';
import {
  addSearchHistoryItem,
  clearSearchHistory,
  loadSearchHistory,
  removeSearchHistoryItem,
} from '../utils/screenCache';
import {
  formatRelativeTimePtBr,
  htmlToPlainText,
  isSafeHttpUrl,
  SafeFediverseHtml,
} from '../utils/safeHtml';
import { getShareCopiedToast, shareExternally } from '../utils/shareUtils';
import { useI18n } from '../i18n/I18nContext';

interface FediverseSearchScreenProps {
  sessions: FediverseSessions;
  initialQuery?: string;
  onBack: () => void;
  onOpenAccountProfile: (account: MastodonAccount) => void;
  onOpenPostDetail?: (status: MastodonStatus, remoteOrigin?: string) => void;
  onFollowChanged?: () => void;
  onRequireMastodonLogin?: () => void;
  onShowToast: (msg: string) => void;
}

type SearchResultTab = 'all' | 'notes' | 'accounts' | 'tags';

function getStatusDedupeKey(s: MastodonStatus): string {
  const d = s.reblog || s;
  return (d.uri || d.url || `${d.account?.acct || ''}:${d.id}`).toLowerCase().replace(/\/+$/, '');
}

interface SearchStatusCardProps {
  status: MastodonStatus;
  mastodonSession: FediverseSessions['mastodon'];
  onOpenAccountProfile: (account: MastodonAccount) => void;
  onOpenPostDetail?: (status: MastodonStatus) => void;
  onOpenTag: (tag: string) => void;
  onOpenLightbox: (images: MastodonMediaAttachment[], index: number) => void;
  onToggleLike: (status: MastodonStatus) => void;
  onToggleRepost: (status: MastodonStatus) => void;
  onToggleBookmark: (status: MastodonStatus) => void;
  onShare: (status: MastodonStatus) => void;
  onEdited: (updated: MastodonStatus) => void;
  onDeleted: (statusId: string) => void;
  onMutedAccount: (accountId: string) => void;
  onShowToast: (msg: string) => void;
}

function SearchStatusCard({
  status,
  mastodonSession,
  onOpenAccountProfile,
  onOpenPostDetail,
  onOpenTag,
  onOpenLightbox,
  onToggleLike,
  onToggleRepost,
  onToggleBookmark,
  onShare,
  onEdited,
  onDeleted,
  onMutedAccount,
  onShowToast,
}: SearchStatusCardProps) {
  const display = status.reblog || status;
  const images = (display.media_attachments || []).filter(
    (m) =>
      (m.type === 'image' || m.type === 'gifv' || m.type === 'unknown') &&
      Boolean(isSafeHttpUrl(m.preview_url || m.url))
  );
  const plainText = useMemo(() => htmlToPlainText(display.content), [display.content]);

  const tr = usePostTranslation({
    text: plainText,
    session: mastodonSession,
    statusId: display.id,
    sourceLang: display.language,
    cacheKey: `search-st:${display.id}`,
    onError: onShowToast,
  });

  const handleCardBodyClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('a, button, input, textarea, img, video')) return;
    onOpenPostDetail?.(display);
  };

  return (
    <article
      ref={tr.containerRef}
      className="bg-white dark:bg-[#151E27] rounded-2xl border border-[#CBD5E1] dark:border-[#24303C] p-4 space-y-2.5 overflow-hidden shadow-2xs"
    >
      <div className="flex items-start justify-between gap-2">
        <button
          type="button"
          onClick={() => onOpenAccountProfile(display.account)}
          className="flex items-center gap-2.5 text-left flex-1 min-w-0"
        >
          <Avatar
            avatarKey={display.account.avatar || ''}
            name={display.account.display_name || display.account.username}
            size={36}
          />
          <div className="min-w-0 flex-1">
            <p className="font-display font-bold text-[0.9375rem] text-slate-900 dark:text-white truncate">
              {display.account.display_name || display.account.username}
            </p>
            <p className="text-[0.75rem] text-slate-500 dark:text-slate-400 truncate">
              @{display.account.acct || display.account.username} · {formatRelativeTimePtBr(display.created_at)}
            </p>
          </div>
        </button>

        <PostOverflowMenu
          status={display}
          mastodonSession={mastodonSession}
          sourceSession={mastodonSession}
          onTranslate={plainText ? () => void tr.translateNow() : undefined}
          isTranslated={tr.showTranslated}
          translating={tr.translating}
          onEdited={onEdited}
          onDeleted={onDeleted}
          onMutedAccount={onMutedAccount}
          onShowToast={onShowToast}
        />
      </div>

      {display.content && (
        <div onClick={handleCardBodyClick} className="space-y-1.5 cursor-pointer">
          <SensitiveSpoilerGate spoilerText={display.spoiler_text} statusKey={`search-card:${display.id}`}>
            <div className="text-[0.9375rem] text-slate-900 dark:text-slate-100 leading-relaxed break-words [overflow-wrap:anywhere] overflow-hidden">
              {tr.showTranslated && tr.translatedText ? (
                <p className="whitespace-pre-wrap break-words">{tr.translatedText}</p>
              ) : (
                <SafeFediverseHtml html={display.content} onTagClick={onOpenTag} />
              )}
            </div>
          </SensitiveSpoilerGate>

          <TranslatedBadge
            showTranslated={tr.showTranslated}
            hasTranslation={Boolean(tr.translatedText)}
            translating={tr.translating}
            onShowOriginal={tr.showOriginal}
            onShowTranslation={tr.showTranslationAgain}
            compact
          />
        </div>
      )}

      {images.length > 0 && (
        <SensitiveMediaGate
          sensitive={display.sensitive}
          spoilerText={display.spoiler_text}
          statusKey={`search-media:${display.id}`}
          className="rounded-xl overflow-hidden"
        >
          <div className={images.length > 1 ? 'grid grid-cols-2 gap-1.5' : ''}>
            {images.map((img, idx) => {
              const preview = isSafeHttpUrl(img.preview_url || img.url);
              if (!preview) return null;
              return (
                <button
                  key={img.id || idx}
                  type="button"
                  onClick={() => onOpenLightbox(images, idx)}
                  className="block w-full overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900"
                >
                  <img
                    src={preview}
                    alt={img.description || ''}
                    className={`w-full ${images.length > 1 ? 'aspect-square' : 'max-h-72'} object-cover`}
                    loading="lazy"
                  />
                </button>
              );
            })}
          </div>
        </SensitiveMediaGate>
      )}

      {display.card && images.length === 0 && <LinkPreviewCard card={display.card} />}

      <PostActionBar
        favourited={display.favourited}
        favouritesCount={display.favourites_count}
        reblogged={display.reblogged}
        reblogsCount={display.reblogs_count}
        repliesCount={display.replies_count}
        bookmarked={display.bookmarked}
        readAloudId={`search-card:${display.id}`}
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

export function FediverseSearchScreen({
  sessions,
  initialQuery = '',
  onBack,
  onOpenAccountProfile,
  onOpenPostDetail,
  onFollowChanged,
  onRequireMastodonLogin,
  onShowToast,
}: FediverseSearchScreenProps) {
  const { t } = useI18n();
  const [query, setQuery] = useState(initialQuery);
  const [activeQuery, setActiveQuery] = useState('');
  const [activeTab, setActiveTab] = useState<SearchResultTab>('all');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [statuses, setStatuses] = useState<MastodonStatus[]>([]);
  const [accounts, setAccounts] = useState<MastodonAccount[]>([]);
  const [hashtags, setHashtags] = useState<Array<{ name: string; url: string }>>([]);
  const [relationships, setRelationships] = useState<Record<string, MastodonRelationship>>({});
  const [busyFollowIds, setBusyFollowIds] = useState<Record<string, boolean>>({});

  const [trendingTags, setTrendingTags] = useState<string[]>([]);
  const [trendingStatuses, setTrendingStatuses] = useState<MastodonStatus[]>([]);
  const [loadingDiscovery, setLoadingDiscovery] = useState(false);
  const [history, setHistory] = useState<string[]>(() => loadSearchHistory());
  const [lightboxState, setLightboxState] = useState<{
    images: MastodonMediaAttachment[];
    index: number;
  } | null>(null);

  const searchSeqRef = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      void stopPostSpeech();
    };
  }, []);

  // Load trending tags & posts when idle
  useEffect(() => {
    let active = true;
    setLoadingDiscovery(true);
    Promise.allSettled([
      fetchTrendingTags(sessions.mastodon, 8),
      fetchTrendingStatusesPublic(sessions.mastodon, 10),
    ])
      .then(([tagsRes, postsRes]) => {
        if (!active) return;
        if (tagsRes.status === 'fulfilled') {
          setTrendingTags(tagsRes.value.map((tg) => tg.name).filter(Boolean));
        }
        if (postsRes.status === 'fulfilled') {
          setTrendingStatuses(postsRes.value);
        }
      })
      .finally(() => {
        if (active) setLoadingDiscovery(false);
      });
    return () => {
      active = false;
    };
  }, [sessions.mastodon]);

  const executeSearch = useCallback(
    async (rawTerm: string) => {
      const clean = rawTerm.trim();
      if (!clean) {
        setActiveQuery('');
        setStatuses([]);
        setAccounts([]);
        setHashtags([]);
        setError(null);
        return;
      }

      const seq = ++searchSeqRef.current;
      setQuery(clean);
      setActiveQuery(clean);
      setLoading(true);
      setError(null);
      setHistory(addSearchHistoryItem(clean));

      const cleanTag = clean.replace(/^#+/, '').trim();
      const isTagQuery = clean.startsWith('#') && !cleanTag.includes(' ');

      try {
        const [searchRes, tagPosts] = await Promise.all([
          searchMastodonFediverse(sessions.mastodon, clean, { limit: 20 }).catch(() => ({
            accounts: [] as MastodonAccount[],
            statuses: [] as MastodonStatus[],
            hashtags: [] as Array<{ name: string; url: string }>,
          })),
          isTagQuery || !cleanTag.includes(' ')
            ? fetchTagTimeline(sessions.mastodon, cleanTag, 20).catch(() => [] as MastodonStatus[])
            : Promise.resolve([] as MastodonStatus[]),
        ]);

        if (seq !== searchSeqRef.current) return;

        // Deduplicate statuses combining search API + hashtag timeline
        const seen = new Set<string>();
        const mergedStatuses: MastodonStatus[] = [];
        for (const st of [...searchRes.statuses, ...tagPosts]) {
          const key = getStatusDedupeKey(st);
          if (seen.has(key)) continue;
          seen.add(key);
          mergedStatuses.push(st);
        }

        setStatuses(mergedStatuses);
        setAccounts(searchRes.accounts);
        setHashtags(searchRes.hashtags);

        if (sessions.mastodon && searchRes.accounts.length > 0) {
          const ids = searchRes.accounts.map((a) => a.id).filter(Boolean).slice(0, 20);
          if (ids.length > 0) {
            fetchAccountRelationships(sessions.mastodon, ids)
              .then((rels) => {
                if (seq === searchSeqRef.current) {
                  setRelationships((prev) => ({ ...prev, ...rels }));
                }
              })
              .catch(() => {});
          }
        }
      } catch (err) {
        if (seq !== searchSeqRef.current) return;
        setError(err instanceof Error ? err.message : 'Não foi possível concluir a busca.');
      } finally {
        if (seq === searchSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [sessions.mastodon]
  );

  useEffect(() => {
    if (initialQuery && initialQuery.trim()) {
      void executeSearch(initialQuery);
    }
  }, [initialQuery, executeSearch]);

  const requireMastodon = () => {
    onShowToast('Conecte sua conta Mastodon para interagir.');
    onRequireMastodonLogin?.();
  };

  const patchStatus = (targetId: string, updater: (st: MastodonStatus) => MastodonStatus) => {
    const apply = (list: MastodonStatus[]) =>
      list.map((p) => {
        if (p.id === targetId) return updater(p);
        if (p.reblog?.id === targetId) return { ...p, reblog: updater(p.reblog) };
        return p;
      });
    setStatuses(apply);
    setTrendingStatuses(apply);
  };

  const handleToggleLike = async (display: MastodonStatus) => {
    if (!sessions.mastodon) {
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
      const updated = await toggleStatusFavourite(sessions.mastodon, display.id, prevFav);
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
    if (!sessions.mastodon) {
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
      const updated = await toggleStatusReblog(sessions.mastodon, display.id, prevReb);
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
    if (!sessions.mastodon) {
      requireMastodon();
      return;
    }
    const prevSaved = Boolean(display.bookmarked);
    patchStatus(display.id, (cur) => ({ ...cur, bookmarked: !prevSaved }));
    try {
      const updated = await toggleStatusBookmark(sessions.mastodon, display.id, prevSaved);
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

  const handleToggleFollow = async (acc: MastodonAccount) => {
    if (!sessions.mastodon) {
      requireMastodon();
      return;
    }
    if (busyFollowIds[acc.id]) return;
    const currentlyFollowing = Boolean(relationships[acc.id]?.following);
    setBusyFollowIds((prev) => ({ ...prev, [acc.id]: true }));
    try {
      const updated = await toggleFollowAccount(sessions.mastodon, acc.id, currentlyFollowing);
      setRelationships((prev) => ({ ...prev, [acc.id]: updated }));
      onFollowChanged?.();
      onShowToast(updated.following ? `${t.searchFollowing} @${acc.username}.` : `@${acc.username}`);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : t.retry);
    } finally {
      setBusyFollowIds((prev) => {
        const next = { ...prev };
        delete next[acc.id];
        return next;
      });
    }
  };

  const tabs: Array<{ id: SearchResultTab; label: string; count?: number }> = [
    { id: 'all', label: 'Tudo' },
    { id: 'notes', label: 'Notas', count: statuses.length },
    { id: 'accounts', label: 'Pessoas', count: accounts.length },
    { id: 'tags', label: 'Hashtags', count: hashtags.length },
  ];

  const hasResults = statuses.length > 0 || accounts.length > 0 || hashtags.length > 0;

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#EEF3F8] dark:bg-[#0C1116]">
      <header className="shrink-0 dora-desktop-header border-b border-[#CBD5E1] dark:border-[#24303C] px-3 py-2.5 space-y-2.5">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void executeSearch(query);
          }}
          className="flex items-center gap-2"
        >
          <button
            type="button"
            onClick={onBack}
            aria-label={t.back}
            className="w-9 h-9 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 flex items-center justify-center shrink-0"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>

          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-slate-500 dark:text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={inputRef}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar no Mural (posts, @perfis, #tags)..."
              autoFocus={!initialQuery}
              className="w-full h-10 pl-9 pr-9 rounded-full bg-slate-100 dark:bg-[#1E252B] border border-transparent focus:border-[#16794a] text-[0.875rem] text-slate-900 dark:text-white placeholder:text-slate-500 focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setActiveQuery('');
                  setStatuses([]);
                  setAccounts([]);
                  setHashtags([]);
                  inputRef.current?.focus();
                }}
                aria-label="Limpar busca"
                className="w-7 h-7 rounded-full hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-400 flex items-center justify-center absolute right-1.5 top-1/2 -translate-y-1/2"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </form>

        {activeQuery && (
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {tabs.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`h-8 px-3 rounded-full text-[0.8125rem] font-semibold whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-[#16794a] text-white'
                      : 'bg-slate-100 dark:bg-[#1E252B] text-slate-700 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-800'
                  }`}
                >
                  {tab.label}
                  {typeof tab.count === 'number' && tab.count > 0 ? ` (${tab.count})` : ''}
                </button>
              );
            })}
          </div>
        )}
      </header>

      <div className="flex-1 overflow-y-auto px-3.5 py-3.5 space-y-4">
        {!activeQuery ? (
          <>
            {history.length > 0 && (
              <section className="bg-white dark:bg-[#151E27] rounded-2xl border border-[#CBD5E1] dark:border-[#24303C] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-[0.8125rem] font-bold text-slate-800 dark:text-slate-200">
                    <Clock className="w-4 h-4 text-slate-500" />
                    <span>Buscas recentes</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      clearSearchHistory();
                      setHistory([]);
                    }}
                    className="text-[0.75rem] font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                  >
                    Limpar
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {history.slice(0, 8).map((term) => (
                    <div
                      key={term}
                      className="inline-flex items-center gap-1 pl-3 pr-1.5 py-1 rounded-full bg-slate-100 dark:bg-[#1E252B] text-[0.8125rem] text-slate-800 dark:text-slate-200"
                    >
                      <button
                        type="button"
                        onClick={() => void executeSearch(term)}
                        className="font-medium hover:underline"
                      >
                        {term}
                      </button>
                      <button
                        type="button"
                        onClick={() => setHistory(removeSearchHistoryItem(term))}
                        aria-label={`Remover ${term}`}
                        className="w-5 h-5 rounded-full hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center justify-center text-slate-500"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {trendingTags.length > 0 && (
              <section className="bg-white dark:bg-[#151E27] rounded-2xl border border-[#CBD5E1] dark:border-[#24303C] p-3.5 space-y-2.5">
                <div className="flex items-center gap-1.5 text-[0.8125rem] font-bold text-slate-800 dark:text-slate-200">
                  <TrendingUp className="w-4 h-4 text-[#16794a] dark:text-[#34D399]" />
                  <span>Assuntos em alta</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {trendingTags.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => void executeSearch(`#${tag}`)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#EBF7F1] dark:bg-[#16794a]/20 text-[#115E39] dark:text-[#86EFAC] text-[0.8125rem] font-semibold hover:opacity-90"
                    >
                      <Hash className="w-3.5 h-3.5" />
                      <span>{tag}</span>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {loadingDiscovery && trendingStatuses.length === 0 ? (
              <OrganizingLoader />
            ) : trendingStatuses.length > 0 ? (
              <section className="space-y-3">
                <h2 className="text-[0.8125rem] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400 px-1">
                  Em destaque no Mastodon
                </h2>
                {trendingStatuses.map((st) => (
                  <SearchStatusCard
                    key={st.id}
                    status={st}
                    mastodonSession={sessions.mastodon}
                    onOpenAccountProfile={onOpenAccountProfile}
                    onOpenPostDetail={(d) => onOpenPostDetail?.(d)}
                    onOpenTag={(tag) => void executeSearch(`#${tag.replace(/^#+/, '')}`)}
                    onOpenLightbox={(images, index) => setLightboxState({ images, index })}
                    onToggleLike={(d) => void handleToggleLike(d)}
                    onToggleRepost={(d) => void handleToggleRepost(d)}
                    onToggleBookmark={(d) => void handleToggleBookmark(d)}
                    onShare={(d) => void handleShare(d)}
                    onEdited={(updated) => patchStatus(updated.id, () => updated)}
                    onDeleted={(deletedId) =>
                      setTrendingStatuses((prev) => prev.filter((p) => p.id !== deletedId))
                    }
                    onMutedAccount={(accId) =>
                      setTrendingStatuses((prev) =>
                        prev.filter((p) => (p.reblog || p).account.id !== accId)
                      )
                    }
                    onShowToast={onShowToast}
                  />
                ))}
              </section>
            ) : null}
          </>
        ) : loading ? (
          <OrganizingLoader />
        ) : error ? (
          <div className="rounded-2xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 p-4 flex items-start gap-2.5 text-rose-800 dark:text-rose-200 text-[0.875rem]">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        ) : !hasResults ? (
          <div className="bg-white dark:bg-[#151E27] rounded-2xl border border-[#CBD5E1] dark:border-[#24303C] p-6 text-center space-y-1">
            <p className="font-display font-bold text-[1rem] text-slate-900 dark:text-white">
              Nenhum resultado encontrado
            </p>
            <p className="text-[0.8125rem] text-slate-600 dark:text-slate-400">
              Tente outro termo, @usuario@servidor ou #hashtag.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Accounts */}
            {(activeTab === 'all' || activeTab === 'accounts') && accounts.length > 0 && (
              <section className="space-y-2">
                {activeTab === 'all' && (
                  <h2 className="text-[0.75rem] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 px-1">
                    Pessoas
                  </h2>
                )}
                {(activeTab === 'all' ? accounts.slice(0, 4) : accounts).map((acc) => {
                  const following = Boolean(relationships[acc.id]?.following);
                  const busy = Boolean(busyFollowIds[acc.id]);
                  return (
                    <div
                      key={acc.id}
                      className="bg-white dark:bg-[#151E27] rounded-2xl border border-[#CBD5E1] dark:border-[#24303C] p-3.5 flex items-center gap-3"
                    >
                      <button
                        type="button"
                        onClick={() => onOpenAccountProfile(acc)}
                        className="flex items-center gap-3 min-w-0 flex-1 text-left"
                      >
                        <Avatar
                          avatarKey={acc.avatar}
                          name={acc.display_name || acc.username}
                          size={42}
                        />
                        <div className="min-w-0 flex-1">
                          <p className="font-display font-bold text-[0.9375rem] text-slate-900 dark:text-white truncate">
                            {acc.display_name || acc.username}
                          </p>
                          <p className="text-[0.75rem] font-mono text-slate-500 dark:text-slate-400 truncate">
                            @{acc.acct}
                          </p>
                        </div>
                      </button>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleToggleFollow(acc)}
                        className={`h-8 px-3 rounded-xl text-[0.75rem] font-bold inline-flex items-center gap-1.5 shrink-0 transition-colors ${
                          following
                            ? 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200'
                            : 'bg-[#16794a] hover:bg-[#115E39] text-white'
                        }`}
                      >
                        {busy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : following ? (
                          <UserCheck className="w-3.5 h-3.5" />
                        ) : (
                          <UserPlus className="w-3.5 h-3.5" />
                        )}
                        <span>{following ? t.searchFollowing : t.searchFollow}</span>
                      </button>
                    </div>
                  );
                })}
              </section>
            )}

            {/* Hashtags */}
            {(activeTab === 'all' || activeTab === 'tags') && hashtags.length > 0 && (
              <section className="space-y-2">
                {activeTab === 'all' && (
                  <h2 className="text-[0.75rem] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 px-1">
                    Hashtags
                  </h2>
                )}
                <div className="flex flex-wrap gap-1.5">
                  {(activeTab === 'all' ? hashtags.slice(0, 8) : hashtags).map((tg) => (
                    <button
                      key={tg.name}
                      type="button"
                      onClick={() => void executeSearch(`#${tg.name}`)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-white dark:bg-[#151E27] border border-[#CBD5E1] dark:border-[#24303C] text-[0.8125rem] font-semibold text-[#16794a] dark:text-[#34D399] hover:border-[#16794a]"
                    >
                      <Hash className="w-3.5 h-3.5" />
                      <span>{tg.name}</span>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {/* Notes / Statuses */}
            {(activeTab === 'all' || activeTab === 'notes') && statuses.length > 0 && (
              <section className="space-y-3">
                {activeTab === 'all' && (
                  <h2 className="text-[0.75rem] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 px-1">
                    Publicações
                  </h2>
                )}
                {statuses.map((st) => (
                  <SearchStatusCard
                    key={st.id}
                    status={st}
                    mastodonSession={sessions.mastodon}
                    onOpenAccountProfile={onOpenAccountProfile}
                    onOpenPostDetail={(d) => onOpenPostDetail?.(d)}
                    onOpenTag={(tag) => void executeSearch(`#${tag.replace(/^#+/, '')}`)}
                    onOpenLightbox={(images, index) => setLightboxState({ images, index })}
                    onToggleLike={(d) => void handleToggleLike(d)}
                    onToggleRepost={(d) => void handleToggleRepost(d)}
                    onToggleBookmark={(d) => void handleToggleBookmark(d)}
                    onShare={(d) => void handleShare(d)}
                    onEdited={(updated) => patchStatus(updated.id, () => updated)}
                    onDeleted={(deletedId) =>
                      setStatuses((prev) => prev.filter((p) => p.id !== deletedId))
                    }
                    onMutedAccount={(accId) =>
                      setStatuses((prev) =>
                        prev.filter((p) => (p.reblog || p).account.id !== accId)
                      )
                    }
                    onShowToast={onShowToast}
                  />
                ))}
              </section>
            )}
          </div>
        )}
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
