import React, { useState } from 'react';
import { ExternalLink, Globe } from 'lucide-react';
import { MastodonPreviewCard } from '../types/fediverse';
import { isSafeHttpUrl } from '../utils/safeHtml';
import { openInAppLink } from '../utils/inAppBrowser';

interface LinkPreviewCardProps {
  card?: MastodonPreviewCard | null;
}

function getDomainLabel(url: string, providerName?: string): string {
  if (providerName?.trim()) return providerName.trim();
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/**
 * Full-width vertical external link preview card with a 1:1 square image crop on top
 * (`aspect-square w-full object-cover`) and domain, title, and description below —
 * giving rich visual prominence while staying distinct from 16:9 video players.
 */
export function LinkPreviewCard({ card }: LinkPreviewCardProps) {
  const [imgFailed, setImgFailed] = useState(false);

  if (!card || !card.url) return null;
  const safeHref = isSafeHttpUrl(card.url);
  if (!safeHref) return null;

  const safeImg = !imgFailed ? isSafeHttpUrl(card.image) : null;
  const domain = getDomainLabel(safeHref, card.provider_name);
  const title = card.title?.trim() || domain;
  const description = card.description?.trim() || '';

  return (
    <a
      href={safeHref}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        openInAppLink({
          url: safeHref,
          title,
          description,
          image: safeImg,
        });
      }}
      className="block w-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#10171E] overflow-hidden hover:border-[#16794a]/60 dark:hover:border-[#34D399]/50 transition-colors"
    >
      {safeImg && (
        <div className="w-full aspect-square bg-slate-200 dark:bg-slate-900 overflow-hidden border-b border-slate-200 dark:border-slate-800">
          <img
            src={safeImg}
            alt={title}
            loading="lazy"
            onError={() => setImgFailed(true)}
            className="aspect-square w-full object-cover block"
          />
        </div>
      )}

      <div className="p-3 space-y-1">
        <div className="flex items-center justify-between gap-2 text-[0.75rem] text-slate-500 dark:text-slate-400">
          <span className="inline-flex items-center gap-1.5 min-w-0 truncate font-medium">
            <Globe className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{domain}</span>
          </span>
          <ExternalLink className="w-3.5 h-3.5 shrink-0 opacity-75" />
        </div>

        <p className="font-display font-bold text-[0.9375rem] text-slate-900 dark:text-white leading-snug line-clamp-2 break-words">
          {title}
        </p>

        {description && (
          <p className="text-[0.8125rem] text-slate-600 dark:text-slate-400 leading-relaxed line-clamp-2 break-words">
            {description}
          </p>
        )}
      </div>
    </a>
  );
}
