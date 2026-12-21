import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  Monitor,
  X,
  RefreshCw,
  Maximize2,
  ExternalLink,
  Pause,
  Play,
  Radio,
} from 'lucide-react';
import { matrix } from '../services/matrix';

export interface DiscordStreamTarget {
  userId: string;
  username: string;
  avatarUrl?: string;
  guildId?: string;
  channelId?: string;
  channelName?: string;
  streamKey?: string;
}

function resolveApiBase(): string {
  const custom = (matrix.getCustomServerUrl() || '').replace(/\/+$/, '');
  if (custom) return custom;
  if (typeof window !== 'undefined' && window.location.protocol === 'file:') {
    return 'http://127.0.0.1:4175';
  }
  return '';
}

function resolvePreviewUrl(url: string, base: string): string {
  if (!url) return '';
  if (url.startsWith('data:') || url.startsWith('http://') || url.startsWith('https://')) {
    return url;
  }
  return `${base}${url}`;
}

function buildPreviewEndpoint(target: DiscordStreamTarget): string {
  const base = resolveApiBase();
  const params = new URLSearchParams();
  if (target.streamKey) params.set('streamKey', target.streamKey);
  if (target.guildId) params.set('guildId', target.guildId);
  if (target.channelId) params.set('channelId', target.channelId);
  if (target.userId) params.set('userId', target.userId);
  return `${base}/api/discord/stream-preview?${params.toString()}`;
}

export function openDiscordLiveStream(watchUrl: string) {
  const api = (
    typeof window !== 'undefined'
      ? (window.electronAPI as unknown as { openDiscordCall?: (url: string) => Promise<unknown> })
      : undefined
  );
  if (api?.openDiscordCall) {
    void api.openDiscordCall(watchUrl);
  } else {
    window.open(watchUrl, '_blank', 'noopener,noreferrer');
  }
}

/**
 * Compact live-refreshing screen share preview tile shown inside the Call Stage whenever a Discord user is LIVE.
 */
export const DiscordStreamPreviewCard: React.FC<{
  target: DiscordStreamTarget;
  onOpenViewer: (target: DiscordStreamTarget) => void;
}> = ({ target, onOpenViewer }) => {
  const [previewSrc, setPreviewSrc] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);

  useEffect(() => {
    let active = true;
    const base = resolveApiBase();
    const fetchOnce = async () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      try {
        const res = await fetch(buildPreviewEndpoint(target), { cache: 'no-store' });
        if (!res.ok || !active) return;
        const data = (await res.json()) as { ok?: boolean; previewUrl?: string; rawUrl?: string };
        const chosen = data.previewUrl || data.rawUrl || '';
        if (active && data.ok && chosen) {
          setPreviewSrc(resolvePreviewUrl(chosen, base));
        }
      } catch {
        // Ignore transient preview errors
      } finally {
        if (active) setLoading(false);
      }
    };
    void fetchOnce();
    const timer = window.setInterval(() => void fetchOnce(), 3000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [target]);

  return (
    <button
      type="button"
      onClick={() => onOpenViewer(target)}
      title={`Preview & Watch ${target.username}'s Shared Screen`}
      className="group relative w-56 h-32 rounded-lg overflow-hidden bg-[#141720] border border-rose-500/60 hover:border-rose-400 shadow-lg flex-shrink-0 cursor-pointer transition-all hover:scale-[1.03] text-left"
    >
      {previewSrc ? (
        <img
          src={previewSrc}
          alt={`${target.username}'s Screen Share`}
          className="w-full h-full object-cover"
        />
      ) : (
        <div className="w-full h-full flex flex-col items-center justify-center gap-1 text-[10px] text-[var(--text-muted)]">
          <Monitor className={`w-5 h-5 text-rose-400 ${loading ? 'animate-pulse' : ''}`} />
          <span>{loading ? 'Loading preview...' : 'Click to Watch Live'}</span>
        </div>
      )}

      <div className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-rose-600 text-white text-[9px] font-extrabold uppercase flex items-center gap-1 shadow">
        <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
        <span>LIVE</span>
      </div>

      <div className="absolute inset-x-0 bottom-0 px-2 py-1 bg-gradient-to-t from-black/90 via-black/60 to-transparent flex items-center justify-between gap-1">
        <span className="text-[10px] font-bold text-white truncate">{target.username}</span>
        <span className="text-[9px] text-emerald-300 font-bold group-hover:underline flex-shrink-0">
          Watch
        </span>
      </div>
    </button>
  );
};

