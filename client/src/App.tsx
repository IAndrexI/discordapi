import React, { useState, useEffect, useRef, useCallback, lazy, Suspense } from 'react';
import { TitleBar } from './components/TitleBar';
import { ServerRail } from './components/ServerRail';
import { ChannelSidebar } from './components/ChannelSidebar';
import { ChatArea } from './components/ChatArea';
import { VoicePanel } from './components/VoicePanel';
import { UserBar } from './components/UserBar';
import { VoiceStage } from './components/VoiceStage';
import { SharedBrowserStage } from './components/SharedBrowserStage';
import { MemberList } from './components/MemberList';
import { ServerRingModal, IncomingServerRingBanner, type ServerRingEvent } from './components/ServerRingOverlay';
import {
  DiscordStreamViewerModal,
  InlineDiscordStreamPlayer,
  type DiscordStreamTarget,
} from './components/DiscordStreamViewerModal';
import type { SettingsTab } from './components/SettingsModal';
import { LoginModal } from './components/LoginModal';
import type { AddModalTab } from './components/AddConversationModal';
import {
  DiscordCallWarningModal,
  isDiscordLatencyWarningSuppressed,
} from './components/DiscordCallWarningModal';
import { clipsService } from './services/clips';
import { EmbeddedActivityStage, type ActivityItem } from './components/ActivityModal';
import { InGameOverlay } from './components/InGameOverlay';
import { VoiceTranslatorOverlay } from './components/VoiceTranslatorOverlay';
import type { DiscordHubTab } from './components/DiscordHubModal';
import { useAutoUpdater } from './hooks/useAutoUpdater';
import { Plus, Hash, Volume2, X, Sparkles, AlertCircle } from 'lucide-react';

const SettingsModal = lazy(() => import('./components/SettingsModal').then(m => ({ default: m.SettingsModal })));
const QuickSwitcherModal = lazy(() => import('./components/QuickSwitcherModal').then(m => ({ default: m.QuickSwitcherModal })));
const AddConversationModal = lazy(() => import('./components/AddConversationModal').then(m => ({ default: m.AddConversationModal })));
const ChannelSettingsModal = lazy(() => import('./components/ChannelSettingsModal').then(m => ({ default: m.ChannelSettingsModal })));
const ServerSettingsModal = lazy(() => import('./components/ServerSettingsModal').then(m => ({ default: m.ServerSettingsModal })));
const DiscordConnectModal = lazy(() => import('./components/DiscordConnectModal').then(m => ({ default: m.DiscordConnectModal })));
const DiscordNativeEmbed = lazy(() => import('./components/DiscordNativeEmbed').then(m => ({ default: m.DiscordNativeEmbed })));
const ClipsModal = lazy(() => import('./components/ClipsModal').then(m => ({ default: m.ClipsModal })));
const ClipperModal = lazy(() => import('./components/ClipperModal').then(m => ({ default: m.ClipperModal })));
const AiAgentModal = lazy(() => import('./components/AiAgentModal').then(m => ({ default: m.AiAgentModal })));
const AdminControlsModal = lazy(() => import('./components/AdminControlsModal').then(m => ({ default: m.AdminControlsModal })));
const MiniNotepadDrawer = lazy(() => import('./components/MiniNotepadDrawer').then(m => ({ default: m.MiniNotepadDrawer })));
const MusicAppsModal = lazy(() => import('./components/MusicAppsModal').then(m => ({ default: m.MusicAppsModal })));
const ActivityModal = lazy(() => import('./components/ActivityModal').then(m => ({ default: m.ActivityModal })));
const UserProfileModal = lazy(() => import('./components/UserProfileModal').then(m => ({ default: m.UserProfileModal })));
const MinecraftConsoleModal = lazy(() => import('./components/MinecraftConsoleModal').then(m => ({ default: m.MinecraftConsoleModal })));
const VoiceProxyModal = lazy(() => import('./components/VoiceProxyModal').then(m => ({ default: m.VoiceProxyModal })));
const MicrosoftStoreModal = lazy(() => import('./components/MicrosoftStoreModal').then(m => ({ default: m.MicrosoftStoreModal })));
const DiscordHubModal = lazy(() => import('./components/DiscordHubModal').then(m => ({ default: m.DiscordHubModal })));
const EquicordModal = lazy(() => import('./components/EquicordModal').then(m => ({ default: m.EquicordModal })));
const ScriptingModal = lazy(() => import('./components/ScriptingModal').then(m => ({ default: m.ScriptingModal })));
const LargeFileShareModal = lazy(() => import('./components/LargeFileShareModal').then(m => ({ default: m.LargeFileShareModal })));
const SoundboardPopover = lazy(() => import('./components/SoundboardPopover').then(m => ({ default: m.SoundboardPopover })));
const TeamSpeakLayout = lazy(() => import('./components/TeamSpeakLayout').then(m => ({ default: m.TeamSpeakLayout })));
const WebcamBackgroundModal = lazy(() => import('./components/WebcamBackgroundModal').then(m => ({ default: m.WebcamBackgroundModal })));
const GameHubModal = lazy(() => import('./components/GameHubModal').then(m => ({ default: m.GameHubModal })));
const FoodHubModal = lazy(() => import('./components/FoodHubModal').then(m => ({ default: m.FoodHubModal })));
const SuggestionsModal = lazy(() => import('./components/SuggestionsModal').then(m => ({ default: m.SuggestionsModal })));
const BotBuilderModal = lazy(() => import('./components/BotBuilderModal').then(m => ({ default: m.BotBuilderModal })));
const ActivityTrackerModal = lazy(() => import('./components/ActivityTrackerModal').then(m => ({ default: m.ActivityTrackerModal })));
const ServerEventsModal = lazy(() => import('./components/ServerEventsModal').then(m => ({ default: m.ServerEventsModal })));
const InviteModal = lazy(() => import('./components/InviteModal').then(m => ({ default: m.InviteModal })));

import { matrix } from './services/matrix';
import { livekit } from './services/livekit';
import { voiceProxy } from './services/voiceProxy';
import { desktopBridge } from './services/desktopBridge';
import { overlayService } from './services/overlay';
import { userProfileService, type UserProfileCustomizations } from './services/userProfile';
import { vencord } from './services/vencord';
import { scriptEngine } from './services/scriptEngine';
import { zoomService } from './services/zoom';
import { soundboardService } from './services/soundboard';
import { activityTracker } from './services/activityTracker';
import { hotkeysService } from './services/hotkeys';
import { mediaPrefs } from './services/mediaPrefs';
import type {
  MatrixRoom,
  DiscordGuild,
  MatrixMessage,
  VoiceParticipant,
  MatrixUser,
  EngineMode,
  SoundboardPlayEvent,
} from './types';

interface MatrixModeBridge {
  getEngineMode?: () => EngineMode;
  setEngineMode?: (mode: EngineMode) => void;
}

function readInitialEngineMode(): EngineMode {
  try {
    const ext = matrix as unknown as MatrixModeBridge;
    const fromMatrix = ext.getEngineMode?.();
    if (fromMatrix) return fromMatrix;
    const saved = localStorage.getItem('protutech_engine_mode') as EngineMode | null;
    if (saved === 'hybrid' || saved === 'proprietary' || saved === 'discord_proxy') {
      return saved;
    }
  } catch {
    // Ignore storage failures
  }
  return 'hybrid';
}

const DEFAULT_GUEST_ROOMS: MatrixRoom[] = [
  {
    id: 'guest_welcome',
    name: 'welcome-sandbox',
    topic: 'Sandbox chat — type a message or /ping.',
    isDirect: false,
    isGroupChat: false,
    serverKind: 'proprietary',
    members: [
      {
        userId: '@protutech_bot:local.protutech',
        displayName: 'Protutech Bot',
        presence: 'online',
        statusMsg: 'Echo Test (8ms)',
      },
      {
        userId: '@guest:local.protutech',
        displayName: 'Guest (You)',
        presence: 'online',
        statusMsg: 'Sandbox Mode',
      },
    ],
  },
  {
    id: 'guest_voice_loopback',
    name: '🎙️-voice-loopback-test',
    topic: 'Test mic loopback, camera, and screen share.',
    isDirect: false,
    isGroupChat: false,
    isVoice: true,
    serverKind: 'proprietary',
    members: [
      {
        userId: '@guest:local.protutech',
        displayName: 'Guest (You)',
        presence: 'online',
      },
    ],
  },
  {
    id: 'guest_video_test',
    name: '📹-video-test',
    topic: 'Test live camera preview and virtual backgrounds.',
    isDirect: false,
    isGroupChat: false,
    isVoice: true,
    serverKind: 'proprietary',
    members: [
      {
        userId: '@guest:local.protutech',
        displayName: 'Guest (You)',
        presence: 'online',
      },
    ],
  },
];

const DEFAULT_GUEST_GUILD: DiscordGuild = {
  id: 'guest_demo_server',
  name: 'Guest Sandbox',
  channels: DEFAULT_GUEST_ROOMS,
  hasVoice: true,
  serverKind: 'proprietary',
  isProprietary: true,
};

const DEFAULT_GUEST_MESSAGES: MatrixMessage[] = [
  {
    id: 'gmsg_1',
    roomId: 'guest_welcome',
    sender: '@protutech_bot:local.protutech',
    senderName: 'Protutech Bot',
    body: 'Welcome to Protutech Sandbox. Local chat, voice, camera preview, screen share, and file tools are active.',
    timestamp: Date.now() - 30000,
    source: 'app',
  },
  {
    id: 'gmsg_2',
    roomId: 'guest_welcome',
    sender: '@protutech_bot:local.protutech',
    senderName: 'Protutech Bot',
    body: 'Try `/ping`, `/roll 20`, or open Tools in the top bar.',
    timestamp: Date.now() - 15000,
    source: 'app',
  },
];

function isAdminEditionEnabled(): boolean {
  try {
    if (typeof navigator !== 'undefined' && navigator.userAgent.includes('ProtutechAdminEdition')) {
      return true;
    }
    if (import.meta.env.VITE_APP_EDITION === 'admin') {
      return true;
    }
    if (
      typeof window !== 'undefined' &&
      Boolean((window as unknown as { electronAPI?: { isElectron?: boolean } }).electronAPI?.isElectron)
    ) {
      return true;
    }
    if (typeof localStorage !== 'undefined' && localStorage.getItem('protutech_admin_unlocked') === '1') {
      return true;
    }
  } catch {
    // Ignore storage/env access errors
  }
  return false;
}

function isProprietaryGuild(guild: DiscordGuild): boolean {
  if (guild.serverKind === 'proprietary' || guild.isProprietary) return true;
  if (guild.serverKind === 'discord' || guild.isAlwaysSynced) return false;
  const lower = `${guild.id} ${guild.name}`.toLowerCase();
  return !lower.includes('discord') && !lower.includes('bridged');
}

function buildTempRoom(
  name: string,
  channelType: 'text' | 'voice',
  guildId: string
): MatrixRoom {
  return {
    id: `temp_${Date.now()}`,
    name,
    topic: 'Ephemeral channel — will disappear when this browser tab is closed',
    isDirect: false,
    isGroupChat: false,
    isVoice: channelType === 'voice',
    guildId,
    guildName: 'Temporary Session',
    serverKind: 'proprietary',
    members: [
      {
        userId: '@guest:local.protutech',
        displayName: 'Guest Sampler (You)',
        presence: 'online',
      },
    ],
  };
}

function getInitialHydration(): {
  rooms: MatrixRoom[];
  guilds: DiscordGuild[];
  activeGuildId: string | null;
  activeRoomId: string | null;
  messages: MatrixMessage[];
} {
  const isGuest =
    typeof sessionStorage !== 'undefined' &&
    sessionStorage.getItem('protutech_guest_mode') === 'true';

  if (isGuest) {
    const savedTempRooms = sessionStorage.getItem('protutech_temp_rooms');
    const tempRooms: MatrixRoom[] = savedTempRooms ? JSON.parse(savedTempRooms) : [];
    const allRooms = [...DEFAULT_GUEST_ROOMS, ...tempRooms];
    return {
      rooms: allRooms,
      guilds: [{ ...DEFAULT_GUEST_GUILD, channels: allRooms }],
      activeGuildId: 'guest_demo_server',
      activeRoomId: 'guest_welcome',
      messages: DEFAULT_GUEST_MESSAGES,
    };
  }

  if (!matrix.isAuthenticated()) {
    return {
      rooms: [],
      guilds: [],
      activeGuildId: null,
      activeRoomId: null,
      messages: [],
    };
  }

  const cached = matrix.getCachedRooms();
  let savedGuild: string | null = null;
  let savedRoom: string | null = null;
  try {
    savedGuild = localStorage.getItem('protutech_last_guild_id');
    savedRoom = localStorage.getItem('protutech_last_room_id');
  } catch {
    // Ignore storage read errors
  }

  let initialGuildId: string | null = null;
  let initialRoomId: string | null = null;

  if (savedGuild === '__dms__') {
    initialGuildId = null;
    const dmMatch = savedRoom ? cached.rooms.find(r => r.id === savedRoom) : undefined;
    initialRoomId =
      dmMatch?.id ||
      cached.rooms.find(r => r.isDirect || r.isGroupChat)?.id ||
      cached.rooms[0]?.id ||
      null;
  } else if (savedGuild && cached.guilds.some(g => g.id === savedGuild)) {
    initialGuildId = savedGuild;
    const g = cached.guilds.find(gd => gd.id === savedGuild)!;
    const roomInGuild = savedRoom ? g.channels.find(c => c.id === savedRoom) : undefined;
    initialRoomId =
      roomInGuild?.id ||
      g.channels.find(c => !c.isVoice && c.id !== 'livekit_lounge')?.id ||
      g.channels[0]?.id ||
      null;
  } else if (savedRoom && cached.rooms.some(r => r.id === savedRoom)) {
    const rm = cached.rooms.find(r => r.id === savedRoom)!;
    initialRoomId = rm.id;
    initialGuildId =
      rm.guildId ||
      cached.guilds.find(g => g.channels.some(c => c.id === rm.id))?.id ||
      null;
  } else {
    initialRoomId = cached.rooms[0]?.id || null;
    initialGuildId =
      cached.rooms[0]?.guildId ||
      cached.guilds.find(g => g.channels.some(c => c.id === initialRoomId))?.id ||
      cached.guilds[0]?.id ||
      null;
  }

  const initialMessages = initialRoomId ? matrix.getCachedMessages(initialRoomId) : [];

  return {
    rooms: cached.rooms,
    guilds: cached.guilds,
    activeGuildId: initialGuildId,
    activeRoomId: initialRoomId,
    messages: initialMessages,
  };
}

