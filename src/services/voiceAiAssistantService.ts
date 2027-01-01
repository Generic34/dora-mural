import { useEffect, useState } from 'react';
import { AppLanguage } from '../i18n/I18nContext';
import { htmlToPlainText } from '../utils/safeHtml';
import { isAppMode, speakText, stopSpeak } from '../utils/doraBridge';

function mapAppLangToBcp47(lang: AppLanguage): string {
  switch (lang) {
    case 'en':
      return 'en-US';
    case 'es':
      return 'es-ES';
    case 'zh-CN':
      return 'zh-CN';
    case 'pt-BR':
    default:
      return 'pt-BR';
  }
}

let activeSpeechToken = 0;
let activeSpeakingPostId: string | null = null;
const POST_SPEECH_EVENT = 'dora:post-speech-changed';

function setActiveSpeakingPostId(nextId: string | null): void {
  if (activeSpeakingPostId === nextId) return;
  activeSpeakingPostId = nextId;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(POST_SPEECH_EVENT));
  }
}

export async function stopRouteSpeech(): Promise<void> {
  activeSpeechToken += 1;
  setActiveSpeakingPostId(null);
  stopSpeak();
}

export const stopPostSpeech = stopRouteSpeech;

/**
 * Prepares post text/HTML for natural read-aloud:
 * - Strips HTML tags
 * - Removes raw http/https/www URLs
 * - Removes leading '#' from hashtags so '#dorasocial' is read as 'dorasocial'
 */
export function cleanTextForSpeech(rawTextOrHtml: string): string {
  if (!rawTextOrHtml) return '';
  let text = /<[a-z][\s\S]*>/i.test(rawTextOrHtml)
    ? htmlToPlainText(rawTextOrHtml)
    : rawTextOrHtml;
  text = text.replace(/https?:\/\/[^\s<>()]+/gi, ' ');
  text = text.replace(/\bwww\.[^\s<>()]+/gi, ' ');
  text = text.replace(/#([\p{L}\p{N}_-]+)/gu, '$1');
  text = text.replace(/(^|\s)#+(?=\s|$)/g, ' ');
  return text.replace(/\s+/g, ' ').trim();
}

export async function speakRouteText(
  text: string,
  appLang: AppLanguage,
  callbacks?: { postId?: string; onEnd?: () => void; onError?: (msg: string) => void }
): Promise<void> {
  const cleanText = text.replace(/\s+/g, ' ').trim();
  if (!cleanText) {
    callbacks?.onEnd?.();
    return;
  }

  await stopRouteSpeech();
  if (callbacks?.postId) {
    setActiveSpeakingPostId(callbacks.postId);
  }
  const token = activeSpeechToken;
  const bcp47 = mapAppLangToBcp47(appLang);

  speakText(cleanText, {
    lang: bcp47,
    onEnd: () => {
      if (token === activeSpeechToken) {
        callbacks?.onEnd?.();
      }
    },
    onError: () => {
      if (token === activeSpeechToken) {
        callbacks?.onError?.(
          appLang === 'en'
            ? 'Voice narration is not supported on this device.'
            : 'A leitura por voz não está disponível neste navegador/aparelho.'
        );
        callbacks?.onEnd?.();
      }
    },
  });
}

export async function togglePostReadAloud(
  postId: string,
  rawTextOrHtml: string,
  appLang: AppLanguage
): Promise<void> {
  if (activeSpeakingPostId === postId) {
    await stopPostSpeech();
    return;
  }
  const clean = cleanTextForSpeech(rawTextOrHtml);
  if (!clean) {
    await stopPostSpeech();
    return;
  }
  await speakRouteText(clean, appLang, {
    postId,
    onEnd: () => {
      if (activeSpeakingPostId === postId) {
        setActiveSpeakingPostId(null);
      }
    },
    onError: () => {
      if (activeSpeakingPostId === postId) {
        setActiveSpeakingPostId(null);
      }
    },
  });
}

export function usePostReadAloud(postId?: string) {
  const [speakingId, setSpeakingId] = useState<string | null>(() => activeSpeakingPostId);

  useEffect(() => {
    const sync = () => setSpeakingId(activeSpeakingPostId);
    window.addEventListener(POST_SPEECH_EVENT, sync);
    return () => {
      window.removeEventListener(POST_SPEECH_EVENT, sync);
    };
  }, []);

  const hasWebSpeech =
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof SpeechSynthesisUtterance !== 'undefined';

  const voiceEnabled = isAppMode() || hasWebSpeech;
  const isSpeakingThis = Boolean(postId && speakingId === postId);

  return {
    voiceEnabled,
    isSpeakingThis,
    activeSpeakingPostId: speakingId,
  };
}
