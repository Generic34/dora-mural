import { AppLanguage } from '../i18n/I18nContext';

const UI_LANG_STORAGE_KEY = 'dora_social_ui_lang_v1';

export function getActiveUiLanguage(explicitLang?: AppLanguage | string | null): AppLanguage {
  const raw = (
    explicitLang ||
    (typeof window !== 'undefined'
      ? window.localStorage.getItem(UI_LANG_STORAGE_KEY) || document.documentElement.lang
      : '') ||
    'pt-BR'
  )
    .trim()
    .toLowerCase();

  if (raw.startsWith('es')) return 'es';
  if (raw.startsWith('en')) return 'en';
  if (raw.startsWith('zh')) return 'zh-CN';
  return 'pt-BR';
}

export function getShareSignature(_explicitLang?: AppLanguage | string | null): string {
  return 'Direto do #Fediverso via #DoraSocial.';
}

export function getShareCopiedToast(explicitLang?: AppLanguage | string | null): string {
  const lang = getActiveUiLanguage(explicitLang);
  switch (lang) {
    case 'es':
      return 'Enlace copiado';
    case 'en':
      return 'Link copied';
    case 'zh-CN':
      return '链接已复制';
    case 'pt-BR':
    default:
      return 'Link copiado';
  }
}

function copyTextFallback(text: string): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export interface ShareableItemLike {
  url?: string | null;
  uri?: string | null;
  ap_id?: string | null;
  articleUrl?: string | null;
}

interface NativeSharePluginLike {
  share?: (options: {
    title?: string;
    text?: string;
    url?: string;
    dialogTitle?: string;
  }) => Promise<unknown>;
}

function formatAuthorHandle(rawAuthor?: string | null): string {
  const cleaned = String(rawAuthor || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  if (cleaned.startsWith('@') || cleaned.startsWith('c/')) return cleaned;
  return `@${cleaned}`;
}

function buildQuotedShareText(
  rawText?: string | null,
  rawTitle?: string | null,
  rawAuthor?: string | null
): { quotedLine: string; title: string } {
  const cleanTitle = String(rawTitle || '').replace(/\s+/g, ' ').trim();
  const baseExcerpt = String(rawText || rawTitle || '')
    .replace(/\s+/g, ' ')
    .replace(/^["“”]+|["“”]+$/g, '')
    .trim();
  const shortExcerpt =
    baseExcerpt.length > 180 ? `${baseExcerpt.slice(0, 177).trimEnd()}...` : baseExcerpt;
  const author = formatAuthorHandle(rawAuthor);

  let quotedLine = '';
  if (shortExcerpt && author) {
    quotedLine = `"${shortExcerpt}" — ${author}`;
  } else if (shortExcerpt) {
    quotedLine = `"${shortExcerpt}"`;
  } else if (author) {
    quotedLine = author;
  }

  return {
    quotedLine,
    title: cleanTitle || 'Dora Social',
  };
}

/**
 * Centralized sharing utility used across Mural, Vídeos, Fluxo, Fórum, Busca, and Perfil.
 * - Always wraps the post/article/video excerpt in double quotes (e.g. `"Texto..." — @autor`)
 *   followed by the URL.
 * - Uses Capacitor native Android/iOS Share sheet when available, then Web Share API,
 *   and falls back to clipboard only if neither native share API exists.
 */
export async function shareExternally(options: {
  title?: string;
  text?: string;
  author?: string | null;
  url?: string | null;
  uri?: string | null;
  item?: ShareableItemLike | null;
  lang?: AppLanguage;
}): Promise<'shared' | 'copied' | 'cancelled' | 'failed'> {
  const rawUrl =
    options.url ||
    options.uri ||
    options.item?.articleUrl ||
    options.item?.url ||
    options.item?.uri ||
    options.item?.ap_id ||
    (typeof window !== 'undefined' ? window.location.href : '');
  const shareUrl = String(rawUrl || '').trim();

  const { quotedLine, title } = buildQuotedShareText(
    options.text,
    options.title,
    options.author
  );
  const fullClipboardText = [quotedLine, shareUrl].filter(Boolean).join('\n');

  // 1. Native Android/iOS Capacitor Share plugin (opens native OS app picker)
  try {
    const win = typeof window !== 'undefined'
      ? (window as unknown as {
          Capacitor?: { Plugins?: { Share?: NativeSharePluginLike } };
        })
      : null;
    const sharePlugin = win?.Capacitor?.Plugins?.Share;
    if (typeof sharePlugin?.share === 'function') {
      await sharePlugin.share({
        title,
        text: quotedLine || undefined,
        url: shareUrl || undefined,
        dialogTitle: 'Compartilhar',
      });
      return 'shared';
    }
  } catch (err) {
    const msg = String((err as Error)?.message || '').toLowerCase();
    if ((err as Error)?.name === 'AbortError' || msg.includes('cancel')) {
      return 'cancelled';
    }
    // Fall through to Web Share API / clipboard fallback
  }

  // 2. Web Share API (`navigator.share({ title, text, url })`)
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({
        title,
        text: quotedLine || undefined,
        ...(shareUrl ? { url: shareUrl } : {}),
      });
      return 'shared';
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        return 'cancelled';
      }
      // Fall back to clipboard copy only if Web Share failed or is blocked in this context
    }
  }

  // 3. Last-resort clipboard fallback
  let copied = false;
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(fullClipboardText);
      copied = true;
    } catch {
      copied = copyTextFallback(fullClipboardText);
    }
  } else {
    copied = copyTextFallback(fullClipboardText);
  }

  return copied ? 'copied' : 'failed';
}
