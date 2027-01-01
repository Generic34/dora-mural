import React, { useState } from 'react';
import {
  X,
  Globe,
  Key,
  FileText,
  ExternalLink,
  Sparkles,
  CheckCircle2,
  ArrowRight,
  MessageSquare,
} from 'lucide-react';
import { FediverseProvider } from '../types/fediverse';
import { useI18n } from '../i18n/I18nContext';
import { openExternalUrl } from '../utils/doraBridge';

interface FediverseGuideModalProps {
  initialProvider?: FediverseProvider;
  onlySignupPicker?: boolean;
  onClose: () => void;
}

interface OpenInstanceOption {
  host: string;
  signupUrl: string;
  desc: string;
}

const OPEN_INSTANCES: Record<
  'mastodon' | 'writefreely',
  {
    label: string;
    instances: OpenInstanceOption[];
  }
> = {
  mastodon: {
    label: 'Mastodon',
    instances: [
      {
        host: 'mastodon.social',
        signupUrl: 'https://mastodon.social/auth/sign_up',
        desc: 'Comunidade global · rápido e confiável',
      },
      {
        host: 'bolha.us',
        signupUrl: 'https://bolha.us/auth/sign_up',
        desc: 'Comunidade ativa em português / Brasil',
      },
      {
        host: 'ursal.zone',
        signupUrl: 'https://ursal.zone/auth/sign_up',
        desc: 'Servidor brasileiro de cultura e comunidade',
      },
      {
        host: 'mstdn.social',
        signupUrl: 'https://mstdn.social/auth/sign_up',
        desc: 'Servidor aberto geral com boa moderação',
      },
    ],
  },
  writefreely: {
    label: 'WriteFreely',
    instances: [
      {
        host: 'write.as',
        signupUrl: 'https://write.as/signup',
        desc: 'Plataforma minimalista para artigos longos',
      },
      {
        host: 'paper.wf',
        signupUrl: 'https://paper.wf/',
        desc: 'Comunidade aberta de escrita no Fediverso',
      },
      {
        host: 'writefreely.org',
        signupUrl: 'https://writefreely.org/instances',
        desc: 'Diretório oficial de servidores abertos de blog',
      },
    ],
  },
};

