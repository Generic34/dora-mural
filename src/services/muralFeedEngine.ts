import { MastodonStatus, PeerTubeVideo, UnifiedMuralPost } from '../types/fediverse';
import { FeedCycleNumber } from './fediverseStorage';

export type MuralNetworkKey = 'mastodon' | 'pixelfed' | 'peertube' | 'writefreely';
export type TemporalityLevel = 1 | 2 | 3;

export interface CyclePlan {
  cycle: FeedCycleNumber;
  temporalities: Record<MuralNetworkKey, TemporalityLevel>;
}

/**
 * Exact 5-cycle staggered temporality rotation (Levels 1, 2, 3):
 * - Level 1: most recent (page 1)
 * - Level 2: ~7 days ago (intermediate max_id / offset)
 * - Level 3: ~3 weeks ago (larger offset / earlier pages)
 *
 * Distribution by cycle (does NOT alter the fixed 5:1 post-to-video cadence):
 * - Cycle 1: Mastodon (1) | PeerTube (1) | Pixelfed (2) | WriteFreely (2)
 * - Cycle 2: WriteFreely (1) | Pixelfed (2) | PeerTube (3) | Mastodon (2)
 * - Cycle 3: Pixelfed (1) | PeerTube (2) | Mastodon (3) | WriteFreely (2)
 * - Cycle 4: PeerTube (1) | Mastodon (2) | WriteFreely (3) | Pixelfed (2)
 * - Cycle 5: Mastodon (1) | WriteFreely (2) | Pixelfed (3) | PeerTube (2)
 */
export const CYCLE_PLANS: Record<FeedCycleNumber, CyclePlan> = {
  1: {
    cycle: 1,
    temporalities: {
      mastodon: 1,
      peertube: 1,
      pixelfed: 2,
      writefreely: 2,
    },
  },
  2: {
    cycle: 2,
    temporalities: {
      writefreely: 1,
      pixelfed: 2,
      peertube: 3,
      mastodon: 2,
    },
  },
  3: {
    cycle: 3,
    temporalities: {
      pixelfed: 1,
      peertube: 2,
      mastodon: 3,
      writefreely: 2,
    },
  },
  4: {
    cycle: 4,
    temporalities: {
      peertube: 1,
      mastodon: 2,
      writefreely: 3,
      pixelfed: 2,
    },
  },
  5: {
    cycle: 5,
    temporalities: {
      mastodon: 1,
      writefreely: 2,
      pixelfed: 3,
      peertube: 2,
    },
  },
};

export function getCyclePlan(cycle: FeedCycleNumber): CyclePlan {
  return CYCLE_PLANS[cycle] || CYCLE_PLANS[1];
}

/**
 * Mastodon uses 64-bit snowflake IDs where the upper bits are `timestampMs << 16`.
 * Computing a synthetic `max_id` N days ago lets Temporality 2 (~7d) and 3 (~21d)
 * fetch older batches cleanly without extra round-trips.
 */
export function computeSnowflakeMaxIdDaysAgo(days: number): string {
  const targetMs = Math.max(0, Date.now() - days * 24 * 60 * 60 * 1000);
  return (BigInt(targetMs) << 16n).toString();
}

export function getMastodonInitialMaxId(temp: TemporalityLevel): string | undefined {
  if (temp === 1) return undefined;
  if (temp === 2) return computeSnowflakeMaxIdDaysAgo(7);
  return computeSnowflakeMaxIdDaysAgo(21);
}

/**
 * Pixelfed initial offset depth by temporality:
 * - Level 1: 0 extra pages skipped (recent)
 * - Level 2: skip 2 pages (~7 days deeper via real max_id chain)
 * - Level 3: skip 4 pages (~3 weeks deeper via real max_id chain)
 */
export function getPixelfedTemporalitySkipPages(temp: TemporalityLevel): number {
  if (temp === 1) return 0;
  if (temp === 2) return 2;
  return 4;
}

/**
 * PeerTube pagination offset (`start`) by temporality:
 * - Temp 1: recent (0)
 * - Temp 2: ~1 week deeper (24)
 * - Temp 3: ~3 weeks deeper (56)
 */
