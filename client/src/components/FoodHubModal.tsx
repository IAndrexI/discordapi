import React, { useEffect, useState } from 'react';
import { UtensilsCrossed, Search, X, ExternalLink, Share2, Shuffle, MapPin } from 'lucide-react';
import { matrix } from '../services/matrix';

interface FoodPlace {
  id: string;
  name: string;
  address: string;
  cuisine: string;
  doordashUrl: string;
  ubereatsUrl: string;
  grubhubUrl: string;
}

const CRAVINGS = ['Pizza', 'Burgers', 'Sushi', 'Tacos', 'Wings', 'Ramen', 'Boba', 'Coffee', 'Dessert'];

export const FoodHubModal: React.FC<{
  isOpen: boolean;
  onClose: () => void;
  onShareToChat?: (text: string) => void;
}> = ({ isOpen, onClose, onShareToChat }) => {
  const [tab, setTab] = useState<'discover' | 'doordash' | 'ubereats' | 'grubhub'>('discover');
  const [query, setQuery] = useState('Pizza');
  const [location, setLocation] = useState('');
  const [items, setItems] = useState<FoodPlace[]>([]);
  const [loading, setLoading] = useState(false);
  const [embedUrl, setEmbedUrl] = useState<string>('');
  const isElectron = typeof window !== 'undefined' && Boolean(window.electronAPI?.isElectron);

  useEffect(() => {
    if (!isOpen || tab !== 'discover') return;
    let cancelled = false;
    setLoading(true);
    const base = (matrix.getCustomServerUrl() || 'http://127.0.0.1:4175').replace(/\/+$/, '');
    fetch(
      `${base}/api/food/search?q=${encodeURIComponent(query || 'restaurant')}&location=${encodeURIComponent(location)}`
    )
      .then(r => (r.ok ? r.json() : { items: [] }))
      .then((d: { items?: FoodPlace[] }) => {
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
  }, [isOpen, tab, query, location]);

  if (!isOpen) return null;

  const activeDeliveryUrl =
    embedUrl ||
    (tab === 'doordash'
      ? 'https://www.doordash.com'
      : tab === 'ubereats'
        ? 'https://www.ubereats.com'
        : 'https://www.grubhub.com');

  const handleSurpriseMe = () => {
    if (items.length === 0) {
      setQuery(CRAVINGS[Math.floor(Math.random() * CRAVINGS.length)]);
      return;
    }
    const pick = items[Math.floor(Math.random() * items.length)];
    if (onShareToChat) {
      onShareToChat(
        `🍔 **Food Recommendation:** **${pick.name}** (${pick.address || pick.cuisine})\nDoorDash: ${pick.doordashUrl}\nUber Eats: ${pick.ubereatsUrl}\nGrubhub: ${pick.grubhubUrl}`
      );
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-[9999] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[86vh] bg-[var(--bg-channels)] border border-[var(--border-subtle)] rounded-xl shadow-2xl flex flex-col overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-bold text-[var(--text-header)]">
            <UtensilsCrossed className="w-4 h-4 text-amber-400" />
            <span>Food Hub — DoorDash, Uber Eats &amp; Grubhub</span>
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
              { id: 'discover', label: 'Discover & Recommend' },
              { id: 'doordash', label: 'DoorDash' },
              { id: 'ubereats', label: 'Uber Eats' },
              { id: 'grubhub', label: 'Grubhub' },
            ] as const
          ).map(t => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setEmbedUrl('');
                setTab(t.id);
              }}
              className={`px-3 py-1 rounded-md text-xs font-bold cursor-pointer transition-colors ${
                tab === t.id
                  ? 'bg-amber-600 text-white'
                  : 'bg-[var(--bg-userpanel)] text-[var(--text-muted)] hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
          {tab === 'discover' && (
            <button
              type="button"
              onClick={handleSurpriseMe}
              className="ml-auto px-3 py-1 rounded-md bg-[var(--discord-blurple)] hover:bg-[var(--discord-blurple-hover)] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Shuffle className="w-3.5 h-3.5" />
              <span>Surprise Me</span>
            </button>
          )}
        </div>

        {tab === 'discover' ? (
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            <div className="flex flex-wrap gap-2">
              <div className="flex-1 min-w-[180px] flex items-center gap-2 px-2.5 py-1.5 rounded-md bg-[var(--bg-message-input)] border border-[var(--border-subtle)]">
                <Search className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                <input
                  type="text"
                  value={query}
                  onChange={e => setQuery(e.target.value)}
                  placeholder="Search food or restaurant..."
                  className="w-full bg-transparent outline-none text-xs text-[var(--text-header)] placeholder:text-[var(--text-muted)]"
                />
              </div>
              <div className="w-48 flex items-center gap-2 px-2.5 py-1.5 rounded-md bg-[var(--bg-message-input)] border border-[var(--border-subtle)]">
                <MapPin className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                <input
                  type="text"
                  value={location}
                  onChange={e => setLocation(e.target.value)}
                  placeholder="City or ZIP..."
                  className="w-full bg-transparent outline-none text-xs text-[var(--text-header)] placeholder:text-[var(--text-muted)]"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {CRAVINGS.map(c => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setQuery(c)}
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold cursor-pointer border ${
                    query.toLowerCase() === c.toLowerCase()
                      ? 'bg-amber-600/25 border-amber-500 text-amber-300'
                      : 'bg-[var(--bg-userpanel)] border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-white'
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              {loading ? (
                <div className="col-span-full text-center text-xs text-[var(--text-muted)] py-8">
                  Finding food spots...
                </div>
              ) : (
                items.map(place => (
                  <div
                    key={place.id}
                    className="p-3 rounded-lg bg-[var(--bg-userpanel)] border border-[var(--border-subtle)] flex flex-col justify-between gap-2.5"
                  >
                    <div>
                      <div className="text-xs font-bold text-[var(--text-header)] truncate">
                        {place.name}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                        {place.address || place.cuisine}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setEmbedUrl(place.doordashUrl);
                          setTab('doordash');
                        }}
                        className="px-2 py-1 rounded bg-[#ff3008]/20 hover:bg-[#ff3008] text-[#ff6b4a] hover:text-white text-[10px] font-bold cursor-pointer"
                      >
                        DoorDash
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEmbedUrl(place.ubereatsUrl);
                          setTab('ubereats');
                        }}
                        className="px-2 py-1 rounded bg-[#06c167]/20 hover:bg-[#06c167] text-[#34d399] hover:text-white text-[10px] font-bold cursor-pointer"
                      >
                        Uber Eats
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEmbedUrl(place.grubhubUrl);
                          setTab('grubhub');
                        }}
                        className="px-2 py-1 rounded bg-[#f63440]/20 hover:bg-[#f63440] text-[#fb7185] hover:text-white text-[10px] font-bold cursor-pointer"
                      >
                        Grubhub
                      </button>
                      {onShareToChat && (
                        <button
                          type="button"
                          onClick={() => {
                            onShareToChat(
                              `🍔 **Food Recommendation:** **${place.name}** (${place.address || place.cuisine})\nDoorDash: ${place.doordashUrl}\nUber Eats: ${place.ubereatsUrl}\nGrubhub: ${place.grubhubUrl}`
                            );
                            onClose();
                          }}
                          className="ml-auto px-2 py-1 rounded bg-[var(--discord-blurple)] text-white text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <Share2 className="w-3 h-3" />
                          <span>Recommend</span>
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        ) : (
          <div className="flex-1 flex flex-col min-h-[420px] bg-white">
            <div className="px-3 py-1.5 bg-[#12141a] text-xs text-white flex items-center justify-between">
              <span className="truncate text-[var(--text-muted)]">{activeDeliveryUrl}</span>
              <a
                href={activeDeliveryUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-sky-400 hover:underline flex items-center gap-1 text-[11px]"
              >
                <span>Open External</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
            {isElectron ? (
              React.createElement('webview', {
                key: activeDeliveryUrl,
                src: activeDeliveryUrl,
                partition: 'persist:food-apps',
                allowpopups: 'true',
                style: { width: '100%', height: '100%', border: 'none', flex: 1 },
              })
            ) : (
              <iframe
                src={activeDeliveryUrl}
                title={tab}
                className="w-full flex-1 border-none"
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
};
