import React, { useEffect, useState } from 'react';
import { Gamepad2, Search, X, ExternalLink, Play, Share2 } from 'lucide-react';
import { matrix } from '../services/matrix';

interface GameItem {
  id: string;
  name: string;
  image: string;
  price: string;
  discountPercent?: number;
  isDemo?: boolean;
  creator?: string;
  playing?: number;
  storeUrl: string;
  launchUrl: string;
  platform: 'steam' | 'roblox' | 'epic';
}

export const GameHubModal: React.FC<{
  isOpen: boolean;
  onClose: () => void;
  onShareToChat?: (text: string) => void;
}> = ({ isOpen, onClose, onShareToChat }) => {
  const [tab, setTab] = useState<'steam' | 'roblox' | 'epic' | 'demos'>('steam');
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<GameItem[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setLoading(true);
    const base = (matrix.getCustomServerUrl() || 'http://127.0.0.1:4175').replace(/\/+$/, '');
    const endpoint =
      tab === 'roblox'
        ? `${base}/api/games/roblox?q=${encodeURIComponent(query)}`
        : tab === 'epic'
          ? `${base}/api/games/epic?q=${encodeURIComponent(query)}`
          : tab === 'demos'
            ? `${base}/api/games/steam?tab=demos&q=${encodeURIComponent(query)}`
            : `${base}/api/games/steam?tab=featured&q=${encodeURIComponent(query)}`;

    fetch(endpoint)
      .then(r => (r.ok ? r.json() : { items: [] }))
      .then((d: { items?: GameItem[] }) => {
        if (!cancelled) setItems(Array.isArray(d.items) ? d.items : []);
      })
      .catch(() => {
        if (!cancelled) setItems([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, tab, query]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[9999] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[85vh] bg-[var(--bg-channels)] border border-[var(--border-subtle)] rounded-xl shadow-2xl flex flex-col overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-bold text-[var(--text-header)]">
            <Gamepad2 className="w-4 h-4 text-[var(--discord-blurple)]" />
            <span>Game Discovery Hub — Steam, Roblox, Epic &amp; Demos</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded text-[var(--text-muted)] hover:text-white hover:bg-[var(--bg-item-hover)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] flex flex-wrap items-center gap-2">
          {(
            [
              { id: 'steam', label: 'Steam' },
              { id: 'roblox', label: 'Roblox' },
              { id: 'epic', label: 'Epic Games' },
              { id: 'demos', label: 'Upcoming & Demos' },
            ] as const
          ).map(t => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-3 py-1 rounded-md text-xs font-bold cursor-pointer transition-colors ${
                tab === t.id
                  ? 'bg-[var(--discord-blurple)] text-white'
                  : 'bg-[var(--bg-userpanel)] text-[var(--text-muted)] hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
          <div className="flex-1 min-w-[180px] flex items-center gap-2 px-2.5 py-1 rounded-md bg-[var(--bg-message-input)] border border-[var(--border-subtle)]">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)]" />
            <input
              type="text"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder={`Search ${tab}...`}
              className="w-full bg-transparent outline-none text-xs text-[var(--text-header)] placeholder:text-[var(--text-muted)]"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {loading ? (
            <div className="col-span-full text-center text-xs text-[var(--text-muted)] py-10">
              Loading games...
            </div>
          ) : items.length === 0 ? (
            <div className="col-span-full text-center text-xs text-[var(--text-muted)] py-10">
              No games found. Try another search term.
            </div>
          ) : (
            items.map(g => (
              <div
                key={`${g.platform}_${g.id}`}
                className="rounded-lg bg-[var(--bg-userpanel)] border border-[var(--border-subtle)] overflow-hidden flex flex-col"
              >
                {g.image && (
                  <img
                    src={g.image}
                    alt={g.name}
                    loading="lazy"
                    className="w-full h-32 object-cover bg-black/40"
                  />
                )}
                <div className="p-2.5 flex-1 flex flex-col justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-[var(--text-header)] line-clamp-1">
                      {g.name}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] flex items-center justify-between mt-0.5">
                      <span>{g.price}</span>
                      {g.playing ? <span>{g.playing.toLocaleString()} playing</span> : null}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <a
                      href={g.launchUrl}
                      className="flex-1 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold flex items-center justify-center gap-1"
                    >
                      <Play className="w-3 h-3" />
                      <span>Launch</span>
                    </a>
                    <a
                      href={g.storeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-1.5 rounded bg-[var(--bg-channels)] hover:bg-[var(--bg-item-hover)] text-[var(--text-normal)]"
                      title="Open Store Page"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                    {onShareToChat && (
                      <button
                        type="button"
                        onClick={() => {
                          onShareToChat(`🎮 **${g.name}** (${g.price})\n${g.storeUrl}`);
                          onClose();
                        }}
                        className="p-1.5 rounded bg-[var(--discord-blurple)]/20 hover:bg-[var(--discord-blurple)] text-[var(--accent-cyan)] hover:text-white cursor-pointer"
                        title="Link Game in Chat"
                      >
                        <Share2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
