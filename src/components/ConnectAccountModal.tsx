import React, { useState } from 'react';
import {
  ArrowLeft,
  Globe,
  FileText,
  UserPlus,
} from 'lucide-react';
import {
  FediverseProvider,
  MastodonSession,
  WriteFreelySession,
} from '../types/fediverse';
import { FediverseConnectForm } from './FediverseConnectForm';
import { FediverseGuideModal } from './FediverseGuideModal';
import { useI18n } from '../i18n/I18nContext';

type MuralProvider = Extract<FediverseProvider, 'mastodon' | 'writefreely'>;

interface ConnectAccountModalProps {
  provider: MuralProvider;
  initialInstance?: string;
  onBack: () => void;
  onSuccessMastodon?: (session: MastodonSession) => void;
  onSuccessWriteFreely?: (session: WriteFreelySession) => void;
}

export function ConnectAccountModal({
  provider,
  initialInstance,
  onBack,
  onSuccessMastodon,
  onSuccessWriteFreely,
}: ConnectAccountModalProps) {
  const { t } = useI18n();
  const [selectedProvider, setSelectedProvider] = useState<MuralProvider>(provider);
  const [signupModalOpen, setSignupModalOpen] = useState(false);

  const headerInfo =
    selectedProvider === 'writefreely'
      ? {
          title: t.connectTitleWriteFreely,
          subtitle: t.connectSubWriteFreely,
          icon: FileText,
          badgeClass: 'bg-[#1351B4] text-white',
        }
      : {
          title: t.connectTitleMastodon,
          subtitle: t.connectSubMastodon,
          icon: Globe,
          badgeClass: 'bg-[#16794a] text-white',
        };

  const Icon = headerInfo.icon;

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#EEF3F8] dark:bg-[#0C1116] relative">
      <header className="shrink-0 dora-desktop-header border-b border-[#CBD5E1] dark:border-[#24303C] px-3 py-3 flex items-center gap-2.5">
        <button
          type="button"
          onClick={onBack}
          aria-label={t.back}
          className="w-9 h-9 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 flex items-center justify-center shrink-0"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <div
          className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${headerInfo.badgeClass}`}
        >
          <Icon className="w-4 h-4" />
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="font-display font-bold text-[1rem] text-slate-900 dark:text-white leading-tight truncate">
            {headerInfo.title}
          </h1>
          <p className="text-[0.75rem] text-slate-600 dark:text-slate-400 truncate">
            {headerInfo.subtitle}
          </p>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* Provider switch between Mastodon & WriteFreely */}
        <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-slate-200/75 dark:bg-[#151E27] border border-[#CBD5E1]/70 dark:border-[#24303C]">
          <button
            type="button"
            onClick={() => setSelectedProvider('mastodon')}
            className={`h-9 rounded-lg text-[0.8125rem] font-semibold flex items-center justify-center gap-1.5 transition-colors ${
              selectedProvider === 'mastodon'
                ? 'bg-white dark:bg-[#1E2A36] text-[#16794a] dark:text-[#34D399] shadow-2xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Globe className="w-3.5 h-3.5" />
            <span>Mastodon</span>
          </button>
          <button
            type="button"
            onClick={() => setSelectedProvider('writefreely')}
            className={`h-9 rounded-lg text-[0.8125rem] font-semibold flex items-center justify-center gap-1.5 transition-colors ${
              selectedProvider === 'writefreely'
                ? 'bg-white dark:bg-[#1E2A36] text-[#1351B4] dark:text-[#60A5FA] shadow-2xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            <span>WriteFreely</span>
          </button>
        </div>

        <div className="bg-white dark:bg-[#151E27] rounded-2xl border border-[#CBD5E1] dark:border-[#24303C] p-4 shadow-2xs">
          <FediverseConnectForm
            key={selectedProvider}
            provider={selectedProvider}
            initialInstance={selectedProvider === provider ? initialInstance : undefined}
            onSuccessMastodon={onSuccessMastodon}
            onSuccessWriteFreely={onSuccessWriteFreely}
          />
        </div>

        {/* Quick Signup Option */}
        <div className="bg-white dark:bg-[#151E27] rounded-2xl border border-[#CBD5E1] dark:border-[#24303C] p-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="font-semibold text-[0.875rem] text-slate-900 dark:text-white">
              {t.connectNoAccountTitle}
            </p>
            <p className="text-[0.75rem] text-slate-600 dark:text-slate-400 mt-0.5">
              {t.connectNoAccountDesc}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setSignupModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#EBF7F1] dark:bg-[#16794a]/25 text-[#115E39] dark:text-[#86EFAC] text-[0.8125rem] font-semibold shrink-0 hover:bg-[#DCFCE7] dark:hover:bg-[#16794a]/35"
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>{t.connectCreateAccount}</span>
          </button>
        </div>
      </div>

      {signupModalOpen && (
        <FediverseGuideModal
          initialProvider={selectedProvider}
          onlySignupPicker
          onClose={() => setSignupModalOpen(false)}
        />
      )}
    </div>
  );
}
