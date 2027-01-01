import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  CornerDownRight,
  ExternalLink,
  Loader2,
  MessageCircle,
  Send,
  X,
} from 'lucide-react';
import {
  MastodonAccount,
  MastodonMediaAttachment,
  MastodonSession,
  MastodonStatus,
} from '../types/fediverse';
import {
  fetchStatusContext,
  publishFediverseStatus,
  searchMastodonFediverse,
  toggleStatusBookmark,
  toggleStatusFavourite,
  toggleStatusReblog,
} from '../services/fediverseApi';
import { Avatar } from './BrandAssets';
import { PostActionBar } from './PostActionBar';
import { PostOverflowMenu } from './PostOverflowMenu';
import { LinkPreviewCard } from './LinkPreviewCard';
import { PhotoLightbox } from './PhotoLightbox';
import { SensitiveMediaGate, SensitiveSpoilerGate } from './SensitiveContentGate';
import { TranslatedBadge, usePostTranslation } from './TranslatableBlock';
import { useI18n } from '../i18n/I18nContext';
import { openInAppLink } from '../utils/inAppBrowser';
import {
  formatRelativeTimePtBr,
  htmlToPlainText,
  isSafeHttpUrl,
  SafeFediverseHtml,
} from '../utils/safeHtml';
import { getShareCopiedToast, shareExternally } from '../utils/shareUtils';
import { stopPostSpeech } from '../services/voiceAiAssistantService';

interface FediversePostDetailScreenProps {
  session: MastodonSession | null;
  initialStatus: MastodonStatus;
  remoteOrigin?: string;
  onBack: () => void;
  onOpenAccountProfile: (account: MastodonAccount) => void;
  onSearchTag: (tag: string) => void;
  onRequireMastodonLogin?: () => void;
  onShowToast: (msg: string) => void;
}

interface CommentTreeNode {
  status: MastodonStatus;
  parentAuthorHandle: string;
  children: CommentTreeNode[];
}

function getTimeMs(iso?: string): number {
  if (!iso) return 0;
  const ms = new Date(iso).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

function sortTreeNewestFirst(nodes: CommentTreeNode[]): CommentTreeNode[] {
  return [...nodes]
    .sort((a, b) => getTimeMs(b.status.created_at) - getTimeMs(a.status.created_at))
    .map((node) => ({
      ...node,
      children: sortTreeNewestFirst(node.children),
    }));
}

function buildCommentTree(
  rootStatus: MastodonStatus,
  descendants: MastodonStatus[]
): CommentTreeNode[] {
  const rootHandle = rootStatus.account.username || rootStatus.account.acct || 'autor';
  const byId = new Map<string, CommentTreeNode>();
  const ordered: CommentTreeNode[] = [];

  for (const st of descendants) {
    if (!st?.id || byId.has(st.id)) continue;
    const node: CommentTreeNode = {
      status: st,
      parentAuthorHandle: rootHandle,
      children: [],
    };
    byId.set(st.id, node);
    ordered.push(node);
  }

  const roots: CommentTreeNode[] = [];
  for (const node of ordered) {
    const parentId = node.status.in_reply_to_id;
    if (parentId && parentId !== rootStatus.id && byId.has(parentId)) {
      const parentNode = byId.get(parentId)!;
      node.parentAuthorHandle =
        parentNode.status.account.username || parentNode.status.account.acct || rootHandle;
      parentNode.children.push(node);
    } else {
      node.parentAuthorHandle = rootHandle;
      roots.push(node);
    }
  }

  return sortTreeNewestFirst(roots);
}

function broadcastStatusUpdate(updated: MastodonStatus) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('dora:status-updated', { detail: updated }));
  }
}

interface CommentTreeItemProps {
  node: CommentTreeNode;
  depth: number;
  mastodonSession: MastodonSession | null;
  onOpenAccountProfile: (account: MastodonAccount) => void;
  onSearchTag: (tag: string) => void;
  onToggleLike: (target: MastodonStatus) => void;
  onToggleRepost: (target: MastodonStatus) => void;
  onQuoteRepost: (target: MastodonStatus) => void;
  onToggleBookmark: (target: MastodonStatus) => void;
  onReplyToComment: (target: MastodonStatus) => void;
  onShareStatus: (target: MastodonStatus) => void;
  onCommentEdited: (updated: MastodonStatus) => void;
  onCommentDeleted: (deletedId: string) => void;
  onMutedAccount: (accountId: string) => void;
  onShowToast: (msg: string) => void;
}