export function getPeerTubeInitialStart(temp: TemporalityLevel): number {
  if (temp === 1) return 0;
  if (temp === 2) return 24;
  return 56;
}

/**
 * Video-tab specific PeerTube cycle start offset (Cycles 1..5):
 * rotates freshness & discovery depth on every load/refresh.
 */
export function getVideosCycleInitialStart(cycle: FeedCycleNumber): number {
  switch (cycle) {
    case 1:
      return 0;
    case 2:
      return 12;
    case 3:
      return 28;
    case 4:
      return 48;
    case 5:
      return 18;
    default:
      return 0;
  }
}

export function getVideosCycleSort(cycle: FeedCycleNumber): string {
  switch (cycle) {
    case 1:
      return '-publishedAt';
    case 2:
      return '-trending';
    case 3:
      return '-publishedAt';
    case 4:
      return '-views';
    case 5:
      return '-hot';
    default:
      return '-publishedAt';
  }
}

/**
 * WriteFreely page number by temporality:
 * - Temp 1: page 1 (recent)
 * - Temp 2: page 3 (~7 days deeper)
 * - Temp 3: page 6 (~3 weeks deeper)
 */
export function getWriteFreelyInitialPage(temp: TemporalityLevel): number {
  if (temp === 1) return 1;
  if (temp === 2) return 3;
  return 6;
}

function shuffleInPlace<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

export interface Compose5to1Options {
  /**
   * Number of static posts already emitted since the last PeerTube video (0..5).
   * Preserved across pagination batches so Explorar and Seguindo maintain an exact
   * 5:1 cadence and NEVER emit two or more PeerTube videos consecutively.
   */
  postsSinceLastVideo?: number;
  /**
   * When true (Explorar tab only), caps WriteFreely articles to at most 1 every 2 blocks (~10 posts)
   * and avoids backfilling empty photo slots with extra WriteFreely articles so text, photos,
   * videos, and articles stay well balanced.
   */
  isExplore?: boolean;
  blocksSinceLastArticle?: number;
}

export interface Compose5to1Result {
  items: UnifiedMuralPost[];
  remaining: Record<MuralNetworkKey, UnifiedMuralPost[]>;
  postsSinceLastVideo: number;
  blocksSinceLastArticle: number;
}

/**
 * Composes repeating 6-item Mural blocks with strict 5:1 cadence:
 * - Seguindo: 5 shuffled static posts targeting 3 Mastodon + 1 Pixelfed + 1 WriteFreely.
 * - Explorar (`isExplore: true`): 5 shuffled static posts prioritizing Mastodon + Pixelfed
 *   and inserting at most 1 WriteFreely article every ~2 blocks so articles never dominate.
 * - Followed immediately by AT MOST 1 PeerTube video once 5 static posts have appeared.
 * - Anti-sequence rule: NEVER stacks 2+ PeerTube videos back-to-back. Excess PeerTube videos
 *   remain queued in `remaining.peertube` until 5 more static posts are fetched in future batches.
 */
