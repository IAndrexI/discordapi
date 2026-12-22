import React from 'react';
import { PhoneCall, Crown, Monitor, Smartphone, Globe, Volume2, Video, Music, Gamepad2 } from 'lucide-react';
import type { MatrixUser } from '../types';
import { DiscordGuildTagBadge } from './DiscordMessageFormat';
import { normalizeDiscordAssetUrl } from '../services/userProfile';
import { StreamHoverPreviewCard, type DiscordStreamTarget } from './DiscordStreamViewerModal';
import { DiscordStatusIcon } from './DiscordStatusIcon';

export interface ActiveVoiceInfo {
  roomId: string;
  roomName: string;
  hasStream?: boolean;
  hasVideo?: boolean;
}

export interface MemberListProps {
  members: MatrixUser[];
  onSelectUser?: (user: MatrixUser) => void;
  onRingUser?: (user: MatrixUser) => void;
  currentUserId?: string;
  activeVoiceByUserId?: Map<string, ActiveVoiceInfo>;
  onJoinVoiceById?: (roomId: string) => void;
  guildOwnerId?: string;
  roomOwnerId?: string;
  isGroupChat?: boolean;
  onInvitePeople?: () => void;
  activeGuildDiscordId?: string;
  onWatchStream?: (target: DiscordStreamTarget) => void;
}

