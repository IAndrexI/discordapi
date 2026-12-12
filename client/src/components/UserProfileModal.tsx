import React, { useEffect, useState } from 'react';
import {
  Clock,
  Gamepad2,
  Send,
  X,
  Sparkles,
  Crown,
  Edit3,
  ExternalLink,
  Flame,
  CheckCircle2,
  RefreshCw,
  Copy,
  Check,
  Plus,
  Search,
  MessageSquare,
  Trash2,
} from 'lucide-react';
import type { DiscordDisplayNameStyle, MatrixUser } from '../types';
import { DiscordGuildTagBadge, DiscordRichText } from './DiscordMessageFormat';
import {
  steamService,
  POPULAR_STEAM_GAMES,
  GAME_LAUNCHERS,
  type GameLauncherId,
} from '../services/steam';
import { matrix, type DiscordFullProfile } from '../services/matrix';
import { proxmoxRpc, type ProxmoxRpcSnapshot } from '../services/proxmoxRpc';
import {
  userProfileService,
  getSocialPlatformMeta,
  buildSocialConnectionUrl,
  normalizeDiscordAssetUrl,
  getBoardWidgets,
  addBoardWidget,
  removeBoardWidget,
  SUGGESTED_BOARD_GAMES,
  type ProfileBoardWidget,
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

export function getDisplayNameStyleCss(
  style?: DiscordDisplayNameStyle,
  isSelf?: boolean
): React.CSSProperties | undefined {
  const c0 = style?.colors?.[0];
  const c1 = style?.colors?.[1] || c0;
  if (style?.effectId === 3 && c0) {
    return {
      color: '#e0f2fe',
      textShadow: `0 0 6px ${c0}, 0 0 14px ${c0}, 0 0 22px ${c0}99`,
    };
  }
  if (style?.effectId === 2 && c0 && c1) {
    return {
      backgroundImage: `linear-gradient(90deg, ${c0}, ${c1})`,
      WebkitBackgroundClip: 'text',
      color: 'transparent',
    };
  }
  if (style?.effectId === 1 && c0) {
    return { color: c0 };
  }
  if ((style?.effectId === 4 || style?.effectId === 5) && c0) {
    return {
      color: '#ffffff',
      textShadow: `0 2px 0 ${c0}, 0 0 10px ${c0}66`,
    };
  }
  if (isSelf && !style) {
    return { color: '#f2f3f5' };
  }
  return undefined;
}

export const DiscordStatusIcon: React.FC<{
  presence: 'online' | 'idle' | 'dnd' | 'offline';
  size?: 'sm' | 'lg';
}> = ({ presence, size = 'lg' }) => {
  const dim = size === 'sm' ? 'w-3 h-3 ring-2' : 'w-[18px] h-[18px] ring-[4px]';
  const ringColor = size === 'sm' ? 'ring-[var(--bg-userpanel)]' : 'ring-[#0c0d10]';
  if (presence === 'dnd') {
    return (
      <span
        className={`relative inline-flex items-center justify-center rounded-full bg-[#f23f42] ${dim} ${ringColor}`}
        title="Do Not Disturb"
      >
        <span className={size === 'sm' ? 'w-1.5 h-[2px] rounded-full bg-[#0c0d10]' : 'w-2.5 h-[3.5px] rounded-full bg-[#0c0d10]'} />
      </span>
    );
  }
  if (presence === 'idle') {
    return (
      <span
        className={`relative inline-flex items-center justify-center rounded-full bg-[#f0b232] ${dim} ${ringColor}`}
        title="Idle"
      >
        <span className={size === 'sm' ? 'w-1.5 h-1.5 rounded-full bg-[#0c0d10] -translate-x-0.5 -translate-y-0.5' : 'w-2.5 h-2.5 rounded-full bg-[#0c0d10] -translate-x-0.5 -translate-y-0.5'} />
      </span>
    );
  }
  if (presence === 'offline') {
    return (
      <span
        className={`relative inline-flex items-center justify-center rounded-full bg-[#80848e] ${dim} ${ringColor}`}
        title="Offline"
      >
        <span className={size === 'sm' ? 'w-1 h-1 rounded-full bg-[#0c0d10]' : 'w-2 h-2 rounded-full bg-[#0c0d10]'} />
      </span>
    );
  }
  return (
    <span
      className={`inline-block rounded-full bg-[#23a55a] ${dim} ${ringColor}`}
      title="Online"
    />
  );
};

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
  const [remoteDiscordProfile, setRemoteDiscordProfile] = useState<DiscordFullProfile | null>(null);
  const [fallbackNow] = useState<number>(() => Date.now());
  const [rightTab, setRightTab] = useState<'board' | 'activity' | 'servers' | 'invite'>('board');
  const [showAllBadges, setShowAllBadges] = useState(false);
  const [showAllConnections, setShowAllConnections] = useState(false);
  const [serverFilter, setServerFilter] = useState('');
  const [editingStatus, setEditingStatus] = useState(false);
  const [statusDraft, setStatusDraft] = useState('');
  const [syncingSelf, setSyncingSelf] = useState(false);
  const [copiedId, setCopiedId] = useState(false);
  const [boardWidgets, setBoardWidgets] = useState<ProfileBoardWidget[]>(() => getBoardWidgets());
  const [showAddWidget, setShowAddWidget] = useState(false);
  const [customWidgetName, setCustomWidgetName] = useState('');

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
    const selfMatch = Boolean(
      isOwnProfile ||
        (matrix.getUserId() && user.userId === matrix.getUserId()) ||
        (ownProfile.discordId &&
          (user.discordId === ownProfile.discordId || user.userId.includes(ownProfile.discordId)))
    );
    const rawDcId =
      (user as MatrixUser & { discordId?: string }).discordId ||
      (user.userId.match(/^@(?:_discord_|dc_)(\d+):/)?.[1] ?? '') ||
      (selfMatch ? ownProfile.discordId || '' : '');
    if (!rawDcId) {
      if (selfMatch) {
        void matrix.syncOwnProfileFromDiscord().then(prof => {
          if (!cancelled && prof) setRemoteDiscordProfile(prof);
        });
      }
      return;
    }
    void matrix.getDiscordUserProfile(rawDcId).then(prof => {
      if (!cancelled && prof) setRemoteDiscordProfile(prof);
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

  const isSelf = Boolean(
    isOwnProfile ||
      (matrix.getUserId() && user.userId === matrix.getUserId()) ||
      (ownProfile.discordId &&
        (user.discordId === ownProfile.discordId || user.userId.includes(ownProfile.discordId)))
  );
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
    (isSelf && ownProfile.displayName.trim()) || matchedRemote?.globalName || extUser.displayName;
  const avatarUrl =
    (isSelf && ownProfile.avatarUrl.trim()) || matchedRemote?.avatarUrl || extUser.avatarUrl;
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
    (isSelf && ownProfile.bannerColor) || matchedRemote?.accentColor || extUser.bannerColor || '#04214e';
  const bannerUrl =
    (isSelf && ownProfile.bannerUrl.trim()) || matchedRemote?.bannerUrl || extUser.bannerUrl || '';
  const accentColor =
    (isSelf && ownProfile.accentColor) || matchedRemote?.accentColor || extUser.accentColor || '#04214e';
  const themeColors =
    (isSelf && ownProfile.themeColors) || matchedRemote?.themeColors || extUser.themeColors;
  const avatarDecoration =
    (isSelf ? ownProfile.avatarDecoration : extUser.avatarDecoration) || 'none';
  const avatarDecorationUrl = normalizeDiscordAssetUrl(
    (isSelf && ownProfile.avatarDecorationUrl) ||
      matchedRemote?.avatarDecorationUrl ||
      extUser.avatarDecorationUrl
  );
  const displayNameStyle =
    (isSelf && ownProfile.displayNameStyle) ||
    matchedRemote?.displayNameStyle ||
    extUser.displayNameStyle;
  const profileEffectMeta =
    (isSelf && ownProfile.profileEffectMeta) ||
    matchedRemote?.profileEffect ||
    extUser.profileEffectMeta;
  const usernameHandle =
    (isSelf && ownProfile.username) ||
    matchedRemote?.username ||
    extUser.username ||
    user.userId.split(':')[0].replace(/^@/, '');
  const rawGuildTag =
    (isSelf ? ownProfile.guildTag : undefined) || matchedRemote?.guildTag || user.guildTag;
  const guildTag = rawGuildTag
    ? { ...rawGuildTag, badgeUrl: normalizeDiscordAssetUrl(rawGuildTag.badgeUrl) }
    : undefined;

  const rawBadgeItems =
    (isSelf && ownProfile.badgeItems && ownProfile.badgeItems.length > 0
      ? ownProfile.badgeItems
      : matchedRemote?.badgeItems && matchedRemote.badgeItems.length > 0
        ? matchedRemote.badgeItems
        : extUser.badgeItems) || [];
  const badgeItems = rawBadgeItems.map(b => ({
    ...b,
    iconUrl: normalizeDiscordAssetUrl(b.iconUrl),
  }));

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

  const decorationClass = userProfileService.getDecorationClass(avatarDecoration);

  const discordCreated =
    isSelf && ownProfile.createdAt
      ? new Date(ownProfile.createdAt)
      : matchedRemote?.createdAt
        ? new Date(matchedRemote.createdAt)
        : user.discordJoinDate
          ? new Date(user.discordJoinDate)
          : new Date(fallbackNow - 1000 * 60 * 60 * 24 * 365 * 2.5);

  const voiceMinutes = user.voiceTimeMinutes ?? 1420;
  const voiceHours = (voiceMinutes / 60).toFixed(1);

  const formatDate = (date: Date) =>
    date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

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
    if (onSendGameInvite) onSendGameInvite(msg);
    setInviteSuccess(true);
    setTimeout(() => {
      setInviteSuccess(false);
      onClose();
    }, 1200);
  };

  const handleSaveCustomStatus = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = statusDraft.trim();
    userProfileService.updateProfile({ customStatus: clean });
    void matrix.syncDiscordStatus({ customStatusText: clean });
    setEditingStatus(false);
  };

  const visibleBadges = showAllBadges ? badgeItems : badgeItems.slice(0, 6);
  const hiddenBadgeCount = Math.max(0, badgeItems.length - 6);
  const visibleConnections = showAllConnections
    ? mergedConnections
    : mergedConnections.slice(0, 6);

  const filteredServers = (matchedRemote?.mutualGuilds || []).filter(g =>
    g.name.toLowerCase().includes(serverFilter.trim().toLowerCase())
  );

  const outerFrameStyle: React.CSSProperties =
    themeColors && themeColors.length >= 2
      ? {
          background: `linear-gradient(180deg, ${themeColors[0]} 0%, ${themeColors[1]} 100%)`,
          padding: '2px',
        }
      : {
          background: `linear-gradient(180deg, ${accentColor}99 0%, #232428 100%)`,
          padding: '1px',
        };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-2 sm:p-4 backdrop-blur-sm animate-fadeIn"
      onClick={e => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${displayName} profile`}
        className="w-[min(56rem,96vw)] max-h-[88vh] rounded-2xl shadow-2xl overflow-hidden relative flex flex-col md:flex-row"
        style={outerFrameStyle}
      >
        <div className="w-full h-full max-h-[calc(88vh-4px)] bg-[#0c0d10] rounded-[14px] overflow-hidden flex flex-col md:flex-row relative">
          {/* Close Button */}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Profile"
            className="absolute top-3 right-3 z-30 w-8 h-8 rounded-full bg-black/60 hover:bg-black/85 text-[#dbdee1] hover:text-white flex items-center justify-center transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>

          {/* LEFT COLUMN: Discord Profile Card */}
          <div
            className="w-full md:w-[340px] flex-shrink-0 overflow-y-auto relative"
            style={{
              background:
                'linear-gradient(180deg, rgba(12,13,16,0.98) 0%, rgba(19,20,25,0.96) 55%, rgba(34,36,42,0.92) 100%)',
            }}
          >
            {/* Subtle Profile Effect Shimmer */}
            {profileEffectMeta?.id && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 h-44 z-10 opacity-35"
                style={{
                  background:
                    'radial-gradient(circle at 20% 20%, rgba(250,204,21,0.35), transparent 55%), radial-gradient(circle at 80% 15%, rgba(125,211,252,0.28), transparent 50%)',
                }}
              />
            )}

            {/* Banner */}
            <div
              className="h-[120px] w-full relative overflow-hidden"
              style={{ backgroundColor: bannerColor || '#04214e' }}
            >
              {bannerUrl && (
                <img
                  src={bannerUrl}
                  alt="Profile Banner"
                  className="w-full h-full object-cover"
                />
              )}
            </div>

            {/* Avatar + Floating Status Thought Bubble */}
            <div className="px-4 -mt-11 flex items-end gap-3 relative z-20">
              <div className="relative flex-shrink-0">
                <div className={`rounded-full ${decorationClass}`}>
                  {avatarUrl ? (
                    <img
                      src={avatarUrl}
                      alt={displayName}
                      className="w-[86px] h-[86px] rounded-full ring-[5px] ring-[#0c0d10] object-cover bg-[#1e1f22]"
                    />
                  ) : (
                    <div className="w-[86px] h-[86px] rounded-full ring-[5px] ring-[#0c0d10] bg-[var(--discord-blurple)] flex items-center justify-center text-white font-extrabold text-2xl">
                      {displayName.slice(0, 2).toUpperCase()}
                    </div>
                  )}
                </div>

                {avatarDecorationUrl && (
                  <img
                    src={avatarDecorationUrl}
                    alt=""
                    aria-hidden="true"
                    className="absolute -left-[9px] -top-[9px] w-[104px] h-[104px] pointer-events-none select-none z-10 object-contain"
                  />
                )}

                {avatarDecoration === 'discord_crown' && (
                  <span
                    title="Crown Badge"
                    className="absolute -top-2 -right-1 w-6 h-6 rounded-full bg-amber-500 text-slate-950 flex items-center justify-center shadow-lg border-2 border-[#0c0d10] z-20"
                  >
                    <Crown className="w-3.5 h-3.5" />
                  </span>
                )}

                <span className="absolute bottom-0.5 right-0.5 z-20">
                  <DiscordStatusIcon presence={presence} size="lg" />
                </span>
              </div>

              {/* Floating Custom Status Thought Bubble */}
              {(customStatus || isSelf) && (
                <div className="relative mb-1 min-w-0 flex-1">
                  <span className="absolute -left-2.5 bottom-2 w-2.5 h-2.5 rounded-full bg-[#1e1f22] border border-white/10" />
                  <span className="absolute -left-4 bottom-0.5 w-1.5 h-1.5 rounded-full bg-[#1e1f22] border border-white/10" />
                  {editingStatus ? (
                    <form onSubmit={handleSaveCustomStatus} className="flex items-center gap-1">
                      <input
                        type="text"
                        autoFocus
                        value={statusDraft}
                        onChange={e => setStatusDraft(e.target.value)}
                        onBlur={() => setEditingStatus(false)}
                        placeholder="Set custom status..."
                        className="w-full px-2.5 py-1 rounded-xl bg-[#1e1f22] border border-white/20 text-[11px] text-[#f2f3f5] outline-none"
                      />
                    </form>
                  ) : (
                    <button
                      type="button"
                      disabled={!isSelf}
                      onClick={() => {
                        if (!isSelf) return;
                        setStatusDraft(customStatus);
                        setEditingStatus(true);
                      }}
                      className={`max-w-full px-3 py-1.5 rounded-2xl bg-[#1e1f22]/95 border border-white/10 text-[12px] text-[#dbdee1] flex items-center gap-1.5 shadow-md ${
                        isSelf ? 'hover:bg-[#2b2d31] cursor-pointer' : 'cursor-default'
                      }`}
                    >
                      {customStatusEmoji && <span>{customStatusEmoji}</span>}
                      <span className="truncate">
                        {customStatus || 'Add status...'}
                      </span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Identity Header */}
            <div className="px-4 pt-3">
              <h2
                className="text-[22px] font-bold text-[#f2f3f5] leading-tight"
                style={getDisplayNameStyleCss(displayNameStyle, isSelf)}
              >
                {displayName}
              </h2>
              <div className="mt-0.5 flex items-center gap-1.5 flex-wrap text-[13px] text-[#dbdee1]">
                <span>{usernameHandle}</span>
                {pronouns && (
                  <>
                    <span className="opacity-50">•</span>
                    <span className="text-[#b5bac1]">{pronouns}</span>
                  </>
                )}
                <DiscordGuildTagBadge guildTag={guildTag} />
              </div>

              {/* Inline Discord Badge Strip */}
              {badgeItems.length > 0 && (
                <div className="mt-2.5 flex items-center flex-wrap gap-1.5">
                  {visibleBadges.map(b =>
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
                        className="px-1.5 py-0.5 rounded bg-white/10 text-[10px] font-semibold text-[#dbdee1]"
                      >
                        {b.description}
                      </span>
                    )
                  )}
                  {hiddenBadgeCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowAllBadges(v => !v)}
                      className="px-1.5 py-0.5 rounded-md bg-white/10 hover:bg-white/15 text-[11px] font-semibold text-[#dbdee1] cursor-pointer transition-colors"
                    >
                      {showAllBadges ? 'Less' : `+${hiddenBadgeCount}`}
                    </button>
                  )}
                </div>
              )}

              {/* Action Buttons Row */}
              <div className="mt-3 flex items-center gap-2">
                {isSelf ? (
                  <>
                    {onOpenProfileCustomization && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenProfileCustomization();
                        }}
                        className="flex-1 py-1.5 px-3 rounded-lg bg-white/10 hover:bg-white/15 text-[#f2f3f5] text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>Edit Profile</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={syncingSelf}
                      onClick={async () => {
                        setSyncingSelf(true);
                        try {
                          await userProfileService.mirrorFromDiscord(true);
                        } finally {
                          setSyncingSelf(false);
                        }
                      }}
                      title="Refresh from Discord"
                      className="py-1.5 px-3 rounded-lg bg-white/10 hover:bg-white/15 text-[#f2f3f5] text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${syncingSelf ? 'animate-spin' : ''}`} />
                      <span>Sync</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(ownProfile.discordId || user.userId);
                        setCopiedId(true);
                        setTimeout(() => setCopiedId(false), 1500);
                      }}
                      title="Copy User ID"
                      className="p-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-[#dbdee1] transition-colors cursor-pointer"
                    >
                      {copiedId ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => setRightTab('invite')}
                      className="flex-1 py-1.5 px-3 rounded-lg bg-[#5865f2] hover:bg-[#4752c4] text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      <span>Invite to Game</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Bio, Member Since, Connections */}
            <div className="px-4 py-4 space-y-4">
              {bio && (
                <div className="space-y-1">
                  <div className="text-[12px] font-semibold text-[#b5bac1]">Bio</div>
                  <DiscordRichText
                    text={bio}
                    className="text-[13px] text-[#f2f3f5] leading-[1.45]"
                  />
                </div>
              )}

              <div className="space-y-1">
                <div className="text-[12px] font-semibold text-[#b5bac1]">Member Since</div>
                <div className="text-[13px] text-[#f2f3f5]">{formatDate(discordCreated)}</div>
              </div>

              {mergedConnections.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[12px] font-semibold text-[#b5bac1]">Connections</div>
                  <div className="space-y-1.5">
                    {visibleConnections.map(c => {
                      const plat = getSocialPlatformMeta(c.platform);
                      const rowInner = (
                        <>
                          <span className="flex items-center gap-2 min-w-0">
                            <span
                              className="w-2.5 h-2.5 rounded-full flex-shrink-0"
                              style={{ backgroundColor: plat.color }}
                            />
                            <span className="text-[13px] font-medium text-[#f2f3f5] truncate">
                              {c.username}
                            </span>
                            {c.verified && (
                              <CheckCircle2 className="w-3.5 h-3.5 text-[#5865f2] flex-shrink-0" />
                            )}
                          </span>
                          <span className="text-[10px] uppercase font-bold text-[#949ba4] flex items-center gap-1 flex-shrink-0">
                            <span>{plat.name}</span>
                            {c.url && <ExternalLink className="w-3 h-3" />}
                          </span>
                        </>
                      );
                      return c.url ? (
                        <a
                          key={c.id}
                          href={c.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-2.5 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.06] flex items-center justify-between gap-2 transition-colors"
                        >
                          {rowInner}
                        </a>
                      ) : (
                        <div
                          key={c.id}
                          className="px-2.5 py-1.5 rounded-lg bg-white/[0.04] border border-white/[0.06] flex items-center justify-between gap-2"
                        >
                          {rowInner}
                        </div>
                      );
                    })}
                  </div>
                  {mergedConnections.length > 6 && (
                    <button
                      type="button"
                      onClick={() => setShowAllConnections(v => !v)}
                      className="text-[12px] font-semibold text-[#00a8fc] hover:underline cursor-pointer"
                    >
                      {showAllConnections
                        ? 'Show fewer connections'
                        : `Show all ${mergedConnections.length} connections`}
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* RIGHT COLUMN: Discord Board / Activity / Servers */}
          <div className="flex-1 min-w-0 bg-[#141518] border-t md:border-t-0 md:border-l border-white/[0.06] flex flex-col overflow-hidden">
            {/* Tab Bar */}
            <div className="px-5 pt-3 border-b border-white/[0.06] flex items-center gap-5 pr-12 flex-shrink-0">
              {(
                [
                  { id: 'board', label: 'Board' },
                  { id: 'activity', label: 'Activity' },
                  {
                    id: 'servers',
                    label: matchedRemote?.mutualGuilds.length
                      ? `Servers (${matchedRemote.mutualGuilds.length})`
                      : 'Servers',
                  },
                  ...(!isSelf ? [{ id: 'invite', label: 'Game Invite' }] : []),
                ] as const
              ).map(tab => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setRightTab(tab.id as typeof rightTab)}
                  className={`pb-2.5 text-[13px] font-semibold border-b-2 transition-colors cursor-pointer ${
                    rightTab === tab.id
                      ? 'border-white text-white'
                      : 'border-transparent text-[#949ba4] hover:text-[#dbdee1]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Tab Content */}
            <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
              {rightTab === 'board' && (
                <>
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-semibold text-[#dbdee1]">Your Widgets</span>
                    {isSelf && (
                      <button
                        type="button"
                        onClick={() => setShowAddWidget(v => !v)}
                        className="px-2.5 py-1 rounded-md bg-white/[0.08] hover:bg-white/[0.14] text-xs font-semibold text-[#f2f3f5] flex items-center gap-1 cursor-pointer transition-colors"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add Widget</span>
                      </button>
                    )}
                  </div>

                  {showAddWidget && isSelf && (
                    <form
                      onSubmit={e => {
                        e.preventDefault();
                        const name = customWidgetName.trim();
                        if (!name) return;
                        setBoardWidgets(
                          addBoardWidget({
                            gameName: name,
                            subtitle: 'Playing on PC',
                            stats: [
                              { label: 'Status', value: 'Active' },
                              { label: 'Platform', value: 'Desktop' },
                            ],
                          })
                        );
                        setCustomWidgetName('');
                        setShowAddWidget(false);
                      }}
                      className="flex items-center gap-2 p-2.5 rounded-xl bg-[#1e1f22] border border-white/[0.08]"
                    >
                      <input
                        type="text"
                        value={customWidgetName}
                        onChange={e => setCustomWidgetName(e.target.value)}
                        placeholder="Game title (e.g. Arknights: Endfield)"
                        className="flex-1 bg-[#111214] border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                      />
                      <button
                        type="submit"
                        className="px-3 py-1.5 rounded-lg bg-[#5865f2] hover:bg-[#4752c4] text-white text-xs font-semibold cursor-pointer"
                      >
                        Pin
                      </button>
                    </form>
                  )}

                  {/* Live Proxmox Discord RPC Card */}
                  {isSelf && rpcSnap.enabled && rpcSnap.connected && rpcSnap.activeScreen && (
                    <div className="p-4 rounded-xl bg-[#1e1f22] border border-indigo-500/30 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-[#f2f3f5] flex items-center gap-2">
                          <Gamepad2 className="w-4 h-4 text-emerald-400" />
                          <span>{rpcSnap.activeScreen.name}</span>
                        </span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-bold">
                          Live RPC
                        </span>
                      </div>
                      <div className="flex items-center gap-3">
                        {rpcSnap.activeScreen.large_image && (
                          <img
                            src={rpcSnap.activeScreen.large_image}
                            alt={rpcSnap.activeScreen.name}
                            className="w-12 h-12 rounded-xl object-cover flex-shrink-0"
                          />
                        )}
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="text-xs font-semibold text-[#f2f3f5] truncate">
                            {rpcSnap.activeScreen.details}
                          </div>
                          <div className="text-[11px] text-[#949ba4] truncate">
                            {rpcSnap.activeScreen.state}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Pinned Game Board Widgets */}
                  {boardWidgets.map(w => (
                    <div
                      key={w.id}
                      className="p-4 rounded-xl bg-[#1e1f22] border border-white/[0.06] space-y-3 group relative"
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <Gamepad2 className="w-4 h-4 text-[#00a8fc]" />
                          <span className="text-sm font-bold text-[#f2f3f5]">{w.gameName}</span>
                        </div>
                        {isSelf && (
                          <button
                            type="button"
                            onClick={() => setBoardWidgets(removeBoardWidget(w.id))}
                            title="Remove Widget"
                            className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-white/10 text-[#949ba4] hover:text-white transition-all cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                      {w.subtitle && (
                        <div className="text-xs text-[#949ba4]">{w.subtitle}</div>
                      )}
                      {w.stats.length > 0 && (
                        <div className="grid grid-cols-3 gap-2 pt-1">
                          {w.stats.map(st => (
                            <div key={st.label} className="space-y-0.5">
                              <div className="text-xs font-semibold text-[#f2f3f5]">{st.value}</div>
                              <div className="text-[11px] text-[#949ba4]">{st.label}</div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}

                  {/* Suggested for you */}
                  {isSelf && (
                    <div className="space-y-2 pt-1">
                      <div className="text-xs font-semibold text-[#949ba4]">Suggested for you</div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {SUGGESTED_BOARD_GAMES.filter(
                          sg => !boardWidgets.some(bw => bw.gameName === sg.gameName)
                        )
                          .slice(0, 2)
                          .map(sg => (
                            <button
                              key={sg.gameName}
                              type="button"
                              onClick={() => setBoardWidgets(addBoardWidget(sg))}
                              className="p-3 rounded-xl bg-[#1e1f22] hover:bg-[#26282c] border border-white/[0.06] flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
                            >
                              <div className="min-w-0">
                                <div className="text-xs font-bold text-[#f2f3f5] truncate">
                                  {sg.gameName}
                                </div>
                                <div className="text-[11px] text-[#949ba4] truncate">
                                  {sg.subtitle}
                                </div>
                              </div>
                              <span className="w-6 h-6 rounded-full bg-white/10 flex items-center justify-center text-[#f2f3f5] flex-shrink-0">
                                <Plus className="w-3.5 h-3.5" />
                              </span>
                            </button>
                          ))}
                      </div>
                    </div>
                  )}
                </>
              )}

              {rightTab === 'activity' && (
                <div className="space-y-3">
                  <div className="p-3.5 rounded-xl bg-[#1e1f22] border border-white/[0.06] flex items-center justify-between text-xs">
                    <span className="text-[#949ba4] flex items-center gap-1.5">
                      <Clock className="w-4 h-4 text-[#23a55a]" />
                      <span>Voice Activity</span>
                    </span>
                    <span className="font-bold text-[#23a55a] font-mono">
                      {voiceHours}h in calls
                    </span>
                  </div>
                  {isSelf && activityTracker.getRecentGames().length > 0 && (
                    <div className="p-3.5 rounded-xl bg-[#1e1f22] border border-white/[0.06] space-y-2">
                      <div className="text-xs font-bold text-[#b5bac1] flex items-center gap-1.5">
                        <Flame className="w-3.5 h-3.5 text-amber-400" />
                        <span>Game Streaks &amp; Recent Activity</span>
                      </div>
                      <div className="space-y-1.5">
                        {activityTracker.getRecentGames().slice(0, 5).map(g => (
                          <div
                            key={g.name}
                            className="flex items-center justify-between text-xs px-2.5 py-1.5 rounded bg-[#111214]"
                          >
                            <span className="font-semibold text-[#f2f3f5] truncate">{g.name}</span>
                            <span className="text-[10px] text-amber-300 font-bold flex-shrink-0">
                              🔥 {g.streakDays}d streak
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {rightTab === 'servers' && (
                <div className="space-y-3">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-[#949ba4] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={serverFilter}
                      onChange={e => setServerFilter(e.target.value)}
                      placeholder="Search servers..."
                      className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#1e1f22] border border-white/[0.08] text-xs text-[#f2f3f5] outline-none focus:border-[#5865f2]"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {filteredServers.map(mg => (
                      <div
                        key={mg.id}
                        className="p-2 rounded-lg bg-[#1e1f22] border border-white/[0.06] flex items-center gap-2.5"
                      >
                        {mg.iconUrl ? (
                          <img
                            src={mg.iconUrl}
                            alt={mg.name}
                            className="w-7 h-7 rounded-full object-cover flex-shrink-0"
                          />
                        ) : (
                          <div className="w-7 h-7 rounded-full bg-[#5865f2] flex items-center justify-center text-[10px] font-bold text-white flex-shrink-0">
                            {mg.name.slice(0, 2).toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold text-[#f2f3f5] truncate">
                            {mg.name}
                          </div>
                          {mg.nick && (
                            <div className="text-[10px] text-[#949ba4] truncate">
                              Nick: {mg.nick}
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {rightTab === 'invite' && !isSelf && (
                <form onSubmit={handleSendInvite} className="space-y-3 p-4 rounded-xl bg-[#1e1f22] border border-white/[0.06]">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-[#f2f3f5]">
                      <Gamepad2 className="w-4 h-4 text-[#00a8fc]" />
                      <span>Direct Game Invite</span>
                    </div>
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-[#949ba4] uppercase block mb-1">
                      Launcher App
                    </label>
                    <select
                      value={selectedLauncher}
                      onChange={e => setSelectedLauncher(e.target.value as GameLauncherId)}
                      className="w-full bg-[#111214] border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white outline-none"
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
                      <label className="text-[10px] font-bold text-[#949ba4] uppercase block mb-1">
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
                        className="w-full bg-[#111214] border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white outline-none"
                      >
                        {POPULAR_STEAM_GAMES.map(g => (
                          <option key={g.name} value={g.name}>
                            {g.icon} {g.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="text-[10px] font-bold text-[#949ba4] uppercase block mb-1">
                        Lobby ID / URI
                      </label>
                      <input
                        type="text"
                        placeholder="Optional lobby or app://"
                        value={customLobby}
                        onChange={e => setCustomLobby(e.target.value)}
                        className="w-full bg-[#111214] border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white outline-none"
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={inviteSuccess}
                    className="w-full py-2 bg-[#5865f2] hover:bg-[#4752c4] text-white rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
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
                </form>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
