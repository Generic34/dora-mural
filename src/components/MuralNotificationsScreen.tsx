import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  AtSign,
  Bell,
  Heart,
  Loader2,
  MessageCircle,
  RefreshCw,
  Repeat2,
  UserPlus,
  BarChart2,
  Edit3,
} from 'lucide-react';
import {
  MastodonAccount,
  MastodonNotification,
  MastodonSession,
  MastodonStatus,
} from '../types/fediverse';
import { fetchMastodonNotifications } from '../services/fediverseApi';
import { saveLastSeenNotificationId } from '../services/fediverseStorage';
import { Avatar } from './BrandAssets';
import { formatRelativeTimePtBr, htmlToPlainText } from '../utils/safeHtml';
import { useI18n } from '../i18n/I18nContext';

interface MuralNotificationsScreenProps {
  session: MastodonSession | null;
  onBack: () => void;
  onConnectMastodon: () => void;
  onOpenAccountProfile: (account: MastodonAccount) => void;
  onOpenPostDetail: (status: MastodonStatus, remoteOrigin?: string) => void;
  onNotificationsRead?: (latestId: string) => void;
}

function getNotificationMeta(notif: MastodonNotification): {
  label: string;
  icon: React.ReactNode;
  iconColorClass: string;
} {
  switch (notif.type) {
    case 'follow':
      return {
        label: 'começou a seguir você',
        icon: <UserPlus className="w-4 h-4" />,
        iconColorClass: 'text-[#16794a] dark:text-[#34D399]',
      };
    case 'follow_request':
      return {
        label: 'solicitou seguir você',
        icon: <UserPlus className="w-4 h-4" />,
        iconColorClass: 'text-amber-600 dark:text-amber-400',
      };
    case 'favourite':
      return {
        label: 'curtiu sua publicação',
        icon: <Heart className="w-4 h-4 fill-current" />,
        iconColorClass: 'text-rose-500 dark:text-rose-400',
      };
    case 'reblog':
      return {
        label: 'repostou sua publicação',
        icon: <Repeat2 className="w-4 h-4" />,
        iconColorClass: 'text-emerald-600 dark:text-emerald-400',
      };
    case 'mention': {
      const isReply = Boolean(notif.status?.in_reply_to_id);
      return {
        label: isReply ? 'respondeu você' : 'mencionou você',
        icon: isReply ? <MessageCircle className="w-4 h-4" /> : <AtSign className="w-4 h-4" />,
        iconColorClass: 'text-sky-600 dark:text-sky-400',
      };
    }
    case 'poll':
      return {
        label: 'enquete encerrada',
        icon: <BarChart2 className="w-4 h-4" />,
        iconColorClass: 'text-indigo-600 dark:text-indigo-400',
      };
    case 'update':
      return {
        label: 'editou uma publicação',
        icon: <Edit3 className="w-4 h-4" />,
        iconColorClass: 'text-slate-600 dark:text-slate-300',
      };
    case 'status':
      return {
        label: 'fez uma nova publicação',
        icon: <Bell className="w-4 h-4" />,
        iconColorClass: 'text-[#16794a] dark:text-[#34D399]',
      };
    default:
      return {
        label: 'interagiu com você',
        icon: <Bell className="w-4 h-4" />,
        iconColorClass: 'text-slate-600 dark:text-slate-300',
      };
  }
}