/**
 * Floating Hover-to-Preview Card for Discord Screen Shares (used in ChannelSidebar & MemberList).
 */
export const StreamHoverPreviewCard: React.FC<{
  target: DiscordStreamTarget;
  anchorRect: { top: number; left: number; right: number; bottom: number };
  placement?: 'right' | 'left';
  onWatch: (target: DiscordStreamTarget) => void;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
}> = ({ target, anchorRect, placement = 'right', onWatch, onMouseEnter, onMouseLeave }) => {
  const [previewSrc, setPreviewSrc] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);
  const [errorText, setErrorText] = useState<string>('');

  const fetchOnce = useCallback(async () => {
    const base = resolveApiBase();
    try {
      const res = await fetch(buildPreviewEndpoint(target), { cache: 'no-store' });
      const data = (await res.json()) as {
        ok?: boolean;
        previewUrl?: string;
        rawUrl?: string;
        discordStatus?: number;
        discordError?: string;
        error?: string;
      };
      const chosen = data.previewUrl || data.rawUrl || '';
      if (data.ok && chosen) {
        setPreviewSrc(resolvePreviewUrl(chosen, base));
        setErrorText('');
      } else {
        setErrorText(
          data.discordError ||
            data.error ||
            (data.discordStatus === 404
              ? 'No preview frame yet — click Watch'
              : 'Preview unavailable — click Watch')
        );
      }
    } catch {
      setErrorText('Preview unavailable');
    } finally {
      setLoading(false);
    }
  }, [target]);

  useEffect(() => {
    setPreviewSrc('');
    setLoading(true);
    setErrorText('');
    void fetchOnce();
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void fetchOnce();
    }, 2000);
    return () => window.clearInterval(timer);
  }, [fetchOnce]);

  const cardWidth = 288;
  const top = Math.max(12, Math.min(window.innerHeight - 230, anchorRect.top - 16));
  const left =
    placement === 'left'
      ? Math.max(12, anchorRect.left - cardWidth - 10)
      : Math.min(window.innerWidth - cardWidth - 12, anchorRect.right + 10);

  return (
    <div
      style={{ top, left, width: cardWidth }}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      className="fixed z-[9850] rounded-xl overflow-hidden bg-[#111319] border border-rose-500/60 shadow-2xl animate-fadeIn select-none"
    >
      <div className="relative w-full aspect-video bg-black flex items-center justify-center overflow-hidden">
        {previewSrc ? (
          <img
            src={previewSrc}
            alt={`${target.username}'s Screen Share`}
            referrerPolicy="no-referrer"
            className="w-full h-full object-contain"
          />
        ) : (
          <div className="flex flex-col items-center justify-center gap-1.5 px-3 text-center text-[11px] text-[var(--text-muted)]">
            <Monitor className={`w-6 h-6 text-rose-400 ${loading ? 'animate-pulse' : ''}`} />
            <span>{loading ? 'Loading screen preview...' : errorText || 'Click Watch Stream'}</span>
          </div>
        )}
        <div className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-rose-600 text-white text-[9px] font-extrabold uppercase flex items-center gap-1 shadow">
          <Radio className="w-2.5 h-2.5 animate-pulse" />
          <span>LIVE</span>
        </div>
        <button
          type="button"
          onClick={e => {
            e.stopPropagation();
            void fetchOnce();
          }}
          title="Refresh Preview"
          className="absolute top-2 right-2 p-1 rounded bg-black/60 hover:bg-black/85 text-white/80 hover:text-white cursor-pointer"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>
      <div className="p-2.5 flex items-center justify-between gap-2 bg-[#161922]">
        <div className="min-w-0">
          <div className="text-xs font-bold text-white truncate">{target.username}</div>
          <div className="text-[10px] text-[var(--text-muted)] truncate">
            {target.channelName ? `Streaming in ${target.channelName}` : 'Sharing Screen'}
          </div>
        </div>
        <button
          type="button"
          onClick={e => {
            e.stopPropagation();
            onWatch(target);
          }}
          className="px-2.5 py-1 rounded-md bg-[var(--discord-blurple)] hover:bg-[var(--discord-blurple-hover)] text-white text-[11px] font-semibold flex items-center gap-1 flex-shrink-0 cursor-pointer"
        >
          <Play className="w-3 h-3" />
          <span>Watch</span>
        </button>
      </div>
    </div>
  );
};