function CommentTreeItem({
  node,
  depth,
  mastodonSession,
  onOpenAccountProfile,
  onSearchTag,
  onToggleLike,
  onToggleRepost,
  onQuoteRepost,
  onToggleBookmark,
  onReplyToComment,
  onShareStatus,
  onCommentEdited,
  onCommentDeleted,
  onMutedAccount,
  onShowToast,
}: CommentTreeItemProps) {
  const reply = node.status;
  const plainText = useMemo(() => htmlToPlainText(reply.content), [reply.content]);
  const tr = usePostTranslation({
    text: plainText,
    session: mastodonSession,
    statusId: reply.id,
    source: 'mastodon',
    sourceLang: reply.language,
  });

  const images = (reply.media_attachments || []).filter((m) => m.type === 'image');
  const clampedDepth = Math.min(depth, 3);
  const replyHandle = reply.account.username || reply.account.acct;

  return (
    <div
      className={
        clampedDepth > 0
          ? 'ml-3.5 pl-3 border-l-2 border-slate-300/80 dark:border-slate-700/80 pt-2.5'
          : 'border-l-2 border-slate-300/85 dark:border-slate-700/85 pl-3 py-2.5'
      }
    >
      <article ref={tr.containerRef} className="space-y-1.5">
        <p className="text-[0.72rem] font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1">
          <CornerDownRight className="w-3 h-3 shrink-0 text-[#16794a] dark:text-[#34D399]" />
          <span className="truncate">
            respondeu a <span className="font-semibold text-slate-700 dark:text-slate-300">@{node.parentAuthorHandle}</span>
          </span>
        </p>

        <div className="flex items-start justify-between gap-2">
          <button
            type="button"
            onClick={() => onOpenAccountProfile(reply.account)}
            className="flex items-center gap-2 text-left min-w-0 flex-1"
          >
            <Avatar
              avatarKey={reply.account.avatar}
              name={reply.account.display_name || replyHandle}
              size={clampedDepth > 0 ? 26 : 30}
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-1.5 min-w-0">
                <p className="font-semibold text-[0.84375rem] text-slate-900 dark:text-white truncate">
                  {reply.account.display_name || replyHandle}
                </p>
                <span className="text-[0.72rem] text-slate-500 dark:text-slate-400 truncate">
                  @{replyHandle}
                </span>
                <span className="text-[0.72rem] text-slate-400 dark:text-slate-500 shrink-0">
                  · {formatRelativeTimePtBr(reply.created_at)}
                </span>
              </div>
            </div>
          </button>

          <PostOverflowMenu
            status={reply}
            source="mastodon"
            mastodonSession={mastodonSession}
            sourceSession={mastodonSession}
            onTranslate={() => void tr.translateNow()}
            isTranslated={tr.showTranslated}
            translating={tr.translating}
            onEdited={onCommentEdited}
            onDeleted={onCommentDeleted}
            onMutedAccount={onMutedAccount}
            onShowToast={onShowToast}
          />
        </div>

        <div className="text-[0.875rem] text-slate-800 dark:text-slate-200 leading-[1.48] break-words">
          {tr.showTranslated && tr.translatedText ? (
            <p className="whitespace-pre-wrap break-words">{tr.translatedText}</p>
          ) : (
            <SafeFediverseHtml html={reply.content} onTagClick={onSearchTag} />
          )}
          <TranslatedBadge
            showTranslated={tr.showTranslated}
            hasTranslation={Boolean(tr.translatedText)}
            translating={tr.translating}
            onShowOriginal={tr.showOriginal}
            onShowTranslation={tr.showTranslationAgain}
            compact
          />
        </div>

        {images.length > 0 && (
          <div className="space-y-1.5 pt-0.5">
            {images.map((img, idx) => {
              const src = isSafeHttpUrl(img.url || img.preview_url);
              if (!src) return null;
              return (
                <img
                  key={img.id || idx}
                  src={src}
                  alt={img.description || ''}
                  className="w-full max-h-56 object-cover rounded-xl border border-slate-200 dark:border-slate-800"
                  loading="lazy"
                />
              );
            })}
          </div>
        )}

        <PostActionBar
          favourited={reply.favourited}
          favouritesCount={reply.favourites_count}
          reblogged={reply.reblogged}
          reblogsCount={reply.reblogs_count}
          repliesCount={reply.replies_count}
          bookmarked={reply.bookmarked}
          readAloudId={`detail-reply:${reply.id}`}
          readAloudText={
            tr.showTranslated && tr.translatedText ? tr.translatedText : reply.content
          }
          canOpenRepostMenu={Boolean(mastodonSession)}
          onToggleLike={() => onToggleLike(reply)}
          onToggleRepost={() => onToggleRepost(reply)}
          onQuoteRepost={() => onQuoteRepost(reply)}
          onComment={() => onReplyToComment(reply)}
          onShare={() => onShareStatus(reply)}
          onToggleBookmark={() => onToggleBookmark(reply)}
        />
      </article>

      {node.children.length > 0 && (
        <div className="mt-1 space-y-1">
          {node.children.map((child) => (
            <CommentTreeItem
              key={child.status.id}
              node={child}
              depth={depth + 1}
              mastodonSession={mastodonSession}
              onOpenAccountProfile={onOpenAccountProfile}
              onSearchTag={onSearchTag}
              onToggleLike={onToggleLike}
              onToggleRepost={onToggleRepost}
              onQuoteRepost={onQuoteRepost}
              onToggleBookmark={onToggleBookmark}
              onReplyToComment={onReplyToComment}
              onShareStatus={onShareStatus}
              onCommentEdited={onCommentEdited}
              onCommentDeleted={onCommentDeleted}
              onMutedAccount={onMutedAccount}
              onShowToast={onShowToast}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function FediversePostDetailScreen({
  session,
  initialStatus,
  remoteOrigin,
  onBack,
  onOpenAccountProfile,
  onSearchTag,
  onRequireMastodonLogin,
  onShowToast,
}: FediversePostDetailScreenProps) {
  const { t } = useI18n();
  const [status, setStatus] = useState<MastodonStatus>(initialStatus.reblog || initialStatus);
  const [ancestors, setAncestors] = useState<MastodonStatus[]>([]);
  const [descendants, setDescendants] = useState<MastodonStatus[]>([]);
  const [loadingContext, setLoadingContext] = useState(true);
  const [replyDraft, setReplyDraft] = useState('');
  const [replyTarget, setReplyTarget] = useState<MastodonStatus | null>(null);
  const [sendingReply, setSendingReply] = useState(false);
  const [quoteModalTarget, setQuoteModalTarget] = useState<MastodonStatus | null>(null);
  const [quoteDraft, setQuoteDraft] = useState('');
  const [sendingQuote, setSendingQuote] = useState(false);
  const [lightboxState, setLightboxState] = useState<{
    images: MastodonMediaAttachment[];
    index: number;
  } | null>(null);
  const replyInputRef = useRef<HTMLInputElement>(null);

  const mainPlainText = useMemo(() => htmlToPlainText(status.content), [status.content]);
  const mainTr = usePostTranslation({
    text: mainPlainText,
    session,
    statusId: status.id,
    source: 'mastodon',
    sourceLang: status.language,
  });

  useEffect(() => {
    return () => {
      void stopPostSpeech();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    const loadFullThread = async () => {
      setLoadingContext(true);
      try {
        let resolvedStatus = initialStatus.reblog || initialStatus;
        let fallbackOrigin = remoteOrigin;
        if (!fallbackOrigin && resolvedStatus.url) {
          try {
            fallbackOrigin = new URL(resolvedStatus.url).origin;
          } catch {
            fallbackOrigin = undefined;
          }
        }

        if (session && remoteOrigin && remoteOrigin !== session.instanceOrigin) {
          const lookupUrl = resolvedStatus.url || resolvedStatus.uri;
          if (lookupUrl) {
            try {
              const found = await searchMastodonFediverse(session, lookupUrl, {
                type: 'statuses',
                limit: 1,
              });
              if (found.statuses.length > 0 && !cancelled) {
                resolvedStatus = found.statuses[0];
                setStatus(resolvedStatus);
              }
            } catch {
              // Keep initial status if remote resolution fails
            }
          }
        }

        const ctx = await fetchStatusContext(session, resolvedStatus.id, fallbackOrigin, false);
        if (!cancelled) {
          setAncestors(ctx.ancestors);
          setDescendants(ctx.descendants);
        }
      } catch {
        // Non-fatal: still show the main post
      } finally {
        if (!cancelled) {
          setLoadingContext(false);
        }
      }
    };

    void loadFullThread();
    return () => {
      cancelled = true;
    };
  }, [session, initialStatus, remoteOrigin]);

  const commentTree = useMemo(
    () => buildCommentTree(status, descendants),
    [status, descendants]
  );

  const updateItemState = (targetId: string, updater: (st: MastodonStatus) => MastodonStatus) => {
    if (status.id === targetId) {
      setStatus((cur) => {
        const next = updater(cur);
        broadcastStatusUpdate(next);
        return next;
      });
    } else {
      setDescendants((prev) => prev.map((c) => (c.id === targetId ? updater(c) : c)));
    }
  };

  const requireOwnNetworkSession = (): boolean => {
    if (session) return true;
    onShowToast('Conecte sua conta Mastodon para interagir.');
    onRequireMastodonLogin?.();
    return false;
  };

  const handleToggleLikeAny = async (target: MastodonStatus) => {
    if (!requireOwnNetworkSession() || !session) return;
    const prevFav = Boolean(target.favourited);
    const prevCount = target.favourites_count;
    const nextFav = !prevFav;
    updateItemState(target.id, (cur) => ({
      ...cur,
      favourited: nextFav,
      favourites_count: Math.max(0, cur.favourites_count + (nextFav ? 1 : -1)),
    }));
    try {
      const updated = await toggleStatusFavourite(session, target.id, prevFav);
      updateItemState(target.id, (cur) => ({
        ...cur,
        favourited: updated?.favourited ?? nextFav,
        favourites_count:
          typeof updated?.favourites_count === 'number'
            ? updated.favourites_count
            : cur.favourites_count,
      }));
    } catch (err) {
      updateItemState(target.id, (cur) => ({
        ...cur,
        favourited: prevFav,
        favourites_count: prevCount,
      }));
      onShowToast(err instanceof Error ? err.message : t.retry);
    }
  };

  const handleToggleRepostAny = async (target: MastodonStatus) => {
    if (!requireOwnNetworkSession() || !session) return;
    const prevReb = Boolean(target.reblogged);
    const prevCount = target.reblogs_count;
    const nextReb = !prevReb;
    updateItemState(target.id, (cur) => ({
      ...cur,
      reblogged: nextReb,
      reblogs_count: Math.max(0, cur.reblogs_count + (nextReb ? 1 : -1)),
    }));
    try {
      const updated = await toggleStatusReblog(session, target.id, prevReb);
      updateItemState(target.id, (cur) => ({
        ...cur,
        reblogged: updated?.reblogged ?? nextReb,
        reblogs_count:
          typeof updated?.reblogs_count === 'number' ? updated.reblogs_count : cur.reblogs_count,
      }));
    } catch (err) {
      updateItemState(target.id, (cur) => ({
        ...cur,
        reblogged: prevReb,
        reblogs_count: prevCount,
      }));
      onShowToast(err instanceof Error ? err.message : t.retry);
    }
  };

  const handleOpenQuoteModal = (target: MastodonStatus) => {
    if (!requireOwnNetworkSession()) return;
    const excerpt = htmlToPlainText(target.content).replace(/\s+/g, ' ').trim().slice(0, 140);
    const authorHandle = target.account.acct || target.account.username;
    const postUrl = target.url || target.uri || '';
    const prefill = [
      excerpt ? `"${excerpt}" — @${authorHandle}` : `Via @${authorHandle}`,
      postUrl,
    ]
      .filter(Boolean)
      .join('\n');
    setQuoteModalTarget(target);
    setQuoteDraft(`\n\n${prefill}`);
  };

  const handlePublishQuote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!requireOwnNetworkSession() || !session) return;
    const trimmed = quoteDraft.trim();
    if (!trimmed || sendingQuote) return;
    setSendingQuote(true);
    try {
      await publishFediverseStatus(session, {
        status: trimmed,
        visibility: 'public',
      });
      setQuoteModalTarget(null);
      setQuoteDraft('');
      onShowToast('Citação publicada!');
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : t.retry);
    } finally {
      setSendingQuote(false);
    }
  };

  const handleToggleBookmarkAny = async (target: MastodonStatus) => {
    if (!requireOwnNetworkSession() || !session) return;
    const prevSaved = Boolean(target.bookmarked);
    updateItemState(target.id, (cur) => ({ ...cur, bookmarked: !prevSaved }));
    try {
      const updated = await toggleStatusBookmark(session, target.id, prevSaved);
      updateItemState(target.id, (cur) => ({
        ...cur,
        bookmarked: updated?.bookmarked ?? !prevSaved,
      }));
    } catch (err) {
      updateItemState(target.id, (cur) => ({ ...cur, bookmarked: prevSaved }));
      onShowToast(err instanceof Error ? err.message : t.retry);
    }
  };

  const handleShareAny = async (target: MastodonStatus) => {
    const shareUrl = target.url || target.uri;
    const text = htmlToPlainText(target.content).slice(0, 140);
    const outcome = await shareExternally({
      title: target.account.display_name,
      author: target.account.acct || target.account.username,
      text,
      url: shareUrl || undefined,
    });
    if (outcome === 'copied') {
      onShowToast(getShareCopiedToast());
    }
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!requireOwnNetworkSession() || !session) return;
    const trimmed = replyDraft.trim();
    if (!trimmed || sendingReply) return;

    const target = replyTarget || status;
    const mention = `@${target.account.acct || target.account.username}`;
    const fullText = trimmed.toLowerCase().includes(mention.toLowerCase())
      ? trimmed
      : `${mention} ${trimmed}`;

    setSendingReply(true);
    try {
      const created = await publishFediverseStatus(session, {
        status: fullText,
        inReplyToId: target.id,
        visibility: 'public',
      });
      const normalizedCreated: MastodonStatus = {
        ...created,
        in_reply_to_id: created.in_reply_to_id || target.id,
        created_at: created.created_at || new Date().toISOString(),
      };
      setDescendants((prev) => [normalizedCreated, ...prev]);
      setStatus((cur) => {
        const next = { ...cur, replies_count: cur.replies_count + 1 };
        broadcastStatusUpdate(next);
        return next;
      });
      if (replyTarget && replyTarget.id !== status.id) {
        setDescendants((prev) =>
          prev.map((c) =>
            c.id === replyTarget.id ? { ...c, replies_count: c.replies_count + 1 } : c
          )
        );
      }
      setReplyDraft('');
      setReplyTarget(null);
      onShowToast(t.forumsCommentSent);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : t.retry);
    } finally {
      setSendingReply(false);
    }
  };

  const safeExternalUrl = isSafeHttpUrl(status.url);
  const images = (status.media_attachments || []).filter((m) => m.type === 'image');
  const videos = (status.media_attachments || []).filter(
    (m) => m.type === 'video' || m.type === 'gifv'
  );
  const directParentAncestor = ancestors.length > 0 ? ancestors[ancestors.length - 1] : null;

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#EEF3F8] dark:bg-[#0C1116] relative">
      <header className="shrink-0 dora-desktop-header border-b border-[#CBD5E1] dark:border-[#24303C] px-3 py-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label={t.back}
            className="w-9 h-9 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="min-w-0">
            <h1 className="font-display font-bold text-[1rem] text-slate-900 dark:text-white truncate">
              {status.account.display_name || status.account.username}
            </h1>
            <p className="text-[0.75rem] text-slate-600 dark:text-slate-400 truncate">
              @{status.account.acct}
            </p>
          </div>
        </div>

        {safeExternalUrl && (
          <a
            href={safeExternalUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => {
              e.preventDefault();
              openInAppLink({
                url: safeExternalUrl,
                title: status.account.display_name || status.account.username,
              });
            }}
            aria-label={t.forumsOpenLink}
            className="w-9 h-9 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0"
          >
            <ExternalLink className="w-4 h-4" />
          </a>
        )}
      </header>

      <div className="flex-1 overflow-y-auto px-0 py-3 space-y-3.5 pb-6">
        {/* Thread Top Container: Connected Ancestors (vertical avatar line) + Highlighted Main Post (exact Mural card width & fit) */}
        <div className="w-full bg-white dark:bg-[#151E27] rounded-2xl border border-[#CBD5E1] dark:border-[#24303C] shadow-2xs overflow-hidden">
          {ancestors.length > 0 && (
            <div className="px-4 pt-3.5 pb-1 bg-slate-50/70 dark:bg-[#111921] border-b border-slate-200/70 dark:border-slate-800/80">
              {ancestors.map((anc) => {
                const ancHandle = anc.account.username || anc.account.acct;
                return (
                  <div key={anc.id} className="flex items-stretch gap-3">
                    <div className="flex flex-col items-center shrink-0 w-[40px]">
                      <button
                        type="button"
                        onClick={() => onOpenAccountProfile(anc.account)}
                        className="shrink-0"
                      >
                        <Avatar
                          avatarKey={anc.account.avatar}
                          name={anc.account.display_name || ancHandle}
                          size={34}
                        />
                      </button>
                      <div className="w-[2px] flex-1 min-h-[22px] bg-slate-300 dark:bg-slate-700 my-1 rounded-full" />
                    </div>
                    <div className="min-w-0 flex-1 pb-3">
                      <div className="flex items-baseline gap-1.5 min-w-0">
                        <button
                          type="button"
                          onClick={() => onOpenAccountProfile(anc.account)}
                          className="font-display font-bold text-[0.875rem] text-slate-800 dark:text-slate-100 truncate hover:underline"
                        >
                          {anc.account.display_name || ancHandle}
                        </button>
                        <span className="text-[0.75rem] text-slate-500 dark:text-slate-400 truncate">
                          @{ancHandle}
                        </span>
                        <span className="text-[0.75rem] text-slate-400 dark:text-slate-500 shrink-0">
                          · {formatRelativeTimePtBr(anc.created_at)}
                        </span>
                      </div>
                      <SafeFediverseHtml
                        html={anc.content}
                        onTagClick={onSearchTag}
                        className="mt-1 text-[0.875rem] text-slate-700 dark:text-slate-300 leading-[1.48] break-words"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Highlighted Main Post */}
          <article ref={mainTr.containerRef} className="p-4 space-y-3">
            {directParentAncestor && (
              <p className="text-[0.75rem] font-medium text-[#16794a] dark:text-[#34D399] flex items-center gap-1">
                <CornerDownRight className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Em resposta a @{directParentAncestor.account.username || directParentAncestor.account.acct}
                </span>
              </p>
            )}

            <div className="flex items-start justify-between gap-2">
              <button
                type="button"
                onClick={() => onOpenAccountProfile(status.account)}
                className="flex items-center gap-3 text-left min-w-0 flex-1"
              >
                <Avatar
                  avatarKey={status.account.avatar}
                  name={status.account.display_name || status.account.username}
                  size={44}
                />
                <div className="min-w-0 flex-1">
                  <p className="font-display font-bold text-[0.96875rem] text-slate-900 dark:text-white truncate">
                    {status.account.display_name || status.account.username}
                  </p>
                  <p className="text-[0.8125rem] text-slate-600 dark:text-slate-400 truncate">
                    @{status.account.acct} · {formatRelativeTimePtBr(status.created_at)}
                  </p>
                </div>
              </button>

              <PostOverflowMenu
                status={status}
                source="mastodon"
                mastodonSession={session}
                sourceSession={session}
                onTranslate={() => void mainTr.translateNow()}
                isTranslated={mainTr.showTranslated}
                translating={mainTr.translating}
                onEdited={(updated) => {
                  setStatus(updated);
                  broadcastStatusUpdate(updated);
                }}
                onDeleted={() => onBack()}
                onMutedAccount={() => onBack()}
                onShowToast={onShowToast}
              />
            </div>

            <SensitiveSpoilerGate
              spoilerText={status.spoiler_text}
              statusKey={`detail-txt-${status.id}`}
            >
              <div className="text-[0.96875rem] text-slate-900 dark:text-slate-100 leading-[1.55] break-words space-y-2">
                {mainTr.showTranslated && mainTr.translatedText ? (
                  <p className="whitespace-pre-wrap break-words">{mainTr.translatedText}</p>
                ) : (
                  <SafeFediverseHtml
                    html={status.content}
                    onTagClick={onSearchTag}
                    hideCardUrl={
                      status.card && images.length === 0 && isSafeHttpUrl(status.card.url)
                        ? status.card.url
                        : undefined
                    }
                  />
                )}
                <TranslatedBadge
                  showTranslated={mainTr.showTranslated}
                  hasTranslation={Boolean(mainTr.translatedText)}
                  translating={mainTr.translating}
                  onShowOriginal={mainTr.showOriginal}
                  onShowTranslation={mainTr.showTranslationAgain}
                />
              </div>
            </SensitiveSpoilerGate>

            {images.length > 0 && (
              <SensitiveMediaGate
                sensitive={status.sensitive}
                spoilerText={status.spoiler_text}
                statusKey={`detail-img-${status.id}`}
                className="rounded-xl overflow-hidden"
              >
                <div className="space-y-2">
                  {images.map((img, idx) => {
                    const src = isSafeHttpUrl(img.url || img.preview_url);
                    if (!src) return null;
                    return (
                      <img
                        key={img.id || idx}
                        src={src}
                        alt={img.description || 'Imagem'}
                        onClick={() => setLightboxState({ images, index: idx })}
                        className="w-full max-h-[380px] object-cover rounded-xl border border-slate-200 dark:border-slate-800 cursor-pointer"
                        loading="lazy"
                      />
                    );
                  })}
                </div>
              </SensitiveMediaGate>
            )}

            {videos.length > 0 && (
              <SensitiveMediaGate
                sensitive={status.sensitive}
                spoilerText={status.spoiler_text}
                statusKey={`detail-vid-${status.id}`}
                className="rounded-xl overflow-hidden"
              >
                <div className="space-y-2">
                  {videos.map((vid, idx) => {
                    const src = isSafeHttpUrl(vid.url);
                    if (!src) return null;
                    return (
                      <video
                        key={vid.id || idx}
                        src={src}
                        controls
                        playsInline
                        preload="metadata"
                        className="w-full max-h-[360px] rounded-xl bg-black"
                      />
                    );
                  })}
                </div>
              </SensitiveMediaGate>
            )}

            {status.card && images.length === 0 && <LinkPreviewCard card={status.card} />}

            <PostActionBar
              favourited={status.favourited}
              favouritesCount={status.favourites_count}
              reblogged={status.reblogged}
              reblogsCount={status.reblogs_count}
              repliesCount={Math.max(status.replies_count, descendants.length)}
              bookmarked={status.bookmarked}
              readAloudId={`detail-main:${status.id}`}
              readAloudText={
                mainTr.showTranslated && mainTr.translatedText
                  ? mainTr.translatedText
                  : status.content
              }
              canOpenRepostMenu={Boolean(session)}
              onToggleLike={() => void handleToggleLikeAny(status)}
              onToggleRepost={() => void handleToggleRepostAny(status)}
              onQuoteRepost={() => handleOpenQuoteModal(status)}
              onComment={() => {
                setReplyTarget(null);
                replyInputRef.current?.focus();
              }}
              onShare={() => void handleShareAny(status)}
              onToggleBookmark={() => void handleToggleBookmarkAny(status)}
            />
          </article>
        </div>

        {/* Hierarchical Comments Tree (Newest First) */}
        <section className="px-3 space-y-2.5">
          <div className="flex items-center gap-2 px-1">
            <MessageCircle className="w-4 h-4 text-[#16794a] dark:text-[#34D399]" />
            <h2 className="text-[0.8125rem] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">
              {t.forumsCommentsTitle} ({descendants.length})
            </h2>
          </div>

          {loadingContext ? (
            <div className="py-8 flex items-center justify-center gap-2 text-slate-600 dark:text-slate-400">
              <Loader2 className="w-5 h-5 animate-spin text-[#16794a] dark:text-[#34D399]" />
              <span className="text-[0.875rem]">{t.loading}</span>
            </div>
          ) : commentTree.length === 0 ? (
            <div className="bg-white/75 dark:bg-[#151E27]/75 rounded-2xl border border-slate-200/80 dark:border-slate-800 px-4 py-6 text-center text-[0.875rem] text-slate-600 dark:text-slate-400">
              {t.forumsNoComments}
            </div>
          ) : (
            <div className="bg-white/85 dark:bg-[#131B23] rounded-2xl border border-slate-200/90 dark:border-slate-800/90 px-3.5 py-2 divide-y divide-slate-200/75 dark:divide-slate-800/80">
              {commentTree.map((node) => (
                <CommentTreeItem
                  key={node.status.id}
                  node={node}
                  depth={0}
                  mastodonSession={session}
                  onOpenAccountProfile={onOpenAccountProfile}
                  onSearchTag={onSearchTag}
                  onToggleLike={(target) => void handleToggleLikeAny(target)}
                  onToggleRepost={(target) => void handleToggleRepostAny(target)}
                  onQuoteRepost={(target) => handleOpenQuoteModal(target)}
                  onToggleBookmark={(target) => void handleToggleBookmarkAny(target)}
                  onReplyToComment={(target) => {
                    if (!requireOwnNetworkSession()) return;
                    setReplyTarget(target);
                    setTimeout(() => replyInputRef.current?.focus(), 30);
                  }}
                  onShareStatus={(target) => void handleShareAny(target)}
                  onCommentEdited={(updated) =>
                    setDescendants((prev) => prev.map((c) => (c.id === updated.id ? updated : c)))
                  }
                  onCommentDeleted={(deletedId) =>
                    setDescendants((prev) => prev.filter((c) => c.id !== deletedId))
                  }
                  onMutedAccount={(accId) =>
                    setDescendants((prev) => prev.filter((c) => c.account.id !== accId))
                  }
                  onShowToast={onShowToast}
                />
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Inline Reply Composer */}
      <form
        onSubmit={(e) => void handleSendReply(e)}
        className="shrink-0 bg-white dark:bg-[#10171E] border-t border-[#CBD5E1] dark:border-[#24303C] px-3 py-2.5 space-y-1.5"
      >
        {replyTarget && (
          <div className="flex items-center justify-between gap-2 px-2.5 py-1 rounded-lg bg-[#EBF7F1] dark:bg-[#16794a]/20 text-[0.75rem] text-[#115E39] dark:text-[#86EFAC]">
            <span className="truncate font-semibold">
              {t.replyingToLabel} @{replyTarget.account.username || replyTarget.account.acct}
            </span>
            <button
              type="button"
              onClick={() => setReplyTarget(null)}
              aria-label={t.cancel}
              className="p-0.5 rounded-full hover:bg-black/10 dark:hover:bg-white/10 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        <div className="flex items-center gap-2">
          <input
            ref={replyInputRef}
            type="text"
            value={replyDraft}
            onChange={(e) => setReplyDraft(e.target.value)}
            placeholder={
              replyTarget
                ? `${t.replyingToLabel} @${replyTarget.account.username}...`
                : t.muralCommentPlaceholder
            }
            className="flex-1 h-10 px-3.5 rounded-full bg-[#EEF1F4] dark:bg-[#1E252B] text-[0.875rem] text-slate-900 dark:text-white placeholder:text-slate-600 dark:placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#16794a]/35"
          />
          <button
            type="submit"
            disabled={sendingReply || !replyDraft.trim()}
            aria-label={t.send}
            className="w-10 h-10 rounded-full bg-[#16794a] hover:bg-[#115E39] disabled:opacity-45 text-white flex items-center justify-center shrink-0 transition-colors"
          >
            {sendingReply ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Send className="w-4 h-4" />
            )}
          </button>
        </div>
      </form>

      {/* Quote Repost Modal */}
      {quoteModalTarget && (
        <div
          role="dialog"
          aria-modal="true"
          className="absolute inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
          onClick={() => setQuoteModalTarget(null)}
        >
          <form
            onSubmit={(e) => void handlePublishQuote(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[380px] bg-white dark:bg-[#151E27] rounded-2xl border border-[#CBD5E1] dark:border-[#24303C] p-4 shadow-2xl space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display font-bold text-[0.9375rem] text-slate-900 dark:text-white">
                Citar com comentário
              </h3>
              <button
                type="button"
                onClick={() => setQuoteModalTarget(null)}
                aria-label={t.close}
                className="w-8 h-8 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <textarea
              rows={5}
              value={quoteDraft}
              onChange={(e) => setQuoteDraft(e.target.value)}
              placeholder="Adicione seu comentário..."
              className="w-full rounded-xl bg-[#EEF3F8] dark:bg-[#10171E] border border-slate-200 dark:border-slate-700 p-3 text-[0.875rem] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#16794a]/40 resize-none"
              autoFocus
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setQuoteModalTarget(null)}
                className="h-9 px-3.5 rounded-xl text-[0.8125rem] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                {t.cancel}
              </button>
              <button
                type="submit"
                disabled={sendingQuote || !quoteDraft.trim()}
                className="h-9 px-4 rounded-xl bg-[#16794a] hover:bg-[#115E39] disabled:opacity-50 text-white text-[0.8125rem] font-bold inline-flex items-center gap-1.5"
              >
                {sendingQuote ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                <span>Publicar</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {lightboxState && (
        <PhotoLightbox
          images={lightboxState.images}
          index={lightboxState.index}
          onChangeIndex={(nextIdx) =>
            setLightboxState((prev) => (prev ? { ...prev, index: nextIdx } : null))
          }
          onClose={() => setLightboxState(null)}
        />
      )}
    </div>
  );
}
