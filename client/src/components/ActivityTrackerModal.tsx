import React, { useEffect, useState } from 'react';
import { X, Award, PhoneCall, MonitorPlay, Gamepad2, MessageSquare, Clock, Flame, Share2 } from 'lucide-react';
import { activityTracker, type ActivityStats } from '../services/activityTracker';

interface ActivityTrackerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onShareToChat?: (text: string) => void;
}

function formatDuration(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m ${sec % 60}s`;
}

export const ActivityTrackerModal: React.FC<ActivityTrackerModalProps> = ({
  isOpen,
  onClose,
  onShareToChat,
}) => {
  const [stats, setStats] = useState<ActivityStats>(() => activityTracker.getStats());

  useEffect(() => {
    if (!isOpen) return;
    setStats(activityTracker.getStats());
    return activityTracker.subscribe(setStats);
  }, [isOpen]);

  if (!isOpen) return null;

  const badges = activityTracker.getBadges();
  const unlockedCount = badges.filter((b) => b.unlocked).length;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4 backdrop-blur-sm"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="w-full max-w-2xl max-h-[85vh] bg-[var(--bg-channels)] border border-[var(--border-subtle)] rounded-xl shadow-2xl flex flex-col overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between bg-[var(--bg-userpanel)]">
          <div className="flex items-center gap-2.5">
            <Award className="w-5 h-5 text-amber-400" />
            <div>
              <h2 className="text-sm font-bold text-[var(--text-header)]">Activity Tracker &amp; Badges</h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                {unlockedCount}/{badges.length} Badges Unlocked • {stats.streakDays}-Day Streak
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {onShareToChat && (
              <button
                type="button"
                onClick={() => {
                  onShareToChat(
                    `🏆 **Activity Stats**: 📞 Call Time: \`${formatDuration(stats.callTimeSeconds)}\` • 📺 Stream Time: \`${formatDuration(stats.streamTimeSeconds)}\` • 🎮 Game Time: \`${formatDuration(stats.gameTimeSeconds)}\` • 🏅 Badges: \`${unlockedCount}/${badges.length}\``
                  );
                  onClose();
                }}
                className="px-2.5 py-1 rounded bg-[#5865f2] hover:bg-[#4752c4] text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
              >
                <Share2 className="w-3.5 h-3.5" />
                <span>Share</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded hover:bg-white/10 text-[var(--text-muted)] hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div className="p-3 rounded-lg bg-[var(--bg-chat)] border border-[var(--border-subtle)]">
              <div className="flex items-center gap-1.5 text-[11px] text-emerald-400 font-semibold">
                <PhoneCall className="w-3.5 h-3.5" /> Call Time
              </div>
              <div className="text-lg font-bold text-[var(--text-header)] mt-1">
                {formatDuration(stats.callTimeSeconds)}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-[var(--bg-chat)] border border-[var(--border-subtle)]">
              <div className="flex items-center gap-1.5 text-[11px] text-rose-400 font-semibold">
                <MonitorPlay className="w-3.5 h-3.5" /> Stream Time
              </div>
              <div className="text-lg font-bold text-[var(--text-header)] mt-1">
                {formatDuration(stats.streamTimeSeconds)}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-[var(--bg-chat)] border border-[var(--border-subtle)]">
              <div className="flex items-center gap-1.5 text-[11px] text-indigo-400 font-semibold">
                <Gamepad2 className="w-3.5 h-3.5" /> Game Time
              </div>
              <div className="text-lg font-bold text-[var(--text-header)] mt-1">
                {formatDuration(stats.gameTimeSeconds)}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-[var(--bg-chat)] border border-[var(--border-subtle)]">
              <div className="flex items-center gap-1.5 text-[11px] text-sky-400 font-semibold">
                <MessageSquare className="w-3.5 h-3.5" /> Messages Sent
              </div>
              <div className="text-lg font-bold text-[var(--text-header)] mt-1">{stats.messagesSent}</div>
            </div>
            <div className="p-3 rounded-lg bg-[var(--bg-chat)] border border-[var(--border-subtle)]">
              <div className="flex items-center gap-1.5 text-[11px] text-amber-400 font-semibold">
                <Flame className="w-3.5 h-3.5" /> Daily Streak
              </div>
              <div className="text-lg font-bold text-[var(--text-header)] mt-1">{stats.streakDays} Days</div>
            </div>
            <div className="p-3 rounded-lg bg-[var(--bg-chat)] border border-[var(--border-subtle)]">
              <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)] font-semibold">
                <Clock className="w-3.5 h-3.5" /> App Uptime
              </div>
              <div className="text-lg font-bold text-[var(--text-header)] mt-1">
                {formatDuration(stats.appUptimeSeconds)}
              </div>
            </div>
          </div>

          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--text-muted)] mb-2.5">
              Game Streaks &amp; Last Activity
            </h3>
            {(() => {
              const games = activityTracker.getRecentGames();
              if (games.length === 0) {
                return (
                  <div className="p-3 rounded-lg bg-[var(--bg-chat)] border border-[var(--border-subtle)] text-xs text-[var(--text-muted)]">
                    No tracked games yet. Play a built-in game or launch a tracked game to start a multi-day streak!
                  </div>
                );
              }
              return (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {games.slice(0, 6).map((g) => (
                    <div
                      key={g.name}
                      className="p-3 rounded-lg bg-[var(--bg-chat)] border border-[var(--border-subtle)] flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-[var(--text-header)] truncate">{g.name}</div>
                        <div className="text-[10px] text-[var(--text-muted)] mt-0.5">
                          Last active: {new Date(g.lastPlayedAt).toLocaleString()}
                        </div>
                      </div>
                      <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 text-[10px] font-bold flex-shrink-0">
                        🔥 {g.streakDays}d streak
                      </span>
                    </div>
                  ))}
                </div>
              );
            })()}
          </div>

          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--text-muted)] mb-2.5">
              Discord-Style Badges
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {badges.map((b) => (
                <div
                  key={b.id}
                  className={`p-3 rounded-lg border transition-colors ${
                    b.unlocked
                      ? 'bg-[#5865f2]/15 border-[#5865f2]/40'
                      : 'bg-[var(--bg-chat)] border-[var(--border-subtle)] opacity-75'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-semibold text-xs text-[var(--text-header)] flex items-center gap-1.5">
                      <Award className={`w-4 h-4 ${b.unlocked ? 'text-amber-400' : 'text-[var(--text-muted)]'}`} />
                      <span>{b.name}</span>
                    </div>
                    <span className="text-[10px] px-1.5 py-0.2 rounded bg-white/10 text-[var(--text-normal)] font-semibold">
                      {b.tier}
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--text-muted)] mt-1">{b.description}</p>
                  <div className="mt-2 h-1.5 rounded-full bg-black/30 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${b.unlocked ? 'bg-emerald-500' : 'bg-[#5865f2]'}`}
                      style={{ width: `${b.progressPct}%` }}
                    />
                  </div>
                  <div className="text-[10px] text-[var(--text-muted)] mt-1 text-right">{b.progressText}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
