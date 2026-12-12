import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Globe,
  Search,
  Play,
  Pause,
  ExternalLink,
  Share2,
  X,
  RefreshCw,
  ArrowLeft,
  ArrowRight,
  Home,
  Plus,
  ShieldCheck,
  Radio,
  Lock,
  Check,
} from 'lucide-react';

export interface SharedBrowserStageProps {
  isOpen?: boolean;
  roomName?: string;
  roomId?: string;
  onClose: () => void;
  onShareToChat?: (text: string) => void;
  initialQueryOrUrl?: string;
}

interface BrowserTab {
  id: string;
  title: string;
  url: string;
  history: string[];
  historyIndex: number;
}

interface CoBrowseSyncPayload {
  roomKey: string;
  url: string;
  videoUrl?: string;
  title?: string;
  isPlaying: boolean;
  currentTime: number;
  updatedBy: string;
  updatedAt: number;
}

const COBROWSE_CHANNEL_NAME = 'protutech_cobrowse_sync';
const GOOGLE_HOME_URL = 'https://www.google.com/webhp?igu=1';

const BOOKMARKS = [
  { label: 'TikTok', url: 'https://www.tiktok.com' },
  { label: 'YouTube', url: 'https://www.youtube.com' },
  { label: 'Twitch', url: 'https://www.twitch.tv' },
  { label: 'Kick', url: 'https://kick.com' },
  { label: 'Instagram', url: 'https://www.instagram.com' },
  { label: 'X', url: 'https://x.com' },
  { label: 'Reddit', url: 'https://www.reddit.com' },
  { label: 'Spotify', url: 'https://open.spotify.com' },
  { label: 'Google', url: GOOGLE_HOME_URL },
];

function resolveBackendBaseUrl(): string {
  if (typeof window === 'undefined') return '';
  const { protocol } = window.location;
  if (protocol === 'file:' || protocol === 'tauri:') {
    return 'http://127.0.0.1:4175';
  }
  return '';
}

function isLikelyUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  if (/^https?:\/\//i.test(trimmed)) return true;
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/.*)?$/i.test(trimmed);
}

function buildTargetUrl(raw: string): { url: string; title: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { url: GOOGLE_HOME_URL, title: 'Google' };
  if (isLikelyUrl(trimmed)) {
    const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    try {
      const host = new URL(normalized).hostname.replace(/^www\./, '');
      return { url: normalized, title: host || normalized };
    } catch {
      return { url: normalized, title: normalized };
    }
  }
  // Always use Google Search engine for search queries
  return {
    url: `https://www.google.com/search?igu=1&q=${encodeURIComponent(trimmed)}`,
    title: `${trimmed} - Google Search`,
  };
}

function extractYouTubeId(url: string): string | null {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'youtu.be') return parsed.pathname.split('/').filter(Boolean)[0] || null;
    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtube-nocookie.com') {
      if (parsed.pathname === '/watch') return parsed.searchParams.get('v');
      if (parsed.pathname.startsWith('/embed/') || parsed.pathname.startsWith('/shorts/')) {
        return parsed.pathname.split('/')[2] || null;
      }
    }
  } catch {
    // Ignore
  }
  return null;
}

function isDirectVideoFile(url: string): boolean {
  return /\.(mp4|webm|ogg|mov|m4v)(\?.*)?$/i.test(url);
}

