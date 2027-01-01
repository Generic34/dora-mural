import React from 'react';
import { openInAppLink } from './inAppBrowser';

export function isSafeHttpUrl(raw: string | undefined | null): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function htmlToPlainText(html: string | undefined | null): string {
  if (!html) return '';
  if (typeof window === 'undefined' || typeof DOMParser === 'undefined') {
    return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    const blocks = doc.body.querySelectorAll('p, br, div, li');
    blocks.forEach((el) => {
      if (el.tagName === 'BR') {
        el.replaceWith(doc.createTextNode('\n'));
      }
    });
    const text = doc.body.textContent || '';
    return text.replace(/\n{3,}/g, '\n\n').trim();
  } catch {
    return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
}

interface SafeFediverseHtmlProps {
  html: string;
  className?: string;
  onTagClick?: (tag: string) => void;
  hideCardUrl?: string | null;
  hideRawUrls?: boolean;
}

export function formatCleanLinkLabel(rawHref: string, fallbackText?: string): string {
  const trimmedFallback = (fallbackText || '').trim();
  const looksLikeRawUrl =
    !trimmedFallback ||
    /^(https?:\/\/|www\.)/i.test(trimmedFallback) ||
    /^[a-z0-9.-]+\.[a-z]{2,}(\/|$)/i.test(trimmedFallback);

  if (!looksLikeRawUrl) {
    return trimmedFallback;
  }

  try {
    const parsed = new URL(rawHref);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const knownBrands: Record<string, string> = {
      'github.com': 'GitHub',
      'gitlab.com': 'GitLab',
      'youtube.com': 'YouTube',
      'youtu.be': 'YouTube',
      'ko-fi.com': 'Ko-fi',
      'patreon.com': 'Patreon',
      'instagram.com': 'Instagram',
      'linkedin.com': 'LinkedIn',
      'bsky.app': 'Bluesky',
      'mastodon.social': 'Mastodon',
      'pixelfed.social': 'Pixelfed',
      'write.as': 'Blog',
      'medium.com': 'Medium',
      'substack.com': 'Substack',
      't.me': 'Telegram',
      'discord.gg': 'Discord',
      'twitch.tv': 'Twitch',
      'spotify.com': 'Spotify',
      'open.spotify.com': 'Spotify',
      'bandcamp.com': 'Bandcamp',
      'wikipedia.org': 'Wikipedia',
    };
    if (knownBrands[host]) return knownBrands[host];
    return host;
  } catch {
    return trimmedFallback
      .replace(/^https?:\/\//i, '')
      .replace(/^www\./i, '')
      .replace(/\/.*$/, '') || 'Link';
  }
}

function normalizeUrlForCardMatch(raw: string | undefined | null): {
  full: string;
  hostPath: string;
} | null {
  if (!raw) return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    const path = u.pathname.replace(/\/+$/, '');
    const search = u.search || '';
    return {
      full: `${host}${path}${search}`,
      hostPath: `${host}${path}`,
    };
  } catch {
    return null;
  }
}

function matchesHiddenCardUrl(
  href: string | null,
  textContent: string,
  normalizedCard: { full: string; hostPath: string } | null
): boolean {
  if (!normalizedCard) return false;
  const normHref = normalizeUrlForCardMatch(href);
  if (normHref) {
    if (normHref.full === normalizedCard.full) return true;
    // Match same host + non-root path even when tracking params (utm_*) were stripped by card
    if (
      normHref.hostPath === normalizedCard.hostPath &&
      normHref.hostPath.includes('/') &&
      normHref.hostPath.length > 6
    ) {
      return true;
    }
  }
  // Fallback: check truncated link text (e.g. "example.com/article/...")
  const cleanText = textContent
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/…$/, '')
    .replace(/\.{3}$/, '')
    .replace(/\/+$/, '')
    .toLowerCase();
  if (cleanText.length >= 10 && normalizedCard.full.startsWith(cleanText)) {
    return true;
  }
  return false;
}