/**
 * Full Interactive Discord Screen Share Preview & Live Viewer Modal
 */
export const DiscordStreamViewerModal: React.FC<{
  target: DiscordStreamTarget | null;
  onClose: () => void;
}> = ({ target, onClose }) => {
  const isElectron = typeof window !== 'undefined' && Boolean(window.electronAPI?.isElectron);
  const [viewMode, setViewMode] = useState<'live' | 'preview'>('preview');
  const [previewSrc, setPreviewSrc] = useState<string>('');
  const [watchUrl, setWatchUrl] = useState<string>(() =>
    target?.channelId
      ? `https://discord.com/channels/${encodeURIComponent(target.guildId || '@me')}/${encodeURIComponent(target.channelId)}`
      : 'https://discord.com/channels/@me'
  );
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [lastUpdated, setLastUpdated] = useState<number>(0);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const stageRef = useRef<HTMLDivElement>(null);

  const fetchPreview = useCallback(async () => {
    if (!target) return;
    setIsRefreshing(true);
    const base = resolveApiBase();
    try {
      const res = await fetch(buildPreviewEndpoint(target), { cache: 'no-store' });
      const data = (await res.json()) as {
        ok?: boolean;
        previewUrl?: string;
        rawUrl?: string;
        watchUrl?: string;
        error?: string;
      };
      if (data.watchUrl) setWatchUrl(data.watchUrl);
      const chosen = data.previewUrl || data.rawUrl || '';
      if (data.ok && chosen) {
        setPreviewSrc(resolvePreviewUrl(chosen, base));
        setLastUpdated(Date.now());
        setErrorMsg('');
      } else {
        setErrorMsg(
          data.error ||
            'Discord preview thumbnail is not available yet — click "Watch Full Live Stream" to view the live 60 FPS feed.'
        );
      }
    } catch {
      setErrorMsg('Could not reach stream preview endpoint.');
    } finally {
      setIsRefreshing(false);
    }
  }, [target]);

  useEffect(() => {
    if (!target) return;
    setPreviewSrc('');
    setErrorMsg('');
    setIsPaused(false);
    void fetchPreview();
  }, [target, fetchPreview]);

  useEffect(() => {
    if (!target || isPaused || viewMode === 'live') return;
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void fetchPreview();
    }, 1800);
    return () => window.clearInterval(timer);
  }, [target, isPaused, viewMode, fetchPreview]);

  if (!target) return null;

  return (
    <div className="fixed inset-0 z-[9900] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 select-none">
      <div
        ref={stageRef}
        className="w-full max-w-4xl bg-[#0e1015] border border-[var(--border-subtle)] rounded-xl shadow-2xl overflow-hidden flex flex-col"
      >
        {/* Top Bar */}
        <div className="px-4 py-3 bg-[#151821] border-b border-[var(--border-subtle)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {target.avatarUrl ? (
              <img
                src={target.avatarUrl}
                alt={target.username}
                className="w-8 h-8 rounded-full object-cover ring-2 ring-rose-500 flex-shrink-0"
              />
            ) : (
              <div className="w-8 h-8 rounded-full bg-rose-600 text-white text-xs font-bold flex items-center justify-center flex-shrink-0">
                {target.username.slice(0, 2).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-bold text-sm text-white truncate">
                  {target.username}&apos;s Shared Screen
                </span>
                <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-extrabold uppercase flex items-center gap-1">
                  <Radio className="w-3 h-3 animate-pulse" />
                  <span>LIVE</span>
                </span>
              </div>
              <div className="text-[11px] text-[var(--text-muted)] truncate">
                {target.channelName ? `#${target.channelName} • ` : ''}
                {lastUpdated
                  ? `Live preview updated ${new Date(lastUpdated).toLocaleTimeString()}`
                  : 'Fetching live Discord screen preview...'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-shrink-0">
            {isElectron && (
              <button
                type="button"
                onClick={() => setViewMode(m => (m === 'live' ? 'preview' : 'live'))}
                className={`px-2.5 py-1.5 rounded-md text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
                  viewMode === 'live'
                    ? 'bg-rose-600 text-white'
                    : 'bg-white/10 text-[var(--text-normal)] hover:bg-white/20'
                }`}
                title="Switch between Live 60 FPS Webview and Snapshot Preview"
              >
                <Radio className="w-3.5 h-3.5" />
                <span>{viewMode === 'live' ? 'Live 60 FPS' : 'Snapshot'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setIsPaused(p => !p)}
              title={isPaused ? 'Resume Auto-Refresh Preview' : 'Pause Auto-Refresh Preview'}
              className="p-2 rounded-md bg-white/5 hover:bg-white/15 text-[var(--text-normal)] cursor-pointer"
            >
              {isPaused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => void fetchPreview()}
              title="Refresh Preview Now"
              className="p-2 rounded-md bg-white/5 hover:bg-white/15 text-[var(--text-normal)] cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin text-sky-400' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => {
                if (document.fullscreenElement) {
                  void document.exitFullscreen().catch(() => {});
                } else {
                  void stageRef.current?.requestFullscreen?.().catch(() => {});
                }
              }}
              title="Fullscreen"
              className="p-2 rounded-md bg-white/5 hover:bg-white/15 text-[var(--text-normal)] cursor-pointer"
            >
              <Maximize2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => openDiscordLiveStream(watchUrl)}
              className="px-3 py-1.5 rounded-md bg-[#23a559] hover:bg-[#1f934e] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Watch Full Live Stream</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-md hover:bg-rose-600/80 text-[var(--text-muted)] hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Live Screen Share Preview Viewport */}
        <div className="relative bg-black aspect-video w-full flex items-center justify-center overflow-hidden">
          {viewMode === 'live' && isElectron ? (
            React.createElement('webview', {
              key: watchUrl,
              src: watchUrl,
              partition: 'persist:discord-login',
              allowpopups: 'true',
              style: { width: '100%', height: '100%', border: 'none' },
            })
          ) : previewSrc ? (
            <img
              src={previewSrc}
              alt={`${target.username}'s Discord Stream`}
              className="w-full h-full object-contain"
            />
          ) : (
            <div className="text-center p-8 space-y-3 max-w-md">
              <Monitor className="w-12 h-12 text-rose-400 mx-auto opacity-80" />
              <div className="text-sm font-bold text-white">
                {errorMsg || 'Connecting to Discord Go Live preview...'}
              </div>
              <button
                type="button"
                onClick={() => openDiscordLiveStream(watchUrl)}
                className="px-4 py-2 rounded-lg bg-[#5865F2] hover:bg-[#4752c4] text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
              >
                <ExternalLink className="w-4 h-4" />
                <span>Open Full 60 FPS Stream in Built-In Browser</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

/**
 * Seamless Inline Docked Discord Screen Share Player (renders directly above chat in Bridged Mode)
 */
export const InlineDiscordStreamPlayer: React.FC<{
  target: DiscordStreamTarget;
  onExpand: (target: DiscordStreamTarget) => void;
  onClose: () => void;
}> = ({ target, onExpand, onClose }) => {
  const isElectron = typeof window !== 'undefined' && Boolean(window.electronAPI?.isElectron);
  const [viewMode, setViewMode] = useState<'preview' | 'live'>('preview');
  const [previewSrc, setPreviewSrc] = useState<string>('');
  const [tall, setTall] = useState(false);
  const watchUrl = target.channelId
    ? `https://discord.com/channels/${encodeURIComponent(target.guildId || '@me')}/${encodeURIComponent(target.channelId)}`
    : 'https://discord.com/channels/@me';

  useEffect(() => {
    if (viewMode === 'live') return;
    let active = true;
    const base = resolveApiBase();
    const tick = async () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      try {
        const res = await fetch(buildPreviewEndpoint(target), { cache: 'no-store' });
        if (!res.ok || !active) return;
        const data = (await res.json()) as { ok?: boolean; previewUrl?: string; rawUrl?: string };
        const chosen = data.previewUrl || data.rawUrl || '';
        if (active && data.ok && chosen) {
          setPreviewSrc(resolvePreviewUrl(chosen, base));
        }
      } catch {}
    };
    void tick();
    const id = window.setInterval(() => void tick(), 1800);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, [target, viewMode]);

  return (
    <div className="bg-[#0b0d12] border-b border-rose-500/40 flex flex-col flex-shrink-0">
      <div className="px-3 py-1.5 bg-[#12151e] flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[9px] font-extrabold uppercase flex items-center gap-1">
            <Radio className="w-2.5 h-2.5 animate-pulse" />
            <span>LIVE</span>
          </span>
          <span className="font-bold text-white truncate">{target.username}&apos;s Screen</span>
        </div>
        <div className="flex items-center gap-1 flex-shrink-0">
          {isElectron && (
            <button
              type="button"
              onClick={() => setViewMode(m => (m === 'live' ? 'preview' : 'live'))}
              className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer ${
                viewMode === 'live' ? 'bg-rose-600 text-white' : 'bg-white/10 text-[var(--text-normal)] hover:text-white'
              }`}
            >
              {viewMode === 'live' ? '60 FPS' : 'Switch 60 FPS'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setTall(t => !t)}
            className="px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[10px] font-semibold text-white cursor-pointer"
          >
            {tall ? 'Compact' : 'Tall'}
          </button>
          <button
            type="button"
            onClick={() => onExpand(target)}
            title="Expand to Fullscreen Modal"
            className="p-1 rounded bg-white/10 hover:bg-white/20 text-white cursor-pointer"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            title="Close Inline Stream"
            className="p-1 rounded hover:bg-rose-600 text-[var(--text-muted)] hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
      <div className={`w-full bg-black flex items-center justify-center overflow-hidden ${tall ? 'h-[360px]' : 'h-[220px]'}`}>
        {viewMode === 'live' && isElectron ? (
          React.createElement('webview', {
            key: watchUrl,
            src: watchUrl,
            partition: 'persist:discord-login',
            allowpopups: 'true',
            style: { width: '100%', height: '100%', border: 'none' },
          })
        ) : previewSrc ? (
          <img src={previewSrc} alt={`${target.username}'s Screen`} className="w-full h-full object-contain" />
        ) : (
          <div className="text-xs text-[var(--text-muted)] flex items-center gap-2">
            <Monitor className="w-4 h-4 text-rose-400 animate-pulse" />
            <span>Loading live screen share...</span>
          </div>
        )}
      </div>
    </div>
  );
};