export function composeMuralBlocks5to1(
  buckets: Record<MuralNetworkKey, UnifiedMuralPost[]>,
  options: Compose5to1Options = {}
): Compose5to1Result {
  const queues: Record<MuralNetworkKey, UnifiedMuralPost[]> = {
    mastodon: [...buckets.mastodon],
    pixelfed: [...buckets.pixelfed],
    peertube: [...buckets.peertube],
    writefreely: [...buckets.writefreely],
  };

  const isExplore = Boolean(options.isExplore);
  let blocksSinceLastArticle = Math.max(0, options.blocksSinceLastArticle ?? (isExplore ? 1 : 0));

  const postRemaining = () =>
    queues.mastodon.length + queues.pixelfed.length + queues.writefreely.length;
  const nonArticleRemaining = () => queues.mastodon.length + queues.pixelfed.length;

  const result: UnifiedMuralPost[] = [];
  const fallbackOrder: Array<'mastodon' | 'pixelfed' | 'writefreely'> = isExplore
    ? ['mastodon', 'pixelfed']
    : ['mastodon', 'pixelfed', 'writefreely'];
  let fallbackCursor = 0;
  let postsSinceLastVideo = Math.max(0, options.postsSinceLastVideo ?? 0);

  while (postRemaining() > 0) {
    // In Explorar, if ONLY WriteFreely articles remain and we already emitted articles recently
    // (and already emitted posts in this batch), keep leftover articles queued for future batches
    // instead of dumping a wall of WriteFreely cards.
    if (isExplore && nonArticleRemaining() === 0 && result.length > 0 && blocksSinceLastArticle < 1) {
      break;
    }

    const slotsNeeded = Math.max(1, 5 - postsSinceLastVideo);
    const blockPosts: UnifiedMuralPost[] = [];
    let includedArticleInBlock = false;

    const allowArticleThisBlock = !isExplore || blocksSinceLastArticle >= 1;

    // 1. Allocate balanced slots per network
    const mastoTarget = isExplore
      ? Math.min(allowArticleThisBlock ? 3 : 3, slotsNeeded)
      : Math.min(3, slotsNeeded);
    for (
      let i = 0;
      i < mastoTarget && queues.mastodon.length > 0 && blockPosts.length < slotsNeeded;
      i += 1
    ) {
      const next = queues.mastodon.shift();
      if (next) blockPosts.push(next);
    }

    const pixelTarget = isExplore ? (allowArticleThisBlock ? 1 : 2) : 1;
    for (
      let i = 0;
      i < pixelTarget && queues.pixelfed.length > 0 && blockPosts.length < slotsNeeded;
      i += 1
    ) {
      const next = queues.pixelfed.shift();
      if (next) blockPosts.push(next);
    }

    if (allowArticleThisBlock && blockPosts.length < slotsNeeded && queues.writefreely.length > 0) {
      const next = queues.writefreely.shift();
      if (next) {
        blockPosts.push(next);
        includedArticleInBlock = true;
      }
    }

    // 2. Complete up to `slotsNeeded` from remaining static networks
    let safety = 0;
    while (blockPosts.length < slotsNeeded && safety < 24) {
      if (isExplore && nonArticleRemaining() === 0) break;
      if (!isExplore && postRemaining() === 0) break;
      const net = fallbackOrder[fallbackCursor % fallbackOrder.length];
      fallbackCursor += 1;
      safety += 1;
      if (queues[net].length > 0) {
        const next = queues[net].shift();
        if (next) {
          blockPosts.push(next);
          if (net === 'writefreely') includedArticleInBlock = true;
        }
      }
    }

    // Last-resort fallback only if a block would otherwise be completely empty
    if (blockPosts.length === 0 && queues.writefreely.length > 0) {
      const next = queues.writefreely.shift();
      if (next) {
        blockPosts.push(next);
        includedArticleInBlock = true;
      }
    }

    if (blockPosts.length === 0) break;

    if (includedArticleInBlock) {
      blocksSinceLastArticle = 0;
    } else if (blockPosts.length >= 3) {
      blocksSinceLastArticle += 1;
    }

    // 3. Shuffle the static posts within the block
    const shuffledBlock = shuffleInPlace(blockPosts);
    result.push(...shuffledBlock);
    postsSinceLastVideo += shuffledBlock.length;

    // 4. Insert AT MOST 1 PeerTube video ONLY after completing a full 5-post static run
    if (postsSinceLastVideo >= 5 && queues.peertube.length > 0) {
      const nextVideo = queues.peertube.shift();
      if (nextVideo) {
        result.push(nextVideo);
        postsSinceLastVideo = 0;
      }
    }
  }

  // If no static posts arrived in this batch, ONLY emit 1 video if 5+ static posts already preceded it;
  // NEVER dump multiple PeerTube videos consecutively!
  if (result.length === 0 && postsSinceLastVideo >= 5 && queues.peertube.length > 0) {
    const oneVideo = queues.peertube.shift();
    if (oneVideo) {
      result.push(oneVideo);
      postsSinceLastVideo = 0;
    }
  }

  return {
    items: result,
    remaining: queues,
    postsSinceLastVideo,
    blocksSinceLastArticle,
  };
}

