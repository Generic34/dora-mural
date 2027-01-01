import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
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
} from '../types/fediverse';
import {
  publishFediverseStatus,
  uploadFediverseMedia,
} from '../services/fediverseApi';
import { FediverseConnectForm } from './FediverseConnectForm';
import { useModalBackHandler } from '../utils/backHistory';

export type PublishComposerTab = 'note';

interface MuralPublishModalProps {
  open: boolean;
  initialTab?: PublishComposerTab;
  initialQuoteText?: string | null;
  sessions: FediverseSessions;
  onClose: () => void;
  onInlineMastodonConnected: (session: MastodonSession) => void;
  onNotePublished?: (status: MastodonStatus) => void;
  onShowToast: (msg: string) => void;
}

export function MuralPublishModal({
  open,
  initialQuoteText = null,
  sessions,
  onClose,
  onInlineMastodonConnected,
  onNotePublished,
  onShowToast,
}: MuralPublishModalProps) {
  // Nota (Mastodon) state
  const [noteText, setNoteText] = useState('');
  const [noteFile, setNoteFile] = useState<File | null>(null);
  const [notePreviewUrl, setNotePreviewUrl] = useState<string | null>(null);
  const [publishingNote, setPublishingNote] = useState(false);
  const [noteError, setNoteError] = useState<string | null>(null);
  const noteFileInputRef = useRef<HTMLInputElement | null>(null);

  useModalBackHandler(open, onClose);

  useEffect(() => {
    if (open && initialQuoteText && initialQuoteText.trim()) {
      setNoteText(initialQuoteText);
    }
  }, [open, initialQuoteText]);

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

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Publicar"
      className="absolute inset-0 z-50 flex flex-col bg-white dark:bg-[#0C1116]"
    >
      <header className="shrink-0 bg-white dark:bg-[#121A22] border-b border-slate-200 dark:border-slate-800 pt-2">
        <div className="flex items-center justify-between px-3">
          <div className="flex items-center gap-2 h-11 text-[#16794a] dark:text-[#34D399] font-semibold text-[0.9375rem]">
            <PenLine className="w-[16px] h-[16px]" />
            <span>Mastodon</span>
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
        {sessions.mastodon ? (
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
        )}
      </div>
    </div>
  );
}
