import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  LogIn,
  AtSign,
  Eye,
  EyeOff,
  Loader2,
  AlertCircle,
  Globe,
  ExternalLink,
  KeyRound,
} from 'lucide-react';
import {
  FediverseProvider,
  MastodonSession,
  WriteFreelySession,
} from '../types/fediverse';
import {
  completeDirectFediverseOAuthCallback,
  FediverseOAuthError,
  loginWriteFreely,
  startDirectFediverseOAuth,
} from '../services/fediverseApi';
import {
  loadFediverseSessions,
  parseFediverseIdentifier,
  saveFediverseSession,
} from '../services/fediverseStorage';
import { useI18n } from '../i18n/I18nContext';
import { isAppMode, openExternalUrl } from '../utils/doraBridge';

export const OAUTH_POPUP_CALLBACK_TYPE = 'DORA_OAUTH_CALLBACK';
export const OAUTH_POPUP_SUCCESS_TYPE = 'DORA_MURAL_OAUTH_SUCCESS';
export const OAUTH_POPUP_ERROR_TYPE = 'DORA_MURAL_OAUTH_ERROR';
const OOB_REDIRECT_URI = 'urn:ietf:wg:oauth:2.0:oob';

interface FediverseConnectFormProps {
  provider: Extract<FediverseProvider, 'mastodon' | 'writefreely'>;
  initialInstance?: string;
  /** True on dedicated login screen -> button says "Entrar"; otherwise "Conectar Conta" */
  minimalLoginMode?: boolean;
  externalError?: { message: string; detail?: string } | null;
  onSuccessMastodon?: (session: MastodonSession) => void;
  onSuccessWriteFreely?: (session: WriteFreelySession) => void;
}

const PROVIDER_CONFIG: Record<
  Extract<FediverseProvider, 'mastodon' | 'writefreely'>,
  {
    name: string;
    exampleHost: string;
    defaultIdentifier: string;
    accentBg: string;
  }
> = {
  mastodon: {
    name: 'Mastodon',
    exampleHost: 'mastodon.social',
    defaultIdentifier: '',
    accentBg: 'bg-[#16794a] hover:bg-[#115E39]',
  },
  writefreely: {
    name: 'WriteFreely',
    exampleHost: 'write.as',
    defaultIdentifier: '',
    accentBg: 'bg-[#1351B4] hover:bg-[#0F3F8F]',
  },
};

