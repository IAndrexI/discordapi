import React, { useEffect, useState, useCallback, useMemo } from 'react';
import {
  Gamepad2,
  RefreshCw,
  Search,
  Link2,
  Plus,
  Trash2,
  MessageSquare,
  Check,
  X,
  Users,
} from 'lucide-react';
import { matrix } from '../services/matrix';

export type SocialPlatformId =
  | 'discord'
  | 'steam'
  | 'epic'
  | 'riot'
  | 'xbox'
  | 'playstation'
  | 'battlenet';

export interface SocialFriendEntry {
  id: string;
  platform: SocialPlatformId;
  displayName: string;
  username: string;
  avatarUrl?: string | null;
  status: 'online' | 'idle' | 'dnd' | 'offline';
  inGame: boolean;
  gameName: string;
  gameDetails: string;
  activityType: number;
}

export interface SocialPlatformState {
  enabled: boolean;
  username: string;
  accountId: string;
  region: string;
  hasApiKey: boolean;
  customFriends: Array<{ id: string; displayName: string; handle: string; platform: string }>;
}

const PLATFORM_META: Record<
  SocialPlatformId,
  { label: string; color: string; placeholder: string; needsKey?: boolean }
> = {
  discord: { label: 'Discord', color: 'bg-[#5865F2]/20 text-[#99AAB5] border-[#5865F2]/40', placeholder: 'Connected via Bridge' },
  steam: { label: 'Steam', color: 'bg-sky-500/20 text-sky-300 border-sky-500/40', placeholder: 'SteamID64 or Vanity Name', needsKey: true },
  epic: { label: 'Epic Games', color: 'bg-zinc-500/20 text-zinc-200 border-zinc-400/40', placeholder: 'Epic Display Name' },
  riot: { label: 'Riot Games', color: 'bg-rose-500/20 text-rose-300 border-rose-500/40', placeholder: 'Name#TAG (e.g. Andrex#NA1)' },
  xbox: { label: 'Xbox', color: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40', placeholder: 'Xbox Gamertag' },
  playstation: { label: 'PlayStation', color: 'bg-blue-600/20 text-blue-300 border-blue-500/40', placeholder: 'PSN Online ID' },
  battlenet: { label: 'Battle.net', color: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40', placeholder: 'BattleTag#1234' },
};

function apiBase(): string {
  const custom = (matrix.getCustomServerUrl() || '').replace(/\/+$/, '');
  if (custom) return custom;
  if (typeof window !== 'undefined' && window.location.protocol === 'file:') {
    return 'http://127.0.0.1:4175';
  }
  return '';
}

export const SocialFriendsPanel: React.FC<{
  onMessageFriend?: (friend: SocialFriendEntry) => void;
}> = ({ onMessageFriend }) => {
  const [friends, setFriends] = useState<SocialFriendEntry[]>([]);
  const [platforms, setPlatforms] = useState<Record<string, SocialPlatformState>>({});
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'all' | 'ingame' | SocialPlatformId>('all');
  const [search, setSearch] = useState('');
  const [showLinkDrawer, setShowLinkDrawer] = useState(false);

  // Link platform form state
  const [linkPlatform, setLinkPlatform] = useState<Exclude<SocialPlatformId, 'discord'>>('steam');
  const [linkUsername, setLinkUsername] = useState('');
  const [linkApiKey, setLinkApiKey] = useState('');
  const [linkRegion, setLinkRegion] = useState('na1');
  const [newFriendName, setNewFriendName] = useState('');
  const [newFriendHandle, setNewFriendHandle] = useState('');
  const [saveFeedback, setSaveFeedback] = useState<string>('');

  const loadSocialFriends = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`${apiBase()}/api/social/friends`, { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as {
        ok?: boolean;
        platforms?: Record<string, SocialPlatformState>;
        friends?: SocialFriendEntry[];
      };
      if (data.ok) {
        setFriends(Array.isArray(data.friends) ? data.friends : []);
        setPlatforms(data.platforms || {});
      }
    } catch {
      // Ignore transient errors
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSocialFriends();
    const timer = window.setInterval(() => void loadSocialFriends(), 25_000);
    return () => window.clearInterval(timer);
  }, [loadSocialFriends]);

  const handleSavePlatform = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveFeedback('');
    try {
      const res = await fetch(`${apiBase()}/api/social/platforms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          platform: linkPlatform,
          enabled: true,
          username: linkUsername,
          region: linkRegion,
          ...(linkApiKey.trim() ? { apiKey: linkApiKey.trim() } : {}),
        }),
      });
      if (res.ok) {
        setSaveFeedback(`Linked ${PLATFORM_META[linkPlatform].label}!`);
        setLinkApiKey('');
        await loadSocialFriends();
      }
    } catch {
      setSaveFeedback('Failed to save platform link.');
    }
  };

  const handleAddTrackedFriend = async () => {
    if (!newFriendName.trim()) return;
    try {
      const res = await fetch(`${apiBase()}/api/social/platforms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          platform: linkPlatform,
          addFriend: {
            displayName: newFriendName.trim(),
            handle: newFriendHandle.trim() || newFriendName.trim(),
          },
        }),
      });
      if (res.ok) {
        setNewFriendName('');
        setNewFriendHandle('');
        await loadSocialFriends();
      }
    } catch {
      // Ignore
    }
  };

  const handleRemoveTrackedFriend = async (platform: SocialPlatformId, friendId: string) => {
    try {
      await fetch(`${apiBase()}/api/social/platforms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ platform, removeFriendId: friendId }),
      });
      await loadSocialFriends();
    } catch {
      // Ignore
    }
  };

  const filteredFriends = useMemo(() => {
    const q = search.trim().toLowerCase();
    return friends.filter(f => {
      if (filter === 'ingame' && !f.inGame) return false;
      if (filter !== 'all' && filter !== 'ingame' && f.platform !== filter) return false;
      if (!q) return true;
      return (
        f.displayName.toLowerCase().includes(q) ||
        f.username.toLowerCase().includes(q) ||
        f.gameName.toLowerCase().includes(q)
      );
    });
  }, [friends, filter, search]);

  const inGameCount = useMemo(() => friends.filter(f => f.inGame).length, [friends]);

  return (
    <div className="flex flex-col h-full min-h-0 space-y-3">
      {/* Top Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 flex-1 min-w-[200px] bg-[var(--bg-message-input)] border border-[var(--border-subtle)] rounded-lg px-2.5 py-1.5">
          <Search className="w-3.5 h-3.5 text-[var(--text-muted)]" />
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search friends or games (e.g. Valorant, CS2)..."
            className="bg-transparent text-xs text-[var(--text-header)] placeholder:text-[var(--text-muted)] focus:outline-none flex-1"
          />
          {search && (
            <button type="button" onClick={() => setSearch('')} className="text-[var(--text-muted)] hover:text-white cursor-pointer">
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowLinkDrawer(prev => !prev)}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer border transition-colors ${
              showLinkDrawer
                ? 'bg-[var(--discord-blurple)] text-white border-[var(--discord-blurple)]'
                : 'bg-[var(--bg-userpanel)] text-[var(--text-header)] border-[var(--border-subtle)] hover:bg-[var(--bg-item-hover)]'
            }`}
          >
            <Link2 className="w-3.5 h-3.5" />
            <span>Link Platforms</span>
          </button>
          <button
            type="button"
            onClick={() => void loadSocialFriends()}
            title="Refresh Live Game Activity"
            className="p-1.5 rounded-lg bg-[var(--bg-userpanel)] border border-[var(--border-subtle)] hover:bg-[var(--bg-item-hover)] text-[var(--text-muted)] hover:text-white cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Platform Filter Pills */}
      <div className="flex flex-wrap gap-1">
        {(
          [
            { id: 'all', label: `All (${friends.length})` },
            { id: 'ingame', label: `In-Game (${inGameCount})` },
            { id: 'discord', label: 'Discord' },
            { id: 'steam', label: 'Steam' },
            { id: 'epic', label: 'Epic' },
            { id: 'riot', label: 'Riot' },
            { id: 'xbox', label: 'Xbox' },
            { id: 'playstation', label: 'PlayStation' },
            { id: 'battlenet', label: 'Battle.net' },
          ] as const
        ).map(tab => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilter(tab.id)}
            className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer transition-colors ${
              filter === tab.id
                ? 'bg-[var(--discord-blurple)] text-white'
                : 'bg-[var(--bg-userpanel)] text-[var(--text-muted)] hover:text-[var(--text-header)] hover:bg-[var(--bg-item-hover)]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Link Platforms & Track Friends Drawer */}
      {showLinkDrawer && (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-userpanel)] p-3 space-y-3">
          <div className="flex flex-wrap items-center gap-2 pb-2 border-b border-[var(--border-subtle)]">
            <button
              type="button"
              onClick={() => {
                void fetch(`${apiBase()}/api/social/import-discord-connections`, { method: 'POST' })
                  .then(r => r.json())
                  .then((d: { ok?: boolean; imported?: number }) => {
                    if (d.ok) {
                      setSaveFeedback(`Imported ${d.imported || 0} accounts from Discord Connections!`);
                      void loadSocialFriends();
                    }
                  });
              }}
              className="px-2.5 py-1 rounded-lg bg-[#5865F2] hover:bg-[#4752C4] text-white text-[11px] font-semibold cursor-pointer"
            >
              1-Click Import from Discord
            </button>
            <button
              type="button"
              onClick={() => {
                void fetch(`${apiBase()}/api/social/auto-detect`)
                  .then(r => r.json())
                  .then((d: { ok?: boolean; detected?: { steam?: { accountId: string; username: string } | null } }) => {
                    if (d.ok && d.detected?.steam) {
                      setLinkPlatform('steam');
                      setLinkUsername(d.detected.steam.accountId || d.detected.steam.username);
                      setSaveFeedback(`Auto-detected Steam: ${d.detected.steam.username}`);
                    } else {
                      setSaveFeedback('Checked local Steam/Epic/Riot configs.');
                    }
                  });
              }}
              className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold cursor-pointer"
            >
              Auto-Detect Local PC Accounts
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(['steam', 'epic', 'riot', 'xbox', 'playstation', 'battlenet'] as const).map(p => {
              const linked = platforms[p]?.enabled;
              return (
                <button
                  key={p}
                  type="button"
                  onClick={() => {
                    setLinkPlatform(p);
                    setLinkUsername(platforms[p]?.username || '');
                    setLinkRegion(platforms[p]?.region || (p === 'riot' ? 'na1' : ''));
                    setSaveFeedback('');
                  }}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1 cursor-pointer border ${
                    linkPlatform === p
                      ? 'bg-[var(--discord-blurple)] text-white border-[var(--discord-blurple)]'
                      : 'bg-[var(--bg-channels)] text-[var(--text-normal)] border-[var(--border-subtle)]'
                  }`}
                >
                  <span>{PLATFORM_META[p].label}</span>
                  {linked && <Check className="w-3 h-3 text-emerald-300" />}
                </button>
              );
            })}
          </div>

          <form onSubmit={e => void handleSavePlatform(e)} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <input
              type="text"
              value={linkUsername}
              onChange={e => setLinkUsername(e.target.value)}
              placeholder={PLATFORM_META[linkPlatform].placeholder}
              className="bg-[var(--bg-message-input)] border border-[var(--border-subtle)] rounded-lg px-2.5 py-1.5 text-xs text-[var(--text-header)] focus:outline-none focus:border-[var(--discord-blurple)]"
            />
            {linkPlatform === 'steam' || linkPlatform === 'riot' ? (
              <input
                type="password"
                value={linkApiKey}
                onChange={e => setLinkApiKey(e.target.value)}
                placeholder={
                  platforms[linkPlatform]?.hasApiKey
                    ? 'API Key saved (leave blank to keep)'
                    : linkPlatform === 'steam'
                      ? 'Steam Web API Key (for live friends)'
                      : 'Riot API Key (optional)'
                }
                className="bg-[var(--bg-message-input)] border border-[var(--border-subtle)] rounded-lg px-2.5 py-1.5 text-xs text-[var(--text-header)] focus:outline-none focus:border-[var(--discord-blurple)]"
              />
            ) : (
              <div className="text-[11px] text-[var(--text-muted)] flex items-center px-2">
                Cross-matches live Discord game activity
              </div>
            )}
            <button
              type="submit"
              className="px-3 py-1.5 rounded-lg bg-[var(--discord-blurple)] hover:bg-[var(--discord-blurple-hover)] text-white text-xs font-semibold cursor-pointer"
            >
              Save {PLATFORM_META[linkPlatform].label} Link
            </button>
          </form>

          {saveFeedback && <div className="text-[11px] text-emerald-400 font-semibold">{saveFeedback}</div>}

          {/* Add Tracked Friend on Selected Platform */}
          <div className="pt-2 border-t border-[var(--border-subtle)] flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={newFriendName}
              onChange={e => setNewFriendName(e.target.value)}
              placeholder={`Add ${PLATFORM_META[linkPlatform].label} friend name...`}
              className="flex-1 min-w-[140px] bg-[var(--bg-message-input)] border border-[var(--border-subtle)] rounded-lg px-2.5 py-1.5 text-xs text-[var(--text-header)] focus:outline-none"
            />
            <input
              type="text"
              value={newFriendHandle}
              onChange={e => setNewFriendHandle(e.target.value)}
              placeholder="Handle / Discord match (optional)"
              className="flex-1 min-w-[140px] bg-[var(--bg-message-input)] border border-[var(--border-subtle)] rounded-lg px-2.5 py-1.5 text-xs text-[var(--text-header)] focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void handleAddTrackedFriend()}
              className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Track Friend</span>
            </button>
          </div>
        </div>
      )}

      {/* Friends List */}
      <div className="flex-1 min-h-0 overflow-y-auto space-y-1.5 pr-1">
        {filteredFriends.length === 0 ? (
          <div className="py-10 text-center text-xs text-[var(--text-muted)] space-y-1.5">
            <Users className="w-7 h-7 mx-auto opacity-50" />
            <div>{loading ? 'Loading social friends & live game activity...' : 'No matching friends found.'}</div>
          </div>
        ) : (
          filteredFriends.map(f => {
            const meta = PLATFORM_META[f.platform] || PLATFORM_META.discord;
            const statusColor =
              f.status === 'online'
                ? 'bg-[var(--status-online)]'
                : f.status === 'idle'
                  ? 'bg-[var(--status-idle)]'
                  : f.status === 'dnd'
                    ? 'bg-[var(--status-dnd)]'
                    : 'bg-[var(--status-offline)]';

            return (
              <div
                key={f.id}
                className="flex items-center justify-between gap-2.5 px-3 py-2 rounded-xl bg-[var(--bg-userpanel)] border border-[var(--border-subtle)] hover:border-[var(--discord-blurple)]/50 transition-colors"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="relative flex-shrink-0">
                    {f.avatarUrl ? (
                      <img src={f.avatarUrl} alt={f.displayName} className="w-9 h-9 rounded-full object-cover" />
                    ) : (
                      <div className="w-9 h-9 rounded-full bg-[var(--discord-blurple)] flex items-center justify-center text-white text-xs font-bold">
                        {f.displayName.slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <span
                      className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-[var(--bg-userpanel)] ${statusColor}`}
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-xs font-bold text-[var(--text-header)] truncate">
                        {f.displayName}
                      </span>
                      <span className={`px-1.5 py-0.2 rounded border text-[9px] font-bold uppercase ${meta.color}`}>
                        {meta.label}
                      </span>
                    </div>
                    {f.inGame ? (
                      <div className="flex items-center gap-1 text-[11px] text-emerald-400 font-semibold truncate">
                        <Gamepad2 className="w-3 h-3 flex-shrink-0" />
                        <span className="truncate">
                          Playing {f.gameName}
                          {f.gameDetails ? ` — ${f.gameDetails}` : ''}
                        </span>
                      </div>
                    ) : (
                      <div className="text-[11px] text-[var(--text-muted)] truncate capitalize">
                        {f.status === 'dnd' ? 'Do Not Disturb' : f.status}
                        {f.username ? ` • ${f.username}` : ''}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1 flex-shrink-0">
                  {onMessageFriend && f.platform === 'discord' && (
                    <button
                      type="button"
                      onClick={() => onMessageFriend(f)}
                      title="Message"
                      className="p-1.5 rounded-lg hover:bg-[var(--bg-item-hover)] text-[var(--text-muted)] hover:text-white cursor-pointer"
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {f.platform !== 'discord' && !f.id.startsWith('steam:') && (
                    <button
                      type="button"
                      onClick={() => void handleRemoveTrackedFriend(f.platform, f.id)}
                      title="Remove Tracked Friend"
                      className="p-1.5 rounded-lg hover:bg-rose-500/20 text-[var(--text-muted)] hover:text-rose-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
