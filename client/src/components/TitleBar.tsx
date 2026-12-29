import React, { useState, useEffect, useRef } from 'react';
import {
  Minus,
  Square,
  Copy,
  X,
  Layers,
  Store,
  Trophy,
  Puzzle,
  Terminal,
  Globe,
  ChevronDown,
  Wrench,
  Music,
  Package,
  Pickaxe,
  RotateCcw,
  Camera,
  Gamepad2,
  UtensilsCrossed,
  Lightbulb,
  Bot,
  Award,
  Calendar,
  Languages,
} from 'lucide-react';
import type { EngineMode } from '../types';
import pkg from '../../package.json';
import { appIconService, DEFAULT_APP_ICON_FALLBACK } from '../services/appIcon';
import { desktopBridge } from '../services/desktopBridge';
import { overlayService, type OverlayConfig } from '../services/overlay';
import { MicrosoftStoreModal } from './MicrosoftStoreModal';

export interface ElectronAPI {
  isElectron?: boolean;
  platform?: string;
  selfHostedServerUrl?: string;
  minimize: () => void;
  maximize: () => void;
  close: () => void;
  isMaximized: () => Promise<boolean>;
  onMaximizeChange: (callback: (isMax: boolean) => void) => () => void;
  openThemeFileDialog?: () => Promise<{ path: string; name: string; content: string } | null>;
  getDesktopSources?: () => Promise<Array<{ id: string; name: string; thumbnail: string; appIcon?: string }>>;
  selectCaptureSource?: (sourceId: string) => void;
  setOverlayMode?: (enabled: boolean, interactive: boolean) => void;
  onToggleOverlay?: (callback: () => void) => () => void;
  setTrayBadge?: (count: number) => void;
  setAppIcon?: (dataUrl: string) => void;
  onToggleMute?: (callback: () => void) => () => void;
  onToggleDeafen?: (callback: () => void) => () => void;
  onJoinVoice?: (callback: (roomName: string) => void) => () => void;
  relaunchApp?: () => void;
  checkForUpdates?: () => Promise<{
    ok: boolean;
    version?: string;
    buildTime?: number;
    updatedAt?: string;
    source?: string;
    releaseUrl?: string;
    downloadUrl?: string;
    error?: string;
  }>;
  downloadAndInstallUpdate?: (url?: string) => Promise<{ ok: boolean; path?: string; error?: string }>;
  clearCacheAndReload?: () => void;
  setZoomFactor?: (factor: number) => void;
  getZoomFactor?: () => Promise<number>;
  onZoomChanged?: (callback: (factor: number) => void) => () => void;
  resetWindowBounds?: () => void;
  openDiscordLogin?: () => Promise<{ ok: boolean; token?: string; cancelled?: boolean; error?: string }>;
  openSharedBrowser?: (url: string) => Promise<{ ok: boolean; error?: string }>;
  getDesktopPrefs?: () => Promise<{ openAtLogin: boolean; startMinimized: boolean; closeBehavior: 'minimize' | 'exit' }>;
  setDesktopPrefs?: (updates: Partial<{ openAtLogin: boolean; startMinimized: boolean; closeBehavior: 'minimize' | 'exit' }>) => Promise<{ openAtLogin: boolean; startMinimized: boolean; closeBehavior: 'minimize' | 'exit' }>;
  getEquicordStatus?: () => Promise<{ installed: boolean; asarPath: string; settingsDir: string; themesCount: number }>;
}

declare global {
  interface Window {
    electronAPI?: ElectronAPI;
  }
}

