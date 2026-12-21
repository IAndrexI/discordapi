import React, { useState, useEffect, useRef } from 'react';
import {
  Hash,
  Volume2,
  Users,
  Search,
  ChevronDown,
  ChevronRight,
  UserPlus,
  Plus,
  Globe,
  PhoneCall,
  Trophy,
  Puzzle,
  Terminal,
  Compass,
  Copy,
  Check,
  MicOff,
  HeadphoneOff,
  X,
  Settings,
  Moon,
  Clock,
  Lock,
  Key,
  BellOff,
  Calendar,
  MonitorPlay,
} from 'lucide-react';
import type { MatrixRoom, DiscordGuild, MatrixUser, VoiceParticipant } from '../types';
import { voiceProxy } from '../services/voiceProxy';
import { matrix } from '../services/matrix';
import {
  DiscordStreamViewerModal,
  StreamHoverPreviewCard,
  type DiscordStreamTarget,
} from './DiscordStreamViewerModal';

function isDiscordRoom(room: MatrixRoom): boolean {
  return Boolean(
    room.isSynced ||
      room.syncSource === 'discord' ||
      room.discordChannelId ||
      room.serverKind === 'discord'
  );
}

function resolveCallParticipant(
  p: { userId: string; username: string; avatarUrl?: string; selfMute?: boolean; selfDeaf?: boolean; selfStream?: boolean },
  members: MatrixUser[] = []
) {
  const uid = String(p.userId || '');
  const matched = members.find(
    m =>
      String(m.discordId || '') === uid ||
      m.userId === `@dc_${uid}:discord.bridge` ||
      (uid.length >= 4 && (String(m.discordId || '').endsWith(uid) || m.userId.includes(uid)))
  );
  const isGeneric = !p.username || /^User\s+\d+$/i.test(p.username.trim());
  return {
    ...p,
    username: (isGeneric && matched?.displayName) || p.username || matched?.displayName || 'Discord User',
    avatarUrl: p.avatarUrl || matched?.avatarUrl,
  };
}

export interface ChannelSidebarProps {
  activeGuild: DiscordGuild | null; // null = DMs / Home
  rooms: MatrixRoom[];
  activeRoomId: string | null;
  onSelectRoom: (roomId: string) => void;
  onJoinVoice: (room: MatrixRoom, options?: { silent?: boolean }) => void;
  onJoinDiscordCall?: (room: MatrixRoom) => void | Promise<void>;
  activeVoiceRoomId: string | null;
  onOpenAddModal?: (tab?: 'server' | 'group' | 'dm') => void;
  onOpenVoiceProxy?: () => void;
  voiceParticipants?: VoiceParticipant[];
  onOpenDiscordHub?: (tab?: 'quests' | 'friends' | 'social' | 'nitro' | 'inbox' | 'discover') => void;
  onOpenEquicord?: () => void;
  onOpenScripts?: () => void;
  onEditChannel?: (channel: MatrixRoom) => void;
  onOpenServerSettings?: (guild: DiscordGuild) => void;
  onOpenDiscordConnect?: () => void;
  onOpenRingModal?: () => void;
  onOpenServerEvents?: () => void;
  onOpenInviteModal?: () => void;
  currentUserId?: string;
  ownDiscordId?: string;
  ownDisplayName?: string;
  ownAvatarUrl?: string;
}

const VOICE_LOUNGE_ROOM: MatrixRoom = {
  id: 'livekit_lounge',
  name: 'Voice Lounge',
  isDirect: false,
  isGroupChat: false,
  isVoice: true,
  members: [],
};

