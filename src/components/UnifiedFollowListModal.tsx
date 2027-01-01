import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Loader2,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  FediverseOverlayRoute,
  FediverseSessions,
  MastodonAccount,
} from '../types/fediverse';
import {
  fetchAllMastodonFollowers,
  fetchAllMastodonFollowing,
  resolveAccountOnSessionInstance,
  toggleFollowAccount,
} from '../services/fediverseApi';
import { getHostFromOrigin } from '../services/fediverseStorage';
import { Avatar } from './BrandAssets';
import { htmlToPlainText, isSafeHttpUrl } from '../utils/safeHtml';
import { openInAppLink } from '../utils/inAppBrowser';
import { useModalBackHandler } from '../utils/backHistory';
import { TranslatedBadge, usePostTranslation } from './TranslatableBlock';

function FollowItemBio({ bio, cacheKey }: { bio: string; cacheKey: string }) {
  const tr = usePostTranslation({
    text: bio,
    cacheKey,
  });
  const isTranslated = tr.showTranslated && Boolean(tr.translatedText);

  return (
    <div ref={tr.containerRef} className="mt-1 min-w-0">
      <p className="text-[0.8125rem] text-slate-700 dark:text-slate-300 line-clamp-2 leading-snug break-words">
        {isTranslated ? tr.translatedText : bio}
      </p>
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

export interface UnifiedFollowItem {
  dedupeKey: string;
  displayName: string;
  handle: string;
  bio: string;
  avatar: string;
  url?: string;
  source: 'mastodon';
  mastodonAccount?: MastodonAccount;
}

export interface UnifiedFollowDirectory {
  following: UnifiedFollowItem[];
  followers: UnifiedFollowItem[];
}

function normalizeHandleKey(acctOrUser: string, fallbackHost: string): string {
  const clean = (acctOrUser || '').trim().replace(/^@+/, '').toLowerCase();
  if (!clean) return '';
  if (clean.includes('@')) {
    const [user, host] = clean.split('@');
    if (user && host) return `${user}@${host}`;
  }
  const host = (fallbackHost || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '');
  return host ? `${clean}@${host}` : clean;
}

function cleanBioText(raw?: string | null): string {
  if (!raw) return '';
  return htmlToPlainText(raw).replace(/\s+/g, ' ').trim();
}

function mergeFollowItem(
  map: Map<string, UnifiedFollowItem>,
  incoming: UnifiedFollowItem
) {
  if (!incoming.dedupeKey) return;
  const existing = map.get(incoming.dedupeKey);
  if (!existing) {
    map.set(incoming.dedupeKey, incoming);
    return;
  }

  map.set(incoming.dedupeKey, {
    ...existing,
    displayName:
      existing.displayName && existing.displayName !== existing.handle
        ? existing.displayName
        : incoming.displayName || existing.displayName,
    bio: existing.bio || incoming.bio,
    avatar: existing.avatar || incoming.avatar,
    url: existing.url || incoming.url,
    mastodonAccount: existing.mastodonAccount || incoming.mastodonAccount,
  });
}

function sortUnifiedItems(items: UnifiedFollowItem[]): UnifiedFollowItem[] {
  return items.sort((a, b) =>
    (a.displayName || a.handle).localeCompare(b.displayName || b.handle, undefined, {
      sensitivity: 'base',
      numeric: true,
    })
  );
}

/**
 * Fetches Following and Followers lists from the connected Mastodon account.
 */
export async function fetchUnifiedFollowDirectory(
  sessions: FediverseSessions,
  signal?: AbortSignal
): Promise<UnifiedFollowDirectory> {
  const followingMap = new Map<string, UnifiedFollowItem>();
  const followersMap = new Map<string, UnifiedFollowItem>();

  const tasks: Array<Promise<void>> = [];

  if (sessions.mastodon) {
    const mSession = sessions.mastodon;
    const mHost = getHostFromOrigin(mSession.instanceOrigin);

    tasks.push(
      fetchAllMastodonFollowing(mSession, 4, signal)
        .then((accounts) => {
          for (const acc of accounts) {
            const key = normalizeHandleKey(acc.acct || acc.username, mHost);
            if (!key) continue;
            mergeFollowItem(followingMap, {
              dedupeKey: key,
              displayName: acc.display_name || acc.username || key,
              handle: `@${key}`,
              bio: cleanBioText(acc.note),
              avatar: acc.avatar || '',
              url: acc.url,
              source: 'mastodon',
              mastodonAccount: acc,
            });
          }
        })
        .catch(() => {})
    );

    tasks.push(
      fetchAllMastodonFollowers(mSession, 4, signal)
        .then((accounts) => {
          for (const acc of accounts) {
            const key = normalizeHandleKey(acc.acct || acc.username, mHost);
            if (!key) continue;
            mergeFollowItem(followersMap, {
              dedupeKey: key,
              displayName: acc.display_name || acc.username || key,
              handle: `@${key}`,
              bio: cleanBioText(acc.note),
              avatar: acc.avatar || '',
              url: acc.url,
              source: 'mastodon',
              mastodonAccount: acc,
            });
          }
        })
        .catch(() => {})
    );
  }

  await Promise.allSettled(tasks);

  return {
    following: sortUnifiedItems(Array.from(followingMap.values())),
    followers: sortUnifiedItems(Array.from(followersMap.values())),
  };
}

interface UnifiedFollowListModalProps {
  open: boolean;
  initialTab: 'following' | 'followers';
  accountDisplayName: string;
  accountHandle: string;
  accountAvatar: string;
  sessions: FediverseSessions;
  directory: UnifiedFollowDirectory | null;
  loadingDirectory: boolean;
  onDirectoryUpdated: (next: UnifiedFollowDirectory) => void;
  onRefreshDirectory: () => Promise<void>;
  onNavigateOverlay: (route: FediverseOverlayRoute) => void;
  onShowToast: (msg: string) => void;
  onClose: () => void;
}

export function UnifiedFollowListModal({
  open,
  initialTab,
  accountDisplayName,
  accountHandle,
  accountAvatar,
  sessions,
  directory,
  loadingDirectory,
  onDirectoryUpdated,
  onRefreshDirectory,
  onNavigateOverlay,
  onShowToast,
  onClose,
}: UnifiedFollowListModalProps) {
  const [activeTab, setActiveTab] = useState<'following' | 'followers'>(initialTab);
  const [busyKeys, setBusyKeys] = useState<Record<string, boolean>>({});
  const [localFollowOverrides, setLocalFollowOverrides] = useState<Record<string, boolean>>({});

  useModalBackHandler(open, onClose);

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
      setLocalFollowOverrides({});
      void onRefreshDirectory();
    }
  }, [open, initialTab, onRefreshDirectory]);

  const followingList = directory?.following || [];
  const followersList = directory?.followers || [];

  const followingKeySet = useMemo(() => {
    const set = new Set<string>();
    for (const item of followingList) {
      set.add(item.dedupeKey);
    }
    return set;
  }, [followingList]);

  const isItemFollowed = useCallback(
    (item: UnifiedFollowItem): boolean => {
      if (typeof localFollowOverrides[item.dedupeKey] === 'boolean') {
        return localFollowOverrides[item.dedupeKey];
      }
      return followingKeySet.has(item.dedupeKey);
    },
    [followingKeySet, localFollowOverrides]
  );

  const displayedFollowingCount = useMemo(() => {
    const keys = new Set<string>(followingKeySet);
    for (const [k, val] of Object.entries(localFollowOverrides)) {
      if (val) keys.add(k);
      else keys.delete(k);
    }
    return keys.size;
  }, [followingKeySet, localFollowOverrides]);

  const displayedFollowersCount = followersList.length;

  const handleToggleFollow = useCallback(
    async (item: UnifiedFollowItem) => {
      if (busyKeys[item.dedupeKey]) return;
      const currentlyFollowing = isItemFollowed(item);
      const nextFollowing = !currentlyFollowing;

      setBusyKeys((prev) => ({ ...prev, [item.dedupeKey]: true }));
      setLocalFollowOverrides((prev) => ({ ...prev, [item.dedupeKey]: nextFollowing }));

      try {
        let executed = false;

        if (item.mastodonAccount?.id && sessions.mastodon) {
          await toggleFollowAccount(
            sessions.mastodon,
            item.mastodonAccount.id,
            currentlyFollowing
          );
          executed = true;
        }

        if (!executed && sessions.mastodon) {
          const fallbackAccount: MastodonAccount = item.mastodonAccount || {
            id: '',
            username: item.dedupeKey.split('@')[0] || item.displayName,
            acct: item.dedupeKey,
            display_name: item.displayName,
            note: item.bio,
            avatar: item.avatar,
            header: '',
            url: item.url || '',
            followers_count: 0,
            following_count: 0,
            statuses_count: 0,
          };
          const resolved = await resolveAccountOnSessionInstance(
            sessions.mastodon,
            fallbackAccount,
            false
          );
          if (resolved?.id) {
            await toggleFollowAccount(sessions.mastodon, resolved.id, currentlyFollowing);
            executed = true;
          }
        }

        if (!executed) {
          throw new Error('Conecte sua conta Mastodon para gerenciar quem você segue.');
        }

        if (directory) {
          let nextFollowingList = [...directory.following];
          if (nextFollowing) {
            if (!nextFollowingList.some((x) => x.dedupeKey === item.dedupeKey)) {
              nextFollowingList = sortUnifiedItems([...nextFollowingList, item]);
            }
          } else {
            nextFollowingList = nextFollowingList.filter((x) => x.dedupeKey !== item.dedupeKey);
          }
          onDirectoryUpdated({
            following: nextFollowingList,
            followers: directory.followers,
          });
        }
      } catch (err) {
        setLocalFollowOverrides((prev) => ({
          ...prev,
          [item.dedupeKey]: currentlyFollowing,
        }));
        onShowToast(
          err instanceof Error
            ? err.message
            : 'Erro ao atualizar status de seguimento.'
        );
      } finally {
        setBusyKeys((prev) => {
          const copy = { ...prev };
          delete copy[item.dedupeKey];
          return copy;
        });
      }
    },
    [busyKeys, directory, isItemFollowed, onDirectoryUpdated, onShowToast, sessions]
  );

  const [followingSnapshot, setFollowingSnapshot] = useState<UnifiedFollowItem[]>([]);
  useEffect(() => {
    if (!open) return;
    if (followingList.length > 0 && followingSnapshot.length === 0) {
      setFollowingSnapshot(followingList);
    } else if (followingList.length > followingSnapshot.length) {
      setFollowingSnapshot(followingList);
    }
  }, [open, followingList, followingSnapshot.length]);

  useEffect(() => {
    if (!open) {
      setFollowingSnapshot([]);
    }
  }, [open]);

  if (!open) return null;

  const visibleItems =
    activeTab === 'following'
      ? followingSnapshot.length > 0
        ? followingSnapshot
        : followingList
      : followersList;

  const handleOpenProfile = (item: UnifiedFollowItem) => {
    if (item.mastodonAccount) {
      onClose();
      onNavigateOverlay({
        type: 'account-profile',
        account: item.mastodonAccount,
        source: 'mastodon',
      });
      return;
    }
    const safeUrl = isSafeHttpUrl(item.url);
    if (safeUrl) {
      openInAppLink({ url: safeUrl, title: item.displayName });
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Seguindo e Seguidores"
      className="absolute inset-0 z-[70] w-full h-full bg-[#EEF3F8] dark:bg-[#0C1116] overflow-hidden flex flex-col"
    >
      <header className="shrink-0 bg-white dark:bg-[#10171E] border-b border-[#CBD5E1] dark:border-[#24303C] px-4 pt-3 pb-3.5">
        <div className="w-full">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              aria-label="Voltar"
              className="w-9 h-9 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 flex items-center justify-center transition-colors shrink-0"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>

            <div className="shrink-0">
              <Avatar avatarKey={accountAvatar} name={accountDisplayName} size={42} />
            </div>

            <div className="min-w-0 flex-1">
              <h2 className="font-display font-extrabold text-[1.0625rem] text-slate-900 dark:text-white leading-tight truncate">
                {accountDisplayName}
              </h2>
              <p className="text-[0.8125rem] font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                {accountHandle}
              </p>
            </div>
          </div>

          <div className="mt-3.5 grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setActiveTab('following')}
              className={`h-11 rounded-xl border text-[0.875rem] transition-colors flex items-center justify-center gap-1.5 ${
                activeTab === 'following'
                  ? 'bg-[#EBF7F1] dark:bg-[#16794a]/20 border-[#86EFAC] dark:border-[#34D399]/50 text-[#16794a] dark:text-[#34D399] font-bold'
                  : 'bg-white dark:bg-[#151E27] border-[#CBD5E1] dark:border-[#24303C] text-slate-800 dark:text-slate-200 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800/60'
              }`}
            >
              <span>Seguindo</span>
              <span className="tabular-nums opacity-75 font-semibold">
                ({displayedFollowingCount})
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('followers')}
              className={`h-11 rounded-xl border text-[0.875rem] transition-colors flex items-center justify-center gap-1.5 ${
                activeTab === 'followers'
                  ? 'bg-[#EBF7F1] dark:bg-[#16794a]/20 border-[#86EFAC] dark:border-[#34D399]/50 text-[#16794a] dark:text-[#34D399] font-bold'
                  : 'bg-white dark:bg-[#151E27] border-[#CBD5E1] dark:border-[#24303C] text-slate-800 dark:text-slate-200 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800/60'
              }`}
            >
              <span>Seguidores</span>
              <span className="tabular-nums opacity-75 font-semibold">
                ({displayedFollowersCount})
              </span>
            </button>
          </div>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto px-3.5 py-4">
        <div className="w-full space-y-2.5">
          {loadingDirectory && visibleItems.length === 0 ? (
            <div className="py-16 flex items-center justify-center">
              <span
                role="status"
                aria-label="Carregando"
                className="w-6 h-6 rounded-full border-2 border-[#16794a]/25 dark:border-[#34D399]/25 border-t-[#16794a] dark:border-t-[#34D399] animate-spin"
              />
            </div>
          ) : visibleItems.length === 0 ? (
            <div className="py-12 px-5 text-center bg-white dark:bg-[#151E27] rounded-2xl border border-[#CBD5E1] dark:border-[#24303C]">
              <Users className="w-8 h-8 text-slate-400 mx-auto mb-2" />
              <p className="font-display font-bold text-[1rem] text-slate-900 dark:text-white">
                {activeTab === 'following'
                  ? 'Nenhuma conta seguida ainda'
                  : 'Nenhum seguidor encontrado'}
              </p>
              <p className="text-[0.875rem] text-slate-600 dark:text-slate-400 mt-1">
                {activeTab === 'following'
                  ? 'As contas que você segue no Mastodon aparecerão aqui.'
                  : 'Os seguidores da sua conta Mastodon aparecerão aqui.'}
              </p>
            </div>
          ) : (
            visibleItems.map((item) => {
              const followed = isItemFollowed(item);
              const isBusy = Boolean(busyKeys[item.dedupeKey]);

              return (
                <div
                  key={`${activeTab}:${item.dedupeKey}`}
                  className="bg-white dark:bg-[#151E27] rounded-2xl border border-[#CBD5E1]/90 dark:border-[#24303C] p-3.5 sm:px-4 sm:py-3.5 flex items-center gap-3 shadow-2xs"
                >
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => handleOpenProfile(item)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleOpenProfile(item);
                      }
                    }}
                    className="flex items-start gap-3 min-w-0 flex-1 text-left group cursor-pointer"
                  >
                    <div className="shrink-0 mt-0.5">
                      <Avatar
                        avatarKey={item.avatar}
                        name={item.displayName}
                        size={46}
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="font-display font-bold text-[0.9375rem] text-slate-900 dark:text-white truncate group-hover:underline">
                        {item.displayName}
                      </p>
                      <p className="text-[0.8125rem] font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {item.handle}
                      </p>
                      {item.bio && (
                        <FollowItemBio
                          bio={item.bio}
                          cacheKey={`follow-bio:${activeTab}:${item.dedupeKey}`}
                        />
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleToggleFollow(item)}
                    className={`shrink-0 h-9 px-3.5 rounded-xl text-[0.8125rem] font-bold inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-60 ${
                      followed
                        ? 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200'
                        : 'bg-[#16794a] hover:bg-[#115E39] text-white'
                    }`}
                  >
                    {isBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : followed ? (
                      <UserCheck className="w-3.5 h-3.5" />
                    ) : (
                      <UserPlus className="w-3.5 h-3.5" />
                    )}
                    <span>{followed ? 'Seguindo' : 'Seguir'}</span>
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
