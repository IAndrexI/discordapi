import React, { useEffect, useState } from 'react';
import { PhoneCall, PhoneOff, Search, X, Volume2, Hash } from 'lucide-react';
import type { MatrixUser } from '../types';

export interface ServerRingEvent {
  id: string;
  fromUserId: string;
  fromDisplayName: string;
  targetUserId: string;
  targetDisplayName: string;
  guildId: string;
  guildName: string;
  channelId: string;
  channelName: string;
  isVoice: boolean;
  timestamp: number;
}

function playRingChime() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const playTone = (freq: number, start: number, dur: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.001, ctx.currentTime + start);
      gain.gain.exponentialRampToValueAtTime(0.12, ctx.currentTime + start + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + start + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + start);
      osc.stop(ctx.currentTime + start + dur);
    };
    playTone(587.33, 0, 0.18);
    playTone(880, 0.16, 0.25);
    setTimeout(() => void ctx.close().catch(() => {}), 800);
  } catch {
    // Ignore WebAudio errors
  }
}

export const ServerRingModal: React.FC<{
  isOpen: boolean;
  onClose: () => void;
  guildName: string;
  channelName: string;
  contacts: MatrixUser[];
  onRingUser: (user: MatrixUser) => Promise<void> | void;
}> = ({ isOpen, onClose, guildName, channelName, contacts, onRingUser }) => {
  const [query, setQuery] = useState('');
  const [ringingId, setRingingId] = useState<string | null>(null);
  const [rungIds, setRungIds] = useState<Record<string, boolean>>({});

  if (!isOpen) return null;

  const filtered = contacts.filter(
    (u) =>
      !query.trim() ||
      u.displayName.toLowerCase().includes(query.trim().toLowerCase()) ||
      u.userId.toLowerCase().includes(query.trim().toLowerCase())
  );

  return (
    <div
      className="fixed inset-0 z-[9999] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md max-h-[80vh] bg-[var(--bg-channels)] border border-[var(--border-subtle)] rounded-xl shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-sm font-bold text-[var(--text-header)] flex items-center gap-2">
              <PhoneCall className="w-4 h-4 text-emerald-400" />
              <span>Ring People to {guildName}</span>
            </div>
            <div className="text-[11px] text-[var(--text-muted)] truncate">
              Target: #{channelName}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded text-[var(--text-muted)] hover:text-white hover:bg-[var(--bg-item-hover)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-3 border-b border-[var(--border-subtle)]">
          <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-md bg-[var(--bg-message-input)] border border-[var(--border-subtle)] focus-within:border-[var(--accent-cyan)]">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search people to ring..."
              autoFocus
              className="w-full bg-transparent outline-none text-xs text-[var(--text-header)] placeholder:text-[var(--text-muted)]"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
          {filtered.length === 0 ? (
            <div className="text-center text-xs text-[var(--text-muted)] py-6">
              No contacts found.
            </div>
          ) : (
            filtered.slice(0, 80).map((user) => {
              const isRinging = ringingId === user.userId;
              const isRung = Boolean(rungIds[user.userId]);
              return (
                <div
                  key={user.userId}
                  className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[var(--bg-userpanel)] border border-[var(--border-subtle)]"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {user.avatarUrl ? (
                      <img
                        src={user.avatarUrl}
                        alt={user.displayName}
                        className="w-8 h-8 rounded-full object-cover flex-shrink-0"
                      />
                    ) : (
                      <div className="w-8 h-8 rounded-full bg-[var(--discord-blurple)] text-white text-xs font-bold flex items-center justify-center flex-shrink-0">
                        {user.displayName.slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[var(--text-header)] truncate">
                        {user.displayName}
                      </div>
                      <div className="text-[10px] text-[var(--text-muted)] truncate">
                        {user.presence || 'offline'}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={isRinging}
                    onClick={async () => {
                      setRingingId(user.userId);
                      try {
                        await onRingUser(user);
                        setRungIds((prev) => ({ ...prev, [user.userId]: true }));
                      } finally {
                        setRingingId(null);
                      }
                    }}
                    className={`px-2.5 py-1 rounded text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                      isRung
                        ? 'bg-emerald-600/20 text-emerald-400 border border-emerald-500/40'
                        : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                    }`}
                  >
                    <PhoneCall className="w-3 h-3" />
                    <span>{isRinging ? 'Ringing...' : isRung ? 'Rung!' : 'Ring'}</span>
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};

export const IncomingServerRingBanner: React.FC<{
  currentUserId: string;
  onAccept: (ring: ServerRingEvent) => void;
}> = ({ currentUserId, onAccept }) => {
  const [activeRing, setActiveRing] = useState<ServerRingEvent | null>(null);

  useEffect(() => {
    let dismissTimer: number | null = null;
    const handler = (e: Event) => {
      const ring = (e as CustomEvent<ServerRingEvent>).detail;
      if (!ring || ring.fromUserId === currentUserId) return;
      if (ring.targetUserId && ring.targetUserId !== currentUserId) return;
      setActiveRing(ring);
      playRingChime();
      if (dismissTimer) window.clearTimeout(dismissTimer);
      dismissTimer = window.setTimeout(() => setActiveRing(null), 30000);
    };
    window.addEventListener('protutech:server-ring', handler);
    return () => {
      window.removeEventListener('protutech:server-ring', handler);
      if (dismissTimer) window.clearTimeout(dismissTimer);
    };
  }, [currentUserId]);

  if (!activeRing) return null;

  return (
    <div className="fixed bottom-4 right-4 z-[9999] w-80 rounded-xl bg-[#11141c] border border-emerald-500/50 shadow-2xl p-4 space-y-3 animate-fadeIn">
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center flex-shrink-0 animate-pulse">
          <PhoneCall className="w-5 h-5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-xs font-bold text-emerald-400 uppercase tracking-wider">
            Incoming Server Ring
          </div>
          <div className="text-sm font-bold text-white truncate mt-0.5">
            {activeRing.fromDisplayName}
          </div>
          <div className="text-xs text-[var(--text-muted)] flex items-center gap-1 truncate mt-0.5">
            <span>{activeRing.guildName}</span>
            <span>•</span>
            {activeRing.isVoice ? <Volume2 className="w-3 h-3" /> : <Hash className="w-3 h-3" />}
            <span className="truncate">{activeRing.channelName}</span>
          </div>
        </div>
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => {
            const target = activeRing;
            setActiveRing(null);
            onAccept(target);
          }}
          className="flex-1 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <PhoneCall className="w-3.5 h-3.5" />
          <span>Join Server</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveRing(null)}
          className="px-3 py-1.5 rounded-lg bg-rose-600/20 hover:bg-rose-600 text-rose-300 hover:text-white text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer"
        >
          <PhoneOff className="w-3.5 h-3.5" />
          <span>Decline</span>
        </button>
      </div>
    </div>
  );
};