export interface TitleBarProps {
  onToggleOverlay?: () => void;
  onOpenMicrosoftStore?: () => void;
  engineMode?: EngineMode;
  onToggleEngineMode?: () => void;
  onOpenDiscordHub?: () => void;
  onOpenEquicord?: () => void;
  onOpenScripts?: () => void;
  onOpenCoBrowse?: () => void;
  isCoBrowsing?: boolean;
  layoutFormat?: 'discord' | 'teamspeak';
  onToggleLayoutFormat?: (format: 'discord' | 'teamspeak') => void;
  zoomLevel?: number;
  onZoomIn?: () => void;
  onZoomOut?: () => void;
  onZoomReset?: () => void;
  onOpenSoundboard?: () => void;
  onOpenMinecraftConsole?: () => void;
  discordClientMode?: 'bridged' | 'direct_equicord';
  onChangeDiscordClientMode?: (mode: 'bridged' | 'direct_equicord') => void;
  onOpenLargeFileShare?: () => void;
  onOpenCameraPreview?: () => void;
  onOpenClips?: () => void;
  onOpenMusicApps?: () => void;
  onOpenGameHub?: () => void;
  onOpenFoodHub?: () => void;
  onOpenDiscordConnect?: () => void;
  onOpenSuggestions?: () => void;
  onOpenBotBuilder?: () => void;
  onOpenActivityTracker?: () => void;
  onOpenServerEvents?: () => void;
}

