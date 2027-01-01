import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Languages, Loader2 } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { MastodonSession, PixelfedSession } from '../types/fediverse';
import {
  isLikelySameLanguage,
  translateText,
  TranslationSourceNetwork,
  useAutoTranslateEnabled,
} from '../services/translationService';

export interface UsePostTranslationOptions {
  text: string;
  session?: MastodonSession | PixelfedSession | null;
  statusId?: string;
  source?: TranslationSourceNetwork;
  sourceLang?: string | null;
  cacheKey?: string;
  onError?: (msg: string) => void;
  disabled?: boolean;
  debounceMs?: number;
}

export function usePostTranslation({
  text,
  session,
  statusId,
  source,
  sourceLang,
  cacheKey: _cacheKey,
  onError: _onError,
  disabled = false,
  debounceMs = 0,
}: UsePostTranslationOptions) {
  const { lang: language } = useI18n();
  const [autoEnabled] = useAutoTranslateEnabled();
  const [translatedText, setTranslatedText] = useState<string | null>(null);
  const [showTranslated, setShowTranslated] = useState(false);
  const [translating, setTranslating] = useState(false);
  const containerRef = useRef<any>(null);
  const autoTriggeredKeyRef = useRef<string>('');
  const userToggledOriginalRef = useRef(false);

  // Reset translation state when content or app language changes
  useEffect(() => {
    setTranslatedText(null);
    setShowTranslated(false);
    autoTriggeredKeyRef.current = '';
    userToggledOriginalRef.current = false;
  }, [text, language, statusId]);

  const translateNow = useCallback(async () => {
    const trimmed = text.trim();
    if (!trimmed) return;

    if (translatedText) {
      setShowTranslated((prev) => {
        const next = !prev;
        userToggledOriginalRef.current = !next;
        return next;
      });
      return;
    }

    setTranslating(true);
    try {
      const result = await translateText({
        text: trimmed,
        targetLang: language,
        session: source && source !== 'mastodon' ? null : session,
        statusId: source && source !== 'mastodon' ? undefined : statusId,
        source,
        sourceLang,
      });
      if (result && result.trim() !== trimmed) {
        setTranslatedText(result);
        setShowTranslated(true);
        userToggledOriginalRef.current = false;
      }
    } finally {
      setTranslating(false);
    }
  }, [text, translatedText, language, session, statusId, source, sourceLang]);

  const showOriginal = useCallback(() => {
    setShowTranslated(false);
    userToggledOriginalRef.current = true;
  }, []);

  const showTranslationAgain = useCallback(() => {
    if (translatedText) {
      setShowTranslated(true);
      userToggledOriginalRef.current = false;
    } else {
      void translateNow();
    }
  }, [translatedText, translateNow]);

  // Global auto-translate using IntersectionObserver so only visible posts/items are translated
  useEffect(() => {
    if (disabled || !autoEnabled) return;
    if (translatedText) return;
    const trimmed = text.trim();
    if (!trimmed || trimmed.length < 4) return;
    if (userToggledOriginalRef.current) return;
    if (isLikelySameLanguage(trimmed, language, sourceLang)) return;

    const triggerKey = `${language}:${source || 'm'}:${statusId || ''}:${trimmed.slice(0, 48)}`;
    if (autoTriggeredKeyRef.current === triggerKey) return;

    let cancelled = false;
    let completed = false;
    let debounceTimer: number | null = null;

    const triggerTranslation = () => {
      if (cancelled || autoTriggeredKeyRef.current === triggerKey) return;
      autoTriggeredKeyRef.current = triggerKey;
      setTranslating(true);
      void translateText({
        text: trimmed,
        targetLang: language,
        session: source && source !== 'mastodon' ? null : session,
        statusId: source && source !== 'mastodon' ? undefined : statusId,
        source,
        sourceLang,
      })
        .then((res) => {
          if (!cancelled) {
            completed = true;
            if (res && res.trim() !== trimmed) {
              setTranslatedText(res);
              if (!userToggledOriginalRef.current) setShowTranslated(true);
            }
          }
        })
        .finally(() => {
          if (!cancelled) setTranslating(false);
        });
    };

    const node = containerRef.current;
    const isAlreadyInViewport = (() => {
      if (!node || typeof window === 'undefined') return true;
      try {
        const rect = node.getBoundingClientRect();
        return rect.height > 0 && rect.bottom >= -150 && rect.top <= window.innerHeight + 150;
      } catch {
        return false;
      }
    })();

    if (!node || typeof IntersectionObserver === 'undefined' || (isAlreadyInViewport && debounceMs === 0)) {
      triggerTranslation();
      return () => {
        cancelled = true;
        if (!completed && autoTriggeredKeyRef.current === triggerKey) {
          autoTriggeredKeyRef.current = '';
        }
      };
    }

    const observer = new IntersectionObserver(
      (entries) => {
        const isVisible = entries.some((e) => e.isIntersecting);
        if (!isVisible) {
          if (debounceTimer !== null) {
            window.clearTimeout(debounceTimer);
            debounceTimer = null;
          }
          return;
        }
        if (debounceMs > 0) {
          if (debounceTimer !== null) window.clearTimeout(debounceTimer);
          debounceTimer = window.setTimeout(() => {
            debounceTimer = null;
            observer.disconnect();
            triggerTranslation();
          }, debounceMs);
        } else {
          observer.disconnect();
          triggerTranslation();
        }
      },
      { rootMargin: debounceMs > 0 ? '40px' : '120px', threshold: 0.01 }
    );

    observer.observe(node);
    return () => {
      cancelled = true;
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
      observer.disconnect();
      if (!completed && autoTriggeredKeyRef.current === triggerKey) {
        autoTriggeredKeyRef.current = '';
      }
    };
  }, [
    autoEnabled,
    disabled,
    translatedText,
    text,
    language,
    session,
    statusId,
    source,
    sourceLang,
    debounceMs,
  ]);

  return {
    containerRef,
    translatedText,
    showTranslated,
    translating,
    translateNow,
    showOriginal,
    showTranslationAgain,
  };
}

