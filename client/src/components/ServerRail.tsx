import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Plus, Compass, Folder, FolderOpen, FolderPlus, Trash2, Edit3, Palette } from 'lucide-react';
import type { DiscordGuild, EngineMode } from '../types';
import { appIconService, DEFAULT_APP_ICON_FALLBACK } from '../services/appIcon';

export interface ServerRailProps {
  guilds: DiscordGuild[];
  activeGuildId: string | null; // null = DM / Home view
  onSelectGuild: (guildId: string | null) => void;
  onOpenAddModal?: () => void;
  unreadDMsCount?: number;
  engineMode?: EngineMode;
  onOpenDiscordHub?: (tab?: 'quests' | 'friends' | 'nitro' | 'inbox' | 'discover') => void;
  onOpenEquicord?: () => void;
  onResyncAllServers?: () => Promise<void> | void;
  isResyncingServers?: boolean;
}

interface ServerFolder {
  id: string;
  name: string;
  color: string;
  guildIds: string[];
  collapsed: boolean;
}

const FOLDERS_STORAGE_KEY = 'protutech_server_folders_v1';
const FOLDER_COLORS = ['#5865F2', '#06b6d4', '#10b981', '#f59e0b', '#ec4899', '#8b5cf6'];

function loadFolders(): ServerFolder[] {
  try {
    const raw = localStorage.getItem(FOLDERS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveFolders(folders: ServerFolder[]): void {
  try {
    localStorage.setItem(FOLDERS_STORAGE_KEY, JSON.stringify(folders));
  } catch {
    // Ignore storage errors
  }
}

function getServerInitials(guild: DiscordGuild): string {
  if (guild.shortName && guild.shortName.trim()) {
    return guild.shortName.trim().slice(0, 3).toUpperCase();
  }
  const words = guild.name.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return words
      .slice(0, 3)
      .map(w => w[0])
      .join('')
      .toUpperCase();
  }
  return guild.name.trim().slice(0, 3).toUpperCase() || 'SRV';
}

function isDiscordBridgedGuild(guild: DiscordGuild): boolean {
  if (guild.serverKind === 'proprietary' || guild.isProprietary) return false;
  if (guild.serverKind === 'discord') return true;
  if (guild.isAlwaysSynced) return true;
  const lower = `${guild.id} ${guild.name}`.toLowerCase();
  return lower.includes('discord') || lower.includes('bridged');
}

export const ServerRail: React.FC<ServerRailProps> = ({
  guilds,
  activeGuildId,
  onSelectGuild,
  onOpenAddModal,
  unreadDMsCount = 0,
  engineMode = 'hybrid',
  onOpenDiscordHub,
  onResyncAllServers,
  isResyncingServers = false,
}) => {
  const [appIcon, setAppIcon] = useState(() => appIconService.getIcon());
  const [folders, setFolders] = useState<ServerFolder[]>(() => loadFolders());
  const [draggedGuildId, setDraggedGuildId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [showBridgeDrawer, setShowBridgeDrawer] = useState(false);
  const [bridgeSearch, setBridgeSearch] = useState('');
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    kind: 'guild' | 'folder';
    id: string;
  } | null>(null);

  useEffect(() => {
    return appIconService.subscribe(setAppIcon);
  }, []);

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setContextMenu(null);
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [contextMenu]);

  const updateFolders = (updater: (prev: ServerFolder[]) => ServerFolder[]) => {
    setFolders(prev => {
      const next = updater(prev).filter(f => f.guildIds.length > 0);
      saveFolders(next);
      return next;
    });
  };

  const visibleGuilds =
    engineMode === 'proprietary'
      ? guilds.filter(g => !isDiscordBridgedGuild(g))
      : guilds;

  const guildById = new Map(visibleGuilds.map(g => [g.id, g]));
  const folderedGuildIds = new Set(folders.flatMap(f => f.guildIds));
  const standaloneGuilds = visibleGuilds.filter(g => !folderedGuildIds.has(g.id));

  const createFolderWithGuilds = (guildIds: string[], defaultName = 'Server Folder') => {
    const unique = [...new Set(guildIds)];
    if (unique.length === 0) return;
    updateFolders(prev => {
      const cleaned = prev.map(f => ({
        ...f,
        guildIds: f.guildIds.filter(id => !unique.includes(id)),
      }));
      return [
        ...cleaned,
        {
          id: `folder_${Date.now()}`,
          name: defaultName,
          color: FOLDER_COLORS[prev.length % FOLDER_COLORS.length],
          guildIds: unique,
          collapsed: false,
        },
      ];
    });
  };

  const moveGuildToFolder = (guildId: string, folderId: string) => {
    updateFolders(prev =>
      prev.map(f => {
        const filtered = f.guildIds.filter(id => id !== guildId);
        if (f.id === folderId) {
          return { ...f, guildIds: [...filtered, guildId], collapsed: false };
        }
        return { ...f, guildIds: filtered };
      })
    );
  };

  const removeGuildFromFolder = (guildId: string) => {
    updateFolders(prev =>
      prev.map(f => ({ ...f, guildIds: f.guildIds.filter(id => id !== guildId) }))
    );
  };

  const toggleFolderCollapsed = (folderId: string) => {
    updateFolders(prev =>
      prev.map(f => (f.id === folderId ? { ...f, collapsed: !f.collapsed } : f))
    );
  };

  const renameFolder = (folderId: string) => {
    const target = folders.find(f => f.id === folderId);
    if (!target) return;
    const nextName = window.prompt('Folder name:', target.name);
    if (nextName && nextName.trim()) {
      updateFolders(prev =>
        prev.map(f => (f.id === folderId ? { ...f, name: nextName.trim() } : f))
      );
    }
  };

  const cycleFolderColor = (folderId: string) => {
    updateFolders(prev =>
      prev.map(f => {
        if (f.id !== folderId) return f;
        const idx = FOLDER_COLORS.indexOf(f.color);
        return { ...f, color: FOLDER_COLORS[(idx + 1) % FOLDER_COLORS.length] };
      })
    );
  };

  const ungroupFolder = (folderId: string) => {
    updateFolders(prev => prev.filter(f => f.id !== folderId));
  };

  const renderGuildButton = (guild: DiscordGuild) => {
    const isActive = activeGuildId === guild.id;
    const initials = getServerInitials(guild);
    const isDropTarget = dropTargetId === guild.id && draggedGuildId !== guild.id;

    return (
      <div
        key={guild.id}
        className="relative group flex items-center justify-center w-full flex-shrink-0"
        draggable
        onDragStart={e => {
          setDraggedGuildId(guild.id);
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', guild.id);
        }}
        onDragOver={e => {
          if (draggedGuildId && draggedGuildId !== guild.id) {
            e.preventDefault();
            setDropTargetId(guild.id);
          }
        }}
        onDragLeave={() => {
          if (dropTargetId === guild.id) setDropTargetId(null);
        }}
        onDrop={e => {
          e.preventDefault();
          setDropTargetId(null);
          const sourceId = draggedGuildId || e.dataTransfer.getData('text/plain');
          setDraggedGuildId(null);
          if (!sourceId || sourceId === guild.id) return;
          const existingFolder = folders.find(f => f.guildIds.includes(guild.id));
          if (existingFolder) {
            moveGuildToFolder(sourceId, existingFolder.id);
          } else {
            createFolderWithGuilds([guild.id, sourceId], `${guild.name.slice(0, 14)} Folder`);
          }
        }}
        onDragEnd={() => {
          setDraggedGuildId(null);
          setDropTargetId(null);
        }}
        onContextMenu={e => {
          e.preventDefault();
          setContextMenu({ x: e.clientX, y: e.clientY, kind: 'guild', id: guild.id });
        }}
      >
        {/* Left Active / Hover Pill */}
        <div
          className={`absolute left-0 w-1 bg-[var(--accent-cyan)] rounded-r-full transition-all duration-200 ${
            isActive
              ? 'h-8'
              : 'h-2 scale-0 group-hover:scale-100 group-hover:h-4'
          }`}
        />

        <button
          type="button"
          onClick={() => onSelectGuild(guild.id)}
          aria-label={guild.name}
          aria-current={isActive ? 'page' : undefined}
          className={`w-11 h-11 flex items-center justify-center font-semibold text-sm transition-all duration-200 overflow-hidden cursor-pointer ${
            isDropTarget
              ? 'ring-2 ring-cyan-400 scale-105 rounded-[14px]'
              : isActive
                ? 'bg-[var(--discord-blurple)] text-white rounded-[14px]'
                : 'bg-[var(--bg-card)] text-[var(--text-normal)] rounded-[22px] hover:rounded-[14px] hover:bg-[var(--discord-blurple)] hover:text-white'
          }`}
          title={`${guild.name} (Drag onto another server or right-click to group)`}
        >
          {guild.iconUrl ? (
            <img
              src={guild.iconUrl}
              alt={guild.name}
              className="w-full h-full object-cover"
            />
          ) : (
            <span>{initials || 'S'}</span>
          )}
        </button>
      </div>
    );
  };

  return (
    <aside
      aria-label="Servers"
      className="w-[68px] h-full bg-[var(--bg-servers)] border-r border-[var(--border-subtle)] flex flex-col items-center py-3 select-none flex-shrink-0 z-20 overflow-y-auto overflow-x-hidden"
    >
      {/* Home / Direct Messages Squircle */}
      <div className="relative group flex items-center justify-center w-full mb-2 flex-shrink-0">
        <div
          className={`absolute left-0 w-1 bg-[var(--accent-cyan)] rounded-r-full transition-all duration-200 ${
            activeGuildId === null
              ? 'h-8'
              : 'h-2 scale-0 group-hover:scale-100 group-hover:h-4'
          }`}
        />

        <button
          type="button"
          onClick={() => onSelectGuild(null)}
          aria-label="Direct Messages"
          aria-current={activeGuildId === null ? 'page' : undefined}
          className={`w-11 h-11 flex items-center justify-center transition-all duration-200 relative cursor-pointer overflow-hidden ${
            activeGuildId === null
              ? 'bg-[var(--discord-blurple)] text-white rounded-[14px]'
              : 'bg-[var(--bg-card)] text-[var(--text-normal)] rounded-[22px] hover:rounded-[14px] hover:bg-[var(--discord-blurple)] hover:text-white'
          }`}
          title="Direct Messages"
        >
          <img
            src={appIcon}
            alt="Protutech"
            onError={e => {
              if (e.currentTarget.src !== DEFAULT_APP_ICON_FALLBACK) {
                e.currentTarget.src = DEFAULT_APP_ICON_FALLBACK;
              }
            }}
            className="w-7 h-7 rounded-lg object-cover"
          />
          {unreadDMsCount > 0 && (
            <span className="absolute -bottom-1 -right-1 bg-[var(--status-dnd)] text-white text-[11px] font-bold px-1.5 py-0.5 rounded-full ring-4 ring-[var(--bg-servers)] leading-none">
              {unreadDMsCount}
            </span>
          )}
        </button>
      </div>

      {/* Divider */}
      <div className="w-8 h-[2px] bg-[var(--border-subtle)] rounded-full mb-2 flex-shrink-0" />

      {/* Server Icons & Folders List (Separated: Built-in Protutech vs Discord Bridge 1:1) */}
      <div className="w-full flex flex-col items-center gap-2">
        {(() => {
          const builtInGuilds = standaloneGuilds.filter(g => !isDiscordBridgedGuild(g));
          const bridgedGuilds = standaloneGuilds.filter(g => isDiscordBridgedGuild(g));
          return (
            <>
              {builtInGuilds.length > 0 && (
                <>
                  <div
                    title="Built-in Protutech Servers"
                    className="text-[8px] font-extrabold uppercase tracking-wider text-cyan-400/90 px-1.5 py-0.5 rounded bg-cyan-500/10 border border-cyan-500/25 select-none"
                  >
                    Built-In
                  </div>
                  {builtInGuilds.map(guild => renderGuildButton(guild))}
                </>
              )}
              {bridgedGuilds.length > 0 && (
                <>
                  {builtInGuilds.length > 0 && (
                    <div className="w-8 h-[2px] bg-[var(--border-subtle)] rounded-full my-0.5 flex-shrink-0" />
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setBridgeSearch('');
                      setShowBridgeDrawer(v => !v);
                    }}
                    title={`Click to browse & search all ${bridgedGuilds.length} Discord servers`}
                    className="text-[8px] font-extrabold uppercase tracking-wider text-[#9aa4ff] px-1.5 py-0.5 rounded bg-[#5865F2]/15 hover:bg-[#5865F2] hover:text-white border border-[#5865F2]/35 select-none text-center leading-tight cursor-pointer transition-colors"
                  >
                    Bridge ({bridgedGuilds.length})
                  </button>
                  {bridgedGuilds.map(guild => renderGuildButton(guild))}
                </>
              )}
            </>
          );
        })()}

        {/* Server Folders */}
        {folders.map(folder => {
          const folderGuilds = folder.guildIds
            .map(id => guildById.get(id))
            .filter((g): g is DiscordGuild => Boolean(g));
          if (folderGuilds.length === 0) return null;
          const hasActiveChild = folderGuilds.some(g => g.id === activeGuildId);
          const isFolderDropTarget = dropTargetId === folder.id;

          if (folder.collapsed) {
            return (
              <div
                key={folder.id}
                className="relative group flex items-center justify-center w-full flex-shrink-0"
                onDragOver={e => {
                  if (draggedGuildId) {
                    e.preventDefault();
                    setDropTargetId(folder.id);
                  }
                }}
                onDragLeave={() => {
                  if (dropTargetId === folder.id) setDropTargetId(null);
                }}
                onDrop={e => {
                  e.preventDefault();
                  setDropTargetId(null);
                  const sourceId = draggedGuildId || e.dataTransfer.getData('text/plain');
                  setDraggedGuildId(null);
                  if (sourceId) moveGuildToFolder(sourceId, folder.id);
                }}
                onContextMenu={e => {
                  e.preventDefault();
                  setContextMenu({ x: e.clientX, y: e.clientY, kind: 'folder', id: folder.id });
                }}
              >
                <div
                  className={`absolute left-0 w-1 rounded-r-full transition-all duration-200 ${
                    hasActiveChild
                      ? 'h-8 bg-[var(--accent-cyan)]'
                      : 'h-2 scale-0 group-hover:scale-100 group-hover:h-4 bg-white/70'
                  }`}
                />
                <button
                  type="button"
                  onClick={() => toggleFolderCollapsed(folder.id)}
                  aria-label={`Expand folder ${folder.name}`}
                  title={`${folder.name} (${folderGuilds.length} servers) — click to expand, right-click to edit`}
                  style={{ backgroundColor: `${folder.color}33`, borderColor: `${folder.color}66` }}
                  className={`w-11 h-11 p-1.5 rounded-[16px] border grid grid-cols-2 gap-0.5 items-center justify-center cursor-pointer transition-all hover:rounded-[12px] ${
                    isFolderDropTarget ? 'ring-2 ring-cyan-400 scale-105' : ''
                  }`}
                >
                  {folderGuilds.slice(0, 4).map(g =>
                    g.iconUrl ? (
                      <img
                        key={g.id}
                        src={g.iconUrl}
                        alt={g.name}
                        className="w-3.5 h-3.5 rounded-full object-cover"
                      />
                    ) : (
                      <span
                        key={g.id}
                        className="w-3.5 h-3.5 rounded-full bg-[var(--bg-card)] text-[7px] font-bold text-white flex items-center justify-center"
                      >
                        {getServerInitials(g).slice(0, 1)}
                      </span>
                    )
                  )}
                </button>
              </div>
            );
          }

          return (
            <div
              key={folder.id}
              style={{ backgroundColor: `${folder.color}22`, borderColor: `${folder.color}44` }}
              className={`w-[54px] rounded-2xl border py-1.5 flex flex-col items-center gap-2 transition-all ${
                isFolderDropTarget ? 'ring-2 ring-cyan-400' : ''
              }`}
              onDragOver={e => {
                if (draggedGuildId) {
                  e.preventDefault();
                  setDropTargetId(folder.id);
                }
              }}
              onDragLeave={() => {
                if (dropTargetId === folder.id) setDropTargetId(null);
              }}
              onDrop={e => {
                e.preventDefault();
                setDropTargetId(null);
                const sourceId = draggedGuildId || e.dataTransfer.getData('text/plain');
                setDraggedGuildId(null);
                if (sourceId) moveGuildToFolder(sourceId, folder.id);
              }}
              onContextMenu={e => {
                e.preventDefault();
                setContextMenu({ x: e.clientX, y: e.clientY, kind: 'folder', id: folder.id });
              }}
            >
              <button
                type="button"
                onClick={() => toggleFolderCollapsed(folder.id)}
                aria-label={`Collapse folder ${folder.name}`}
                title={`${folder.name} — click to collapse, right-click to rename/ungroup`}
                style={{ color: folder.color }}
                className="w-9 h-7 rounded-lg hover:bg-white/10 flex items-center justify-center cursor-pointer transition-colors"
              >
                <FolderOpen className="w-4 h-4" />
              </button>
              {folderGuilds.map(g => renderGuildButton(g))}
            </div>
          );
        })}

        {/* Add a Server */}
        <div className="relative group flex items-center justify-center w-full flex-shrink-0">
          <button
            type="button"
            onClick={() => onOpenAddModal?.()}
            aria-label="Add Server"
            className="w-11 h-11 flex items-center justify-center bg-[var(--bg-card)] text-[var(--status-online)] rounded-[22px] hover:rounded-[14px] hover:bg-[var(--status-online)] hover:text-white transition-all duration-200 cursor-pointer"
            title="Add Server"
          >
            <Plus className="w-5 h-5" />
          </button>
        </div>

        {/* Explore Servers */}
        <div className="relative group flex items-center justify-center w-full pb-2 flex-shrink-0">
          <button
            type="button"
            onClick={() => onOpenDiscordHub?.('discover')}
            aria-label="Explore Servers"
            className="w-11 h-11 flex items-center justify-center bg-[var(--bg-card)] text-[var(--status-online)] rounded-[22px] hover:rounded-[14px] hover:bg-[var(--status-online)] hover:text-white transition-all duration-200 cursor-pointer"
            title="Explore Servers"
          >
            <Compass className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Right-Click Context Menu for Server Folders */}
      {showBridgeDrawer &&
        createPortal(
          <div
            className="fixed inset-0 z-[9999] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setShowBridgeDrawer(false)}
          >
            <div
              className="w-full max-w-lg max-h-[80vh] bg-[var(--bg-channels)] border border-[var(--border-subtle)] rounded-xl shadow-2xl flex flex-col overflow-hidden"
              onClick={e => e.stopPropagation()}
            >
              <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
                <div className="text-sm font-bold text-[var(--text-header)]">
                  All Discord Servers ({guilds.filter(isDiscordBridgedGuild).length})
                </div>
                <div className="flex items-center gap-2">
                  {onResyncAllServers && (
                    <button
                      type="button"
                      disabled={isResyncingServers}
                      onClick={() => void onResyncAllServers()}
                      className="px-2.5 py-1 rounded text-xs font-semibold bg-[var(--discord-blurple)] hover:bg-[var(--discord-blurple-hover)] text-white cursor-pointer disabled:opacity-50"
                    >
                      {isResyncingServers ? 'Resyncing...' : 'Resync All'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowBridgeDrawer(false)}
                    className="px-2 py-1 rounded text-xs font-semibold text-[var(--text-muted)] hover:text-white hover:bg-[var(--bg-item-hover)] cursor-pointer"
                  >
                    Close
                  </button>
                </div>
              </div>
              <div className="p-3 border-b border-[var(--border-subtle)]">
                <input
                  type="text"
                  value={bridgeSearch}
                  onChange={e => setBridgeSearch(e.target.value)}
                  placeholder="Search Discord servers..."
                  autoFocus
                  className="w-full px-3 py-1.5 rounded-md bg-[var(--bg-message-input)] border border-[var(--border-subtle)] focus:border-[var(--accent-cyan)] outline-none text-xs text-[var(--text-header)] placeholder:text-[var(--text-muted)]"
                />
              </div>
              <div className="flex-1 overflow-y-auto p-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
                {guilds
                  .filter(isDiscordBridgedGuild)
                  .filter(g => !bridgeSearch.trim() || g.name.toLowerCase().includes(bridgeSearch.trim().toLowerCase()))
                  .map(g => (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => {
                        onSelectGuild(g.id);
                        setShowBridgeDrawer(false);
                      }}
                      className={`flex items-center gap-2.5 p-2 rounded-lg border text-left transition-colors cursor-pointer ${
                        activeGuildId === g.id
                          ? 'bg-[var(--discord-blurple)]/20 border-[var(--discord-blurple)] text-white'
                          : 'bg-[var(--bg-userpanel)] border-[var(--border-subtle)] hover:bg-[var(--bg-item-hover)] text-[var(--text-normal)]'
                      }`}
                    >
                      {g.iconUrl ? (
                        <img src={g.iconUrl} alt={g.name} className="w-8 h-8 rounded-full object-cover flex-shrink-0" />
                      ) : (
                        <div className="w-8 h-8 rounded-full bg-[var(--discord-blurple)] text-white text-xs font-bold flex items-center justify-center flex-shrink-0">
                          {getServerInitials(g)}
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold truncate">{g.name}</div>
                        <div className="text-[10px] text-[var(--text-muted)]">
                          {g.channels.length} channels
                        </div>
                      </div>
                    </button>
                  ))}
              </div>
            </div>
          </div>,
          document.body
        )}

      {contextMenu &&
        createPortal(
          <div
            style={{
              position: 'fixed',
              left: Math.min(contextMenu.x, window.innerWidth - 220),
              top: Math.min(contextMenu.y, window.innerHeight - 220),
            }}
            onMouseDown={e => e.stopPropagation()}
            className="z-[9999] w-52 rounded-xl bg-[#11131a] border border-white/15 shadow-2xl p-1.5 text-xs text-white space-y-0.5"
          >
            {contextMenu.kind === 'guild' ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    const g = guildById.get(contextMenu.id);
                    const name = window.prompt('New folder name:', g ? `${g.name} Group` : 'Server Folder');
                    if (name && name.trim()) {
                      createFolderWithGuilds([contextMenu.id], name.trim());
                    }
                    setContextMenu(null);
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg hover:bg-[var(--discord-blurple)] flex items-center gap-2 text-left cursor-pointer"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                  <span>Group into New Folder</span>
                </button>
                {folders.map(f => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => {
                      moveGuildToFolder(contextMenu.id, f.id);
                      setContextMenu(null);
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg hover:bg-white/10 flex items-center gap-2 text-left cursor-pointer"
                  >
                    <Folder className="w-3.5 h-3.5" style={{ color: f.color }} />
                    <span className="truncate">Move to {f.name}</span>
                  </button>
                ))}
                {folderedGuildIds.has(contextMenu.id) && (
                  <button
                    type="button"
                    onClick={() => {
                      removeGuildFromFolder(contextMenu.id);
                      setContextMenu(null);
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg hover:bg-rose-500/20 text-rose-300 flex items-center gap-2 text-left cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Remove from Folder</span>
                  </button>
                )}
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    renameFolder(contextMenu.id);
                    setContextMenu(null);
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg hover:bg-white/10 flex items-center gap-2 text-left cursor-pointer"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>Rename Folder</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    cycleFolderColor(contextMenu.id);
                    setContextMenu(null);
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg hover:bg-white/10 flex items-center gap-2 text-left cursor-pointer"
                >
                  <Palette className="w-3.5 h-3.5" />
                  <span>Change Folder Color</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    ungroupFolder(contextMenu.id);
                    setContextMenu(null);
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg hover:bg-rose-500/20 text-rose-300 flex items-center gap-2 text-left cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Ungroup Folder</span>
                </button>
              </>
            )}
          </div>,
          document.body
        )}
    </aside>
  );
};
