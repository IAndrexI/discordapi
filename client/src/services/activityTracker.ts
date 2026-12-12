export interface GameStreakEntry {
  name: string;
  totalSeconds: number;
  lastPlayedAt: number;
  streakDays: number;
  lastPlayedDate: string;
}

export interface ActivityStats {
  callTimeSeconds: number;
  streamTimeSeconds: number;
  gameTimeSeconds: number;
  messagesSent: number;
  appUptimeSeconds: number;
  botsCreated: number;
  suggestionsAccepted: number;
  lastActiveDate: string;
  streakDays: number;
  lastActivityLabel?: string;
  lastActivityAt?: number;
  gameHistory?: Record<string, GameStreakEntry>;
}

export interface ActivityBadge {
  id: string;
  name: string;
  description: string;
  tier: 'Bronze' | 'Silver' | 'Gold' | 'Diamond';
  unlocked: boolean;
  progressText: string;
  progressPct: number;
}

const STORAGE_KEY = 'protutech_activity_stats_v1';

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function loadStats(): ActivityStats {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        callTimeSeconds: Number(parsed.callTimeSeconds || 0),
        streamTimeSeconds: Number(parsed.streamTimeSeconds || 0),
        gameTimeSeconds: Number(parsed.gameTimeSeconds || 0),
        messagesSent: Number(parsed.messagesSent || 0),
        appUptimeSeconds: Number(parsed.appUptimeSeconds || 0),
        botsCreated: Number(parsed.botsCreated || 0),
        suggestionsAccepted: Number(parsed.suggestionsAccepted || 0),
        lastActiveDate: String(parsed.lastActiveDate || todayKey()),
        streakDays: Math.max(1, Number(parsed.streakDays || 1)),
        lastActivityLabel: parsed.lastActivityLabel ? String(parsed.lastActivityLabel) : undefined,
        lastActivityAt: typeof parsed.lastActivityAt === 'number' ? parsed.lastActivityAt : undefined,
        gameHistory: parsed.gameHistory && typeof parsed.gameHistory === 'object' ? parsed.gameHistory : {},
      };
    }
  } catch {
    // Ignore
  }
  return {
    callTimeSeconds: 0,
    streamTimeSeconds: 0,
    gameTimeSeconds: 0,
    messagesSent: 0,
    appUptimeSeconds: 0,
    botsCreated: 0,
    suggestionsAccepted: 0,
    lastActiveDate: todayKey(),
    streakDays: 1,
  };
}

class ActivityTrackerService {
  private stats: ActivityStats = loadStats();
  private listeners = new Set<(stats: ActivityStats) => void>();

  constructor() {
    this.checkDailyStreak();
  }

  private checkDailyStreak() {
    const today = todayKey();
    if (this.stats.lastActiveDate !== today) {
      const prev = new Date(this.stats.lastActiveDate);
      const now = new Date(today);
      const diffDays = Math.round((now.getTime() - prev.getTime()) / 86400000);
      this.stats.streakDays = diffDays === 1 ? this.stats.streakDays + 1 : 1;
      this.stats.lastActiveDate = today;
      this.save();
    }
  }

  private save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.stats));
    } catch {
      // Ignore
    }
    this.listeners.forEach((cb) => cb({ ...this.stats }));
  }

  public getStats(): ActivityStats {
    return { ...this.stats };
  }

  public subscribe(cb: (stats: ActivityStats) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  public tick(deltas: { inCall?: boolean; isStreaming?: boolean; inGame?: boolean; seconds?: number }) {
    const sec = deltas.seconds || 5;
    this.stats.appUptimeSeconds += sec;
    if (deltas.inCall) this.stats.callTimeSeconds += sec;
    if (deltas.isStreaming) this.stats.streamTimeSeconds += sec;
    if (deltas.inGame) this.stats.gameTimeSeconds += sec;
    this.save();
  }

  public recordMessage() {
    this.stats.messagesSent += 1;
    this.save();
  }

  public recordBotCreated() {
    this.stats.botsCreated += 1;
    this.save();
  }

  public recordSuggestionAccepted() {
    this.stats.suggestionsAccepted += 1;
    this.save();
  }

  public recordGameSession(gameName: string, deltaSeconds = 5) {
    const clean = String(gameName || '').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    const today = todayKey();
    if (!this.stats.gameHistory) this.stats.gameHistory = {};
    const existing = this.stats.gameHistory[key];
    let streak = existing?.streakDays || 1;
    if (existing && existing.lastPlayedDate && existing.lastPlayedDate !== today) {
      const prev = new Date(existing.lastPlayedDate);
      const now = new Date(today);
      const diff = Math.round((now.getTime() - prev.getTime()) / 86400000);
      streak = diff === 1 ? streak + 1 : 1;
    }
    const nowMs = Date.now();
    this.stats.gameHistory[key] = {
      name: clean,
      totalSeconds: (existing?.totalSeconds || 0) + deltaSeconds,
      lastPlayedAt: nowMs,
      streakDays: streak,
      lastPlayedDate: today,
    };
    this.stats.lastActivityLabel = `Playing ${clean}`;
    this.stats.lastActivityAt = nowMs;
    this.save();
  }

  public getRecentGames(): GameStreakEntry[] {
    const map = this.stats.gameHistory || {};
    return Object.values(map).sort((a, b) => b.lastPlayedAt - a.lastPlayedAt);
  }

  public getBadges(): ActivityBadge[] {
    const s = this.stats;
    const mk = (
      id: string,
      name: string,
      description: string,
      tier: ActivityBadge['tier'],
      current: number,
      target: number,
      unit = ''
    ): ActivityBadge => ({
      id,
      name,
      description,
      tier,
      unlocked: current >= target,
      progressText: `${Math.min(current, target)}${unit} / ${target}${unit}`,
      progressPct: Math.min(100, Math.round((current / target) * 100)),
    });

    return [
      mk('voice_1', 'Voice Regular', 'Spend 10 minutes in voice calls', 'Bronze', Math.floor(s.callTimeSeconds / 60), 10, 'm'),
      mk('voice_2', 'Squad Leader', 'Spend 2 hours in voice calls', 'Gold', Math.floor(s.callTimeSeconds / 60), 120, 'm'),
      mk('stream_1', 'Live Broadcaster', 'Share your screen for 15 minutes', 'Silver', Math.floor(s.streamTimeSeconds / 60), 15, 'm'),
      mk('stream_2', 'Studio Streamer', 'Share your screen for 2 hours', 'Diamond', Math.floor(s.streamTimeSeconds / 60), 120, 'm'),
      mk('game_1', 'Arcade Player', 'Play built-in or tracked games for 15 minutes', 'Bronze', Math.floor(s.gameTimeSeconds / 60), 15, 'm'),
      mk('chat_1', 'Chatterbox', 'Send 50 messages', 'Bronze', s.messagesSent, 50),
      mk('chat_2', 'Community Pillar', 'Send 500 messages', 'Gold', s.messagesSent, 500),
      mk('bot_1', 'API Architect', 'Create a custom API bot', 'Silver', s.botsCreated, 1),
      mk('sug_1', 'Idea Contributor', 'Submit a valid suggestion', 'Bronze', s.suggestionsAccepted, 1),
      mk('streak_1', 'Dedicated Member', 'Maintain a 3-day activity streak', 'Gold', s.streakDays, 3, 'd'),
    ];
  }
}

export const activityTracker = new ActivityTrackerService();
