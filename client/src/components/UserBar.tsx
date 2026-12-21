import React, { useEffect, useState, useRef } from 'react';
import {
  Mic,
  MicOff,
  Headphones,
  HeadphoneOff,
  Settings,
  Terminal,
  Layers,
  UserCog,
  Crown,
  Check,
  AudioLines,
  Music,
  Camera,
  Monitor,
  Smartphone,
  Globe,
  User,
  ChevronDown,
  Sliders,
  Shield,
  EyeOff,
} from 'lucide-react';
import { livekit } from '../services/livekit';
import { matrix } from '../services/matrix';
import { DiscordGuildTagBadge } from './DiscordMessageFormat';
import { proxmoxRpc, type ProxmoxRpcSnapshot } from '../services/proxmoxRpc';
import {
  userProfileService,
  NAMEPLATE_PRESETS,
  normalizeDiscordAssetUrl,
  type UserProfileCustomizations,
} from '../services/userProfile';
import { DiscordStatusIcon } from './DiscordStatusIcon';
import { desktopBridge } from '../services/desktopBridge';
import { overlayService, type OverlayConfig } from '../services/overlay';

export interface UserBarProps {
  userId: string;
  displayName: string;
  avatarUrl?: string;
  onOpenSettings: () => void;
  onOpenVoiceSettings?: () => void;
  onOpenAdminPanel?: () => void;
  onOpenMinecraftConsole?: () => void;
  onOpenProfile?: () => void;
  onViewOwnProfile?: () => void;
  onToggleOverlay?: () => void;
  onOpenSoundboard?: () => void;
  isSoundboardOpen?: boolean;
  onOpenCameraPreview?: () => void;
}