function isEmptyRenderedNode(node: React.ReactNode): boolean {
  if (node === null || node === undefined || typeof node === 'boolean') return true;
  if (typeof node === 'string') return node.trim().length === 0;
  if (Array.isArray(node)) return node.every(isEmptyRenderedNode);
  return false;
}

function renderNode(
  node: Node,
  key: string,
  onTagClick?: (tag: string) => void,
  normalizedHideCard?: { full: string; hostPath: string } | null,
  hideRawUrls?: boolean
): React.ReactNode {
  if (node.nodeType === Node.TEXT_NODE) {
    const rawText = node.textContent || '';
    if (!hideRawUrls || !/(https?:\/\/|www\.)/i.test(rawText)) {
      return rawText;
    }
    const parts = rawText.split(/((?:https?:\/\/|www\.)[^\s<>()]+)/gi);
    return parts.map((part, idx) => {
      if (/^(https?:\/\/|www\.)/i.test(part)) {
        const cleaned = part.replace(/[.,;:!?)]+$/, '');
        const trailing = part.slice(cleaned.length);
        const normalizedUrl = /^https?:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`;
        const safe = isSafeHttpUrl(normalizedUrl);
        if (safe) {
          const label = formatCleanLinkLabel(safe);
          return (
            <React.Fragment key={`${key}-u-${idx}`}>
              <a
                href={safe}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  openInAppLink({ url: safe, title: label });
                }}
                className="text-[#16794a] dark:text-[#34D399] font-medium hover:underline"
              >
                {label}
              </a>
              {trailing}
            </React.Fragment>
          );
        }
      }
      return <React.Fragment key={`${key}-t-${idx}`}>{part}</React.Fragment>;
    });
  }

  if (node.nodeType !== Node.ELEMENT_NODE) {
    return null;
  }

  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();

  // Skip invisible or dangerous elements completely
  if (
    tag === 'script' ||
    tag === 'style' ||
    tag === 'iframe' ||
    tag === 'object' ||
    tag === 'embed' ||
    tag === 'svg' ||
    tag === 'form'
  ) {
    return null;
  }

  const children = Array.from(el.childNodes).map((child, idx) =>
    renderNode(child, `${key}-${idx}`, onTagClick, normalizedHideCard, hideRawUrls)
  );

  if (tag === 'br') {
    return <br key={key} />;
  }

  if (tag === 'p') {
    // If hiding the card URL left this paragraph empty, omit it cleanly
    if (normalizedHideCard && children.every(isEmptyRenderedNode)) {
      return null;
    }
    return (
      <p key={key} className="mb-2 last:mb-0 break-words">
        {children}
      </p>
    );
  }

  if (tag === 'strong' || tag === 'b') {
    return (
      <strong key={key} className="font-semibold">
        {children}
      </strong>
    );
  }

  if (tag === 'em' || tag === 'i') {
    return (
      <em key={key} className="italic">
        {children}
      </em>
    );
  }

  if (tag === 'code') {
    return (
      <code
        key={key}
        className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[0.875em]"
      >
        {children}
      </code>
    );
  }

  if (tag === 'blockquote') {
    return (
      <blockquote
        key={key}
        className="border-l-2 border-[#16794a] pl-3 my-1.5 text-slate-600 dark:text-slate-300"
      >
        {children}
      </blockquote>
    );
  }

  if (tag === 'ul') {
    return (
      <ul key={key} className="list-disc pl-5 my-1.5 space-y-0.5">
        {children}
      </ul>
    );
  }

  if (tag === 'ol') {
    return (
      <ol key={key} className="list-decimal pl-5 my-1.5 space-y-0.5">
        {children}
      </ol>
    );
  }

  if (tag === 'li') {
    return <li key={key}>{children}</li>;
  }

  if (tag === 'a') {
    const textContent = (el.textContent || '').trim();
    const isHashtag =
      el.classList.contains('hashtag') ||
      (textContent.startsWith('#') && textContent.length > 1);
    const isMention =
      el.classList.contains('mention') ||
      (textContent.startsWith('@') && textContent.length > 1);

    if (isHashtag && onTagClick) {
      const cleanTag = textContent.replace(/^#/, '');
      return (
        <button
          key={key}
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onTagClick(cleanTag);
          }}
          className="text-[#16794a] dark:text-[#34D399] font-medium hover:underline inline"
        >
          {textContent}
        </button>
      );
    }

    const safeHref = isSafeHttpUrl(el.getAttribute('href'));
    if (!safeHref) {
      return <span key={key}>{children}</span>;
    }

    // Hide raw URL if a clickable preview card is already displayed for this exact link
    if (!isHashtag && !isMention && matchesHiddenCardUrl(safeHref, textContent, normalizedHideCard || null)) {
      return null;
    }

    const displayLinkContent =
      hideRawUrls && !isHashtag && !isMention
        ? formatCleanLinkLabel(safeHref, textContent)
        : children;

    return (
      <a
        key={key}
        href={safeHref}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          openInAppLink({
            url: safeHref,
            title:
              typeof displayLinkContent === 'string'
                ? displayLinkContent
                : textContent || undefined,
          });
        }}
        className="text-[#16794a] dark:text-[#34D399] font-medium hover:underline break-words"
      >
        {displayLinkContent}
      </a>
    );
  }

  return <span key={key}>{children}</span>;
}

/**
 * Safely parses Fediverse HTML strings (Mastodon, Pixelfed, PeerTube) into pure React nodes
 * without ever using dangerouslySetInnerHTML or innerHTML.
 */
export function SafeFediverseHtml({
  html,
  className = '',
  onTagClick,
  hideCardUrl,
  hideRawUrls = false,
}: SafeFediverseHtmlProps) {
  const normalizedHideCard = React.useMemo(
    () => normalizeUrlForCardMatch(hideCardUrl),
    [hideCardUrl]
  );

  const nodes = React.useMemo(() => {
    if (!html) return null;
    if (typeof window === 'undefined' || typeof DOMParser === 'undefined') {
      return htmlToPlainText(html);
    }
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(html, 'text/html');
      const rendered = Array.from(doc.body.childNodes).map((child, idx) =>
        renderNode(child, `n-${idx}`, onTagClick, normalizedHideCard, hideRawUrls)
      );
      if (rendered.every(isEmptyRenderedNode)) return null;
      return rendered;
    } catch {
      return htmlToPlainText(html);
    }
  }, [html, onTagClick, normalizedHideCard, hideRawUrls]);

  if (!html || nodes === null) return null;

  return <div className={`break-words [overflow-wrap:anywhere] overflow-hidden ${className}`}>{nodes}</div>;
}

/**
 * Safely renders plain-text descriptions (such as PeerTube video descriptions)
 * turning http(s) URLs into clickable wrapped links without overflowing horizontally.
 */
export function SafePlainTextWithLinks({
  text,
  className = '',
}: {
  text: string;
  className?: string;
}) {
  if (!text) return null;
  const parts = text.split(/(https?:\/\/[^\s<>()]+)/gi);
  return (
    <div className={`whitespace-pre-wrap break-words [overflow-wrap:anywhere] overflow-hidden ${className}`}>
      {parts.map((part, idx) => {
        if (/^https?:\/\//i.test(part)) {
          const safe = isSafeHttpUrl(part);
          if (safe) {
            return (
              <a
                key={idx}
                href={safe}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  openInAppLink({ url: safe });
                }}
                className="text-[#16794a] dark:text-[#34D399] underline break-all"
              >
                {part}
              </a>
            );
          }
        }
        return <React.Fragment key={idx}>{part}</React.Fragment>;
      })}
    </div>
  );
}

/**
 * Strips common Markdown syntax into clean plain text (e.g. for collapsed 5-word Shorts previews).
 */
export function stripMarkdownToPlainText(markdown: string | undefined | null): string {
  if (!markdown) return '';
  return htmlToPlainText(markdown)
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(\*|_)(.*?)\1/g, '$2')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^\s{0,3}(?:#{1,6}|[-*+•]|\d+\.)\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function renderMarkdownInline(text: string, keyPrefix: string): React.ReactNode[] {
  // Matches: [label](url), **bold**, __bold__, *italic*, _italic_, `code`, or bare https:// url
  const tokenRegex =
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\*\*([^*\n]+?)\*\*|__([^_\n]+?)__|\*([^*\n]+?)\*|_([^_\n]+?)_|`([^`\n]+?)`|(https?:\/\/[^\s<>()]+)/g;

  const nodes: React.ReactNode[] = [];
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let counter = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIdx) {
      nodes.push(text.slice(lastIdx, match.index));
    }
    const key = `${keyPrefix}-${counter++}`;

    if (match[1] !== undefined && match[2] !== undefined) {
      const linkLabel = match[1];
      const safe = isSafeHttpUrl(match[2]);
      if (safe) {
        nodes.push(
          <a
            key={key}
            href={safe}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              openInAppLink({ url: safe, title: linkLabel });
            }}
            className="text-[#16794a] dark:text-[#34D399] font-medium underline break-all"
          >
            {linkLabel}
          </a>
        );
      } else {
        nodes.push(linkLabel);
      }
    } else if (match[3] !== undefined || match[4] !== undefined) {
      nodes.push(
        <strong key={key} className="font-bold">
          {renderMarkdownInline(match[3] ?? match[4], `${key}-b`)}
        </strong>
      );
    } else if (match[5] !== undefined || match[6] !== undefined) {
      nodes.push(
        <em key={key} className="italic">
          {renderMarkdownInline(match[5] ?? match[6], `${key}-i`)}
        </em>
      );
    } else if (match[7] !== undefined) {
      nodes.push(
        <code
          key={key}
          className="px-1.5 py-0.5 rounded bg-black/10 dark:bg-white/10 font-mono text-[0.875em]"
        >
          {match[7]}
        </code>
      );
    } else if (match[8] !== undefined) {
      // Trim trailing punctuation from bare URLs
      const rawUrl = match[8];
      const cleanedUrl = rawUrl.replace(/[.,;:!?)]+$/, '');
      const trailing = rawUrl.slice(cleanedUrl.length);
      const safe = isSafeHttpUrl(cleanedUrl);
      if (safe) {
        nodes.push(
          <React.Fragment key={key}>
            <a
              href={safe}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                openInAppLink({ url: safe });
              }}
              className="text-[#16794a] dark:text-[#34D399] underline break-all"
            >
              {cleanedUrl}
            </a>
            {trailing}
          </React.Fragment>
        );
      } else {
        nodes.push(rawUrl);
      }
    }

    lastIdx = tokenRegex.lastIndex;
  }

  if (lastIdx < text.length) {
    nodes.push(text.slice(lastIdx));
  }
  return nodes;
}

