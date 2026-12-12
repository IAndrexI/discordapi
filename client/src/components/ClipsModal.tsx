import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  Film,
  X,
  Download,
  Trash2,
  Share2,
  Video,
  FolderOpen,
  Cloud,
  HardDrive,
  Sliders,
  ExternalLink,
  Gamepad2,
  PhoneCall,
} from 'lucide-react';
import {
  clipsService,
  type SavedClip,
  type ClipsConfig,
  type ClipMode,
  type ClipFormatType,
} from '../services/clips';

export interface ClipsModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeRoomName?: string;
  onShareClipToChat?: (clip: SavedClip) => void;
}

const SOCIAL_EXPORT_APPS = [
  { name: 'YouTube Studio', url: 'https://studio.youtube.com', color: 'bg-red-600/20 text-red-300 border-red-500/30' },
  { name: 'TikTok Upload', url: 'https://www.tiktok.com/upload', color: 'bg-pink-600/20 text-pink-300 border-pink-500/30' },
  { name: 'X / Twitter', url: 'https://x.com/compose/post', color: 'bg-sky-600/20 text-sky-300 border-sky-500/30' },
  { name: 'Medal.tv', url: 'https://medal.tv', color: 'bg-amber-600/20 text-amber-300 border-amber-500/30' },
  { name: 'Instagram', url: 'https://www.instagram.com', color: 'bg-fuchsia-600/20 text-fuchsia-300 border-fuchsia-500/30' },
];

