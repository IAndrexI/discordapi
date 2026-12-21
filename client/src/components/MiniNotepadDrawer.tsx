import React, { useEffect, useState, useCallback } from 'react';
import { StickyNote, Plus, Trash2, Pin, ExternalLink, X, Search } from 'lucide-react';
import { matrix } from '../services/matrix';

interface NoteItem {
  id: string;
  title: string;
  content: string;
  pinned?: boolean;
  updatedAt: number;
}

function apiBase(): string {
  const custom = (matrix.getCustomServerUrl() || '').replace(/\/+$/, '');
  if (custom) return custom;
  if (typeof window !== 'undefined' && window.location.protocol === 'file:') {
    return 'http://127.0.0.1:4175';
  }
  return '';
}

export const MiniNotepadDrawer: React.FC<{
  isOpen: boolean;
  onClose: () => void;
}> = ({ isOpen, onClose }) => {
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  const loadNotes = useCallback(async () => {
    try {
      const res = await fetch(`${apiBase()}/api/notepad`, { cache: 'no-store' });
      const data = (await res.json()) as { ok?: boolean; notes?: NoteItem[] };
      if (data.ok && Array.isArray(data.notes)) {
        setNotes(data.notes);
        if (!activeId && data.notes.length > 0) {
          setActiveId(data.notes[0].id);
        }
      }
    } catch {
      // Ignore
    }
  }, [activeId]);

  useEffect(() => {
    if (isOpen) void loadNotes();
  }, [isOpen, loadNotes]);

  const createNote = async () => {
    const res = await fetch(`${apiBase()}/api/notepad`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Quick Note', content: '' }),
    });
    const data = (await res.json()) as { ok?: boolean; note?: NoteItem; notes?: NoteItem[] };
    if (data.ok && data.notes) {
      setNotes(data.notes);
      if (data.note) setActiveId(data.note.id);
    }
  };

  const updateNote = async (id: string, patch: Partial<NoteItem>) => {
    setNotes(prev => prev.map(n => (n.id === id ? { ...n, ...patch } : n)));
    await fetch(`${apiBase()}/api/notepad/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }).catch(() => {});
  };

  const deleteNote = async (id: string) => {
    const res = await fetch(`${apiBase()}/api/notepad/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    const data = (await res.json()) as { ok?: boolean; notes?: NoteItem[] };
    if (data.ok && data.notes) {
      setNotes(data.notes);
      if (activeId === id) setActiveId(data.notes[0]?.id || null);
    }
  };

  if (!isOpen) return null;

  const activeNote = notes.find(n => n.id === activeId) || null;
  const detectedUrls = activeNote
    ? Array.from(new Set(activeNote.content.match(/https?:\/\/[^\s]+/gi) || []))
    : [];

  return (
    <div className="fixed inset-y-0 right-0 z-[9880] w-80 sm:w-96 bg-[var(--bg-channels)] border-l border-[var(--border-subtle)] shadow-2xl flex flex-col">
      <div className="px-4 py-3 bg-[var(--bg-userpanel)] border-b border-[var(--border-subtle)] flex items-center justify-between">
        <div className="flex items-center gap-2">
          <StickyNote className="w-4 h-4 text-amber-300" />
          <span className="text-sm font-bold text-[var(--text-header)]">Mini Notepad</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => void createNote()}
            title="New Note"
            className="p-1.5 rounded-lg bg-[var(--discord-blurple)] text-white hover:bg-[var(--discord-blurple-hover)] cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="p-2 border-b border-[var(--border-subtle)]">
        <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[var(--bg-message-input)] border border-[var(--border-subtle)]">
          <Search className="w-3.5 h-3.5 text-[var(--text-muted)]" />
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search notes or links..."
            className="bg-transparent text-xs text-[var(--text-header)] focus:outline-none flex-1"
          />
        </div>
      </div>

      <div className="max-h-36 overflow-y-auto border-b border-[var(--border-subtle)] divide-y divide-[var(--border-subtle)]">
        {notes
          .filter(
            n =>
              !search.trim() ||
              n.title.toLowerCase().includes(search.toLowerCase()) ||
              n.content.toLowerCase().includes(search.toLowerCase())
          )
          .map(n => (
            <div
              key={n.id}
              onClick={() => setActiveId(n.id)}
              className={`px-3 py-2 flex items-center justify-between gap-2 cursor-pointer text-xs ${
                n.id === activeId
                  ? 'bg-[var(--bg-item-active)] text-[var(--text-header)] font-semibold'
                  : 'hover:bg-[var(--bg-item-hover)] text-[var(--text-normal)]'
              }`}
            >
              <span className="truncate flex items-center gap-1.5">
                {n.pinned && <Pin className="w-3 h-3 text-amber-300 flex-shrink-0" />}
                <span className="truncate">{n.title || 'Untitled'}</span>
              </span>
              <button
                type="button"
                onClick={e => {
                  e.stopPropagation();
                  void deleteNote(n.id);
                }}
                className="text-[var(--text-muted)] hover:text-rose-400 cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          ))}
      </div>

      {activeNote ? (
        <div className="flex-1 flex flex-col p-3 gap-2 min-h-0">
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={activeNote.title}
              onChange={e => void updateNote(activeNote.id, { title: e.target.value })}
              className="flex-1 bg-[var(--bg-message-input)] border border-[var(--border-subtle)] rounded-lg px-2.5 py-1.5 text-xs font-bold text-[var(--text-header)] focus:outline-none"
              placeholder="Note title..."
            />
            <button
              type="button"
              onClick={() => void updateNote(activeNote.id, { pinned: !activeNote.pinned })}
              className={`p-1.5 rounded-lg border cursor-pointer ${
                activeNote.pinned
                  ? 'bg-amber-500/20 border-amber-400/50 text-amber-300'
                  : 'bg-[var(--bg-userpanel)] border-[var(--border-subtle)] text-[var(--text-muted)]'
              }`}
              title="Pin Note"
            >
              <Pin className="w-3.5 h-3.5" />
            </button>
          </div>
          <textarea
            value={activeNote.content}
            onChange={e => void updateNote(activeNote.id, { content: e.target.value })}
            placeholder="Paste links, notes, commands, or reminders here..."
            className="flex-1 w-full bg-[var(--bg-message-input)] border border-[var(--border-subtle)] rounded-lg p-2.5 text-xs text-[var(--text-normal)] focus:outline-none resize-none"
          />
          {detectedUrls.length > 0 && (
            <div className="space-y-1 max-h-24 overflow-y-auto pt-1 border-t border-[var(--border-subtle)]">
              <div className="text-[10px] font-bold uppercase text-[var(--text-muted)]">
                Saved Links ({detectedUrls.length})
              </div>
              {detectedUrls.map(u => (
                <a
                  key={u}
                  href={u}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-1.5 text-[11px] text-[var(--text-link)] hover:underline truncate"
                >
                  <ExternalLink className="w-3 h-3 flex-shrink-0" />
                  <span className="truncate">{u}</span>
                </a>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="flex-1 flex flex-col items-center justify-center text-xs text-[var(--text-muted)] p-4 text-center gap-2">
          <StickyNote className="w-6 h-6 opacity-50" />
          <div>Click + to create a quick note for links & reminders.</div>
        </div>
      )}
    </div>
  );
};