export function FediverseConnectForm({
  provider,
  initialInstance,
  minimalLoginMode = false,
  externalError = null,
  onSuccessMastodon,
  onSuccessWriteFreely,
}: FediverseConnectFormProps) {
  const { t, lang } = useI18n();
  const cfg = PROVIDER_CONFIG[provider];

  const examplePlaceholder =
    lang === 'en'
      ? `e.g. yourname@${cfg.exampleHost} or ${cfg.exampleHost}`
      : lang === 'es'
        ? `Ej.: tunombre@${cfg.exampleHost} o ${cfg.exampleHost}`
        : lang === 'zh-CN'
          ? `例如：yourname@${cfg.exampleHost} 或 ${cfg.exampleHost}`
          : `Ex: seunome@${cfg.exampleHost} ou ${cfg.exampleHost}`;

  const [identifier, setIdentifier] = useState(
    initialInstance !== undefined ? initialInstance : cfg.defaultIdentifier
  );
  const [usernameOverride, setUsernameOverride] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(externalError?.message ?? null);
  const [errorDetail, setErrorDetail] = useState<string | null>(externalError?.detail ?? null);

  // Fallback OOB manual authorization code flow (when popup is blocked in modo=app)
  const [manualAuthPending, setManualAuthPending] = useState<{
    authUrl: string;
    state: string;
    instanceOrigin: string;
  } | null>(null);
  const [manualCode, setManualCode] = useState('');
  const [completingManual, setCompletingManual] = useState(false);

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const sessionBeforePopupRef = useRef<number>(0);
  const callbackInFlightRef = useRef<boolean>(false);

  useEffect(() => {
    if (externalError) {
      setError(externalError.message);
      setErrorDetail(externalError.detail || null);
    }
  }, [externalError]);

  const parsedPreview = useMemo(() => {
    if (!identifier.trim()) return null;
    try {
      return parseFediverseIdentifier(identifier);
    } catch {
      return null;
    }
  }, [identifier]);

  const needsPassword = provider === 'writefreely';
  const effectiveUsername = (usernameOverride.trim() || parsedPreview?.username || '').trim();

  const stopPolling = () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  useEffect(() => {
    const finishSuccess = (session: MastodonSession) => {
      callbackInFlightRef.current = false;
      stopPolling();
      popupRef.current = null;
      setLoading(false);
      setManualAuthPending(null);
      setError(null);
      setErrorDetail(null);
      onSuccessMastodon?.(session);
    };

    const finishError = (message: string, detail?: string | null) => {
      callbackInFlightRef.current = false;
      stopPolling();
      popupRef.current = null;
      setLoading(false);
      setError(message || 'Não foi possível autenticar sua conta.');
      setErrorDetail(detail || null);
    };

    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as
        | {
            type?: string;
            code?: string | null;
            state?: string | null;
            session?: MastodonSession;
            error?: string | null;
            detail?: string | null;
          }
        | null
        | undefined;
      if (!data || typeof data !== 'object') return;

      if (data.type === OAUTH_POPUP_CALLBACK_TYPE) {
        // Popup sent authorization code to App.tsx; keep spinner active while token exchange runs.
        if (data.code) {
          callbackInFlightRef.current = true;
          stopPolling();
          popupRef.current = null;
          setLoading(true);
        } else if (data.error) {
          finishError(data.error);
        }
      } else if (data.type === OAUTH_POPUP_SUCCESS_TYPE && data.session) {
        finishSuccess(data.session);
      } else if (data.type === OAUTH_POPUP_ERROR_TYPE) {
        finishError(data.error || 'Não foi possível autenticar sua conta.', data.detail);
      }
    };

    const handleCustomSuccess = (event: Event) => {
      const custom = event as CustomEvent<{ session?: MastodonSession }>;
      if (custom.detail?.session) {
        finishSuccess(custom.detail.session);
      }
    };

    const handleCustomError = (event: Event) => {
      const custom = event as CustomEvent<{ message?: string; detail?: string }>;
      finishError(
        custom.detail?.message || 'Não foi possível autenticar sua conta.',
        custom.detail?.detail || null
      );
    };

    const handleStorage = (event: StorageEvent) => {
      if (provider !== 'mastodon') return;
      if (event.key && event.key !== 'dora_fediverse_sessions_v1') return;
      const fresh = loadFediverseSessions().mastodon;
      if (fresh && fresh.connectedAt > sessionBeforePopupRef.current) {
        finishSuccess(fresh);
      }
    };

    window.addEventListener('message', handleMessage);
    window.addEventListener(OAUTH_POPUP_SUCCESS_TYPE, handleCustomSuccess);
    window.addEventListener(OAUTH_POPUP_ERROR_TYPE, handleCustomError);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener('message', handleMessage);
      window.removeEventListener(OAUTH_POPUP_SUCCESS_TYPE, handleCustomSuccess);
      window.removeEventListener(OAUTH_POPUP_ERROR_TYPE, handleCustomError);
      window.removeEventListener('storage', handleStorage);
      stopPolling();
    };
  }, [provider, onSuccessMastodon]);

  const startManualCodeFallback = async (instanceOrigin: string) => {
    const oob = await startDirectFediverseOAuth('mastodon', instanceOrigin, {
      redirectUriOverride: OOB_REDIRECT_URI,
    });
    setManualAuthPending({
      authUrl: oob.url,
      state: oob.state,
      instanceOrigin: oob.instanceOrigin,
    });
    setManualCode('');
    setLoading(false);
    openExternalUrl(oob.url);
  };

  const handleCompleteManualCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualAuthPending || !manualCode.trim() || completingManual) return;
    setCompletingManual(true);
    setError(null);
    setErrorDetail(null);
    try {
      const result = await completeDirectFediverseOAuthCallback(
        manualCode.trim(),
        manualAuthPending.state,
        OOB_REDIRECT_URI
      );
      if (result.provider === 'mastodon') {
        const session: MastodonSession = {
          instanceOrigin: result.instanceOrigin,
          accessToken: result.accessToken,
          account: result.account,
          connectedAt: Date.now(),
        };
        saveFediverseSession('mastodon', session);
        setManualAuthPending(null);
        setManualCode('');
        onSuccessMastodon?.(session);
      }
    } catch (err) {
      if (err instanceof FediverseOAuthError) {
        setError(err.message);
        setErrorDetail(err.technicalDetail || null);
      } else if (err instanceof Error) {
        setError(err.message);
        setErrorDetail(err.message);
      } else {
        setError('Não foi possível validar o código de autorização.');
      }
    } finally {
      setCompletingManual(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setErrorDetail(null);
    setManualAuthPending(null);
    setLoading(true);

    try {
      const parsed = parseFediverseIdentifier(identifier);

      if (provider === 'writefreely') {
        const finalUser = (usernameOverride.trim() || parsed.username || '').trim();
        if (!finalUser) {
          throw new Error('Informe seu usuário (ex.: nome@write.as) ou preencha o campo usuário.');
        }
        const session = await loginWriteFreely(parsed.instanceOrigin, finalUser, password);
        setPassword('');
        setLoading(false);
        onSuccessWriteFreely?.(session);
        return;
      }

      // Mastodon OAuth2 (dynamic redirect_uri = window.location.origin + window.location.pathname)
      const appMode = isAppMode();

      if (!appMode) {
        // Desktop / standalone web: standard full-page OAuth2 redirect
        const { url } = await startDirectFediverseOAuth('mastodon', parsed.instanceOrigin);
        window.location.assign(url);
        return;
      }

      // Embedded in iframe / modo=app:
      // Pre-open a blank popup synchronously inside the user gesture to minimize popup blocking,
      // then navigate it to the OAuth authorize URL once registered.
      callbackInFlightRef.current = false;
      sessionBeforePopupRef.current = loadFediverseSessions().mastodon?.connectedAt || 0;
      const popup = window.open(
        'about:blank',
        'dora_mural_mastodon_oauth',
        'width=560,height=720,scrollbars=yes,resizable=yes'
      );

      if (!popup || popup.closed) {
        await startManualCodeFallback(parsed.instanceOrigin);
        return;
      }

      let authUrl: string;
      try {
        const started = await startDirectFediverseOAuth('mastodon', parsed.instanceOrigin);
        authUrl = started.url;
      } catch (err) {
        try {
          popup.close();
        } catch {
          // Ignore
        }
        throw err;
      }

      try {
        popup.location.replace(authUrl);
      } catch {
        try {
          popup.close();
        } catch {
          // Ignore
        }
        await startManualCodeFallback(parsed.instanceOrigin);
        return;
      }

      popupRef.current = popup;
      stopPolling();
      pollTimerRef.current = window.setInterval(() => {
        if (callbackInFlightRef.current) {
          stopPolling();
          return;
        }
        const fresh = loadFediverseSessions().mastodon;
        if (fresh && fresh.connectedAt > sessionBeforePopupRef.current) {
          stopPolling();
          popupRef.current = null;
          setLoading(false);
          onSuccessMastodon?.(fresh);
          return;
        }
        if (popup.closed) {
          stopPolling();
          popupRef.current = null;
          // Give a brief grace window in case DORA_OAUTH_CALLBACK arrived right as the popup closed
          window.setTimeout(() => {
            if (!callbackInFlightRef.current) {
              setLoading(false);
            }
          }, 350);
        }
      }, 400);
    } catch (err) {
      setLoading(false);
      if (err instanceof FediverseOAuthError) {
        setError(err.message);
        setErrorDetail(err.technicalDetail || null);
      } else if (err instanceof Error) {
        setError(err.message);
        setErrorDetail(err.message);
      } else {
        setError(`Não foi possível conectar ao ${cfg.name}.`);
        setErrorDetail(String(err));
      }
    }
  };

  const submitLabel = minimalLoginMode ? t.connectBtnLogin : t.connectBtnConnect;

  return (
    <div className="space-y-4">
      <form onSubmit={handleSubmit} className="space-y-3.5">
        <div>
          <label className="block text-[0.875rem] font-semibold text-gray-900 dark:text-slate-200 mb-1.5 leading-snug">
            {t.connectIdentifierLabel}
          </label>
          <div className="relative">
            <AtSign className="w-4 h-4 text-gray-600 dark:text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder={examplePlaceholder}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              required
              className="w-full h-11 pl-10 pr-3.5 rounded-xl bg-slate-50 dark:bg-[#1E252B] border border-[#CBD5E1] dark:border-[#2D3B49] text-[0.9375rem] text-gray-900 dark:text-white placeholder:text-gray-500 focus:outline-none focus:ring-2 focus:ring-[#16794a]/35 focus:border-[#16794a]"
            />
          </div>
          {parsedPreview && (
            <p className="mt-1.5 text-[0.75rem] text-[#16794a] dark:text-[#34D399] font-medium flex items-center gap-1.5">
              <Globe className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{parsedPreview.host}</span>
            </p>
          )}
        </div>

        {/* Username + Password for WriteFreely */}
        {needsPassword && (
          <div className="space-y-3">
            {!parsedPreview?.username && (
              <div>
                <label className="block text-[0.875rem] font-semibold text-gray-900 dark:text-slate-200 mb-1.5">
                  {t.connectUsernameLabel}
                </label>
                <input
                  type="text"
                  value={usernameOverride}
                  onChange={(e) => setUsernameOverride(e.target.value)}
                  placeholder="usuario"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  required={!parsedPreview?.username}
                  className="w-full h-11 px-3.5 rounded-xl bg-slate-50 dark:bg-[#1E252B] border border-[#CBD5E1] dark:border-[#2D3B49] text-[0.9375rem] text-gray-900 dark:text-white placeholder:text-gray-500 focus:outline-none focus:ring-2 focus:ring-[#16794a]/35 focus:border-[#16794a]"
                />
              </div>
            )}

            <div>
              <label className="block text-[0.875rem] font-semibold text-gray-900 dark:text-slate-200 mb-1.5">
                {t.connectPasswordLabel}
                {parsedPreview?.username && (
                  <span className="ml-1.5 font-normal text-gray-600 dark:text-slate-400">
                    (@{parsedPreview.username})
                  </span>
                )}
              </label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  required
                  className="w-full h-11 pl-3.5 pr-10 rounded-xl bg-slate-50 dark:bg-[#1E252B] border border-[#CBD5E1] dark:border-[#2D3B49] text-[0.9375rem] text-gray-900 dark:text-white placeholder:text-gray-500 focus:outline-none focus:ring-2 focus:ring-[#16794a]/35 focus:border-[#16794a]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label="Alternar visibilidade da senha"
                  className="w-9 h-9 rounded-full flex items-center justify-center text-gray-700 dark:text-slate-300 absolute right-1 top-1/2 -translate-y-1/2"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 p-3 flex items-start gap-2.5 text-rose-800 dark:text-rose-200"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="min-w-0 flex-1">
              <p className="text-[0.875rem] leading-snug font-medium">{error}</p>
              {errorDetail && (
                <p className="mt-1.5 pt-1.5 border-t border-rose-200/80 dark:border-rose-800/80 text-[0.6875rem] leading-relaxed font-mono text-rose-700/90 dark:text-rose-300/90 break-words">
                  {errorDetail}
                </p>
              )}
            </div>
          </div>
        )}

        <button
          type="submit"
          disabled={loading || (needsPassword && !effectiveUsername)}
          className={`w-full h-12 rounded-xl text-white font-display font-bold text-[0.9375rem] flex items-center justify-center gap-2 shadow-xs active:scale-[0.99] transition-all disabled:opacity-60 ${cfg.accentBg}`}
        >
          {loading ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>{t.connectBtnConnecting}</span>
            </>
          ) : (
            <>
              <LogIn className="w-4 h-4" />
              <span>{submitLabel}</span>
            </>
          )}
        </button>

        {provider === 'mastodon' && isAppMode() && !manualAuthPending && parsedPreview && (
          <button
            type="button"
            disabled={loading}
            onClick={() => {
              setError(null);
              setErrorDetail(null);
              setLoading(true);
              void startManualCodeFallback(parsedPreview.instanceOrigin).catch((err) => {
                setLoading(false);
                setError(
                  err instanceof Error ? err.message : 'Não foi possível gerar o link externo.'
                );
              });
            }}
            className="w-full h-10 rounded-xl bg-slate-100 dark:bg-[#1E252B] border border-[#CBD5E1] dark:border-[#2D3B49] text-slate-800 dark:text-slate-200 font-semibold text-[0.8125rem] flex items-center justify-center gap-1.5 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors disabled:opacity-55"
          >
            <ExternalLink className="w-3.5 h-3.5 text-[#16794a] dark:text-[#34D399]" />
            <span>Autorizar via navegador externo (código)</span>
          </button>
        )}

        <p className="text-[0.75rem] text-gray-700 dark:text-slate-400 leading-relaxed">
          {needsPassword ? t.connectTwoStepPasswordHint : t.connectTwoStepOAuthHint}
        </p>
      </form>

      {/* Fallback manual code entry when popup is blocked in modo=app */}
      {manualAuthPending && (
        <form
          onSubmit={handleCompleteManualCode}
          className="rounded-xl bg-[#EBF7F1] dark:bg-[#16794a]/15 border border-[#86EFAC] dark:border-[#34D399]/40 p-3.5 space-y-2.5"
        >
          <div className="flex items-start gap-2">
            <KeyRound className="w-4 h-4 text-[#16794a] dark:text-[#34D399] shrink-0 mt-0.5" />
            <div className="min-w-0 flex-1">
              <p className="text-[0.8125rem] font-bold text-slate-900 dark:text-white">
                Cole o código de autorização
              </p>
              <p className="text-[0.75rem] text-slate-600 dark:text-slate-300 mt-0.5 leading-snug">
                Autorize o acesso na página aberta e cole abaixo o código exibido pelo Mastodon.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <input
              type="text"
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
              placeholder="Cole o código aqui..."
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              required
              className="flex-1 h-10 px-3 rounded-xl bg-white dark:bg-[#151E27] border border-[#CBD5E1] dark:border-[#2D3B49] text-[0.875rem] text-slate-900 dark:text-white focus:outline-none focus:border-[#16794a]"
            />
            <button
              type="submit"
              disabled={completingManual || !manualCode.trim()}
              className="h-10 px-4 rounded-xl bg-[#16794a] hover:bg-[#115E39] disabled:opacity-55 text-white text-[0.8125rem] font-bold shrink-0 inline-flex items-center gap-1.5"
            >
              {completingManual ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
              <span>Confirmar</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => openExternalUrl(manualAuthPending.authUrl)}
            className="inline-flex items-center gap-1 text-[0.75rem] font-semibold text-[#16794a] dark:text-[#34D399] hover:underline"
          >
            <ExternalLink className="w-3 h-3" />
            <span>Reabrir página de autorização</span>
          </button>
        </form>
      )}
    </div>
  );
}