interface TranslatedBadgeProps {
  showTranslated: boolean;
  hasTranslation: boolean;
  translating: boolean;
  onShowOriginal: () => void;
  onShowTranslation: () => void;
  compact?: boolean;
}

export function TranslatedBadge({
  showTranslated,
  hasTranslation,
  translating,
  onShowOriginal,
  onShowTranslation,
  compact = false,
}: TranslatedBadgeProps) {
  const { t } = useI18n();

  if (translating) {
    return (
      <div className="mt-1.5 inline-flex items-center gap-1.5 text-[0.75rem] text-slate-500 dark:text-slate-400">
        <Loader2 className="w-3 h-3 animate-spin text-[#16794a] dark:text-[#34D399]" />
        <span>{t.translatingLabel}</span>
      </div>
    );
  }

  if (!hasTranslation) return null;

  return (
    <div
      className={`mt-1.5 flex items-center gap-2 ${
        compact ? 'text-[0.6875rem]' : 'text-[0.75rem]'
      }`}
      onClick={(e) => e.stopPropagation()}
    >
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#EBF7F1] dark:bg-[#16794a]/25 text-[#115E39] dark:text-[#86EFAC] font-semibold">
        <Languages className="w-3 h-3 shrink-0" />
        <span>{t.translatedBadge}</span>
      </span>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          if (showTranslated) {
            onShowOriginal();
          } else {
            onShowTranslation();
          }
        }}
        className="font-semibold text-[#16794a] dark:text-[#34D399] hover:underline"
      >
        {showTranslated ? t.viewOriginal : t.viewTranslation}
      </button>
    </div>
  );
}

interface AutoTranslateTextProps {
  text: string;
  className?: string;
  as?: 'p' | 'h2' | 'h3' | 'span' | 'div';
  showBadge?: boolean;
  compactBadge?: boolean;
  sourceLang?: string | null;
  cacheKey?: string;
  debounceMs?: number;
  fallback?: React.ReactNode;
}

export function AutoTranslateText({
  text,
  className = '',
  as: Tag = 'p',
  showBadge = false,
  compactBadge = true,
  sourceLang,
  cacheKey,
  debounceMs = 0,
  fallback,
}: AutoTranslateTextProps) {
  const tr = usePostTranslation({ text, sourceLang, cacheKey, debounceMs });
  const isTranslated = tr.showTranslated && Boolean(tr.translatedText);

  if (Tag === 'span' && !showBadge) {
    return (
      <span ref={tr.containerRef} className={className}>
        {isTranslated ? tr.translatedText : text}
      </span>
    );
  }

  return (
    <div ref={tr.containerRef} className="min-w-0">
      {isTranslated ? (
        <Tag className={className || 'whitespace-pre-wrap break-words'}>{tr.translatedText}</Tag>
      ) : fallback ? (
        fallback
      ) : (
        <Tag className={className}>{text}</Tag>
      )}
      {showBadge && (
        <TranslatedBadge
          showTranslated={tr.showTranslated}
          hasTranslation={Boolean(tr.translatedText)}
          translating={tr.translating}
          onShowOriginal={tr.showOriginal}
          onShowTranslation={tr.showTranslationAgain}
          compact={compactBadge}
        />
      )}
    </div>
  );
}
