export type PushNavigationTarget =
  | { kind: 'mural-notifications'; accountKey?: string; notificationId?: string };

interface CapacitorLocalNotificationItem {
  id: number;
  title: string;
  body: string;
  channelId?: string;
  extra?: {
    target?: PushNavigationTarget;
  };
  smallIcon?: string;
  schedule?: { at: Date };
}

interface CapacitorLocalNotificationsPlugin {
  checkPermissions?: () => Promise<{ display?: string }>;
  requestPermissions?: () => Promise<{ display?: string }>;
  createChannel?: (channel: {
    id: string;
    name: string;
    description?: string;
    importance?: number;
    visibility?: number;
    sound?: string;
    vibration?: boolean;
  }) => Promise<void>;
  schedule?: (options: { notifications: CapacitorLocalNotificationItem[] }) => Promise<unknown>;
  addListener?: (
    eventName: 'localNotificationActionPerformed',
    listenerFunc: (action: { notification?: { extra?: { target?: PushNavigationTarget } } }) => void
  ) => Promise<{ remove?: () => Promise<void> }> | { remove?: () => void };
}

const NOTIFIED_STORE_KEY = 'dora_push_notified_store_v1';
const MAX_STORED_IDS = 450;

interface NotifiedStore {
  ids: string[];
  seededAccounts: Record<string, number>;
}

const navigationListeners = new Set<(target: PushNavigationTarget) => void>();
let pendingNavigationTarget: PushNavigationTarget | null = null;
let nativeListenerBound = false;
let channelsCreated = false;
let permissionRequestInFlight: Promise<boolean> | null = null;

function getNativeLocalNotifications(): CapacitorLocalNotificationsPlugin | null {
  if (typeof window === 'undefined') return null;
  try {
    const win = window as unknown as {
      Capacitor?: {
        isNativePlatform?: () => boolean;
        Plugins?: {
          LocalNotifications?: CapacitorLocalNotificationsPlugin;
        };
      };
    };
    if (!win.Capacitor?.isNativePlatform?.()) return null;
    const plugin = win.Capacitor?.Plugins?.LocalNotifications;
    if (plugin && typeof plugin.schedule === 'function') {
      return plugin;
    }
  } catch {
    // Fallback to Web Notification API when native plugin is unavailable
  }
  return null;
}

function readNotifiedStore(): NotifiedStore {
  if (typeof window === 'undefined') {
    return { ids: [], seededAccounts: {} };
  }
  try {
    const raw = window.localStorage.getItem(NOTIFIED_STORE_KEY);
    if (!raw) return { ids: [], seededAccounts: {} };
    const parsed = JSON.parse(raw) as Partial<NotifiedStore>;
    return {
      ids: Array.isArray(parsed.ids) ? parsed.ids.filter((id): id is string => typeof id === 'string') : [],
      seededAccounts:
        parsed.seededAccounts && typeof parsed.seededAccounts === 'object' ? parsed.seededAccounts : {},
    };
  } catch {
    return { ids: [], seededAccounts: {} };
  }
}

function writeNotifiedStore(store: NotifiedStore): void {
  if (typeof window === 'undefined') return;
  try {
    const trimmed: NotifiedStore = {
      ids: store.ids.slice(-MAX_STORED_IDS),
      seededAccounts: store.seededAccounts,
    };
    window.localStorage.setItem(NOTIFIED_STORE_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota errors
  }
}

export function hasBeenNotified(dedupKey: string): boolean {
  if (!dedupKey) return true;
  const store = readNotifiedStore();
  return store.ids.includes(dedupKey);
}

export function markNotifiedIds(dedupKeys: string[]): void {
  if (!dedupKeys.length) return;
  const store = readNotifiedStore();
  const existing = new Set(store.ids);
  let changed = false;
  for (const key of dedupKeys) {
    if (key && !existing.has(key)) {
      store.ids.push(key);
      existing.add(key);
      changed = true;
    }
  }
  if (changed) {
    writeNotifiedStore(store);
  }
}

/**
 * Seeds existing social notification IDs for an account on first run so reopening
 * the app never spams old notifications. Returns true if this was the initial seed.
 */
export function seedSocialAccountNotifiedIds(accountKey: string, dedupKeys: string[]): boolean {
  const store = readNotifiedStore();
  const alreadySeeded = typeof store.seededAccounts[accountKey] === 'number';
  const existing = new Set(store.ids);
  for (const key of dedupKeys) {
    if (key && !existing.has(key)) {
      store.ids.push(key);
      existing.add(key);
    }
  }
  if (!alreadySeeded) {
    store.seededAccounts[accountKey] = Date.now();
    writeNotifiedStore(store);
    return true;
  }
  writeNotifiedStore(store);
  return false;
}

export function isSocialAccountSeeded(accountKey: string): boolean {
  const store = readNotifiedStore();
  return typeof store.seededAccounts[accountKey] === 'number';
}

function hashToPositiveInt32(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const positive = Math.abs(hash) % 2147483000;
  return positive > 0 ? positive : 1;
}

function emitNavigationTarget(target: PushNavigationTarget | undefined): void {
  if (!target) return;
  if (navigationListeners.size === 0) {
    pendingNavigationTarget = target;
    return;
  }
  navigationListeners.forEach((listener) => {
    try {
      listener(target);
    } catch {
      // Ignore individual subscriber errors
    }
  });
}

function bindNativeTapListenerIfAvailable(): void {
  if (nativeListenerBound) return;
  const plugin = getNativeLocalNotifications();
  if (!plugin?.addListener) return;
  nativeListenerBound = true;
  try {
    void plugin.addListener('localNotificationActionPerformed', (action) => {
      const target = action?.notification?.extra?.target;
      if (target) {
        emitNavigationTarget(target);
      }
    });
  } catch {
    nativeListenerBound = false;
  }
}

async function ensureNativeChannels(plugin: CapacitorLocalNotificationsPlugin): Promise<void> {
  if (channelsCreated || typeof plugin.createChannel !== 'function') return;
  channelsCreated = true;
  try {
    await plugin.createChannel({
      id: 'dora_chat',
      name: 'Mensagens',
      description: 'Novas mensagens recebidas no chat Matrix',
      importance: 4,
      visibility: 0,
      vibration: true,
    });
    await plugin.createChannel({
      id: 'dora_social',
      name: 'Mural e Redes',
      description: 'Curtidas, respostas, menções e novos seguidores',
      importance: 3,
      visibility: 1,
      vibration: true,
    });
  } catch {
    // Channel creation is optional on older/non-Android runtimes
  }
}

export async function ensureNotificationPermission(): Promise<boolean> {
  bindNativeTapListenerIfAvailable();

  const nativePlugin = getNativeLocalNotifications();
  if (nativePlugin) {
    if (permissionRequestInFlight) return permissionRequestInFlight;
    permissionRequestInFlight = (async () => {
      try {
        await ensureNativeChannels(nativePlugin);
        const current = await nativePlugin.checkPermissions?.();
        if (current?.display === 'granted') return true;
        if (current?.display === 'denied') return false;
        const requested = await nativePlugin.requestPermissions?.();
        return requested?.display === 'granted';
      } catch {
        return false;
      } finally {
        permissionRequestInFlight = null;
      }
    })();
    return permissionRequestInFlight;
  }

  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return false;
  }

  if (Notification.permission === 'granted') return true;
  if (Notification.permission === 'denied') return false;

  if (permissionRequestInFlight) return permissionRequestInFlight;
  permissionRequestInFlight = (async () => {
    try {
      const result = await Notification.requestPermission();
      return result === 'granted';
    } catch {
      return false;
    } finally {
      permissionRequestInFlight = null;
    }
  })();
  return permissionRequestInFlight;
}

