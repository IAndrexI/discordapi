import React, { useEffect, useState } from 'react';
import { X, Calendar, MapPin, Users, Plus, Check, Share2, Trash2 } from 'lucide-react';

interface ServerEvent {
  id: string;
  guildId: string;
  title: string;
  description: string;
  startTime: number;
  location: string;
  interestedUsers: string[];
  interestedCount: number;
  source: 'discord' | 'local';
}

interface ServerEventsModalProps {
  isOpen: boolean;
  onClose: () => void;
  guildId?: string | null;
  guildName?: string;
  currentUserName?: string;
  onShareToChat?: (text: string) => void;
}

export const ServerEventsModal: React.FC<ServerEventsModalProps> = ({
  isOpen,
  onClose,
  guildId,
  guildName = 'Server',
  currentUserName = 'andrex',
  onShareToChat,
}) => {
  const [events, setEvents] = useState<ServerEvent[]>([]);
  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [location, setLocation] = useState('Voice Lounge');
  const [dateTime, setDateTime] = useState('');

  const loadEvents = async () => {
    try {
      const res = await fetch(`/api/discord/events?guildId=${encodeURIComponent(guildId || 'global')}`);
      if (res.ok) {
        const data = await res.json();
        setEvents(Array.isArray(data.events) ? data.events : []);
      }
    } catch {
      // Ignore
    }
  };

  useEffect(() => {
    if (isOpen) void loadEvents();
  }, [isOpen, guildId]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const startTime = dateTime ? Date.parse(dateTime) : Date.now() + 3600000;
    const res = await fetch('/api/discord/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        guildId: guildId || 'global',
        title: title.trim(),
        description: description.trim(),
        location: location.trim() || 'Voice Lounge',
        startTime,
        creator: currentUserName,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.event) setEvents((prev) => [data.event, ...prev]);
      setTitle('');
      setDescription('');
      setShowCreate(false);
    }
  };

  const handleRsvp = async (id: string) => {
    const res = await fetch(`/api/discord/events/${encodeURIComponent(id)}/rsvp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user: currentUserName }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.event) {
        setEvents((prev) => prev.map((ev) => (ev.id === id ? data.event : ev)));
      }
    }
  };

  const handleDelete = async (id: string) => {
    const res = await fetch(`/api/discord/events/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (res.ok) setEvents((prev) => prev.filter((ev) => ev.id !== id));
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4 backdrop-blur-sm"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="w-full max-w-2xl max-h-[85vh] bg-[var(--bg-channels)] border border-[var(--border-subtle)] rounded-xl shadow-2xl flex flex-col overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between bg-[var(--bg-userpanel)]">
          <div className="flex items-center gap-2.5">
            <Calendar className="w-5 h-5 text-[#5865f2]" />
            <div>
              <h2 className="text-sm font-bold text-[var(--text-header)]">{guildName} — Events</h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                {events.length} Scheduled Events (Discord + Local)
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowCreate((v) => !v)}
              className="px-3 py-1 rounded bg-[#5865f2] hover:bg-[#4752c4] text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Create Event</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded hover:bg-white/10 text-[var(--text-muted)] hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-3">
          {showCreate && (
            <form onSubmit={handleCreate} className="p-4 rounded-xl bg-[var(--bg-chat)] border border-[#5865f2]/40 space-y-3">
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Event Title (e.g. Friday Game Night)"
                className="w-full px-3 py-2 rounded-md bg-[var(--bg-message-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-header)] outline-none"
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="Location or Voice Channel"
                  className="px-3 py-2 rounded-md bg-[var(--bg-message-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-header)] outline-none"
                />
                <input
                  type="datetime-local"
                  value={dateTime}
                  onChange={(e) => setDateTime(e.target.value)}
                  className="px-3 py-2 rounded-md bg-[var(--bg-message-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-header)] outline-none"
                />
              </div>
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={2}
                placeholder="Event description..."
                className="w-full px-3 py-2 rounded-md bg-[var(--bg-message-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-header)] outline-none"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="px-3 py-1.5 rounded text-xs text-[var(--text-muted)] hover:text-white cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded bg-[#5865f2] hover:bg-[#4752c4] text-white text-xs font-semibold cursor-pointer"
                >
                  Publish Event
                </button>
              </div>
            </form>
          )}

          {events.length === 0 ? (
            <div className="text-center py-10 text-xs text-[var(--text-muted)]">
              No upcoming events in {guildName}. Click &ldquo;Create Event&rdquo; to schedule one!
            </div>
          ) : (
            events.map((ev) => {
              const interested = ev.interestedUsers?.includes(currentUserName);
              return (
                <div
                  key={ev.id}
                  className="p-4 rounded-xl bg-[var(--bg-chat)] border border-[var(--border-subtle)] space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-[#9aa4ff]">
                        {new Date(ev.startTime).toLocaleString()}
                      </div>
                      <h3 className="text-sm font-bold text-[var(--text-header)] mt-0.5">{ev.title}</h3>
                    </div>
                    <span className="text-[10px] px-2 py-0.5 rounded bg-white/10 text-[var(--text-muted)] uppercase font-semibold">
                      {ev.source}
                    </span>
                  </div>
                  {ev.description && <p className="text-xs text-[var(--text-normal)]">{ev.description}</p>}
                  <div className="flex items-center justify-between pt-2 border-t border-[var(--border-subtle)] text-xs">
                    <div className="flex items-center gap-3 text-[var(--text-muted)]">
                      <span className="flex items-center gap-1">
                        <MapPin className="w-3.5 h-3.5" />
                        {ev.location}
                      </span>
                      <span className="flex items-center gap-1">
                        <Users className="w-3.5 h-3.5" />
                        {ev.interestedCount} Interested
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleRsvp(ev.id)}
                        className={`px-2.5 py-1 rounded text-xs font-semibold flex items-center gap-1 cursor-pointer ${
                          interested
                            ? 'bg-emerald-600 text-white'
                            : 'bg-[var(--bg-userpanel)] text-[var(--text-normal)] hover:bg-white/10'
                        }`}
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>{interested ? 'Interested' : 'Mark Interested'}</span>
                      </button>
                      {onShareToChat && (
                        <button
                          type="button"
                          onClick={() => {
                            onShareToChat(
                              `📅 **Event: ${ev.title}**\n🕒 ${new Date(ev.startTime).toLocaleString()} • 📍 ${ev.location}\n${ev.description || ''}`
                            );
                            onClose();
                          }}
                          className="p-1.5 rounded bg-[var(--bg-userpanel)] hover:bg-white/10 text-[var(--text-muted)] hover:text-white cursor-pointer"
                          title="Share to Chat"
                        >
                          <Share2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {ev.source === 'local' && (
                        <button
                          type="button"
                          onClick={() => void handleDelete(ev.id)}
                          className="p-1.5 rounded hover:bg-rose-500/20 text-[var(--text-muted)] hover:text-rose-400 cursor-pointer"
                          title="Delete Event"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