export function FediverseGuideModal({
  initialProvider = 'mastodon',
  onlySignupPicker = false,
  onClose,
}: FediverseGuideModalProps) {
  const { t } = useI18n();
  const [showSignupPicker, setShowSignupPicker] = useState(onlySignupPicker);
  const [selectedProvider, setSelectedProvider] = useState<'mastodon' | 'writefreely'>(
    initialProvider === 'writefreely' ? 'writefreely' : 'mastodon'
  );

  const currentProviderData = OPEN_INSTANCES[selectedProvider];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t.guideTitle}
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[92%] bg-white dark:bg-[#10171E] rounded-t-3xl sm:rounded-3xl border border-[#CBD5E1] dark:border-[#24303C] shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="shrink-0 px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-display font-extrabold text-[1.125rem] text-slate-900 dark:text-white leading-tight">
              {showSignupPicker
                ? `${t.guideSignupTitle} (${currentProviderData.label})`
                : t.guideTitle}
            </h2>
            <p className="text-[0.8125rem] text-slate-600 dark:text-slate-400 mt-0.5">
              {showSignupPicker ? t.guideSignupSubtitle : t.guideSubtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.close}
            className="w-9 h-9 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0 hover:bg-slate-200 dark:hover:bg-slate-700"
          >
            <X className="w-5 h-5" />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {!showSignupPicker ? (
            <>
              <section className="rounded-2xl bg-[#EEF3F8] dark:bg-[#151E27] border border-slate-200 dark:border-slate-800 p-4 space-y-2">
                <div className="flex items-center gap-2 text-[#16794a] dark:text-[#34D399]">
                  <Globe className="w-5 h-5 shrink-0" />
                  <h3 className="font-display font-bold text-[1rem] text-slate-900 dark:text-white">
                    {t.guideOpenWebTitle}
                  </h3>
                </div>
                <p className="text-[0.875rem] text-slate-700 dark:text-slate-300 leading-relaxed">
                  {t.guideOpenWebBody}
                </p>
              </section>

              <section className="rounded-2xl bg-[#EEF3F8] dark:bg-[#151E27] border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <div className="flex items-center gap-2 text-[#16794a] dark:text-[#34D399]">
                  <Key className="w-5 h-5 shrink-0" />
                  <h3 className="font-display font-bold text-[1rem] text-slate-900 dark:text-white">
                    {t.guideMasterKeyTitle}
                  </h3>
                </div>
                <p className="text-[0.875rem] text-slate-700 dark:text-slate-300 leading-relaxed">
                  {t.guideMasterKeyBody}
                </p>

                <div className="grid grid-cols-1 gap-2">
                  <div className="flex items-center gap-2.5 bg-white dark:bg-[#10171E] rounded-xl p-2.5 border border-slate-200 dark:border-slate-800">
                    <MessageSquare className="w-4 h-4 text-[#16794a] dark:text-[#34D399] shrink-0" />
                    <span className="text-[0.8125rem] text-slate-800 dark:text-slate-200">
                      <strong>Mastodon</strong> — notas, conversas, mídia e notificações do Mural
                    </span>
                  </div>
                  <div className="flex items-center gap-2.5 bg-white dark:bg-[#10171E] rounded-xl p-2.5 border border-slate-200 dark:border-slate-800">
                    <FileText className="w-4 h-4 text-[#1351B4] dark:text-sky-400 shrink-0" />
                    <span className="text-[0.8125rem] text-slate-800 dark:text-slate-200">
                      <strong>WriteFreely</strong> — {t.loginArticlesRole}
                    </span>
                  </div>
                </div>
              </section>

              <section className="rounded-2xl bg-[#EBF7F1] dark:bg-[#16794a]/15 border border-[#B7DFC9] dark:border-[#16794a]/40 p-4 space-y-2.5">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#16794a] dark:text-[#34D399]" />
                  <h3 className="font-display font-bold text-[0.9375rem] text-[#115E39] dark:text-emerald-200">
                    {t.guideStepsTitle}
                  </h3>
                </div>
                <ol className="space-y-2 text-[0.875rem] text-[#115E39] dark:text-emerald-100">
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#16794a] dark:text-[#34D399]" />
                    <span>{t.guideStep1}</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#16794a] dark:text-[#34D399]" />
                    <span>{t.guideStep2}</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#16794a] dark:text-[#34D399]" />
                    <span>{t.guideStep3}</span>
                  </li>
                </ol>
              </section>
            </>
          ) : (
            <>
              {!onlySignupPicker && (
                <div className="flex gap-1.5 overflow-x-auto pb-1 scrollbar-none">
                  {(['mastodon', 'writefreely'] as const).map((prov) => (
                    <button
                      key={prov}
                      type="button"
                      onClick={() => setSelectedProvider(prov)}
                      className={`px-3 py-1.5 rounded-full text-[0.8125rem] font-semibold shrink-0 border transition-colors ${
                        selectedProvider === prov
                          ? 'bg-[#16794a] text-white border-[#16794a]'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {OPEN_INSTANCES[prov].label}
                    </button>
                  ))}
                </div>
              )}

              <div className="rounded-2xl bg-[#EBF7F1] dark:bg-[#16794a]/15 border border-[#B7DFC9] dark:border-[#16794a]/40 p-3.5">
                <p className="text-[0.8125rem] text-[#115E39] dark:text-emerald-100 leading-relaxed">
                  {t.guideSignupDisclaimer}
                </p>
              </div>

              <p className="text-[0.8125rem] text-slate-600 dark:text-slate-400 leading-relaxed">
                {t.guideSignupHint}
              </p>

              <div className="space-y-2.5">
                {currentProviderData.instances.map((inst) => (
                  <a
                    key={inst.host}
                    href={inst.signupUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => {
                      e.preventDefault();
                      openExternalUrl(inst.signupUrl);
                    }}
                    className="flex items-center justify-between gap-3 p-3.5 rounded-2xl bg-[#EEF3F8] dark:bg-[#151E27] border border-[#CBD5E1] dark:border-[#24303C] hover:border-[#16794a] dark:hover:border-[#34D399] transition-colors"
                  >
                    <div className="min-w-0">
                      <p className="font-display font-bold text-[0.9375rem] text-slate-900 dark:text-white">
                        {inst.host}
                      </p>
                      <p className="text-[0.8125rem] text-slate-600 dark:text-slate-400 leading-snug mt-0.5">
                        {inst.desc}
                      </p>
                    </div>
                    <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#16794a] text-white text-[0.75rem] font-semibold shrink-0">
                      <span>{t.guideRegisterBtn}</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </span>
                  </a>
                ))}
              </div>
            </>
          )}
        </div>

        <footer className="shrink-0 px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#10171E] flex items-center gap-2.5">
          {!showSignupPicker ? (
            <button
              type="button"
              onClick={() => setShowSignupPicker(true)}
              className="w-full h-12 rounded-xl bg-[#16794a] hover:bg-[#115E39] text-white font-display font-bold text-[0.9375rem] flex items-center justify-center gap-2 transition-colors"
            >
              <span>{t.guideCreateNow}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          ) : (
            <>
              {!onlySignupPicker && (
                <button
                  type="button"
                  onClick={() => setShowSignupPicker(false)}
                  className="px-4 h-11 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 font-semibold text-[0.875rem]"
                >
                  {t.guideBackToGuide}
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="flex-1 h-11 rounded-xl bg-[#16794a] hover:bg-[#115E39] text-white font-display font-bold text-[0.875rem]"
              >
                {t.guideAlreadyCreated}
              </button>
            </>
          )}
        </footer>
      </div>
    </div>
  );
}