export function hasNotificationPermissionSync(): boolean {
  if (getNativeLocalNotifications()) {
    return true;
  }
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return false;
  }
  return Notification.permission === 'granted';
}

export function subscribeNotificationNavigation(
  listener: (target: PushNavigationTarget) => void
): () => void {
  bindNativeTapListenerIfAvailable();
  navigationListeners.add(listener);

  if (pendingNavigationTarget) {
    const queued = pendingNavigationTarget;
    pendingNavigationTarget = null;
    setTimeout(() => {
      if (navigationListeners.has(listener)) {
        try {
          listener(queued);
        } catch {
          // Ignore callback failure
        }
      }
    }, 0);
  }

  return () => {
    navigationListeners.delete(listener);
  };
}

async function dispatchSystemNotification(params: {
  dedupKey: string;
  title: string;
  body: string;
  channelId: 'dora_chat' | 'dora_social';
  tag: string;
  target: PushNavigationTarget;
}): Promise<boolean> {
  if (typeof window === 'undefined') return false;

  const cleanTitle = params.title.trim().slice(0, 80) || 'Dora Social';
  const cleanBody = params.body.trim().slice(0, 160) || 'Nova notificação';

  const nativePlugin = getNativeLocalNotifications();
  if (nativePlugin) {
    try {
      bindNativeTapListenerIfAvailable();
      const status = await nativePlugin.checkPermissions?.();
      if (status?.display !== 'granted') {
        return false;
      }
      await ensureNativeChannels(nativePlugin);
      await nativePlugin.schedule?.({
        notifications: [
          {
            id: hashToPositiveInt32(params.dedupKey),
            title: cleanTitle,
            body: cleanBody,
            channelId: params.channelId,
            extra: {
              target: params.target,
            },
          },
        ],
      });
      return true;
    } catch {
      return false;
    }
  }

  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') {
    return false;
  }

  try {
    const notification = new Notification(cleanTitle, {
      body: cleanBody,
      tag: params.tag,
      silent: false,
    });
    notification.onclick = () => {
      try {
        window.focus();
      } catch {
        // Ignore focus errors in sandboxed iframes
      }
      try {
        notification.close();
      } catch {
        // Ignore close errors
      }
      emitNavigationTarget(params.target);
    };
    return true;
  } catch {
    // Some mobile WebViews require ServiceWorkerRegistration.showNotification
    try {
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg && typeof reg.showNotification === 'function') {
          await reg.showNotification(cleanTitle, {
            body: cleanBody,
            tag: params.tag,
            data: { target: params.target },
          });
          return true;
        }
      }
    } catch {
      // Ignore SW fallback failure
    }
    return false;
  }
}

export async function notifySocialInteraction(params: {
  id: string;
  accountKey: string;
  title: string;
  body: string;
}): Promise<boolean> {
  if (!params.id || !params.accountKey) return false;
  const dedupKey = `social:${params.accountKey}:${params.id}`;
  if (hasBeenNotified(dedupKey)) return false;
  markNotifiedIds([dedupKey]);

  return dispatchSystemNotification({
    dedupKey,
    title: params.title,
    body: params.body,
    channelId: 'dora_social',
    tag: `dora-social-${params.accountKey}-${params.id}`,
    target: {
      kind: 'mural-notifications',
      accountKey: params.accountKey,
      notificationId: params.id,
    },
  });
}