export function MuralNotificationsScreen({
  session,
  onBack,
  onConnectMastodon,
  onOpenAccountProfile,
  onOpenPostDetail,
  onNotificationsRead,
}: MuralNotificationsScreenProps) {
  const { t } = useI18n();
  const [items, setItems] = useState<MastodonNotification[]>([]);
  const [loading, setLoading] = useState(Boolean(session));
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pullDistance, setPullDistance] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const scrollerRef = useRef<HTMLDivElement>(null);
  const pullStartYRef = useRef<number | null>(null);
  const pullDistanceRef = useRef(0);
  const maxIdRef = useRef<string | undefined>(undefined);
  const abortRef = useRef<AbortController | null>(null);

  const markLatestAsRead = useCallback(
    (list: MastodonNotification[]) => {
      if (!session || list.length === 0) return;
      const newestId = list[0]?.id;
      if (newestId) {
        saveLastSeenNotificationId(session.instanceOrigin, session.account.id, newestId);
        onNotificationsRead?.(newestId);
      }
    },
    [session, onNotificationsRead]
  );

  const loadNotifications = useCallback(
    async (mode: 'initial' | 'refresh' | 'more') => {
      if (!session) {
        setItems([]);
        setLoading(false);
        setHasMore(false);
        return;
      }

      if (mode === 'more') {
        if (loadingMore || !hasMore || !maxIdRef.current) return;
        setLoadingMore(true);
      } else {
        abortRef.current?.abort();
        const controller = new AbortController();
        abortRef.current = controller;
        maxIdRef.current = undefined;
        if (mode === 'refresh') {
          setRefreshing(true);
        } else {
          setLoading(true);
        }
        setError(null);
      }

      const signal = abortRef.current?.signal;

      try {
        const page = await fetchMastodonNotifications(
          session,
          30,
          mode === 'more' ? maxIdRef.current : undefined,
          signal
        );
        if (signal?.aborted) return;

        const nextMax = page.length > 0 ? page[page.length - 1]?.id : undefined;
        if (nextMax && nextMax !== maxIdRef.current) {
          maxIdRef.current = nextMax;
        }
        setHasMore(page.length >= 20);

        if (mode === 'more') {
          setItems((prev) => {
            const seen = new Set(prev.map((n) => n.id));
            const fresh = page.filter((n) => !seen.has(n.id));
            return [...prev, ...fresh];
          });
        } else {
          setItems(page);
          markLatestAsRead(page);
        }
      } catch (err) {
        if (signal?.aborted) return;
        setError(
          err instanceof Error ? err.message : 'Não foi possível carregar as notificações.'
        );
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
          setRefreshing(false);
          setLoadingMore(false);
        }
      }
    },
    [session, loadingMore, hasMore, markLatestAsRead]
  );

  useEffect(() => {
    void loadNotifications('initial');
    return () => {
      abortRef.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.instanceOrigin, session?.account.id]);

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (loading || refreshing || !session) return;
    const el = scrollerRef.current;
    if (!el || el.scrollTop > 0) {
      pullStartYRef.current = null;
      return;
    }
    pullStartYRef.current = e.touches[0]?.clientY ?? null;
    pullDistanceRef.current = 0;
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (pullStartYRef.current === null) return;
    const el = scrollerRef.current;
    if (!el || el.scrollTop > 0) {
      pullStartYRef.current = null;
      pullDistanceRef.current = 0;
      setPullDistance(0);
      return;
    }
    const delta = (e.touches[0]?.clientY ?? 0) - pullStartYRef.current;
    if (delta > 0) {
      const clamped = Math.min(76, Math.round(delta * 0.5));
      pullDistanceRef.current = clamped;
      setPullDistance(clamped);
    } else {
      pullDistanceRef.current = 0;
      setPullDistance(0);
    }
  };

  const handleTouchEnd = () => {
    if (pullStartYRef.current === null) return;
    const pulled = pullDistanceRef.current;
    pullStartYRef.current = null;
    pullDistanceRef.current = 0;
    setPullDistance(0);
    if (pulled >= 50) {
      void loadNotifications('refresh');
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#EEF3F8] dark:bg-[#0C1116]">
      {/* Header matching Messenger / Mundo typography */}
      <header className="shrink-0 dora-messenger-header border-b px-3 py-2.5">
        <div className="grid grid-cols-[44px_1fr_44px] items-center gap-2">
          <button
            type="button"
            onClick={onBack}
            aria-label={t.back}
            className="w-10 h-10 rounded-full hover:bg-black/5 dark:hover:bg-white/10 text-[#1E293B] dark:text-slate-200 flex items-center justify-center shrink-0 active:scale-95 transition-colors"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>

          <h1 className="text-center font-display font-extrabold text-[1.0625rem] tracking-tight text-[#0F172A] dark:text-white truncate">
            Notificações
          </h1>

          <div className="w-10 h-10" aria-hidden="true" />
        </div>
      </header>

      <div
        ref={scrollerRef}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        className="flex-1 overflow-y-auto overscroll-y-contain pb-8"
      >
        {(pullDistance > 4 || refreshing) && (
          <div
            style={{ height: `${refreshing ? 42 : pullDistance}px` }}
            className="flex items-center justify-center gap-2 overflow-hidden text-[0.75rem] font-semibold text-[#16794a] dark:text-[#34D399]"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? 'Atualizando...' : 'Puxe para atualizar'}</span>
          </div>
        )}

        {!session ? (
          <div className="mx-4 mt-5 bg-white dark:bg-[#151E27] rounded-2xl border border-[#CBD5E1] dark:border-[#24303C] p-6 text-center space-y-3">
            <Bell className="w-9 h-9 text-[#16794a] dark:text-[#34D399] mx-auto" />
            <p className="font-display font-bold text-[1rem] text-slate-900 dark:text-white">
              Conecte sua conta Mastodon
            </p>
            <p className="text-[0.875rem] text-slate-600 dark:text-slate-400">
              Entre na sua conta Mastodon para acompanhar seguidores, respostas, menções, curtidas e
              reposts.
            </p>
            <button
              type="button"
              onClick={onConnectMastodon}
              className="min-h-[44px] px-5 rounded-xl bg-[#16794a] hover:bg-[#115E39] text-white font-display font-bold text-[0.875rem]"
            >
              Conectar conta
            </button>
          </div>
        ) : loading && items.length === 0 ? (
          <div className="py-16 flex flex-col items-center gap-2 text-slate-600 dark:text-slate-400">
            <Loader2 className="w-6 h-6 animate-spin text-[#16794a] dark:text-[#34D399]" />
            <p className="text-[0.875rem]">Carregando notificações...</p>
          </div>
        ) : error && items.length === 0 ? (
          <div className="mx-4 mt-4 p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 flex items-start gap-2.5 text-rose-800 dark:text-rose-200 text-[0.875rem]">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="space-y-2 flex-1">
              <p>{error}</p>
              <button
                type="button"
                onClick={() => void loadNotifications('refresh')}
                className="text-[0.8125rem] font-bold underline"
              >
                Tentar novamente
              </button>
            </div>
          </div>
        ) : items.length === 0 ? (
          <div className="mx-4 mt-5 bg-white dark:bg-[#151E27] rounded-2xl border border-[#CBD5E1] dark:border-[#24303C] p-6 text-center space-y-1.5">
            <Bell className="w-8 h-8 text-slate-400 dark:text-slate-500 mx-auto" />
            <p className="font-display font-bold text-[1rem] text-slate-900 dark:text-white">
              Tudo em dia
            </p>
            <p className="text-[0.875rem] text-slate-600 dark:text-slate-400">
              Você ainda não recebeu notificações no Mural.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200/80 dark:divide-slate-800 bg-white dark:bg-[#151E27] border-b border-slate-200 dark:border-slate-800">
            {items.map((notif) => {
              const meta = getNotificationMeta(notif);
              const excerpt = notif.status ? htmlToPlainText(notif.status.content) : '';
              const actorName = notif.account.display_name || notif.account.username;

              return (
                <div
                  key={notif.id}
                  onClick={() => {
                    if (notif.status) {
                      onOpenPostDetail(notif.status, session.instanceOrigin);
                    } else {
                      onOpenAccountProfile(notif.account);
                    }
                  }}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      if (notif.status) {
                        onOpenPostDetail(notif.status, session.instanceOrigin);
                      } else {
                        onOpenAccountProfile(notif.account);
                      }
                    }
                  }}
                  className="px-4 py-3.5 flex items-start gap-3 hover:bg-[#F6F9FC] dark:hover:bg-[#1B2530] active:bg-slate-100 dark:active:bg-[#202C38] transition-colors cursor-pointer"
                >
                  <div className={`mt-1.5 shrink-0 ${meta.iconColorClass}`}>{meta.icon}</div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenAccountProfile(notif.account);
                    }}
                    aria-label={actorName}
                    className="shrink-0 rounded-full focus:outline-none"
                  >
                    <Avatar avatarKey={notif.account.avatar || ''} name={actorName} size={40} />
                  </button>

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <p className="text-[0.875rem] text-slate-900 dark:text-slate-100 leading-snug break-words">
                        <span className="font-display font-bold">{actorName}</span>{' '}
                        <span className="text-slate-600 dark:text-slate-300">{meta.label}</span>
                      </p>
                      <span className="text-[0.75rem] text-slate-500 dark:text-slate-400 shrink-0 tabular-nums">
                        {formatRelativeTimePtBr(notif.created_at)}
                      </span>
                    </div>

                    <p className="text-[0.75rem] text-slate-500 dark:text-slate-400 truncate">
                      @{notif.account.acct || notif.account.username}
                    </p>

                    {excerpt && (
                      <p className="text-[0.84375rem] text-slate-600 dark:text-slate-300 leading-snug line-clamp-3 break-words pt-0.5">
                        {excerpt}
                      </p>
                    )}
                  </div>
                </div>
              );
            })}

            {hasMore && (
              <div className="p-4 flex justify-center bg-[#EEF3F8] dark:bg-[#0C1116]">
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => void loadNotifications('more')}
                  className="min-h-[44px] px-5 rounded-xl bg-white dark:bg-[#151E27] border border-[#CBD5E1] dark:border-[#24303C] text-[0.875rem] font-semibold text-[#16794a] dark:text-[#34D399] inline-flex items-center gap-2"
                >
                  {loadingMore && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>{loadingMore ? 'Carregando...' : 'Carregar mais'}</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