/**
 * Legacy-compatible wrapper that composes the strict 5:1 cadence regardless of cycle.
 */
export function interleaveByCycle(
  buckets: Record<MuralNetworkKey, UnifiedMuralPost[]>,
  _cycle: FeedCycleNumber
): UnifiedMuralPost[] {
  return composeMuralBlocks5to1(buckets, { postsSinceLastVideo: 0 }).items;
}

/**
 * Extracts canonical session deduplication keys for any UnifiedMuralPost.
 */
export function getPostDedupeKeys(post: UnifiedMuralPost): string[] {
  const keys: string[] = [];
  if (post.dedupeKey) keys.push(post.dedupeKey.toLowerCase());
  const uri = (post.displayStatus.uri || post.status.uri || '').trim().toLowerCase().replace(/\/+$/, '');
  if (uri) keys.push(`uri:${uri}`);
  const id = String(post.displayStatus.id || post.status.id || '').trim();
  if (id) keys.push(`${post.source}:${id}`);
  if (post.video?.uuid) keys.push(`pt:${post.video.uuid}`);
  return keys;
}

export function hasSeenPost(seenSet: Set<string>, post: UnifiedMuralPost): boolean {
  return getPostDedupeKeys(post).some((k) => seenSet.has(k));
}

export function markPostSeen(seenSet: Set<string>, post: UnifiedMuralPost): void {
  for (const k of getPostDedupeKeys(post)) {
    seenSet.add(k);
  }
}

export function hasSeenVideo(seenSet: Set<string>, video: PeerTubeVideo): boolean {
  const keys = getVideoDedupeKeys(video);
  return keys.some((k) => seenSet.has(k));
}

export function markVideoSeen(seenSet: Set<string>, video: PeerTubeVideo): void {
  for (const k of getVideoDedupeKeys(video)) {
    seenSet.add(k);
  }
}

function getVideoDedupeKeys(video: PeerTubeVideo): string[] {
  const keys: string[] = [];
  if (video.uuid) keys.push(`uuid:${video.uuid.toLowerCase()}`);
  if (video.url) keys.push(`url:${video.url.toLowerCase().replace(/\/+$/, '')}`);
  keys.push(`id:${video.instanceOrigin}:${video.id}`);
  return keys;
}

// =========================================================================
// STRICT CROSS-NETWORK CONTENT LANGUAGE FILTERING
// =========================================================================

