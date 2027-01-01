import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  MoreVertical,
  Link2,
  Share2,
  VolumeX,
  Pencil,
  Trash2,
  X,
  Loader2,
  Languages,
} from 'lucide-react';
import {
  MastodonSession,
  MastodonStatus,
  PixelfedSession,
} from '../types/fediverse';
import {
  deleteFediverseStatus,
  editFediverseStatus,
  fetchFediverseStatusSource,
  muteMastodonAccount,
} from '../services/fediverseApi';
import { addMutedUsers, buildMutedKeysForAccount } from '../services/fediverseStorage';
import { htmlToPlainText } from '../utils/safeHtml';
import { getShareCopiedToast, shareExternally } from '../utils/shareUtils';
import { useI18n } from '../i18n/I18nContext';

interface PostOverflowMenuProps {
  status: MastodonStatus;
  source?: 'mastodon' | 'pixelfed' | 'peertube' | 'writefreely';
  instanceOrigin?: string;
  overrideUrl?: string;
  mastodonSession: MastodonSession | null;
  sourceSession?: MastodonSession | PixelfedSession | null;
  isSyntheticArticle?: boolean;
  onTranslate?: () => void;
  isTranslated?: boolean;
  translating?: boolean;
  onEdited?: (updated: MastodonStatus) => void;
  onDeleted?: (statusId: string) => void;
  onMutedAccount?: (accountId: string) => void;
  onShowToast: (msg: string) => void;
}

