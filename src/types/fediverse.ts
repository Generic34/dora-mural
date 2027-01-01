export type FediverseProvider = 'mastodon' | 'pixelfed' | 'peertube' | 'writefreely' | 'lemmy';

export type FediverseTabId = 'chat' | 'conversa' | 'mundo' | 'perfil';

export type ThemePreference = 'light' | 'dark' | 'system';

export interface MastodonProfileField {
  name: string;
  value: string;
  verified_at?: string | null;
}

export interface MastodonAccount {
  id: string;
  username: string;
  acct: string;
  display_name: string;
  avatar: string;
  avatar_static?: string;
  header?: string;
  note: string;
  url: string;
  followers_count: number;
  following_count: number;
  statuses_count: number;
  bot?: boolean;
  locked?: boolean;
  fields?: MastodonProfileField[];
  source?: {
    note?: string;
    fields?: MastodonProfileField[];
  };
}

export interface MastodonMediaAttachment {
  id: string;
  type: 'image' | 'video' | 'gifv' | 'audio' | 'unknown';
  url: string;
  preview_url?: string;
  description?: string | null;
}

export interface MastodonPreviewCard {
  url: string;
  title: string;
  description?: string;
  type?: 'link' | 'photo' | 'video' | 'rich';
  provider_name?: string;
  image?: string | null;
}

export interface MastodonStatus {
  id: string;
  uri: string;
  url?: string | null;
  created_at: string;
  content: string;
  visibility: 'public' | 'unlisted' | 'private' | 'direct';
  language?: string | null;
  sensitive?: boolean;
  spoiler_text?: string;
  replies_count: number;
  reblogs_count: number;
  favourites_count: number;
  favourited?: boolean;
  reblogged?: boolean;
  bookmarked?: boolean;
  in_reply_to_id?: string | null;
  in_reply_to_account_id?: string | null;
  account: MastodonAccount;
  media_attachments: MastodonMediaAttachment[];
  card?: MastodonPreviewCard | null;
  reblog?: MastodonStatus | null;
  mentions?: Array<{ id: string; username: string; acct: string; url: string }>;
  tags?: Array<{ name: string; url: string }>;
}

export interface MastodonConversation {
  id: string;
  unread: boolean;
  accounts: MastodonAccount[];
  last_status: MastodonStatus | null;
}

export type MastodonNotificationType =
  | 'mention'
  | 'status'
  | 'reblog'
  | 'follow'
  | 'follow_request'
  | 'favourite'
  | 'poll'
  | 'update'
  | 'admin.sign_up'
  | 'admin.report'
  | 'severed_relationships'
  | 'moderation_warning';

export interface MastodonNotification {
  id: string;
  type: MastodonNotificationType | string;
  created_at: string;
  account: MastodonAccount;
  status?: MastodonStatus | null;
}

export interface MastodonRelationship {
  id: string;
  following: boolean;
  followed_by: boolean;
  requested: boolean;
  blocking: boolean;
  muting: boolean;
}

export interface MastodonTag {
  name: string;
  url: string;
  history?: Array<{ day: string; uses: string; accounts: string }>;
}

export interface MastodonSearchResult {
  accounts: MastodonAccount[];
  statuses: MastodonStatus[];
  hashtags: MastodonTag[];
}

export interface PeerTubeChannelRef {
  id: number;
  name: string;
  displayName: string;
}

export interface PeerTubeAccount {
  id: string;
  username: string;
  displayName: string;
  host: string;
  avatar: string;
  url: string;
}

export interface PeerTubeVideo {
  id: number;
  uuid: string;
  shortUUID?: string;
  name: string;
  description?: string | null;
  duration: number;
  views: number;
  likes: number;
  dislikes?: number;
  publishedAt: string;
  thumbnailPath?: string;
  previewPath?: string;
  thumbnailUrl?: string;
  previewUrl?: string;
  embedPath?: string;
  url?: string;
  aspectRatio?: number | null;
  language?: { id: string | null; label?: string } | null;
  category?: { id: number | null; label: string };
  privacy?: { id: number; label: string };
  tags?: string[];
  isLocal?: boolean;
  isLive?: boolean;
  nsfw?: boolean;
  instanceOrigin: string;
  channel: {
    id: number;
    name: string;
    displayName: string;
    host: string;
    url?: string;
    avatar?: { path: string } | null;
    avatars?: Array<{ path: string }>;
  };
  account?: {
    id: number;
    name: string;
    displayName: string;
    host: string;
  };
  files?: Array<{
    fileUrl?: string;
    fileDownloadUrl?: string;
    width?: number;
    height?: number;
    resolution?: { id: number; label: string };
  }>;
  streamingPlaylists?: Array<{
    playlistUrl?: string;
    files?: Array<{
      fileUrl?: string;
      width?: number;
      height?: number;
      resolution?: { id: number; label: string };
    }>;
  }>;
}

export interface PeerTubeSubscription {
  id: number;
  name: string;
  displayName: string;
  host: string;
  url?: string;
  followersCount?: number;
  avatars?: Array<{ path: string }>;
  avatar?: { path: string } | null;
}

export interface PeerTubeFollower {
  id?: number;
  follower: {
    name: string;
    displayName?: string;
    host: string;
    url?: string;
    description?: string | null;
    avatars?: Array<{ path: string }>;
    avatar?: { path: string } | null;
  };
  createdAt?: string;
}

export interface PeerTubeComment {
  id: number;
  text: string;
  createdAt: string;
  threadId?: number;
  inReplyToCommentId?: number | null;
  totalReplies?: number;
  isDeleted?: boolean;
  children?: PeerTubeComment[];
  account?: {
    name: string;
    displayName: string;
    host: string;
    avatars?: Array<{ path: string }>;
  };
}

