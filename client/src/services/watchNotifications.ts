export interface WatchNotificationRules {
  enabled: boolean;
  mode: 'custom' | 'mentions_only' | 'all';
  allowDirectMessages: boolean;
  allowGroupChats: boolean;
  mentionsAlwaysNotify: boolean;
  ignoreSelf: boolean;
  vibrate: boolean;
  quietHoursEnabled: boolean;
  quietStartHour: number;
  quietEndHour: number;
  allowedUserIds: string[];
  mutedUserIds: string[];
  allowedGuildIds: string[];
  allowedRoomIds: string[];
  pairedDeviceName?: string;
  updatedAt?: number;
}

export interface WatchCatalog {
  guilds: Array<{ id: string; discordGuildId?: string | null; name: string; iconUrl?: string | null }>;
  groupChats: Array<{ id: string; name: string; isGroupChat: boolean }>;
  dms: Array<{ id: string; name: string; isDirect: boolean }>;
  users: Array<{ userId: string; displayName: string; avatarUrl?: string | null }>;
}

export interface WatchNotificationItem {
  id: string;
  roomId: string;
  roomName: string;
  guildId?: string | null;
  guildName?: string | null;
  isDirect: boolean;
  isGroupChat: boolean;
  senderId: string;
  senderName: string;
  body: string;
  timestamp: number;
  matchedReason: string;
}

class WatchNotificationsService {
  public async getRulesAndCatalog(): Promise<{
    rules: WatchNotificationRules;
    catalog: WatchCatalog;
  } | null> {
    try {
      const res = await fetch('/api/watch/rules', { method: 'GET' });
      if (!res.ok) return null;
      const data = (await res.json()) as {
        ok?: boolean;
        rules?: WatchNotificationRules;
        catalog?: WatchCatalog;
      };
      if (!data.ok || !data.rules || !data.catalog) return null;
      return { rules: data.rules, catalog: data.catalog };
    } catch {
      return null;
    }
  }

  public async saveRules(
    rules: Partial<WatchNotificationRules>
  ): Promise<WatchNotificationRules | null> {
    try {
      const res = await fetch('/api/watch/rules', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(rules),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { ok?: boolean; rules?: WatchNotificationRules };
      return data.ok && data.rules ? data.rules : null;
    } catch {
      return null;
    }
  }

  public async sendTestAlert(message?: string): Promise<boolean> {
    try {
      const res = await fetch('/api/watch/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  public getServerUrlHint(): string {
    if (typeof window !== 'undefined' && window.location?.origin?.startsWith('http')) {
      return window.location.origin;
    }
    return 'https://chat.protutech.vip';
  }
}

export const watchNotificationsService = new WatchNotificationsService();
