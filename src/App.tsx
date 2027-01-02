import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2, X } from 'lucide-react';
import {
  FediverseOverlayRoute,
  FediverseProvider,
  FediverseSessions,
  MastodonAccount,
  MastodonSession,
  MastodonStatus,
  ThemePreference,
} from './types/fediverse';
import {
  clearFediverseProviderSession,
  getHostFromOrigin,
  getLastSeenNotificationId,
  loadFediverseSessions,
  loadMuralContentLang,
  loadThemePreference,
  saveFediverseSession,
  saveFediverseSessions,
  subscribeNotificationsRead,
} from './services/fediverseStorage';
import { preloadMuralTabsSilently } from './services/muralCache';
import {
  clearPendingDirectOAuth,
  completeDirectFediverseOAuthCallback,
  FediverseOAuthError,
  fetchMastodonNotifications,
  resolveMastodonPostDeepLink,
  resolveMastodonProfileDeepLink,
  verifyMastodonCompatibleToken,
} from './services/fediverseApi';
import { FediverseMuralScreen } from './components/FediverseMuralScreen';
import { ProfileTab } from './components/ProfileTab';
import { MuralNotificationsScreen } from './components/MuralNotificationsScreen';
import { FediverseAccountProfileScreen } from './components/FediverseAccountProfileScreen';
import { FediversePostDetailScreen } from './components/FediversePostDetailScreen';
import { FediverseSearchScreen } from './components/FediverseSearchScreen';
import { ConnectAccountModal } from './components/ConnectAccountModal';
import {
  OAUTH_POPUP_CALLBACK_TYPE,
  OAUTH_POPUP_ERROR_TYPE,
  OAUTH_POPUP_SUCCESS_TYPE,
} from './components/FediverseConnectForm';
import { OfflineIndicator } from './components/OfflineIndicator';
import {
  closeTopModalIfOpen,
  pushAppHistoryEntry,
  registerAppPopHandler,
  syncAppHistoryBack,
} from './utils/backHistory';
import {
  closeMiniApp,
  isAppMode,
  stopSpeak,
  subscribeAndroidBack,
} from './utils/doraBridge';
import { subscribeNotificationNavigation } from './services/pushNotifications';

type MuralOverlayRoute = Exclude<FediverseOverlayRoute, null>;

function isNotificationIdNewer(candidateId: string, baselineId: string): boolean {
  if (!baselineId) return true;
  if (candidateId === baselineId) return false;
  try {
    if (/^\d+$/.test(candidateId) && /^\d+$/.test(baselineId)) {
      return BigInt(candidateId) > BigInt(baselineId);
    }
  } catch {
    // Fallback to string comparison
  }
  return candidateId !== baselineId;
}

/**
 * Removes specific one-shot query parameters (e.g. OAuth callback or deep-link params)
 * while strictly preserving bridge parameters like ?modo=app and ?traducao=...
 */
function removeUrlParamsPreservingBridge(keysToRemove: string[]): void {
  try {
    const url = new URL(window.location.href);
    let changed = false;
    for (const key of keysToRemove) {
      if (url.searchParams.has(key)) {
        url.searchParams.delete(key);
        changed = true;
      }
    }
    if (!changed) return;
    const searchStr = url.searchParams.toString();
    const nextUrl = `${url.pathname}${searchStr ? `?${searchStr}` : ''}${url.hash}`;
    window.history.replaceState({}, '', nextUrl);
  } catch {
    // Ignore history errors
  }
}

