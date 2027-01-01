import { openExternalUrl } from './doraBridge';

export interface InAppLinkRequest {
  url: string;
  title?: string;
  description?: string;
  image?: string | null;
  author?: string;
  body?: string;
  publishedAt?: string;
}

export const OPEN_IN_APP_LINK_EVENT = 'dora:open-in-app-link';

/**
 * Abre links externos dos posts através da ponte `openExternalUrl(url)`:
 * - Em `modo=app`: envia `{ type: 'OPEN_EXTERNAL_URL', url }` ao Núcleo.
 * - No Desktop/Web: abre em nova aba segura (`noopener,noreferrer`).
 */
export function openInAppLink(req: InAppLinkRequest): void {
  if (typeof window === 'undefined' || !req.url) return;
  openExternalUrl(req.url);
}