export const TitleBar: React.FC<TitleBarProps> = ({
  onToggleOverlay,
  onOpenMicrosoftStore,
  engineMode = 'hybrid',
  onToggleEngineMode,
  onOpenDiscordHub,
  onOpenEquicord,
  onOpenScripts,
  onOpenCoBrowse,
  isCoBrowsing = false,
  zoomLevel = 100,
  onZoomIn,
  onZoomOut,
  onZoomReset,
  onOpenSoundboard,
  onOpenMinecraftConsole,
  onOpenLargeFileShare,
  onOpenCameraPreview,
  onOpenClips,
  onOpenMusicApps,
  onOpenGameHub,
  onOpenFoodHub,
  onOpenDiscordConnect,
  onOpenSuggestions,
  onOpenBotBuilder,
  onOpenActivityTracker,
  onOpenServerEvents,
  discordClientMode = 'bridged',
  onChangeDiscordClientMode,
}) => {
  const isDesktop = desktopBridge.isDesktopApp();
  const runtimeKind = desktopBridge.getRuntimeKind();

  const [isMaximized, setIsMaximized] = useState(false);
  const [currentIcon, setCurrentIcon] = useState<string>(appIconService.getIcon());
  const [overlayConfig, setOverlayConfig] = useState<OverlayConfig>(() => overlayService.getConfig());
  const [showLocalStoreModal, setShowLocalStoreModal] = useState(false);
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
  const toolsMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const unsubIcon = appIconService.subscribe(setCurrentIcon);
    const unsubOverlay = overlayService.subscribe(setOverlayConfig);
    return () => {
      unsubIcon();
      unsubOverlay();
    };
  }, []);

  useEffect(() => {
    if (!isDesktop) return;

    desktopBridge.isMaximized().then(setIsMaximized).catch(() => {});
    const cleanup = desktopBridge.onMaximizeChange(max => setIsMaximized(max));
    return cleanup;
  }, [isDesktop]);

  useEffect(() => {
    if (!toolsMenuOpen) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (toolsMenuRef.current && !toolsMenuRef.current.contains(event.target as Node)) {
        setToolsMenuOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setToolsMenuOpen(false);
      }
    };

    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [toolsMenuOpen]);

  const handleToggleOverlay = () => {
    if (onToggleOverlay) {
      onToggleOverlay();
    } else {
      overlayService.toggleEnabled();
    }
  };

  const handleOpenStore = () => {
    if (onOpenMicrosoftStore) {
      onOpenMicrosoftStore();
    } else {
      setShowLocalStoreModal(true);
    }
  };

  const handleResetWindowBounds = () => {
    const bridgeExt = desktopBridge as unknown as { resetWindowBounds?: () => void };
    if (typeof bridgeExt.resetWindowBounds === 'function') {
      bridgeExt.resetWindowBounds();
    } else {
      window.electronAPI?.resetWindowBounds?.();
    }
  };

  const handleOpenCameraPreview = () => {
    if (onOpenCameraPreview) {
      onOpenCameraPreview();
    } else {
      window.dispatchEvent(new CustomEvent('protutech:open-camera-preview'));
    }
  };

  const runMenuAction = (action?: () => void) => {
    setToolsMenuOpen(false);
    action?.();
  };

  const modePill =
    engineMode === 'proprietary'
      ? {
          label: 'Local',
          dotClass: 'bg-[var(--status-online)]',
          title: 'Local Only (Self-Hosted) — click to switch',
        }
      : engineMode === 'discord_proxy'
      ? {
          label: 'Bridge',
          dotClass: 'bg-[var(--discord-blurple)]',
          title: 'Remote Bridge — click to switch',
        }
      : {
          label: 'Hybrid',
          dotClass: 'bg-[var(--status-online)]',
          title: 'Hybrid (Local + Bridge) — click to switch',
        };

  return (
    <>
      <header
        data-tauri-drag-region
        className="flex items-center justify-between h-[28px] w-full bg-[var(--bg-frame)] border-b border-[var(--border-subtle)] select-none z-[9000] relative text-[var(--text-muted)] text-xs flex-shrink-0"
        style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
      >
        {/* Left: App Icon, Brand & Mode Indicator */}
        <div
          className="flex items-center gap-1.5 px-2.5 flex-shrink-0 min-w-0"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          <button
            type="button"
            onClick={() => {
              window.dispatchEvent(new CustomEvent('protutech:open-settings'));
            }}
            data-testid="topbar-brand-settings-btn"
            aria-label="Open Protutech Settings"
            title="Click to open Settings"
            className="flex items-center gap-1.5 px-1.5 py-0.5 -ml-1 rounded hover:bg-white/10 transition-colors cursor-pointer flex-shrink-0"
          >
            <img
              src={currentIcon}
              alt="Protutech"
              onError={e => {
                if (e.currentTarget.src !== DEFAULT_APP_ICON_FALLBACK) {
                  e.currentTarget.src = DEFAULT_APP_ICON_FALLBACK;
                }
              }}
              className="w-3.5 h-3.5 rounded-sm object-cover flex-shrink-0"
            />
            <span className="text-[11px] font-semibold text-[var(--text-header)] tracking-tight whitespace-nowrap">
              Protutech
            </span>
          </button>
          <span
            data-testid="topbar-app-version"
            className="px-1.5 py-0.5 rounded bg-white/[0.06] text-[var(--text-muted)] text-[9px] font-mono font-semibold whitespace-nowrap"
            title={`Protutech v${pkg.version}`}
          >
            v{pkg.version}
          </span>

          {runtimeKind !== 'web' && (
            <span className="hidden sm:inline px-1 py-0.2 rounded bg-white/[0.06] text-[var(--text-muted)] text-[9px] font-semibold uppercase tracking-wide">
              {runtimeKind}
            </span>
          )}

          {onToggleEngineMode ? (
            <button
              type="button"
              onClick={onToggleEngineMode}
              data-testid="topbar-mode-badge"
              aria-label={`Engine mode: ${modePill.label}`}
              title={modePill.title}
              className="h-[18px] px-1.5 rounded bg-white/[0.06] hover:bg-[var(--bg-item-hover)] text-[var(--text-normal)] hover:text-[var(--text-header)] text-[10px] font-medium flex items-center gap-1 transition-colors cursor-pointer flex-shrink-0"
            >
              <span className={`w-1.5 h-1.5 rounded-full ${modePill.dotClass}`} />
              <span>{modePill.label}</span>
            </button>
          ) : (
            <span
              data-testid="topbar-mode-badge"
              className="h-[18px] px-1.5 rounded bg-white/[0.06] text-[var(--text-muted)] text-[10px] font-medium flex items-center gap-1 flex-shrink-0"
            >
              <span className={`w-1.5 h-1.5 rounded-full ${modePill.dotClass}`} />
              <span>{modePill.label}</span>
            </span>
          )}

          {onChangeDiscordClientMode && (
            <div className="flex items-center rounded-md bg-[#0b0f19] border border-white/25 p-0.5 gap-0.5 shadow-sm flex-shrink-0">
              <button
                type="button"
                onClick={() => onChangeDiscordClientMode('bridged')}
                className={`h-[20px] px-2.5 rounded text-[11px] font-bold tracking-wide flex items-center gap-1.5 transition-all cursor-pointer ${
                  discordClientMode !== 'direct_equicord'
                    ? 'bg-[#5865F2] text-white shadow-[0_0_8px_rgba(88,101,242,0.55)]'
                    : 'text-slate-300 hover:text-white hover:bg-white/10'
                }`}
                title="Switch to Protutech Native"
              >
                <span>Protutech</span>
              </button>
              <button
                type="button"
                onClick={() => onChangeDiscordClientMode('direct_equicord')}
                className={`h-[20px] px-2.5 rounded text-[11px] font-bold tracking-wide flex items-center gap-1.5 transition-all cursor-pointer ${
                  discordClientMode === 'direct_equicord'
                    ? 'bg-emerald-500 text-white shadow-[0_0_8px_rgba(16,185,129,0.55)]'
                    : 'text-emerald-300 hover:text-white hover:bg-emerald-500/20'
                }`}
                title="Switch to Live Direct Discord (always synced)"
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    discordClientMode === 'direct_equicord'
                      ? 'bg-emerald-200 animate-pulse'
                      : 'bg-emerald-400'
                  }`}
                />
                <span>Live Discord</span>
              </button>
            </div>
          )}
        </div>

        {/* Center Draggable Spacer */}
        <div className="flex-1 h-full min-w-[8px]" data-tauri-drag-region />

        {/* Right: Layout Switcher, Compact Zoom, Tools Dropdown & Window Controls */}
        <div
          className="flex items-center h-full gap-1.5 pr-1 flex-shrink-0"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          {/* Compact Zoom Control: - | 100% | + */}
          <div
            className="inline-flex items-center bg-black/25 rounded border border-[var(--border-subtle)] h-[20px] flex-shrink-0"
            role="group"
            aria-label="Zoom Controls"
          >
            <button
              type="button"
              onClick={onZoomOut}
              data-testid="zoom-out-btn"
              aria-label="Zoom Out"
              title="Zoom Out (Ctrl+-)"
              className="w-5 h-full flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-header)] hover:bg-[var(--bg-item-hover)] rounded-l text-[11px] font-bold transition-colors cursor-pointer"
            >
              −
            </button>
            <button
              type="button"
              onClick={onZoomReset}
              data-testid="zoom-reset-btn"
              aria-label={`Reset Zoom (${zoomLevel}%)`}
              title="Reset Zoom to 100% (Ctrl+0)"
              className="px-1.5 h-full flex items-center justify-center text-[10px] font-medium tabular-nums text-[var(--text-normal)] hover:text-[var(--text-header)] hover:bg-[var(--bg-item-hover)] border-x border-[var(--border-subtle)] transition-colors cursor-pointer min-w-[36px]"
            >
              {zoomLevel}%
            </button>
            <button
              type="button"
              onClick={onZoomIn}
              data-testid="zoom-in-btn"
              aria-label="Zoom In"
              title="Zoom In (Ctrl+=)"
              className="w-5 h-full flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-header)] hover:bg-[var(--bg-item-hover)] rounded-r text-[11px] font-bold transition-colors cursor-pointer"
            >
              +
            </button>
          </div>

          {/* Tools Dropdown */}
          <div className="relative flex-shrink-0" ref={toolsMenuRef}>
            <button
              type="button"
              onClick={() => setToolsMenuOpen(prev => !prev)}
              data-testid="topbar-tools-menu-btn"
              aria-haspopup="menu"
              aria-expanded={toolsMenuOpen}
              aria-label="Tools"
              title="Tools & Utilities"
              className={`h-[20px] px-2 rounded text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer border ${
                toolsMenuOpen
                  ? 'bg-[var(--bg-item-active)] text-[var(--text-header)] border-[var(--border-accent)]'
                  : 'bg-white/[0.05] hover:bg-[var(--bg-item-hover)] text-[var(--text-normal)] hover:text-[var(--text-header)] border-[var(--border-subtle)]'
              }`}
            >
              <Wrench className="w-3 h-3 flex-shrink-0" />
              <span className="hidden md:inline whitespace-nowrap">Tools</span>
              <ChevronDown className="w-3 h-3 opacity-75 flex-shrink-0" />
            </button>

            {toolsMenuOpen && (
              <div
                className="absolute right-0 top-[26px] w-56 bg-[var(--bg-popout)] text-[var(--text-normal)] border border-[var(--border-subtle)] rounded-lg shadow-2xl py-1.5 px-1.5 z-[9999] max-h-[calc(100vh/var(--app-zoom,1)-44px)] overflow-y-auto text-xs animate-fadeIn"
                role="menu"
              >
                {onOpenServerEvents && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => runMenuAction(onOpenServerEvents)}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded hover:bg-[var(--discord-blurple)] hover:text-white transition-colors cursor-pointer text-left"
                  >
                    <span className="flex items-center gap-2">
                      <Calendar className="w-3.5 h-3.5 text-[#5865f2]" />
                      <span>Server Events</span>
                    </span>
                  </button>
                )}
                {onOpenActivityTracker && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => runMenuAction(onOpenActivityTracker)}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded hover:bg-[var(--discord-blurple)] hover:text-white transition-colors cursor-pointer text-left"
                  >
                    <span className="flex items-center gap-2">
                      <Award className="w-3.5 h-3.5 text-amber-400" />
                      <span>Activity &amp; Badges</span>
                    </span>
                  </button>
                )}
                {onOpenSuggestions && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => runMenuAction(onOpenSuggestions)}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded hover:bg-[var(--discord-blurple)] hover:text-white transition-colors cursor-pointer text-left"
                  >
                    <span className="flex items-center gap-2">
                      <Lightbulb className="w-3.5 h-3.5 text-yellow-400" />
                      <span>Suggestions Inbox</span>
                    </span>
                  </button>
                )}
                {onOpenBotBuilder && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => runMenuAction(onOpenBotBuilder)}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded hover:bg-[var(--discord-blurple)] hover:text-white transition-colors cursor-pointer text-left"
                  >
                    <span className="flex items-center gap-2">
                      <Bot className="w-3.5 h-3.5 text-indigo-400" />
                      <span>Custom Bots &amp; APIs</span>
                    </span>
                  </button>
                )}
                {onOpenDiscordConnect && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="topbar-discord-connect-btn"
                    onClick={() => runMenuAction(onOpenDiscordConnect)}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded hover:bg-[var(--discord-blurple)] hover:text-white transition-colors cursor-pointer text-left"
                  >
                    <span className="flex items-center gap-2">
                      <Globe className="w-3.5 h-3.5 text-[var(--discord-blurple)]" />
                      <span>Connect Discord (QR)</span>
                    </span>
                  </button>
                )}
                {onOpenClips && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="topbar-clips-btn"
                    onClick={() => runMenuAction(onOpenClips)}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded hover:bg-[var(--discord-blurple)] hover:text-white transition-colors cursor-pointer text-left"
                  >
                    <span className="flex items-center gap-2">
                      <Camera className="w-3.5 h-3.5 text-indigo-400" />
                      <span>Instant Clips (Alt+C)</span>
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => runMenuAction(() => window.dispatchEvent(new CustomEvent('protutech:toggle-translator')))}
                  className="w-full flex items-center justify-between px-2.5 py-1.5 rounded hover:bg-[var(--discord-blurple)] hover:text-white transition-colors cursor-pointer text-left"
                >
                  <span className="flex items-center gap-2">
                    <Languages className="w-3.5 h-3.5 text-[#9aa4ff]" />
                    <span>Live Voice Translator</span>
                  </span>
                </button>
                {onOpenMusicApps && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="topbar-music-apps-btn"
                    onClick={() => runMenuAction(onOpenMusicApps)}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded hover:bg-[var(--discord-blurple)] hover:text-white transition-colors cursor-pointer text-left"
                  >
                    <span className="flex items-center gap-2">
                      <Music className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Music Apps (Spotify / ProtuSound)</span>
                    </span>
                  </button>
                )}
                {onOpenGameHub && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => runMenuAction(onOpenGameHub)}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded hover:bg-[var(--discord-blurple)] hover:text-white transition-colors cursor-pointer text-left"
                  >
                    <span className="flex items-center gap-2">
                      <Gamepad2 className="w-3.5 h-3.5 text-[var(--discord-blurple)]" />
                      <span>Game Discovery Hub</span>
                    </span>
                  </button>
                )}
                {onOpenFoodHub && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => runMenuAction(onOpenFoodHub)}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded hover:bg-[var(--discord-blurple)] hover:text-white transition-colors cursor-pointer text-left"
                  >
                    <span className="flex items-center gap-2">
                      <UtensilsCrossed className="w-3.5 h-3.5 text-amber-400" />
                      <span>Food &amp; Delivery Hub</span>
                    </span>
                  </button>
                )}
                {onOpenDiscordHub && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="topbar-discord-hub-btn"
                    onClick={() => runMenuAction(onOpenDiscordHub)}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded hover:bg-[var(--discord-blurple)] hover:text-white transition-colors cursor-pointer text-left"
                  >
                    <span className="flex items-center gap-2">
                      <Trophy className="w-3.5 h-3.5 text-[var(--status-idle)]" />
                      <span>Hub &amp; Quests</span>
                    </span>
                  </button>
                )}

                {onOpenEquicord && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="topbar-equicord-btn"
                    onClick={() => runMenuAction(onOpenEquicord)}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded hover:bg-[var(--discord-blurple)] hover:text-white transition-colors cursor-pointer text-left"
                  >
                    <span className="flex items-center gap-2">
                      <Puzzle className="w-3.5 h-3.5 text-[var(--text-link)]" />
                      <span>Plugins</span>
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  role="menuitem"
                  data-testid="topbar-camera-preview-btn"
                  onClick={() => runMenuAction(handleOpenCameraPreview)}
                  className="w-full flex items-center justify-between px-2.5 py-1.5 rounded hover:bg-[var(--discord-blurple)] hover:text-white transition-colors cursor-pointer text-left"
                >
                  <span className="flex items-center gap-2">
                    <Camera className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
                    <span>Camera Preview</span>
                  </span>
                </button>

                {onOpenSoundboard && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="topbar-soundboard-btn"
                    onClick={() => runMenuAction(onOpenSoundboard)}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded hover:bg-[var(--discord-blurple)] hover:text-white transition-colors cursor-pointer text-left"
                  >
                    <span className="flex items-center gap-2">
                      <Music className="w-3.5 h-3.5 text-[var(--status-online)]" />
                      <span>Soundboard</span>
                    </span>
                  </button>
                )}

                {onOpenScripts && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="topbar-scripts-btn"
                    onClick={() => runMenuAction(onOpenScripts)}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded hover:bg-[var(--discord-blurple)] hover:text-white transition-colors cursor-pointer text-left"
                  >
                    <span className="flex items-center gap-2">
                      <Terminal className="w-3.5 h-3.5 text-[var(--status-online)]" />
                      <span>Scripts &amp; Bots</span>
                    </span>
                  </button>
                )}

                {onOpenMinecraftConsole && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="topbar-mc-console-btn"
                    onClick={() => runMenuAction(onOpenMinecraftConsole)}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded hover:bg-[var(--discord-blurple)] hover:text-white transition-colors cursor-pointer text-left"
                  >
                    <span className="flex items-center gap-2">
                      <Pickaxe className="w-3.5 h-3.5 text-[var(--status-online)]" />
                      <span>Minecraft Console</span>
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  role="menuitem"
                  data-testid="topbar-ublock-browser-btn"
                  onClick={() =>
                    runMenuAction(() => {
                      if (window.electronAPI?.openSharedBrowser) {
                        void window.electronAPI.openSharedBrowser('https://www.youtube.com');
                      } else {
                        window.open('https://duckduckgo.com', '_blank', 'noopener,noreferrer');
                      }
                    })
                  }
                  className="w-full flex items-center justify-between px-2.5 py-1.5 rounded hover:bg-[var(--discord-blurple)] hover:text-white transition-colors cursor-pointer text-left"
                >
                  <span className="flex items-center gap-2">
                    <Globe className="w-3.5 h-3.5 text-rose-400" />
                    <span>Web Browser (uBlock)</span>
                  </span>
                  <span className="text-[9px] px-1 py-0.2 rounded bg-rose-500/20 text-rose-300 font-bold">
                    uBlock
                  </span>
                </button>

                {onOpenCoBrowse && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="topbar-cobrowse-btn"
                    onClick={() => runMenuAction(onOpenCoBrowse)}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded hover:bg-[var(--discord-blurple)] hover:text-white transition-colors cursor-pointer text-left"
                  >
                    <span className="flex items-center gap-2">
                      <Globe className="w-3.5 h-3.5 text-[var(--text-link)]" />
                      <span>Co-Browse</span>
                    </span>
                    {isCoBrowsing && (
                      <span className="w-1.5 h-1.5 rounded-full bg-[var(--status-online)]" />
                    )}
                  </button>
                )}

                {onOpenLargeFileShare && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="topbar-large-file-btn"
                    onClick={() => runMenuAction(onOpenLargeFileShare)}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded hover:bg-[var(--discord-blurple)] hover:text-white transition-colors cursor-pointer text-left"
                  >
                    <span className="flex items-center gap-2">
                      <Package className="w-3.5 h-3.5 text-[var(--text-link)]" />
                      <span>Large Files</span>
                    </span>
                  </button>
                )}

                <div className="h-px bg-[var(--border-subtle)] my-1 mx-1" />

                <button
                  type="button"
                  role="menuitem"
                  data-testid="topbar-overlay-btn"
                  onClick={() => runMenuAction(handleToggleOverlay)}
                  className="w-full flex items-center justify-between px-2.5 py-1.5 rounded hover:bg-[var(--discord-blurple)] hover:text-white transition-colors cursor-pointer text-left"
                >
                  <span className="flex items-center gap-2">
                    <Layers className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                    <span>Overlay</span>
                  </span>
                  <span
                    className={`text-[10px] font-semibold px-1.5 py-0.2 rounded ${
                      overlayConfig.enabled
                        ? 'bg-[var(--status-online)]/20 text-[var(--status-online)]'
                        : 'bg-white/[0.08] text-[var(--text-muted)]'
                    }`}
                  >
                    {overlayConfig.enabled ? 'ON' : 'OFF'}
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  data-testid="topbar-store-btn"
                  onClick={() => runMenuAction(handleOpenStore)}
                  className="w-full flex items-center justify-between px-2.5 py-1.5 rounded hover:bg-[var(--discord-blurple)] hover:text-white transition-colors cursor-pointer text-left"
                >
                  <span className="flex items-center gap-2">
                    <Store className="w-3.5 h-3.5 text-[var(--text-link)]" />
                    <span>Desktop Store</span>
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  data-testid="topbar-reset-window-btn"
                  onClick={() => runMenuAction(handleResetWindowBounds)}
                  className="w-full flex items-center justify-between px-2.5 py-1.5 rounded hover:bg-[var(--discord-blurple)] hover:text-white transition-colors cursor-pointer text-left"
                >
                  <span className="flex items-center gap-2">
                    <RotateCcw className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                    <span>Reset Window</span>
                  </span>
                </button>
              </div>
            )}
          </div>

          {/* Pinned Desktop Window Controls (Electron & Tauri via desktopBridge) */}
          {isDesktop && (
            <div className="flex items-center h-full ml-0.5 flex-shrink-0">
              <button
                type="button"
                onClick={() => desktopBridge.minimize()}
                aria-label="Minimize"
                title="Minimize"
                className="w-9 h-full flex items-center justify-center hover:bg-white/[0.08] text-[var(--text-muted)] hover:text-[var(--text-header)] transition-colors cursor-pointer"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => desktopBridge.maximize()}
                aria-label={isMaximized ? 'Restore Down' : 'Maximize'}
                title={isMaximized ? 'Restore Down' : 'Maximize'}
                className="w-9 h-full flex items-center justify-center hover:bg-white/[0.08] text-[var(--text-muted)] hover:text-[var(--text-header)] transition-colors cursor-pointer"
              >
                {isMaximized ? <Copy className="w-3 h-3" /> : <Square className="w-3 h-3" />}
              </button>
              <button
                type="button"
                onClick={() => desktopBridge.close()}
                aria-label="Close"
                title="Close (Minimize to Tray)"
                className="w-9 h-full flex items-center justify-center hover:bg-[var(--status-dnd)] text-[var(--text-muted)] hover:text-white transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      </header>

      {!onOpenMicrosoftStore && (
        <MicrosoftStoreModal
          isOpen={showLocalStoreModal}
          onClose={() => setShowLocalStoreModal(false)}
        />
      )}
    </>
  );
};
