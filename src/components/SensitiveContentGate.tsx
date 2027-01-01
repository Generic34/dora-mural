import React, { useEffect, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import {
  getShowSensitiveContent,
  loadMutedUsers,
  setShowSensitiveContent,
  subscribeMutedUsers,
  subscribeShowSensitiveContent,
} from '../services/fediverseStorage';
import { useI18n } from '../i18n/I18nContext';

export function useShowSensitiveContent(): [boolean, (next: boolean) => void] {
  const [enabled, setEnabled] = useState<boolean>(() => getShowSensitiveContent());

  useEffect(() => {
    return subscribeShowSensitiveContent(setEnabled);
  }, []);

  return [enabled, setShowSensitiveContent];
}

export function useMutedUsers(): string[] {
  const [muted, setMuted] = useState<string[]>(() => loadMutedUsers());

  useEffect(() => {
    return subscribeMutedUsers(setMuted);
  }, []);

  return muted;
}

interface SensitiveMediaGateProps {
  sensitive?: boolean;
  spoilerText?: string | null;
  statusKey?: string;
  compact?: boolean;
  children: React.ReactNode;
  className?: string;
}

/**
 * Wraps media (images / videos) and applies a clean blur (`blur-[16px]`) when the status is marked
 * sensitive/NSFW or carries a content warning and the user has "Show sensitive content" OFF.
 * No icons, symbols, or text overlays are placed over the media; tapping the media reveals/hides it.
 */
export function SensitiveMediaGate({
  sensitive,
  spoilerText,
  statusKey,
  compact = false,
  children,
  className = '',
}: SensitiveMediaGateProps) {
  const [showAuto] = useShowSensitiveContent();
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    setRevealed(false);
  }, [statusKey]);

  const warningText = (spoilerText || '').trim();
  const isMarkedSensitive = Boolean(sensitive) || Boolean(warningText);
  const shouldHide = isMarkedSensitive && !showAuto && !revealed;

  if (!isMarkedSensitive || showAuto) {
    return <div className={`relative ${className}`}>{children}</div>;
  }

  if (!shouldHide) {
    return (
      <div
        className={`relative ${className}`}
        onClick={
          !compact
            ? (e) => {
                e.stopPropagation();
                setRevealed(false);
              }
            : undefined
        }
      >
        {children}
      </div>
    );
  }

  return (
    <div
      className={`relative overflow-hidden cursor-pointer ${className}`}
      onClick={(e) => {
        e.stopPropagation();
        setRevealed(true);
      }}
    >
      <div className="w-full h-full blur-[16px] scale-105 pointer-events-none select-none transition-[filter,transform] duration-200">
        {children}
      </div>
    </div>
  );
}

interface SensitiveSpoilerGateProps {
  spoilerText?: string | null;
  statusKey?: string;
  children: React.ReactNode;
}

/**
 * Hides text behind a content warning (`spoiler_text`) until tapped when
 * "Show sensitive content automatically" is OFF.
 */
export function SensitiveSpoilerGate({
  spoilerText,
  statusKey,
  children,
}: SensitiveSpoilerGateProps) {
  const { t } = useI18n();
  const [showAuto] = useShowSensitiveContent();
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    setRevealed(false);
  }, [statusKey]);

  const warningText = (spoilerText || '').trim();
  if (!warningText) {
    return <>{children}</>;
  }

  if (showAuto || revealed) {
    return (
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-900/60 text-[0.75rem] text-amber-900 dark:text-amber-200">
          <span className="font-semibold truncate">{warningText}</span>
          {!showAuto && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setRevealed(false);
              }}
              className="font-bold underline shrink-0"
            >
              {t.sensitiveContentHide}
            </button>
          )}
        </div>
        {children}
      </div>
    );
  }

  return (
    <div
      onClick={(e) => {
        e.stopPropagation();
        setRevealed(true);
      }}
      className="rounded-xl bg-slate-100 dark:bg-[#10171E] border border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5 text-center cursor-pointer"
    >
      <div className="inline-flex items-center gap-1.5 text-[0.8125rem] font-bold text-amber-800 dark:text-amber-300">
        <EyeOff className="w-4 h-4 shrink-0" />
        <span className="break-words">{warningText}</span>
      </div>
      <div>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setRevealed(true);
          }}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white dark:bg-slate-800 border border-[#CBD5E1] dark:border-[#2D3B49] text-[0.8125rem] font-bold text-slate-900 dark:text-white shadow-2xs hover:border-[#16794a] dark:hover:border-[#34D399] transition-colors"
        >
          <Eye className="w-3.5 h-3.5 text-[#16794a] dark:text-[#34D399]" />
          <span>{t.sensitiveContentTapToView}</span>
        </button>
      </div>
    </div>
  );
}
