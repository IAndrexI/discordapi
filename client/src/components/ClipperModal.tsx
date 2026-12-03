import React, { useState, useEffect, useRef } from 'react';
import {
  Film,
  X,
  Play,
  Square,
  Save,
  Mic,
  Crosshair,
  Upload,
  Send,
  Trash2,
  Sparkles,
  ExternalLink,
  RotateCcw,
} from 'lucide-react';
import { clipperService, type ClipperState, type SavedClip } from '../services/clipper';

export interface ClipperModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeRoomName?: string;
  onInsertClipToChat: (file: File, clip: SavedClip) => Promise<void> | void;
}

export const ClipperModal: React.FC<ClipperModalProps> = ({
  isOpen,
  onClose,
  activeRoomName = 'chat',
  onInsertClipToChat,
}) => {
  const [state, setState] = useState<ClipperState>(() => clipperService.getState());
  const [insertingId, setInsertingId] = useState<string | null>(null);
  const [previewClip, setPreviewClip] = useState<SavedClip | null>(null);
  const importInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return clipperService.subscribe(setState);
  }, []);

  if (!isOpen) return null;

  const handleInsert = async (clip: SavedClip) => {
    setInsertingId(clip.id);
    try {
      await onInsertClipToChat(clip.file, clip);
      onClose();
    } finally {
      setInsertingId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-[9800] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-4xl max-h-[88vh] bg-[var(--bg-modal)] border border-[var(--border-subtle)] rounded-xl shadow-2xl flex flex-col overflow-hidden text-xs text-[var(--text-normal)]">
        {/* Header */}
        <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between bg-[var(--bg-channels)]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-fuchsia-600/20 border border-fuchsia-500/40 flex items-center justify-center text-fuchsia-400">
              <Film className="w-4 h-4" />
            </div>
            <div>
              <div className="font-bold text-sm text-[var(--text-header)] flex items-center gap-2">
                <span>Protutech Game Clipper</span>
                <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px] font-bold">
                  Low-CPU Replay Buffer
                </span>
              </div>
              <div className="text-[11px] text-[var(--text-muted)]">
                Medal-style instant replay, voice activation auto-clip, in-game kills counter &amp; 1-click insert into #{activeRoomName}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md hover:bg-white/10 text-[var(--text-muted)] hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {/* Replay Buffer Controls */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {/* Buffer Card */}
            <div className="p-3 rounded-xl bg-[var(--bg-channels)] border border-[var(--border-subtle)] space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="font-bold text-[var(--text-header)]">Replay Buffer</span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                    state.isBuffering
                      ? 'bg-emerald-500/20 text-emerald-300 animate-pulse'
                      : 'bg-white/5 text-[var(--text-muted)]'
                  }`}
                >
                  {state.isBuffering ? `LIVE • ${state.bufferedSeconds}s` : 'OFF'}
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                {[15, 30, 60, 120].map(sec => (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => clipperService.setBufferLength(sec)}
                    className={`flex-1 py-1 rounded text-[11px] font-bold cursor-pointer ${
                      state.bufferLengthSec === sec
                        ? 'bg-[var(--discord-blurple)] text-white'
                        : 'bg-[var(--bg-servers)] text-[var(--text-muted)] hover:text-white'
                    }`}
                  >
                    {sec >= 60 ? `${sec / 60}m` : `${sec}s`}
                  </button>
                ))}
              </div>

              <div className="flex gap-2">
                {!state.isBuffering ? (
                  <button
                    type="button"
                    onClick={() => void clipperService.startReplayBuffer()}
                    className="flex-1 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>Start Buffer</span>
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => clipperService.saveReplay('manual')}
                      className="flex-1 py-1.5 rounded-lg bg-fuchsia-600 hover:bg-fuchsia-500 text-white font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>Save Clip</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => clipperService.stopReplayBuffer()}
                      className="px-2.5 py-1.5 rounded-lg bg-rose-600/80 hover:bg-rose-500 text-white font-bold cursor-pointer"
                      title="Stop Buffer"
                    >
                      <Square className="w-3.5 h-3.5 fill-current" />
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Medal-Style Voice Activation Auto-Clip */}
            <div className="p-3 rounded-xl bg-[var(--bg-channels)] border border-[var(--border-subtle)] space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 font-bold text-[var(--text-header)]">
                  <Mic className="w-3.5 h-3.5 text-amber-400" />
                  <span>Voice Auto-Clip</span>
                </div>
                <button
                  type="button"
                  onClick={() => void clipperService.setVoiceTriggerEnabled(!state.voiceTriggerEnabled)}
                  className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold cursor-pointer ${
                    state.voiceTriggerEnabled
                      ? 'bg-amber-500 text-black'
                      : 'bg-white/10 text-[var(--text-muted)]'
                  }`}
                >
                  {state.voiceTriggerEnabled ? 'ON' : 'OFF'}
                </button>
              </div>
              <p className="text-[11px] text-[var(--text-muted)]">
                Automatically clips when your voice spikes above threshold (hype moments / reactions).
              </p>
              <div className="space-y-1">
                <div className="flex justify-between text-[10px] font-mono">
                  <span>Trigger: {state.voiceThresholdDb} dB</span>
                  <span className="text-emerald-300">Mic: {state.currentMicDb} dB</span>
                </div>
                <input
                  type="range"
                  min={-40}
                  max={-6}
                  value={state.voiceThresholdDb}
                  onChange={e => clipperService.setVoiceThresholdDb(Number(e.target.value))}
                  className="w-full accent-amber-400 cursor-pointer"
                />
              </div>
            </div>

            {/* Auto In-Game Kills Counter & Highlight Auto-Clip */}
            <div className="p-3 rounded-xl bg-[var(--bg-channels)] border border-[var(--border-subtle)] space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 font-bold text-[var(--text-header)]">
                  <Crosshair className="w-3.5 h-3.5 text-rose-400" />
                  <span>Auto In-Game Kills</span>
                </div>
                <button
                  type="button"
                  onClick={() => clipperService.setKillAutoClipEnabled(!state.killAutoClipEnabled)}
                  className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold cursor-pointer ${
                    state.killAutoClipEnabled
                      ? 'bg-rose-500 text-white'
                      : 'bg-white/10 text-[var(--text-muted)]'
                  }`}
                >
                  {state.killAutoClipEnabled ? 'AUTO' : 'OFF'}
                </button>
              </div>
              <div className="flex items-center justify-between bg-[var(--bg-servers)] rounded-lg px-2.5 py-1.5">
                <div>
                  <div className="text-[10px] text-[var(--text-muted)] uppercase font-bold">
                    Session Kills {state.detectedGame ? `(${state.detectedGame})` : ''}
                  </div>
                  <div className="text-lg font-black text-rose-400 leading-tight">
                    {state.liveKillsCount}
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => clipperService.recordManualKill()}
                    className="px-2 py-1 rounded bg-rose-600 hover:bg-rose-500 text-white font-bold text-[10px] cursor-pointer"
                    title="Log Kill & Auto-Clip"
                  >
                    +1 Kill
                  </button>
                  <button
                    type="button"
                    onClick={() => clipperService.resetKillsCount()}
                    className="p-1 rounded bg-white/5 hover:bg-white/15 text-[var(--text-muted)] cursor-pointer"
                    title="Reset Kill Counter"
                  >
                    <RotateCcw className="w-3 h-3" />
                  </button>
                </div>
              </div>
              <div className="text-[10px] text-[var(--text-muted)]">
                Auto-detects supported live game kill feeds (LoL Live API) + instant +1 Kill clip tag.
              </div>
            </div>
          </div>

          {/* Status Banner + Open-Source External Clipper Integration */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-indigo-500/10 border border-indigo-500/25">
            <div className="flex items-center gap-2 min-w-0">
              <Sparkles className="w-3.5 h-3.5 text-indigo-300 flex-shrink-0" />
              <span className="text-[11px] text-indigo-200 truncate">
                {state.lastEventNote ||
                  'Tip: You can also import clips from EchoClip (open-source Rust, ~1% CPU) or OBS Replay Buffer.'}
              </span>
            </div>
            <div className="flex items-center gap-2 flex-shrink-0">
              <input
                ref={importInputRef}
                type="file"
                accept="video/mp4,video/webm,video/quicktime"
                className="hidden"
                onChange={e => {
                  const file = e.target.files?.[0];
                  if (file) clipperService.importClipFile(file);
                  if (importInputRef.current) importInputRef.current.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => importInputRef.current?.click()}
                className="px-2.5 py-1 rounded-md bg-[var(--bg-servers)] hover:bg-white/10 text-white font-semibold flex items-center gap-1 cursor-pointer"
              >
                <Upload className="w-3 h-3" />
                <span>Import EchoClip / OBS Clip</span>
              </button>
              <a
                href="https://github.com/Resister0/echoclip"
                target="_blank"
                rel="noopener noreferrer"
                className="px-2 py-1 rounded-md bg-white/5 hover:bg-white/10 text-indigo-300 font-semibold flex items-center gap-1"
                title="EchoClip: Best Open-Source Low-CPU (~1%) Windows Game Clipper"
              >
                <span>EchoClip</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          </div>

          {/* Preview Player */}
          {previewClip && (
            <div className="rounded-xl overflow-hidden border border-[var(--border-subtle)] bg-black">
              <div className="px-3 py-1.5 bg-[var(--bg-channels)] flex items-center justify-between">
                <span className="font-bold text-white">{previewClip.title}</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={insertingId === previewClip.id}
                    onClick={() => void handleInsert(previewClip)}
                    className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Send className="w-3 h-3" />
                    <span>Insert into #{activeRoomName}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewClip(null)}
                    className="text-[var(--text-muted)] hover:text-white cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
              <video
                src={previewClip.blobUrl}
                controls
                autoPlay
                className="w-full max-h-64 object-contain bg-black"
              />
            </div>
          )}

          {/* Saved Clips Library */}
          <div>
            <div className="font-bold text-[11px] uppercase tracking-wider text-[var(--text-muted)] mb-2">
              Saved Clips ({state.clips.length})
            </div>
            {state.clips.length === 0 ? (
              <div className="py-10 text-center rounded-xl border border-dashed border-[var(--border-subtle)] text-[var(--text-muted)]">
                No clips saved yet. Click <strong>Start Buffer</strong> and <strong>Save Clip</strong>, or import an EchoClip / OBS clip to insert directly into chat.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {state.clips.map(clip => (
                  <div
                    key={clip.id}
                    className="rounded-xl bg-[var(--bg-channels)] border border-[var(--border-subtle)] overflow-hidden flex flex-col"
                  >
                    <div
                      onClick={() => setPreviewClip(clip)}
                      className="relative h-28 bg-black cursor-pointer group overflow-hidden"
                    >
                      <video
                        src={clip.blobUrl}
                        muted
                        className="w-full h-full object-cover opacity-85 group-hover:opacity-100 transition-opacity"
                      />
                      <div className="absolute top-1.5 left-1.5 flex items-center gap-1">
                        <span className="px-1.5 py-0.5 rounded bg-black/70 text-white text-[9px] font-bold uppercase">
                          {clip.trigger}
                        </span>
                        {clip.killsCount ? (
                          <span className="px-1.5 py-0.5 rounded bg-rose-600/90 text-white text-[9px] font-bold">
                            🔥 {clip.killsCount} Kills
                          </span>
                        ) : null}
                      </div>
                      {clip.durationSec > 0 && (
                        <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/75 text-white text-[10px] font-mono">
                          {clip.durationSec}s
                        </span>
                      )}
                    </div>
                    <div className="p-2.5 flex-1 flex flex-col justify-between gap-2">
                      <div>
                        <div className="font-bold text-[var(--text-header)] truncate">{clip.title}</div>
                        <div className="text-[10px] text-[var(--text-muted)]">
                          {(clip.sizeBytes / (1024 * 1024)).toFixed(1)} MB •{' '}
                          {new Date(clip.createdAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={insertingId === clip.id}
                          onClick={() => void handleInsert(clip)}
                          className="flex-1 py-1.5 rounded-md bg-[var(--discord-blurple)] hover:bg-[var(--discord-blurple-hover)] text-white font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <Send className="w-3 h-3" />
                          <span>{insertingId === clip.id ? 'Inserting...' : 'Insert Clip'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => clipperService.deleteClip(clip.id)}
                          className="p-1.5 rounded-md bg-white/5 hover:bg-rose-600/80 text-[var(--text-muted)] hover:text-white cursor-pointer"
                          title="Delete Clip"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