export function PostOverflowMenu({
  status,
  source,
  instanceOrigin,
  overrideUrl,
  mastodonSession,
  sourceSession,
  isSyntheticArticle = false,
  onTranslate,
  isTranslated = false,
  translating = false,
  onEdited,
  onDeleted,
  onMutedAccount,
  onShowToast,
}: PostOverflowMenuProps) {
  const { t } = useI18n();
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [editDraft, setEditDraft] = useState('');
  const [editSpoilerText, setEditSpoilerText] = useState<string | undefined>(undefined);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const resolvedSource: 'mastodon' | 'pixelfed' | 'peertube' | 'writefreely' =
    source || (isSyntheticArticle ? 'writefreely' : 'mastodon');

  // Strict session isolation: never pass Mastodon session to non-Mastodon status IDs
  const editSession: MastodonSession | PixelfedSession | null =
    resolvedSource === 'mastodon'
      ? mastodonSession
      : resolvedSource === 'pixelfed'
        ? sourceSession && sourceSession !== mastodonSession
          ? sourceSession
          : null
        : null;

  const currentUserId = editSession?.account.id;
  const currentUserAcct = editSession?.account.acct?.toLowerCase();

  const isOwnPost = Boolean(
    !isSyntheticArticle &&
      editSession &&
      (resolvedSource === 'mastodon' || resolvedSource === 'pixelfed') &&
      (status.account.id === currentUserId ||
        (currentUserAcct && status.account.acct?.toLowerCase() === currentUserAcct))
  );

  // Muting works across ALL networks: Mastodon uses server mute + local list;
  // Pixelfed, PeerTube & WriteFreely save author acct to localStorage mutedUsers.
  const canMute = Boolean(
    !isOwnPost && (status.account.id || status.account.acct || status.account.username)
  );

  const updateMenuPosition = () => {
    const btn = triggerRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const menuWidth = 204;
    const estimatedHeight = 260;
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;

    let left = rect.right - menuWidth;
    if (left < 10) left = 10;
    if (left + menuWidth > viewportW - 10) left = viewportW - menuWidth - 10;

    let top = rect.bottom + 6;
    if (top + estimatedHeight > viewportH - 12 && rect.top - estimatedHeight > 12) {
      top = Math.max(12, rect.top - estimatedHeight);
    }

    setMenuPos({ top, left });
  };

  useLayoutEffect(() => {
    if (!menuOpen) return;
    updateMenuPosition();
  }, [menuOpen]);

  useEffect(() => {
    if (!menuOpen) return;

    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setMenuOpen(false);
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    const handleScrollOrResize = () => {
      setMenuOpen(false);
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown, { passive: true });
    document.addEventListener('keydown', handleKey);
    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('scroll', handleScrollOrResize, true);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKey);
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('scroll', handleScrollOrResize, true);
    };
  }, [menuOpen]);

  const postUrl = overrideUrl || status.url || status.uri || '';

  const handleCopyLink = async () => {
    setMenuOpen(false);
    if (!postUrl) return;
    try {
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(postUrl);
        onShowToast(t.postMenuLinkCopied);
      }
    } catch {
      onShowToast(t.retry);
    }
  };

  const handleShare = async () => {
    setMenuOpen(false);
    if (!postUrl) return;
    const outcome = await shareExternally({
      title: status.account.display_name,
      author: status.account.acct || status.account.username,
      text: htmlToPlainText(status.content).slice(0, 140),
      url: postUrl,
    });
    if (outcome === 'copied') {
      onShowToast(getShareCopiedToast());
    } else if (outcome === 'failed') {
      onShowToast(t.retry);
    }
  };

  const handleMuteUser = async () => {
    setMenuOpen(false);
    const localKeys = buildMutedKeysForAccount(
      status.account,
      instanceOrigin || editSession?.instanceOrigin
    );

    // Non-Mastodon networks (Pixelfed, PeerTube, WriteFreely): mute locally without hitting Mastodon API
    if (resolvedSource !== 'mastodon') {
      if (localKeys.length > 0) {
        addMutedUsers(localKeys);
      }
      onMutedAccount?.(status.account.id || status.account.acct);
      onShowToast(t.postMenuUserMuted);
      return;
    }

    if (!mastodonSession) return;
    setBusy(true);
    try {
      await muteMastodonAccount(mastodonSession, status.account.id);
      if (localKeys.length > 0) {
        addMutedUsers(localKeys);
      }
      onMutedAccount?.(status.account.id);
      onShowToast(t.postMenuUserMuted);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : t.retry);
    } finally {
      setBusy(false);
    }
  };

  const extractFallbackEditableText = (html: string): string => {
    if (typeof document === 'undefined' || !html) return htmlToPlainText(html);
    try {
      const container = document.createElement('div');
      container.innerHTML = html;
      // Replace anchor elements that represent external URLs with their full href so links are never truncated
      container.querySelectorAll('a[href]').forEach((a) => {
        const href = a.getAttribute('href') || '';
        const classes = a.getAttribute('class') || '';
        const isMentionOrTag = /\b(mention|hashtag)\b/i.test(classes);
        if (!isMentionOrTag && /^https?:\/\//i.test(href)) {
          a.textContent = href;
        }
      });
      return htmlToPlainText(container.innerHTML);
    } catch {
      return htmlToPlainText(html);
    }
  };

  const openEditModal = async () => {
    setMenuOpen(false);
    let initialText = '';
    let initialSpoiler = status.spoiler_text || undefined;

    if (editSession && resolvedSource === 'mastodon') {
      setBusy(true);
      try {
        const source = await fetchFediverseStatusSource(editSession, status.id);
        if (source.text) {
          initialText = source.text;
        }
        if (typeof source.spoiler_text === 'string') {
          initialSpoiler = source.spoiler_text || undefined;
        }
      } catch {
        // Fall back to full-href reconstructed text if /source is unavailable
      } finally {
        setBusy(false);
      }
    }

    setEditDraft(initialText || extractFallbackEditableText(status.content));
    setEditSpoilerText(initialSpoiler);
    setEditOpen(true);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editSession || !editDraft.trim()) return;
    setBusy(true);
    try {
      const existingMediaIds = (status.media_attachments || [])
        .map((m) => m.id)
        .filter((id): id is string => Boolean(id));
      const updated = await editFediverseStatus(editSession, status.id, editDraft, {
        mediaIds: existingMediaIds.length > 0 ? existingMediaIds : undefined,
        spoilerText: editSpoilerText,
      });
      setEditOpen(false);
      onEdited?.(updated);
      onShowToast(t.postMenuUpdated);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : t.retry);
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!editSession) return;
    setBusy(true);
    try {
      await deleteFediverseStatus(editSession, status.id);
      setDeleteOpen(false);
      onDeleted?.(status.id);
      onShowToast(t.postMenuDeleted);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : t.retry);
    } finally {
      setBusy(false);
    }
  };

  const portalDropdown =
    menuOpen && menuPos && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={menuRef}
            role="menu"
            style={{ top: `${menuPos.top}px`, left: `${menuPos.left}px`, width: '204px' }}
            onClick={(e) => e.stopPropagation()}
            className="fixed z-[9999] rounded-2xl bg-white dark:bg-[#1A2128] border border-slate-200 dark:border-slate-700 shadow-2xl py-1.5 overflow-hidden"
          >
            {onTranslate && (
              <button
                type="button"
                role="menuitem"
                disabled={translating}
                onClick={(e) => {
                  e.stopPropagation();
                  setMenuOpen(false);
                  onTranslate();
                }}
                className="w-full px-3.5 py-2.5 text-left text-[0.875rem] font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5 disabled:opacity-60"
              >
                {translating ? (
                  <Loader2 className="w-4 h-4 animate-spin text-[#16794a] dark:text-[#34D399] shrink-0" />
                ) : (
                  <Languages className="w-4 h-4 text-[#16794a] dark:text-[#34D399] shrink-0" />
                )}
                <span>{isTranslated ? t.viewOriginal : t.translateAction}</span>
              </button>
            )}

            {postUrl && (
              <>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void handleCopyLink()}
                  className="w-full px-3.5 py-2.5 text-left text-[0.875rem] font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5"
                >
                  <Link2 className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
                  <span>{t.postMenuCopyLink}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void handleShare()}
                  className="w-full px-3.5 py-2.5 text-left text-[0.875rem] font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5"
                >
                  <Share2 className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
                  <span>{t.share}</span>
                </button>
              </>
            )}

            {canMute && (
              <button
                type="button"
                role="menuitem"
                disabled={busy}
                onClick={() => void handleMuteUser()}
                className="w-full px-3.5 py-2.5 text-left text-[0.875rem] font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/30 flex items-center gap-2.5 border-t border-slate-100 dark:border-slate-800"
              >
                <VolumeX className="w-4 h-4 shrink-0" />
                <span>{t.postMenuMuteUser}</span>
              </button>
            )}

            {isOwnPost && (
              <>
                <button
                  type="button"
                  role="menuitem"
                  disabled={busy}
                  onClick={() => void openEditModal()}
                  className="w-full px-3.5 py-2.5 text-left text-[0.875rem] font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5 border-t border-slate-100 dark:border-slate-800 disabled:opacity-60"
                >
                  <Pencil className="w-4 h-4 text-[#16794a] dark:text-[#34D399] shrink-0" />
                  <span>{t.postMenuEdit}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    setDeleteOpen(true);
                  }}
                  className="w-full px-3.5 py-2.5 text-left text-[0.875rem] font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/30 flex items-center gap-2.5"
                >
                  <Trash2 className="w-4 h-4 shrink-0" />
                  <span>{t.postMenuDelete}</span>
                </button>
              </>
            )}
          </div>,
          document.body
        )
      : null;

  return (
    <>
      <div className="relative shrink-0">
        <button
          ref={triggerRef}
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            if (!menuOpen) {
              updateMenuPosition();
              setMenuOpen(true);
            } else {
              setMenuOpen(false);
            }
          }}
          aria-label={t.postMenuMore}
          aria-expanded={menuOpen}
          className="w-8 h-8 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 flex items-center justify-center transition-colors"
        >
          <MoreVertical className="w-4 h-4" />
        </button>

        {portalDropdown}
      </div>

      {/* Edit Post Modal */}
      {editOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-[9999] bg-black/55 flex items-end sm:items-center justify-center p-0 sm:p-4"
            onClick={() => !busy && setEditOpen(false)}
          >
            <div
              className="w-full max-w-md bg-white dark:bg-[#151E27] rounded-t-3xl sm:rounded-3xl border border-[#CBD5E1] dark:border-[#24303C] shadow-2xl p-5 space-y-3.5"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display font-extrabold text-[1.0625rem] text-slate-900 dark:text-white">
                  {t.postMenuEditTitle}
                </h3>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setEditOpen(false)}
                  aria-label={t.close}
                  className="w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-700 dark:text-slate-300"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleSaveEdit} className="space-y-3">
                <textarea
                  rows={5}
                  value={editDraft}
                  onChange={(e) => setEditDraft(e.target.value)}
                  required
                  className="w-full p-3 rounded-xl bg-slate-50 dark:bg-[#1E252B] border border-[#CBD5E1] dark:border-[#2D3B49] text-[0.9375rem] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#16794a]/35"
                />
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setEditOpen(false)}
                    className="h-10 px-4 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-[0.875rem] font-semibold"
                  >
                    {t.cancel}
                  </button>
                  <button
                    type="submit"
                    disabled={busy || !editDraft.trim()}
                    className="h-10 px-4 rounded-xl bg-[#16794a] hover:bg-[#115E39] text-white text-[0.875rem] font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                    <span>{busy ? t.saving : t.save}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}

      {/* Delete Confirmation Modal */}
      {deleteOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-[9999] bg-black/55 flex items-center justify-center p-4"
            onClick={() => !busy && setDeleteOpen(false)}
          >
            <div
              className="w-full max-w-sm bg-white dark:bg-[#151E27] rounded-3xl border border-[#CBD5E1] dark:border-[#24303C] shadow-2xl p-5 space-y-4"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="space-y-1.5">
                <h3 className="font-display font-extrabold text-[1.0625rem] text-slate-900 dark:text-white">
                  {t.postMenuDelete}
                </h3>
                <p className="text-[0.875rem] text-slate-600 dark:text-slate-300 leading-relaxed">
                  {t.postMenuDeleteConfirm}
                </p>
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setDeleteOpen(false)}
                  className="h-10 px-4 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-[0.875rem] font-semibold"
                >
                  {t.cancel}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleConfirmDelete()}
                  className="h-10 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-[0.875rem] font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>{t.postMenuDelete}</span>
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
