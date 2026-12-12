import React, { useEffect, useState } from 'react';
import {
  Calendar,
  Clock,
  Gamepad2,
  Send,
  Shield,
  X,
  Sparkles,
  Crown,
  Edit3,
  Globe,
  ExternalLink,
  Flame,
  CheckCircle2,
} from 'lucide-react';
import type { MatrixUser } from '../types';
import { DiscordGuildTagBadge, DiscordRichText } from './DiscordMessageFormat';
import {
  steamService,
  POPULAR_STEAM_GAMES,
  GAME_LAUNCHERS,
  type GameLauncherId,
} from '../services/steam';
import { matrix } from '../services/matrix';
import { proxmoxRpc, type ProxmoxRpcSnapshot } from '../services/proxmoxRpc';
import {
  userProfileService,
  getSocialPlatformMeta,
  buildSocialConnectionUrl,
  type UserProfileCustomizations,
} from '../services/userProfile';
import { activityTracker } from '../services/activityTracker';

export interface UserProfileModalProps {
  user: MatrixUser | null;
  onClose: () => void;
  onSendGameInvite?: (inviteMsg: string) => void;
  isOwnProfile?: boolean;
  onOpenProfileCustomization?: () => void;
}

export const UserProfileModal: React.FC<UserProfileModalProps> = ({
  user,
  onClose,
  onSendGameInvite,
  isOwnProfile,
  onOpenProfileCustomization,
}) => {
  const [selectedLauncher, setSelectedLauncher] = useState<GameLauncherId>('steam');
  const [selectedGame, setSelectedGame] = useState(POPULAR_STEAM_GAMES[0].name);
  const [customLobby, setCustomLobby] = useState('');
  const [inviteSuccess, setInviteSuccess] = useState(false);
  const [ownProfile, setOwnProfile] = useState<UserProfileCustomizations>(() =>
    userProfileService.getProfile()
  );
  const [rpcSnap, setRpcSnap] = useState<ProxmoxRpcSnapshot>(() => proxmoxRpc.getSnapshot());
  const [remoteDiscordProfile, setRemoteDiscordProfile] = useState<{
    id: string;
    username: string;
    globalName: string;
    avatarUrl?: string;
    bannerUrl?: string;
    accentColor?: string;
    themeColors?: [string, string];
    avatarDecorationUrl?: string;
    nameplateUrl?: string;
    bio?: string;
    pronouns?: string;
    createdAt?: number | null;
    badges: string[];
    badgeItems?: Array<{ id: string; description: string; iconUrl?: string; link?: string }>;
    guildTag?: { tag: string; guildId?: string; badgeUrl?: string };
    connectedAccounts: Array<{ type: string; name: string; verified: boolean }>;
    mutualGuilds: Array<{ id: string; name: string; iconUrl?: string; nick?: string }>;
    mutualFriendsCount: number;
    presence?: 'online' | 'idle' | 'dnd' | 'offline';
    statusMsg?: string;
  } | null>(null);
  const [fallbackNow] = useState<number>(() => Date.now());

  useEffect(() => {
    const unsub = userProfileService.subscribe(setOwnProfile);
    const unsubRpc = proxmoxRpc.subscribe(setRpcSnap);
    return () => {
      unsub();
      unsubRpc();
    };
  }, []);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    const selfMatch = Boolean(isOwnProfile || (matrix.getUserId() && user.userId === matrix.getUserId()));
    const rawDcId =
      (user as MatrixUser & { discordId?: string }).discordId ||
      (user.userId.match(/^@(?:_discord_|dc_)(\d+):/)?.[1] ?? '') ||
      (selfMatch ? ownProfile.discordId || '' : '');
    if (!rawDcId) {
      if (selfMatch) {
        void matrix.syncOwnProfileFromDiscord().then(prof => {
          if (!cancelled && prof) {
            setRemoteDiscordProfile(prof);
          }
        });
      }
      return;
    }
    void matrix.getDiscordUserProfile(rawDcId).then(prof => {
      if (!cancelled && prof) {
        setRemoteDiscordProfile(prof);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [user, isOwnProfile, ownProfile.discordId]);

  useEffect(() => {
    if (!user) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [user, onClose]);

  if (!user) return null;

  const isSelf = Boolean(isOwnProfile || (matrix.getUserId() && user.userId === matrix.getUserId()));
  const extUser = user as MatrixUser &
    Partial<UserProfileCustomizations> & { isDiscordBridged?: boolean };

  const matchedRemote =
    remoteDiscordProfile &&
    (remoteDiscordProfile.id === (user as MatrixUser & { discordId?: string }).discordId ||
      user.userId.includes(remoteDiscordProfile.id) ||
      (isSelf && (!ownProfile.discordId || remoteDiscordProfile.id === ownProfile.discordId)))
      ? remoteDiscordProfile
      : null;

  const displayName =
    (isSelf && ownProfile.displayName.trim()) ||
    matchedRemote?.globalName ||
    extUser.displayName;
  const avatarUrl =
    (isSelf && ownProfile.avatarUrl.trim()) ||
    matchedRemote?.avatarUrl ||
    extUser.avatarUrl;
  const presence =
    (isSelf ? ownProfile.presence : matchedRemote?.presence || extUser.presence) || 'offline';
  const pronouns =
    (isSelf && ownProfile.pronouns.trim()) || matchedRemote?.pronouns || extUser.pronouns || '';
  const bio = (isSelf && ownProfile.bio.trim()) || matchedRemote?.bio || extUser.bio || '';
  const customStatus =
    (isSelf && ownProfile.customStatus.trim()) ||
    matchedRemote?.statusMsg ||
    extUser.statusMsg ||
    '';
  const customStatusEmoji = isSelf
    ? ownProfile.customStatusEmoji
    : extUser.customStatusEmoji || '';
  const bannerColor =
    (isSelf && ownProfile.bannerColor) || matchedRemote?.accentColor || extUser.bannerColor || '';
  const bannerUrl =
    (isSelf && ownProfile.bannerUrl.trim()) || matchedRemote?.bannerUrl || extUser.bannerUrl || '';
  const accentColor =
    (isSelf && ownProfile.accentColor) || matchedRemote?.accentColor || extUser.accentColor || '';
  const themeColors =
    (isSelf && ownProfile.themeColors) || matchedRemote?.themeColors || extUser.themeColors;
  const avatarDecoration =
    (isSelf ? ownProfile.avatarDecoration : extUser.avatarDecoration) || 'none';
  const avatarDecorationUrl =
    (isSelf && ownProfile.avatarDecorationUrl) ||
    matchedRemote?.avatarDecorationUrl ||
    extUser.avatarDecorationUrl ||
    '';
  const usernameHandle =
    (isSelf && ownProfile.username) || matchedRemote?.username || extUser.username || '';
  const guildTag = (isSelf ? ownProfile.guildTag : undefined) || matchedRemote?.guildTag || user.guildTag;
  const badgeItems =
    (isSelf && ownProfile.badgeItems && ownProfile.badgeItems.length > 0
      ? ownProfile.badgeItems
      : matchedRemote?.badgeItems && matchedRemote.badgeItems.length > 0
        ? matchedRemote.badgeItems
        : extUser.badgeItems) || [];
  const badges = [
    ...new Set([
      ...((isSelf && ownProfile.badges.length > 0 ? ownProfile.badges : extUser.badges) || []),
      ...(matchedRemote?.badges || []),
    ]),
  ];
  const mergedConnections = (() => {
    const map = new Map<
      string,
      { id: string; platform: string; username: string; url: string; verified?: boolean }
    >();
    const addConn = (c: {
      id: string;
      platform: string;
      username: string;
      url?: string;
      verified?: boolean;
    }) => {
      const key = `${c.platform.toLowerCase()}:${c.username.toLowerCase()}`;
      if (!map.has(key)) {
        map.set(key, {
          id: c.id,
          platform: c.platform,
          username: c.username,
          url: c.url || buildSocialConnectionUrl(c.platform, c.username),
          verified: c.verified,
        });
      }
    };
    if (isSelf) {
      for (const c of ownProfile.connections || []) {
        if (c.showOnProfile) addConn(c);
      }
    }
    for (const acc of matchedRemote?.connectedAccounts || []) {
      addConn({
        id: `dc_${acc.type}_${acc.name}`,
        platform: acc.type,
        username: acc.name,
        verified: acc.verified,
      });
    }
    return Array.from(map.values());
  })();
  const isDiscordBridged = Boolean(
    extUser.isDiscordBridged ||
      matchedRemote ||
      user.userId.includes('_discord_') ||
      user.userId.includes('discord_') ||
      user.userId.startsWith('@dc_')
  );

  const decorationClass = userProfileService.getDecorationClass(avatarDecoration);

  // Discord account creation calculation or snowflake date
  const discordCreated =
    isSelf && ownProfile.createdAt
      ? new Date(ownProfile.createdAt)
      : matchedRemote?.createdAt
        ? new Date(matchedRemote.createdAt)
        : user.discordJoinDate
          ? new Date(user.discordJoinDate)
          : new Date(fallbackNow - 1000 * 60 * 60 * 24 * 365 * 2.5);

  // Server join date
  const serverJoined = user.serverJoinDate
    ? new Date(user.serverJoinDate)
    : new Date(fallbackNow - 1000 * 60 * 60 * 24 * 180);

  // Time in voice calls
  const voiceMinutes = user.voiceTimeMinutes ?? 1420;
  const voiceHours = (voiceMinutes / 60).toFixed(1);

  const formatDate = (date: Date) => {
    return date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  };

  const handleSendInvite = (e: React.FormEvent) => {
    e.preventDefault();
    const gamePreset =
      POPULAR_STEAM_GAMES.find(g => g.name === selectedGame) || POPULAR_STEAM_GAMES[0];
    const invite = steamService.createGameInvite({
      gameName: gamePreset.name,
      launcher: selectedLauncher,
      steamAppId:
        selectedLauncher === 'epic'
          ? gamePreset.epicAppName || gamePreset.appId
          : selectedLauncher === 'roblox'
            ? gamePreset.robloxPlaceId || gamePreset.appId
            : selectedLauncher === 'battlenet'
              ? gamePreset.battlenetCode || gamePreset.appId
              : gamePreset.appId,
      lobbyId: customLobby.trim() || undefined,
      inviterName: 'You',
    });

    const msg = steamService.formatInviteMessage(invite);
    if (onSendGameInvite) {
      onSendGameInvite(msg);
    }
    setInviteSuccess(true);
    setTimeout(() => {
      setInviteSuccess(false);
      onClose();
    }, 1200);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-3 sm:p-4 backdrop-blur-sm animate-fadeIn"
      onClick={e => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${displayName} profile`}
        className="w-[min(28rem,100%)] max-w-full max-h-full bg-[var(--bg-chat)] rounded-2xl shadow-2xl border border-[var(--border-subtle)] flex flex-col overflow-hidden relative"
        style={
          themeColors && themeColors.length >= 2
            ? {
                borderColor: `${themeColors[0]}cc`,
                background: `linear-gradient(180deg, ${themeColors[0]}ee 0%, ${themeColors[1]}f2 100%)`,
              }
            : accentColor
              ? {
                  borderColor: `${accentColor}88`,
                  background: `linear-gradient(180deg, ${accentColor}38 0%, var(--bg-chat) 42%)`,
                }
              : undefined
        }
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Profile"
          className="absolute top-3 right-3 z-20 w-8 h-8 rounded-full bg-black/55 hover:bg-black/80 text-white flex items-center justify-center transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="flex-1 min-h-0 overflow-y-auto">
          {/* Banner */}
          <div
            className={`h-24 sm:h-28 relative overflow-hidden ${
              !bannerUrl && !bannerColor ? 'bg-gradient-to-r from-cyan-600 via-indigo-600 to-purple-600' : ''
            }`}
            style={
              !bannerUrl && bannerColor
                ? { background: `linear-gradient(135deg, ${bannerColor}, #1e1b4b)` }
                : undefined
            }
          >
            {bannerUrl && (
              <img
                src={bannerUrl}
                alt="Profile Banner"
                className="w-full h-full object-cover"
              />
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-black/50 via-transparent to-black/20" />

            {isSelf && onOpenProfileCustomization && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenProfileCustomization();
                }}
                className="absolute top-3 left-3 px-2.5 py-1 rounded-full bg-black/55 hover:bg-black/80 text-white text-[11px] font-semibold border border-white/15 flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Edit3 className="w-3 h-3 text-cyan-300" />
                <span>Edit Profile</span>
              </button>
            )}
          </div>

          {/* Profile Avatar & Presence */}
          <div className="px-5 pb-5 relative">
            <div className="flex items-end justify-between -mt-12 mb-3 gap-2">
              <div className="relative flex-shrink-0">
                <div className={`rounded-full p-0.5 ${decorationClass}`}>
                  {avatarUrl ? (
                    <img
                      src={avatarUrl}
                      alt={displayName}
                      className="w-20 h-20 rounded-full border-4 border-[var(--bg-chat)] object-cover shadow-xl"
                    />
                  ) : (
                    <div className="w-20 h-20 rounded-full border-4 border-[var(--bg-chat)] bg-[var(--discord-blurple)] flex items-center justify-center text-white font-extrabold text-2xl shadow-xl">
                      {displayName.slice(0, 2).toUpperCase()}
                    </div>
                  )}
                </div>

                {avatarDecorationUrl && (
                  <img
                    src={avatarDecorationUrl}
                    alt=""
                    aria-hidden="true"
                    className="absolute -inset-2 w-[96px] h-[96px] pointer-events-none select-none z-10 object-contain"
                  />
                )}

                {avatarDecoration === 'discord_crown' && (
                  <span
                    title="Crown Badge"
                    className="absolute -top-2 -right-1 w-6 h-6 rounded-full bg-amber-500 text-slate-950 flex items-center justify-center shadow-lg border-2 border-[var(--bg-chat)]"
                  >
                    <Crown className="w-3.5 h-3.5" />
                  </span>
                )}

                <span
                  className={`absolute bottom-1 right-1 w-5 h-5 rounded-full ring-4 ring-[var(--bg-chat)] ${
                    presence === 'idle'
                      ? 'bg-[var(--status-idle)]'
                      : presence === 'dnd'
                      ? 'bg-[var(--status-dnd)]'
                      : presence === 'offline'
                      ? 'bg-[var(--status-offline)]'
                      : 'bg-[var(--status-online)]'
                  }`}
                />
              </div>

              <div className="flex flex-wrap items-center justify-end gap-1.5 pt-2">
                {!isSelf && isDiscordBridged && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[var(--discord-blurple)]/20 text-[var(--text-link)] border border-[var(--discord-blurple)]/40 flex items-center gap-1">
                    <Globe className="w-3 h-3" />
                    <span>Bridged</span>
                  </span>
                )}
                {badgeItems.length > 0 ? (
                  <div className="px-2 py-1 rounded-lg bg-[#111214]/85 border border-white/10 flex items-center flex-wrap justify-end gap-1.5 max-w-[230px]">
                    {badgeItems.map(b =>
                      b.iconUrl ? (
                        <img
                          key={b.id || b.description}
                          src={b.iconUrl}
                          alt={b.description}
                          title={b.description}
                          className="w-[18px] h-[18px] object-contain"
                        />
                      ) : (
                        <span
                          key={b.id || b.description}
                          title={b.description}
                          className="px-1.5 py-0.5 rounded bg-white/10 text-[9px] font-bold text-white"
                        >
                          {b.description}
                        </span>
                      )
                    )}
                  </div>
                ) : (
                  <>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-cyan-500/15 text-[var(--text-link)] border border-cyan-500/30 flex items-center gap-1">
                      <Shield className="w-3 h-3" />
                      <span>Verified</span>
                    </span>
                    {badges.map(badge => (
                      <span
                        key={badge}
                        className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[var(--bg-userpanel)] text-[var(--text-normal)] border border-[var(--border-subtle)]"
                      >
                        {badge}
                      </span>
                    ))}
                  </>
                )}
              </div>
            </div>

            {/* User Name, Pronouns & Tag */}
            <div className="mb-3">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-xl font-bold text-[var(--text-header)] leading-tight">{displayName}</h2>
                <DiscordGuildTagBadge guildTag={guildTag} />
                {pronouns && (
                  <span className="px-2 py-0.5 rounded-md bg-[var(--bg-userpanel)] border border-[var(--border-subtle)] text-[11px] font-medium text-[var(--text-normal)]">
                    {pronouns}
                  </span>
                )}
              </div>
              <div className="text-xs text-[var(--text-muted)] flex items-center gap-1.5 flex-wrap mt-0.5">
                {usernameHandle && <span className="font-medium text-[var(--text-normal)]">{usernameHandle}</span>}
                {usernameHandle && <span className="opacity-40">•</span>}
                <span className="font-mono text-[11px]">{user.userId}</span>
              </div>
            </div>

            {/* Custom Status Pill (Separate from Activity) */}
            {customStatus && (
              <div className="mb-3 px-3 py-2 rounded-xl bg-[var(--bg-userpanel)] border border-[var(--border-subtle)] text-xs text-[var(--text-normal)] flex items-center gap-2">
                {customStatusEmoji && <span className="text-sm">{customStatusEmoji}</span>}
                <span className="truncate">{customStatus}</span>
              </div>
            )}

            {/* Separate Live Activity & Player Stats Widgets (Proxmox Discord RPC) */}
            {isSelf && rpcSnap.enabled && rpcSnap.connected && rpcSnap.activeScreen && (
              <div className="mb-3 p-3.5 rounded-xl bg-gradient-to-br from-indigo-500/15 via-[var(--bg-userpanel)] to-cyan-500/10 border border-indigo-500/30 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-400">
                    Live Activity • {rpcSnap.activeScreen.name}
                  </span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-bold">
                    RPC Active
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  {rpcSnap.activeScreen.large_image && (
                    <img
                      src={rpcSnap.activeScreen.large_image}
                      alt={rpcSnap.activeScreen.name}
                      className="w-12 h-12 rounded-xl object-cover flex-shrink-0 border border-white/10"
                    />
                  )}
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="text-xs font-bold text-[var(--text-header)] truncate">
                      {rpcSnap.activeScreen.details}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] truncate">
                      {rpcSnap.activeScreen.state}
                    </div>
                  </div>
                </div>
                {rpcSnap.screens.length > 1 && (
                  <div className="grid grid-cols-2 gap-1.5 pt-1.5 border-t border-white/10">
                    {rpcSnap.screens.slice(0, 4).map(sc => (
                      <div
                        key={sc.name}
                        className="p-2 rounded-lg bg-black/25 border border-white/5 space-y-0.5"
                      >
                        <div className="text-[10px] font-bold text-[var(--text-link)] truncate">
                          {sc.name}
                        </div>
                        <div className="text-[10px] text-[var(--text-normal)] truncate">
                          {sc.details}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Mutual Servers (Other Users) */}
            {!isSelf &&
              matchedRemote &&
              (matchedRemote.mutualGuilds.length > 0 || matchedRemote.mutualFriendsCount > 0) && (
                <div className="mb-3 p-3.5 rounded-xl bg-[var(--bg-userpanel)] border border-[var(--border-subtle)] space-y-2.5">
                  <div className="flex items-center justify-between text-[11px] font-bold text-[var(--text-muted)] uppercase tracking-wider">
                    <span>Mutuals</span>
                    <span>
                      {matchedRemote.mutualGuilds.length} Servers • {matchedRemote.mutualFriendsCount} Mutual Friends
                    </span>
                  </div>
                  {matchedRemote.mutualGuilds.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {matchedRemote.mutualGuilds.slice(0, 8).map(mg => (
                        <span
                          key={mg.id}
                          className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-[var(--bg-channels)] border border-[var(--border-subtle)] text-[11px] text-[var(--text-normal)]"
                        >
                          {mg.iconUrl && (
                            <img src={mg.iconUrl} alt={mg.name} className="w-3.5 h-3.5 rounded-full" />
                          )}
                          <span className="truncate max-w-[120px]">{mg.name}</span>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}

            {/* Unified Connections (Discord + Linked Socials) */}
            {mergedConnections.length > 0 && (
              <div className="mb-3 p-3.5 rounded-xl bg-[var(--bg-userpanel)] border border-[var(--border-subtle)] space-y-2">
                <div className="text-[11px] font-bold text-[var(--text-muted)] uppercase tracking-wider">
                  Connections
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {mergedConnections.map(c => {
                    const plat = getSocialPlatformMeta(c.platform);
                    const content = (
                      <>
                        <span className="truncate font-semibold text-[var(--text-header)] flex items-center gap-1.5 min-w-0">
                          <span
                            className="w-2 h-2 rounded-full flex-shrink-0"
                            style={{ backgroundColor: plat.color }}
                          />
                          <span className="truncate">{c.username}</span>
                          {c.verified && (
                            <CheckCircle2 className="w-3 h-3 text-sky-400 flex-shrink-0" />
                          )}
                        </span>
                        <span className="text-[9px] uppercase font-bold text-[var(--text-muted)] ml-1 flex items-center gap-0.5 flex-shrink-0">
                          {plat.name}
                          {c.url && <ExternalLink className="w-2.5 h-2.5" />}
                        </span>
                      </>
                    );
                    return c.url ? (
                      <a
                        key={c.id}
                        href={c.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-channels)] hover:bg-white/10 border border-[var(--border-subtle)] flex items-center justify-between text-[11px] transition-colors"
                      >
                        {content}
                      </a>
                    ) : (
                      <div
                        key={c.id}
                        className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-channels)] border border-[var(--border-subtle)] flex items-center justify-between text-[11px]"
                      >
                        {content}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Game Streaks & Last Activity */}
            {isSelf && activityTracker.getRecentGames().length > 0 && (
              <div className="mb-3 p-3.5 rounded-xl bg-[var(--bg-userpanel)] border border-[var(--border-subtle)] space-y-2">
                <div className="text-[11px] font-bold text-[var(--text-muted)] uppercase tracking-wider flex items-center gap-1">
                  <Flame className="w-3.5 h-3.5 text-amber-400" />
                  <span>Game Streaks &amp; Last Activity</span>
                </div>
                <div className="space-y-1.5">
                  {activityTracker.getRecentGames().slice(0, 3).map(g => (
                    <div key={g.name} className="flex items-center justify-between text-xs px-2.5 py-1.5 rounded bg-[var(--bg-channels)]">
                      <span className="font-semibold text-[var(--text-header)] truncate">{g.name}</span>
                      <span className="text-[10px] text-amber-300 font-bold flex-shrink-0">
                        🔥 {g.streakDays}d streak
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Bio / About Me */}
            {bio && (
              <div className="mb-3 p-3.5 rounded-xl bg-[var(--bg-userpanel)] border border-[var(--border-subtle)] space-y-1">
                <div className="text-[11px] font-bold text-[var(--text-muted)] uppercase tracking-wider">
                  About Me
                </div>
                <DiscordRichText text={bio} className="text-xs text-[var(--text-normal)] leading-relaxed" />
              </div>
            )}

            {/* Membership Info & Stats Card */}
            <div className="p-3.5 rounded-xl bg-[var(--bg-userpanel)] border border-[var(--border-subtle)] space-y-3 mb-4">
              <div className="text-[11px] font-bold text-[var(--text-muted)] uppercase tracking-wider">
                Member Details
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="space-y-0.5">
                  <div className="text-[11px] text-[var(--text-muted)] flex items-center gap-1">
                    <Calendar className="w-3 h-3 text-[var(--text-link)]" />
                    <span>Member Since</span>
                  </div>
                  <div className="font-semibold text-[var(--text-header)]">{formatDate(discordCreated)}</div>
                </div>

                <div className="space-y-0.5">
                  <div className="text-[11px] text-[var(--text-muted)] flex items-center gap-1">
                    <Calendar className="w-3 h-3 text-purple-400" />
                    <span>Joined Server</span>
                  </div>
                  <div className="font-semibold text-[var(--text-header)]">{formatDate(serverJoined)}</div>
                </div>
              </div>

              {/* Voice Calls Tracked Time */}
              <div className="pt-2 border-t border-[var(--border-subtle)] flex items-center justify-between text-xs">
                <span className="text-[var(--text-muted)] flex items-center gap-1">
                  <Clock className="w-3 h-3 text-[var(--status-online)]" />
                  <span>Voice Activity</span>
                </span>
                <span className="font-bold text-[var(--status-online)] font-mono">
                  {voiceHours}h in calls
                </span>
              </div>

              {/* Current Shared Location */}
              {user.currentRoomName && (
                <div className="pt-2 border-t border-[var(--border-subtle)] flex items-center justify-between text-xs">
                  <span className="text-[var(--text-muted)]">Channel</span>
                  <span className="font-semibold text-[var(--text-link)]">#{user.currentRoomName}</span>
                </div>
              )}
            </div>

            {/* Direct Multi-Launcher Game Invite Section (Steam, Epic, Roblox, MC, Battle.net, Xbox, Riot) */}
            {!isSelf && (
            <div className="p-3.5 rounded-xl bg-[var(--bg-channels)] border border-[var(--border-subtle)] space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--text-header)]">
                  <Gamepad2 className="w-4 h-4 text-[var(--text-link)]" />
                  <span>Direct Game Invite</span>
                </div>
                <span className="text-[10px] text-[var(--text-link)] font-semibold">
                  Steam • Epic • Roblox • More
                </span>
              </div>

              <form onSubmit={handleSendInvite} className="space-y-2.5">
                <div>
                  <label className="text-[10px] font-bold text-[var(--text-muted)] uppercase block mb-1">
                    Launcher App
                  </label>
                  <select
                    value={selectedLauncher}
                    onChange={e => setSelectedLauncher(e.target.value as GameLauncherId)}
                    className="w-full bg-[var(--bg-userpanel)] border border-[var(--border-subtle)] rounded-lg px-2 py-1 text-xs text-[var(--text-header)] outline-none focus:border-[var(--discord-blurple)]"
                  >
                    {GAME_LAUNCHERS.map(l => (
                      <option key={l.id} value={l.id}>
                        {l.icon} {l.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[10px] font-bold text-[var(--text-muted)] uppercase block mb-1">
                      Game
                    </label>
                    <select
                      value={selectedGame}
                      onChange={e => {
                        const name = e.target.value;
                        setSelectedGame(name);
                        const match = POPULAR_STEAM_GAMES.find(g => g.name === name);
                        if (match) setSelectedLauncher(match.launcher);
                      }}
                      className="w-full bg-[var(--bg-userpanel)] border border-[var(--border-subtle)] rounded-lg px-2 py-1 text-xs text-[var(--text-header)] outline-none focus:border-[var(--discord-blurple)]"
                    >
                      {POPULAR_STEAM_GAMES.map(g => (
                        <option key={g.name} value={g.name}>
                          {g.icon} {g.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="text-[10px] font-bold text-[var(--text-muted)] uppercase block mb-1">
                      Lobby ID / Direct URI
                    </label>
                    <input
                      type="text"
                      placeholder="Optional lobby or app://"
                      value={customLobby}
                      onChange={e => setCustomLobby(e.target.value)}
                      className="w-full bg-[var(--bg-userpanel)] border border-[var(--border-subtle)] rounded-lg px-2 py-1 text-xs text-[var(--text-header)] outline-none focus:border-[var(--discord-blurple)]"
                    />
                  </div>
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="submit"
                    disabled={inviteSuccess}
                    className="flex-1 py-2 bg-[var(--discord-blurple)] hover:bg-[var(--discord-blurple-hover)] text-white rounded-lg text-xs font-bold shadow-md transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {inviteSuccess ? (
                      <>
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>Invite Sent!</span>
                      </>
                    ) : (
                      <>
                        <Send className="w-3.5 h-3.5" />
                        <span>Invite {displayName}</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
