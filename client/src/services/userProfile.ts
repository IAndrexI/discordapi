import { matrix } from './matrix';
import type {
  DiscordBadgeItem,
  DiscordDisplayNameStyle,
  DiscordGuildTag,
  DiscordProfileEffectMeta,
} from '../types';

export function normalizeDiscordAssetUrl(url?: string): string | undefined {
  if (!url || typeof url !== 'string') return undefined;
  const trimmed = url.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('/api/discord/media?')) {
    const qIdx = trimmed.indexOf('url=');
    if (qIdx >= 0) {
      try {
        const raw = trimmed.slice(qIdx + 4).split('&')[0];
        const decoded = decodeURIComponent(raw);
        if (
          decoded.startsWith('https://cdn.discordapp.com/') ||
          decoded.startsWith('https://media.discordapp.net/')
        ) {
          return decoded;
        }
      } catch {
        return trimmed;
      }
    }
  }
  return trimmed;
}

export interface ProfileBoardWidget {
  id: string;
  gameName: string;
  subtitle?: string;
  imageUrl?: string;
  stats: Array<{ label: string; value: string }>;
}

const BOARD_WIDGETS_KEY = 'protutech_profile_widgets_v1';

export const SUGGESTED_BOARD_GAMES: Array<Omit<ProfileBoardWidget, 'id'>> = [
  {
    gameName: 'Arknights: Endfield',
    subtitle: 'Server: -',
    stats: [
      { label: 'Authority Level', value: '—' },
      { label: 'Operators', value: '—' },
      { label: 'Path of Glory', value: '—' },
    ],
  },
  {
    gameName: 'Where Winds Meet',
    subtitle: 'Jianghu Explorer',
    stats: [
      { label: 'Martial Mastery', value: '—' },
      { label: 'Regions', value: '—' },
    ],
  },
  {
    gameName: 'Counter-Strike 2',
    subtitle: 'Premier / Competitive',
    stats: [
      { label: 'Premier Rating', value: '—' },
      { label: 'Hours Played', value: '—' },
    ],
  },
  {
    gameName: 'HELLDIVERS 2',
    subtitle: 'Galactic War',
    stats: [
      { label: 'Rank', value: '—' },
      { label: 'Missions', value: '—' },
    ],
  },
];

export function getBoardWidgets(): ProfileBoardWidget[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(BOARD_WIDGETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveBoardWidgets(widgets: ProfileBoardWidget[]): ProfileBoardWidget[] {
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(BOARD_WIDGETS_KEY, JSON.stringify(widgets));
    } catch {
      // ignore
    }
  }
  return widgets;
}

export function addBoardWidget(widget: Omit<ProfileBoardWidget, 'id'>): ProfileBoardWidget[] {
  const current = getBoardWidgets();
  const next: ProfileBoardWidget[] = [
    ...current,
    { ...widget, id: `w_${Date.now()}_${Math.random().toString(36).slice(2, 6)}` },
  ];
  return saveBoardWidgets(next);
}

export function removeBoardWidget(id: string): ProfileBoardWidget[] {
  return saveBoardWidgets(getBoardWidgets().filter(w => w.id !== id));
}

export type AvatarDecorationId =
  | 'none'
  | 'cyber_ring'
  | 'neon_pulse'
  | 'plasma_aura'
  | 'discord_crown';

export type NameplateId =
  | 'none'
  | 'aurora'
  | 'sakura'
  | 'cyber_grid'
  | 'sunset_glow'
  | 'midnight_stars'
  | 'emerald_wave';

export type ProfileEffectId =
  | 'none'
  | 'sparkle_rain'
  | 'cyber_scan'
  | 'neon_embers'
  | 'aurora_veil';