/**
 * Safely renders PeerTube Markdown descriptions (**bold**, *italic*, lists, blockquotes,
 * headings, inline code, and links) into pure React elements with zero dangerouslySetInnerHTML.
 */
export function SafePeerTubeMarkdown({
  markdown,
  className = '',
}: {
  markdown: string;
  className?: string;
}) {
  if (!markdown) return null;

  const blocks = React.useMemo(() => {
    const normalized = markdown.replace(/\r\n/g, '\n').trim();
    const lines = normalized.split('\n');
    const out: React.ReactNode[] = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();

      if (!trimmed) {
        i += 1;
        continue;
      }

      // Unordered list
      if (/^[-*+•]\s+/.test(trimmed)) {
        const items: string[] = [];
        while (i < lines.length && /^[-*+•]\s+/.test(lines[i].trim())) {
          items.push(lines[i].trim().replace(/^[-*+•]\s+/, ''));
          i += 1;
        }
        out.push(
          <ul key={`ul-${i}`} className="list-disc pl-5 my-1.5 space-y-1">
            {items.map((item, idx) => (
              <li key={idx} className="break-words [overflow-wrap:anywhere]">
                {renderMarkdownInline(item, `ul-${i}-${idx}`)}
              </li>
            ))}
          </ul>
        );
        continue;
      }

      // Ordered list
      if (/^\d+\.\s+/.test(trimmed)) {
        const items: string[] = [];
        while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
          items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
          i += 1;
        }
        out.push(
          <ol key={`ol-${i}`} className="list-decimal pl-5 my-1.5 space-y-1">
            {items.map((item, idx) => (
              <li key={idx} className="break-words [overflow-wrap:anywhere]">
                {renderMarkdownInline(item, `ol-${i}-${idx}`)}
              </li>
            ))}
          </ol>
        );
        continue;
      }

      // Blockquote
      if (/^>\s?/.test(trimmed)) {
        const quoteLines: string[] = [];
        while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
          quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
          i += 1;
        }
        out.push(
          <blockquote
            key={`bq-${i}`}
            className="border-l-2 border-[#16794a] dark:border-[#34D399] pl-3 my-1.5 opacity-90 space-y-1"
          >
            {quoteLines.map((ql, idx) => (
              <p key={idx} className="break-words [overflow-wrap:anywhere]">
                {renderMarkdownInline(ql, `bq-${i}-${idx}`)}
              </p>
            ))}
          </blockquote>
        );
        continue;
      }

      // Heading
      const headingMatch = trimmed.match(/^#{1,6}\s+(.*)$/);
      if (headingMatch) {
        out.push(
          <p key={`h-${i}`} className="font-bold text-[1.02em] mt-2 mb-1 break-words">
            {renderMarkdownInline(headingMatch[1], `h-${i}`)}
          </p>
        );
        i += 1;
        continue;
      }

      // Regular paragraph (group consecutive non-special lines)
      const paraLines: string[] = [];
      while (
        i < lines.length &&
        lines[i].trim() !== '' &&
        !/^[-*+•]\s+/.test(lines[i].trim()) &&
        !/^\d+\.\s+/.test(lines[i].trim()) &&
        !/^>\s?/.test(lines[i].trim()) &&
        !/^#{1,6}\s+/.test(lines[i].trim())
      ) {
        paraLines.push(lines[i]);
        i += 1;
      }
      out.push(
        <p key={`p-${i}`} className="mb-2 last:mb-0 break-words [overflow-wrap:anywhere]">
          {paraLines.map((pl, idx) => (
            <React.Fragment key={idx}>
              {idx > 0 && <br />}
              {renderMarkdownInline(pl, `p-${i}-${idx}`)}
            </React.Fragment>
          ))}
        </p>
      );
    }

    return out;
  }, [markdown]);

  return (
    <div className={`break-words [overflow-wrap:anywhere] overflow-hidden ${className}`}>
      {blocks}
    </div>
  );
}

export function formatRelativeTimePtBr(isoString: string | undefined | null): string {
  if (!isoString) return '';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';

  const diffMs = Date.now() - date.getTime();
  const diffSec = Math.max(0, Math.floor(diffMs / 1000));
  if (diffSec < 60) return 'agora';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d`;

  return date.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
}

export function formatClockTime(isoString: string | undefined | null): string {
  if (!isoString) return '';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const sameDay =
    date.getDate() === now.getDate() &&
    date.getMonth() === now.getMonth() &&
    date.getFullYear() === now.getFullYear();

  if (sameDay) {
    return date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  }
  return date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
}

export function formatDurationSeconds(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds || 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