export const MemberList: React.FC<MemberListProps> = React.memo(({
  members,
  onSelectUser,
  onRingUser,
  currentUserId,
  activeVoiceByUserId,
  onJoinVoiceById,
  guildOwnerId,
  roomOwnerId,
  isGroupChat,
  onInvitePeople,
  activeGuildDiscordId,
  onWatchStream,
}) => {
  const [hoverStream, setHoverStream] = React.useState<{
    target: DiscordStreamTarget;
    rect: { top: number; left: number; right: number; bottom: number };
  } | null>(null);
  const hoverTimerRef = React.useRef<number | null>(null);
  const closeHoverTimerRef = React.useRef<number | null>(null);

  const scheduleHoverOpen = (target: DiscordStreamTarget, el: HTMLElement) => {
    if (closeHoverTimerRef.current) {
      window.clearTimeout(closeHoverTimerRef.current);
      closeHoverTimerRef.current = null;
    }
    if (hoverTimerRef.current) window.clearTimeout(hoverTimerRef.current);
    const r = el.getBoundingClientRect();
    const rect = { top: r.top, left: r.left, right: r.right, bottom: r.bottom };
    hoverTimerRef.current = window.setTimeout(() => {
      setHoverStream({ target, rect });
    }, 200);
  };

  const scheduleHoverClose = () => {
    if (hoverTimerRef.current) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    if (closeHoverTimerRef.current) window.clearTimeout(closeHoverTimerRef.current);
    closeHoverTimerRef.current = window.setTimeout(() => {
      setHoverStream(null);
    }, 180);
  };
  const dedupedMembers = React.useMemo(() => {
    const out: MatrixUser[] = [];
    const seen = new Set<string>();
    for (const m of members) {
      if (!m) continue;
      const key = m.discordId ? `dc:${m.discordId}` : `uid:${m.userId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(m);
    }
    return out;
  }, [members]);

  const onlineMembers = dedupedMembers.filter(m => m.presence !== 'offline');
  const offlineMembers = dedupedMembers.filter(m => m.presence === 'offline');

  // Group online members by hoisted role (Owner / Role Groups / Online)
  const groupedOnline = React.useMemo(() => {
    const groups = new Map<string, { label: string; position: number; items: MatrixUser[] }>();
    for (const m of onlineMembers) {
      const effectiveOwnerId = guildOwnerId || roomOwnerId;
      const isOwner = Boolean(m.isOwner || (effectiveOwnerId && (m.discordId === effectiveOwnerId || m.userId === effectiveOwnerId)));
      const key = isOwner ? '__owner__' : m.roleName ? `role_${m.roleName}` : '__online__';
      const label = isOwner ? (isGroupChat ? 'Group Owner' : 'Server Owner') : m.roleName || 'Online';
      const pos = isOwner ? 999999 : m.rolePosition ?? 0;
      if (!groups.has(key)) groups.set(key, { label, position: pos, items: [] });
      groups.get(key)!.items.push(m);
    }
    return Array.from(groups.values()).sort((a, b) => b.position - a.position);
  }, [onlineMembers, guildOwnerId]);

  const resolveVoice = (user: MatrixUser): ActiveVoiceInfo | undefined => {
    if (!activeVoiceByUserId) return undefined;
    return (
      activeVoiceByUserId.get(user.userId) ||
      (user.discordId ? activeVoiceByUserId.get(user.discordId) : undefined)
    );
  };

  return (
    <aside
      aria-label="Members"
      className="hidden lg:flex w-60 h-full bg-[var(--bg-channels)] flex-col py-4 px-2 select-none flex-shrink-0 border-l border-[var(--border-subtle)] overflow-y-auto"
    >
      {/* Role-Grouped Online Sections */}
      {groupedOnline.map(grp => (
        <div key={grp.label} className="mb-4">
          <h3 className="text-[11px] font-semibold text-[var(--text-muted)] uppercase tracking-wider px-2 mb-1">
            {grp.label} — {grp.items.length}
          </h3>
          <div className="space-y-0.5">
            {grp.items.map(user => (
              <MemberItem
                key={user.userId}
                user={user}
                isOwner={Boolean(
                  user.isOwner ||
                    ((guildOwnerId || roomOwnerId) &&
                      (user.discordId === (guildOwnerId || roomOwnerId) ||
                        user.userId === (guildOwnerId || roomOwnerId)))
                )}
                voiceInfo={resolveVoice(user)}
                onJoinVoice={onJoinVoiceById}
                onSelect={() => onSelectUser?.(user)}
                onRing={onRingUser && user.userId !== currentUserId ? () => onRingUser(user) : undefined}
                onHoverStreamStart={
                  user.discordId
                    ? (el, vInfo) =>
                        scheduleHoverOpen(
                          {
                            userId: user.discordId!,
                            username: user.displayName,
                            avatarUrl: user.avatarUrl,
                            guildId: isGroupChat ? undefined : activeGuildDiscordId,
                            channelId: vInfo.roomId.replace(/^!(?:dc|disc)_/, '').replace(/:.*$/, ''),
                            channelName: vInfo.roomName,
                          },
                          el
                        )
                    : undefined
                }
                onHoverStreamEnd={scheduleHoverClose}
              />
            ))}
          </div>
        </div>
      ))}

      {/* Offline Section */}
      {offlineMembers.length > 0 && (
        <div>
          <h3 className="text-[11px] font-semibold text-[var(--text-muted)] uppercase tracking-wider px-2 mb-1">
            Offline — {offlineMembers.length}
          </h3>
          <div className="space-y-0.5">
            {offlineMembers.map(user => (
              <MemberItem
                key={user.userId}
                user={user}
                isOffline
                onSelect={() => onSelectUser?.(user)}
                onRing={onRingUser && user.userId !== currentUserId ? () => onRingUser(user) : undefined}
              />
            ))}
          </div>
        </div>
      )}
      {isGroupChat && onInvitePeople && (
        <div className="mt-auto pt-3 border-t border-[var(--border-subtle)] px-1">
          <button
            type="button"
            onClick={onInvitePeople}
            className="w-full py-2 px-3 rounded-lg bg-[var(--discord-blurple)] hover:bg-[var(--discord-blurple-hover)] text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
          >
            <span>Invite People</span>
          </button>
        </div>
      )}
      {hoverStream && (
        <StreamHoverPreviewCard
          target={hoverStream.target}
          anchorRect={hoverStream.rect}
          placement="left"
          onMouseEnter={() => {
            if (closeHoverTimerRef.current) {
              window.clearTimeout(closeHoverTimerRef.current);
              closeHoverTimerRef.current = null;
            }
          }}
          onMouseLeave={scheduleHoverClose}
          onWatch={t => {
            setHoverStream(null);
            onWatchStream?.(t);
          }}
        />
      )}
    </aside>
  );
});

const MemberItem: React.FC<{
  user: MatrixUser;
  isOffline?: boolean;
  isOwner?: boolean;
  voiceInfo?: ActiveVoiceInfo;
  onJoinVoice?: (roomId: string) => void;
  onSelect?: () => void;
  onRing?: () => void;
  onHoverStreamStart?: (el: HTMLElement, vInfo: ActiveVoiceInfo) => void;
  onHoverStreamEnd?: () => void;
}> = ({
  user,
  isOffline,
  isOwner,
  voiceInfo,
  onJoinVoice,
  onSelect,
  onRing,
  onHoverStreamStart,
  onHoverStreamEnd,
}) => {
  const isBot = Boolean(user.isBot) || user.userId.includes('bot') || user.userId.includes('discordbot');

  return (
    <button
      type="button"
      onClick={onSelect}
      onMouseEnter={e => {
        if (voiceInfo?.hasStream && onHoverStreamStart) {
          onHoverStreamStart(e.currentTarget, voiceInfo);
        }
      }}
      onMouseLeave={() => {
        if (voiceInfo?.hasStream && onHoverStreamEnd) {
          onHoverStreamEnd();
        }
      }}
      aria-label={`${user.displayName}${isOffline ? ' (Offline)' : ''}`}
      style={
        !isOffline && user.nameplateUrl
          ? {
              backgroundImage: `linear-gradient(90deg, rgba(17,19,25,0.88) 0%, rgba(17,19,25,0.45) 100%), url("${normalizeDiscordAssetUrl(user.nameplateUrl)}")`,
              backgroundSize: 'cover',
              backgroundPosition: 'center',
            }
          : undefined
      }
      className="w-full text-left flex items-center gap-3 px-2 py-1.5 rounded-md hover:bg-[var(--bg-item-hover)] focus-visible:bg-[var(--bg-item-hover)] cursor-pointer group transition-colors"
    >
      <div className="relative flex-shrink-0">
        {user.avatarUrl ? (
          <img
            src={user.avatarUrl}
            alt={user.displayName}
            className={`w-8 h-8 rounded-full object-cover ${isOffline ? 'opacity-50' : ''}`}
          />
        ) : (
          <div
            className={`w-8 h-8 rounded-full bg-[var(--discord-blurple)] flex items-center justify-center text-white font-semibold text-xs ${
              isOffline ? 'opacity-50' : ''
            }`}
          >
            {user.displayName.slice(0, 2).toUpperCase()}
          </div>
        )}
        {user.avatarDecorationUrl && (
          <img
            src={normalizeDiscordAssetUrl(user.avatarDecorationUrl)}
            alt=""
            aria-hidden="true"
            className="absolute -inset-1 w-10 h-10 pointer-events-none select-none object-contain"
          />
        )}

        <span className="absolute -bottom-0.5 -right-0.5 z-10">
          <DiscordStatusIcon
            presence={isOffline ? 'offline' : user.presence || 'online'}
            platform={
              isOffline
                ? undefined
                : (user.platforms && user.platforms.includes('mobile')) || user.platform === 'mobile'
                  ? 'mobile'
                  : user.platforms?.[0] || user.platform
            }
            size="sm"
            ringClass="ring-[var(--bg-channels)]"
          />
        </span>
      </div>

      <div className="flex flex-col min-w-0 flex-1">
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            style={!isOffline && user.roleColor ? { color: user.roleColor } : undefined}
            className={`text-sm font-medium truncate ${
              isOffline
                ? 'text-[var(--text-muted)]'
                : 'text-[var(--text-normal)] group-hover:text-[var(--text-header)]'
            }`}
          >
            {user.displayName}
          </span>
          <DiscordGuildTagBadge guildTag={user.guildTag} compact />
          {isOwner && (
            <span title="Server Owner" className="text-amber-400 flex-shrink-0">
              <Crown className="w-3 h-3" />
            </span>
          )}
          {!isOffline &&
            (() => {
              const activeDevs =
                user.platforms && user.platforms.length > 0
                  ? user.platforms
                  : user.platform
                    ? [user.platform]
                    : [];
              if (activeDevs.length === 0) return null;
              return (
                <span className="inline-flex items-center gap-0.5 flex-shrink-0">
                  {activeDevs.includes('desktop') && (
                    <span title="Online on Desktop" className="text-[var(--text-muted)]">
                      <Monitor className="w-3 h-3" />
                    </span>
                  )}
                  {activeDevs.includes('mobile') && (
                    <span title="Online on Mobile" className="text-emerald-400">
                      <Smartphone className="w-3 h-3" />
                    </span>
                  )}
                  {activeDevs.includes('web') && (
                    <span title="Online on Web" className="text-sky-400">
                      <Globe className="w-3 h-3" />
                    </span>
                  )}
                </span>
              );
            })()}
          {isBot && (
            <span className="bg-[var(--discord-blurple)] text-white text-[10px] font-semibold px-1 py-0.2 rounded-[3px] uppercase leading-tight flex-shrink-0">
              APP
            </span>
          )}
        </div>

        {/* In Voice Call Indicator (Discord-style) */}
        {voiceInfo && !isOffline ? (
          <div
            role="button"
            tabIndex={0}
            onClick={(e) => {
              if (onJoinVoice) {
                e.stopPropagation();
                onJoinVoice(voiceInfo.roomId);
              }
            }}
            className="flex items-center gap-1 text-[11px] text-emerald-400 font-medium truncate hover:underline cursor-pointer"
            title={`In voice: ${voiceInfo.roomName} (click to join)`}
          >
            <Volume2 className="w-3 h-3 flex-shrink-0" />
            <span className="truncate">{voiceInfo.roomName}</span>
            {voiceInfo.hasStream && (
              <span className="px-1 rounded bg-rose-500 text-white text-[8px] font-bold uppercase flex-shrink-0">
                LIVE
              </span>
            )}
            {voiceInfo.hasVideo && <Video className="w-3 h-3 text-sky-400 flex-shrink-0" />}
          </div>
        ) : user.currentRoomName && !isOffline ? (
          <div className="flex items-center gap-1 text-[11px] text-[var(--status-online)] font-medium truncate">
            <span className="w-1.5 h-1.5 rounded-full bg-[var(--status-online)] flex-shrink-0" />
            <span className="truncate">in #{user.currentRoomName}</span>
          </div>
        ) : null}

        {/* Live Discord Activity (Spotify, Games, Streaming, Watching) or Custom Status */}
        {!isOffline && user.activityName ? (
          <div
            className={`flex items-center gap-1 text-[11px] truncate ${
              user.activityType === 2 ? 'text-emerald-400' : 'text-[var(--text-muted)]'
            }`}
            title={
              user.activityDetails
                ? `${user.activityName}: ${user.activityDetails}`
                : user.activityName
            }
          >
            {user.activityType === 2 ? (
              <Music className="w-3 h-3 flex-shrink-0 text-emerald-400" />
            ) : (
              <Gamepad2 className="w-3 h-3 flex-shrink-0 text-[var(--text-muted)]" />
            )}
            <span className="truncate">
              {user.activityType === 2
                ? `Listening to ${user.activityName}`
                : user.activityType === 1
                  ? `Streaming ${user.activityName}`
                  : user.activityType === 3
                    ? `Watching ${user.activityName}`
                    : user.activityType === 5
                      ? `Competing in ${user.activityName}`
                      : `Playing ${user.activityName}`}
            </span>
          </div>
        ) : user.statusMsg ? (
          <div className="text-[11px] text-[var(--text-muted)] truncate">
            {user.statusMsg}
          </div>
        ) : null}
      </div>
      {onRing && (
        <span
          role="button"
          tabIndex={0}
          title="Ring to Server"
          onClick={(e) => {
            e.stopPropagation();
            onRing();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.stopPropagation();
              onRing();
            }
          }}
          className="opacity-0 group-hover:opacity-100 p-1 rounded bg-emerald-600/20 hover:bg-emerald-600 text-emerald-400 hover:text-white transition-all flex-shrink-0"
        >
          <PhoneCall className="w-3.5 h-3.5" />
        </span>
      )}
    </button>
  );
};