export const NAMEPLATE_PRESETS: Array<{ id: NameplateId; name: string; gradient: string }> = [
  { id: 'none', name: 'None', gradient: 'transparent' },
  { id: 'aurora', name: 'Aurora Borealis', gradient: 'linear-gradient(90deg, rgba(16,185,129,0.28), rgba(56,189,248,0.28), rgba(139,92,246,0.28))' },
  { id: 'sakura', name: 'Sakura Blossom', gradient: 'linear-gradient(90deg, rgba(244,114,182,0.28), rgba(251,113,133,0.25), rgba(192,132,252,0.25))' },
  { id: 'cyber_grid', name: 'Cyberpunk Neon', gradient: 'linear-gradient(90deg, rgba(0,242,254,0.25), rgba(88,101,242,0.30), rgba(236,72,153,0.25))' },
  { id: 'sunset_glow', name: 'Sunset Horizon', gradient: 'linear-gradient(90deg, rgba(249,115,22,0.28), rgba(236,72,153,0.26), rgba(168,85,247,0.26))' },
  { id: 'midnight_stars', name: 'Midnight Galaxy', gradient: 'linear-gradient(90deg, rgba(30,41,59,0.65), rgba(88,101,242,0.32), rgba(15,23,42,0.65))' },
  { id: 'emerald_wave', name: 'Emerald Pulse', gradient: 'linear-gradient(90deg, rgba(5,150,105,0.28), rgba(16,185,129,0.24), rgba(6,182,212,0.24))' },
];

export const PROFILE_EFFECTS: Array<{ id: ProfileEffectId; name: string; accent: string }> = [
  { id: 'none', name: 'None', accent: 'transparent' },
  { id: 'sparkle_rain', name: 'Sparkle Rain', accent: '#facc15' },
  { id: 'cyber_scan', name: 'Cyber Scanline', accent: '#00f2fe' },
  { id: 'neon_embers', name: 'Neon Embers', accent: '#f43f5e' },
  { id: 'aurora_veil', name: 'Aurora Veil', accent: '#34d399' },
];

export interface SocialConnection {
  id: string;
  platform: string;
  username: string;
  url: string;
  showOnProfile: boolean;
  verified?: boolean;
  syncedFromDiscord?: boolean;
}