function stripHtmlLight(html?: string | null): string {
  if (!html) return '';
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[#@][\w.-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const LANG_STOPWORDS: Record<string, RegExp> = {
  pt: /\b(que|para|com|não|nao|uma|por|mais|como|mas|isso|você|voce|também|tambem|muito|sobre|entre|depois|ainda|aqui|hoje|agora|tudo|pode|fazer|quando|porque|está|esta|estão|estao|ser|ter|nosso|nossa|pelo|pela|dos|das|aos)\b/gi,
  en: /\b(the|and|that|with|this|from|have|your|what|about|there|their|would|which|when|just|into|more|some|could|been|they|will|from|because|where|should|people|really)\b/gi,
  es: /\b(que|para|con|por|una|como|pero|más|mas|esto|también|tambien|muy|sobre|entre|después|despues|ahora|todo|puede|hacer|cuando|porque|está|esta|están|estan|nosotros|nuestra|los|las|del|pero|hola|hoy)\b/gi,
  fr: /\b(les|des|que|pour|avec|dans|une|sur|plus|mais|cette|vous|nous|aussi|très|tres|tout|être|etre|fait|comme|bien|donc|sans|chez|après|apres|aujourd|maintenant)\b/gi,
  de: /\b(der|die|das|und|ist|nicht|mit|ein|eine|auf|für|fur|sich|auch|aber|oder|wie|noch|nach|über|uber|wenn|wir|ihr|sind|kann|wird|haben|heute|schon)\b/gi,
};

function matchesScriptOrTextHeuristic(text: string, target: string): boolean {
  const clean = text.trim();
  if (!clean) return false;

  if (target === 'zh') {
    return /[\u4e00-\u9fff]{2,}/.test(clean);
  }
  if (target === 'ja') {
    return /[\u3040-\u30ff]{2,}/.test(clean);
  }

  // Reject clearly CJK/Cyrillic/Arabic text for Latin-script targets
  if (/[\u4e00-\u9fff\u3040-\u30ff\u0400-\u04ff\u0600-\u06ff]{4,}/.test(clean)) {
    return false;
  }

  // Portuguese distinctive diacritics give high confidence
  if (target === 'pt' && /[ãõçÃÕÇ]/.test(clean)) {
    return true;
  }
  if (target === 'es' && /[ñ¿¡Ñ]/.test(clean)) {
    return true;
  }
  if (target === 'de' && /[äöüßÄÖÜ]/.test(clean)) {
    return true;
  }

  const targetRegex = LANG_STOPWORDS[target];
  if (!targetRegex) return false;

  const targetMatches = (clean.match(targetRegex) || []).length;
  if (targetMatches === 0) return false;

  // Compare against other Latin languages to avoid cross-language false positives
  let bestOther = 0;
  for (const [code, regex] of Object.entries(LANG_STOPWORDS)) {
    if (code === target) continue;
    const count = (clean.match(regex) || []).length;
    if (count > bestOther) bestOther = count;
  }

  if (targetMatches >= 2 && targetMatches >= bestOther) return true;
  if (targetMatches === 1 && bestOther === 0 && clean.length < 90) return true;
  return false;
}

export function normalizeLangCode(raw?: string | null): string {
  if (!raw) return '';
  return raw.trim().toLowerCase().split(/[-_]/)[0] || '';
}

function matchesDeclaredLanguageStrict(rawLang: string | undefined | null, target: string): boolean | null {
  const clean = (rawLang || '').trim().toLowerCase();
  if (!clean) return null;
  return clean === target || clean.startsWith(`${target}-`) || clean.startsWith(`${target}_`) || clean.startsWith(target);
}

export function matchesStrictVideoLanguage(video: PeerTubeVideo, langFilter: string): boolean {
  if (!langFilter || langFilter === 'all') return true;
  const target = normalizeLangCode(langFilter);
  const declaredMatch = matchesDeclaredLanguageStrict(video.language?.id, target);
  if (declaredMatch !== null) {
    return declaredMatch;
  }
  // When PeerTube omits language metadata, verify strictly via title/description heuristic
  const text = `${video.name || ''} ${video.description || ''}`;
  return matchesScriptOrTextHeuristic(text, target);
}

export function matchesStrictStatusLanguage(status: MastodonStatus, langFilter: string): boolean {
  if (!langFilter || langFilter === 'all') return true;
  const target = normalizeLangCode(langFilter);
  const declaredMatch = matchesDeclaredLanguageStrict(status.language, target);
  if (declaredMatch !== null) {
    return declaredMatch;
  }
  const text = `${status.spoiler_text || ''} ${stripHtmlLight(status.content)}`;
  return matchesScriptOrTextHeuristic(text, target);
}

export function matchesStrictContentLanguage(post: UnifiedMuralPost, langFilter: string): boolean {
  if (!langFilter || langFilter === 'all') return true;
  const target = normalizeLangCode(langFilter);

  if (post.source === 'peertube' && post.video) {
    return matchesStrictVideoLanguage(post.video, target);
  }

  const declaredMatch = matchesDeclaredLanguageStrict(
    post.displayStatus.language || post.status.language,
    target
  );
  if (declaredMatch !== null) {
    return declaredMatch;
  }

  const text = [
    post.articleTitle || '',
    post.articleExcerpt || '',
    post.displayStatus.spoiler_text || '',
    stripHtmlLight(post.displayStatus.content),
  ]
    .filter(Boolean)
    .join(' ');

  return matchesScriptOrTextHeuristic(text, target);
}
