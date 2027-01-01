import React, { useEffect, useRef, useState } from 'react';
import { Bookmark, MessageCircle, Quote, Repeat2, Share2, Volume2 } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { togglePostReadAloud, usePostReadAloud } from '../services/voiceAiAssistantService';
import { AnimatedHeartButton } from './AnimatedHeartButton';

interface PostActionBarProps {
  favourited?: boolean;
  favouritesCount: number;
  reblogged?: boolean;
  reblogsCount: number;
  repliesCount: number;
  bookmarked?: boolean;
  showBookmark?: boolean;
  showLike?: boolean;
  showRepost?: boolean;
  showComment?: boolean;
  readAloudId?: string;
  readAloudText?: string;
  /**
   * When false (e.g. user is not logged into the post's network), tapping Repost invokes
   * `onToggleRepost` directly so the caller can block & show the login toast without opening the popover.
   */
  canOpenRepostMenu?: boolean;
  onToggleLike: () => void;
  onToggleRepost?: () => void;
  onQuoteRepost?: () => void;
  onComment?: () => void;
  onShare: () => void;
  onToggleBookmark?: () => void;
}

/**
 * Standardized Dora Social post action bar used consistently across Mural, Post Detail, and Search cards:
 * - Discreet Bookmark (and optional Read Aloud when voice is enabled) on the left
 * - Like (with authorial fluid fill + organic tilt + single thin ring), Repost, Comment, and Share on the RIGHT
 */
export function PostActionBar({
  favourited,
  favouritesCount,
  reblogged,
  reblogsCount,
  repliesCount,
  bookmarked,
  showBookmark = true,
  showLike = true,
  showRepost = true,
  showComment = true,
  readAloudId,
  readAloudText,
  canOpenRepostMenu = true,
  onToggleLike,
  onToggleRepost,
  onQuoteRepost,
  onComment,
  onShare,
  onToggleBookmark,
}: PostActionBarProps) {
  const { t, lang } = useI18n();
  const { voiceEnabled, isSpeakingThis } = usePostReadAloud(readAloudId);
  const [repostMenuOpen, setRepostMenuOpen] = useState(false);
  const repostWrapRef = useRef<HTMLDivElement | null>(null);
  const canReadAloud = Boolean(
    voiceEnabled && readAloudId && readAloudText && readAloudText.trim().length > 0
  );

  useEffect(() => {
    if (!repostMenuOpen) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      if (repostWrapRef.current && !repostWrapRef.current.contains(e.target as Node)) {
        setRepostMenuOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setRepostMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [repostMenuOpen]);

  const handleRepostButtonClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (onQuoteRepost && canOpenRepostMenu) {
      setRepostMenuOpen((prev) => !prev);
      return;
    }
    onToggleRepost?.();
  };

  return (
    <div className="pt-2 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-2">
      <div className="flex items-center gap-1">
        {showBookmark && onToggleBookmark && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleBookmark();
            }}
            aria-label={bookmarked ? t.saved : t.save}
            className={`p-1.5 rounded-full transition-colors ${
              bookmarked
                ? 'text-[#16794a] dark:text-[#34D399]'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <Bookmark className="w-4 h-4" fill={bookmarked ? 'currentColor' : 'none'} />
          </button>
        )}

        {canReadAloud && readAloudId && readAloudText && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void togglePostReadAloud(readAloudId, readAloudText, lang);
            }}
            aria-label={isSpeakingThis ? 'Parar leitura em voz alta' : 'Ler postagem em voz alta'}
            aria-pressed={isSpeakingThis}
            title={isSpeakingThis ? 'Parar leitura' : 'Ler em voz alta'}
            className={`p-1.5 rounded-full transition-colors ${
              isSpeakingThis
                ? 'text-[#16794a] dark:text-[#34D399] bg-[#EBF7F1] dark:bg-[#16794a]/25'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <Volume2 className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Standardized Action Buttons aligned cleanly on the RIGHT */}
      <div className="flex items-center gap-3.5 ml-auto">
        {showLike && (
          <AnimatedHeartButton
            liked={Boolean(favourited)}
            count={favouritesCount}
            onToggle={onToggleLike}
            ariaLabel={t.like}
            size={20}
          />
        )}

        {showRepost && onToggleRepost && (
          <div ref={repostWrapRef} className="relative inline-flex items-center justify-center">
            <button
              type="button"
              onClick={handleRepostButtonClick}
              aria-label={t.repost}
              aria-expanded={repostMenuOpen}
              className={`inline-flex items-center gap-1 text-[0.8125rem] font-semibold transition-colors ${
                reblogged
                  ? 'text-[#16794a] dark:text-[#34D399]'
                  : 'text-slate-600 dark:text-slate-400 hover:text-[#16794a]'
              }`}
            >
              <Repeat2 className="w-[18px] h-[18px]" />
              {reblogsCount > 0 && <span className="tabular-nums">{reblogsCount}</span>}
            </button>

            {repostMenuOpen && (
              <div
                role="menu"
                onClick={(e) => e.stopPropagation()}
                className="absolute bottom-full right-0 mb-2 w-52 rounded-xl bg-white dark:bg-[#1B2632] border border-[#CBD5E1] dark:border-[#2C3A47] shadow-xl py-1 z-40"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setRepostMenuOpen(false);
                    onToggleRepost();
                  }}
                  className="w-full px-3.5 py-2.5 flex items-center gap-2.5 text-left text-[0.84rem] font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors"
                >
                  <Repeat2 className="w-4 h-4 text-[#16794a] dark:text-[#34D399] shrink-0" />
                  <span>{reblogged ? 'Desfazer repost' : 'Repostar'}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setRepostMenuOpen(false);
                    onQuoteRepost?.();
                  }}
                  className="w-full px-3.5 py-2.5 flex items-center gap-2.5 text-left text-[0.84rem] font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors"
                >
                  <Quote className="w-4 h-4 text-[#1351B4] dark:text-sky-400 shrink-0" />
                  <span>Citar com comentário</span>
                </button>
              </div>
            )}
          </div>
        )}

        {showComment && onComment && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onComment();
            }}
            aria-label={t.comment}
            className="inline-flex items-center gap-1 text-[0.8125rem] font-semibold text-slate-600 dark:text-slate-400 hover:text-[#1351B4] transition-colors"
          >
            <MessageCircle className="w-[18px] h-[18px]" />
            {repliesCount > 0 && <span className="tabular-nums">{repliesCount}</span>}
          </button>
        )}

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onShare();
          }}
          aria-label={t.share}
          className="inline-flex items-center text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors"
        >
          <Share2 className="w-[18px] h-[18px]" />
        </button>
      </div>
    </div>
  );
}
