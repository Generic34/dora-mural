/**
 * Ponte de comunicação entre o módulo web isolado Dora Social - Mural
 * e o aplicativo Núcleo (Dora Social Core) via postMessage.
 *
 * Detecta automaticamente:
 * - `modo=app` (quando embutido em iframe `window.self !== window.top` ou `?modo=app`)
 * - `?traducao=true|false` (preferência de tradução enviada pelo Núcleo)
 */

const APP_MODE_SESSION_KEY = 'dora_mural_bridge_app_mode_v1';
const TRANSLATION_PARAM_SESSION_KEY = 'dora_mural_bridge_translation_v1';

function readInitialSearchParams(): URLSearchParams | null {
  if (typeof window === 'undefined') return null;
  try {
    return new URLSearchParams(window.location.search);
  } catch {
    return null;
  }
}

export function isEmbeddedInIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    // Cross-origin iframe throws SecurityError when accessing window.top
    return true;
  }
}

/**
 * Detecta se o Mural está rodando em modo integrado dentro do aplicativo Núcleo (`modo=app`).
 */
export function isAppMode(): boolean {
  if (typeof window === 'undefined') return false;

  const params = readInitialSearchParams();
  const rawModo = params?.get('modo')?.trim().toLowerCase();

  if (rawModo === 'app') {
    try {
      window.sessionStorage.setItem(APP_MODE_SESSION_KEY, '1');
    } catch {
      // Ignore storage errors in sandboxed iframes
    }
    return true;
  }

  if (rawModo === 'web' || rawModo === 'desktop') {
    try {
      window.sessionStorage.setItem(APP_MODE_SESSION_KEY, '0');
    } catch {
      // Ignore
    }
    return false;
  }

  if (isEmbeddedInIframe()) {
    return true;
  }

  try {
    if (window.sessionStorage.getItem(APP_MODE_SESSION_KEY) === '1') {
      return true;
    }
  } catch {
    // Ignore
  }

  return false;
}

/**
 * Lê o parâmetro `?traducao=true|false` da URL (ou cache da sessão) quando fornecido pelo Núcleo.
 */
export function getTranslationParam(): boolean | null {
  if (typeof window === 'undefined') return null;

  const params = readInitialSearchParams();
  const raw = params?.get('traducao')?.trim().toLowerCase();
  if (raw === 'true' || raw === '1') {
    try {
      window.sessionStorage.setItem(TRANSLATION_PARAM_SESSION_KEY, '1');
    } catch {
      // Ignore
    }
    return true;
  }
  if (raw === 'false' || raw === '0') {
    try {
      window.sessionStorage.setItem(TRANSLATION_PARAM_SESSION_KEY, '0');
    } catch {
      // Ignore
    }
    return false;
  }

  try {
    const cached = window.sessionStorage.getItem(TRANSLATION_PARAM_SESSION_KEY);
    if (cached === '1') return true;
    if (cached === '0') return false;
  } catch {
    // Ignore
  }

  return null;
}

function postToParent(payload: Record<string, unknown>): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage(payload, '*');
      return true;
    }
  } catch {
    // Ignore postMessage errors
  }
  return false;
}

/**
 * Solicita ao aplicativo Núcleo que feche o mini-app Mural e retorne à tela anterior.
 */
export function closeMiniApp(): void {
  postToParent({ type: 'CLOSE_MINIAPP' });
}

/**
 * Abre uma URL externa:
 * - Em `modo=app`: envia `{ type: 'OPEN_EXTERNAL_URL', url }` para o Núcleo.
 * - No Desktop/Web: abre em nova aba segura com `window.open(..., '_blank', 'noopener,noreferrer')`.
 */
export function openExternalUrl(rawUrl: string): void {
  if (typeof window === 'undefined' || !rawUrl) return;
  let safeUrl: string;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return;
    safeUrl = parsed.toString();
  } catch {
    return;
  }

  if (isAppMode()) {
    const sent = postToParent({ type: 'OPEN_EXTERNAL_URL', url: safeUrl });
    if (sent) return;
  }

  try {
    window.open(safeUrl, '_blank', 'noopener,noreferrer');
  } catch {
    // Ignore blocked popups
  }
}

/**
 * Solicita ao Núcleo a abertura de outro módulo do ecossistema Dora Social.
 */
export function openModule(moduleId: string, path = '/'): void {
  postToParent({ type: 'OPEN_MODULE', moduleId, path });
}

/**
 * Lê um texto em voz alta:
 * - Em `modo=app`: envia `{ type: 'SPEAK_TEXT', text }` ao Núcleo.
 * - No Desktop/Web: utiliza `window.speechSynthesis`.
 */
export function speakText(
  text: string,
  options?: { lang?: string; onEnd?: () => void; onError?: () => void }
): void {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) {
    options?.onEnd?.();
    return;
  }

  if (isAppMode()) {
    const sent = postToParent({ type: 'SPEAK_TEXT', text: clean });
    if (sent) return;
  }

  if (
    typeof window === 'undefined' ||
    !('speechSynthesis' in window) ||
    typeof SpeechSynthesisUtterance === 'undefined'
  ) {
    options?.onError?.();
    return;
  }

  try {
    const synth = window.speechSynthesis;
    synth.cancel();
    const utterance = new SpeechSynthesisUtterance(clean);
    const bcp47 = options?.lang || 'pt-BR';
    utterance.lang = bcp47;
    utterance.rate = 1.0;
    utterance.pitch = 1.0;
    const voices = synth.getVoices();
    const langPrefix = bcp47.split('-')[0].toLowerCase();
    const preferredVoice =
      voices.find((v) => v.lang.toLowerCase() === bcp47.toLowerCase()) ||
      voices.find((v) => v.lang.toLowerCase().startsWith(langPrefix)) ||
      null;
    if (preferredVoice) {
      utterance.voice = preferredVoice;
    }
    utterance.onend = () => options?.onEnd?.();
    utterance.onerror = () => options?.onError?.();
    synth.speak(utterance);
  } catch {
    options?.onError?.();
  }
}

/**
 * Interrompe qualquer leitura de texto em andamento.
 */
export function stopSpeak(): void {
  if (isAppMode()) {
    postToParent({ type: 'STOP_SPEAK' });
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore
    }
  }
}

/**
 * Escuta eventos `ANDROID_BACK` enviados pelo Núcleo via `postMessage`.
 */
export function subscribeAndroidBack(handler: () => void): () => void {
  if (typeof window === 'undefined') return () => {};

  const onMessage = (event: MessageEvent) => {
    const data = event.data;
    const isAndroidBack =
      data === 'ANDROID_BACK' ||
      (data !== null &&
        typeof data === 'object' &&
        (data as { type?: unknown }).type === 'ANDROID_BACK');
    if (isAndroidBack) {
      handler();
    }
  };

  window.addEventListener('message', onMessage);
  return () => {
    window.removeEventListener('message', onMessage);
  };
}