export default function App() {
  const appMode = useMemo(() => isAppMode(), []);
  const [sessions, setSessions] = useState<FediverseSessions>(() => loadFediverseSessions());
  const [theme] = useState<ThemePreference>(() => {
    const param = new URLSearchParams(window.location.search).get('tema')?.toLowerCase();
    if (param === 'dark' || param === 'escuro') return 'dark';
    if (param === 'light' || param === 'claro') return 'light';
    return loadThemePreference();
  });
  const [overlayStack, setOverlayStack] = useState<MuralOverlayRoute[]>([]);
  const [hasUnreadNotifications, setHasUnreadNotifications] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [deepLinkLoading, setDeepLinkLoading] = useState<string | null>(null);

  // OAuth callback processing (both standalone desktop redirect, modo=app popup & native APK)
  const [completingOAuth, setCompletingOAuth] = useState(false);
  const [oauthError, setOauthError] = useState<{ message: string; detail?: string } | null>(null);
  const [popupOAuthStatus, setPopupOAuthStatus] = useState<
    null | { state: 'working' | 'success' | 'error'; message: string }
  >(null);

  const overlayStackRef = useRef<MuralOverlayRoute[]>(overlayStack);
  overlayStackRef.current = overlayStack;
  const deepLinkCancelRef = useRef<{ cancelled: boolean } | null>(null);
  const deepLinkProcessedRef = useRef(false);
  const toastTimerRef = useRef<number | null>(null);
  const processedOAuthCodesRef = useRef<Set<string>>(new Set());

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3400);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  // Apply light/dark theme preference cleanly (respects system preference when set to 'system')
  useEffect(() => {
    const applyTheme = () => {
      const prefersDark =
        typeof window !== 'undefined' &&
        window.matchMedia &&
        window.matchMedia('(prefers-color-scheme: dark)').matches;
      const shouldBeDark = theme === 'dark' || (theme === 'system' && prefersDark);
      document.documentElement.classList.toggle('dark', shouldBeDark);
    };

    applyTheme();
    if (theme === 'system' && window.matchMedia) {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      const onChange = () => applyTheme();
      mq.addEventListener?.('change', onChange);
      return () => mq.removeEventListener?.('change', onChange);
    }
    return undefined;
  }, [theme]);

  // Overlay stack helpers
  const pushOverlay = useCallback((route: FediverseOverlayRoute) => {
    if (!route) return;
    if (route.type === 'mural') {
      stopSpeak();
      setOverlayStack([]);
      return;
    }
    pushAppHistoryEntry(route.type);
    setOverlayStack((prev) => [...prev, route]);
  }, []);

  const popOverlay = useCallback((fromPopState = false) => {
    stopSpeak();
    setOverlayStack((prev) => {
      if (prev.length === 0) return prev;
      return prev.slice(0, -1);
    });
    if (!fromPopState) {
      syncAppHistoryBack();
    }
  }, []);

  // Unified back handler: deep-link loader -> modals -> internal sub-screens -> closeMiniApp() at Mural root
  const handleBackNavigation = useCallback(() => {
    if (deepLinkCancelRef.current && !deepLinkCancelRef.current.cancelled) {
      deepLinkCancelRef.current.cancelled = true;
      setDeepLinkLoading(null);
      return;
    }
    if (closeTopModalIfOpen()) {
      return;
    }
    if (overlayStackRef.current.length > 0) {
      popOverlay();
      return;
    }
    stopSpeak();
    if (isAppMode()) {
      closeMiniApp();
    }
  }, [popOverlay]);

  // Listen to ANDROID_BACK postMessage from Dora Core app
  useEffect(() => {
    return subscribeAndroidBack(() => {
      handleBackNavigation();
    });
  }, [handleBackNavigation]);

  // Sync browser hardware/history back button with internal overlay stack
  useEffect(() => {
    return registerAppPopHandler(() => {
      if (overlayStackRef.current.length > 0) {
        popOverlay(true);
        return true;
      }
      return false;
    });
  }, [popOverlay]);

  // Listen for notification clicks routed from pushNotifications
  useEffect(() => {
    return subscribeNotificationNavigation((target) => {
      if (target.kind === 'mural-notifications') {
        pushOverlay({ type: 'notifications' });
      }
    });
  }, [pushOverlay]);

  // Deep-linking via URL parameters (?perfil=, ?post=, ?tag=) while preserving ?modo=app & ?traducao=...
  useEffect(() => {
    if (deepLinkProcessedRef.current) return;
    const params = new URLSearchParams(window.location.search);
    // Skip when window is handling an OAuth redirect/popup callback
    if (params.has('code') || params.has('error')) return;

    const rawPerfil = params.get('perfil')?.trim() || '';
    const rawPost = params.get('post')?.trim() || '';
    const rawTag = params.get('tag')?.trim() || '';

    if (!rawPerfil && !rawPost && !rawTag) return;
    deepLinkProcessedRef.current = true;

    // Clean only deep-link keys, preserving ?modo=app and ?traducao=...
    removeUrlParamsPreservingBridge(['perfil', 'post', 'tag']);

    if (rawTag && !rawPerfil && !rawPost) {
      const cleanTag = rawTag.replace(/^#+/, '').trim();
      if (cleanTag) {
        pushOverlay({ type: 'search', initialQuery: `#${cleanTag}` });
      }
      return;
    }

    const token = { cancelled: false };
    deepLinkCancelRef.current = token;
    const currentMastodon = loadFediverseSessions().mastodon;

    if (rawPerfil) {
      setDeepLinkLoading('Abrindo perfil...');
      void resolveMastodonProfileDeepLink(rawPerfil, currentMastodon)
        .then((account) => {
          if (token.cancelled) return;
          pushOverlay({ type: 'account-profile', account });
        })
        .catch(() => {
          if (token.cancelled) return;
          showToast('Não foi possível abrir o perfil solicitado.');
        })
        .finally(() => {
          if (deepLinkCancelRef.current === token) {
            deepLinkCancelRef.current = null;
          }
          if (!token.cancelled) {
            setDeepLinkLoading(null);
          }
        });
      return;
    }

    if (rawPost) {
      setDeepLinkLoading('Abrindo publicação...');
      void resolveMastodonPostDeepLink(rawPost, currentMastodon)
        .then(({ status, remoteOrigin }) => {
          if (token.cancelled) return;
          pushOverlay({ type: 'post-detail', status, remoteOrigin });
        })
        .catch(() => {
          if (token.cancelled) return;
          showToast('Não foi possível abrir a publicação solicitada.');
        })
        .finally(() => {
          if (deepLinkCancelRef.current === token) {
            deepLinkCancelRef.current = null;
          }
          if (!token.cancelled) {
            setDeepLinkLoading(null);
          }
        });
    }
  }, [pushOverlay, showToast]);

  // Background preload for Mural tabs (Mastodon)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void preloadMuralTabsSilently(sessions, loadMuralContentLang());
    }, 1800);
    return () => window.clearTimeout(timer);
  }, [sessions.mastodon?.instanceOrigin, sessions.mastodon?.account?.id]);

  // Shared OAuth code exchange helper executed strictly in the window that owns
  // the pending OAuth state in localStorage (Desktop window OR the Mural iframe).
  const exchangeMastodonOAuthCode = useCallback(
    async (code: string, state: string | null) => {
      if (!code || processedOAuthCodesRef.current.has(code)) return;
      processedOAuthCodesRef.current.add(code);
      setCompletingOAuth(true);

      try {
        const result = await completeDirectFediverseOAuthCallback(code, state);
        if (result.provider === 'mastodon') {
          const session: MastodonSession = {
            instanceOrigin: result.instanceOrigin,
            accessToken: result.accessToken,
            account: result.account,
            connectedAt: Date.now(),
          };
          const updated = saveFediverseSession('mastodon', session);
          setSessions(updated);
          setOverlayStack((prev) => prev.filter((r) => r.type !== 'connect-account'));
          showToast(
            `Mastodon conectado (@${session.account.username}@${getHostFromOrigin(
              session.instanceOrigin
            )})`
          );
          window.dispatchEvent(
            new CustomEvent(OAUTH_POPUP_SUCCESS_TYPE, { detail: { session } })
          );
        }
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Não foi possível finalizar o login no Mastodon.';
        const detail = err instanceof FediverseOAuthError ? err.technicalDetail : undefined;
        setOauthError({ message: msg, detail });
        window.dispatchEvent(
          new CustomEvent(OAUTH_POPUP_ERROR_TYPE, { detail: { message: msg, detail } })
        );
      } finally {
        setCompletingOAuth(false);
      }
    },
    [showToast]
  );

  // Handle OAuth callback (?code=...&state=... or ?error=...)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    const state = params.get('state');
    const error = params.get('error');
    const errorDesc = params.get('error_description');

    if (!code && !error) return;

    const isPopup = Boolean(window.opener && window.opener !== window);

    // Immediately clean OAuth query parameters while preserving subpath & bridge params (?modo=app, ?traducao=...)
    removeUrlParamsPreservingBridge(['code', 'state', 'error', 'error_description']);

    if (isPopup) {
      const friendlyError = error ? errorDesc || `Autorização cancelada (${error}).` : null;
      setPopupOAuthStatus({
        state: friendlyError ? 'error' : 'success',
        message: friendlyError
          ? friendlyError
          : 'Autorização recebida! Retornando ao Mural...',
      });
      try {
        window.opener?.postMessage(
          {
            type: OAUTH_POPUP_CALLBACK_TYPE,
            code: code || null,
            state: state || null,
            error: friendlyError,
          },
          '*'
        );
      } catch {
        // Ignore postMessage failure
      }
      try {
        window.close();
      } catch {
        // Browser may block close; fallback button remains visible
      }
      window.setTimeout(() => {
        try {
          window.close();
        } catch {
          // Ignore close restriction
        }
      }, 250);
      return;
    }

    if (error) {
      const friendly = errorDesc || `Autorização cancelada (${error}).`;
      clearPendingDirectOAuth();
      setOauthError({ message: friendly });
      return;
    }

    if (code) {
      void exchangeMastodonOAuthCode(code, state);
    }
  }, [exchangeMastodonOAuthCode]);

  // Listen in the main window (iframe) for OAUTH_CALLBACK (native APK) and DORA_OAUTH_CALLBACK (web popup)
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as
        | {
            type?: string;
            url?: string;
            code?: string | null;
            state?: string | null;
            session?: MastodonSession;
            error?: string | null;
          }
        | null;
      if (!data || typeof data !== 'object') return;

      // Retorno OAuth nativo do APK (MiniAppHost envia { type: 'OAUTH_CALLBACK', url: 'dorasocial://oauth?...' })
      if (
        event.source === window.parent &&
        data.type === 'OAUTH_CALLBACK' &&
        typeof data.url === 'string'
      ) {
        try {
          const parsed = new URL(data.url);
          const cbError = parsed.searchParams.get('error');
          const cbErrorDesc = parsed.searchParams.get('error_description');
          const cbCode = parsed.searchParams.get('code');
          const cbState = parsed.searchParams.get('state');

          if (cbError) {
            const friendly = cbErrorDesc || `Autorização cancelada (${cbError}).`;
            clearPendingDirectOAuth();
            setOauthError({ message: friendly });
            window.dispatchEvent(
              new CustomEvent(OAUTH_POPUP_ERROR_TYPE, { detail: { message: friendly } })
            );
            return;
          }

          if (cbCode && cbCode.trim()) {
            void exchangeMastodonOAuthCode(cbCode.trim(), cbState);
          }
        } catch {
          // Ignore malformed callback URL
        }
        return;
      }

      if (event.origin !== window.location.origin) return;

      if (data.type === OAUTH_POPUP_CALLBACK_TYPE) {
        if (data.error) {
          clearPendingDirectOAuth();
          setOauthError({ message: data.error });
          window.dispatchEvent(
            new CustomEvent(OAUTH_POPUP_ERROR_TYPE, { detail: { message: data.error } })
          );
          return;
        }
        if (typeof data.code === 'string' && data.code.trim()) {
          void exchangeMastodonOAuthCode(
            data.code.trim(),
            typeof data.state === 'string' ? data.state : null
          );
        }
        return;
      }

      if (data.type === OAUTH_POPUP_SUCCESS_TYPE && data.session) {
        const updated = saveFediverseSession('mastodon', data.session);
        setSessions(updated);
        setOverlayStack((prev) => prev.filter((r) => r.type !== 'connect-account'));
        showToast(
          `Mastodon conectado (@${data.session.account.username}@${getHostFromOrigin(
            data.session.instanceOrigin
          )})`
        );
      } else if (data.type === OAUTH_POPUP_ERROR_TYPE && data.error) {
        setOauthError({ message: data.error });
      }
    };

    const onStorage = (event: StorageEvent) => {
      if (event.key !== 'dora_fediverse_sessions_v1') return;
      const latest = loadFediverseSessions();
      setSessions(latest);
    };

    window.addEventListener('message', onMessage);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('message', onMessage);
      window.removeEventListener('storage', onStorage);
    };
  }, [exchangeMastodonOAuthCode, showToast]);

  // Unread Mastodon notifications badge checker
  const mastodonSession = sessions.mastodon;
  useEffect(() => {
    if (!mastodonSession) {
      setHasUnreadNotifications(false);
      return;
    }

    let cancelled = false;
    const checkNotifications = async () => {
      try {
        const list = await fetchMastodonNotifications(mastodonSession, 10);
        if (cancelled || list.length === 0) return;
        const latestId = list[0]?.id;
        if (!latestId) return;
        const lastSeen = getLastSeenNotificationId(
          mastodonSession.instanceOrigin,
          mastodonSession.account.id
        );
        if (!lastSeen) {
          setHasUnreadNotifications(false);
          return;
        }
        setHasUnreadNotifications(isNotificationIdNewer(latestId, lastSeen));
      } catch {
        // Silent background check
      }
    };

    void checkNotifications();
    const interval = window.setInterval(() => {
      void checkNotifications();
    }, 90_000);

    const unsubRead = subscribeNotificationsRead(() => {
      setHasUnreadNotifications(false);
    });

    return () => {
      cancelled = true;
      window.clearInterval(interval);
      unsubRead();
    };
  }, [mastodonSession]);

  // Session mutation handlers
  const handleMastodonConnected = useCallback(
    (session: MastodonSession) => {
      const updated = saveFediverseSession('mastodon', session);
      setSessions(updated);
      setOverlayStack((prev) => prev.filter((r) => r.type !== 'connect-account'));
      showToast(
        `Mastodon conectado (@${session.account.username}@${getHostFromOrigin(
          session.instanceOrigin
        )})`
      );
    },
    [showToast]
  );

  const handleDisconnectProvider = useCallback(
    (provider: FediverseProvider) => {
      const updated = clearFediverseProviderSession(provider);
      setSessions(updated);
      showToast('Conta Mastodon desconectada.');
      if (!updated.mastodon) {
        setOverlayStack((prev) => prev.filter((r) => r.type !== 'profile'));
      }
    },
    [showToast]
  );

  const handleRefreshAccount = useCallback(async () => {
    if (!sessions.mastodon) return;
    try {
      const fresh = await verifyMastodonCompatibleToken(
        sessions.mastodon.instanceOrigin,
        sessions.mastodon.accessToken
      );
      const next: FediverseSessions = {
        ...sessions,
        mastodon: {
          ...sessions.mastodon,
          account: fresh.account,
        },
      };
      saveFediverseSessions(next);
      setSessions(next);
    } catch {
      // Keep current cached account if refresh fails temporarily
    }
  }, [sessions]);

  const handleProfileUpdated = useCallback(
    (account: MastodonAccount) => {
      if (!sessions.mastodon) return;
      const next: FediverseSessions = {
        ...sessions,
        mastodon: {
          ...sessions.mastodon,
          account,
        },
      };
      saveFediverseSessions(next);
      setSessions(next);
    },
    [sessions]
  );

  // If this window is an OAuth popup completing login, show a focused minimal status screen
  if (popupOAuthStatus) {
    return (
      <div className="min-h-dvh w-full bg-[#EEF3F8] dark:bg-[#0C1116] flex items-center justify-center p-6">
        <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#151E27] border border-[#CBD5E1] dark:border-[#24303C] p-6 text-center shadow-lg">
          {popupOAuthStatus.state === 'working' && (
            <Loader2 className="w-8 h-8 animate-spin text-[#16794a] dark:text-[#34D399] mx-auto mb-3" />
          )}
          {popupOAuthStatus.state === 'success' && (
            <CheckCircle2 className="w-9 h-9 text-[#16794a] dark:text-[#34D399] mx-auto mb-3" />
          )}
          {popupOAuthStatus.state === 'error' && (
            <AlertCircle className="w-9 h-9 text-rose-500 mx-auto mb-3" />
          )}
          <h1 className="font-display font-bold text-[1rem] text-slate-900 dark:text-white">
            Dora Social · Mural
          </h1>
          <p className="mt-2 text-[0.875rem] text-slate-600 dark:text-slate-300 leading-relaxed">
            {popupOAuthStatus.message}
          </p>
          {popupOAuthStatus.state !== 'working' && (
            <button
              type="button"
              onClick={() => window.close()}
              className="mt-4 w-full h-10 rounded-xl bg-[#16794a] hover:bg-[#115E39] text-white text-[0.875rem] font-semibold"
            >
              Fechar janela
            </button>
          )}
        </div>
      </div>
    );
  }

  const activeOverlay =
    overlayStack.length > 0 ? overlayStack[overlayStack.length - 1] : null;

  const renderOverlay = (route: MuralOverlayRoute) => {
    switch (route.type) {
      case 'profile':
        return (
          <ProfileTab
            sessions={sessions}
            onBack={() => popOverlay()}
            onRefreshAccount={handleRefreshAccount}
            onProfileUpdated={handleProfileUpdated}
            onNavigateOverlay={(nextRoute) => pushOverlay(nextRoute)}
            onDisconnectProvider={handleDisconnectProvider}
            onShowToast={showToast}
          />
        );

      case 'notifications':
        return (
          <MuralNotificationsScreen
            session={sessions.mastodon}
            onBack={() => popOverlay()}
            onConnectMastodon={() =>
              pushOverlay({ type: 'connect-account', provider: 'mastodon' })
            }
            onOpenAccountProfile={(account) =>
              pushOverlay({ type: 'account-profile', account })
            }
            onOpenPostDetail={(status, remoteOrigin) =>
              pushOverlay({ type: 'post-detail', status, remoteOrigin })
            }
            onNotificationsRead={() => setHasUnreadNotifications(false)}
          />
        );

      case 'account-profile':
        return (
          <FediverseAccountProfileScreen
            session={sessions.mastodon}
            account={route.account}
            onBack={() => popOverlay()}
            onOpenPostDetail={(status) =>
              pushOverlay({ type: 'post-detail', status })
            }
            onSearchTag={(tag) =>
              pushOverlay({ type: 'search', initialQuery: `#${tag.replace(/^#/, '')}` })
            }
            onRequireMastodonLogin={() =>
              pushOverlay({ type: 'connect-account', provider: 'mastodon' })
            }
            onFollowChanged={() => {
              void handleRefreshAccount();
            }}
            onShowToast={showToast}
          />
        );

      case 'post-detail':
        return (
          <FediversePostDetailScreen
            session={sessions.mastodon}
            initialStatus={route.status}
            remoteOrigin={route.remoteOrigin}
            onBack={() => popOverlay()}
            onOpenAccountProfile={(account) =>
              pushOverlay({ type: 'account-profile', account })
            }
            onSearchTag={(tag) =>
              pushOverlay({ type: 'search', initialQuery: `#${tag.replace(/^#/, '')}` })
            }
            onRequireMastodonLogin={() =>
              pushOverlay({ type: 'connect-account', provider: 'mastodon' })
            }
            onShowToast={showToast}
          />
        );

      case 'search':
        return (
          <FediverseSearchScreen
            sessions={sessions}
            initialQuery={route.initialQuery}
            onBack={() => popOverlay()}
            onOpenAccountProfile={(account) =>
              pushOverlay({ type: 'account-profile', account })
            }
            onOpenPostDetail={(status, remoteOrigin) =>
              pushOverlay({ type: 'post-detail', status, remoteOrigin })
            }
            onFollowChanged={() => {
              void handleRefreshAccount();
            }}
            onRequireMastodonLogin={() =>
              pushOverlay({ type: 'connect-account', provider: 'mastodon' })
            }
            onShowToast={showToast}
          />
        );

      case 'connect-account':
        return (
          <ConnectAccountModal
            provider="mastodon"
            onBack={() => popOverlay()}
            onSuccessMastodon={handleMastodonConnected}
          />
        );

      default:
        return null;
    }
  };

  return (
    <div
      className={
        appMode
          ? 'w-full h-dvh bg-[#EEF3F8] dark:bg-[#0C1116] overflow-hidden'
          : 'w-full h-dvh bg-[#E3ECF4] dark:bg-[#070B0F] flex justify-center overflow-hidden'
      }
    >
      <div
        className={
          appMode
            ? 'w-full h-full flex flex-col min-h-0 bg-[#EEF3F8] dark:bg-[#0C1116] safe-area-shell relative overflow-hidden'
            : 'w-full max-w-3xl h-full flex flex-col min-h-0 bg-[#EEF3F8] dark:bg-[#0C1116] sm:border-x border-[#CBD5E1] dark:border-[#1E293B] shadow-sm safe-area-shell relative overflow-hidden'
        }
      >
        <OfflineIndicator />

        {/* Root Mural screen stays mounted so scroll & dynamic feed state persist across overlays */}
        <div
          className={
            activeOverlay
              ? 'hidden'
              : 'flex-1 flex flex-col min-h-0 overflow-hidden'
          }
        >
          <FediverseMuralScreen
            sessions={sessions}
            hasUnreadNotifications={hasUnreadNotifications}
            onBack={handleBackNavigation}
            onOpenNotifications={() => pushOverlay({ type: 'notifications' })}
            onOpenProfile={() => pushOverlay({ type: 'profile' })}
            onOpenLogin={() =>
              pushOverlay({ type: 'connect-account', provider: 'mastodon' })
            }
            onConnectProvider={() =>
              pushOverlay({ type: 'connect-account', provider: 'mastodon' })
            }
            onOpenAccountProfile={(account) =>
              pushOverlay({ type: 'account-profile', account })
            }
            onOpenPostDetail={(status: MastodonStatus, remoteOrigin?: string) =>
              pushOverlay({ type: 'post-detail', status, remoteOrigin })
            }
            onInlineMastodonConnected={handleMastodonConnected}
            onSearchTag={(tag) =>
              pushOverlay({
                type: 'search',
                initialQuery: tag ? `#${tag.replace(/^#/, '')}` : '',
              })
            }
            onShowToast={showToast}
          />
        </div>

        {/* Active sub-screen overlay (Profile, Notifications, Account Profile, Post Detail, Search, Connect) */}
        {activeOverlay && (
          <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
            {renderOverlay(activeOverlay)}
          </div>
        )}

        {/* Deep-link resolution spinner (?perfil= / ?post=) */}
        {deepLinkLoading && (
          <div className="fixed inset-0 z-50 bg-slate-950/45 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white dark:bg-[#151E27] rounded-2xl border border-[#CBD5E1] dark:border-[#24303C] px-5 py-4 shadow-xl flex items-center gap-3">
              <Loader2 className="w-5 h-5 animate-spin text-[#16794a] dark:text-[#34D399] shrink-0" />
              <span className="text-[0.875rem] font-medium text-slate-800 dark:text-slate-100">
                {deepLinkLoading}
              </span>
              <button
                type="button"
                onClick={handleBackNavigation}
                aria-label="Cancelar"
                className="ml-1 p-1 rounded-full text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* OAuth callback spinner banner */}
        {completingOAuth && (
          <div className="fixed inset-0 z-50 bg-slate-950/45 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white dark:bg-[#151E27] rounded-2xl border border-[#CBD5E1] dark:border-[#24303C] px-5 py-4 shadow-xl flex items-center gap-3">
              <Loader2 className="w-5 h-5 animate-spin text-[#16794a] dark:text-[#34D399] shrink-0" />
              <span className="text-[0.875rem] font-medium text-slate-800 dark:text-slate-100">
                Concluindo autenticação no Mastodon...
              </span>
            </div>
          </div>
        )}

        {/* OAuth error dialog */}
        {oauthError && (
          <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="w-full max-w-sm bg-white dark:bg-[#151E27] rounded-2xl border border-[#CBD5E1] dark:border-[#24303C] p-5 shadow-xl">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2 text-rose-600 dark:text-rose-400">
                  <AlertCircle className="w-5 h-5 shrink-0" />
                  <h2 className="font-display font-bold text-[0.95rem]">
                    Não foi possível conectar
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setOauthError(null)}
                  className="p-1 rounded-full text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                  aria-label="Fechar"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="mt-2.5 text-[0.84rem] text-slate-700 dark:text-slate-300 leading-relaxed">
                {oauthError.message}
              </p>
              {oauthError.detail && (
                <p className="mt-2 text-[0.75rem] text-slate-500 dark:text-slate-400 font-mono break-words bg-slate-100 dark:bg-slate-900/60 rounded-lg p-2">
                  {oauthError.detail}
                </p>
              )}
              <button
                type="button"
                onClick={() => setOauthError(null)}
                className="mt-4 w-full h-10 rounded-xl bg-[#16794a] hover:bg-[#115E39] text-white text-[0.875rem] font-semibold"
              >
                Entendi
              </button>
            </div>
          </div>
        )}

        {/* Floating toast feedback */}
        {toast && (
          <div className="pointer-events-none fixed bottom-5 left-1/2 -translate-x-1/2 z-50 px-4 max-w-[calc(100%-2rem)]">
            <div className="px-4 py-2.5 rounded-full bg-slate-900/95 dark:bg-slate-100 text-white dark:text-slate-900 text-[0.8125rem] font-medium shadow-lg text-center">
              {toast}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