export const ClipsModal: React.FC<ClipsModalProps> = ({
  isOpen,
  onClose,
  activeRoomName,
  onShareClipToChat,
}) => {
  const [clips, setClips] = useState<SavedClip[]>(() => clipsService.getClips());
  const [config, setConfig] = useState<ClipsConfig>(() => clipsService.getConfig());
  const [tab, setTab] = useState<'library' | 'capture' | 'storage'>('library');
  const [categoryFilter, setCategoryFilter] = useState<string>('All');
  const [capturing, setCapturing] = useState(false);
  const [selectedClip, setSelectedClip] = useState<SavedClip | null>(null);

  // Seafile auth state
  const [sfRepos, setSfRepos] = useState<Array<{ id: string; name: string }>>([]);
  const [sfStatus, setSfStatus] = useState<string>('');
  const [sfUser, setSfUser] = useState('');
  const [sfPass, setSfPass] = useState('');

  useEffect(() => {
    if (isOpen) void clipsService.loadLocalClips();
    return clipsService.subscribe(() => {
      setClips(clipsService.getClips());
      setConfig(clipsService.getConfig());
    });
  }, [isOpen]);

  const categories = useMemo(() => {
    const set = new Set<string>(['All']);
    for (const c of clips) set.add(c.category || 'General');
    return Array.from(set);
  }, [clips]);

  const filteredClips = useMemo(
    () => (categoryFilter === 'All' ? clips : clips.filter((c) => c.category === categoryFilter)),
    [clips, categoryFilter]
  );

  if (!isOpen) return null;

  const handleSaveClip = async (mode: ClipMode) => {
    setCapturing(true);
    try {
      const clip = await clipsService.captureInstantClip(activeRoomName, mode);
      setSelectedClip(clip);
      setTab('library');
    } finally {
      setCapturing(false);
    }
  };

  const handlePickFolder = async () => {
    const api = (window.electronAPI as unknown as { chooseClipsFolder?: () => Promise<{ ok?: boolean; folderPath?: string }> }) || {};
    const res = await api.chooseClipsFolder?.();
    if (res?.ok && res.folderPath) {
      clipsService.updateConfig({ localFolderPath: res.folderPath });
      void clipsService.loadLocalClips();
    }
  };

  const handleSeafileConnect = async () => {
    setSfStatus('Connecting to Seafile...');
    try {
      const res = await fetch('/api/clips/seafile-auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serverUrl: config.seafile.serverUrl,
          token: config.seafile.token,
          username: sfUser || undefined,
          password: sfPass || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setSfStatus(`Error: ${data.error || 'Failed'}`);
        return;
      }
      setSfRepos(data.repos || []);
      clipsService.updateConfig({
        seafile: {
          ...config.seafile,
          token: data.token,
          repoId: config.seafile.repoId || data.repos?.[0]?.id || '',
          repoName: data.repos?.[0]?.name || '',
        },
      });
      setSfStatus(`Connected! Found ${data.repos?.length || 0} Seafile libraries.`);
    } catch {
      setSfStatus('Could not reach Seafile server.');
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Protutech Clips"
    >
      <div
        className="w-full max-w-4xl max-h-[88vh] rounded-2xl border border-[#2d323e] bg-[#16181f] text-white shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#252834] px-5 py-3.5 bg-[#12141a] flex-wrap gap-2">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-indigo-600/20 text-indigo-400">
              <Film className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold flex items-center gap-2">
                <span>Protutech Clips (Medal-Grade)</span>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-bold">
                  {config.enabled ? `${config.durationSec}s Buffer` : 'Disabled'}
                </span>
              </h2>
              <p className="text-[11px] text-[#949ba4]">
                Runs on your PC • Saves to {config.storageTarget.toUpperCase()} • Hotkey: <kbd className="px-1 rounded bg-[#252834] font-mono">{config.hotkey}</kbd>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => void clipsService.startDesktopReplayBuffer()}
              className="px-2.5 py-1.5 rounded-lg bg-[#252834] hover:bg-[#323646] text-emerald-300 text-xs font-bold cursor-pointer"
            >
              Start Game Buffer
            </button>
            <button
              type="button"
              disabled={capturing || !config.enabled}
              onClick={() => void handleSaveClip('game')}
              className="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <Gamepad2 className="w-3.5 h-3.5" />
              <span>Game Clip</span>
            </button>
            <button
              type="button"
              disabled={capturing || !config.enabled}
              onClick={() => void handleSaveClip('call')}
              className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <PhoneCall className="w-3.5 h-3.5" />
              <span>Call Clip</span>
            </button>
            <button
              type="button"
              disabled={capturing || !config.enabled}
              onClick={() => void handleSaveClip('both')}
              className="px-2.5 py-1.5 rounded-lg bg-[#5865f2] hover:bg-[#4752c4] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              Save Both
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Clips"
              className="rounded-lg p-1.5 text-[#949ba4] hover:bg-[#252834] hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="px-5 py-2 bg-[#101218] border-b border-[#252834] flex items-center justify-between gap-3">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setTab('library')}
              className={`px-3 py-1 rounded-md text-xs font-bold cursor-pointer ${tab === 'library' ? 'bg-[#5865f2] text-white' : 'text-[#949ba4] hover:text-white'}`}
            >
              Clips Library ({clips.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('capture')}
              className={`px-3 py-1 rounded-md text-xs font-bold flex items-center gap-1 cursor-pointer ${tab === 'capture' ? 'bg-[#5865f2] text-white' : 'text-[#949ba4] hover:text-white'}`}
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>Capture &amp; Audio</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('storage')}
              className={`px-3 py-1 rounded-md text-xs font-bold flex items-center gap-1 cursor-pointer ${tab === 'storage' ? 'bg-[#5865f2] text-white' : 'text-[#949ba4] hover:text-white'}`}
            >
              <Cloud className="w-3.5 h-3.5" />
              <span>Storage &amp; Seafile Cloud</span>
            </button>
          </div>

          <label className="flex items-center gap-2 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={config.enabled}
              onChange={(e) => clipsService.updateConfig({ enabled: e.target.checked })}
              className="accent-[#5865f2]"
            />
            <span className="font-semibold">Enable My Clipping</span>
          </label>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {tab === 'library' && (
            <>
              {/* Category Folder Filter */}
              <div className="flex flex-wrap gap-1.5">
                {categories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategoryFilter(cat)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-semibold cursor-pointer ${
                      categoryFilter === cat ? 'bg-[#5865f2] text-white' : 'bg-[#252834] text-[#949ba4] hover:text-white'
                    }`}
                  >
                    📁 {cat}
                  </button>
                ))}
              </div>

              {selectedClip && (
                <div className="rounded-xl border border-indigo-500/30 bg-[#0d1017] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <span className="text-sm font-bold">{selectedClip.title}</span>
                      <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-white/10 text-[#949ba4]">
                        {selectedClip.category}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedClip(null)}
                      className="text-xs text-[#949ba4] hover:text-white cursor-pointer"
                    >
                      Close Preview
                    </button>
                  </div>
                  <video src={selectedClip.url} controls autoPlay className="w-full max-h-72 rounded-lg bg-black" />
                  {/* Social & Clipping App Links */}
                  <div className="flex items-center gap-2 flex-wrap pt-1">
                    <span className="text-[11px] text-[#949ba4] font-semibold">Share / Upload to:</span>
                    {SOCIAL_EXPORT_APPS.map((app) => (
                      <a
                        key={app.name}
                        href={app.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={`px-2 py-1 rounded border text-[11px] font-semibold flex items-center gap-1 ${app.color}`}
                      >
                        <span>{app.name}</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    ))}
                  </div>
                </div>
              )}

              {filteredClips.length === 0 ? (
                <div className="py-12 text-center space-y-2">
                  <Video className="w-10 h-10 text-[#4e5058] mx-auto" />
                  <div className="text-sm font-semibold text-[#dbdee1]">No clips in this category yet</div>
                  <p className="text-xs text-[#949ba4] max-w-md mx-auto">
                    Click <strong>Game Clip</strong>, <strong>Call Clip</strong>, or <strong>Save Both</strong> above to capture the past {config.durationSec}s.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {filteredClips.map((clip) => (
                    <div
                      key={clip.id}
                      className="rounded-xl border border-[#252834] bg-[#12141a] p-3 space-y-2 hover:border-indigo-500/40 transition-colors"
                    >
                      <div
                        onClick={() => setSelectedClip(clip)}
                        className="h-28 rounded-lg bg-gradient-to-br from-[#1b1f2e] to-[#0d1017] flex items-center justify-center cursor-pointer relative overflow-hidden"
                      >
                        <Film className="w-8 h-8 text-indigo-400/70" />
                        <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-black/75 text-[9px] font-bold text-[#9aa4ff]">
                          {clip.category}
                        </span>
                        <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-mono text-white">
                          {clip.durationSec}s • {Math.max(1, Math.round(clip.sizeBytes / 1024))} KB
                        </span>
                      </div>
                      <div className="text-xs font-bold truncate" title={clip.title}>{clip.title}</div>
                      <div className="flex items-center justify-between gap-1.5 pt-1">
                        <div className="flex items-center gap-1">
                          <a
                            href={clip.url}
                            download={`${clip.id}.webm`}
                            className="px-2 py-1 rounded bg-[#252834] hover:bg-[#323646] text-[11px] font-semibold flex items-center gap-1"
                          >
                            <Download className="w-3 h-3" />
                            <span>Save</span>
                          </a>
                          {onShareClipToChat && (
                            <button
                              type="button"
                              onClick={() => {
                                onShareClipToChat(clip);
                                onClose();
                              }}
                              className="px-2 py-1 rounded bg-[#5865f2] hover:bg-[#4752c4] text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                            >
                              <Share2 className="w-3 h-3" />
                              <span>Chat</span>
                            </button>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => clipsService.deleteClip(clip.id)}
                          className="p-1 rounded hover:bg-rose-500/20 text-[#949ba4] hover:text-rose-400 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {tab === 'capture' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div className="p-4 rounded-xl bg-[#12141a] border border-[#252834] space-y-3">
                <div className="font-bold text-sm">Video Quality, Length &amp; Size</div>
                <label className="block space-y-1">
                  <span className="text-[#949ba4]">Clip Length (Past Replay Window)</span>
                  <select
                    value={config.durationSec}
                    onChange={(e) => clipsService.updateConfig({ durationSec: Number(e.target.value) as ClipsConfig['durationSec'] })}
                    className="w-full rounded bg-[#1a1d26] border border-[#2d323e] px-2.5 py-1.5 text-white"
                  >
                    <option value={15}>15 seconds</option>
                    <option value={30}>30 seconds</option>
                    <option value={60}>1 minute (Recommended)</option>
                    <option value={120}>2 minutes</option>
                    <option value={180}>3 minutes</option>
                    <option value={300}>5 minutes</option>
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="text-[#949ba4]">Resolution &amp; FPS</span>
                  <select
                    value={config.resolution}
                    onChange={(e) => clipsService.updateConfig({ resolution: e.target.value as ClipsConfig['resolution'] })}
                    className="w-full rounded bg-[#1a1d26] border border-[#2d323e] px-2.5 py-1.5 text-white"
                  >
                    <option value="720p30">720p 30fps (Lowest CPU)</option>
                    <option value="720p60">720p 60fps</option>
                    <option value="1080p30">1080p 30fps</option>
                    <option value="1080p60">1080p 60fps (Medal Standard)</option>
                    <option value="1440p60">1440p 60fps</option>
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="text-[#949ba4]">Format Type</span>
                  <select
                    value={config.formatType}
                    onChange={(e) => clipsService.updateConfig({ formatType: e.target.value as ClipFormatType })}
                    className="w-full rounded bg-[#1a1d26] border border-[#2d323e] px-2.5 py-1.5 text-white"
                  >
                    <option value="webm_h264">WebM H.264 (Fast Hardware)</option>
                    <option value="webm_vp8">WebM VP8 (Universal)</option>
                    <option value="mp4">MP4</option>
                    <option value="audio_only">Audio Only (Call Voice)</option>
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="text-[#949ba4]">Max File Size Target</span>
                  <select
                    value={config.maxSizeMB}
                    onChange={(e) => clipsService.updateConfig({ maxSizeMB: Number(e.target.value) as ClipsConfig['maxSizeMB'] })}
                    className="w-full rounded bg-[#1a1d26] border border-[#2d323e] px-2.5 py-1.5 text-white"
                  >
                    <option value={0}>Unlimited (Best Quality)</option>
                    <option value={8}>8 MB (Discord Free Limit)</option>
                    <option value={25}>25 MB</option>
                    <option value={50}>50 MB</option>
                    <option value={100}>100 MB</option>
                  </select>
                </label>
              </div>

              <div className="p-4 rounded-xl bg-[#12141a] border border-[#252834] space-y-3">
                <div className="font-bold text-sm">Audio Mixing &amp; Game Categories</div>
                <label className="block space-y-1">
                  <span className="text-[#949ba4]">Game / Desktop Volume: {config.gameVolume}%</span>
                  <input
                    type="range"
                    min={0}
                    max={200}
                    value={config.gameVolume}
                    onChange={(e) => clipsService.updateConfig({ gameVolume: Number(e.target.value) })}
                    className="w-full accent-[#5865f2]"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[#949ba4]">Discord / Call Audio Volume: {config.callVolume}%</span>
                  <input
                    type="range"
                    min={0}
                    max={200}
                    value={config.callVolume}
                    onChange={(e) => clipsService.updateConfig({ callVolume: Number(e.target.value) })}
                    className="w-full accent-[#5865f2]"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[#949ba4]">Microphone Volume: {config.micVolume}%</span>
                  <input
                    type="range"
                    min={0}
                    max={200}
                    value={config.micVolume}
                    onChange={(e) => clipsService.updateConfig({ micVolume: Number(e.target.value) })}
                    className="w-full accent-[#5865f2]"
                  />
                </label>
                <label className="flex items-center gap-2 pt-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.autoCategorizeGame}
                    onChange={(e) => clipsService.updateConfig({ autoCategorizeGame: e.target.checked })}
                    className="accent-[#5865f2]"
                  />
                  <span>Auto-create folder category for detected game</span>
                </label>
                <label className="block space-y-1">
                  <span className="text-[#949ba4]">Current Game / Category Folder</span>
                  <input
                    type="text"
                    value={config.currentCategory}
                    onChange={(e) => clipsService.updateConfig({ currentCategory: e.target.value })}
                    placeholder="e.g. Valorant, Minecraft, General"
                    className="w-full rounded bg-[#1a1d26] border border-[#2d323e] px-2.5 py-1.5 text-white outline-none"
                  />
                </label>
              </div>
            </div>
          )}

          {tab === 'storage' && (
            <div className="space-y-4 text-xs">
              <div className="p-4 rounded-xl bg-[#12141a] border border-[#252834] space-y-3">
                <div className="font-bold text-sm">Where Should Clips Be Saved?</div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {(
                    [
                      ['local', 'Local PC Only', HardDrive],
                      ['cloud', 'Seafile Cloud Only', Cloud],
                      ['both', 'Both (Local + Seafile)', Film],
                    ] as const
                  ).map(([val, label, Icon]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => clipsService.updateConfig({ storageTarget: val })}
                      className={`p-3 rounded-lg border flex items-center gap-2 font-semibold cursor-pointer ${
                        config.storageTarget === val
                          ? 'bg-[#5865f2]/20 border-[#5865f2] text-white'
                          : 'bg-[#1a1d26] border-[#2d323e] text-[#949ba4]'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>

                <div className="pt-2 flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={config.localFolderPath || 'Default: Videos/Protutech Clips/<Game>/'}
                    className="flex-1 px-3 py-1.5 rounded bg-[#1a1d26] border border-[#2d323e] text-[#dbdee1] font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => void handlePickFolder()}
                    className="px-3 py-1.5 rounded bg-[#252834] hover:bg-[#323646] text-white font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    <span>Choose Folder</span>
                  </button>
                </div>
              </div>

              <div className="p-4 rounded-xl bg-[#12141a] border border-[#252834] space-y-3">
                <div className="font-bold text-sm flex items-center gap-2">
                  <Cloud className="w-4 h-4 text-sky-400" />
                  <span>Personal Seafile Cloud Storage</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="url"
                    value={config.seafile.serverUrl}
                    onChange={(e) =>
                      clipsService.updateConfig({ seafile: { ...config.seafile, serverUrl: e.target.value } })
                    }
                    placeholder="Seafile URL (e.g. https://cloud.yourdomain.com)"
                    className="px-3 py-1.5 rounded bg-[#1a1d26] border border-[#2d323e] text-white outline-none"
                  />
                  <input
                    type="password"
                    value={config.seafile.token}
                    onChange={(e) =>
                      clipsService.updateConfig({ seafile: { ...config.seafile, token: e.target.value } })
                    }
                    placeholder="Seafile API Token (or use login below)"
                    className="px-3 py-1.5 rounded bg-[#1a1d26] border border-[#2d323e] text-white outline-none"
                  />
                  <input
                    type="text"
                    value={sfUser}
                    onChange={(e) => setSfUser(e.target.value)}
                    placeholder="Seafile Email / Username (optional)"
                    className="px-3 py-1.5 rounded bg-[#1a1d26] border border-[#2d323e] text-white outline-none"
                  />
                  <input
                    type="password"
                    value={sfPass}
                    onChange={(e) => setSfPass(e.target.value)}
                    placeholder="Seafile Password (optional)"
                    className="px-3 py-1.5 rounded bg-[#1a1d26] border border-[#2d323e] text-white outline-none"
                  />
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() => void handleSeafileConnect()}
                    className="px-3.5 py-1.5 rounded bg-[#5865f2] hover:bg-[#4752c4] text-white font-semibold cursor-pointer"
                  >
                    Connect &amp; Load Libraries
                  </button>
                  {sfRepos.length > 0 && (
                    <select
                      value={config.seafile.repoId}
                      onChange={(e) =>
                        clipsService.updateConfig({ seafile: { ...config.seafile, repoId: e.target.value } })
                      }
                      className="px-2.5 py-1.5 rounded bg-[#1a1d26] border border-[#2d323e] text-white"
                    >
                      {sfRepos.map((r) => (
                        <option key={r.id} value={r.id}>{r.name}</option>
                      ))}
                    </select>
                  )}
                  {sfStatus && <span className="text-[#9aa4ff]">{sfStatus}</span>}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