export const SOCIAL_PLATFORMS: Array<{
  id: string;
  name: string;
  color: string;
  buildUrl: (u: string) => string;
}> = [
  { id: 'paypal', name: 'PayPal', color: '#0070ba', buildUrl: u => `https://paypal.me/${u}` },
  { id: 'reddit', name: 'Reddit', color: '#ff4500', buildUrl: u => `https://reddit.com/u/${u}` },
  { id: 'youtube', name: 'YouTube', color: '#ff0000', buildUrl: u => `https://youtube.com/@${u}` },
  { id: 'twitch', name: 'Twitch', color: '#9146ff', buildUrl: u => `https://twitch.tv/${u}` },
  { id: 'steam', name: 'Steam', color: '#1b2838', buildUrl: u => `https://steamcommunity.com/id/${u}` },
  { id: 'playstation', name: 'PlayStation', color: '#003791', buildUrl: u => `https://psnprofiles.com/${u}` },
  { id: 'xbox', name: 'Xbox', color: '#107c10', buildUrl: u => `https://account.xbox.com/profile?gamertag=${encodeURIComponent(u)}` },
  { id: 'spotify', name: 'Spotify', color: '#1db954', buildUrl: u => `https://open.spotify.com/user/${u}` },
  { id: 'tiktok', name: 'TikTok', color: '#ff0050', buildUrl: u => `https://tiktok.com/@${u}` },
  { id: 'instagram', name: 'Instagram', color: '#e1306c', buildUrl: u => `https://instagram.com/${u}` },
  { id: 'x', name: 'X (Twitter)', color: '#1da1f2', buildUrl: u => `https://x.com/${u}` },
  { id: 'github', name: 'GitHub', color: '#333333', buildUrl: u => `https://github.com/${u}` },
  { id: 'epicgames', name: 'Epic Games', color: '#2f2d2e', buildUrl: u => `https://store.epicgames.com/u/${u}` },
  { id: 'roblox', name: 'Roblox', color: '#00a2ff', buildUrl: u => `https://www.roblox.com/search/users?keyword=${encodeURIComponent(u)}` },
  { id: 'battlenet', name: 'Battle.net', color: '#00aeff', buildUrl: () => 'https://account.battle.net' },
  { id: 'riotgames', name: 'Riot Games', color: '#d32936', buildUrl: () => 'https://account.riotgames.com' },
  { id: 'crunchyroll', name: 'Crunchyroll', color: '#f47521', buildUrl: () => 'https://www.crunchyroll.com' },
  { id: 'soundcloud', name: 'SoundCloud', color: '#ff5500', buildUrl: u => `https://soundcloud.com/${u}` },
  { id: 'amazon-music', name: 'Amazon Music', color: '#25d1da', buildUrl: () => 'https://music.amazon.com' },
  { id: 'bluesky', name: 'Bluesky', color: '#0085ff', buildUrl: u => `https://bsky.app/profile/${u}` },
  { id: 'bungie', name: 'Bungie', color: '#1a2b3c', buildUrl: () => 'https://www.bungie.net' },
  { id: 'domain', name: 'Website', color: '#5865f2', buildUrl: u => (/^https?:\/\//i.test(u) ? u : `https://${u}`) },
  { id: 'ebay', name: 'eBay', color: '#e53238', buildUrl: u => `https://www.ebay.com/usr/${encodeURIComponent(u)}` },
  { id: 'facebook', name: 'Facebook', color: '#1877f2', buildUrl: () => 'https://www.facebook.com' },
  { id: 'skype', name: 'Skype', color: '#00aff0', buildUrl: () => '' },
  { id: 'twitter', name: 'X (Twitter)', color: '#1da1f2', buildUrl: u => `https://x.com/${u}` },
];

export function getSocialPlatformMeta(platform: string) {
  const key = platform.toLowerCase();
  return (
    SOCIAL_PLATFORMS.find(p => p.id === key) || {
      id: key,
      name: platform,
      color: '#5865f2',
      buildUrl: () => '',
    }
  );
}

export function buildSocialConnectionUrl(platform: string, username: string): string {
  const plat = getSocialPlatformMeta(platform);
  try {
    return plat.buildUrl(username) || '';
  } catch {
    return '';
  }
}

export interface UserProfileCustomizations {
  displayName: string;
  username: string;
  pronouns: string;
  bio: string;
  customStatus: string;
  customStatusEmoji: string;
  presence: 'online' | 'idle' | 'dnd' | 'offline';
  avatarUrl: string;
  bannerColor: string;
  bannerUrl: string;
  accentColor: string;
  themeColors?: [string, string];
  avatarDecoration: AvatarDecorationId;
  avatarDecorationUrl?: string;
  nameplate?: NameplateId;
  nameplateUrl?: string;
  nameplateVideoUrl?: string;
  displayNameStyle?: DiscordDisplayNameStyle;
  profileEffectMeta?: DiscordProfileEffectMeta;
  profileEffect?: ProfileEffectId;
  nitroEnabled?: boolean;
  badges: string[];
  badgeItems?: DiscordBadgeItem[];
  guildTag?: DiscordGuildTag;
  discordId?: string;
  createdAt?: number | null;
  autoMirrorDiscordProfile?: boolean;
  mirroredFromDiscordAt?: number | null;
  connections?: SocialConnection[];
}

export const AVATAR_DECORATIONS: Array<{
  id: AvatarDecorationId;
  name: string;
  cssClass: string;
  previewColor: string;
}> = [
  {
    id: 'none',
    name: 'None',
    cssClass: '',
    previewColor: '#64748b',
  },
  {
    id: 'cyber_ring',
    name: 'Cyber Ring',
    cssClass: 'ring-2 ring-cyan-400 shadow-[0_0_12px_rgba(0,242,254,0.7)]',
    previewColor: '#00f2fe',
  },
  {
    id: 'neon_pulse',
    name: 'Neon Pulse',
    cssClass: 'ring-2 ring-fuchsia-400 shadow-[0_0_14px_rgba(232,121,249,0.75)] animate-pulse',
    previewColor: '#e879f9',
  },
  {
    id: 'plasma_aura',
    name: 'Plasma Aura',
    cssClass: 'ring-2 ring-indigo-400 shadow-[0_0_16px_rgba(129,140,248,0.8)]',
    previewColor: '#818cf8',
  },
  {
    id: 'discord_crown',
    name: 'Discord Crown',
    cssClass: 'ring-2 ring-amber-400 shadow-[0_0_14px_rgba(251,191,36,0.8)]',
    previewColor: '#fbbf24',
  },
];

const STORAGE_KEY = 'protutech_user_profile_v1';

const VALID_PRESENCES: ReadonlyArray<UserProfileCustomizations['presence']> = [
  'online',
  'idle',
  'dnd',
  'offline',
];

function createDefaultProfile(): UserProfileCustomizations {
  let savedPresence: UserProfileCustomizations['presence'] = 'online';
  let savedStatus = '';
  let defaultUsername = '';

  try {
    const rawPresence = matrix.getSavedPresence?.() ?? localStorage.getItem('protutech_user_presence');
    if (rawPresence && VALID_PRESENCES.includes(rawPresence as UserProfileCustomizations['presence'])) {
      savedPresence = rawPresence as UserProfileCustomizations['presence'];
    }
    savedStatus = matrix.getSavedStatusMsg?.() ?? localStorage.getItem('protutech_user_status_msg') ?? '';
    if (savedStatus === 'Self-Hosted Hybrid Active' || /^⚡/.test(savedStatus)) {
      savedStatus = '';
    }
    const userId = matrix.getUserId?.();
    if (userId) {
      defaultUsername = userId.split(':')[0].replace(/^@/, '');
    }
  } catch {
    // Ignore storage access errors in restricted environments
  }

  return {
    displayName: '',
    username: defaultUsername,
    pronouns: '',
    bio: '',
    customStatus: savedStatus,
    customStatusEmoji: '',
    presence: savedPresence,
    avatarUrl: '',
    bannerColor: '#0e7490',
    bannerUrl: '',
    accentColor: '#00f2fe',
    avatarDecoration: 'none',
    nameplate: 'aurora',
    profileEffect: 'none',
    nitroEnabled: true,
    badges: ['Protutech Member', 'Low-Latency Voice', 'Nitro'],
    badgeItems: [],
    autoMirrorDiscordProfile: true,
    mirroredFromDiscordAt: null,
    connections: [],
  };
}

class UserProfileService {
  private profile: UserProfileCustomizations;
  private listeners: Set<(profile: UserProfileCustomizations) => void> = new Set();
  private mirrorInFlight: Promise<boolean> | null = null;

  constructor() {
    this.profile = this.loadProfile();
  }

  private loadProfile(): UserProfileCustomizations {
    const defaults = createDefaultProfile();
    if (typeof localStorage === 'undefined') return defaults;

    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<UserProfileCustomizations>;
        const decorationValid = AVATAR_DECORATIONS.some(d => d.id === parsed.avatarDecoration);
        const presenceValid = parsed.presence && VALID_PRESENCES.includes(parsed.presence);

        return {
          ...defaults,
          ...parsed,
          avatarDecorationUrl: normalizeDiscordAssetUrl(parsed.avatarDecorationUrl),
          nameplateUrl: normalizeDiscordAssetUrl(parsed.nameplateUrl),
          nameplateVideoUrl: normalizeDiscordAssetUrl(parsed.nameplateVideoUrl),
          guildTag: parsed.guildTag
            ? { ...parsed.guildTag, badgeUrl: normalizeDiscordAssetUrl(parsed.guildTag.badgeUrl) }
            : undefined,
          badgeItems: Array.isArray(parsed.badgeItems)
            ? parsed.badgeItems.map(b => ({ ...b, iconUrl: normalizeDiscordAssetUrl(b.iconUrl) }))
            : [],
          presence: presenceValid ? parsed.presence! : defaults.presence,
          avatarDecoration: decorationValid ? parsed.avatarDecoration! : defaults.avatarDecoration,
          badges: Array.isArray(parsed.badges) ? parsed.badges : defaults.badges,
        };
      }
    } catch (err) {
      console.warn('[UserProfile] Failed to parse saved profile:', err);
    }

    return defaults;
  }

  private saveProfile() {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.profile));
      localStorage.setItem('protutech_user_presence', this.profile.presence);
      localStorage.setItem('protutech_user_status_msg', this.getFormattedStatusText());
    } catch (err) {
      console.warn('[UserProfile] Failed to persist profile:', err);
    }
  }

  private getFormattedStatusText(): string {
    const text = this.profile.customStatus.trim();
    if (!text) return '';
    const emoji = this.profile.customStatusEmoji.trim();
    return emoji ? `${emoji} ${text}` : text;
  }

  public getProfile(): UserProfileCustomizations {
    return {
      ...this.profile,
      badges: [...this.profile.badges],
    };
  }

  public getDecorationClass(id?: AvatarDecorationId): string {
    const targetId = id ?? this.profile.avatarDecoration;
    const found = AVATAR_DECORATIONS.find(d => d.id === targetId);
    return found?.cssClass || '';
  }

  public updateProfile(partial: Partial<UserProfileCustomizations>): UserProfileCustomizations {
    const prev = this.profile;
    this.profile = {
      ...prev,
      ...partial,
      badges: Array.isArray(partial.badges) ? [...partial.badges] : [...prev.badges],
    };

    this.saveProfile();

    const presenceChanged = partial.presence !== undefined && partial.presence !== prev.presence;
    const statusChanged =
      (partial.customStatus !== undefined && partial.customStatus !== prev.customStatus) ||
      (partial.customStatusEmoji !== undefined && partial.customStatusEmoji !== prev.customStatusEmoji);

    if (presenceChanged || statusChanged) {
      const statusMsg = this.getFormattedStatusText();
      void Promise.resolve(matrix.setPresence(this.profile.presence, statusMsg || undefined)).catch(() => {
        // Ignore network errors when offline or in guest mode
      });
    }

    const displayNameChanged =
      partial.displayName !== undefined && partial.displayName !== prev.displayName;
    const avatarUrlChanged =
      partial.avatarUrl !== undefined && partial.avatarUrl !== prev.avatarUrl;

    if (displayNameChanged || avatarUrlChanged) {
      const matrixWithProfile = matrix as unknown as {
        updateUserProfile?: (displayName?: string, avatarUrl?: string) => Promise<boolean>;
      };
      if (typeof matrixWithProfile.updateUserProfile === 'function') {
        void Promise.resolve(
          matrixWithProfile.updateUserProfile(
            displayNameChanged ? this.profile.displayName : undefined,
            avatarUrlChanged ? this.profile.avatarUrl : undefined
          )
        ).catch(() => {
          // Ignore network errors when offline or in guest mode
        });
      }
    }

    const snapshot = this.getProfile();
    this.listeners.forEach(cb => cb(snapshot));
    return snapshot;
  }

  public subscribe(cb: (profile: UserProfileCustomizations) => void): () => void {
    this.listeners.add(cb);
    cb(this.getProfile());
    return () => {
      this.listeners.delete(cb);
    };
  }

  public addConnection(platform: string, username: string, customUrl?: string) {
    const clean = username.trim();
    if (!clean) return;
    const plat = SOCIAL_PLATFORMS.find(p => p.id === platform);
    const url = customUrl?.trim() || (plat ? plat.buildUrl(clean) : '');
    const current = this.profile.connections || [];
    const next: SocialConnection = {
      id: `conn_${platform}_${Date.now()}`,
      platform,
      username: clean,
      url,
      showOnProfile: true,
      verified: true,
    };
    this.updateProfile({ connections: [...current, next] });
  }

  public removeConnection(id: string) {
    const current = this.profile.connections || [];
    this.updateProfile({ connections: current.filter(c => c.id !== id) });
  }

  public toggleConnectionVisibility(id: string) {
    const current = this.profile.connections || [];
    this.updateProfile({
      connections: current.map(c => (c.id === id ? { ...c, showOnProfile: !c.showOnProfile } : c)),
    });
  }

  public async syncConnectionsFromDiscord(): Promise<number> {
    try {
      const res = await fetch('/api/discord/connections');
      if (!res.ok) return 0;
      const data = await res.json();
      if (!data.ok || !Array.isArray(data.connections)) return 0;
      const existing = (this.profile.connections || []).filter(c => !c.syncedFromDiscord);
      const merged = [...data.connections, ...existing];
      this.updateProfile({ connections: merged });
      return data.connections.length;
    } catch {
      return 0;
    }
  }

  public async mirrorFromDiscord(force = false): Promise<boolean> {
    if (!force && this.profile.autoMirrorDiscordProfile === false) {
      return false;
    }
    if (this.mirrorInFlight) {
      return this.mirrorInFlight;
    }
    this.mirrorInFlight = (async () => {
      try {
        const prof = await matrix.syncOwnProfileFromDiscord();
        if (!prof) return false;
        const syncedConns: SocialConnection[] = (prof.connectedAccounts || []).map(a => ({
          id: `dc_conn_${a.type}_${a.name}`,
          platform: a.type,
          username: a.name,
          url: buildSocialConnectionUrl(a.type, a.name),
          showOnProfile: true,
          verified: a.verified,
          syncedFromDiscord: true,
        }));
        const manualConns = (this.profile.connections || []).filter(c => !c.syncedFromDiscord);
        this.updateProfile({
          displayName: prof.globalName || prof.username || this.profile.displayName,
          username: prof.username || this.profile.username,
          avatarUrl: prof.avatarUrl || this.profile.avatarUrl,
          bannerUrl: prof.bannerUrl || '',
          bannerColor: prof.accentColor || prof.themeColors?.[0] || '#04214e',
          accentColor: prof.accentColor || prof.themeColors?.[0] || '#04214e',
          themeColors: prof.themeColors,
          avatarDecorationUrl: normalizeDiscordAssetUrl(prof.avatarDecorationUrl) || '',
          nameplateUrl: normalizeDiscordAssetUrl(prof.nameplateUrl) || '',
          nameplateVideoUrl: normalizeDiscordAssetUrl(prof.nameplateVideoUrl) || '',
          displayNameStyle: prof.displayNameStyle,
          profileEffectMeta: prof.profileEffect,
          nameplate: 'none',
          bio: prof.bio || '',
          pronouns: prof.pronouns || '',
          guildTag: prof.guildTag
            ? { ...prof.guildTag, badgeUrl: normalizeDiscordAssetUrl(prof.guildTag.badgeUrl) }
            : undefined,
          badges: prof.badges || [],
          badgeItems: (prof.badgeItems || []).map(b => ({
            ...b,
            iconUrl: normalizeDiscordAssetUrl(b.iconUrl),
          })),
          connections: [...syncedConns, ...manualConns],
          discordId: prof.id,
          createdAt: prof.createdAt ?? null,
          presence: prof.presence || this.profile.presence,
          autoMirrorDiscordProfile: true,
          mirroredFromDiscordAt: Date.now(),
        });
        return true;
      } catch {
        return false;
      } finally {
        this.mirrorInFlight = null;
      }
    })();
    return this.mirrorInFlight;
  }
}

export const userProfileService = new UserProfileService();
