import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  FileText,
  Image as ImageIcon,
  Loader2,
  PenLine,
  Send,
  X,
} from 'lucide-react';
import {
  FediverseSessions,
  MastodonSession,
  MastodonStatus,
  WriteFreelyArticle,
  WriteFreelySession,
} from '../types/fediverse';
import {
  publishFediverseStatus,
  publishWriteFreelyArticle,
  uploadFediverseMedia,
} from '../services/fediverseApi';
import { FediverseConnectForm } from './FediverseConnectForm';
import { useModalBackHandler } from '../utils/backHistory';

export type PublishComposerTab = 'note' | 'article';

interface MuralPublishModalProps {
  open: boolean;
  initialTab?: PublishComposerTab;
  initialQuoteText?: string | null;
  sessions: FediverseSessions;
  onClose: () => void;
  onInlineMastodonConnected: (session: MastodonSession) => void;
  onInlineWriteFreelyConnected: (session: WriteFreelySession) => void;
  onNotePublished?: (status: MastodonStatus) => void;
  onArticlePublished?: (article: WriteFreelyArticle) => void;
  onShowToast: (msg: string) => void;
}

export function MuralPublishModal({
  open,
  initialTab = 'note',
  initialQuoteText = null,
  sessions,
  onClose,
  onInlineMastodonConnected,
  onInlineWriteFreelyConnected,
  onNotePublished,
  onArticlePublished,
  onShowToast,
}: MuralPublishModalProps) {
  const [activeTab, setActiveTab] = useState<PublishComposerTab>(initialTab);

  // Nota (Mastodon) state
  const [noteText, setNoteText] = useState('');
  const [noteFile, setNoteFile] = useState<File | null>(null);
  const [notePreviewUrl, setNotePreviewUrl] = useState<string | null>(null);
  const [publishingNote, setPublishingNote] = useState(false);
  const [noteError, setNoteError] = useState<string | null>(null);
  const noteFileInputRef = useRef<HTMLInputElement | null>(null);

  // Artigo (WriteFreely) state
  const [articleTitle, setArticleTitle] = useState('');
  const [articleBody, setArticleBody] = useState('');
  const [articleCollection, setArticleCollection] = useState(
    sessions.writefreely?.collections[0]?.alias || ''
  );
  const [showArticleImageUrlBox, setShowArticleImageUrlBox] = useState(false);
  const [articleImageUrlInput, setArticleImageUrlInput] = useState('');
  const [uploadingArticleImage, setUploadingArticleImage] = useState(false);
  const [publishingArticle, setPublishingArticle] = useState(false);
  const [articleError, setArticleError] = useState<string | null>(null);
  const articleFileInputRef = useRef<HTMLInputElement | null>(null);
  const articleTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  useModalBackHandler(open, onClose);

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
      if (initialQuoteText && initialQuoteText.trim()) {
        setNoteText(initialQuoteText);
      }
    }
  }, [open, initialTab, initialQuoteText]);

  useEffect(() => {
    if (sessions.writefreely?.collections?.[0]?.alias && !articleCollection) {
      setArticleCollection(sessions.writefreely.collections[0].alias);
    }
  }, [sessions.writefreely, articleCollection]);

  useEffect(() => {
    return () => {
      if (notePreviewUrl) URL.revokeObjectURL(notePreviewUrl);
    };
  }, [notePreviewUrl]);

  if (!open) return null;

  const handleNoteFilePicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (notePreviewUrl) URL.revokeObjectURL(notePreviewUrl);
    setNoteFile(file);
    setNotePreviewUrl(URL.createObjectURL(file));
    setNoteError(null);
    e.target.value = '';
  };

  const clearNoteFile = () => {
    if (notePreviewUrl) URL.revokeObjectURL(notePreviewUrl);
    setNoteFile(null);
    setNotePreviewUrl(null);
  };

  const handlePublishNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sessions.mastodon || publishingNote) return;
    const trimmed = noteText.trim();
    if (!trimmed && !noteFile) return;

    setPublishingNote(true);
    setNoteError(null);
    try {
      const mediaIds: string[] = [];
      if (noteFile) {
        const uploaded = await uploadFediverseMedia(
          sessions.mastodon,
          noteFile,
          trimmed || 'Imagem'
        );
        mediaIds.push(uploaded.id);
      }
      const created = await publishFediverseStatus(sessions.mastodon, {
        status: trimmed || ' ',
        mediaIds: mediaIds.length > 0 ? mediaIds : undefined,
        visibility: 'public',
      });
      setNoteText('');
      clearNoteFile();
      onNotePublished?.(created);
      onShowToast('Nota publicada!');
      onClose();
    } catch (err) {
      setNoteError(err instanceof Error ? err.message : 'Não foi possível publicar sua nota.');
    } finally {
      setPublishingNote(false);
    }
  };

  const insertMarkdownAtCursor = (snippet: string) => {
    const el = articleTextareaRef.current;
    if (!el) {
      setArticleBody((prev) => (prev ? `${prev}\n\n${snippet}` : snippet));
      return;
    }
    const start = el.selectionStart ?? articleBody.length;
    const end = el.selectionEnd ?? articleBody.length;
    const next = `${articleBody.slice(0, start)}${snippet}${articleBody.slice(end)}`;
    setArticleBody(next);
    window.requestAnimationFrame(() => {
      el.focus();
      const pos = start + snippet.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const handleArticleImageFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const uploadTarget = sessions.mastodon;
    if (!uploadTarget) {
      setShowArticleImageUrlBox(true);
      onShowToast('Cole o link da imagem ou conecte sua conta Mastodon para enviar arquivo.');
      return;
    }

    setUploadingArticleImage(true);
    setArticleError(null);
    try {
      const uploaded = await uploadFediverseMedia(uploadTarget, file, articleTitle || 'Imagem');
      const imgUrl = uploaded.url || uploaded.preview_url;
      if (!imgUrl) {
        throw new Error('O servidor não retornou o endereço da imagem.');
      }
      insertMarkdownAtCursor(`\n![imagem](${imgUrl})\n`);
      onShowToast('Imagem inserida no artigo!');
    } catch (err) {
      setArticleError(
        err instanceof Error ? err.message : 'Não foi possível enviar a imagem.'
      );
    } finally {
      setUploadingArticleImage(false);
    }
  };

  const handleInsertArticleImageUrl = () => {
    const clean = articleImageUrlInput.trim();
    if (!clean) return;
    insertMarkdownAtCursor(`\n![imagem](${clean})\n`);
    setArticleImageUrlInput('');
    setShowArticleImageUrlBox(false);
  };

  const handlePublishArticle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sessions.writefreely || publishingArticle) return;
    const body = articleBody.trim();
    if (!body) return;

    setPublishingArticle(true);
    setArticleError(null);
    try {
      const created = await publishWriteFreelyArticle(sessions.writefreely, {
        title: articleTitle.trim(),
        body,
        collectionAlias: articleCollection || undefined,
      });
      setArticleTitle('');
      setArticleBody('');
      onArticlePublished?.(created);
      onShowToast('Artigo publicado!');
      onClose();
    } catch (err) {
      setArticleError(err instanceof Error ? err.message : 'Não foi possível publicar o artigo.');
    } finally {
      setPublishingArticle(false);
    }
  };

  const tabs: Array<{ id: PublishComposerTab; label: string; icon: React.ReactNode }> = [
    { id: 'note', label: 'Mastodon', icon: <PenLine className="w-[15px] h-[15px]" /> },
    { id: 'article', label: 'WriteFreely', icon: <FileText className="w-[15px] h-[15px]" /> },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Publicar"
      className="absolute inset-0 z-50 flex flex-col bg-white dark:bg-[#0C1116]"
    >
      <header className="shrink-0 bg-white dark:bg-[#121A22] border-b border-slate-200 dark:border-slate-800 pt-2">
        <div className="flex items-center justify-between px-2">
          <div role="tablist" className="flex items-center gap-1 flex-1 min-w-0">
            {tabs.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex items-center justify-center gap-1.5 px-3.5 h-11 text-[0.875rem] font-semibold whitespace-nowrap border-b-2 transition-colors ${
                    active
                      ? 'border-[#16794a] dark:border-[#34D399] text-[#16794a] dark:text-[#34D399]'
                      : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {tab.icon}
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="w-11 h-11 rounded-full text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center shrink-0 active:scale-95 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </header>

      {/* Composer Body */}
      <div className="flex-1 overflow-y-auto px-4 py-4">
        {/* TAB 1: NOTA (Mastodon) */}
        {activeTab === 'note' &&
          (sessions.mastodon ? (
            <form onSubmit={handlePublishNote} className="space-y-4">
              <textarea
                value={noteText}
                onChange={(e) => setNoteText(e.target.value)}
                placeholder="Escreva sua nota..."
                rows={7}
                autoFocus
                className="w-full rounded-2xl bg-white dark:bg-[#151E27] border border-slate-300 dark:border-slate-700 px-3.5 py-3 text-[0.9375rem] text-slate-900 dark:text-white placeholder:text-slate-500 dark:placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#16794a]/30 focus:border-[#16794a] resize-none leading-relaxed"
              />

              {notePreviewUrl && (
                <div className="relative rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900">
                  <img
                    src={notePreviewUrl}
                    alt="Prévia da imagem"
                    className="w-full max-h-64 object-contain"
                  />
                  <button
                    type="button"
                    onClick={clearNoteFile}
                    aria-label="Remover imagem"
                    className="absolute top-2 right-2 w-8 h-8 rounded-full bg-black/70 text-white flex items-center justify-center"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {noteError && (
                <div
                  role="alert"
                  className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 p-3 flex items-start gap-2 text-rose-800 dark:text-rose-200 text-[0.8125rem]"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{noteError}</span>
                </div>
              )}

              <input
                ref={noteFileInputRef}
                type="file"
                accept="image/*,video/*"
                onChange={handleNoteFilePicked}
                className="hidden"
              />

              <div className="flex items-center justify-between gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => noteFileInputRef.current?.click()}
                  className="min-h-[44px] px-2 flex items-center gap-2 text-[0.875rem] font-semibold text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white transition-colors"
                >
                  <ImageIcon className="w-[18px] h-[18px]" />
                  <span>Anexar mídia</span>
                </button>

                <button
                  type="submit"
                  disabled={publishingNote || (!noteText.trim() && !noteFile)}
                  className="min-h-[44px] px-5 rounded-xl bg-[#16794a] hover:bg-[#115E39] disabled:bg-[#16794a]/50 text-white font-display font-bold text-[0.9375rem] flex items-center justify-center gap-2 transition-colors active:scale-[0.99]"
                >
                  {publishingNote ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Send className="w-4 h-4" />
                  )}
                  <span>Publicar</span>
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-4">
              <div className="rounded-2xl bg-slate-50 dark:bg-[#151E27] border border-slate-200 dark:border-slate-800 p-4">
                <h2 className="font-display font-bold text-[1rem] text-slate-900 dark:text-white">
                  Conecte sua conta Mastodon
                </h2>
                <p className="text-[0.8125rem] text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                  Para publicar notas no Mural, conecte sua conta Mastodon abaixo.
                </p>
              </div>
              <FediverseConnectForm
                provider="mastodon"
                onSuccessMastodon={onInlineMastodonConnected}
              />
            </div>
          ))}

        {/* TAB 2: ARTIGO (WriteFreely) */}
        {activeTab === 'article' &&
          (sessions.writefreely ? (
            <form onSubmit={handlePublishArticle} className="space-y-3.5">
              {sessions.writefreely.collections.length > 1 && (
                <div>
                  <label className="block text-[0.75rem] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Blog / Coleção
                  </label>
                  <select
                    value={articleCollection}
                    onChange={(e) => setArticleCollection(e.target.value)}
                    className="w-full h-11 px-3 rounded-xl bg-white dark:bg-[#151E27] border border-slate-300 dark:border-slate-700 text-[0.875rem] text-slate-900 dark:text-white focus:outline-none focus:border-[#16794a]"
                  >
                    {sessions.writefreely.collections.map((c) => (
                      <option key={c.alias} value={c.alias}>
                        {c.title || c.alias}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <input
                type="text"
                value={articleTitle}
                onChange={(e) => setArticleTitle(e.target.value)}
                placeholder="Título do artigo"
                className="w-full h-12 rounded-2xl bg-white dark:bg-[#151E27] border border-slate-300 dark:border-slate-700 px-3.5 text-[1rem] font-semibold text-slate-900 dark:text-white placeholder:text-slate-500 dark:placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#16794a]/30 focus:border-[#16794a]"
              />

              <input
                ref={articleFileInputRef}
                type="file"
                accept="image/*"
                onChange={handleArticleImageFilePicked}
                className="hidden"
              />

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  disabled={uploadingArticleImage}
                  onClick={() => {
                    if (sessions.mastodon) {
                      articleFileInputRef.current?.click();
                    } else {
                      setShowArticleImageUrlBox((prev) => !prev);
                    }
                  }}
                  className="min-h-[40px] px-1 flex items-center gap-2 text-[0.875rem] font-semibold text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white transition-colors"
                >
                  {uploadingArticleImage ? (
                    <Loader2 className="w-4 h-4 animate-spin text-[#16794a]" />
                  ) : (
                    <ImageIcon className="w-[18px] h-[18px]" />
                  )}
                  <span>{uploadingArticleImage ? 'Enviando imagem...' : 'Inserir imagem'}</span>
                </button>

                {sessions.mastodon && (
                  <button
                    type="button"
                    onClick={() => setShowArticleImageUrlBox((prev) => !prev)}
                    className="text-[0.75rem] font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 underline underline-offset-2"
                  >
                    ou por URL
                  </button>
                )}
              </div>

              {showArticleImageUrlBox && (
                <div className="flex items-center gap-2">
                  <input
                    type="url"
                    value={articleImageUrlInput}
                    onChange={(e) => setArticleImageUrlInput(e.target.value)}
                    placeholder="https://exemplo.com/imagem.jpg"
                    className="flex-1 h-10 px-3 rounded-xl bg-slate-50 dark:bg-[#151E27] border border-slate-300 dark:border-slate-700 text-[0.8125rem] text-slate-900 dark:text-white focus:outline-none focus:border-[#16794a]"
                  />
                  <button
                    type="button"
                    onClick={handleInsertArticleImageUrl}
                    className="h-10 px-3.5 rounded-xl bg-[#16794a] text-white text-[0.8125rem] font-semibold shrink-0"
                  >
                    Inserir
                  </button>
                </div>
              )}

              <textarea
                ref={articleTextareaRef}
                value={articleBody}
                onChange={(e) => setArticleBody(e.target.value)}
                placeholder="Escreva seu artigo com calma (Markdown suportado)..."
                rows={9}
                className="w-full rounded-2xl bg-white dark:bg-[#151E27] border border-slate-300 dark:border-slate-700 px-3.5 py-3 text-[0.9375rem] text-slate-900 dark:text-white placeholder:text-slate-500 dark:placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#16794a]/30 focus:border-[#16794a] resize-y leading-relaxed"
              />

              <p className="text-[0.75rem] text-slate-500 dark:text-slate-400 leading-snug">
                Aceita Markdown (**negrito**, *itálico*, # título, &gt; citação, listas e links).
              </p>

              {articleError && (
                <div
                  role="alert"
                  className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 p-3 flex items-start gap-2 text-rose-800 dark:text-rose-200 text-[0.8125rem]"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{articleError}</span>
                </div>
              )}

              <div className="flex justify-end pt-1">
                <button
                  type="submit"
                  disabled={publishingArticle || !articleBody.trim()}
                  className="min-h-[44px] px-5 rounded-xl bg-[#16794a] hover:bg-[#115E39] disabled:bg-[#16794a]/50 text-white font-display font-bold text-[0.9375rem] flex items-center justify-center gap-2 transition-colors active:scale-[0.99]"
                >
                  {publishingArticle ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Send className="w-4 h-4" />
                  )}
                  <span>Publicar artigo</span>
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-4">
              <div className="rounded-2xl bg-slate-50 dark:bg-[#151E27] border border-slate-200 dark:border-slate-800 p-4">
                <h2 className="font-display font-bold text-[1rem] text-slate-900 dark:text-white">
                  Conecte sua conta WriteFreely
                </h2>
                <p className="text-[0.8125rem] text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                  Para escrever e publicar artigos longos no Mural, conecte sua conta WriteFreely abaixo.
                </p>
              </div>
              <FediverseConnectForm
                provider="writefreely"
                onSuccessWriteFreely={onInlineWriteFreelyConnected}
              />
            </div>
          ))}
      </div>
    </div>
  );
}