export const ChannelSidebar: React.FC<ChannelSidebarProps> = ({
  activeGuild,
  rooms,
  activeRoomId,
  onSelectRoom,
  onJoinVoice,
  onJoinDiscordCall,
  activeVoiceRoomId,
  onOpenAddModal,
  onOpenVoiceProxy,
  voiceParticipants = [],
  onOpenDiscordHub,
  onOpenEquicord,
  onOpenScripts,
  onEditChannel,
  onOpenServerSettings,
  onOpenDiscordConnect,
  onOpenRingModal,
  onOpenServerEvents,
  onOpenInviteModal,
  currentUserId,
  ownDiscordId,
  ownDisplayName,
  ownAvatarUrl,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [dmScope, setDmScope] = useState<'all' | 'discord' | 'builtin'>('all');
  const [activeStreamTarget, setActiveStreamTarget] = useState<DiscordStreamTarget | null>(null);
  const [hoverStream, setHoverStream] = useState<{
    target: DiscordStreamTarget;
    rect: { top: number; left: number; right: number; bottom: number };
  } | null>(null);
  const hoverTimerRef = useRef<number | null>(null);
  const closeHoverTimerRef = useRef<number | null>(null);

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
  const [joiningDiscordId, setJoiningDiscordId] = useState<string | null>(null);
  const [serverMenuState, setServerMenuState] = useState<{ guildId: string | null; open: boolean }>({
    guildId: activeGuild?.id ?? null,
    open: false,
  });
  const [copiedServerId, setCopiedServerId] = useState(false);
  const [textCollapsed, setTextCollapsed] = useState(false);
  const [voiceCollapsed, setVoiceCollapsed] = useState(false);
  const serverMenuRef = useRef<HTMLDivElement>(null);

  const currentGuildId = activeGuild?.id ?? null;
  const serverMenuOpen = serverMenuState.open && serverMenuState.guildId === currentGuildId;
  const setServerMenuOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    setServerMenuState(prev => {
      const prevOpen = prev.open && prev.guildId === currentGuildId;
      const open = typeof next === 'function' ? next(prevOpen) : next;
      return { guildId: currentGuildId, open };
    });
  };

  useEffect(() => {
    if (!serverMenuOpen) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (serverMenuRef.current && !serverMenuRef.current.contains(event.target as Node)) {
        setServerMenuState(prev => ({ ...prev, open: false }));
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setServerMenuState(prev => ({ ...prev, open: false }));
      }
    };

    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [serverMenuOpen]);

  const handleQuickDiscordCall = async (e: React.MouseEvent, room: MatrixRoom) => {
    e.stopPropagation();
    setJoiningDiscordId(room.id);
    try {
      if (onJoinDiscordCall) {
        await onJoinDiscordCall(room);
      } else {
        await voiceProxy.quickJoinDiscordChannel(room);
      }
    } finally {
      setJoiningDiscordId(null);
    }
  };

  const handleCopyServerId = () => {
    if (!activeGuild) return;
    void navigator.clipboard?.writeText(activeGuild.id)?.catch(() => {});
    setCopiedServerId(true);
    window.setTimeout(() => {
      setCopiedServerId(false);
      setServerMenuOpen(false);
    }, 900);
  };

  // Unified Direct Messages & Group Chats list sorted strictly by last message date (like Discord)
  const unifiedConversations = rooms
    .filter(r => r.isDirect || r.isGroupChat)
    .sort((a, b) => (b.lastMessageTimestamp || 0) - (a.lastMessageTimestamp || 0));

  const filteredConversations = unifiedConversations.filter(conv =>
    conv.name.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const textChannels = activeGuild
    ? activeGuild.channels.filter(c => !c.isVoice && c.id !== 'livekit_lounge')
    : [];

  const guildVoiceChannels = activeGuild
    ? activeGuild.channels.filter(c => c.isVoice && c.id !== 'livekit_lounge')
    : [];

  const allVoiceChannels: MatrixRoom[] = activeGuild
    ? [VOICE_LOUNGE_ROOM, ...guildVoiceChannels]
    : [];

  const isChannelVoiceActive = (ch: MatrixRoom): boolean => {
    if (!activeVoiceRoomId) return false;
    if (ch.id === 'livekit_lounge') {
      return (
        activeVoiceRoomId === 'livekit_lounge' ||
        activeVoiceRoomId === 'Voice Lounge' ||
        activeVoiceRoomId === '🔊 Ultra-Low Latency Voice'
      );
    }
    return activeVoiceRoomId === ch.id || activeVoiceRoomId === ch.name;
  };

  const handleRowKeyDown = (e: React.KeyboardEvent, action: () => void) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      action();
    }
  };

  return (
    <div className="w-60 flex-1 min-h-0 bg-[var(--bg-channels)] flex flex-col select-none border-r border-[var(--border-subtle)]">
      {/* Header */}
      {activeGuild ? (
        <div className="relative flex-shrink-0" ref={serverMenuRef}>
          <button
            type="button"
            onClick={() => setServerMenuOpen(prev => !prev)}
            aria-haspopup="menu"
            aria-expanded={serverMenuOpen}
            aria-label={`${activeGuild.name} server menu`}
            className="w-full h-12 border-b border-[var(--border-subtle)] px-4 flex items-center justify-between font-semibold text-[var(--text-header)] hover:bg-[var(--bg-item-hover)] transition-colors cursor-pointer text-left"
          >
            <span className="truncate text-[15px] font-semibold tracking-tight">
              {activeGuild.name}
            </span>
            {serverMenuOpen ? (
              <X className="w-4 h-4 text-[var(--text-muted)] flex-shrink-0" />
            ) : (
              <ChevronDown className="w-4 h-4 text-[var(--text-muted)] flex-shrink-0" />
            )}
          </button>

          {serverMenuOpen && (
            <div
              className="fixed top-[80px] left-[80px] w-[224px] bg-[var(--bg-popout)] border border-[var(--border-subtle)] rounded-lg shadow-2xl p-1.5 z-[9999] max-h-[calc(100vh/var(--app-zoom,1)-100px)] overflow-y-auto text-xs text-[var(--text-normal)] animate-fadeIn"
              role="menu"
            >
              {onOpenInviteModal && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setServerMenuOpen(false);
                    onOpenInviteModal();
                  }}
                  className="w-full flex items-center justify-between px-2.5 py-1.5 rounded hover:bg-[var(--discord-blurple)] hover:text-white transition-colors cursor-pointer text-left text-[#9aa4ff] font-semibold"
                >
                  <span>Invite People</span>
                  <UserPlus className="w-3.5 h-3.5" />
                </button>
              )}

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setServerMenuOpen(false);
                  onOpenAddModal?.('server');
                }}
                className="w-full flex items-center justify-between px-2.5 py-1.5 rounded hover:bg-[var(--discord-blurple)] hover:text-white transition-colors cursor-pointer text-left"
              >
                <span>Add or Sync Channels</span>
                <Plus className="w-3.5 h-3.5" />
              </button>

              {onOpenScripts && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setServerMenuOpen(false);
                    onOpenScripts();
                  }}
                  className="w-full flex items-center justify-between px-2.5 py-1.5 rounded hover:bg-[var(--discord-blurple)] hover:text-white transition-colors cursor-pointer text-left"
                >
                  <span>Scripts &amp; Bots</span>
                  <Terminal className="w-3.5 h-3.5" />
                </button>
              )}

              {onOpenVoiceProxy && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setServerMenuOpen(false);
                    onOpenVoiceProxy();
                  }}
                  className="w-full flex items-center justify-between px-2.5 py-1.5 rounded hover:bg-[var(--discord-blurple)] hover:text-white transition-colors cursor-pointer text-left"
                >
                  <span>Call Bridge</span>
                  <PhoneCall className="w-3.5 h-3.5" />
                </button>
              )}

              {onOpenDiscordHub && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setServerMenuOpen(false);
                    onOpenDiscordHub('discover');
                  }}
                  className="w-full flex items-center justify-between px-2.5 py-1.5 rounded hover:bg-[var(--discord-blurple)] hover:text-white transition-colors cursor-pointer text-left"
                >
                  <span>Discover Servers</span>
                  <Compass className="w-3.5 h-3.5" />
                </button>
              )}

              {onOpenServerSettings && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setServerMenuOpen(false);
                    onOpenServerSettings(activeGuild);
                  }}
                  className="w-full flex items-center justify-between px-2.5 py-1.5 rounded hover:bg-[var(--discord-blurple)] hover:text-white transition-colors cursor-pointer text-left"
                >
                  <span>Server Settings</span>
                  <Settings className="w-3.5 h-3.5" />
                </button>
              )}

              {onOpenDiscordConnect && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setServerMenuOpen(false);
                    onOpenDiscordConnect();
                  }}
                  className="w-full flex items-center justify-between px-2.5 py-1.5 rounded hover:bg-[var(--discord-blurple)] hover:text-white transition-colors cursor-pointer text-left"
                >
                  <span>Connect Discord</span>
                  <Key className="w-3.5 h-3.5" />
                </button>
              )}

              <div className="h-px bg-[var(--border-subtle)] my-1" />

              <button
                type="button"
                role="menuitem"
                onClick={handleCopyServerId}
                className="w-full flex items-center justify-between px-2.5 py-1.5 rounded hover:bg-[var(--discord-blurple)] hover:text-white transition-colors cursor-pointer text-left"
              >
                <span>{copiedServerId ? 'Copied Server ID' : 'Copy Server ID'}</span>
                {copiedServerId ? (
                  <Check className="w-3.5 h-3.5 text-[var(--status-online)]" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="h-12 border-b border-[var(--border-subtle)] px-2.5 flex items-center flex-shrink-0">
          <div className="w-full bg-[var(--bg-servers)] border border-[var(--border-subtle)] rounded-md px-2 py-1.5 flex items-center gap-2 text-xs text-[var(--text-muted)]">
            <Search className="w-3.5 h-3.5 flex-shrink-0" />
            <input
              type="text"
              placeholder="Search conversations..."
              aria-label="Search conversations"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              className="bg-transparent border-none outline-none w-full text-[var(--text-normal)] placeholder:text-[var(--text-muted)] text-xs"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="text-[var(--text-muted)] hover:text-[var(--text-header)] cursor-pointer"
                aria-label="Clear search"
                title="Clear search"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Main Scrollable List */}
      <div className="flex-1 overflow-y-auto px-2 py-3 space-y-4">
        {activeGuild === null ? (
          // DIRECT MESSAGES / HOME VIEW
          <>
            {/* Home Navigation */}
            <nav aria-label="Home navigation" className="space-y-0.5">
              <button
                type="button"
                onClick={() => onOpenDiscordHub?.('friends')}
                className="w-full flex items-center gap-3 px-2.5 py-2 rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-item-hover)] hover:text-[var(--text-header)] transition-colors text-sm font-medium cursor-pointer"
              >
                <Users className="w-5 h-5 flex-shrink-0" />
                <span className="truncate">Friends</span>
              </button>

              {onOpenDiscordHub && (
                <button
                  type="button"
                  onClick={() => onOpenDiscordHub('quests')}
                  className="w-full flex items-center gap-3 px-2.5 py-2 rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-item-hover)] hover:text-[var(--text-header)] transition-colors text-sm font-medium cursor-pointer"
                >
                  <Trophy className="w-5 h-5 flex-shrink-0" />
                  <span className="truncate">Hub &amp; Quests</span>
                </button>
              )}

              {onOpenEquicord && (
                <button
                  type="button"
                  onClick={onOpenEquicord}
                  className="w-full flex items-center gap-3 px-2.5 py-2 rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-item-hover)] hover:text-[var(--text-header)] transition-colors text-sm font-medium cursor-pointer"
                >
                  <Puzzle className="w-5 h-5 flex-shrink-0" />
                  <span className="truncate">Plugins</span>
                </button>
              )}

              {onOpenVoiceProxy && (
                <button
                  type="button"
                  onClick={onOpenVoiceProxy}
                  className="w-full flex items-center gap-3 px-2.5 py-2 rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-item-hover)] hover:text-[var(--text-header)] transition-colors text-sm font-medium cursor-pointer"
                >
                  <Globe className="w-5 h-5 flex-shrink-0" />
                  <span className="truncate">Call Bridge</span>
                </button>
              )}
            </nav>

            <div className="h-px bg-[var(--border-subtle)] mx-1" />

            {/* Unified Direct Messages & Group Chats (Sorted by Last Message Date like Discord) */}
            <div>
              <div className="flex items-center justify-between px-2 text-[11px] font-semibold text-[var(--text-muted)] uppercase tracking-wider mb-1">
                <span>Direct Messages</span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onOpenAddModal?.('dm')}
                    className="p-0.5 hover:text-[var(--text-header)] rounded transition-colors cursor-pointer"
                    aria-label="New Direct Message"
                    title="New Direct Message"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenAddModal?.('group')}
                    className="p-0.5 hover:text-[var(--text-header)] rounded transition-colors cursor-pointer"
                    aria-label="New Group Chat"
                    title="New Group Chat"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Built-In vs Discord Bridge 1:1 Separation Tabs */}
              <div className="px-2 mb-2 flex items-center gap-1">
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'discord', label: 'Bridge 1:1' },
                    { id: 'builtin', label: 'Built-In' },
                  ] as const
                ).map(tab => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setDmScope(tab.id)}
                    className={`flex-1 py-0.5 rounded text-[10px] font-bold transition-colors cursor-pointer ${
                      dmScope === tab.id
                        ? tab.id === 'discord'
                          ? 'bg-[#5865F2] text-white'
                          : tab.id === 'builtin'
                            ? 'bg-cyan-600 text-white'
                            : 'bg-[var(--bg-item-active)] text-[var(--text-header)]'
                        : 'bg-[var(--bg-servers)] text-[var(--text-muted)] hover:text-[var(--text-normal)]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="space-y-0.5">
                {filteredConversations
                  .filter(conv =>
                    dmScope === 'all'
                      ? true
                      : dmScope === 'discord'
                        ? isDiscordRoom(conv)
                        : !isDiscordRoom(conv)
                  )
                  .map(conv => {
                  const isActive = activeRoomId === conv.id;
                  const isDiscord = isDiscordRoom(conv);

                  if (conv.isGroupChat) {
                    return (
                      <div key={conv.id}>
                      <div
                        role="button"
                        tabIndex={0}
                        aria-current={isActive ? 'page' : undefined}
                        onClick={() => onSelectRoom(conv.id)}
                        onKeyDown={e => handleRowKeyDown(e, () => onSelectRoom(conv.id))}
                        className={`w-full flex items-center gap-3 px-2 py-1.5 rounded-md text-sm transition-colors text-left group cursor-pointer ${
                          isActive
                            ? 'bg-[var(--bg-item-active)] text-[var(--text-header)]'
                            : 'text-[var(--text-muted)] hover:bg-[var(--bg-item-hover)] hover:text-[var(--text-normal)]'
                        }`}
                      >
                        {conv.avatarUrl ? (
                          <img
                            src={conv.avatarUrl}
                            alt={conv.name}
                            className="w-8 h-8 rounded-full object-cover flex-shrink-0"
                          />
                        ) : (
                          <div className="w-8 h-8 rounded-full bg-[var(--discord-blurple)] flex items-center justify-center flex-shrink-0 text-white font-semibold text-xs">
                            {conv.name.slice(0, 2).toUpperCase()}
                          </div>
                        )}
                        <div className="flex-1 min-w-0">
                          <div className="truncate font-medium flex items-center gap-1.5">
                            <span className="truncate">{conv.name}</span>
                            <span
                              className={`text-[9px] px-1 py-0.2 rounded font-bold uppercase flex-shrink-0 ${
                                isDiscord
                                  ? 'bg-[#5865F2]/20 text-[#9aa4ff]'
                                  : 'bg-cyan-500/15 text-cyan-300'
                              }`}
                            >
                              {isDiscord ? 'Discord' : 'Protutech'}
                            </span>
                          </div>
                          <div className="text-[11px] text-[var(--text-muted)] flex items-center gap-1.5">
                            <span>{Math.max(conv.members.length, 2)} Members</span>
                            {conv.activeCall && conv.activeCall.participants.length > 0 && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded-full bg-emerald-500/20 text-emerald-300 font-bold text-[9px] animate-pulse">
                                📞 Call ({conv.activeCall.participants.length})
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-0.5 flex-shrink-0">
                          <button
                            type="button"
                            onClick={e => {
                              e.stopPropagation();
                              onJoinVoice(conv, { silent: true });
                            }}
                            onKeyDown={e => e.stopPropagation()}
                            aria-label={`Start silent call in ${conv.name}`}
                            title="Start Call Silently (No Ring)"
                            className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded hover:bg-white/10 text-amber-400 hover:text-amber-300 transition-opacity cursor-pointer"
                          >
                            <BellOff className="w-3.5 h-3.5" />
                          </button>
                          {isDiscord && (
                            <button
                              type="button"
                              onClick={e => handleQuickDiscordCall(e, conv)}
                              onKeyDown={e => e.stopPropagation()}
                              disabled={joiningDiscordId === conv.id}
                              aria-label={`Join bridged call in ${conv.name}`}
                              title="Join Bridged Call"
                              className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded hover:bg-white/10 text-[var(--text-muted)] hover:text-[var(--text-header)] transition-opacity cursor-pointer"
                            >
                              <PhoneCall className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                      {conv.activeCall && conv.activeCall.participants.length > 0 && (
                        <div className="mt-0.5 space-y-0.5 pb-1 pl-6 pr-2">
                          {conv.activeCall.participants.map(rawP => {
                            const p = resolveCallParticipant(rawP, conv.members);
                            return (
                              <div
                                key={p.userId}
                                onClick={() => onSelectRoom(conv.id)}
                                className="flex items-center gap-2 px-2 py-1 rounded-md hover:bg-[var(--bg-item-hover)] text-[12px] cursor-pointer"
                              >
                                {p.avatarUrl ? (
                                  <img
                                    src={p.avatarUrl}
                                    alt={p.username}
                                    className="w-5 h-5 rounded-full object-cover flex-shrink-0 ring-1 ring-emerald-500/60"
                                  />
                                ) : (
                                  <div className="w-5 h-5 rounded-full bg-emerald-600/80 flex items-center justify-center text-white text-[9px] font-bold flex-shrink-0">
                                    {p.username.slice(0, 2).toUpperCase()}
                                  </div>
                                )}
                                <span className="truncate flex-1 text-emerald-200/90 font-medium">
                                  {p.username}
                                </span>
                                <div className="flex items-center gap-1 flex-shrink-0">
                                  {p.selfStream && (
                                    <button
                                      type="button"
                                      onClick={e => {
                                        e.stopPropagation();
                                        setActiveStreamTarget({
                                          userId: p.userId,
                                          username: p.username,
                                          avatarUrl: p.avatarUrl,
                                          guildId: conv.discordGuildId,
                                          channelId: conv.discordChannelId,
                                          channelName: conv.name,
                                        });
                                      }}
                                      title={`Preview & Watch ${p.username}'s Screen Share`}
                                      className="px-1.5 py-0.2 rounded bg-[var(--status-dnd)] hover:bg-rose-500 text-white text-[8px] font-bold uppercase cursor-pointer"
                                    >
                                      LIVE
                                    </button>
                                  )}
                                  {p.selfMute && <MicOff className="w-3 h-3 text-[var(--text-muted)]" />}
                                  {p.selfDeaf && <HeadphoneOff className="w-3 h-3 text-[var(--status-dnd)]" />}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                      </div>
                    );
                  }

                  const myUserId = matrix.getUserId() || '@andrex:local.protutech';
                  const otherUser: MatrixUser | undefined =
                    conv.members.find(
                      m =>
                        m.userId !== myUserId &&
                        m.userId !== '@andrex:local.protutech' &&
                        !m.userId.includes('discordbot') &&
                        (!isDiscord || m.isDiscordBridged || Boolean(m.discordId))
                    ) ||
                    conv.members.find(
                      m =>
                        m.userId !== myUserId &&
                        m.userId !== '@andrex:local.protutech' &&
                        !m.userId.includes('discordbot')
                    );
                  const presence = otherUser?.presence || 'offline';

                  return (
                    <div key={conv.id}>
                    <div
                      role="button"
                      tabIndex={0}
                      aria-current={isActive ? 'page' : undefined}
                      onClick={() => onSelectRoom(conv.id)}
                      onKeyDown={e => handleRowKeyDown(e, () => onSelectRoom(conv.id))}
                      className={`w-full flex items-center gap-3 px-2 py-1.5 rounded-md text-sm transition-colors text-left group cursor-pointer ${
                        isActive
                          ? 'bg-[var(--bg-item-active)] text-[var(--text-header)]'
                          : 'text-[var(--text-muted)] hover:bg-[var(--bg-item-hover)] hover:text-[var(--text-normal)]'
                      }`}
                    >
                      <div className="relative flex-shrink-0">
                        {conv.avatarUrl ? (
                          <img
                            src={conv.avatarUrl}
                            alt={conv.name}
                            className="w-8 h-8 rounded-full object-cover"
                          />
                        ) : (
                          <div className="w-8 h-8 rounded-full bg-[var(--discord-blurple)] flex items-center justify-center text-white text-xs font-semibold">
                            {conv.name.slice(0, 2).toUpperCase()}
                          </div>
                        )}

                        <span
                          title={
                            presence === 'online'
                              ? 'Online'
                              : presence === 'idle'
                                ? 'Idle'
                                : presence === 'dnd'
                                  ? 'Do Not Disturb'
                                  : 'Offline'
                          }
                          className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full ring-2 ring-[var(--bg-channels)] ${
                            presence === 'online'
                              ? 'bg-[var(--status-online)]'
                              : presence === 'idle'
                              ? 'bg-[var(--status-idle)]'
                              : presence === 'dnd'
                              ? 'bg-[var(--status-dnd)]'
                              : 'bg-[var(--status-offline)]'
                          }`}
                        />
                      </div>

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="truncate font-medium">{conv.name}</span>
                          <span
                            className={`text-[9px] px-1 py-0.2 rounded font-bold uppercase flex-shrink-0 ${
                              isDiscord
                                ? 'bg-[#5865F2]/20 text-[#9aa4ff]'
                                : 'bg-cyan-500/15 text-cyan-300'
                            }`}
                          >
                            {isDiscord ? 'Discord' : 'Protutech'}
                          </span>
                        </div>
                        {conv.activeCall && conv.activeCall.participants.length > 0 ? (
                          <div className="text-[10px] text-emerald-400 font-bold truncate flex items-center gap-1">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse flex-shrink-0" />
                            <span>In Call ({conv.activeCall.participants.length})</span>
                          </div>
                        ) : (otherUser?.statusMsg || conv.topic) ? (
                          <div className="text-[11px] text-[var(--text-muted)] truncate">
                            {otherUser?.statusMsg || conv.topic}
                          </div>
                        ) : null}
                      </div>

                      {isDiscord && (
                        <button
                          type="button"
                          onClick={e => handleQuickDiscordCall(e, conv)}
                          onKeyDown={e => e.stopPropagation()}
                          disabled={joiningDiscordId === conv.id}
                          aria-label={`Join bridged call with ${conv.name}`}
                          title="Join Bridged Call"
                          className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded hover:bg-white/10 text-[var(--text-muted)] hover:text-[var(--text-header)] transition-opacity cursor-pointer flex-shrink-0"
                        >
                          <PhoneCall className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    {conv.activeCall && conv.activeCall.participants.length > 0 && (
                      <div className="mt-0.5 space-y-0.5 pb-1 pl-6 pr-2">
                        {conv.activeCall.participants.map(rawP => {
                          const p = resolveCallParticipant(rawP, conv.members);
                          return (
                            <div
                              key={p.userId}
                              onClick={() => onSelectRoom(conv.id)}
                              className="flex items-center gap-2 px-2 py-1 rounded-md hover:bg-[var(--bg-item-hover)] text-[12px] cursor-pointer"
                            >
                              {p.avatarUrl ? (
                                <img
                                  src={p.avatarUrl}
                                  alt={p.username}
                                  className="w-5 h-5 rounded-full object-cover flex-shrink-0 ring-1 ring-emerald-500/60"
                                />
                              ) : (
                                <div className="w-5 h-5 rounded-full bg-emerald-600/80 flex items-center justify-center text-white text-[9px] font-bold flex-shrink-0">
                                  {p.username.slice(0, 2).toUpperCase()}
                                </div>
                              )}
                              <span className="truncate flex-1 text-emerald-200/90 font-medium">
                                {p.username}
                              </span>
                              <div className="flex items-center gap-1 flex-shrink-0">
                                {p.selfStream && (
                                  <button
                                    type="button"
                                    onClick={e => {
                                      e.stopPropagation();
                                      setActiveStreamTarget({
                                        userId: p.userId,
                                        username: p.username,
                                        avatarUrl: p.avatarUrl,
                                        guildId: conv.discordGuildId,
                                        channelId: conv.discordChannelId,
                                        channelName: conv.name,
                                      });
                                    }}
                                    title={`Preview & Watch ${p.username}'s Screen Share`}
                                    className="px-1 py-0.2 rounded bg-[var(--status-dnd)] hover:bg-rose-500 text-white text-[8px] font-bold uppercase cursor-pointer"
                                  >
                                    LIVE
                                  </button>
                                )}
                                {p.selfMute && <MicOff className="w-3 h-3 text-[var(--text-muted)]" />}
                                {p.selfDeaf && <HeadphoneOff className="w-3 h-3 text-[var(--status-dnd)]" />}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                    </div>
                  );
                })}
              </div>
            </div>
          </>
        ) : (
          // GUILD CHANNELS VIEW
          <>
            {/* Discord Server Events & Live Streams Banner */}
            {onOpenServerEvents && (
              <button
                type="button"
                onClick={onOpenServerEvents}
                className="w-full flex items-center justify-between px-2 py-1.5 mb-2 rounded-md text-[13px] font-medium text-[var(--text-muted)] hover:text-[var(--text-header)] hover:bg-[var(--bg-item-hover)] transition-colors cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-[var(--text-muted)]" />
                  <span>Events</span>
                </span>
                <span className="text-[10px] px-1.5 py-0.2 rounded bg-[#5865f2]/20 text-[#9aa4ff] font-semibold">
                  New
                </span>
              </button>
            )}

            {(() => {
              const liveStreams = allVoiceChannels.flatMap(vc =>
                (vc.activeCall?.participants || [])
                  .filter(p => p.selfStream)
                  .map(p => ({ vc, p }))
              );
              if (liveStreams.length === 0) return null;
              return (
                <div className="mb-3 p-2 rounded-lg bg-rose-500/10 border border-rose-500/30 space-y-1.5">
                  <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-rose-400">
                    <MonitorPlay className="w-3.5 h-3.5 animate-pulse" />
                    <span>Live Streams ({liveStreams.length})</span>
                  </div>
                  {liveStreams.map(({ vc, p }) => (
                    <button
                      key={`${vc.id}_${p.userId}`}
                      type="button"
                      onClick={() =>
                        setActiveStreamTarget({
                          channelId: vc.discordChannelId || vc.id,
                          guildId: vc.discordGuildId || activeGuild?.id,
                          userId: p.userId,
                          username: p.username,
                          streamKey: p.streamKey,
                          channelName: vc.name,
                        })
                      }
                      className="w-full flex items-center justify-between gap-2 px-2 py-1 rounded bg-rose-500/15 hover:bg-rose-500/30 text-white text-xs cursor-pointer transition-colors"
                    >
                      <span className="truncate font-medium">{p.username}</span>
                      <span className="px-1.5 py-0.2 rounded bg-rose-500 text-white text-[9px] font-bold uppercase flex-shrink-0">
                        Watch
                      </span>
                    </button>
                  ))}
                </div>
              );
            })()}

            {/* Text Channels Category */}
            <div>
              <div className="flex items-center justify-between px-1 mb-1">
                <button
                  type="button"
                  aria-expanded={!textCollapsed}
                  onClick={() => setTextCollapsed(prev => !prev)}
                  className="flex items-center gap-1 text-[11px] font-semibold text-[var(--text-muted)] hover:text-[var(--text-header)] uppercase tracking-wider cursor-pointer"
                >
                  {textCollapsed ? (
                    <ChevronRight className="w-3 h-3" />
                  ) : (
                    <ChevronDown className="w-3 h-3" />
                  )}
                  <span>Text Channels</span>
                </button>
                <div className="flex items-center gap-1">
                  {onOpenRingModal && (
                    <button
                      type="button"
                      onClick={onOpenRingModal}
                      className="px-1.5 py-0.5 rounded bg-emerald-600/20 hover:bg-emerald-600 text-[10px] font-bold text-emerald-400 hover:text-white transition-colors cursor-pointer"
                      title="Ring People to this Server"
                    >
                      Ring
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const input = window.prompt(
                        'Enter Discord invite (discord.gg/...) or channel link (discord.com/channels/...):'
                      );
                      if (!input || !input.trim()) return;
                      const customBase = (localStorage.getItem('protutech_custom_server_url') || '').replace(/\/+$/, '');
                      const base = customBase || (window.location.protocol === 'file:' ? 'http://127.0.0.1:4175' : '');
                      const token = localStorage.getItem('protutech_access_token') || '';
                      void fetch(`${base}/api/discord/join`, {
                        method: 'POST',
                        headers: {
                          'Content-Type': 'application/json',
                          ...(token ? { Authorization: `Bearer ${token}` } : {}),
                        },
                        body: JSON.stringify({ input: input.trim() }),
                      })
                        .then(r => r.json())
                        .then((d: { ok?: boolean; roomId?: string; error?: string }) => {
                          if (d?.ok && d.roomId) {
                            onSelectRoom(d.roomId);
                          } else if (d?.error) {
                            window.alert(d.error);
                          }
                        })
                        .catch(() => {});
                    }}
                    className="px-1.5 py-0.5 rounded bg-[var(--discord-blurple)]/20 hover:bg-[var(--discord-blurple)] text-[10px] font-bold text-[var(--accent-cyan)] hover:text-white transition-colors cursor-pointer"
                    title="Join Discord Invite or Channel URL"
                  >
                    Join
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenAddModal?.('server')}
                    className="p-0.5 text-[var(--text-muted)] hover:text-[var(--text-header)] transition-colors cursor-pointer"
                    aria-label="Add Channel"
                    title="Add Channel"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {!textCollapsed && (
                <div className="space-y-0.5">
                  {textChannels.map(ch => {
                    const isActive = activeRoomId === ch.id;
                    const isBridgedCh =
                      ch.isSynced || ch.syncSource === 'discord' || Boolean(ch.discordChannelId);
                    const cleanName = ch.name.replace(/^#/, '');
                    return (
                      <div
                        key={ch.id}
                        role="button"
                        tabIndex={0}
                        aria-current={isActive ? 'page' : undefined}
                        onClick={() => onSelectRoom(ch.id)}
                        onKeyDown={e => handleRowKeyDown(e, () => onSelectRoom(ch.id))}
                        className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-md text-sm transition-colors text-left group cursor-pointer ${
                          isActive
                            ? 'bg-[var(--bg-item-active)] text-[var(--text-header)] font-medium'
                            : 'text-[var(--text-muted)] hover:bg-[var(--bg-item-hover)] hover:text-[var(--text-normal)]'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          {ch.isPrivate ? (
                            <Lock className="w-3.5 h-3.5 text-amber-400 flex-shrink-0" />
                          ) : (
                            <Hash className="w-4 h-4 text-[var(--text-muted)] flex-shrink-0" />
                          )}
                          <span className="truncate">{cleanName}</span>
                          {ch.nsfw && (
                            <span className="px-1 py-0.2 rounded bg-rose-500/20 text-rose-300 text-[9px] font-bold flex-shrink-0">
                              18+
                            </span>
                          )}
                          {(ch.slowmodeSeconds || 0) > 0 && (
                            <span
                              title={`Slowmode: ${ch.slowmodeSeconds}s`}
                              className="flex items-center gap-0.5 text-[10px] text-indigo-300 flex-shrink-0"
                            >
                              <Clock className="w-3 h-3" />
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-0.5 flex-shrink-0">
                          {onEditChannel && (
                            <button
                              type="button"
                              onClick={e => {
                                e.stopPropagation();
                                onEditChannel(ch);
                              }}
                              onKeyDown={e => e.stopPropagation()}
                              aria-label={`Edit channel ${cleanName}`}
                              title="Edit Channel"
                              className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded hover:bg-white/10 text-[var(--text-muted)] hover:text-[var(--text-header)] transition-opacity cursor-pointer"
                            >
                              <Settings className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {isBridgedCh && (
                            <button
                              type="button"
                              onClick={e => handleQuickDiscordCall(e, ch)}
                              onKeyDown={e => e.stopPropagation()}
                              disabled={joiningDiscordId === ch.id}
                              aria-label={`Join bridged call for ${cleanName}`}
                              title="Join Bridged Call"
                              className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded hover:bg-white/10 text-[var(--text-muted)] hover:text-[var(--text-header)] transition-opacity flex-shrink-0 cursor-pointer"
                            >
                              <PhoneCall className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Voice Channels Category */}
            <div>
              <div className="flex items-center justify-between px-1 mb-1">
                <button
                  type="button"
                  aria-expanded={!voiceCollapsed}
                  onClick={() => setVoiceCollapsed(prev => !prev)}
                  className="flex items-center gap-1 text-[11px] font-semibold text-[var(--text-muted)] hover:text-[var(--text-header)] uppercase tracking-wider cursor-pointer"
                >
                  {voiceCollapsed ? (
                    <ChevronRight className="w-3 h-3" />
                  ) : (
                    <ChevronDown className="w-3 h-3" />
                  )}
                  <span>Voice Channels</span>
                </button>
              </div>

              {!voiceCollapsed && (
                <div className="space-y-0.5">
                  {allVoiceChannels.map(ch => {
                    const isVoiceActive = isChannelVoiceActive(ch);
                    const isJoining = joiningDiscordId === ch.id;
                    const isLounge = ch.id === 'livekit_lounge';
                    return (
                      <div key={ch.id}>
                        <div
                          role="button"
                          tabIndex={0}
                          aria-current={isVoiceActive ? 'true' : undefined}
                          onClick={() => onJoinVoice(ch)}
                          onKeyDown={e => handleRowKeyDown(e, () => onJoinVoice(ch))}
                          className={`w-full flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-md text-sm transition-colors text-left group cursor-pointer ${
                            isVoiceActive
                              ? 'bg-[var(--bg-item-active)] text-[var(--text-header)] font-medium'
                              : 'text-[var(--text-muted)] hover:bg-[var(--bg-item-hover)] hover:text-[var(--text-normal)]'
                          }`}
                            title={
                            isLounge
                              ? 'Join Voice Lounge'
                              : 'Join Voice Channel'
                          }
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            {ch.isAfkChannel ? (
                              <Moon className="w-4 h-4 text-amber-400 flex-shrink-0" />
                            ) : (
                              <Volume2
                                className={`w-4 h-4 flex-shrink-0 ${
                                  isVoiceActive ? 'text-[var(--status-online)]' : 'text-[var(--text-muted)]'
                                }`}
                              />
                            )}
                            <span className="truncate">{ch.name}</span>
                          </div>

                          <div className="flex items-center gap-1 flex-shrink-0">
                            {ch.bitrate && (
                              <span className="text-[10px] font-mono text-[#949ba4] hidden sm:inline">
                                {ch.bitrate}k
                              </span>
                            )}
                            {(ch.userLimit || 0) > 0 && (
                              <span className="px-1.5 py-0.5 rounded bg-[#1e212b] border border-[#2d323e] text-[10px] font-mono text-[#b5bac1]">
                                {isVoiceActive
                                  ? voiceParticipants.length
                                  : ch.activeCall?.participants.length || 0}
                                /{ch.userLimit}
                              </span>
                            )}
                            {!isVoiceActive &&
                              ch.activeCall &&
                              ch.activeCall.participants.length > 0 &&
                              !(ch.userLimit || 0) && (
                                <span className="px-1.5 py-0.2 rounded-full bg-emerald-500/20 text-emerald-300 text-[10px] font-bold">
                                  {ch.activeCall.participants.length}
                                </span>
                              )}
                            {onEditChannel && !isLounge && (
                              <button
                                type="button"
                                onClick={e => {
                                  e.stopPropagation();
                                  onEditChannel(ch);
                                }}
                                onKeyDown={e => e.stopPropagation()}
                                aria-label={`Edit voice channel ${ch.name}`}
                                title="Edit Channel"
                                className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded hover:bg-white/10 text-[var(--text-muted)] hover:text-[var(--text-header)] transition-opacity cursor-pointer"
                              >
                                <Settings className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {!isLounge && (
                              <button
                                type="button"
                                onClick={e => handleQuickDiscordCall(e, ch)}
                                onKeyDown={e => e.stopPropagation()}
                                disabled={isJoining}
                                aria-label={`Join bridged call in ${ch.name}`}
                                title="Join Bridged Call"
                                className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded hover:bg-white/10 text-[var(--text-muted)] hover:text-[var(--text-header)] transition-opacity flex-shrink-0 cursor-pointer"
                              >
                                <PhoneCall className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Nested Unified Voice Channel Participants (Discord + LiveKit deduplicated) */}
                        {(() => {
                          const normalizeName = (s?: string) => (s || '').trim().toLowerCase();
                          const discordParticipants = (ch.activeCall?.participants || []).map(p =>
                            resolveCallParticipant(p, ch.members)
                          );
                          const unified: Array<{
                            key: string;
                            username: string;
                            avatarUrl?: string;
                            isSpeaking: boolean;
                            isMuted: boolean;
                            isDeafened: boolean;
                            hasScreenShare: boolean;
                            streamTarget?: DiscordStreamTarget;
                          }> = discordParticipants.map(p => ({
                            key: `dc_${p.userId}`,
                            username: p.username,
                            avatarUrl:
                              ownDiscordId && String(p.userId) === String(ownDiscordId)
                                ? ownAvatarUrl || p.avatarUrl
                                : p.avatarUrl,
                            isSpeaking: false,
                            isMuted: Boolean(p.selfMute),
                            isDeafened: Boolean(p.selfDeaf),
                            hasScreenShare: Boolean(p.selfStream),
                            streamTarget: p.selfStream
                              ? {
                                  userId: p.userId,
                                  username: p.username,
                                  avatarUrl: p.avatarUrl,
                                  guildId: ch.discordGuildId,
                                  channelId: ch.discordChannelId,
                                  channelName: ch.name,
                                }
                              : undefined,
                          }));

                          if (isVoiceActive && voiceParticipants.length > 0) {
                            for (const vp of voiceParticipants) {
                              const isLocalSelf = Boolean(
                                currentUserId && vp.identity === currentUserId
                              );
                              const vpNameNorm = normalizeName(
                                isLocalSelf ? ownDisplayName || vp.name : vp.name
                              );
                              const matchIdx = unified.findIndex(u => {
                                const rawDcId = u.key.replace(/^dc_/, '');
                                if (isLocalSelf && ownDiscordId && rawDcId === String(ownDiscordId)) {
                                  return true;
                                }
                                if (
                                  vp.identity === `@dc_${rawDcId}:discord.bridge` ||
                                  vp.identity === rawDcId
                                ) {
                                  return true;
                                }
                                return Boolean(vpNameNorm && normalizeName(u.username) === vpNameNorm);
                              });
                              const talking = Boolean(vp.isSpeaking && !vp.isMuted);
                              if (matchIdx >= 0) {
                                const existing = unified[matchIdx];
                                unified[matchIdx] = {
                                  ...existing,
                                  isSpeaking: talking,
                                  isMuted: Boolean(existing.isMuted || vp.isMuted),
                                  isDeafened: Boolean(existing.isDeafened || vp.isDeafened),
                                  hasScreenShare: Boolean(existing.hasScreenShare || vp.hasScreenShare),
                                  avatarUrl:
                                    existing.avatarUrl || (isLocalSelf ? ownAvatarUrl : undefined),
                                };
                              } else {
                                unified.push({
                                  key: `lk_${vp.identity}`,
                                  username: isLocalSelf ? ownDisplayName || vp.name : vp.name,
                                  avatarUrl: isLocalSelf ? ownAvatarUrl : undefined,
                                  isSpeaking: talking,
                                  isMuted: Boolean(vp.isMuted),
                                  isDeafened: Boolean(vp.isDeafened),
                                  hasScreenShare: Boolean(vp.hasScreenShare),
                                });
                              }
                            }
                          }

                          if (unified.length === 0) return null;

                          return (
                            <div className="mt-0.5 space-y-0.5 pb-1">
                              {unified.map(u => {
                                const initials = (u.username || 'U').slice(0, 2).toUpperCase();
                                return (
                                  <div
                                    key={u.key}
                                    onMouseEnter={e => {
                                      if (u.streamTarget) {
                                        scheduleHoverOpen(u.streamTarget, e.currentTarget);
                                      }
                                    }}
                                    onMouseLeave={() => {
                                      if (u.streamTarget) scheduleHoverClose();
                                    }}
                                    className="pl-7 pr-2 py-1 flex items-center gap-2 rounded-md hover:bg-[var(--bg-item-hover)] text-[13px]"
                                  >
                                    {u.avatarUrl ? (
                                      <img
                                        src={u.avatarUrl}
                                        alt={u.username}
                                        className={`w-6 h-6 rounded-full object-cover flex-shrink-0 transition-shadow ${
                                          u.isSpeaking ? 'ring-2 ring-[var(--status-online)]' : ''
                                        }`}
                                      />
                                    ) : (
                                      <div
                                        className={`w-6 h-6 rounded-full bg-[var(--discord-blurple)] flex items-center justify-center text-white text-[10px] font-bold flex-shrink-0 transition-shadow ${
                                          u.isSpeaking ? 'ring-2 ring-[var(--status-online)]' : ''
                                        }`}
                                      >
                                        {initials}
                                      </div>
                                    )}
                                    <span
                                      className={`truncate flex-1 ${
                                        u.isSpeaking
                                          ? 'text-[var(--text-header)] font-medium'
                                          : 'text-[var(--text-normal)]'
                                      }`}
                                    >
                                      {u.username}
                                    </span>
                                    <div className="flex items-center gap-1 flex-shrink-0">
                                      {u.hasScreenShare &&
                                        (u.streamTarget ? (
                                          <button
                                            type="button"
                                            onClick={e => {
                                              e.stopPropagation();
                                              setActiveStreamTarget(u.streamTarget!);
                                            }}
                                            title={`Preview & Watch ${u.username}'s Screen Share`}
                                            className="px-1.5 py-0.2 rounded bg-[var(--status-dnd)] hover:bg-rose-500 text-white text-[9px] font-bold uppercase leading-tight cursor-pointer"
                                          >
                                            LIVE
                                          </button>
                                        ) : (
                                          <span className="px-1 py-0.2 rounded bg-[var(--status-dnd)] text-white text-[9px] font-bold uppercase leading-tight">
                                            LIVE
                                          </span>
                                        ))}
                                      {u.isMuted && (
                                        <MicOff className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                                      )}
                                      {u.isDeafened && (
                                        <HeadphoneOff className="w-3.5 h-3.5 text-[var(--status-dnd)]" />
                                      )}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          );
                        })()}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}
      </div>
      {/* Hover-to-Preview Floating Card */}
      {hoverStream && (
        <StreamHoverPreviewCard
          target={hoverStream.target}
          anchorRect={hoverStream.rect}
          placement="right"
          onMouseEnter={() => {
            if (closeHoverTimerRef.current) {
              window.clearTimeout(closeHoverTimerRef.current);
              closeHoverTimerRef.current = null;
            }
          }}
          onMouseLeave={scheduleHoverClose}
          onWatch={t => {
            setHoverStream(null);
            setActiveStreamTarget(t);
          }}
        />
      )}
      {/* Discord Screen Share Live Preview & Viewer Modal */}
      <DiscordStreamViewerModal
        target={activeStreamTarget}
        onClose={() => setActiveStreamTarget(null)}
      />
    </div>
  );
};
