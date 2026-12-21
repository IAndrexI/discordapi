import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Plus, Compass, Folder, FolderOpen, FolderPlus, Trash2, Edit3, Palette, Pin, PinOff, LayoutGrid } from 'lucide-react';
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
const SERVER_ORDER_KEY = 'protutech_server_order_v1';
const PINNED_SERVERS_KEY = 'protutech_pinned_servers_v1';
const MAX_PINNED_SERVERS = 20;
const FOLDER_COLORS = ['#5865F2', '#06b6d4', '#10b981', '#f59e0b', '#ec4899', '#8b5cf6'];

function loadServerOrder(): string[] {
  try {
    const raw = localStorage.getItem(SERVER_ORDER_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveServerOrder(order: string[]): void {
  try {
    localStorage.setItem(SERVER_ORDER_KEY, JSON.stringify(order));
  } catch {
    // Ignore
  }
}

function loadPinnedServers(): string[] | null {
  try {
    const raw = localStorage.getItem(PINNED_SERVERS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, MAX_PINNED_SERVERS) : null;
  } catch {
    return null;
  }
}

function savePinnedServers(ids: string[]): void {
  try {
    localStorage.setItem(PINNED_SERVERS_KEY, JSON.stringify(ids.slice(0, MAX_PINNED_SERVERS)));
  } catch {
    // Ignore
  }
}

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
  const [serverOrder, setServerOrder] = useState<string[]>(() => loadServerOrder());
  const [draggedGuildId, setDraggedGuildId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [showBridgeDrawer, setShowBridgeDrawer] = useState(false);
  const [bridgeSearch, setBridgeSearch] = useState('');
  const [pinnedIds, setPinnedIds] = useState<string[] | null>(() => loadPinnedServers());
  const [pinLimitNotice, setPinLimitNotice] = useState<string | null>(null);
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

  const reorderGuild = (sourceId: string, targetId: string) => {
    if (!sourceId || !targetId || sourceId === targetId) return;
    const baseIds = visibleGuilds.map(g => g.id);
    const merged = [
      ...serverOrder.filter(id => baseIds.includes(id)),
      ...baseIds.filter(id => !serverOrder.includes(id)),
    ];
    const fromIdx = merged.indexOf(sourceId);
    const toIdx = merged.indexOf(targetId);
    if (fromIdx === -1 || toIdx === -1) return;
    merged.splice(fromIdx, 1);
    merged.splice(toIdx, 0, sourceId);
    setServerOrder(merged);
    saveServerOrder(merged);
  };

  const orderedGuilds = React.useMemo(() => {
    if (serverOrder.length === 0) return visibleGuilds;
    const rank = new Map(serverOrder.map((id, idx) => [id, idx]));
    return [...visibleGuilds].sort((a, b) => {
      const ra = rank.has(a.id) ? rank.get(a.id)! : 99999;
      const rb = rank.has(b.id) ? rank.get(b.id)! : 99999;
      return ra - rb;
    });
  }, [visibleGuilds, serverOrder]);

  const guildById = new Map(orderedGuilds.map(g => [g.id, g]));
  const folderedGuildIds = new Set(folders.flatMap(f => f.guildIds));
  const standaloneGuilds = orderedGuilds.filter(g => !folderedGuildIds.has(g.id));

  // Auto-initialize pinned servers (up to 10 by default, prioritizing Protutech Hub & live streams)
  const effectivePinnedIds = React.useMemo(() => {
    if (pinnedIds !== null) return pinnedIds;
    const bridged = orderedGuilds.filter(isDiscordBridgedGuild);
    const priority = bridged.filter(
      g =>
        /polar\s*ice/i.test(g.name) ||
        g.channels.some(c => c.activeCall?.participants?.some(p => p.selfStream))
    );
    const others = bridged.filter(g => !priority.some(p => p.id === g.id));
    return [...priority, ...others].slice(0, 10).map(g => g.id);
  }, [pinnedIds, visibleGuilds]);

  const togglePinServer = (guildId: string) => {
    const current = effectivePinnedIds;
    if (current.includes(guildId)) {
      const next = current.filter(id => id !== guildId);
      setPinnedIds(next);
      savePinnedServers(next);
      setPinLimitNotice(null);
    } else {
      if (current.length >= MAX_PINNED_SERVERS) {
        setPinLimitNotice(`Max ${MAX_PINNED_SERVERS} pinned servers reached. Unpin one first.`);
        setTimeout(() => setPinLimitNotice(null), 3000);
        return;
      }
      const next = [...current, guildId];
      setPinnedIds(next);
      savePinnedServers(next);
      setPinLimitNotice(null);
      void fetch('/api/discord/subscribe-guild', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ guildId }),
      }).catch(() => {});
    }
  };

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
    const hasLiveStream = guild.channels.some(c => c.activeCall?.participants?.some(p => p.selfStream));
    const hasActiveVoice = !hasLiveStream && guild.channels.some(c => (c.activeCall?.participants?.length || 0) > 0);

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
          if (e.shiftKey) {
            const existingFolder = folders.find(f => f.guildIds.includes(guild.id));
            if (existingFolder) {
              moveGuildToFolder(sourceId, existingFolder.id);
            } else {
              createFolderWithGuilds([guild.id, sourceId], `${guild.name.slice(0, 14)} Folder`);
            }
          } else {
            reorderGuild(sourceId, guild.id);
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
        {(hasLiveStream || hasActiveVoice) && (
          <span
            title={hasLiveStream ? 'Live Screen Share Active' : 'Voice Call Active'}
            className={`absolute -bottom-0.5 right-1.5 w-3 h-3 rounded-full ring-2 ring-[var(--bg-servers)] ${
              hasLiveStream ? 'bg-rose-500 animate-pulse' : 'bg-emerald-500'
            }`}
          />
        )}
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

      {/* Server Icons & Folders List (Clean: Built-in + Pinned up to 20 + All Servers Drawer) */}
      <div className="w-full flex flex-col items-center gap-2">
        {(() => {
          const builtInGuilds = standaloneGuilds.filter(g => !isDiscordBridgedGuild(g));
          const allBridged = standaloneGuilds.filter(isDiscordBridgedGuild);
          const pinnedSet = new Set(effectivePinnedIds);
          const pinnedBridged = allBridged.filter(g => pinnedSet.has(g.id) || g.id === activeGuildId);
          return (
            <>
              {builtInGuilds.map(guild => renderGuildButton(guild))}
              {allBridged.length > 0 && (
                <>
                  {builtInGuilds.length > 0 && (
                    <div className="w-8 h-[2px] bg-[var(--border-subtle)] rounded-full my-0.5 flex-shrink-0" />
                  )}
                  {pinnedBridged.map(guild => renderGuildButton(guild))}
                  <button
                    type="button"
                    onClick={() => {
                      setBridgeSearch('');
                      setShowBridgeDrawer(v => !v);
                    }}
                    title={`Browse & Pin Discord Servers (${effectivePinnedIds.length}/${MAX_PINNED_SERVERS} pinned • ${allBridged.length} total)`}
                    className="w-11 h-11 rounded-[22px] hover:rounded-[14px] bg-[var(--bg-card)] hover:bg-[#5865f2] text-[var(--text-normal)] hover:text-white flex flex-col items-center justify-center transition-all duration-200 cursor-pointer flex-shrink-0"
                  >
                    <LayoutGrid className="w-4 h-4" />
                    <span className="text-[9px] font-bold leading-none mt-0.5">{allBridged.length}</span>
                  </button>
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
                <div>
                  <div className="text-sm font-bold text-[var(--text-header)]">
                    All Discord Servers ({guilds.filter(isDiscordBridgedGuild).length})
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    Pinned to Sidebar: {effectivePinnedIds.length}/{MAX_PINNED_SERVERS}
                    {pinLimitNotice && <span className="ml-2 text-amber-400 font-semibold">{pinLimitNotice}</span>}
                  </div>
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
                  .map(g => {
                    const isPinned = effectivePinnedIds.includes(g.id);
                    const hasStream = g.channels.some(c => c.activeCall?.participants?.some(p => p.selfStream));
                    return (
                      <div
                        key={g.id}
                        className={`flex items-center gap-2 p-2 rounded-lg border transition-colors ${
                          activeGuildId === g.id
                            ? 'bg-[var(--discord-blurple)]/20 border-[var(--discord-blurple)] text-white'
                            : 'bg-[var(--bg-userpanel)] border-[var(--border-subtle)] hover:bg-[var(--bg-item-hover)] text-[var(--text-normal)]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            onSelectGuild(g.id);
                            setShowBridgeDrawer(false);
                          }}
                          className="flex items-center gap-2.5 flex-1 min-w-0 text-left cursor-pointer"
                        >
                          {g.iconUrl ? (
                            <img src={g.iconUrl} alt={g.name} className="w-8 h-8 rounded-full object-cover flex-shrink-0" />
                          ) : (
                            <div className="w-8 h-8 rounded-full bg-[var(--discord-blurple)] text-white text-xs font-bold flex items-center justify-center flex-shrink-0">
                              {getServerInitials(g)}
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-semibold truncate flex items-center gap-1.5">
                              <span className="truncate">{g.name}</span>
                              {hasStream && (
                                <span className="px-1 py-0.2 rounded bg-rose-500/20 text-rose-400 text-[9px] font-bold uppercase flex-shrink-0">
                                  LIVE
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-[var(--text-muted)]">
                              {g.channels.length} channels
                            </div>
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => togglePinServer(g.id)}
                          title={isPinned ? 'Unpin from sidebar' : 'Pin to sidebar (max 20)'}
                          className={`p-1.5 rounded-md transition-colors cursor-pointer flex-shrink-0 ${
                            isPinned
                              ? 'bg-[#5865f2] text-white hover:bg-[#4752c4]'
                              : 'bg-white/[0.06] text-[var(--text-muted)] hover:text-white hover:bg-white/[0.12]'
                          }`}
                        >
                          {isPinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    );
                  })}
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
                {isDiscordBridgedGuild(guildById.get(contextMenu.id) || { id: '', name: '', channels: [] }) && (
                  <button
                    type="button"
                    onClick={() => {
                      togglePinServer(contextMenu.id);
                      setContextMenu(null);
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg hover:bg-[var(--discord-blurple)] flex items-center gap-2 text-left cursor-pointer"
                  >
                    {effectivePinnedIds.includes(contextMenu.id) ? (
                      <>
                        <PinOff className="w-3.5 h-3.5" />
                        <span>Unpin from Sidebar</span>
                      </>
                    ) : (
                      <>
                        <Pin className="w-3.5 h-3.5" />
                        <span>Pin to Sidebar ({effectivePinnedIds.length}/{MAX_PINNED_SERVERS})</span>
                      </>
                    )}
                  </button>
                )}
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
