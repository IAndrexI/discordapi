import React, { useEffect, useMemo, useState } from 'react';
import { X, Lightbulb, Search, ThumbsUp, AlertTriangle, CheckCircle2, Trash2, Sparkles } from 'lucide-react';
import { activityTracker } from '../services/activityTracker';

interface SuggestionItem {
  id: string;
  title: string;
  description: string;
  category: string;
  author: string;
  status: string;
  votes: string[];
  createdAt: number;
}

interface SuggestionsModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUserName?: string;
}

const CATEGORIES = ['All', 'Feature', 'Discord Parity', 'Voice & Video', 'UI/UX', 'Bots & API', 'Games'];
const TRENDING_SEARCHES = [
  '1:1 Discord Embeds',
  'Low Latency Voice',
  'Screen Share 1080p',
  'Minecraft Live Chat',
  'Custom API Bots',
  'Server Events',
];

export const SuggestionsModal: React.FC<SuggestionsModalProps> = ({
  isOpen,
  onClose,
  currentUserName = 'andrex',
}) => {
  const [suggestions, setSuggestions] = useState<SuggestionItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [showAutocomplete, setShowAutocomplete] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState('All');

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('Feature');
  const [submitting, setSubmitting] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);

  const loadSuggestions = async () => {
    try {
      const res = await fetch('/api/suggestions');
      if (res.ok) {
        const data = await res.json();
        setSuggestions(Array.isArray(data.suggestions) ? data.suggestions : []);
      }
    } catch {
      // Ignore
    }
  };

  useEffect(() => {
    if (isOpen) void loadSuggestions();
  }, [isOpen]);

  const autocompleteMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const fromSuggestions = suggestions
      .filter((s) => !q || s.title.toLowerCase().includes(q) || s.category.toLowerCase().includes(q))
      .slice(0, 5)
      .map((s) => ({ label: s.title, sub: `${s.category} • ${s.votes?.length || 0} votes` }));
    const fromTrending = TRENDING_SEARCHES.filter((t) => !q || t.toLowerCase().includes(q))
      .slice(0, 4)
      .map((t) => ({ label: t, sub: 'Trending suggestion' }));
    return [...fromSuggestions, ...fromTrending].slice(0, 7);
  }, [searchQuery, suggestions]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return suggestions.filter((s) => {
      if (selectedCategory !== 'All' && s.category !== selectedCategory) return false;
      if (!q) return true;
      return (
        s.title.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.category.toLowerCase().includes(q)
      );
    });
  }, [suggestions, searchQuery, selectedCategory]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorBanner(null);
    setSuccessBanner(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/suggestions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, description, category, author: currentUserName }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorBanner(data.error || 'Suggestion rejected: invalid or troll submission.');
        return;
      }
      if (data.suggestion) {
        setSuggestions((prev) => [data.suggestion, ...prev]);
        activityTracker.recordSuggestionAccepted();
      }
      setTitle('');
      setDescription('');
      setSuccessBanner('Suggestion accepted and added to the inbox!');
    } catch {
      setErrorBanner('Could not reach suggestions server.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVote = async (id: string) => {
    const res = await fetch(`/api/suggestions/${encodeURIComponent(id)}/vote`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ voter: currentUserName }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.suggestion) {
        setSuggestions((prev) => prev.map((s) => (s.id === id ? data.suggestion : s)));
      }
    }
  };

  const handleDelete = async (id: string) => {
    const res = await fetch(`/api/suggestions/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (res.ok) {
      setSuggestions((prev) => prev.filter((s) => s.id !== id));
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4 backdrop-blur-sm"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="w-full max-w-3xl max-h-[88vh] bg-[var(--bg-channels)] border border-[var(--border-subtle)] rounded-xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between bg-[var(--bg-userpanel)]">
          <div className="flex items-center gap-2.5">
            <Lightbulb className="w-5 h-5 text-yellow-400" />
            <div>
              <h2 className="text-sm font-bold text-[var(--text-header)]">Suggestions Inbox (Anti-Troll Protected)</h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                Only valid, constructive suggestions are accepted • Troll/spam requests are automatically rejected
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded hover:bg-white/10 text-[var(--text-muted)] hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Roblox-like Live Search with Autocomplete */}
          <div className="relative">
            <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[var(--bg-message-input)] border border-[var(--border-subtle)] focus-within:border-[#5865f2]">
              <Search className="w-4 h-4 text-[var(--text-muted)]" />
              <input
                type="text"
                value={searchQuery}
                onFocus={() => setShowAutocomplete(true)}
                onBlur={() => setTimeout(() => setShowAutocomplete(false), 180)}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setShowAutocomplete(true);
                }}
                placeholder="Search suggestions, features, or trending ideas..."
                className="flex-1 bg-transparent outline-none text-xs text-[var(--text-header)] placeholder:text-[var(--text-muted)]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="text-[var(--text-muted)] hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            {showAutocomplete && autocompleteMatches.length > 0 && (
              <div className="absolute left-0 right-0 top-full mt-1 rounded-lg bg-[var(--bg-popout)] border border-[var(--border-subtle)] shadow-2xl z-30 overflow-hidden">
                {autocompleteMatches.map((item, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onMouseDown={() => {
                      setSearchQuery(item.label);
                      setShowAutocomplete(false);
                    }}
                    className="w-full px-3 py-2 flex items-center justify-between text-left hover:bg-[#5865f2]/20 text-xs cursor-pointer"
                  >
                    <span className="flex items-center gap-2 text-[var(--text-header)] font-medium">
                      <Sparkles className="w-3.5 h-3.5 text-[#5865f2]" />
                      {item.label}
                    </span>
                    <span className="text-[10px] text-[var(--text-muted)]">{item.sub}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Category Chips */}
          <div className="flex flex-wrap gap-1.5">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`px-2.5 py-1 rounded-full text-[11px] font-semibold cursor-pointer transition-colors ${
                  selectedCategory === cat
                    ? 'bg-[#5865f2] text-white'
                    : 'bg-[var(--bg-chat)] text-[var(--text-muted)] hover:text-white'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          {/* Submit Form */}
          <form onSubmit={handleSubmit} className="p-4 rounded-xl bg-[var(--bg-chat)] border border-[var(--border-subtle)] space-y-3">
            <div className="text-xs font-bold text-[var(--text-header)]">Submit a New Suggestion</div>
            {errorBanner && (
              <div className="p-2.5 rounded-lg bg-rose-500/15 border border-rose-500/40 text-rose-300 text-xs flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                <span>{errorBanner}</span>
              </div>
            )}
            {successBanner && (
              <div className="p-2.5 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-xs flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
                <span>{successBanner}</span>
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Clear suggestion title..."
                className="sm:col-span-2 px-3 py-2 rounded-md bg-[var(--bg-message-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-header)] outline-none focus:border-[#5865f2]"
              />
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="px-3 py-2 rounded-md bg-[var(--bg-message-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-header)] outline-none"
              >
                {CATEGORIES.filter((c) => c !== 'All').map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={2}
              placeholder="Explain what you want and why it helps (min 12 chars, no troll/spam)..."
              className="w-full px-3 py-2 rounded-md bg-[var(--bg-message-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-header)] outline-none focus:border-[#5865f2]"
            />
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-1.5 rounded-md bg-[#5865f2] hover:bg-[#4752c4] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {submitting ? 'Checking...' : 'Submit Suggestion'}
              </button>
            </div>
          </form>

          {/* Legit Suggestions List */}
          <div className="space-y-2">
            {filtered.length === 0 ? (
              <div className="text-center py-8 text-xs text-[var(--text-muted)]">
                No suggestions match your filter yet. Be the first to submit a valid idea!
              </div>
            ) : (
              filtered.map((s) => {
                const voted = s.votes?.includes(currentUserName);
                return (
                  <div
                    key={s.id}
                    className="p-3.5 rounded-lg bg-[var(--bg-chat)] border border-[var(--border-subtle)] flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-bold text-[var(--text-header)]">{s.title}</span>
                        <span className="text-[10px] px-1.5 py-0.2 rounded bg-[#5865f2]/20 text-[#9aa4ff] font-semibold">
                          {s.category}
                        </span>
                        <span className="text-[10px] px-1.5 py-0.2 rounded bg-emerald-500/15 text-emerald-400 font-semibold">
                          {s.status}
                        </span>
                      </div>
                      <p className="text-xs text-[var(--text-normal)] mt-1">{s.description}</p>
                      <div className="text-[10px] text-[var(--text-muted)] mt-1.5">
                        by @{s.author} • {new Date(s.createdAt).toLocaleDateString()}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 flex-shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleVote(s.id)}
                        className={`px-2.5 py-1.5 rounded-md text-xs font-bold flex items-center gap-1 cursor-pointer ${
                          voted
                            ? 'bg-[#5865f2] text-white'
                            : 'bg-[var(--bg-userpanel)] text-[var(--text-normal)] hover:bg-white/10'
                        }`}
                      >
                        <ThumbsUp className="w-3.5 h-3.5" />
                        <span>{s.votes?.length || 0}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(s.id)}
                        title="Delete"
                        className="p-1.5 rounded hover:bg-rose-500/20 text-[var(--text-muted)] hover:text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