export const SharedBrowserStage: React.FC<SharedBrowserStageProps> = ({
  isOpen = true,
  roomName = 'Voice Lounge',
  roomId = 'global',
  onClose,
  onShareToChat,
  initialQueryOrUrl,
}) => {
  const initialTarget = buildTargetUrl(initialQueryOrUrl || '');
  const [tabs, setTabs] = useState<BrowserTab[]>([
    {
      id: 'tab-1',
      title: initialTarget.title,
      url: initialTarget.url,
      history: [initialTarget.url],
      historyIndex: 0,
    },
  ]);
  const [activeTabId, setActiveTabId] = useState<string>('tab-1');
  const [addressInput, setAddressInput] = useState<string>(
    initialQueryOrUrl?.trim() ? initialTarget.url : ''
  );
  const [useProxyBypass, setUseProxyBypass] = useState<boolean>(false);
  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [frameKey, setFrameKey] = useState<number>(0);
  const [sharedFeedback, setSharedFeedback] = useState<boolean>(false);
  const [lastSyncedLabel, setLastSyncedLabel] = useState<string>('Synced');

  const htmlVideoRef = useRef<HTMLVideoElement>(null);
  const channelRef = useRef<BroadcastChannel | null>(null);
  const tabIdRef = useRef<string>(Math.random().toString(36).slice(2, 10));
  const lastSyncTimestampRef = useRef<number>(0);

  const activeTab = tabs.find(t => t.id === activeTabId) || tabs[0];
  const activeUrl = activeTab?.url || GOOGLE_HOME_URL;
  const roomKey = roomId || roomName || 'global';
  const baseUrl = resolveBackendBaseUrl();

  const publishCoBrowseState = useCallback(
    async (url: string, title: string, playing = isPlaying) => {
      const now = Date.now();
      lastSyncTimestampRef.current = now;
      const payload: CoBrowseSyncPayload = {
        roomKey,
        url,
        title,
        isPlaying: playing,
        currentTime: htmlVideoRef.current?.currentTime ?? 0,
        updatedBy: tabIdRef.current,
        updatedAt: now,
      };
      try {
        channelRef.current?.postMessage(payload);
      } catch {
        // Ignore
      }
      try {
        await fetch(`${baseUrl}/api/cobrowse/state`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        setLastSyncedLabel('Synced');
      } catch {
        setLastSyncedLabel('Local');
      }
    },
    [roomKey, isPlaying, baseUrl]
  );

  const navigateCurrentTab = useCallback(
    (rawInput: string, broadcast = true) => {
      const { url, title } = buildTargetUrl(rawInput);
      // Google igu=1 loads directly in iframe without proxy; other sites can toggle proxy
      const isGoogle = /^https?:\/\/(www\.)?google\.com\//i.test(url);
      if (isGoogle) setUseProxyBypass(false);

      setTabs(prev =>
        prev.map(t => {
          if (t.id !== activeTabId) return t;
          const nextHistory = [...t.history.slice(0, t.historyIndex + 1), url];
          return {
            ...t,
            url,
            title,
            history: nextHistory,
            historyIndex: nextHistory.length - 1,
          };
        })
      );
      setAddressInput(url === GOOGLE_HOME_URL ? '' : url);
      if (broadcast) {
        void publishCoBrowseState(url, title, true);
      }
    },
    [activeTabId, publishCoBrowseState]
  );

  const handleGoBack = () => {
    if (!activeTab || activeTab.historyIndex <= 0) return;
    const nextIdx = activeTab.historyIndex - 1;
    const prevUrl = activeTab.history[nextIdx];
    setTabs(prev =>
      prev.map(t => (t.id === activeTab.id ? { ...t, url: prevUrl, historyIndex: nextIdx } : t))
    );
    setAddressInput(prevUrl === GOOGLE_HOME_URL ? '' : prevUrl);
    void publishCoBrowseState(prevUrl, activeTab.title);
  };

  const handleGoForward = () => {
    if (!activeTab || activeTab.historyIndex >= activeTab.history.length - 1) return;
    const nextIdx = activeTab.historyIndex + 1;
    const nextUrl = activeTab.history[nextIdx];
    setTabs(prev =>
      prev.map(t => (t.id === activeTab.id ? { ...t, url: nextUrl, historyIndex: nextIdx } : t))
    );
    setAddressInput(nextUrl === GOOGLE_HOME_URL ? '' : nextUrl);
    void publishCoBrowseState(nextUrl, activeTab.title);
  };

  const handleNewTab = () => {
    const newId = `tab-${Date.now()}`;
    setTabs(prev => [
      ...prev,
      {
        id: newId,
        title: 'Google',
        url: GOOGLE_HOME_URL,
        history: [GOOGLE_HOME_URL],
        historyIndex: 0,
      },
    ]);
    setActiveTabId(newId);
    setAddressInput('');
  };

  const handleCloseTab = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (tabs.length === 1) {
      onClose();
      return;
    }
    const remaining = tabs.filter(t => t.id !== id);
    setTabs(remaining);
    if (activeTabId === id) {
      const fallback = remaining[remaining.length - 1];
      setActiveTabId(fallback.id);
      setAddressInput(fallback.url === GOOGLE_HOME_URL ? '' : fallback.url);
    }
  };

  // Live Co-Browse room sync listener
  useEffect(() => {
    if (!isOpen) return;
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(COBROWSE_CHANNEL_NAME);
      channelRef.current = ch;
      ch.onmessage = (event: MessageEvent<CoBrowseSyncPayload>) => {
        const data = event.data;
        if (!data || data.roomKey !== roomKey || data.updatedBy === tabIdRef.current) return;
        if (data.updatedAt <= lastSyncTimestampRef.current) return;
        lastSyncTimestampRef.current = data.updatedAt;
        if (data.url && data.url !== activeUrl) {
          navigateCurrentTab(data.url, false);
        }
        setIsPlaying(data.isPlaying);
        setLastSyncedLabel('Synced');
      };
      return () => {
        ch.close();
        channelRef.current = null;
      };
    }
    return undefined;
  }, [isOpen, roomKey, activeUrl, navigateCurrentTab]);

  if (!isOpen) return null;

  const ytId = extractYouTubeId(activeUrl);
  const directVideo = isDirectVideoFile(activeUrl);
  const iframeSrc = ytId
    ? `https://www.youtube-nocookie.com/embed/${ytId}?autoplay=1&enablejsapi=1`
    : useProxyBypass && baseUrl
      ? `${baseUrl}/api/cobrowse/proxy?url=${encodeURIComponent(activeUrl)}`
      : activeUrl;

  return (
    <div
      data-testid="cobrowse-stage"
      className="fixed inset-0 z-[9500] bg-[#14161b] flex flex-col text-[var(--text-normal)] select-none"
    >
      {/* Top Browser Tab Strip */}
      <div className="h-10 bg-[#0e1014] border-b border-[var(--border-subtle)] px-2 flex items-center gap-1 overflow-x-auto">
        <div className="flex items-center gap-1.5 px-2 py-1 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[10px] font-bold flex-shrink-0 mr-1">
          <Radio className="w-3 h-3 animate-pulse" />
          <span>Co-Browse • {roomName}</span>
          <span className="text-emerald-400/80">({lastSyncedLabel})</span>
        </div>

        {tabs.map(tab => {
          const isActive = tab.id === activeTabId;
          return (
            <div
              key={tab.id}
              onClick={() => {
                setActiveTabId(tab.id);
                setAddressInput(tab.url === GOOGLE_HOME_URL ? '' : tab.url);
              }}
              className={`group flex items-center gap-2 px-3 py-1.5 rounded-t-lg text-xs max-w-[200px] min-w-[110px] cursor-pointer transition-colors ${
                isActive
                  ? 'bg-[#1e2128] text-white border-t border-x border-[var(--border-subtle)]'
                  : 'bg-transparent text-[var(--text-muted)] hover:bg-[#181a20] hover:text-[var(--text-normal)]'
              }`}
            >
              <Globe className="w-3.5 h-3.5 text-sky-400 flex-shrink-0" />
              <span className="truncate flex-1 font-medium">{tab.title}</span>
              <button
                type="button"
                onClick={e => handleCloseTab(tab.id, e)}
                className="p-0.5 rounded hover:bg-white/15 opacity-70 hover:opacity-100 cursor-pointer"
                aria-label={`Close tab ${tab.title}`}
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          );
        })}

        <button
          type="button"
          onClick={handleNewTab}
          title="New Tab"
          className="p-1.5 rounded hover:bg-white/10 text-[var(--text-muted)] hover:text-white cursor-pointer flex-shrink-0"
        >
          <Plus className="w-4 h-4" />
        </button>

        <div className="flex-1" />

        <button
          type="button"
          onClick={onClose}
          title="Close Co-Browser"
          className="px-2.5 py-1 rounded hover:bg-rose-600/80 text-[var(--text-muted)] hover:text-white text-xs font-semibold flex items-center gap-1 cursor-pointer flex-shrink-0"
        >
          <X className="w-4 h-4" />
          <span>Close</span>
        </button>
      </div>

      {/* Browser Address & Navigation Toolbar */}
      <div className="h-11 bg-[#1e2128] border-b border-[var(--border-subtle)] px-2.5 flex items-center gap-1.5">
        <button
          type="button"
          onClick={handleGoBack}
          disabled={!activeTab || activeTab.historyIndex <= 0}
          title="Back"
          className="p-1.5 rounded-md hover:bg-white/10 disabled:opacity-30 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={handleGoForward}
          disabled={!activeTab || activeTab.historyIndex >= activeTab.history.length - 1}
          title="Forward"
          className="p-1.5 rounded-md hover:bg-white/10 disabled:opacity-30 cursor-pointer"
        >
          <ArrowRight className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => setFrameKey(k => k + 1)}
          title="Reload"
          className="p-1.5 rounded-md hover:bg-white/10 cursor-pointer"
        >
          <RefreshCw className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => navigateCurrentTab(GOOGLE_HOME_URL)}
          title="Google Home"
          className="p-1.5 rounded-md hover:bg-white/10 cursor-pointer"
        >
          <Home className="w-4 h-4" />
        </button>

        {/* Google Search Omnibar */}
        <form
          onSubmit={e => {
            e.preventDefault();
            navigateCurrentTab(addressInput);
          }}
          className="flex-1 flex items-center bg-[#111318] border border-[var(--border-subtle)] focus-within:border-sky-500 rounded-full px-3 py-1 gap-2"
        >
          <Lock className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0" />
          <input
            type="text"
            value={addressInput}
            onChange={e => setAddressInput(e.target.value)}
            placeholder="Search Google or type a URL..."
            aria-label="Search Google or type a URL"
            className="flex-1 bg-transparent border-none outline-none text-xs text-white placeholder:text-[var(--text-muted)]"
          />
          <button
            type="submit"
            className="p-1 rounded-full hover:bg-white/10 text-sky-400 cursor-pointer"
            title="Search Google"
          >
            <Search className="w-3.5 h-3.5" />
          </button>
        </form>

        {/* Proxy Compatibility Toggle */}
        <button
          type="button"
          onClick={() => setUseProxyBypass(v => !v)}
          title="Toggle Embed Proxy (use if a site blocks iframes)"
          className={`px-2 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
            useProxyBypass
              ? 'bg-indigo-600/30 text-indigo-300 border border-indigo-500/50'
              : 'bg-white/5 text-[var(--text-muted)] hover:text-white'
          }`}
        >
          <ShieldCheck className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Proxy</span>
        </button>

        {/* Share URL to Chat */}
        {onShareToChat && (
          <button
            type="button"
            onClick={() => {
              onShareToChat(`🌐 **Co-Browse (${roomName}):** ${activeUrl}`);
              setSharedFeedback(true);
              window.setTimeout(() => setSharedFeedback(false), 1800);
            }}
            title="Share current page to chat"
            className="px-2.5 py-1 rounded-md bg-[var(--discord-blurple)] hover:bg-[var(--discord-blurple-hover)] text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
          >
            {sharedFeedback ? <Check className="w-3.5 h-3.5" /> : <Share2 className="w-3.5 h-3.5" />}
            <span>{sharedFeedback ? 'Shared' : 'Share'}</span>
          </button>
        )}

        {/* Open in Full Built-in Chromium Window */}
        <button
          type="button"
          onClick={() => {
            const bridge = (
              window as unknown as {
                protutechDesktop?: { openBrowser?: (url: string) => void };
              }
            ).protutechDesktop;
            if (bridge?.openBrowser) {
              bridge.openBrowser(activeUrl);
            } else {
              window.open(activeUrl, '_blank', 'noopener,noreferrer');
            }
          }}
          title="Open in Full Built-in Browser (uBlock Origin)"
          className="p-1.5 rounded-md hover:bg-white/10 text-[var(--text-muted)] hover:text-white cursor-pointer"
        >
          <ExternalLink className="w-4 h-4" />
        </button>
      </div>

      {/* Compact Bookmarks Bar */}
      <div className="h-7 bg-[#181a20] border-b border-[var(--border-subtle)] px-3 flex items-center gap-2 text-[11px] overflow-x-auto">
        {BOOKMARKS.map(bm => (
          <button
            key={bm.label}
            type="button"
            onClick={() => navigateCurrentTab(bm.url)}
            className="px-2 py-0.5 rounded hover:bg-white/10 text-[var(--text-muted)] hover:text-white flex items-center gap-1 cursor-pointer flex-shrink-0"
          >
            <Globe className="w-3 h-3 text-sky-400/80" />
            <span>{bm.label}</span>
          </button>
        ))}
        {directVideo && (
          <div className="ml-auto flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                const next = !isPlaying;
                setIsPlaying(next);
                if (htmlVideoRef.current) {
                  if (next) void htmlVideoRef.current.play();
                  else htmlVideoRef.current.pause();
                }
                void publishCoBrowseState(activeUrl, activeTab.title, next);
              }}
              className="px-2 py-0.5 rounded bg-emerald-600/30 text-emerald-300 font-bold flex items-center gap-1 cursor-pointer"
            >
              {isPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
              <span>{isPlaying ? 'Pause Sync' : 'Play Sync'}</span>
            </button>
          </div>
        )}
      </div>

      {/* Full-Bleed Browser Viewport (Native GPU Webview in Desktop for 60 FPS TikTok/YouTube/Social) */}
      <div className="flex-1 bg-white relative overflow-hidden">
        {directVideo ? (
          <div className="w-full h-full bg-black flex items-center justify-center">
            <video
              ref={htmlVideoRef}
              key={frameKey}
              src={activeUrl}
              controls
              autoPlay={isPlaying}
              className="w-full h-full max-h-full object-contain"
            />
          </div>
        ) : typeof window !== 'undefined' && window.electronAPI?.isElectron ? (
          React.createElement('webview', {
            key: `${activeTab.id}-${frameKey}`,
            src: activeUrl,
            partition: 'persist:social-media',
            allowpopups: 'true',
            style: { width: '100%', height: '100%', border: 'none', backgroundColor: '#ffffff' },
          })
        ) : (
          <iframe
            key={`${activeTab.id}-${frameKey}-${useProxyBypass ? 'p' : 'd'}`}
            src={iframeSrc}
            title={activeTab.title}
            className="w-full h-full border-none bg-white"
            allow="autoplay; fullscreen; encrypted-media; picture-in-picture; clipboard-write"
            sandbox="allow-same-origin allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-presentation"
          />
        )}
      </div>
    </div>
  );
};