export const App: React.FC = () => {
  const [initialHydration] = useState(getInitialHydration);

  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(matrix.isAuthenticated());
  const [isGuestMode, setIsGuestMode] = useState<boolean>(() => {
    return (
      typeof sessionStorage !== 'undefined' &&
      sessionStorage.getItem('protutech_guest_mode') === 'true'
    );
  });
  const [engineMode, setEngineMode] = useState<EngineMode>(readInitialEngineMode);

  const [isCreateTempChannelOpen, setIsCreateTempChannelOpen] = useState(false);
  const [tempChannelName, setTempChannelName] = useState('');
  const [tempChannelType, setTempChannelType] = useState<'text' | 'voice'>('text');
  const [tempChannelError, setTempChannelError] = useState<string | null>(null);

  const [rooms, setRooms] = useState<MatrixRoom[]>(initialHydration.rooms);
  const [guilds, setGuilds] = useState<DiscordGuild[]>(initialHydration.guilds);
  const [activeGuildId, setActiveGuildId] = useState<string | null>(initialHydration.activeGuildId);
  const [activeRoomId, setActiveRoomId] = useState<string | null>(initialHydration.activeRoomId);
  const [messages, setMessages] = useState<MatrixMessage[]>(initialHydration.messages);

  // Voice state
  const [voiceParticipants, setVoiceParticipants] = useState<VoiceParticipant[]>([]);
  const [rtcPing, setRtcPing] = useState<number>(14);
  const [activeVoiceRoom, setActiveVoiceRoom] = useState<string | null>(null);

  // Profile state
  const [userProfile, setUserProfile] = useState<UserProfileCustomizations>(() =>
    userProfileService.getProfile()
  );

  // UI toggles & Modals
  const [showMemberList, setShowMemberList] = useState(true);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isQuickSwitcherOpen, setIsQuickSwitcherOpen] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsQuickSwitcherOpen(prev => !prev);
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        setIsNotepadOpen(prev => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTab>('themes');
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [addModalTab, setAddModalTab] = useState<AddModalTab>('server');
  const [isActivityModalOpen, setIsActivityModalOpen] = useState(false);
  const [activeActivity, setActiveActivity] = useState<ActivityItem | null>(null);
  const [selectedProfileUser, setSelectedProfileUser] = useState<MatrixUser | null>(null);
  const [isMinecraftConsoleOpen, setIsMinecraftConsoleOpen] = useState(false);
  const [isVoiceProxyOpen, setIsVoiceProxyOpen] = useState(false);
  const [isStoreModalOpen, setIsStoreModalOpen] = useState(false);

  // Newly wired Hubs, Scripts, Large Files, & Co-Browse
  const [isDiscordHubOpen, setIsDiscordHubOpen] = useState(false);
  const [discordHubTab, setDiscordHubTab] = useState<DiscordHubTab>('quests');
  const [isEquicordOpen, setIsEquicordOpen] = useState(false);
  const [isScriptsOpen, setIsScriptsOpen] = useState(false);
  const [isLargeFileModalOpen, setIsLargeFileModalOpen] = useState(false);
  const [isCoBrowseOpen, setIsCoBrowseOpen] = useState(false);
  const [isClipperOpen, setIsClipperOpen] = useState(false);
  const [isAiAgentOpen, setIsAiAgentOpen] = useState(false);
  const [isAdminModalOpen, setIsAdminModalOpen] = useState(false);
  const [isNotepadOpen, setIsNotepadOpen] = useState(false);
  const [memberStreamTarget, setMemberStreamTarget] = useState<DiscordStreamTarget | null>(null);
  const [coBrowseInitialQuery, setCoBrowseInitialQuery] = useState<string | undefined>(undefined);

  // Layout Format, Zoom, Soundboard, & Voice Stage Display States
  const [layoutFormat] = useState<'discord'>('discord');
  const [zoomLevel, setZoomLevel] = useState<number>(() => zoomService.getZoom());
  const [showZoomHud, setShowZoomHud] = useState(false);
  const zoomHudTimerRef = useRef<number | null>(null);
  const [isSoundboardOpen, setIsSoundboardOpen] = useState(false);
  const [isCameraPreviewOpen, setIsCameraPreviewOpen] = useState(false);
  const [soundboardToasts, setSoundboardToasts] = useState<SoundboardPlayEvent[]>([]);
  const [isVoiceStageExpanded, setIsVoiceStageExpanded] = useState(false);
  const [isVoiceStageCollapsed, setIsVoiceStageCollapsed] = useState(false);

  const activeRoomIdRef = useRef<string | null>(activeRoomId);
  const roomsRef = useRef<MatrixRoom[]>(rooms);
  const locallyDeletedIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const handleOpenCameraPreview = () => {
      setIsCameraPreviewOpen(true);
    };
    const handleOpenSettingsEvent = () => setIsSettingsOpen(true);
    window.addEventListener('protutech:open-camera-preview', handleOpenCameraPreview);
    window.addEventListener('protutech:open-settings', handleOpenSettingsEvent);
    return () => {
      window.removeEventListener('protutech:open-camera-preview', handleOpenCameraPreview);
      window.removeEventListener('protutech:open-settings', handleOpenSettingsEvent);
    };
  }, []);

  useEffect(() => {
    if (!isCreateTempChannelOpen) return;
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsCreateTempChannelOpen(false);
      }
    };
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [isCreateTempChannelOpen]);

  useEffect(() => {
    activeRoomIdRef.current = activeRoomId;
  }, [activeRoomId]);

  useEffect(() => {
    if (!isAuthenticated || isGuestMode) return;
    if (rooms.length === 0 && guilds.length === 0) return;
    try {
      const guildKey = activeGuildId ?? '__dms__';
      localStorage.setItem('protutech_last_guild_id', guildKey);
      if (activeRoomId) {
        localStorage.setItem('protutech_last_room_id', activeRoomId);
        const rawMap = localStorage.getItem('protutech_last_guild_rooms');
        const map: Record<string, string> = rawMap ? JSON.parse(rawMap) : {};
        map[guildKey] = activeRoomId;
        localStorage.setItem('protutech_last_guild_rooms', JSON.stringify(map));
      }
    } catch {
      // Ignore storage write errors
    }
  }, [activeGuildId, activeRoomId, isAuthenticated, isGuestMode, rooms.length, guilds.length]);

  useEffect(() => {
    roomsRef.current = rooms;
  }, [rooms]);

  // Real-time live auto-update sentinel with Discord-style restart
  const {
    autoUpdaterEnabled,
    setAutoUpdaterEnabled,
    updateAvailable,
    newVersion,
    updating,
    updateError,
    dismissUpdate,
    restartAndApplyUpdate,
  } = useAutoUpdater();

  // Subscribe to User Profile customizations
  useEffect(() => {
    const unsub = userProfileService.subscribe(setUserProfile);
    return unsub;
  }, []);

  // Subscribe to Vencord/Equicord theme & layout format switches
  useEffect(() => {
    const unsub = vencord.subscribe(() => {
      // Layout is locked to Discord style
    });
    return unsub;
  }, []);

  // Initialize Soundboard & subscribe to play toast events
  useEffect(() => {
    void soundboardService.init();
    const unsub = soundboardService.subscribePlayEvents(evt => {
      setSoundboardToasts(prev => [...prev.slice(-2), evt]);
      window.setTimeout(() => {
        setSoundboardToasts(prev => prev.filter(item => item.id !== evt.id));
      }, 3200);
    });
    return unsub;
  }, []);

  // Subscribe to Zoom Service & global Ctrl/Cmd zoom keyboard shortcuts
  useEffect(() => {
    let mounted = true;
    const unsub = zoomService.subscribe(nextZoom => {
      if (!mounted) return;
      setZoomLevel(nextZoom);
      setShowZoomHud(true);
      if (zoomHudTimerRef.current !== null) {
        window.clearTimeout(zoomHudTimerRef.current);
      }
      zoomHudTimerRef.current = window.setTimeout(() => {
        setShowZoomHud(false);
      }, 2000);
    });

    const onZoomKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      if (e.key === '=' || e.key === '+' || e.code === 'Equal' || e.code === 'NumpadAdd') {
        e.preventDefault();
        zoomService.zoomIn();
      } else if (
        e.key === '-' ||
        e.key === '_' ||
        e.code === 'Minus' ||
        e.code === 'NumpadSubtract'
      ) {
        e.preventDefault();
        zoomService.zoomOut();
      } else if (e.key === '0' || e.code === 'Digit0' || e.code === 'Numpad0') {
        e.preventDefault();
        zoomService.resetZoom();
      }
    };

    window.addEventListener('keydown', onZoomKeyDown);
    return () => {
      mounted = false;
      unsub();
      window.removeEventListener('keydown', onZoomKeyDown);
      if (zoomHudTimerRef.current !== null) {
        window.clearTimeout(zoomHudTimerRef.current);
      }
    };
  }, []);

  // Sync Overlay config changes to native DesktopBridge (Electron / Tauri)
  useEffect(() => {
    const unsub = overlayService.subscribe(cfg => {
      if (desktopBridge.isDesktopApp()) {
        void desktopBridge.setOverlayMode(cfg.enabled, cfg.isInteractive);
      }
    });
    return unsub;
  }, []);

  // Always subscribe to LiveKit & VoiceProxy regardless of Guest, Proprietary, or Hybrid mode!
  useEffect(() => {
    const unsubscribeVoice = livekit.subscribe((participants, ping) => {
      if (voiceProxy.getSession().status === 'connected') return;
      setVoiceParticipants(participants);
      setRtcPing(ping);
      setActiveVoiceRoom(livekit.getActiveRoom());
    });

    const unsubscribeVoiceProxy = voiceProxy.subscribe(session => {
      if (session.status === 'connected') {
        setActiveVoiceRoom(session.targetName);
        setVoiceParticipants(session.participants);
        setRtcPing(session.ping);
      } else if (session.status === 'disconnected') {
        if (voiceProxy.getConfig().activeProvider !== 'native_livekit') {
          setActiveVoiceRoom(livekit.getActiveRoom());
        }
      }
    });

    return () => {
      unsubscribeVoice();
      unsubscribeVoiceProxy();
    };
  }, []);

  // Auto-Idle Inactivity Detector (5 minutes idle timeout)
  useEffect(() => {
    let idleTimer: number;
    const IDLE_TIMEOUT_MS = 5 * 60 * 1000;

    const resetIdleTimer = () => {
      const savedPref = localStorage.getItem('protutech_user_presence');
      if (savedPref === 'auto_idle') {
        localStorage.setItem('protutech_user_presence', 'online');
        matrix.setPresence('online');
      }

      window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(() => {
        const currentPref = localStorage.getItem('protutech_user_presence');
        if (currentPref === 'online' || !currentPref) {
          localStorage.setItem('protutech_user_presence', 'auto_idle');
          matrix.setPresence('idle', 'Away from keyboard (Auto-Idle)');
        }
      }, IDLE_TIMEOUT_MS);
    };

    const activityEvents = ['mousemove', 'keydown', 'mousedown', 'touchstart', 'scroll'];
    activityEvents.forEach(evt => window.addEventListener(evt, resetIdleTimer, { passive: true }));
    resetIdleTimer();

    return () => {
      window.clearTimeout(idleTimer);
      activityEvents.forEach(evt => window.removeEventListener(evt, resetIdleTimer));
    };
  }, []);

  // Native Desktop Shortcuts Listener (Electron & Tauri via desktopBridge + Web fallback hotkey)
  useEffect(() => {
    const unsubMute = desktopBridge.onToggleMute(() => {
      if (voiceProxy.getSession().status === 'connected') {
        const next = !livekit.isMuted;
        livekit.isMuted = next;
        voiceProxy.setMute(next);
      } else {
        void livekit.setMute(!livekit.isMuted);
      }
    });

    const unsubDeafen = desktopBridge.onToggleDeafen(() => {
      if (voiceProxy.getSession().status === 'connected') {
        const next = !livekit.isDeafened;
        livekit.isDeafened = next;
        voiceProxy.setDeafen(next);
      } else {
        livekit.setDeafened(!livekit.isDeafened);
      }
    });

    const unsubVoice = desktopBridge.onJoinVoice((roomName: string) => {
      const userId = matrix.getUserId() || '@andrex:local.protutech';
      const profile = userProfileService.getProfile();
      const displayName =
        profile.displayName.trim() || userId.split(':')[0].replace('@', '');
      void livekit.joinVoice(roomName, userId, displayName);
      setActiveVoiceRoom(roomName);
    });

    const unsubOverlay = desktopBridge.onToggleOverlay(() => {
      overlayService.toggleEnabled();
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (desktopBridge.isDesktopApp()) return;
      if (e.shiftKey && (e.ctrlKey || e.metaKey || e.altKey) && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        overlayService.toggleEnabled();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      unsubMute();
      unsubDeafen();
      unsubVoice();
      unsubOverlay();
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const handleInjectedMessage = useCallback((msg: MatrixMessage) => {
    if (msg.roomId === activeRoomIdRef.current) {
      setMessages(prev => (prev.some(m => m.id === msg.id) ? prev : [...prev, msg]));
    }
  }, []);

  const handleEnterGuestMode = () => {
    sessionStorage.setItem('protutech_guest_mode', 'true');
    setIsGuestMode(true);
    const savedTempRooms = sessionStorage.getItem('protutech_temp_rooms');
    const tempRooms: MatrixRoom[] = savedTempRooms ? JSON.parse(savedTempRooms) : [];
    const allRooms = [...DEFAULT_GUEST_ROOMS, ...tempRooms];
    setRooms(allRooms);
    setGuilds([
      {
        ...DEFAULT_GUEST_GUILD,
        channels: allRooms,
      },
    ]);
    setActiveGuildId('guest_demo_server');
    setActiveRoomId('guest_welcome');
    setMessages(DEFAULT_GUEST_MESSAGES);
  };

  const handleExitGuestMode = () => {
    sessionStorage.removeItem('protutech_guest_mode');
    sessionStorage.removeItem('protutech_temp_rooms');
    void livekit.leaveVoice();
    setActiveVoiceRoom(null);
    setVoiceParticipants([]);
    setIsGuestMode(false);
    setRooms([]);
    setGuilds([]);
    setActiveRoomId(null);
    setMessages([]);
  };

  const handleCreateTempChannel = (e: React.FormEvent) => {
    e.preventDefault();
    if (!tempChannelName.trim()) {
      setTempChannelError('Channel name is required.');
      return;
    }

    const cleanName =
      tempChannelType === 'text' && !tempChannelName.startsWith('#')
        ? `#${tempChannelName.trim().toLowerCase().replace(/\s+/g, '-')}`
        : tempChannelName.trim();

    const newRoom = buildTempRoom(
      cleanName,
      tempChannelType,
      activeGuildId || 'guest_demo_server'
    );

    const savedTempRooms = sessionStorage.getItem('protutech_temp_rooms');
    const existingTemps: MatrixRoom[] = savedTempRooms ? JSON.parse(savedTempRooms) : [];
    const updatedTemps = [...existingTemps, newRoom];
    sessionStorage.setItem('protutech_temp_rooms', JSON.stringify(updatedTemps));

    const updatedRooms = [...rooms, newRoom];
    setRooms(updatedRooms);

    setGuilds(prevGuilds =>
      prevGuilds.map(g =>
        g.id === (activeGuildId || 'guest_demo_server')
          ? { ...g, channels: [...g.channels, newRoom] }
          : g
      )
    );

    setActiveRoomId(newRoom.id);
    if (tempChannelType === 'voice') {
      void handleJoinVoice(newRoom);
    }

    setIsCreateTempChannelOpen(false);
    setTempChannelName('');
    setTempChannelError(null);
  };

  const loadData = useCallback(
    async (targetId?: string, overrideMode?: EngineMode) => {
      const effectiveMode = overrideMode || engineMode;

      if (isGuestMode) {
        const savedTempRooms = sessionStorage.getItem('protutech_temp_rooms');
        const tempRooms: MatrixRoom[] = savedTempRooms ? JSON.parse(savedTempRooms) : [];
        const allRooms = [...DEFAULT_GUEST_ROOMS, ...tempRooms];
        setRooms(allRooms);
        setGuilds([
          {
            ...DEFAULT_GUEST_GUILD,
            channels: allRooms,
          },
        ]);
        setActiveGuildId('guest_demo_server');
        if (targetId) {
          setActiveRoomId(targetId);
        } else if (!activeRoomIdRef.current) {
          setActiveRoomId('guest_welcome');
        }
        return;
      }

      // 1. Instant cache hydration before network finishes
      const cached = matrix.getCachedRooms();
      if (cached.rooms.length > 0 || cached.guilds.length > 0) {
        setRooms(prev => (prev.length === 0 ? cached.rooms : prev));
        setGuilds(prev => (prev.length === 0 ? cached.guilds : prev));
        if (!activeRoomIdRef.current && cached.rooms.length > 0) {
          const firstRoom = cached.rooms[0];
          setActiveRoomId(firstRoom.id);
          setMessages(matrix.getCachedMessages(firstRoom.id));
        }
      }

      // 2. Network sync
      const data = await matrix.loadInitialRooms();
      setRooms(data.rooms);
      setGuilds(data.guilds);

      if (targetId) {
        const foundGuild = data.guilds.find(g => g.id === targetId);
        if (foundGuild) {
          setActiveGuildId(foundGuild.id);
          if (foundGuild.channels.length > 0) {
            setActiveRoomId(foundGuild.channels[0].id);
          }
        } else {
          const targetRoom = data.rooms.find(r => r.id === targetId);
          if (targetRoom && (targetRoom.isGroupChat || targetRoom.isDirect || !targetRoom.guildId)) {
            setActiveGuildId(null);
          } else if (targetRoom?.guildId) {
            setActiveGuildId(targetRoom.guildId);
          }
          setActiveRoomId(targetId);
        }
      } else {
        const visibleGuilds =
          effectiveMode === 'proprietary'
            ? data.guilds.filter(isProprietaryGuild)
            : data.guilds;

        let savedGuild: string | null = null;
        let savedRoom: string | null = null;
        try {
          savedGuild = localStorage.getItem('protutech_last_guild_id');
          savedRoom = localStorage.getItem('protutech_last_room_id');
        } catch {
          // Ignore storage read errors
        }

        if (savedGuild === '__dms__') {
          setActiveGuildId(null);
          const dmValid =
            (activeRoomIdRef.current && data.rooms.some(r => r.id === activeRoomIdRef.current)) ||
            (savedRoom && data.rooms.some(r => r.id === savedRoom));
          if (dmValid) {
            const targetDm =
              (savedRoom && data.rooms.find(r => r.id === savedRoom)?.id) ||
              activeRoomIdRef.current;
            if (targetDm) setActiveRoomId(targetDm);
          } else {
            const firstDm = data.rooms.find(r => r.isDirect || r.isGroupChat) || data.rooms[0];
            if (firstDm) setActiveRoomId(firstDm.id);
          }
        } else {
          const preferredGuildId =
            savedGuild && visibleGuilds.some(g => g.id === savedGuild)
              ? savedGuild
              : null;

          setActiveGuildId(prevGuildId => {
            if (preferredGuildId) return preferredGuildId;
            if (prevGuildId && visibleGuilds.some(g => g.id === prevGuildId)) {
              return prevGuildId;
            }
            return visibleGuilds[0]?.id || null;
          });

          const targetGuildId = preferredGuildId || visibleGuilds[0]?.id || null;
          const currentActiveRoomValid =
            activeRoomIdRef.current &&
            data.rooms.some(r => r.id === activeRoomIdRef.current) &&
            (effectiveMode !== 'proprietary' ||
              (() => {
                const r = data.rooms.find(rm => rm.id === activeRoomIdRef.current);
                if (!r?.guildId) return true;
                const g = data.guilds.find(gd => gd.id === r.guildId);
                return g ? isProprietaryGuild(g) : true;
              })());

          if (!currentActiveRoomValid) {
            const savedRoomObj = savedRoom ? data.rooms.find(r => r.id === savedRoom) : undefined;
            if (savedRoomObj && (!targetGuildId || savedRoomObj.guildId === targetGuildId)) {
              setActiveRoomId(savedRoomObj.id);
            } else {
              const targetGuild = visibleGuilds.find(g => g.id === targetGuildId) || visibleGuilds[0];
              const firstVisibleChannel =
                targetGuild?.channels.find(c => !c.isVoice && c.id !== 'livekit_lounge') ||
                targetGuild?.channels[0] ||
                data.rooms[0];
              if (firstVisibleChannel) {
                setActiveRoomId(firstVisibleChannel.id);
              }
            }
          }
        }
      }
    },
    [isGuestMode, engineMode]
  );

  // Initialize rooms & real-time subscriptions once per auth session
  useEffect(() => {
    if (isGuestMode) {
      return;
    }

    if (!isAuthenticated) return;
    let disposed = false;

    const initSession = async () => {
      if (!disposed) {
        await loadData();
      }
    };
    void initSession();

    const unsubscribeMessages = matrix.onMessage((rId, incomingMsg) => {
      const vencordExt = vencord as unknown as {
        executeMessageReceiveHooks?: (m: MatrixMessage) => MatrixMessage;
      };
      const newMsg =
        typeof vencordExt.executeMessageReceiveHooks === 'function'
          ? vencordExt.executeMessageReceiveHooks(incomingMsg)
          : incomingMsg;

      if (rId === activeRoomIdRef.current) {
        setMessages(prev => (prev.some(m => m.id === newMsg.id) ? prev : [...prev, newMsg]));
      }

      const targetRoom = roomsRef.current.find(r => r.id === rId);
      const myUserId = matrix.getUserId();
      if (newMsg.sender !== myUserId) {
        void scriptEngine.processIncomingMessage(newMsg, targetRoom?.name, handleInjectedMessage);
      }

      const overlayCfg = overlayService.getConfig();
      if (overlayCfg.enabled && overlayCfg.showChatToasts && newMsg.sender !== myUserId) {
        overlayService.pushToast({
          id: newMsg.id,
          roomId: rId,
          roomName: targetRoom?.name || 'channel',
          senderName: newMsg.senderName,
          body: newMsg.body || (newMsg.mediaType ? `[${newMsg.mediaType} attachment]` : ''),
          source: newMsg.source || 'app',
          timestamp: newMsg.timestamp,
        });
      }
    });

    const unsubscribeEdits = matrix.onEdit((rId, eventId, newBody) => {
      if (rId === activeRoomIdRef.current) {
        setMessages(prev =>
          prev.map(m => (m.id === eventId ? { ...m, body: newBody, isEdited: true } : m))
        );
      }
    });

    const unsubscribeReactions = matrix.onReaction((rId, eventId, emoji, sender) => {
      if (rId === activeRoomIdRef.current) {
        setMessages(prev =>
          prev.map(m => {
            if (m.id !== eventId) return m;
            const currentReactions = m.reactions ? { ...m.reactions } : {};
            const existingUsers = currentReactions[emoji] || [];
            if (existingUsers.includes(sender)) return m;
            currentReactions[emoji] = [...existingUsers, sender];
            return { ...m, reactions: currentReactions };
          })
        );
      }
    });

    const unsubscribeRedactions = matrix.onRedaction((rId, eventId) => {
      if (rId !== activeRoomIdRef.current) return;
      const isLocallyDeleted = locallyDeletedIdsRef.current.has(eventId);
      if (isLocallyDeleted) {
        locallyDeletedIdsRef.current.delete(eventId);
        setMessages(prev => prev.filter(m => m.id !== eventId));
        return;
      }

      if (vencord.isPluginEnabled('messageLogger')) {
        setMessages(prev =>
          prev.map(m => (m.id === eventId ? { ...m, isDeleted: true } : m))
        );
      } else {
        setMessages(prev => prev.filter(m => m.id !== eventId));
      }
    });

    const unsubscribePresence = matrix.onPresence((uId, presence) => {
      const dcMatch = uId.match(/^@(?:_discord_|dc_)(\d+):/);
      const rawDcId = dcMatch ? dcMatch[1] : '';
      setActiveGuildMembers(prev =>
        prev.map(m =>
          m.userId === uId || (rawDcId && m.discordId === rawDcId) ? { ...m, presence } : m
        )
      );
      setRooms(prevRooms =>
        prevRooms.map(r => {
          if (!r.members.some(m => m.userId === uId || (rawDcId && m.discordId === rawDcId))) {
            return r;
          }
          return {
            ...r,
            members: r.members.map(m =>
              m.userId === uId || (rawDcId && m.discordId === rawDcId) ? { ...m, presence } : m
            ),
          };
        })
      );
    });

    const unsubscribeRoomsUpdated =
      typeof (matrix as unknown as { onRoomsUpdated?: (cb: (data: { rooms: MatrixRoom[]; guilds: DiscordGuild[] }) => void) => () => void }).onRoomsUpdated === 'function'
        ? (matrix as unknown as { onRoomsUpdated: (cb: (data: { rooms: MatrixRoom[]; guilds: DiscordGuild[] }) => void) => () => void }).onRoomsUpdated(
            data => {
              setRooms(data.rooms);
              setGuilds(data.guilds);
            }
          )
        : () => {};

    return () => {
      disposed = true;
      unsubscribeMessages();
      unsubscribeEdits();
      unsubscribeReactions();
      unsubscribeRedactions();
      unsubscribePresence();
      unsubscribeRoomsUpdated();
    };
  }, [isAuthenticated, isGuestMode, loadData, handleInjectedMessage]);

  useEffect(() => {
    // Clear any legacy raw Discord user token so automated user-token requests never trigger account lockouts.
    // Official Bot tokens (prefixed with "Bot ") are preserved.
    try {
      const saved = localStorage.getItem('protutech_discord_token') || '';
      if (saved && !/^Bot\s+\S+/i.test(saved.trim())) {
        localStorage.removeItem('protutech_discord_token');
      }
      const savedSync = localStorage.getItem('protutech_discord_sync_token') || '';
      if (savedSync && !/^Bot\s+\S+/i.test(savedSync.trim())) {
        localStorage.removeItem('protutech_discord_sync_token');
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  // Refresh room messages from network when activeRoomId changes
  useEffect(() => {
    if (isGuestMode || !activeRoomId || !isAuthenticated) return;

    let cancelled = false;
    const fetchMsgs = async () => {
      const cachedMsgs = matrix.getCachedMessages(activeRoomId);
      if (cachedMsgs.length > 0 && !cancelled) {
        setMessages(cachedMsgs);
      }
      const list = await matrix.fetchMessages(activeRoomId);
      if (!cancelled) {
        setMessages(list);
      }
    };

    void fetchMsgs();
    return () => {
      cancelled = true;
    };
  }, [activeRoomId, isAuthenticated, isGuestMode]);

  const handleLogin = async (u: string, p: string) => {
    const success = await matrix.login(u, p);
    if (success) {
      setEngineMode(readInitialEngineMode());
      setIsAuthenticated(true);
      setIsGuestMode(false);
    }
    return success;
  };

  const handleLogout = () => {
    if (isGuestMode) {
      handleExitGuestMode();
      return;
    }
    void livekit.leaveVoice();
    matrix.logout();
    setActiveVoiceRoom(null);
    setVoiceParticipants([]);
    setIsAuthenticated(false);
    setIsSettingsOpen(false);
    setIsCameraPreviewOpen(false);
    setIsEquicordOpen(false);
    setIsDiscordHubOpen(false);
    setIsScriptsOpen(false);
    setIsLargeFileModalOpen(false);
    setIsSoundboardOpen(false);
    setIsAddModalOpen(false);
    setIsVoiceProxyOpen(false);
    setIsActivityModalOpen(false);
    setIsMinecraftConsoleOpen(false);
    setIsStoreModalOpen(false);
    setIsCoBrowseOpen(false);
    setRooms([]);
    setGuilds([]);
    setActiveRoomId(null);
    setMessages([]);
  };

  const handleToggleEngineMode = useCallback(() => {
    const nextMode: EngineMode = engineMode === 'proprietary' ? 'hybrid' : 'proprietary';
    setEngineMode(nextMode);
    try {
      localStorage.setItem('protutech_engine_mode', nextMode);
      const ext = matrix as unknown as MatrixModeBridge;
      ext.setEngineMode?.(nextMode);
    } catch {
      // Ignore storage errors
    }

    if (nextMode === 'proprietary') {
      const firstPropGuild = guilds.find(isProprietaryGuild);
      if (firstPropGuild) {
        setActiveGuildId(firstPropGuild.id);
        const firstChannel =
          firstPropGuild.channels.find(c => !c.isVoice && c.id !== 'livekit_lounge') ||
          firstPropGuild.channels[0];
        if (firstChannel) {
          setActiveRoomId(firstChannel.id);
          if (!isGuestMode && isAuthenticated) {
            setMessages(matrix.getCachedMessages(firstChannel.id));
          }
        }
      }
    }

    if (!isGuestMode && isAuthenticated) {
      void loadData(undefined, nextMode);
    }
  }, [engineMode, guilds, isGuestMode, isAuthenticated, loadData]);

  const handleSendMessage = useCallback(
    async (text: string, replyTo?: { id: string; sender: string; body: string }) => {
      const targetRoomId = activeRoomIdRef.current;
      if (!targetRoomId) return;
      const targetRoom = roomsRef.current.find(r => r.id === targetRoomId);

      if (isGuestMode) {
        const userMsg: MatrixMessage = {
          id: `guest_msg_${Date.now()}`,
          roomId: targetRoomId,
          sender: '@guest:local.protutech',
          senderName: userProfile.displayName.trim() || 'Guest Sampler (You)',
          avatarUrl: userProfile.avatarUrl.trim() || undefined,
          body: text,
          timestamp: Date.now(),
          replyTo,
          source: 'app',
        };
        setMessages(prev => [...prev, userMsg]);
        void scriptEngine.processIncomingMessage(userMsg, targetRoom?.name, handleInjectedMessage);

        if (!text.trim().startsWith('!mc ')) {
          setTimeout(() => {
            const pingTime = Math.floor(Math.random() * 8) + 8;
            const botReplies = [
              `Delivered in **${pingTime}ms**.`,
              `Echo (${pingTime}ms): "${text.slice(0, 32)}${
                text.length > 32 ? '...' : ''
              }"`,
            ];
            const randomReply = botReplies[Math.floor(Math.random() * botReplies.length)];

            const botMsg: MatrixMessage = {
              id: `bot_msg_${Date.now()}`,
              roomId: targetRoomId,
              sender: '@protutech_bot:local.protutech',
              senderName: 'Protutech Bot',
              body: randomReply,
              timestamp: Date.now(),
              source: 'app',
            };
            if (activeRoomIdRef.current === targetRoomId) {
              setMessages(prev => [...prev, botMsg]);
            }
            const overlayCfg = overlayService.getConfig();
            if (overlayCfg.enabled && overlayCfg.showChatToasts) {
              overlayService.pushToast({
                id: botMsg.id,
                roomId: targetRoomId,
                roomName: targetRoom?.name || 'welcome-sandbox',
                senderName: botMsg.senderName,
                body: botMsg.body,
                source: 'app',
                timestamp: botMsg.timestamp,
              });
            }
          }, 250);
        }
        return;
      }

      const sent = replyTo
        ? await matrix.sendReplyMessage(targetRoomId, text, replyTo)
        : await matrix.sendMessage(targetRoomId, text);
      if (sent) {
        if (activeRoomIdRef.current === targetRoomId) {
          setMessages(prev => (prev.some(m => m.id === sent.id) ? prev : [...prev, sent]));
        }
        void scriptEngine.processIncomingMessage(sent, targetRoom?.name, handleInjectedMessage);
      }
    },
    [isGuestMode, userProfile.displayName, userProfile.avatarUrl, handleInjectedMessage]
  );

  const handleMediaSent = useCallback((sent: MatrixMessage) => {
    if (sent.roomId === activeRoomIdRef.current) {
      setMessages(prev => (prev.some(m => m.id === sent.id) ? prev : [...prev, sent]));
    }
  }, []);

  const handleSendMediaGuest = useCallback(
    async (roomId: string, file: File) => {
      const objectUrl = URL.createObjectURL(file);
      const mime = file.type.toLowerCase();
      const mediaType: MatrixMessage['mediaType'] = mime.startsWith('image/')
        ? 'image'
        : mime.startsWith('video/')
        ? 'video'
        : mime.startsWith('audio/')
        ? 'audio'
        : 'file';

      const guestMediaMsg: MatrixMessage = {
        id: `guest_media_${Date.now()}`,
        roomId,
        sender: '@guest:local.protutech',
        senderName: userProfile.displayName.trim() || 'Guest Sampler (You)',
        avatarUrl: userProfile.avatarUrl.trim() || undefined,
        body: file.name,
        timestamp: Date.now(),
        mediaUrl: objectUrl,
        mediaType,
        source: 'app',
      };
      if (roomId === activeRoomIdRef.current) {
        setMessages(prev => [...prev, guestMediaMsg]);
      }
    },
    [userProfile.displayName, userProfile.avatarUrl]
  );

  const handleEditMessage = useCallback(
    async (roomId: string, messageId: string, newText: string) => {
      setMessages(prev =>
        prev.map(m => (m.id === messageId ? { ...m, body: newText, isEdited: true } : m))
      );
      if (!isGuestMode) {
        await matrix.editMessage(roomId, messageId, newText);
      }
    },
    [isGuestMode]
  );

  const handleAddReaction = useCallback(
    async (roomId: string, messageId: string, emoji: string) => {
      const actor = isGuestMode
        ? '@guest:local.protutech'
        : matrix.getUserId() || '@andrex:local.protutech';

      setMessages(prev =>
        prev.map(m => {
          if (m.id !== messageId) return m;
          const nextReactions = m.reactions ? { ...m.reactions } : {};
          const existing = nextReactions[emoji] || [];
          if (existing.includes(actor)) {
            if (isGuestMode) {
              const filtered = existing.filter(u => u !== actor);
              if (filtered.length === 0) {
                delete nextReactions[emoji];
              } else {
                nextReactions[emoji] = filtered;
              }
            }
          } else {
            nextReactions[emoji] = [...existing, actor];
          }
          return { ...m, reactions: nextReactions };
        })
      );

      if (!isGuestMode) {
        await matrix.sendReaction(roomId, messageId, emoji);
      }
    },
    [isGuestMode]
  );

  const handleDeleteMessage = useCallback(
    async (roomId: string, messageId: string) => {
      locallyDeletedIdsRef.current.add(messageId);
      setMessages(prev => prev.filter(m => m.id !== messageId));
      if (!isGuestMode) {
        await matrix.redactMessage(roomId, messageId);
      }
    },
    [isGuestMode]
  );

  const effectiveUserId = isGuestMode
    ? '@guest:local.protutech'
    : matrix.getUserId() || '@andrex:local.protutech';
  const effectiveDisplayName =
    userProfile.displayName.trim() ||
    (isGuestMode
      ? 'Guest Sampler'
      : matrix.getUserId()?.split(':')[0].replace('@', '') || 'andrex');

  // CRITICAL FIX: Always connect LiveKit Dual-Mode Engine across Guest, Proprietary, and Hybrid modes!
  const [editingChannel, setEditingChannel] = useState<MatrixRoom | null>(null);
  const [editingGuild, setEditingGuild] = useState<DiscordGuild | null>(null);
  const [pendingDiscordCallRoom, setPendingDiscordCallRoom] = useState<MatrixRoom | null>(null);
  const [isDiscordConnectOpen, setIsDiscordConnectOpen] = useState(false);
  const [discordClientMode, setDiscordClientMode] = useState<'bridged' | 'direct_equicord'>(() => {
    try {
      const saved = localStorage.getItem('protutech_discord_client_mode');
      if (saved === 'direct_equicord') return 'direct_equicord';
      if (saved === 'bridged') return 'bridged';
      if (typeof window !== 'undefined' && window.electronAPI?.isElectron) {
        return 'direct_equicord';
      }
      return 'bridged';
    } catch {
      return 'bridged';
    }
  });
  useEffect(() => {
    if (!isAuthenticated || isGuestMode) return;
    let lastRefresh = 0;
    const refreshIfStale = () => {
      const now = Date.now();
      if (now - lastRefresh < 5000) return;
      lastRefresh = now;
      void loadData();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refreshIfStale();
    };
    window.addEventListener('online', refreshIfStale);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('online', refreshIfStale);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [isAuthenticated, isGuestMode, loadData]);
  const [isDiscordBridgeConnected, setIsDiscordBridgeConnected] = useState(false);
  useEffect(() => {
    void matrix.getDiscordStatus().then(st => {
      setIsDiscordBridgeConnected(Boolean(st?.connected));
    });
  }, []);
  const isNativeDiscordView = discordClientMode === 'direct_equicord';
  const [isResyncingServers, setIsResyncingServers] = useState(false);
  const handleChangeDiscordClientMode = useCallback(
    (mode: 'bridged' | 'direct_equicord') => {
      setDiscordClientMode(mode);
      setIsSettingsOpen(false);
      try {
        localStorage.setItem('protutech_discord_client_mode', mode);
      } catch {
        // Ignore storage errors
      }
      if (mode === 'bridged' && engineMode !== 'hybrid') {
        setEngineMode('hybrid');
        try {
          localStorage.setItem('protutech_engine_mode', 'hybrid');
        } catch {
          // Ignore
        }
        (matrix as unknown as { setEngineMode?: (m: EngineMode) => void }).setEngineMode?.('hybrid');
        void matrix.loadInitialRooms().then(data => {
          setRooms(data.rooms);
          setGuilds(data.guilds);
        });
      }
    },
    [engineMode]
  );

  const handleResyncAllDiscordServers = useCallback(async () => {
    if (isResyncingServers) return;
    setIsResyncingServers(true);
    try {
      if (engineMode !== 'hybrid') {
        setEngineMode('hybrid');
        try {
          localStorage.setItem('protutech_engine_mode', 'hybrid');
        } catch {}
        (matrix as unknown as { setEngineMode?: (m: EngineMode) => void }).setEngineMode?.('hybrid');
      }
      const base = (matrix.getCustomServerUrl() || 'http://127.0.0.1:4175').replace(/\/+$/, '');
      const token = matrix.getAccessToken();
      const res = await fetch(`${base}/api/discord/sync-all`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ force: true }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        syncedGuilds?: number;
        syncedRooms?: number;
        error?: string;
      } | null;
      const refreshed = await matrix.loadInitialRooms();
      setRooms(refreshed.rooms);
      setGuilds(refreshed.guilds);
      if (data?.ok) {
        setRingToast(`✅ Resynced ${data.syncedGuilds || 0} servers & ${data.syncedRooms || 0} channels!`);
      } else {
        setRingToast(`⚠️ ${data?.error || 'Resync completed with warnings'}`);
      }
      window.setTimeout(() => setRingToast(null), 4000);
    } finally {
      setIsResyncingServers(false);
    }
  }, [isResyncingServers, engineMode]);
  const activeDiscordVoiceGuildRef = useRef<string | null | undefined>(undefined);
  const guildSyncTimestampsRef = useRef<Record<string, number>>({});
  const [isClipsOpen, setIsClipsOpen] = useState(false);
  const [isMusicAppsOpen, setIsMusicAppsOpen] = useState(false);
  const [isRingModalOpen, setIsRingModalOpen] = useState(false);
  const [ringToast, setRingToast] = useState<string | null>(null);
  const [activeStreamTarget, setActiveStreamTarget] = useState<DiscordStreamTarget | null>(null);
  const [dockedStreamTarget, setDockedStreamTarget] = useState<DiscordStreamTarget | null>(null);
  const [isGameHubOpen, setIsGameHubOpen] = useState(false);
  const [isFoodHubOpen, setIsFoodHubOpen] = useState(false);
  const [isSuggestionsOpen, setIsSuggestionsOpen] = useState(false);
  const [isBotBuilderOpen, setIsBotBuilderOpen] = useState(false);
  const [isActivityTrackerOpen, setIsActivityTrackerOpen] = useState(false);
  const [isServerEventsOpen, setIsServerEventsOpen] = useState(false);
  const [isInviteModalOpen, setIsInviteModalOpen] = useState(false);
  const [pendingInvite, setPendingInvite] = useState<{ code: string; guildName: string; roomName: string; inviterName: string } | null>(null);
  const [inviteGuestName, setInviteGuestName] = useState('');

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const code = params.get('invite');
    if (code) {
      void fetch(`/api/invites/${encodeURIComponent(code)}`)
        .then(r => (r.ok ? r.json() : null))
        .then(d => {
          if (d?.ok && d.invite) setPendingInvite(d.invite);
        })
        .catch(() => {});
    }
  }, []);

  const activeVoiceByUserId = React.useMemo(() => {
    const map = new Map<string, { roomId: string; roomName: string; hasStream?: boolean; hasVideo?: boolean }>();
    for (const r of rooms) {
      if (!r.activeCall?.participants?.length) continue;
      for (const p of r.activeCall.participants) {
        const info = {
          roomId: r.id,
          roomName: r.name,
          hasStream: Boolean(p.selfStream),
          hasVideo: Boolean(p.selfVideo),
        };
        if (p.userId) {
          map.set(p.userId, info);
          map.set(`@dc_${p.userId}:discord.bridge`, info);
        }
      }
    }
    return map;
  }, [rooms]);

  useEffect(() => {
    hotkeysService.syncToElectron();
    const runAction = (action: string) => {
      if (action === 'toggleMute') void livekit.setMute(!livekit.isMuted);
      else if (action === 'toggleDeafen') livekit.setDeafened(!livekit.isDeafened);
      else if (action === 'toggleBlurImages') mediaPrefs.toggleBlurImagesByDefault();
      else if (action === 'saveClip') void clipsService.captureInstantClip(activeVoiceRoom || undefined);
      else if (action === 'toggleOverlay') overlayService.toggleEnabled();
      else if (action === 'disconnectVoice') handleDisconnectVoice();
    };
    const unsubElectron = (window.electronAPI as unknown as { onHotkeyAction?: (cb: (p: { action: string }) => void) => () => void })?.onHotkeyAction?.((p) => {
      if (p?.action) runAction(p.action);
    });
    const onKeyDown = (e: KeyboardEvent) => {
      const bindings = hotkeysService.getBindings();
      for (const b of Object.values(bindings)) {
        if (b.enabled && hotkeysService.matchesKeyboardEvent(e, b.combo)) {
          e.preventDefault();
          runAction(b.action);
          break;
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      unsubElectron?.();
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [activeVoiceRoom]);

  useEffect(() => {
    if (activeGuildId && activeGuildId.startsWith('dc_guild_')) {
      void fetch('/api/discord/subscribe-guild', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ guildId: activeGuildId }),
      }).catch(() => {});
    }
  }, [activeGuildId]);

  useEffect(() => {
    const iv = window.setInterval(() => {
      activityTracker.tick({
        inCall: Boolean(activeVoiceRoom),
        isStreaming: voiceParticipants.some(p => p.hasScreenShare),
        inGame: Boolean(activeActivity),
        seconds: 5,
      });
    }, 5000);
    return () => window.clearInterval(iv);
  }, [activeVoiceRoom, activeActivity]);
  const [mobileView, setMobileView] = useState<'nav' | 'chat' | 'members'>('chat');
  const [activeGuildMembers, setActiveGuildMembers] = useState<MatrixUser[]>([]);

  useEffect(() => {
    if (!activeGuildId || isGuestMode) {
      setActiveGuildMembers([]);
      return;
    }
    let cancelled = false;
    void matrix.fetchGuildMembers(activeGuildId).then(members => {
      if (!cancelled) setActiveGuildMembers(members);
    });
    const onMembersDelta = (e: Event) => {
      const detail = (e as CustomEvent<{ guildId?: string }>).detail;
      if (detail?.guildId === activeGuildId) {
        void matrix.fetchGuildMembers(activeGuildId, true).then(members => {
          if (!cancelled) setActiveGuildMembers(members);
        });
      }
    };
    window.addEventListener('protutech:guild-members-delta', onMembersDelta);
    return () => {
      cancelled = true;
      window.removeEventListener('protutech:guild-members-delta', onMembersDelta);
    };
  }, [activeGuildId, isGuestMode]);

  // Global Discord-style Ctrl + Mouse Wheel Scroll Zoom & Alt+C Instant Clip Hotkey
  useEffect(() => {
    const handleWheelZoom = (e: WheelEvent) => {
      if (e.ctrlKey) {
        e.preventDefault();
        if (e.deltaY < 0) zoomService.zoomIn();
        else if (e.deltaY > 0) zoomService.zoomOut();
      }
    };
    const handleClipHotkey = (e: KeyboardEvent) => {
      if (e.altKey && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        void clipsService.captureInstantClip(activeVoiceRoom || undefined).then(() => {
          setIsClipsOpen(true);
        });
      }
    };
    window.addEventListener('wheel', handleWheelZoom, { passive: false });
    window.addEventListener('keydown', handleClipHotkey);
    return () => {
      window.removeEventListener('wheel', handleWheelZoom);
      window.removeEventListener('keydown', handleClipHotkey);
    };
  }, [activeVoiceRoom]);

  // Auto-AFK idle timer: route idle voice users to the server's AFK / Sleep channel
  useEffect(() => {
    const currentGuild = guilds.find(g => g.id === activeGuildId);
    if (!activeVoiceRoom || !currentGuild?.afkChannelId || !currentGuild?.afkTimeoutSeconds) return;
    const timeoutMs = currentGuild.afkTimeoutSeconds * 1000;
    if (timeoutMs <= 0) return;
    const afkRoom = rooms.find(r => r.id === currentGuild.afkChannelId && r.isVoice);
    if (!afkRoom || afkRoom.name === activeVoiceRoom) return;

    let idleTimer: number;
    const resetIdle = () => {
      window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(() => {
        void handleJoinVoice(afkRoom);
      }, timeoutMs);
    };

    resetIdle();
    window.addEventListener('mousemove', resetIdle);
    window.addEventListener('keydown', resetIdle);
    window.addEventListener('mousedown', resetIdle);
    return () => {
      window.clearTimeout(idleTimer);
      window.removeEventListener('mousemove', resetIdle);
      window.removeEventListener('keydown', resetIdle);
      window.removeEventListener('mousedown', resetIdle);
    };
  }, [activeVoiceRoom, activeGuildId, guilds, rooms]);

  const canUseProtutechFastTransport = useCallback(
    (room: MatrixRoom) => {
      const ownDcId = userProfile.discordId ? String(userProfile.discordId) : '';
      const remoteMembers = (room.members || []).filter(
        m =>
          m.userId !== effectiveUserId &&
          (!ownDcId || String(m.discordId || '') !== ownDcId)
      );
      if (remoteMembers.length === 0) return !room.discordChannelId;
      return remoteMembers.every(m => m.hasProtutechApp === true);
    },
    [effectiveUserId, userProfile.discordId]
  );

  const handleJoinVoice = async (room: MatrixRoom, _options?: { silent?: boolean }) => {
    if (
      room.userLimit &&
      room.userLimit > 0 &&
      activeVoiceRoom !== room.name &&
      voiceParticipants.length >= room.userLimit
    ) {
      window.alert(`Voice channel "${room.name}" is full (${room.userLimit}/${room.userLimit} members).`);
      return;
    }
    if (room.discordChannelId && !canUseProtutechFastTransport(room)) {
      await executeJoinDiscordCall(room);
      return;
    }
    if (room.bitrate) {
      livekit.setChannelBitrate(room.bitrate);
    }
    if (room.discordChannelId) {
      // Join Discord voice directly via Gateway op 4
      activeDiscordVoiceGuildRef.current = room.discordGuildId || null;
      void matrix.joinDiscordVoice(room.discordGuildId || null, room.discordChannelId, false, false);
    }
    await livekit.joinVoice(room.name, effectiveUserId, effectiveDisplayName);
    if (room.isAfkChannel) {
      await livekit.setMute(true);
    }
    setActiveVoiceRoom(livekit.getActiveRoom() || room.name);
    setVoiceParticipants(livekit.getParticipants());
  };

  const executeJoinDiscordCall = async (room: MatrixRoom) => {
    const ok = await voiceProxy.quickJoinDiscordChannel(room);
    if (ok) {
      setActiveVoiceRoom(
        livekit.getActiveRoom() || voiceProxy.getSession().targetName || room.name
      );
      if (livekit.isConnected()) {
        setVoiceParticipants(livekit.getParticipants());
      }
      return;
    }
    await handleJoinVoice(room);
  };

  const handleJoinDiscordCall = async (room: MatrixRoom) => {
    // Smart Group Call Routing: if everyone in the group has Protutech installed, use the faster native LiveKit SFU; otherwise default back to Discord!
    const allHaveProtutech =
      room.isGroupChat &&
      room.members.length > 0 &&
      room.members.every(m => m.hasProtutechApp !== false && !m.isDiscordBridged);
    if (allHaveProtutech) {
      await handleJoinVoice(room);
      return;
    }
    if (isDiscordLatencyWarningSuppressed()) {
      await executeJoinDiscordCall(room);
      return;
    }
    setPendingDiscordCallRoom(room);
  };

  const handleDisconnectVoice = async () => {
    const ownDcId = userProfile.discordId ? String(userProfile.discordId) : '';
    setActiveVoiceRoom(null);
    setVoiceParticipants([]);
    setRooms(prev =>
      prev.map(r => {
        if (!r.activeCall?.participants?.length) return r;
        const filtered = r.activeCall.participants.filter(
          p => p.userId !== effectiveUserId && (!ownDcId || String(p.userId) !== ownDcId)
        );
        if (filtered.length === r.activeCall.participants.length) return r;
        return {
          ...r,
          activeCall: filtered.length > 0 ? { ...r.activeCall, participants: filtered } : undefined,
        };
      })
    );
    const base = (matrix.getCustomServerUrl() || 'http://127.0.0.1:4175').replace(/\/+$/, '');
    const token = matrix.getAccessToken();
    void fetch(`${base}/api/voice/leave-fast`, {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    }).catch(() => {});

    if (activeDiscordVoiceGuildRef.current !== undefined) {
      const gid = activeDiscordVoiceGuildRef.current;
      activeDiscordVoiceGuildRef.current = undefined;
      const base = (matrix.getCustomServerUrl() || 'http://127.0.0.1:4175').replace(/\/+$/, '');
      const token = matrix.getAccessToken();
      void fetch(`${base}/api/discord/voice/leave`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ guildId: gid }),
      }).catch(() => {});
    }
    if (voiceProxy.getSession().status === 'connected') {
      await voiceProxy.disconnect();
    }
    await livekit.leaveVoice();
    setActiveVoiceRoom(null);
    setVoiceParticipants([]);
    setIsVoiceStageExpanded(false);
    setIsVoiceStageCollapsed(false);
    if (isGuestMode && (activeRoomId === 'guest_voice_loopback' || activeRoomId === 'guest_video_test')) {
      setActiveRoomId('guest_welcome');
    }
  };

  const handleOpenAddModal = (tab: AddModalTab = 'server') => {
    if (isGuestMode) {
      setIsCreateTempChannelOpen(true);
      return;
    }
    setAddModalTab(tab);
    setIsAddModalOpen(true);
  };

  const handleOpenSyncLater = (room: MatrixRoom) => {
    if (isGuestMode) return;
    if (room.isGroupChat) {
      setAddModalTab('group');
    } else if (room.isDirect) {
      setAddModalTab('dm');
    } else {
      setAddModalTab('server');
    }
    setIsAddModalOpen(true);
  };

  const selectRoom = useCallback(
    (roomId: string) => {
      setActiveRoomId(roomId);
      if (!isGuestMode && isAuthenticated) {
        setMessages(matrix.getCachedMessages(roomId));
      }
    },
    [isGuestMode, isAuthenticated]
  );

  const handleSelectGuild = useCallback(
    (id: string | null) => {
      setActiveGuildId(id);
      let lastForGuild: string | undefined;
      try {
        const rawMap = localStorage.getItem('protutech_last_guild_rooms');
        const map: Record<string, string> = rawMap ? JSON.parse(rawMap) : {};
        lastForGuild = map[id ?? '__dms__'];
      } catch {
        // Ignore storage read errors
      }
      if (id === null) {
        const savedDm = lastForGuild
          ? rooms.find(r => r.id === lastForGuild && (r.isDirect || r.isGroupChat))
          : undefined;
        const firstDM = savedDm || rooms.find(r => r.isDirect || r.isGroupChat);
        if (firstDM) selectRoom(firstDM.id);
      } else {
        const guild = guilds.find(g => g.id === id);
        if (guild && guild.channels.length > 0) {
          const savedCh = lastForGuild
            ? guild.channels.find(c => c.id === lastForGuild)
            : undefined;
          const firstText =
            savedCh ||
            guild.channels.find(c => !c.isVoice && c.id !== 'livekit_lounge') ||
            guild.channels[0];
          selectRoom(firstText.id);
        }
        if (id.startsWith('dc_guild_') && !isGuestMode) {
          const lastSync = guildSyncTimestampsRef.current[id] || 0;
          if (!guild || guild.channels.length === 0 || Date.now() - lastSync > 60_000) {
            guildSyncTimestampsRef.current[id] = Date.now();
            const base = (matrix.getCustomServerUrl() || 'http://127.0.0.1:4175').replace(/\/+$/, '');
            const token = matrix.getAccessToken();
            void fetch(`${base}/api/discord/guild/${encodeURIComponent(id)}/sync-channels`, {
              method: 'POST',
              headers: token ? { Authorization: `Bearer ${token}` } : {},
            })
              .then(async res => {
                if (res.ok) {
                  const refreshed = await matrix.loadInitialRooms();
                  setRooms(refreshed.rooms);
                  setGuilds(refreshed.guilds);
                  if (!guild || guild.channels.length === 0) {
                    const syncedGuild = refreshed.guilds.find(g => g.id === id);
                    if (syncedGuild && syncedGuild.channels.length > 0) {
                      const firstText =
                        syncedGuild.channels.find(c => !c.isVoice && c.id !== 'livekit_lounge') ||
                        syncedGuild.channels[0];
                      selectRoom(firstText.id);
                    }
                  }
                }
              })
              .catch(() => {});
          }
        }
      }
    },
    [rooms, guilds, selectRoom, isGuestMode]
  );

  const handleToggleLayoutFormat = useCallback((nextFormat?: 'discord' | 'teamspeak') => {
    const current = vencord.getTheme();
    const target: 'discord' | 'teamspeak' =
      nextFormat || (current.layoutFormat === 'teamspeak' ? 'discord' : 'teamspeak');
    vencord.setTheme({
      ...current,
      layoutFormat: target,
    });
  }, []);

  const openSettingsTab = (tab: SettingsTab = 'themes') => {
    setSettingsInitialTab(tab);
    setIsSettingsOpen(true);
  };

  const openDiscordHub = (tab: DiscordHubTab = 'quests') => {
    setDiscordHubTab(tab);
    setIsDiscordHubOpen(true);
  };

  const handleRingUser = useCallback(
    async (targetUser: MatrixUser) => {
      const targetGuild = guilds.find(g => g.id === activeGuildId);
      const targetChannel = rooms.find(r => r.id === activeRoomId);
      if (!targetGuild && !targetChannel) return;
      const base = (matrix.getCustomServerUrl() || 'http://127.0.0.1:4175').replace(/\/+$/, '');
      const token = matrix.getAccessToken();
      await fetch(`${base}/api/servers/ring`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          targetUserId: targetUser.userId,
          targetDisplayName: targetUser.displayName,
          targetDiscordId: targetUser.discordId,
          guildId: targetGuild?.id || '',
          guildName: targetGuild?.name || targetChannel?.guildName || 'Server',
          channelId: targetChannel?.id || '',
          channelName: targetChannel?.name || 'general',
          isVoice: Boolean(targetChannel?.isVoice),
          fromUserId: effectiveUserId,
          fromDisplayName: effectiveDisplayName,
        }),
      }).catch(() => {});
      setRingToast(`📞 Ringing ${targetUser.displayName} to ${targetGuild?.name || 'Server'}...`);
      window.setTimeout(() => setRingToast(null), 3000);
    },
    [guilds, rooms, activeGuildId, activeRoomId, effectiveUserId, effectiveDisplayName]
  );

  const ringableContacts = React.useMemo(() => {
    const map = new Map<string, MatrixUser>();
    for (const m of activeGuildMembers) {
      if (m && m.userId && m.userId !== effectiveUserId && !map.has(m.userId)) {
        map.set(m.userId, m);
      }
    }
    for (const r of rooms) {
      if (!r.isDirect && !r.isGroupChat) continue;
      for (const m of r.members || []) {
        if (m && m.userId && m.userId !== effectiveUserId && !map.has(m.userId)) {
          map.set(m.userId, m);
        }
      }
    }
    return Array.from(map.values());
  }, [rooms, activeGuildMembers, effectiveUserId]);

  const [deviceSwitchToast, setDeviceSwitchToast] = useState<string | null>(null);
  useEffect(() => {
    let timer: number | null = null;
    const unsub = livekit.subscribeDeviceSwitch(ev => {
      const msg =
        ev.reason === 'connected'
          ? ev.kind === 'input'
            ? `🎙️ Auto-switched Mic → ${ev.label}`
            : `🎧 Auto-switched Output → ${ev.label}`
          : `⚠️ Unplugged — fell back to ${ev.label}`;
      setDeviceSwitchToast(msg);
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        setDeviceSwitchToast(null);
      }, 3500);
    });
    return () => {
      unsub();
      if (timer !== null) window.clearTimeout(timer);
    };
  }, []);

  const zoomHudPill = showZoomHud ? (
    <div
      data-testid="zoom-hud-pill"
      className="fixed top-9 right-4 z-[60] bg-[var(--bg-popout)]/95 border border-[var(--border-subtle)] shadow-xl rounded-full px-2.5 py-1 flex items-center gap-1.5 text-xs text-[var(--text-header)]"
    >
      <button
        type="button"
        onClick={() => zoomService.zoomOut()}
        aria-label="Zoom Out"
        className="w-5 h-5 rounded-full hover:bg-[var(--bg-item-hover)] flex items-center justify-center font-bold cursor-pointer"
        title="Zoom Out"
      >
        -
      </button>
      <span className="font-mono font-bold px-1 min-w-[42px] text-center">{zoomLevel}%</span>
      <button
        type="button"
        onClick={() => zoomService.zoomIn()}
        aria-label="Zoom In"
        className="w-5 h-5 rounded-full hover:bg-[var(--bg-item-hover)] flex items-center justify-center font-bold cursor-pointer"
        title="Zoom In"
      >
        +
      </button>
      <button
        type="button"
        onClick={() => zoomService.resetZoom()}
        className="ml-0.5 px-2 py-0.5 rounded-full bg-[var(--discord-blurple)] hover:bg-[var(--discord-blurple-hover)] text-white text-[11px] font-semibold cursor-pointer"
      >
        Reset
      </button>
    </div>
  ) : null;

  const cameraPreviewModal = (
    <WebcamBackgroundModal
      isOpen={isCameraPreviewOpen}
      onClose={() => setIsCameraPreviewOpen(false)}
      onTurnOnCamera={
        activeVoiceRoom
          ? async () => {
              await livekit.setCamera(true);
            }
          : undefined
      }
    />
  );

  if (!isAuthenticated && !isGuestMode) {
    return (
      <div className="flex flex-col h-full w-full overflow-hidden bg-[var(--bg-frame)] relative">
        <TitleBar
          engineMode={engineMode}
          onToggleEngineMode={handleToggleEngineMode}
          onToggleOverlay={() => overlayService.toggleEnabled()}
          onOpenMicrosoftStore={() => setIsStoreModalOpen(true)}
          onOpenCameraPreview={() => setIsCameraPreviewOpen(true)}
          layoutFormat={layoutFormat}
          onToggleLayoutFormat={handleToggleLayoutFormat}
          zoomLevel={zoomLevel}
          onZoomIn={() => zoomService.zoomIn()}
          onZoomOut={() => zoomService.zoomOut()}
          onZoomReset={() => zoomService.resetZoom()}
        />
        {zoomHudPill}
        <div className="flex-1 min-h-0 overflow-auto">
          <LoginModal
            onLogin={handleLogin}
            onSampleGuest={handleEnterGuestMode}
            onModeChange={nextMode => setEngineMode(nextMode)}
            onOpenDiscordConnect={() => setIsDiscordConnectOpen(true)}
          />
        </div>
        <MicrosoftStoreModal
          isOpen={isStoreModalOpen}
          onClose={() => setIsStoreModalOpen(false)}
        />
        {cameraPreviewModal}
      </div>
    );
  }

  const activeGuild = activeGuildId ? guilds.find(g => g.id === activeGuildId) || null : null;
  const currentRoom =
    rooms.find(r => r.id === activeRoomId) ||
    rooms[0] || {
      id: 'placeholder',
      name: 'general',
      isDirect: false,
      isGroupChat: false,
      members: [],
    };

  const isCurrentRoomVoice = activeVoiceRoom !== null;

  return (
    <div className="flex flex-col h-full w-full overflow-hidden bg-[var(--bg-servers)] relative">
      <TitleBar
        engineMode={engineMode}
        onToggleEngineMode={handleToggleEngineMode}
        discordClientMode={discordClientMode}
        onChangeDiscordClientMode={handleChangeDiscordClientMode}
        onOpenDiscordHub={() => openDiscordHub('quests')}
        onOpenEquicord={() => setIsEquicordOpen(true)}
        onOpenScripts={() => setIsScriptsOpen(true)}
        onOpenCoBrowse={() => setIsCoBrowseOpen(prev => !prev)}
        isCoBrowsing={isCoBrowseOpen}
        onToggleOverlay={() => overlayService.toggleEnabled()}
        onOpenMicrosoftStore={() => setIsStoreModalOpen(true)}
        onOpenCameraPreview={() => setIsCameraPreviewOpen(true)}
        layoutFormat={layoutFormat}
        onToggleLayoutFormat={handleToggleLayoutFormat}
        zoomLevel={zoomLevel}
        onZoomIn={() => zoomService.zoomIn()}
        onZoomOut={() => zoomService.zoomOut()}
        onZoomReset={() => zoomService.resetZoom()}
        onOpenSoundboard={() => setIsSoundboardOpen(prev => !prev)}
        onOpenMinecraftConsole={() => setIsMinecraftConsoleOpen(true)}
        onOpenLargeFileShare={() => setIsLargeFileModalOpen(true)}
        onOpenClips={() => setIsClipsOpen(true)}
        onOpenMusicApps={() => setIsMusicAppsOpen(true)}
        onOpenGameHub={() => setIsGameHubOpen(true)}
        onOpenFoodHub={() => setIsFoodHubOpen(true)}
        onOpenSuggestions={() => setIsSuggestionsOpen(true)}
        onOpenBotBuilder={() => setIsBotBuilderOpen(true)}
        onOpenActivityTracker={() => setIsActivityTrackerOpen(true)}
        onOpenServerEvents={() => setIsServerEventsOpen(true)}
        onOpenDiscordConnect={() => setIsDiscordConnectOpen(true)}
      />

      {/* Sandbox Mode Banner */}
      {isGuestMode && (
        <div className="bg-[var(--bg-channels)] border-b border-[var(--border-subtle)] px-4 py-1.5 flex items-center justify-between text-xs text-[var(--text-normal)] z-20 flex-shrink-0 flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-[var(--status-online)] animate-pulse" />
            <span className="font-semibold text-[var(--text-header)]">Sandbox Mode</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setTempChannelName('');
                setTempChannelError(null);
                setIsCreateTempChannelOpen(true);
              }}
              className="bg-[var(--discord-blurple)] hover:bg-[var(--discord-blurple-hover)] text-white font-semibold px-2.5 py-1 rounded-md text-xs transition-colors flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Channel</span>
            </button>
            <button
              type="button"
              onClick={handleExitGuestMode}
              className="bg-[var(--bg-userpanel)] hover:bg-[var(--bg-item-hover)] text-[var(--text-normal)] hover:text-[var(--text-header)] px-2.5 py-1 rounded-md text-xs transition-colors cursor-pointer border border-[var(--border-subtle)]"
            >
              <span>Sign In</span>
            </button>
          </div>
        </div>
      )}

      {/* Workspace Body: Direct Discord Mode OR TeamSpeak Classic Tree Format OR Standard 4-Column Layout */}
      {isNativeDiscordView ? (
        <div className="flex-1 min-h-0 w-full flex overflow-hidden bg-[var(--bg-channels)]">
          <Suspense fallback={null}>
            <DiscordNativeEmbed
              onOpenSettings={() => openSettingsTab('account')}
              onOpenEquicord={() => setIsEquicordOpen(true)}
              onOpenConnectModal={() => setIsDiscordConnectOpen(true)}
              onSwitchToProtutech={() => handleChangeDiscordClientMode('bridged')}
            />
          </Suspense>
        </div>
      ) : (layoutFormat as string) === 'teamspeak' ? (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-[var(--bg-chat)]">
          <Suspense fallback={null}>
            <TeamSpeakLayout
            guilds={guilds}
            activeGuildId={activeGuildId}
            rooms={rooms}
            activeRoomId={activeRoomId}
            currentRoom={currentRoom}
            messages={messages}
            voiceParticipants={voiceParticipants}
            activeVoiceRoom={activeVoiceRoom}
            rtcPing={rtcPing}
            effectiveUserId={effectiveUserId}
            effectiveDisplayName={effectiveDisplayName}
            isGuestMode={isGuestMode}
            isCoBrowseOpen={isCoBrowseOpen}
            coBrowseInitialQuery={coBrowseInitialQuery}
            zoomLevel={zoomLevel}
            onSelectGuild={handleSelectGuild}
            onSelectRoom={selectRoom}
            onJoinVoice={handleJoinVoice}
            onJoinDiscordCall={handleJoinDiscordCall}
            onDisconnectVoice={handleDisconnectVoice}
            onSendMessage={handleSendMessage}
            onMediaSent={handleMediaSent}
            onSendMediaGuest={handleSendMediaGuest}
            onEditMessage={handleEditMessage}
            onAddReaction={handleAddReaction}
            onDeleteMessage={handleDeleteMessage}
            onMessageInjected={handleInjectedMessage}
            onSelectUser={user => setSelectedProfileUser(user)}
            onOpenSettings={tab => openSettingsTab(tab || 'themes')}
            onOpenSoundboard={() => setIsSoundboardOpen(prev => !prev)}
            onOpenCameraPreview={() => setIsCameraPreviewOpen(true)}
            onToggleCoBrowse={() => setIsCoBrowseOpen(prev => !prev)}
            onCloseCoBrowse={() => {
              setIsCoBrowseOpen(false);
              setCoBrowseInitialQuery(undefined);
            }}
            onOpenLargeFileShare={() => setIsLargeFileModalOpen(true)}
            onOpenScripts={() => setIsScriptsOpen(true)}
            onOpenDiscordHub={() => openDiscordHub('quests')}
            onOpenEquicord={() => setIsEquicordOpen(true)}
            onOpenAddModal={() => handleOpenAddModal('server')}
            onSwitchToDiscordLayout={() => handleToggleLayoutFormat('discord')}
            onZoomIn={() => zoomService.zoomIn()}
            onZoomOut={() => zoomService.zoomOut()}
            onZoomReset={() => zoomService.resetZoom()}
          />
          </Suspense>
        </div>
      ) : (
        <div className="flex-1 min-h-0 w-full flex overflow-hidden bg-[var(--bg-channels)]">
          {/* 1. Left Server Rail */}
          <ServerRail
            guilds={guilds}
            activeGuildId={activeGuildId}
            engineMode={engineMode}
            onSelectGuild={handleSelectGuild}
            onOpenAddModal={() => handleOpenAddModal('server')}
            onOpenDiscordHub={tab => openDiscordHub(tab || 'quests')}
            onOpenEquicord={() => setIsEquicordOpen(true)}
            onResyncAllServers={handleResyncAllDiscordServers}
            isResyncingServers={isResyncingServers}
          />

          <>

          {/* 2. Channel & DM Sidebar */}
          <div className="flex flex-col h-full min-h-0 flex-shrink-0">
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              <ChannelSidebar
                activeGuild={activeGuild}
                rooms={rooms}
                activeRoomId={activeRoomId}
                onSelectRoom={selectRoom}
                onJoinVoice={handleJoinVoice}
                onJoinDiscordCall={handleJoinDiscordCall}
                activeVoiceRoomId={activeVoiceRoom}
                onOpenAddModal={handleOpenAddModal}
                onOpenVoiceProxy={() => setIsVoiceProxyOpen(true)}
                voiceParticipants={voiceParticipants}
                currentUserId={effectiveUserId}
                ownDiscordId={userProfile.discordId}
                ownDisplayName={effectiveDisplayName}
                ownAvatarUrl={userProfile.avatarUrl.trim() || undefined}
                onOpenDiscordHub={tab => openDiscordHub(tab || 'quests')}
                onOpenEquicord={() => setIsEquicordOpen(true)}
                onOpenScripts={() => setIsScriptsOpen(true)}
                onEditChannel={ch => setEditingChannel(ch)}
                onOpenServerSettings={g => setEditingGuild(g)}
                onOpenDiscordConnect={() => setIsDiscordConnectOpen(true)}
                onOpenRingModal={activeGuild ? () => setIsRingModalOpen(true) : undefined}
                onOpenServerEvents={() => setIsServerEventsOpen(true)}
                onOpenInviteModal={() => setIsInviteModalOpen(true)}
              />
            </div>

            {/* Bottom Voice Panel (if connected) */}
            {activeVoiceRoom && (
              <VoicePanel
                roomName={activeVoiceRoom}
                rtcPing={rtcPing}
                onDisconnect={handleDisconnectVoice}
                onOpenCoBrowse={() => setIsCoBrowseOpen(prev => !prev)}
                isCoBrowsing={isCoBrowseOpen}
                onOpenSoundboard={() => setIsSoundboardOpen(prev => !prev)}
                isSoundboardOpen={isSoundboardOpen}
                onOpenCameraPreview={() => setIsCameraPreviewOpen(true)}
                onOpenClips={() => setIsClipsOpen(true)}
              />
            )}

            {/* Bottom User Controls Bar */}
            <UserBar
              userId={effectiveUserId}
              displayName={effectiveDisplayName}
              avatarUrl={userProfile.avatarUrl.trim() || undefined}
              onOpenSettings={() => openSettingsTab('themes')}
              onOpenVoiceSettings={() => openSettingsTab('voice')}
              onOpenAdminPanel={isAdminEditionEnabled() ? () => setIsAdminModalOpen(true) : undefined}
              onOpenProfile={() => openSettingsTab('profile')}
              onViewOwnProfile={() =>
                setSelectedProfileUser({
                  userId: effectiveUserId,
                  username: userProfile.username,
                  displayName: effectiveDisplayName,
                  avatarUrl: userProfile.avatarUrl.trim() || undefined,
                  avatarDecorationUrl: userProfile.avatarDecorationUrl,
                  nameplateUrl: userProfile.nameplateUrl,
                  nameplateVideoUrl: userProfile.nameplateVideoUrl,
                  displayNameStyle: userProfile.displayNameStyle,
                  profileEffectMeta: userProfile.profileEffectMeta,
                  bannerUrl: userProfile.bannerUrl,
                  bannerColor: userProfile.bannerColor,
                  accentColor: userProfile.accentColor,
                  themeColors: userProfile.themeColors,
                  bio: userProfile.bio,
                  pronouns: userProfile.pronouns,
                  presence: userProfile.presence,
                  statusMsg: userProfile.customStatus,
                  guildTag: userProfile.guildTag,
                  badges: userProfile.badges,
                  badgeItems: userProfile.badgeItems,
                  discordId: userProfile.discordId,
                  discordJoinDate: userProfile.createdAt || undefined,
                })
              }
              onToggleOverlay={() => overlayService.toggleEnabled()}
              onOpenMinecraftConsole={() => setIsMinecraftConsoleOpen(true)}
              onOpenSoundboard={() => setIsSoundboardOpen(prev => !prev)}
              isSoundboardOpen={isSoundboardOpen}
              onOpenCameraPreview={() => setIsCameraPreviewOpen(true)}
            />
          </div>

          {/* 3. Main Chat, Voice, & Co-Browse Stage Area */}
          <div className="flex-1 flex flex-col h-full min-w-0 min-h-0 overflow-hidden rounded-tl-xl border-t border-l border-[var(--border-subtle)] bg-[var(--bg-chat)]">
            {dockedStreamTarget && (
              <InlineDiscordStreamPlayer
                target={dockedStreamTarget}
                onExpand={(t) => setActiveStreamTarget(t)}
                onClose={() => setDockedStreamTarget(null)}
              />
            )}
            {(isCoBrowseOpen || isCurrentRoomVoice || activeActivity) && (
              <div
                className={`flex-shrink-0 flex flex-col ${
                  isVoiceStageExpanded
                    ? 'max-h-[82%] overflow-y-auto'
                    : isCoBrowseOpen || activeActivity
                    ? 'max-h-[70%] overflow-y-auto'
                    : 'overflow-visible'
                }`}
              >
                {/* Synchronized Co-Browser & Built-In Search Engine */}
                {isCoBrowseOpen && (
                  <SharedBrowserStage
                    isOpen={isCoBrowseOpen}
                    roomName={activeVoiceRoom || currentRoom.name}
                    roomId={currentRoom.id}
                    initialQueryOrUrl={coBrowseInitialQuery}
                    onClose={() => {
                      setIsCoBrowseOpen(false);
                      setCoBrowseInitialQuery(undefined);
                    }}
                    onShareToChat={text => void handleSendMessage(text)}
                  />
                )}

                {/* LiveKit Dual-Mode Voice / Video / Screen Share Stage */}
                {isCurrentRoomVoice && (
                  <VoiceStage
                    participants={voiceParticipants}
                    roomName={activeVoiceRoom || 'Voice Channel'}
                    onToggleCoBrowse={() => setIsCoBrowseOpen(prev => !prev)}
                    isCoBrowsing={isCoBrowseOpen}
                    onOpenSoundboard={() => setIsSoundboardOpen(prev => !prev)}
                    onOpenCameraPreview={() => setIsCameraPreviewOpen(true)}
                    onDisconnect={handleDisconnectVoice}
                    isExpanded={isVoiceStageExpanded}
                    onToggleExpand={() => setIsVoiceStageExpanded(prev => !prev)}
                    isCollapsed={isVoiceStageCollapsed}
                    onToggleCollapse={() => setIsVoiceStageCollapsed(prev => !prev)}
                  />
                )}

                {/* Embedded Synchronized Activity Stage (Mini-Games, YouTube, Web Browser) */}
                {activeActivity && (
                  <EmbeddedActivityStage
                    activity={activeActivity}
                    onClose={() => setActiveActivity(null)}
                  />
                )}
              </div>
            )}

            {/* 1-Click Live Direct Discord Banner when viewing paused bridged Discord channel */}
            {!isNativeDiscordView &&
              currentRoom &&
              (currentRoom.syncSource === 'discord' ||
                currentRoom.serverKind === 'discord' ||
                Boolean(currentRoom.discordChannelId)) &&
              !isDiscordBridgeConnected && (
                <div className="mx-3 mt-2 px-3 py-2 rounded-lg border border-amber-500/40 bg-amber-500/10 flex items-center justify-between gap-3 text-xs text-amber-100 shrink-0">
                  <span>
                    Discord bridged sync is paused to protect your account from anti-bot lockouts. Switch to{' '}
                    <strong>Direct Discord Mode</strong> for live servers, online people, voice calls &amp; screen shares.
                  </span>
                  <button
                    type="button"
                    onClick={() => handleChangeDiscordClientMode('direct_equicord')}
                    className="shrink-0 rounded-md bg-[var(--discord-blurple)] px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90 transition cursor-pointer"
                  >
                    Open Live Direct Discord
                  </button>
                </div>
              )}

            {/* Chat Area */}
            <ChatArea
              onEditChannel={ch => setEditingChannel(ch)}
              room={currentRoom}
              messages={messages}
              onSendMessage={handleSendMessage}
              onMediaSent={handleMediaSent}
              onSendMediaGuest={handleSendMediaGuest}
              onEditMessage={handleEditMessage}
              onAddReaction={handleAddReaction}
              onDeleteMessage={handleDeleteMessage}
              onJoinVoice={handleJoinVoice}
              isVoiceActive={isCurrentRoomVoice}
              onToggleMemberList={() => setShowMemberList(!showMemberList)}
              showMemberList={showMemberList}
              onOpenSyncLater={handleOpenSyncLater}
              onOpenActivity={() => setIsActivityModalOpen(true)}
              onOpenLargeFileShare={() => setIsLargeFileModalOpen(true)}
              onOpenCoBrowse={() => setIsCoBrowseOpen(prev => !prev)}
              onOpenClipper={() => setIsClipperOpen(true)}
              onOpenAiAgent={() => setIsAiAgentOpen(true)}
              onOpenScripts={() => setIsScriptsOpen(true)}
              onSelectUser={user => setSelectedProfileUser(user)}
              onOpenInviteModal={() => setIsInviteModalOpen(true)}
              onMessageInjected={handleInjectedMessage}
              currentUserId={effectiveUserId}
              currentUserName={effectiveDisplayName}
              isGuestMode={isGuestMode}
            />
          </div>

          {/* 4. Right Member Sidebar */}
          {showMemberList && (
            <MemberList
              members={(() => {
                const raw =
                  activeGuild && activeGuildMembers.length > 0
                    ? activeGuildMembers
                    : currentRoom.members;
                const ownDcId = userProfile.discordId ? String(userProfile.discordId) : '';
                const deduped: MatrixUser[] = [];
                const seen = new Set<string>();
                let mergedSelf: MatrixUser | null = null;
                for (const m of raw) {
                  if (!m) continue;
                  const isSelf =
                    m.userId === effectiveUserId ||
                    (ownDcId !== '' &&
                      (String(m.discordId || '') === ownDcId ||
                        m.userId === `@dc_${ownDcId}:discord.bridge`));
                  if (isSelf) {
                    if (mergedSelf === null) {
                      mergedSelf = { ...m };
                    } else {
                      const prev: MatrixUser = mergedSelf;
                      mergedSelf = {
                        ...prev,
                        ...m,
                        roleName: m.roleName || prev.roleName,
                        roleColor: m.roleColor || prev.roleColor,
                        rolePosition: Math.max(
                          m.rolePosition ?? 0,
                          prev.rolePosition ?? 0
                        ),
                        isOwner: Boolean(m.isOwner || prev.isOwner),
                        discordId: m.discordId || prev.discordId || ownDcId || undefined,
                      };
                    }
                    continue;
                  }
                  const key = m.discordId ? `dc:${m.discordId}` : `uid:${m.userId}`;
                  if (seen.has(key)) continue;
                  seen.add(key);
                  deduped.push(m);
                }
                if (mergedSelf) {
                  deduped.unshift(
                    Object.assign({}, mergedSelf, {
                      displayName: effectiveDisplayName,
                      avatarUrl: userProfile.avatarUrl.trim() || mergedSelf.avatarUrl,
                      avatarDecorationUrl:
                        userProfile.avatarDecorationUrl || mergedSelf.avatarDecorationUrl,
                      guildTag: userProfile.guildTag || mergedSelf.guildTag,
                      presence: userProfile.presence || mergedSelf.presence,
                    })
                  );
                }
                return deduped;
              })()}
              onSelectUser={user => setSelectedProfileUser(user)}
              onRingUser={activeGuild ? (user) => void handleRingUser(user) : undefined}
              currentUserId={effectiveUserId}
              activeVoiceByUserId={activeVoiceByUserId}
              guildOwnerId={activeGuild?.ownerId}
              roomOwnerId={(currentRoom as { ownerId?: string }).ownerId}
              isGroupChat={Boolean(currentRoom.isGroupChat)}
              onInvitePeople={() => setIsInviteModalOpen(true)}
              activeGuildDiscordId={activeGuild?.id?.replace(/^dc_guild_/, '')}
              onWatchStream={t => setMemberStreamTarget(t)}
              onJoinVoiceById={(rid) => {
                const r = rooms.find(x => x.id === rid);
                if (r) void handleJoinVoice(r);
              }}
            />
          )}
          </>
        </div>
      )}

      {/* Optional Universal AI Agent Modal (All Cloud APIs + Self-Hosted LLMs) */}
      <Suspense fallback={null}>
      <AiAgentModal
        isOpen={isAiAgentOpen}
        onClose={() => setIsAiAgentOpen(false)}
        activeRoomName={currentRoom?.name || 'chat'}
        recentRoomContext={messages
          .slice(-12)
          .map(m => `${m.senderName}: ${m.body}`)
          .join('\n')}
        onShareToChat={text => {
          void handleSendMessage(text);
        }}
      />

      {/* Medal-Style Low-CPU Game Clipper & Direct Clip Insert Modal */}
      <ClipperModal
        isOpen={isClipperOpen}
        onClose={() => setIsClipperOpen(false)}
        activeRoomName={currentRoom?.name || 'chat'}
        onInsertClipToChat={async (file, clip) => {
          const targetId = currentRoom?.id || activeRoomId;
          if (!targetId) return;
          if (!isGuestMode && matrix.isAuthenticated()) {
            const sent = await matrix.sendMediaMessage(targetId, file);
            if (sent) {
              handleMediaSent(sent);
            }
            if (clip.killsCount) {
              void handleSendMessage(`🎬 **${clip.title}** — 🔥 ${clip.killsCount} Kills`);
            }
          } else {
            await handleSendMediaGuest(targetId, file);
          }
        }}
      />

      {/* Soundboard Popover */}
      <SoundboardPopover
        isOpen={isSoundboardOpen}
        onClose={() => setIsSoundboardOpen(false)}
        senderName={effectiveDisplayName}
      />

      {/* Camera Preview & Virtual Backgrounds Modal */}
      {cameraPreviewModal}

      {/* Transient 2-Second Zoom HUD Pill */}
      {zoomHudPill}

      {/* Transient Audio Device Auto-Switch Toast */}
      {deviceSwitchToast && (
        <div
          data-testid="device-switch-toast"
          className="fixed bottom-4 right-4 z-[9950] bg-[var(--bg-popout)]/95 border border-[var(--border-subtle)] shadow-2xl rounded-lg px-3.5 py-2 text-xs font-semibold text-[var(--text-header)] flex items-center gap-2"
        >
          <span>{deviceSwitchToast}</span>
        </div>
      )}

      {/* Non-intrusive Bottom-Right Soundboard Play Toasts */}
      {soundboardToasts.length > 0 && (
        <div
          data-testid="soundboard-play-toasts"
          className={`fixed right-4 z-40 flex flex-col gap-1.5 pointer-events-none ${
            updateAvailable ? 'bottom-20' : 'bottom-4'
          }`}
        >
          {soundboardToasts.map(toast => {
            const isSelf =
              toast.senderName === effectiveDisplayName || toast.senderName === 'You';
            return (
              <div
                key={toast.id}
                className="px-3.5 py-2 rounded-lg bg-[var(--bg-popout)]/95 border border-[var(--border-accent)] shadow-xl text-xs text-[var(--text-header)] flex items-center gap-2 animate-fadeIn"
              >
                <span className="text-base leading-none">{toast.emoji}</span>
                <span>
                  <strong className="font-semibold text-[var(--text-header)]">
                    {isSelf ? 'You' : toast.senderName}
                  </strong>{' '}
                  played <span className="font-semibold text-[var(--text-link)]">{toast.name}</span>
                </span>
              </div>
            );
          })}
        </div>
      )}

      {/* User Profile Modal */}
      <UserProfileModal
        user={selectedProfileUser}
        onClose={() => setSelectedProfileUser(null)}
        onSendGameInvite={inviteMsg => void handleSendMessage(inviteMsg)}
        isOwnProfile={selectedProfileUser?.userId === effectiveUserId}
        onOpenProfileCustomization={() => {
          setSelectedProfileUser(null);
          openSettingsTab('profile');
        }}
      />

      {/* Minecraft RCON Console & Logs Modal */}
      <MinecraftConsoleModal
        isOpen={isMinecraftConsoleOpen}
        onClose={() => setIsMinecraftConsoleOpen(false)}
      />

      {/* Mini-Games & Shared Web Activity Modal */}
      <ActivityModal
        isOpen={isActivityModalOpen}
        room={currentRoom}
        onClose={() => setIsActivityModalOpen(false)}
        onLaunchActivity={activity => {
          setActiveActivity(activity);
          setIsActivityModalOpen(false);
        }}
        onOpenCoBrowse={initialQuery => {
          setCoBrowseInitialQuery(initialQuery);
          setIsCoBrowseOpen(true);
        }}
      />

      {/* Settings & Customization Modal */}
      <QuickSwitcherModal
        isOpen={isQuickSwitcherOpen}
        onClose={() => setIsQuickSwitcherOpen(false)}
        guilds={guilds}
        rooms={rooms}
        onSelectGuild={guildId => setActiveGuildId(guildId)}
        onSelectRoom={roomId => setActiveRoomId(roomId)}
        onJoinVoice={room => void handleJoinVoice(room)}
      />

      <SettingsModal
        key={isSettingsOpen ? `open-${settingsInitialTab}` : 'closed'}
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        userId={effectiveUserId}
        onLogout={handleLogout}
        initialTab={settingsInitialTab}
        onOpenMicrosoftStore={() => setIsStoreModalOpen(true)}
        onOpenDiscordHub={tab => {
          setIsSettingsOpen(false);
          openDiscordHub(tab || 'quests');
        }}
        onOpenEquicord={() => {
          setIsSettingsOpen(false);
          setIsEquicordOpen(true);
        }}
        onOpenSoundboard={() => {
          setIsSettingsOpen(false);
          setIsSoundboardOpen(true);
        }}
        onOpenDiscordConnect={() => {
          setIsSettingsOpen(false);
          setIsDiscordConnectOpen(true);
        }}
        discordClientMode={discordClientMode}
        onChangeDiscordClientMode={handleChangeDiscordClientMode}
        onResyncAllServers={handleResyncAllDiscordServers}
        isResyncingServers={isResyncingServers}
      />

      {/* Discord Hub Modal (Quests, Friends, Nitro, Inbox, Discover) */}
      <DiscordHubModal
        isOpen={isDiscordHubOpen}
        onClose={() => setIsDiscordHubOpen(false)}
        initialTab={discordHubTab}
        onSelectChannelByName={channelName => {
          const target = rooms.find(
            r => r.name.toLowerCase() === channelName.toLowerCase() || r.id === channelName
          );
          if (target) {
            if (target.guildId) setActiveGuildId(target.guildId);
            selectRoom(target.id);
          }
          setIsDiscordHubOpen(false);
        }}
        onStartVoiceCall={targetName => {
          void livekit.joinVoice(targetName, effectiveUserId, effectiveDisplayName);
          setActiveVoiceRoom(livekit.getActiveRoom() || targetName);
          setVoiceParticipants(livekit.getParticipants());
          setIsDiscordHubOpen(false);
        }}
        onOpenDiscordConnect={() => {
          setIsDiscordHubOpen(false);
          setIsDiscordConnectOpen(true);
        }}
      />

      {/* Equicord Plugins & Custom Mod Manager Modal */}
      <EquicordModal
        isOpen={isEquicordOpen}
        onClose={() => setIsEquicordOpen(false)}
      />

      {/* Scripts, Webhooks & Minecraft Chat Bridge API Modal */}
      <ScriptingModal
        isOpen={isScriptsOpen}
        onClose={() => setIsScriptsOpen(false)}
        activeRoomId={currentRoom.id !== 'placeholder' ? currentRoom.id : activeRoomId}
        activeRoomName={currentRoom.name}
        onMessageInjected={handleInjectedMessage}
      />

      {/* Zero-Size-Cap Large File Transfer Modal */}
      <LargeFileShareModal
        isOpen={isLargeFileModalOpen}
        onClose={() => setIsLargeFileModalOpen(false)}
        activeRoomId={currentRoom.id !== 'placeholder' ? currentRoom.id : activeRoomId || 'general'}
        senderId={effectiveUserId}
        senderName={effectiveDisplayName}
        onShareComplete={handleInjectedMessage}
      />

      {/* Voice Gateway & Call Proxy Modal (Discord / Stoat) */}
      <VoiceProxyModal
        isOpen={isVoiceProxyOpen}
        onClose={() => setIsVoiceProxyOpen(false)}
        availableChannels={rooms.map(r => ({
          id: r.discordChannelId || r.id,
          name: r.name,
          type: r.isVoice ? 'voice' : 'text',
          guildId: r.discordGuildId || r.guildId,
        }))}
      />

      {/* Microsoft Store Install & Publishing Hub Modal */}
      <MicrosoftStoreModal
        isOpen={isStoreModalOpen}
        onClose={() => setIsStoreModalOpen(false)}
      />

      {/* Add / Sync Conversation Modal */}
      {editingChannel && (
        <ChannelSettingsModal
          channel={editingChannel}
          onClose={() => setEditingChannel(null)}
          onSave={async (roomId, updates) => {
            const updated = await matrix.updateRoomSettings(roomId, updates);
            if (updated) {
              setRooms(prev => prev.map(r => (r.id === roomId ? updated : r)));
              setGuilds(prev =>
                prev.map(g => ({
                  ...g,
                  channels: g.channels.map(c => (c.id === roomId ? updated : c)),
                }))
              );
            }
          }}
          onDelete={async roomId => {
            const ok = await matrix.deleteRoom(roomId);
            if (ok) {
              setRooms(prev => prev.filter(r => r.id !== roomId));
              setGuilds(prev =>
                prev.map(g => ({
                  ...g,
                  channels: g.channels.filter(c => c.id !== roomId),
                }))
              );
              if (activeRoomId === roomId) setActiveRoomId(null);
            }
          }}
        />
      )}

      {editingGuild && (
        <ServerSettingsModal
          guild={editingGuild}
          onClose={() => setEditingGuild(null)}
          onSave={async (guildId, updates) => {
            const updated = await matrix.updateGuildSettings(guildId, updates);
            if (updated) {
              setGuilds(prev => prev.map(g => (g.id === guildId ? { ...g, ...updated } : g)));
            }
          }}
        />
      )}

      <AddConversationModal
        isOpen={isAddModalOpen}
        initialTab={addModalTab}
        onClose={() => setIsAddModalOpen(false)}
        onSuccess={targetId => {
          void loadData(targetId);
        }}
      />

      {isAdminModalOpen && (
        <AdminControlsModal
          isOpen={isAdminModalOpen}
          onClose={() => setIsAdminModalOpen(false)}
        />
      )}

      <DiscordStreamViewerModal
        target={memberStreamTarget}
        onClose={() => setMemberStreamTarget(null)}
      />

      {isNotepadOpen && (
        <MiniNotepadDrawer
          isOpen={isNotepadOpen}
          onClose={() => setIsNotepadOpen(false)}
        />
      )}

      {pendingDiscordCallRoom && (
        <DiscordCallWarningModal
          room={pendingDiscordCallRoom}
          onConfirm={() => {
            const target = pendingDiscordCallRoom;
            setPendingDiscordCallRoom(null);
            void executeJoinDiscordCall(target);
          }}
          onCancel={() => setPendingDiscordCallRoom(null)}
        />
      )}

      <DiscordConnectModal
        isOpen={isDiscordConnectOpen}
        onClose={() => setIsDiscordConnectOpen(false)}
        onConnected={() => {
          void loadData();
        }}
        onOpenNativeDiscord={() => {
          setIsDiscordConnectOpen(false);
          handleChangeDiscordClientMode('direct_equicord');
        }}
      />

      <MusicAppsModal
        isOpen={isMusicAppsOpen}
        onClose={() => setIsMusicAppsOpen(false)}
        onShareToChat={(text) => {
          if (currentRoom?.id) void handleSendMessage(text);
        }}
      />

      <ServerRingModal
        isOpen={isRingModalOpen}
        onClose={() => setIsRingModalOpen(false)}
        guildName={activeGuild?.name || currentRoom?.guildName || 'Server'}
        channelName={currentRoom?.name || 'general'}
        contacts={ringableContacts}
        onRingUser={handleRingUser}
      />

      <DiscordStreamViewerModal
        target={activeStreamTarget}
        onClose={() => setActiveStreamTarget(null)}
      />
      <GameHubModal
        isOpen={isGameHubOpen}
        onClose={() => setIsGameHubOpen(false)}
        onShareToChat={(text) => {
          if (currentRoom?.id) void handleSendMessage(text);
        }}
      />
      <FoodHubModal
        isOpen={isFoodHubOpen}
        onClose={() => setIsFoodHubOpen(false)}
        onShareToChat={(text) => {
          if (currentRoom?.id) void handleSendMessage(text);
        }}
      />
      <SuggestionsModal
        isOpen={isSuggestionsOpen}
        onClose={() => setIsSuggestionsOpen(false)}
        currentUserName={effectiveDisplayName}
      />
      <BotBuilderModal
        isOpen={isBotBuilderOpen}
        onClose={() => setIsBotBuilderOpen(false)}
        activeRoomId={currentRoom?.id || null}
      />
      <ActivityTrackerModal
        isOpen={isActivityTrackerOpen}
        onClose={() => setIsActivityTrackerOpen(false)}
        onShareToChat={(text) => {
          if (currentRoom?.id) void handleSendMessage(text);
        }}
      />
      <ServerEventsModal
        isOpen={isServerEventsOpen}
        onClose={() => setIsServerEventsOpen(false)}
        guildId={activeGuild?.id || null}
        guildName={activeGuild?.name || 'Protutech'}
        currentUserName={effectiveDisplayName}
        onShareToChat={(text) => {
          if (currentRoom?.id) void handleSendMessage(text);
        }}
      />
      <InviteModal
        isOpen={isInviteModalOpen}
        onClose={() => setIsInviteModalOpen(false)}
        guildId={activeGuild?.id || null}
        guildName={activeGuild?.name || 'Protutech'}
        roomId={currentRoom?.id || null}
        roomName={currentRoom?.name || 'general'}
        inviterName={effectiveDisplayName}
        onShareToChat={(text) => {
          if (currentRoom?.id) void handleSendMessage(text);
        }}
      />
      </Suspense>

      {/* Mobile Bottom Navigation Bar (Android / iOS / Small Screens) */}
      <nav
        aria-label="Mobile Navigation"
        className="md:hidden h-12 bg-[var(--bg-servers)] border-t border-[var(--border-subtle)] flex items-center justify-around px-2 flex-shrink-0 z-30"
      >
        <button
          type="button"
          onClick={() => setMobileView('nav')}
          className={`px-3 py-1 rounded-md text-xs font-bold ${mobileView === 'nav' ? 'bg-[var(--discord-blurple)] text-white' : 'text-[var(--text-muted)]'}`}
        >
          Servers
        </button>
        <button
          type="button"
          onClick={() => setMobileView('chat')}
          className={`px-3 py-1 rounded-md text-xs font-bold ${mobileView === 'chat' ? 'bg-[var(--discord-blurple)] text-white' : 'text-[var(--text-muted)]'}`}
        >
          Chat
        </button>
        <button
          type="button"
          onClick={() => setIsGameHubOpen(true)}
          className="px-3 py-1 rounded-md text-xs font-bold text-emerald-400"
        >
          Games
        </button>
        <button
          type="button"
          onClick={() => setIsFoodHubOpen(true)}
          className="px-3 py-1 rounded-md text-xs font-bold text-amber-400"
        >
          Food
        </button>
        <button
          type="button"
          onClick={() => setIsCoBrowseOpen(v => !v)}
          className="px-3 py-1 rounded-md text-xs font-bold text-sky-400"
        >
          Social
        </button>
        <button
          type="button"
          onClick={() => openSettingsTab('themes')}
          className="px-3 py-1 rounded-md text-xs font-bold text-[var(--text-muted)]"
        >
          Settings
        </button>
      </nav>

      <IncomingServerRingBanner
        currentUserId={effectiveUserId}
        onAccept={(ring: ServerRingEvent) => {
          if (ring.guildId) setActiveGuildId(ring.guildId);
          if (ring.channelId) {
            selectRoom(ring.channelId);
            const targetRoom = rooms.find(r => r.id === ring.channelId);
            if (targetRoom?.isVoice) void handleJoinVoice(targetRoom);
          }
        }}
      />

      {ringToast && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[9999] px-4 py-2 rounded-full bg-emerald-600 text-white text-xs font-bold shadow-xl">
          {ringToast}
        </div>
      )}

      <ClipsModal
        isOpen={isClipsOpen}
        onClose={() => setIsClipsOpen(false)}
        activeRoomName={activeVoiceRoom || rooms.find(r => r.id === activeRoomId)?.name}
        onShareClipToChat={clip => {
          if (activeRoomId) {
            void handleSendMessage(`🎬 Shared Instant Clip: ${clip.title} (${clip.durationSec}s)`);
          }
        }}
      />

      {/* Web Guest Invite Join Card (No Install Required) */}
      {pendingInvite && (
        <div className="fixed inset-0 z-[10000] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-2xl bg-[var(--bg-channels)] border border-[#5865f2]/50 shadow-2xl p-5 space-y-4">
            <div>
              <div className="text-xs font-bold uppercase tracking-wider text-[#9aa4ff]">Web Browser Invite</div>
              <h3 className="text-base font-bold text-[var(--text-header)] mt-1">
                {pendingInvite.inviterName} invited you to {pendingInvite.guildName}
              </h3>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                Channel: #{pendingInvite.roomName} • No app install required
              </p>
            </div>
            <input
              type="text"
              value={inviteGuestName}
              onChange={e => setInviteGuestName(e.target.value)}
              placeholder="Enter your display name..."
              className="w-full px-3 py-2 rounded-lg bg-[var(--bg-message-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-header)] outline-none"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingInvite(null)}
                className="px-3 py-1.5 rounded text-xs text-[var(--text-muted)] hover:text-white cursor-pointer"
              >
                Dismiss
              </button>
              <button
                type="button"
                onClick={async () => {
                  const res = await fetch(`/api/invites/${encodeURIComponent(pendingInvite.code)}/accept`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ guestName: inviteGuestName.trim() || 'Web Guest' }),
                  });
                  const d = await res.json().catch(() => null);
                  if (d?.ok) {
                    if (d.guildId) setActiveGuildId(d.guildId);
                    if (d.roomId) selectRoom(d.roomId);
                  }
                  setPendingInvite(null);
                  window.history.replaceState({}, '', window.location.pathname);
                }}
                className="px-4 py-1.5 rounded-lg bg-[#5865f2] hover:bg-[#4752c4] text-white text-xs font-bold cursor-pointer"
              >
                Join Now
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Optional Private Live Voice-to-Text Translator */}
      <VoiceTranslatorOverlay />

      {/* Optional In-Game Overlay HUD */}
      <InGameOverlay
        participants={voiceParticipants}
        activeVoiceRoom={activeVoiceRoom}
        rtcPing={rtcPing}
        onToggleMute={() => {
          if (voiceProxy.getSession().status === 'connected') {
            const next = !livekit.isMuted;
            livekit.isMuted = next;
            voiceProxy.setMute(next);
          } else {
            void livekit.setMute(!livekit.isMuted);
          }
        }}
        onToggleDeafen={() => {
          if (voiceProxy.getSession().status === 'connected') {
            const next = !livekit.isDeafened;
            livekit.isDeafened = next;
            voiceProxy.setDeafen(next);
          } else {
            livekit.setDeafened(!livekit.isDeafened);
          }
        }}
        onDisconnectVoice={handleDisconnectVoice}
        onQuickReply={async (roomId, text) => {
          if (isGuestMode) {
            const qrMsg: MatrixMessage = {
              id: `guest_qr_${Date.now()}`,
              roomId,
              sender: '@guest:local.protutech',
              senderName: effectiveDisplayName,
              avatarUrl: userProfile.avatarUrl.trim() || undefined,
              body: text,
              timestamp: Date.now(),
              source: 'app',
            };
            if (roomId === activeRoomIdRef.current) {
              setMessages(prev => [...prev, qrMsg]);
            }
            return;
          }
          const sent = await matrix.sendMessage(roomId, text);
          if (sent && roomId === activeRoomIdRef.current) {
            setMessages(prev => (prev.some(m => m.id === sent.id) ? prev : [...prev, sent]));
          }
        }}
      />

      {/* Create Temporary Channel Modal */}
      {isCreateTempChannelOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="temp-channel-modal-title"
          onClick={e => {
            if (e.target === e.currentTarget) {
              setIsCreateTempChannelOpen(false);
            }
          }}
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4 backdrop-blur-sm animate-fadeIn"
        >
          <div className="w-full max-w-md max-h-full overflow-y-auto bg-[var(--bg-card)] rounded-xl shadow-2xl p-6 border border-[var(--border-subtle)] relative">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border-subtle)]">
              <div className="flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-[var(--accent-cyan)]" />
                <h3
                  id="temp-channel-modal-title"
                  className="font-bold text-[var(--text-header)] text-base"
                >
                  New Channel
                </h3>
              </div>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setIsCreateTempChannelOpen(false)}
                className="text-[var(--text-muted)] hover:text-[var(--text-header)] transition-colors cursor-pointer p-1 rounded-lg hover:bg-[var(--bg-item-hover)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateTempChannel} className="space-y-4 mt-4">
              <div>
                <span className="text-xs font-semibold text-[var(--text-muted)] uppercase tracking-wider block mb-1.5">
                  Channel Type
                </span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    aria-pressed={tempChannelType === 'text'}
                    onClick={() => setTempChannelType('text')}
                    className={`p-3 rounded-lg border flex items-center gap-2.5 transition-all text-xs font-semibold cursor-pointer ${
                      tempChannelType === 'text'
                        ? 'bg-[var(--bg-item-active)] border-[var(--border-accent)] text-[var(--text-header)] shadow-md'
                        : 'bg-[var(--bg-channels)] border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-header)] hover:bg-[var(--bg-item-hover)]'
                    }`}
                  >
                    <Hash className="w-4 h-4 text-[var(--accent-cyan)]" />
                    <div className="text-left">
                      <div className="text-[var(--text-header)] font-bold">Text</div>
                      <div className="text-[10px] text-[var(--text-muted)]">Sandbox chat</div>
                    </div>
                  </button>

                  <button
                    type="button"
                    aria-pressed={tempChannelType === 'voice'}
                    onClick={() => setTempChannelType('voice')}
                    className={`p-3 rounded-lg border flex items-center gap-2.5 transition-all text-xs font-semibold cursor-pointer ${
                      tempChannelType === 'voice'
                        ? 'bg-[var(--bg-item-active)] border-[var(--border-accent)] text-[var(--text-header)] shadow-md'
                        : 'bg-[var(--bg-channels)] border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-header)] hover:bg-[var(--bg-item-hover)]'
                    }`}
                  >
                    <Volume2 className="w-4 h-4 text-[var(--status-online)]" />
                    <div className="text-left">
                      <div className="text-[var(--text-header)] font-bold">Voice</div>
                      <div className="text-[10px] text-[var(--text-muted)]">Mic, video &amp; share</div>
                    </div>
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="temp-channel-name-input"
                  className="text-xs font-semibold text-[var(--text-muted)] uppercase tracking-wider block mb-1.5"
                >
                  Channel Name
                </label>
                <div className="relative">
                  <input
                    id="temp-channel-name-input"
                    type="text"
                    value={tempChannelName}
                    onChange={e => setTempChannelName(e.target.value)}
                    placeholder={tempChannelType === 'text' ? 'e.g. testing-lounge' : 'e.g. squad-voice'}
                    className="w-full bg-[var(--bg-message-input)] border border-[var(--border-subtle)] rounded-md px-3 py-2 text-sm text-[var(--text-header)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--accent-cyan)] transition-colors"
                    autoFocus
                  />
                </div>
                {tempChannelError && (
                  <p className="text-xs text-[var(--status-dnd)] mt-1 flex items-center gap-1">
                    <AlertCircle className="w-3.5 h-3.5" />
                    <span>{tempChannelError}</span>
                  </p>
                )}
              </div>

              <div className="p-2.5 rounded-md bg-[var(--status-idle)]/10 border border-[var(--status-idle)]/25 text-[var(--text-normal)] text-xs flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-[var(--status-idle)] flex-shrink-0" />
                <span>Stored in memory for this tab session only.</span>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsCreateTempChannelOpen(false)}
                  className="px-3.5 py-2 text-xs font-semibold rounded-md text-[var(--text-muted)] hover:text-[var(--text-header)] hover:bg-[var(--bg-item-hover)] transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-bold rounded-md bg-[var(--discord-blurple)] hover:bg-[var(--discord-blurple-hover)] text-white transition-colors cursor-pointer shadow-md"
                >
                  Create Channel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Real-time live auto-update toast banner */}
      {autoUpdaterEnabled && updateAvailable && (
        <div className="fixed bottom-5 right-5 z-[999999] bg-[var(--bg-popout)] border border-[var(--border-accent)] shadow-2xl rounded-xl p-4 flex items-center gap-3 animate-fadeIn">
          <span className="w-2.5 h-2.5 rounded-full bg-[var(--status-online)] animate-ping" />
          <div className="text-xs text-[var(--text-normal)]">
            <span className="font-bold text-[var(--text-link)] block">
              Update Ready ({newVersion ? `v${newVersion}` : 'latest'})
            </span>
            <span>{updating ? 'Downloading & installing update...' : 'Install & restart to apply update.'}</span>
            {updateError && (
              <span className="block text-[10px] text-rose-400 mt-0.5">{updateError}</span>
            )}
            <button
              type="button"
              onClick={() => setAutoUpdaterEnabled(false)}
              className="block text-[10px] text-[var(--text-muted)] hover:text-[var(--text-header)] underline mt-0.5 cursor-pointer"
            >
              Disable auto-updater
            </button>
          </div>
          <button
            type="button"
            disabled={updating}
            onClick={() => void restartAndApplyUpdate()}
            className="ml-2 bg-[var(--discord-blurple)] hover:bg-[var(--discord-blurple-hover)] text-white font-bold text-xs px-3.5 py-2 rounded-lg shadow-md transition-all cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
          >
            <span>{updating ? 'Updating...' : 'Update Now'}</span>
          </button>
          <button
            type="button"
            onClick={dismissUpdate}
            aria-label="Dismiss update"
            className="p-1 rounded hover:bg-[var(--bg-item-hover)] text-[var(--text-muted)] hover:text-[var(--text-header)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
};

export default App;