export interface WriteFreelyCollection {
  alias: string;
  title: string;
  url?: string;
}

export interface WriteFreelyAccount {
  username: string;
  displayName: string;
  host: string;
  url: string;
}

export interface WriteFreelyArticle {
  id: string;
  slug?: string;
  title: string;
  body: string;
  created: string;
  collection?: string;
  url?: string;
  authorName: string;
  authorHandle: string;
  instanceOrigin: string;
}

export interface MastodonSession {
  instanceOrigin: string;
  accessToken: string;
  account: MastodonAccount;
  connectedAt: number;
}

export interface PixelfedSession {
  instanceOrigin: string;
  accessToken: string;
  account: MastodonAccount;
  connectedAt: number;
}

export interface PeerTubeSession {
  instanceOrigin: string;
  accessToken: string;
  refreshToken?: string;
  channels?: PeerTubeChannelRef[];
  account: PeerTubeAccount;
  connectedAt: number;
}

export interface WriteFreelySession {
  instanceOrigin: string;
  accessToken: string;
  account: WriteFreelyAccount;
  collections: WriteFreelyCollection[];
  connectedAt: number;
}

export interface LemmyAccount {
  id: string;
  username: string;
  displayName: string;
  host: string;
  avatar: string;
  url: string;
}

export interface LemmySession {
  instanceOrigin: string;
  accessToken: string;
  account: LemmyAccount;
  connectedAt: number;
}

export interface LemmyCommunity {
  id: number;
  name: string;
  title: string;
  description?: string;
  icon?: string;
  actor_id?: string;
  subscribers?: number;
}

export interface LemmyPostView {
  instanceOrigin: string;
  post: {
    id: number;
    name: string;
    url?: string;
    body?: string;
    thumbnail_url?: string;
    embed_title?: string;
    embed_description?: string;
    published: string;
    ap_id?: string;
    language_id?: number;
    featured_community?: boolean;
    featured_local?: boolean;
    nsfw?: boolean;
  };
  creator: {
    id: number;
    name: string;
    display_name?: string;
    avatar?: string;
    actor_id?: string;
  };
  community: {
    id: number;
    name: string;
    title: string;
    icon?: string;
    actor_id?: string;
  };
  counts: {
    score: number;
    upvotes: number;
    downvotes: number;
    comments: number;
  };
  my_vote?: number;
  subscribed?: 'Subscribed' | 'NotSubscribed' | 'Pending';
}

export interface LemmyCommentView {
  comment: {
    id: number;
    content: string;
    post_id: number;
    path: string;
    published: string;
    deleted?: boolean;
    removed?: boolean;
  };
  creator: {
    id: number;
    name: string;
    display_name?: string;
    avatar?: string;
    actor_id?: string;
  };
  counts: {
    score: number;
    upvotes: number;
    downvotes: number;
    child_count: number;
  };
  my_vote?: number;
}

export interface FediverseSessions {
  mastodon: MastodonSession | null;
  pixelfed: PixelfedSession | null;
  peertube: PeerTubeSession | null;
  writefreely: WriteFreelySession | null;
  lemmy: LemmySession | null;
}

export type UnifiedPostKind = 'note' | 'article' | 'photo' | 'video';

export interface UnifiedMuralPost {
  dedupeKey: string;
  kind: UnifiedPostKind;
  source: 'mastodon' | 'pixelfed' | 'writefreely' | 'peertube';
  instanceOrigin: string;
  status: MastodonStatus;
  displayStatus: MastodonStatus;
  rebloggedBy?: MastodonAccount | null;
  createdAtMs: number;
  hasPhoto: boolean;
  articleTitle?: string;
  articleExcerpt?: string;
  articleFullBody?: string;
  articleUrl?: string;
  video?: PeerTubeVideo;
  parentStatus?: MastodonStatus | null;
  ancestorStatuses?: MastodonStatus[];
  isLangFallback?: boolean;
}

export type FediverseOverlayRoute =
  | null
  | {
      type: 'chat-room';
      conversationId?: string;
      recipientAccounts: MastodonAccount[];
      lastStatus: MastodonStatus | null;
    }
  | { type: 'mural' }
  | { type: 'profile' }
  | { type: 'notifications' }
  | { type: 'videos'; initialVideo?: PeerTubeVideo; initialTab?: 'home' | 'upload' | 'shorts' | 'channel' }
  | { type: 'forums'; initialCommunity?: string }
  | { type: 'search'; initialQuery?: string }
  | { type: 'account-profile'; account: MastodonAccount; source?: 'mastodon' | 'pixelfed' }
  | { type: 'post-detail'; status: MastodonStatus; remoteOrigin?: string; source?: 'mastodon' | 'pixelfed' }
  | { type: 'guide-terms'; sectionId?: string }
  | { type: 'settings' }
  | { type: 'messenger-settings' }
  | { type: 'weather-forecast' }
  | { type: 'services-hub' }
  | {
      type: 'service-miniapp';
      serviceId:
        | 'mapas'
        | 'saude'
        | 'emergencia'
        | 'alimentacao'
        | 'turismo'
        | 'transporte'
        | 'bancos'
        | 'servicos-publicos'
        | 'clima'
        | 'cambio'
        | 'feriados'
        | 'utilidades-rua';
      initialRouteDestination?: {
        name: string;
        lat: number;
        lng: number;
        address?: string;
      };
    }
  | { type: 'connect-account'; provider: FediverseProvider };