export const UserBar: React.FC<UserBarProps> = ({
  userId,
  displayName,
  avatarUrl,
  onOpenSettings,
  onOpenVoiceSettings,
  onOpenAdminPanel,
  onOpenMinecraftConsole,
  onOpenProfile,
  onViewOwnProfile,
  onToggleOverlay,
  onOpenSoundboard,
  isSoundboardOpen = false,
  onOpenCameraPreview,
}) => {
  const [isMuted, setIsMuted] = useState(livekit.isMuted);
  const [isDeafened, setIsDeafened] = useState(livekit.isDeafened);
  const [isLoopback, setIsLoopback] = useState(() => livekit.isMicLoopbackEnabled());
  const [profile, setProfile] = useState<UserProfileCustomizations>(() =>
    userProfileService.getProfile()
  );
  const [overlayConfig, setOverlayConfig] = useState<OverlayConfig>(() =>
    overlayService.getConfig()
  );
  const [showStatusPicker, setShowStatusPicker] = useState(false);
  const [devicePopover, setDevicePopover] = useState<'input' | 'output' | null>(null);
  const [inputDevices, setInputDevices] = useState<MediaDeviceInfo[]>([]);
  const [outputDevices, setOutputDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedInputId, setSelectedInputId] = useState<string>(() =>
    livekit.getSelectedInputDeviceId()
  );
  const [selectedOutputId, setSelectedOutputId] = useState<string>(() =>
    livekit.getSelectedOutputDeviceId()
  );
  const [noiseMode, setNoiseMode] = useState(() => livekit.getNoiseSuppressionMode());
  const [autoSwitchInput, setAutoSwitchInput] = useState(() => livekit.getAutoSwitchInput());
  const [autoSwitchOutput, setAutoSwitchOutput] = useState(() => livekit.getAutoSwitchOutput());
  const [rpcSnap, setRpcSnap] = useState<ProxmoxRpcSnapshot>(() => proxmoxRpc.getSnapshot());
  const popoverRef = useRef<HTMLDivElement>(null);
  const lastLocalStatusChangeRef = useRef<number>(0);

  const refreshAudioDevices = async () => {
    const { inputs, outputs } = await livekit.listAudioDevices();
    setInputDevices(inputs);
    setOutputDevices(outputs);
    setSelectedInputId(livekit.getSelectedInputDeviceId());
    setSelectedOutputId(livekit.getSelectedOutputDeviceId());
    setNoiseMode(livekit.getNoiseSuppressionMode());
    setAutoSwitchInput(livekit.getAutoSwitchInput());
    setAutoSwitchOutput(livekit.getAutoSwitchOutput());
  };

  useEffect(() => {
    const unsubProfile = userProfileService.subscribe(next => {
      setProfile(next);
    });
    const unsubRpc = proxmoxRpc.subscribe(setRpcSnap);
    const unsubOverlay = overlayService.subscribe(nextCfg => {
      setOverlayConfig(nextCfg);
    });
    const unsubVoice = livekit.subscribe(() => {
      setIsMuted(livekit.isMuted);
      setIsDeafened(livekit.isDeafened);
      setIsLoopback(livekit.isMicLoopbackEnabled());
      setSelectedInputId(livekit.getSelectedInputDeviceId());
      setSelectedOutputId(livekit.getSelectedOutputDeviceId());
      setNoiseMode(livekit.getNoiseSuppressionMode());
      setAutoSwitchInput(livekit.getAutoSwitchInput());
      setAutoSwitchOutput(livekit.getAutoSwitchOutput());
    });
    const unsubAudio = livekit.subscribeAudioLevel(() => {
      setIsLoopback(livekit.isMicLoopbackEnabled());
    });

    // Keep Protutech status synced with live Discord status
    const applyDiscordStatus = (
      p?: {
        status?: 'online' | 'idle' | 'dnd' | 'offline';
        customStatusText?: string;
        customStatusEmoji?: string;
      },
      fromPoll = false
    ) => {
      if (!p) return;
      if (fromPoll && Date.now() - lastLocalStatusChangeRef.current < 3000) return;
      const cur = userProfileService.getProfile();
      const patch: Partial<UserProfileCustomizations> = {};
      if (
        p.status &&
        ['online', 'idle', 'dnd', 'offline'].includes(p.status) &&
        p.status !== cur.presence
      ) {
        patch.presence = p.status;
      }
      if (p.customStatusText !== undefined) {
        const cleanText = p.customStatusText.replace(/^(⚡\s*)+/, '').trim();
        if (cleanText !== (cur.customStatus || '')) {
          patch.customStatus = cleanText;
        }
      }
      if (
        p.customStatusEmoji !== undefined &&
        p.customStatusEmoji !== (cur.customStatusEmoji || '')
      ) {
        patch.customStatusEmoji = p.customStatusEmoji;
      }
      if (Object.keys(patch).length > 0) {
        userProfileService.updateProfile(patch);
      }
    };

    const onDiscordStatusSync = (ev: Event) => {
      const detail = (ev as CustomEvent<{
        status?: 'online' | 'idle' | 'dnd' | 'offline';
        customStatusText?: string;
        customStatusEmoji?: string;
      }>).detail;
      applyDiscordStatus(detail);
      if (
        !userProfileService.getProfile().mirroredFromDiscordAt ||
        !userProfileService.getProfile().nameplateVideoUrl
      ) {
        void userProfileService.mirrorFromDiscord(false);
      }
    };
    window.addEventListener('protutech:discord-status-sync', onDiscordStatusSync);

    const mirrorTimer = window.setTimeout(() => {
      void userProfileService.mirrorFromDiscord(false);
    }, 1200);

    const pollDiscordStatus = () => {
      void matrix.getDiscordStatus().then(res => {
        if (res?.connected && res.presence) {
          applyDiscordStatus(res.presence, true);
        }
      });
    };
    pollDiscordStatus();
    const retryStatusTimer = window.setTimeout(pollDiscordStatus, 2500);
    window.addEventListener('focus', pollDiscordStatus);

    return () => {
      window.clearTimeout(mirrorTimer);
      window.clearTimeout(retryStatusTimer);
      window.removeEventListener('focus', pollDiscordStatus);
      unsubProfile();
      unsubRpc();
      unsubOverlay();
      unsubVoice();
      unsubAudio();
      window.removeEventListener('protutech:discord-status-sync', onDiscordStatusSync);
    };
  }, []);

  useEffect(() => {
    if (!showStatusPicker && !devicePopover) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(event.target as Node)) {
        setShowStatusPicker(false);
        setDevicePopover(null);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setShowStatusPicker(false);
        setDevicePopover(null);
      }
    };

    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [showStatusPicker, devicePopover]);

  const toggleDevicePopover = (kind: 'input' | 'output') => {
    setShowStatusPicker(false);
    setDevicePopover(prev => {
      const next = prev === kind ? null : kind;
      if (next) void refreshAudioDevices();
      return next;
    });
  };

  const toggleMute = () => {
    const next = !isMuted;
    setIsMuted(next);
    void livekit.setMute(next);
  };

  const toggleDeafen = () => {
    const next = !isDeafened;
    setIsDeafened(next);
    if (next && !isMuted) {
      setIsMuted(true);
      void livekit.setMute(true);
    }
    livekit.setDeafened(next);
  };

  const toggleMicLoopback = async () => {
    const next = !isLoopback;
    setIsLoopback(next);
    await livekit.setMicLoopback(next);
    setIsLoopback(livekit.isMicLoopbackEnabled());
  };

  const handleCameraPreviewClick = () => {
    if (onOpenCameraPreview) {
      onOpenCameraPreview();
    } else {
      window.dispatchEvent(new CustomEvent('protutech:open-camera-preview'));
    }
  };

  const handleStatusChange = (newStatus: 'online' | 'idle' | 'dnd' | 'offline') => {
    lastLocalStatusChangeRef.current = Date.now();
    userProfileService.updateProfile({ presence: newStatus });
    void matrix.setPresence(newStatus);
    void matrix.syncDiscordStatus({ status: newStatus });
    setShowStatusPicker(false);
  };

  const handleOverlayToggle = () => {
    if (onToggleOverlay) {
      onToggleOverlay();
    } else {
      overlayService.toggleEnabled();
    }
  };

  const username =
    profile.displayName.trim() || displayName || userId.split(':')[0].replace('@', '');
  const effectiveAvatar = profile.avatarUrl.trim() || avatarUrl;
  const presence = profile.presence;
  const decorationClass = userProfileService.getDecorationClass(profile.avatarDecoration);
  const normalizedNameplateUrl = normalizeDiscordAssetUrl(profile.nameplateUrl);
  const normalizedNameplateVideoUrl = normalizeDiscordAssetUrl(profile.nameplateVideoUrl);
  const normalizedDecorationUrl = normalizeDiscordAssetUrl(profile.avatarDecorationUrl);
  const isDesktopApp = desktopBridge.isDesktopApp();
  const isMobileScreen = typeof window !== 'undefined' && window.innerWidth < 768;

  const statusSubtitle =
    profile.customStatus?.trim()
      ? [profile.customStatusEmoji, profile.customStatus.trim()].filter(Boolean).join(' ')
      : presence === 'dnd'
        ? 'Do Not Disturb'
        : presence === 'offline'
          ? 'Invisible'
          : presence;
  const activitySubtitle =
    rpcSnap.enabled && rpcSnap.connected && rpcSnap.activeScreen
      ? `${rpcSnap.activeScreen.name}`
      : '';

  return (
    <div
      ref={popoverRef}
      className="h-[52px] w-full bg-[var(--bg-userpanel)] px-1.5 flex items-center justify-between select-none relative gap-1 flex-shrink-0 border-t border-[var(--border-subtle)]"
    >
      {/* Status & Custom Profile Popover */}
      {showStatusPicker && (
        <div
          role="dialog"
          aria-label="Status"
          className="fixed bottom-[60px] left-[80px] w-64 max-w-[calc(100vw/var(--app-zoom,1)-24px)] max-h-[calc(100vh/var(--app-zoom,1)-96px)] overflow-y-auto bg-[var(--bg-popout)] border border-[var(--border-subtle)] rounded-lg shadow-2xl p-2.5 z-[9999] space-y-2 text-[var(--text-normal)]"
        >
          {onViewOwnProfile && (
            <button
              type="button"
              onClick={() => {
                setShowStatusPicker(false);
                onViewOwnProfile();
              }}
              className="w-full rounded-lg overflow-hidden border border-[var(--border-subtle)] bg-[var(--bg-card)] hover:border-[var(--discord-blurple)]/60 transition-colors text-left cursor-pointer group"
            >
              <div
                className="h-10 w-full bg-cover bg-center"
                style={{
                  backgroundColor: profile.bannerColor || '#04214e',
                  backgroundImage: profile.bannerUrl ? `url("${profile.bannerUrl}")` : undefined,
                }}
              />
              <div className="px-2.5 pb-2 -mt-4 flex items-end justify-between gap-2">
                <div className="flex items-end gap-2 min-w-0">
                  <div className="relative flex-shrink-0">
                    {effectiveAvatar ? (
                      <img
                        src={effectiveAvatar}
                        alt={username}
                        className="w-9 h-9 rounded-full object-cover border-2 border-[var(--bg-card)]"
                      />
                    ) : (
                      <div className="w-9 h-9 rounded-full border-2 border-[var(--bg-card)] bg-[var(--discord-blurple)] flex items-center justify-center text-white font-bold text-xs">
                        {username.slice(0, 2).toUpperCase()}
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 pb-0.5">
                    <div className="flex items-center gap-1 min-w-0">
                      <span className="text-xs font-bold text-[var(--text-header)] truncate">
                        {username}
                      </span>
                      <DiscordGuildTagBadge guildTag={profile.guildTag} compact />
                    </div>
                    {profile.username && (
                      <div className="text-[10px] text-[var(--text-muted)] truncate">
                        {profile.username}
                      </div>
                    )}
                  </div>
                </div>
                <span className="text-[10px] font-semibold text-[var(--text-link)] group-hover:underline flex items-center gap-1 flex-shrink-0 pb-0.5">
                  <User className="w-3 h-3" />
                  <span>Profile</span>
                </span>
              </div>
            </button>
          )}

          <div className="flex items-center justify-between px-1">
            <span className="text-[10px] font-bold text-[var(--text-muted)] uppercase tracking-wider">
              Status
            </span>
            {onOpenProfile && (
              <button
                type="button"
                onClick={() => {
                  setShowStatusPicker(false);
                  onOpenProfile();
                }}
                aria-label="Edit Profile"
                className="text-[11px] font-semibold text-[var(--text-link)] hover:underline flex items-center gap-1 cursor-pointer"
              >
                <UserCog className="w-3 h-3" />
                <span>Edit Profile</span>
              </button>
            )}
          </div>

          <div className="space-y-0.5">
            {(
              [
                {
                  id: 'online',
                  label: 'Online',
                  color: 'bg-[var(--status-online)]',
                },
                {
                  id: 'idle',
                  label: 'Idle',
                  color: 'bg-[var(--status-idle)]',
                },
                {
                  id: 'dnd',
                  label: 'Do Not Disturb',
                  color: 'bg-[var(--status-dnd)]',
                },
                {
                  id: 'offline',
                  label: 'Invisible',
                  color: 'bg-[var(--status-offline)]',
                },
              ] as const
            ).map(opt => (
              <button
                key={opt.id}
                type="button"
                onClick={() => handleStatusChange(opt.id)}
                aria-label={opt.label}
                aria-pressed={presence === opt.id}
                className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded text-xs font-medium text-[var(--text-header)] hover:bg-[var(--bg-item-hover)] transition-colors text-left cursor-pointer ${
                  presence === opt.id ? 'bg-[var(--bg-item-active)]' : ''
                }`}
              >
                <span className={`w-2.5 h-2.5 rounded-full ${opt.color} flex-shrink-0`} />
                <span className="font-semibold flex-1">{opt.label}</span>
                {presence === opt.id && (
                  <Check className="w-3.5 h-3.5 text-[var(--discord-blurple)] flex-shrink-0" />
                )}
              </button>
            ))}
          </div>

          {/* Proxmox Discord RPC Live Activity Card */}
          <div className="pt-2 border-t border-[var(--border-subtle)] space-y-1.5">
            <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              <span className="flex items-center gap-1.5">
                <span
                  className={`w-2 h-2 rounded-full ${
                    rpcSnap.enabled && rpcSnap.connected
                      ? 'bg-emerald-400'
                      : 'bg-zinc-500'
                  }`}
                />
              </span>
              <div className="text-[10px] font-bold text-[var(--text-muted)] uppercase tracking-wider flex items-center gap-1">
                {onOpenAdminPanel && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowStatusPicker(false);
                      onOpenAdminPanel();
                    }}
                    className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 hover:bg-amber-500/30 flex items-center gap-1 cursor-pointer mr-1"
                    title="Admin Styles, Stealth & Special Perms"
                  >
                    <Shield className="w-2.5 h-2.5" />
                    <span>Admin</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleStatusChange(presence === 'offline' ? 'online' : 'offline')}
                  className={`px-1.5 py-0.5 rounded flex items-center gap-1 cursor-pointer mr-1 ${
                    presence === 'offline' ? 'bg-zinc-600 text-white' : 'bg-[var(--bg-card)] text-[var(--text-muted)]'
                  }`}
                  title="Hide Status Completely (Stealth)"
                >
                  <EyeOff className="w-2.5 h-2.5" />
                  <span>Stealth</span>
                </button>
                <span>Proxmox Discord RPC</span>
              </div>
              <button
                type="button"
                onClick={() => proxmoxRpc.setEnabled(!rpcSnap.enabled)}
                className={`px-1.5 py-0.5 rounded text-[10px] font-bold cursor-pointer ${
                  rpcSnap.enabled
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'bg-zinc-700/50 text-zinc-400'
                }`}
              >
                {rpcSnap.enabled ? 'ON' : 'OFF'}
              </button>
            </div>
            {rpcSnap.enabled && rpcSnap.connected && rpcSnap.activeScreen ? (
              <div className="p-2 rounded-lg bg-[var(--bg-card)] border border-[var(--border-subtle)] flex items-start gap-2">
                {rpcSnap.activeScreen.large_image && (
                  <img
                    src={rpcSnap.activeScreen.large_image}
                    alt={rpcSnap.activeScreen.name}
                    className="w-8 h-8 rounded object-cover flex-shrink-0"
                  />
                )}
                <div className="min-w-0 flex-1 leading-tight">
                  <div className="text-[11px] font-bold text-[var(--text-header)] truncate">
                    {rpcSnap.activeScreen.name}
                  </div>
                  <div className="text-[10px] text-[var(--text-normal)] truncate">
                    {rpcSnap.activeScreen.details}
                  </div>
                  <div className="text-[10px] text-[var(--text-muted)] truncate">
                    {rpcSnap.activeScreen.state}
                  </div>
                </div>
              </div>
            ) : (
              <div className="text-[10px] text-[var(--text-muted)]">
                {rpcSnap.enabled
                  ? 'Waiting for Proxmox RPC (port 8989)...'
                  : 'Discord RPC display paused'}
              </div>
            )}
            <button
              type="button"
              onClick={() => {
                const url = proxmoxRpc.getDashboardUrl();
                if (window.electronAPI?.openSharedBrowser) {
                  void window.electronAPI.openSharedBrowser(url);
                } else {
                  window.open(url, '_blank', 'noopener,noreferrer');
                }
                setShowStatusPicker(false);
              }}
              className="w-full py-1 rounded text-[10px] font-semibold bg-[var(--discord-blurple)]/20 hover:bg-[var(--discord-blurple)]/35 text-indigo-300 cursor-pointer transition-colors"
            >
              Open DiscordRPC Dashboard
            </button>
          </div>

          {/* Quick Utilities */}
          <div className="pt-2 border-t border-[var(--border-subtle)] flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleOverlayToggle}
              aria-label="Toggle Overlay"
              aria-pressed={overlayConfig.enabled}
              className="flex-1 px-2 py-1 rounded text-[11px] font-medium bg-[var(--bg-card)] border border-[var(--border-subtle)] hover:bg-[var(--bg-item-hover)] text-[var(--text-normal)] flex items-center justify-center gap-1 cursor-pointer"
              title="Toggle Overlay"
            >
              <Layers className="w-3 h-3" />
              <span>Overlay: {overlayConfig.enabled ? 'On' : 'Off'}</span>
            </button>
            {onOpenMinecraftConsole && (
              <button
                type="button"
                onClick={() => {
                  setShowStatusPicker(false);
                  onOpenMinecraftConsole();
                }}
                aria-label="Open Minecraft Console"
                className="flex-1 px-2 py-1 rounded text-[11px] font-medium bg-[var(--bg-card)] border border-[var(--border-subtle)] hover:bg-[var(--bg-item-hover)] text-[var(--text-normal)] flex items-center justify-center gap-1 cursor-pointer"
                title="MC Console"
              >
                <Terminal className="w-3 h-3" />
                <span>MC Console</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Input / Output Device Switcher Popover (Right-click or 'v' chevron) */}
      {devicePopover && (
        <div
          role="dialog"
          aria-label={devicePopover === 'input' ? 'Input Device' : 'Output Device'}
          className="fixed bottom-[60px] left-[80px] w-72 max-w-[calc(100vw/var(--app-zoom,1)-24px)] max-h-[calc(100vh/var(--app-zoom,1)-96px)] overflow-y-auto bg-[var(--bg-popout)] border border-[var(--border-subtle)] rounded-lg shadow-2xl p-2.5 z-[9999] space-y-2 text-[var(--text-normal)]"
        >
          <div className="flex items-center justify-between px-1 pb-1 border-b border-[var(--border-subtle)]">
            <span className="text-[11px] font-bold text-[var(--text-header)] uppercase tracking-wider">
              {devicePopover === 'input' ? 'Input Device' : 'Output Device'}
            </span>
            <button
              type="button"
              onClick={() => {
                setDevicePopover(null);
                (onOpenVoiceSettings || onOpenSettings)();
              }}
              className="text-[11px] text-[var(--text-link)] hover:underline flex items-center gap-1 cursor-pointer"
            >
              <Sliders className="w-3 h-3" />
              <span>Audio Settings</span>
            </button>
          </div>

          <div className="space-y-0.5 max-h-44 overflow-y-auto pr-0.5">
            {(devicePopover === 'input' ? inputDevices : outputDevices).map((dev, idx) => {
              const id = dev.deviceId || 'default';
              const selected =
                devicePopover === 'input' ? selectedInputId === id : selectedOutputId === id;
              const label =
                dev.label ||
                (id === 'default'
                  ? 'Default System Device'
                  : `${devicePopover === 'input' ? 'Microphone' : 'Speaker'} ${idx + 1}`);
              return (
                <button
                  key={`${id}_${idx}`}
                  type="button"
                  onClick={() => {
                    if (devicePopover === 'input') {
                      setSelectedInputId(id);
                      void livekit.setInputDevice(id);
                    } else {
                      setSelectedOutputId(id);
                      void livekit.setOutputDevice(id);
                    }
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded text-xs text-left cursor-pointer transition-colors ${
                    selected
                      ? 'bg-[var(--discord-blurple)]/20 text-[var(--text-header)] font-semibold'
                      : 'hover:bg-[var(--bg-item-hover)] text-[var(--text-normal)]'
                  }`}
                >
                  <span className="truncate">{label}</span>
                  {selected && <Check className="w-3.5 h-3.5 text-[var(--status-online)] flex-shrink-0" />}
                </button>
              );
            })}
            {(devicePopover === 'input' ? inputDevices : outputDevices).length === 0 && (
              <div className="px-2 py-2 text-xs text-[var(--text-muted)]">
                No audio devices detected.
              </div>
            )}
          </div>

          {devicePopover === 'input' && (
            <div className="pt-1.5 border-t border-[var(--border-subtle)] space-y-1.5">
              <div className="text-[10px] font-bold text-[var(--text-muted)] uppercase tracking-wider px-1">
                Noise Suppression
              </div>
              <div className="grid grid-cols-2 gap-1">
                {(
                  [
                    { id: 'deepfilternet3', label: 'DF3 + VAD' },
                    { id: 'gtcrn', label: 'GTCRN' },
                  ] as const
                ).map(opt => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      livekit.setNoiseSuppressionMode(opt.id);
                      setNoiseMode(opt.id);
                    }}
                    className={`px-1.5 py-1 rounded text-[10px] font-semibold cursor-pointer transition-colors ${
                      noiseMode === opt.id
                        ? 'bg-[var(--discord-blurple)] text-white'
                        : 'bg-[var(--bg-card)] text-[var(--text-muted)] hover:text-[var(--text-header)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <label className="pt-1.5 border-t border-[var(--border-subtle)] flex items-center justify-between px-1 text-[11px] text-[var(--text-muted)] cursor-pointer">
            <span>
              {devicePopover === 'input' ? 'Auto-switch new mic' : 'Auto-switch new output'}
            </span>
            <input
              type="checkbox"
              checked={devicePopover === 'input' ? autoSwitchInput : autoSwitchOutput}
              onChange={e => {
                if (devicePopover === 'input') {
                  livekit.setAutoSwitchInput(e.target.checked);
                  setAutoSwitchInput(e.target.checked);
                } else {
                  livekit.setAutoSwitchOutput(e.target.checked);
                  setAutoSwitchOutput(e.target.checked);
                }
              }}
              className="rounded border-[var(--border-subtle)] cursor-pointer accent-[var(--discord-blurple)]"
            />
          </label>
        </div>
      )}

      {/* User Info (Left) */}
      <button
        type="button"
        onClick={() => setShowStatusPicker(prev => !prev)}
        aria-label="Account status"
        aria-expanded={showStatusPicker}
        aria-haspopup="dialog"
        style={
          normalizedNameplateUrl && !normalizedNameplateVideoUrl
            ? { backgroundImage: `url("${normalizedNameplateUrl}")`, backgroundSize: 'cover', backgroundPosition: 'center' }
            : !normalizedNameplateVideoUrl && profile.nameplate && profile.nameplate !== 'none'
              ? { background: NAMEPLATE_PRESETS.find(n => n.id === profile.nameplate)?.gradient }
              : undefined
        }
        className="flex items-center gap-1.5 p-1 rounded hover:bg-[var(--bg-item-hover)] cursor-pointer flex-1 min-w-0 transition-colors text-left relative overflow-hidden"
        title="Status"
      >
        {normalizedNameplateVideoUrl && (
          <video
            src={normalizedNameplateVideoUrl}
            poster={normalizedNameplateUrl}
            autoPlay
            loop
            muted
            playsInline
            aria-hidden="true"
            className="absolute inset-0 w-full h-full object-cover opacity-55 pointer-events-none"
          />
        )}
        <div className="relative flex-shrink-0 z-10">
          <div className={`rounded-full ${decorationClass}`}>
            {effectiveAvatar ? (
              <img
                src={effectiveAvatar}
                alt={username}
                className="w-7 h-7 rounded-full object-cover"
              />
            ) : (
              <div className="w-7 h-7 rounded-full bg-[var(--discord-blurple)] flex items-center justify-center text-white font-bold text-[11px]">
                {username.slice(0, 2).toUpperCase()}
              </div>
            )}
          </div>
          {normalizedDecorationUrl && (
            <img
              src={normalizedDecorationUrl}
              alt=""
              aria-hidden="true"
              className="absolute -inset-1 w-9 h-9 pointer-events-none select-none object-contain"
            />
          )}
          {profile.avatarDecoration === 'discord_crown' && (
            <Crown className="w-3 h-3 text-[var(--status-idle)] absolute -top-1.5 -right-0.5" />
          )}
          <span className="absolute -bottom-0.5 -right-0.5 z-10">
            <DiscordStatusIcon presence={presence} size="sm" />
          </span>
        </div>

        <div className="flex flex-col min-w-0 leading-tight relative z-10">
          <div className="flex items-center gap-1 min-w-0">
            <span className="text-[12px] font-semibold text-[var(--text-header)] truncate">
              {username}
            </span>
            <DiscordGuildTagBadge guildTag={profile.guildTag} compact />
            <span title={isDesktopApp ? 'Desktop App' : isMobileScreen ? 'Mobile' : 'Web Browser'} className="text-[var(--text-muted)] flex-shrink-0">
              {isDesktopApp ? (
                <Monitor className="w-2.5 h-2.5" />
              ) : isMobileScreen ? (
                <Smartphone className="w-2.5 h-2.5" />
              ) : (
                <Globe className="w-2.5 h-2.5" />
              )}
            </span>
            {isLoopback && (
              <span
                className="w-1.5 h-1.5 rounded-full bg-[var(--status-online)] animate-pulse flex-shrink-0"
                title="Mic Playback Active"
              />
            )}
          </div>
          <span className="text-[10px] text-[var(--text-muted)] truncate capitalize">
            {statusSubtitle}
          </span>
          {activitySubtitle && (
            <span
              className="text-[9px] text-emerald-400 font-semibold truncate"
              title={`Activity: ${rpcSnap.activeScreen?.details || activitySubtitle}`}
            >
              Playing {activitySubtitle}
            </span>
          )}
        </div>
      </button>

      {/* Uniform Action Buttons (Right) */}
      <div className="flex items-center gap-0.5 text-[var(--text-muted)] flex-shrink-0">
        {/* Mute + Input Device Chevron */}
        <div className="flex items-center rounded hover:bg-[var(--bg-item-hover)]/60">
          <button
            type="button"
            onClick={toggleMute}
            onContextMenu={e => {
              e.preventDefault();
              toggleDevicePopover('input');
            }}
            aria-label={isMuted ? 'Unmute' : 'Mute'}
            aria-pressed={isMuted}
            title={isMuted ? 'Unmute (Right-click for Input Devices)' : 'Mute (Right-click for Input Devices)'}
            className={`w-5 h-7 rounded-l hover:bg-[var(--bg-item-hover)] flex items-center justify-center transition-colors cursor-pointer ${
              isMuted ? 'text-[var(--status-dnd)]' : 'hover:text-[var(--text-header)]'
            }`}
          >
            {isMuted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => toggleDevicePopover('input')}
            onContextMenu={e => {
              e.preventDefault();
              toggleDevicePopover('input');
            }}
            aria-label="Input Devices"
            aria-expanded={devicePopover === 'input'}
            title="Switch Input Device"
            className={`w-3 h-7 rounded-r hover:bg-[var(--bg-item-hover)] flex items-center justify-center transition-colors cursor-pointer ${
              devicePopover === 'input' ? 'text-[var(--text-header)] bg-[var(--bg-item-active)]' : ''
            }`}
          >
            <ChevronDown
              className={`w-2.5 h-2.5 transition-transform ${
                devicePopover === 'input' ? 'rotate-180' : ''
              }`}
            />
          </button>
        </div>

        {/* Deafen + Output Device Chevron */}
        <div className="flex items-center rounded hover:bg-[var(--bg-item-hover)]/60">
          <button
            type="button"
            onClick={toggleDeafen}
            onContextMenu={e => {
              e.preventDefault();
              toggleDevicePopover('output');
            }}
            aria-label={isDeafened ? 'Undeafen' : 'Deafen'}
            aria-pressed={isDeafened}
            title={isDeafened ? 'Undeafen (Right-click for Output Devices)' : 'Deafen (Right-click for Output Devices)'}
            className={`w-5 h-7 rounded-l hover:bg-[var(--bg-item-hover)] flex items-center justify-center transition-colors cursor-pointer ${
              isDeafened ? 'text-[var(--status-dnd)]' : 'hover:text-[var(--text-header)]'
            }`}
          >
            {isDeafened ? (
              <HeadphoneOff className="w-3.5 h-3.5" />
            ) : (
              <Headphones className="w-3.5 h-3.5" />
            )}
          </button>
          <button
            type="button"
            onClick={() => toggleDevicePopover('output')}
            onContextMenu={e => {
              e.preventDefault();
              toggleDevicePopover('output');
            }}
            aria-label="Output Devices"
            aria-expanded={devicePopover === 'output'}
            title="Switch Output Device"
            className={`w-3 h-7 rounded-r hover:bg-[var(--bg-item-hover)] flex items-center justify-center transition-colors cursor-pointer ${
              devicePopover === 'output' ? 'text-[var(--text-header)] bg-[var(--bg-item-active)]' : ''
            }`}
          >
            <ChevronDown
              className={`w-2.5 h-2.5 transition-transform ${
                devicePopover === 'output' ? 'rotate-180' : ''
              }`}
            />
          </button>
        </div>

        {/* Mic Playback / Hear Yourself */}
        <button
          type="button"
          onClick={() => void toggleMicLoopback()}
          data-testid="userbar-loopback-btn"
          aria-label="Mic Playback"
          aria-pressed={isLoopback}
          title="Mic Playback"
          className={`w-6 h-7 rounded flex items-center justify-center transition-colors cursor-pointer ${
            isLoopback
              ? 'text-[var(--status-online)] bg-[var(--status-online)]/15 hover:bg-[var(--status-online)]/25'
              : 'hover:bg-[var(--bg-item-hover)] hover:text-[var(--text-header)]'
          }`}
        >
          <AudioLines className="w-3.5 h-3.5" />
        </button>

        {/* Camera Preview & Backgrounds */}
        <button
          type="button"
          onClick={handleCameraPreviewClick}
          data-testid="userbar-camera-preview-btn"
          aria-label="Camera Preview"
          title="Camera Preview & Backgrounds"
          className="w-6 h-7 rounded hover:bg-[var(--bg-item-hover)] flex items-center justify-center hover:text-[var(--text-header)] transition-colors cursor-pointer"
        >
          <Camera className="w-3.5 h-3.5" />
        </button>

        {/* Soundboard */}
        <button
          type="button"
          onClick={() => onOpenSoundboard?.()}
          data-testid="userbar-soundboard-btn"
          aria-label="Soundboard"
          aria-expanded={isSoundboardOpen}
          aria-pressed={isSoundboardOpen}
          title="Soundboard"
          className={`w-6 h-7 rounded flex items-center justify-center transition-colors cursor-pointer ${
            isSoundboardOpen
              ? 'bg-[var(--bg-item-active)] text-[var(--text-header)]'
              : 'hover:bg-[var(--bg-item-hover)] hover:text-[var(--text-header)]'
          }`}
        >
          <Music className="w-3.5 h-3.5" />
        </button>

        {/* User Settings */}
        <button
          type="button"
          onClick={onOpenSettings}
          aria-label="Settings"
          title="Settings"
          className="w-6 h-7 rounded hover:bg-[var(--bg-item-hover)] flex items-center justify-center hover:text-[var(--text-header)] transition-colors cursor-pointer"
        >
          <Settings className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
