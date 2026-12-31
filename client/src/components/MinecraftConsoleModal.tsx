import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  Terminal,
  Plus,
  Send,
  RefreshCw,
  Users,
  MessageSquare,
  Play,
  FolderOpen,
  Square,
  Monitor,
  Sparkles,
} from 'lucide-react';
import type { MinecraftServerConfig } from '../types';
import { minecraft } from '../services/minecraft';
import { matrix } from '../services/matrix';

interface EssentialWorld {
  name: string;
  path: string;
  lastPlayed?: string;
}

interface EssentialInstance {
  id: string;
  name: string;
  launcher: string;
  path: string;
  gameVersion: string;
  modLoader: string;
  lastPlayed: string;
  hasEssential: boolean;
  hasLog: boolean;
  worlds: EssentialWorld[];
}

interface EssentialLogState {
  isRunning: boolean;
  activeWorld: string;
  isHosting: boolean;
  onlinePlayers: string[];
  events: Array<{ type: string; player?: string; text: string }>;
  rawTail: string[];
}

interface MinecraftConsoleModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const MinecraftConsoleModal: React.FC<MinecraftConsoleModalProps> = ({
  isOpen,
  onClose,
}) => {
  const [servers, setServers] = useState<MinecraftServerConfig[]>(minecraft.getServers());
  const [selectedServerId, setSelectedServerId] = useState<string>(servers[0]?.id || '');
  const [commandInput, setCommandInput] = useState('');
  const [isExecuting, setIsExecuting] = useState(false);
  const [showAddServer, setShowAddServer] = useState(false);

  // New server form
  const [newName, setNewName] = useState('');
  const [newHost, setNewHost] = useState('');
  const [newPort, setNewPort] = useState(25575);
  const [newGamePort, setNewGamePort] = useState(25565);
  const [newRconPassword, setNewRconPassword] = useState('');
  const [inputMode, setInputMode] = useState<'rcon' | 'chat'>('chat');

  // Essential Mod Local Host state
  const [consoleTab, setConsoleTab] = useState<'essential' | 'rcon'>('essential');
  const [essentialInstances, setEssentialInstances] = useState<EssentialInstance[]>([]);
  const [selectedInstancePath, setSelectedInstancePath] = useState('');
  const [selectedWorldName, setSelectedWorldName] = useState('');
  const [essentialLog, setEssentialLog] = useState<EssentialLogState | null>(null);
  const [essentialTip, setEssentialTip] = useState('');
  const [loadingInstances, setLoadingInstances] = useState(false);

  const getApiBase = () => (matrix.getCustomServerUrl() || 'http://127.0.0.1:4175').replace(/\/+$/, '');

  const loadEssentialInstances = async () => {
    setLoadingInstances(true);
    try {
      const res = await fetch(`${getApiBase()}/api/minecraft/essential/instances`);
      const data = (await res.json()) as { ok?: boolean; instances?: EssentialInstance[] };
      if (data?.ok && Array.isArray(data.instances)) {
        setEssentialInstances(data.instances);
        if (data.instances.length > 0 && !selectedInstancePath) {
          const first = data.instances[0];
          setSelectedInstancePath(first.path);
          if (first.worlds.length > 0) setSelectedWorldName(first.worlds[0].name);
        }
      }
    } catch {
      // Ignore fetch errors
    } finally {
      setLoadingInstances(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    void loadEssentialInstances();
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || consoleTab !== 'essential' || !selectedInstancePath) return;
    let cancelled = false;
    const pollLog = async () => {
      try {
        const res = await fetch(
          `${getApiBase()}/api/minecraft/essential/log?instancePath=${encodeURIComponent(selectedInstancePath)}`
        );
        const data = (await res.json()) as EssentialLogState & { ok?: boolean };
        if (!cancelled && data?.ok) {
          setEssentialLog({
            isRunning: Boolean(data.isRunning),
            activeWorld: data.activeWorld || '',
            isHosting: Boolean(data.isHosting),
            onlinePlayers: Array.isArray(data.onlinePlayers) ? data.onlinePlayers : [],
            events: Array.isArray(data.events) ? data.events : [],
            rawTail: Array.isArray(data.rawTail) ? data.rawTail : [],
          });
        }
      } catch {
        // Ignore poll errors
      }
    };
    void pollLog();
    const iv = window.setInterval(() => void pollLog(), 3000);
    return () => {
      cancelled = true;
      window.clearInterval(iv);
    };
  }, [isOpen, consoleTab, selectedInstancePath]);

  const logsEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const unsub = minecraft.subscribe(() => {
      setServers([...minecraft.getServers()]);
    });
    return unsub;
  }, []);

  useEffect(() => {
    logsEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [servers, selectedServerId]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen || !selectedServerId) return;
    void minecraft.pingServer(selectedServerId);
    const iv = window.setInterval(() => {
      void minecraft.pingServer(selectedServerId);
    }, 12000);
    return () => window.clearInterval(iv);
  }, [isOpen, selectedServerId]);

  if (!isOpen) return null;

  const currentServer = servers.find(s => s.id === selectedServerId) || servers[0];
  const logs = currentServer ? minecraft.getLogs(currentServer.id) : [];

  const handleRunCommand = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commandInput.trim() || !currentServer) return;
    const cmd = commandInput.trim();
    setCommandInput('');
    setIsExecuting(true);
    try {
      if (inputMode === 'chat' && !cmd.startsWith('/')) {
        await minecraft.sendInGameChat(currentServer.id, 'andrex', cmd);
      } else {
        await minecraft.executeCommand(currentServer.id, cmd);
      }
    } finally {
      setIsExecuting(false);
      logsEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  };

  const handleAddServer = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newHost.trim()) return;
    const created = minecraft.addServer({
      name: newName.trim(),
      host: newHost.trim(),
      gamePort: newGamePort || 25565,
      rconPort: newPort || 25575,
      rconPassword: newRconPassword || undefined,
    });
    setSelectedServerId(created.id);
    setShowAddServer(false);
    setNewName('');
    setNewHost('');
    setNewRconPassword('');
  };

  const QUICK_COMMANDS = ['list', 'tps', 'time set day', 'weather clear', 'help'];

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-3 sm:p-4 backdrop-blur-sm animate-fadeIn"
      onClick={e => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="minecraft-console-title"
        className="w-[min(60rem,100%)] max-w-full h-[min(640px,100%)] max-h-full bg-[var(--bg-chat)] rounded-2xl flex flex-col overflow-hidden shadow-2xl border border-[var(--border-subtle)] relative"
      >
        {/* Top Mode Tabs */}
        <div className="h-11 px-4 border-b border-[var(--border-subtle)] bg-[var(--bg-channels)] flex items-center justify-between gap-3 flex-shrink-0">
          <div className="flex items-center gap-2">
            <span className="text-base">⛏️</span>
            <h3 id="minecraft-console-title" className="text-sm font-bold text-[var(--text-header)]">
              Minecraft Host &amp; Console
            </h3>
            <div className="flex items-center rounded-lg bg-black/30 p-0.5 ml-2">
              <button
                type="button"
                onClick={() => setConsoleTab('essential')}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold transition cursor-pointer ${
                  consoleTab === 'essential'
                    ? 'bg-emerald-600 text-white'
                    : 'text-[var(--text-muted)] hover:text-white'
                }`}
              >
                Essential Host (Local)
              </button>
              <button
                type="button"
                onClick={() => setConsoleTab('rcon')}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold transition cursor-pointer ${
                  consoleTab === 'rcon'
                    ? 'bg-[var(--discord-blurple)] text-white'
                    : 'text-[var(--text-muted)] hover:text-white'
                }`}
              >
                Dedicated Server (RCON)
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Minecraft Console"
            className="p-1.5 rounded-lg hover:bg-[var(--bg-item-hover)] text-[var(--text-muted)] hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {consoleTab === 'essential' ? (
          <div className="flex-1 min-h-0 flex flex-col sm:flex-row overflow-hidden">
            {/* Left: Local Instances */}
            <div className="w-full sm:w-64 bg-[var(--bg-channels)] p-3 border-b sm:border-b-0 sm:border-r border-[var(--border-subtle)] flex flex-col min-h-0 max-h-44 sm:max-h-none flex-shrink-0">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[10px] font-bold text-[var(--text-muted)] uppercase tracking-wider">
                  Modpacks ({essentialInstances.length})
                </span>
                <button
                  type="button"
                  onClick={() => void loadEssentialInstances()}
                  className="p-1 rounded hover:bg-[var(--bg-item-hover)] text-[var(--text-muted)] hover:text-white cursor-pointer"
                  title="Rescan Instances"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingInstances ? 'animate-spin' : ''}`} />
                </button>
              </div>
              <div className="flex-1 min-h-0 overflow-y-auto space-y-1">
                {essentialInstances.map(inst => {
                  const active = inst.path === selectedInstancePath;
                  return (
                    <button
                      key={inst.id}
                      type="button"
                      onClick={() => {
                        setSelectedInstancePath(inst.path);
                        setSelectedWorldName(inst.worlds[0]?.name || '');
                      }}
                      className={`w-full text-left p-2 rounded-xl transition cursor-pointer ${
                        active
                          ? 'bg-emerald-600/20 border border-emerald-500/40 text-white'
                          : 'hover:bg-[var(--bg-item-hover)] text-[var(--text-normal)]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-bold truncate">{inst.name}</span>
                        {inst.hasEssential && (
                          <span className="text-[9px] px-1.5 py-0.5 rounded bg-indigo-500/25 text-indigo-300 font-bold shrink-0">
                            Essential
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-[var(--text-muted)] truncate mt-0.5">
                        {inst.gameVersion || inst.launcher} • {inst.worlds.length} world{inst.worlds.length === 1 ? '' : 's'}
                      </div>
                    </button>
                  );
                })}
                {essentialInstances.length === 0 && !loadingInstances && (
                  <p className="text-xs text-[var(--text-muted)] p-2">
                    No local CurseForge, Modrinth, Prism, or .minecraft instances found.
                  </p>
                )}
              </div>
            </div>

            {/* Right: World Picker, Launch Controls & Live Log */}
            {(() => {
              const activeInst = essentialInstances.find(i => i.path === selectedInstancePath);
              const handleLaunch = async (launcher: 'minecraft' | 'curseforge') => {
                if (!activeInst) return;
                const res = await fetch(`${getApiBase()}/api/minecraft/essential/launch`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    instancePath: activeInst.path,
                    instanceName: activeInst.name,
                    worldName: selectedWorldName,
                    launcher,
                  }),
                });
                const data = (await res.json()) as { ok?: boolean; tip?: string; error?: string };
                setEssentialTip(data.tip || data.error || '');
              };
              const handleAction = async (action: 'focus' | 'stop' | 'open_folder') => {
                if (!activeInst) return;
                await fetch(`${getApiBase()}/api/minecraft/essential/action`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ action, instancePath: activeInst.path }),
                });
              };
              return (
                <div className="flex-1 min-w-0 flex flex-col p-4 space-y-3 overflow-hidden">
                  {/* World Picker */}
                  <div>
                    <div className="text-[10px] font-bold text-[var(--text-muted)] uppercase tracking-wider mb-1.5">
                      Select World ({activeInst?.worlds.length || 0})
                    </div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {(activeInst?.worlds || []).map(w => (
                        <button
                          key={w.name}
                          type="button"
                          onClick={() => setSelectedWorldName(w.name)}
                          className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition cursor-pointer ${
                            selectedWorldName === w.name
                              ? 'bg-emerald-600 text-white border-emerald-400'
                              : 'bg-[var(--bg-channels)] text-[var(--text-normal)] border-[var(--border-subtle)] hover:bg-[var(--bg-item-hover)]'
                          }`}
                        >
                          {w.name}
                        </button>
                      ))}
                      {(!activeInst || activeInst.worlds.length === 0) && (
                        <span className="text-xs text-[var(--text-muted)]">No worlds in saves/ yet.</span>
                      )}
                    </div>
                  </div>

                  {/* Action Bar */}
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      disabled={!activeInst}
                      onClick={() => void handleLaunch('minecraft')}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>Launch Minecraft</span>
                    </button>
                    <button
                      type="button"
                      disabled={!activeInst}
                      onClick={() => void handleLaunch('curseforge')}
                      className="px-3 py-1.5 rounded-lg bg-[var(--bg-channels)] hover:bg-[var(--bg-item-hover)] border border-[var(--border-subtle)] text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-orange-400" />
                      <span>Open CurseForge</span>
                    </button>
                    {essentialLog?.isRunning && (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleAction('focus')}
                          className="px-3 py-1.5 rounded-lg bg-[var(--discord-blurple)] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                        >
                          <Monitor className="w-3.5 h-3.5" />
                          <span>Focus Game</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleAction('stop')}
                          className="px-3 py-1.5 rounded-lg bg-rose-600/20 hover:bg-rose-600/35 border border-rose-500/40 text-rose-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                        >
                          <Square className="w-3.5 h-3.5" />
                          <span>Stop Game</span>
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      disabled={!activeInst}
                      onClick={() => void handleAction('open_folder')}
                      className="px-3 py-1.5 rounded-lg bg-[var(--bg-channels)] hover:bg-[var(--bg-item-hover)] border border-[var(--border-subtle)] text-xs font-semibold text-[var(--text-normal)] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      title="Open saves folder (for backups or copying to a Proxmox dedicated server)"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      <span>Saves Folder</span>
                    </button>
                  </div>

                  {essentialTip && (
                    <div className="px-3 py-2 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-200">
                      {essentialTip}
                    </div>
                  )}

                  {/* Live Status Strip */}
                  <div className="flex items-center gap-2 flex-wrap text-xs">
                    <span
                      className={`px-2 py-0.5 rounded-full font-semibold ${
                        essentialLog?.isRunning
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-zinc-700/40 text-zinc-400'
                      }`}
                    >
                      {essentialLog?.isRunning ? '● Game Running' : '○ Game Stopped'}
                    </span>
                    {essentialLog?.activeWorld && (
                      <span className="px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 font-semibold">
                        World: {essentialLog.activeWorld}
                      </span>
                    )}
                    {essentialLog?.isHosting && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 font-semibold">
                        Essential Hosting Active
                      </span>
                    )}
                    {(essentialLog?.onlinePlayers || []).map(p => (
                      <span key={p} className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-200 font-mono">
                        {p}
                      </span>
                    ))}
                  </div>

                  {/* Live Activity & Log Feed */}
                  <div className="flex-1 min-h-0 rounded-xl bg-[#0d1017] border border-[var(--border-subtle)] p-3 overflow-y-auto font-mono text-[11px] space-y-1 text-slate-300">
                    {(essentialLog?.events?.length || 0) > 0 ? (
                      essentialLog?.events.map((ev, idx) => (
                        <div
                          key={idx}
                          className={
                            ev.type === 'join'
                              ? 'text-emerald-400'
                              : ev.type === 'leave'
                                ? 'text-rose-400'
                                : ev.type === 'host'
                                  ? 'text-amber-300'
                                  : 'text-slate-200'
                          }
                        >
                          {ev.text}
                        </div>
                      ))
                    ) : (
                      (essentialLog?.rawTail || []).slice(-20).map((line, idx) => (
                        <div key={idx} className="text-slate-400 truncate">
                          {line}
                        </div>
                      ))
                    )}
                    {(!essentialLog || (essentialLog.events.length === 0 && essentialLog.rawTail.length === 0)) && (
                      <div className="text-slate-500">
                        Waiting for Minecraft log activity... Launch your modpack, open your world, and click Host World in Essential.
                      </div>
                    )}
                  </div>
                </div>
              );
            })()}
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex flex-col sm:flex-row overflow-hidden">
            {/* Left Server Sidebar */}
        <div className="w-full sm:w-60 bg-[var(--bg-channels)] p-3 sm:p-4 border-b sm:border-b-0 sm:border-r border-[var(--border-subtle)] flex flex-col justify-between min-h-0 max-h-40 sm:max-h-none flex-shrink-0 select-none">
          <div className="flex flex-col min-h-0 flex-1 space-y-3">
            <div className="flex items-center justify-between flex-shrink-0">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg bg-emerald-500/20 text-emerald-400 flex items-center justify-center font-bold">
                  ⛏️
                </div>
                <div>
                  <h3 id="minecraft-console-title" className="text-sm font-bold text-[var(--text-header)] leading-tight">
                    Minecraft RCON
                  </h3>
                  <p className="text-[10px] text-[var(--text-muted)]">Remote server console</p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowAddServer(!showAddServer)}
                aria-label="Add Minecraft server"
                className="p-1.5 rounded-lg bg-[var(--bg-userpanel)] hover:bg-[var(--bg-item-hover)] border border-[var(--border-subtle)] text-emerald-400 cursor-pointer"
                title="Add Server"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>

            {/* Server List */}
            <div className="flex-1 min-h-0 overflow-y-auto space-y-1">
              <div className="text-[10px] font-bold text-[var(--text-muted)] uppercase tracking-wider px-2">
                Servers ({servers.length})
              </div>
              {servers.map(srv => (
                <button
                  key={srv.id}
                  type="button"
                  onClick={() => setSelectedServerId(srv.id)}
                  className={`w-full text-left p-2.5 rounded-xl transition-all flex items-center justify-between cursor-pointer ${
                    srv.id === currentServer?.id
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 shadow-sm'
                      : 'hover:bg-[var(--bg-item-hover)] text-[var(--text-normal)]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold truncate">{srv.name}</div>
                    <div className="text-[10px] text-[var(--text-muted)] font-mono truncate">{srv.host}</div>
                  </div>
                  <span className="w-2 h-2 rounded-full bg-[var(--status-online)] animate-pulse flex-shrink-0" />
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="hidden sm:block mt-3 w-full py-2 bg-[var(--bg-userpanel)] hover:bg-[var(--bg-item-hover)] border border-[var(--border-subtle)] text-[var(--text-normal)] rounded-lg text-xs font-semibold transition-colors cursor-pointer flex-shrink-0"
          >
            Close Terminal
          </button>
        </div>

        {/* Right Main Console View */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-[var(--bg-chat)]">
          {/* Header */}
          <div className="h-12 border-b border-[var(--border-subtle)] px-4 flex items-center justify-between bg-[var(--bg-userpanel)] flex-shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <Terminal className="w-4 h-4 text-emerald-400 flex-shrink-0" />
              <span className="font-bold text-[var(--text-header)] text-xs truncate">{currentServer?.name}</span>
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-mono flex-shrink-0">
                {currentServer?.playerCount}/{currentServer?.maxPlayers} Online
              </span>
              {currentServer?.latencyMs && (
                <span className="text-[10px] text-[var(--text-muted)] font-mono flex-shrink-0">
                  {currentServer.latencyMs}ms
                </span>
              )}
              {currentServer && (
                <button
                  type="button"
                  onClick={() => void minecraft.pingServer(currentServer.id)}
                  title="Refresh live player list"
                  className="p-1 rounded hover:bg-white/10 text-[var(--text-muted)] hover:text-emerald-400 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close Minecraft Console"
              className="w-7 h-7 rounded-full hover:bg-[var(--bg-item-hover)] flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-header)] cursor-pointer flex-shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Add Server Form Overlay */}
          {showAddServer && (
            <form onSubmit={handleAddServer} className="p-3 sm:p-4 bg-[var(--bg-popout)] border-b border-[var(--border-subtle)] space-y-3 animate-fadeIn flex-shrink-0">
              <div className="text-xs font-bold text-[var(--text-header)] flex items-center gap-1.5">
                <Plus className="w-3.5 h-3.5 text-emerald-400" />
                <span>Add Server Connection</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="text"
                  placeholder="Server Name (e.g. Factions)"
                  value={newName}
                  onChange={e => setNewName(e.target.value)}
                  className="bg-[var(--bg-message-input)] border border-[var(--border-subtle)] rounded-lg px-2.5 py-1 text-xs text-[var(--text-header)] outline-none focus:border-emerald-400"
                  required
                />
                <input
                  type="text"
                  placeholder="Host / Domain (mc.domain.com)"
                  value={newHost}
                  onChange={e => setNewHost(e.target.value)}
                  className="bg-[var(--bg-message-input)] border border-[var(--border-subtle)] rounded-lg px-2.5 py-1 text-xs text-[var(--text-header)] outline-none focus:border-emerald-400"
                  required
                />
                <input
                  type="number"
                  placeholder="RCON Port (25575)"
                  value={newPort}
                  onChange={e => setNewPort(Number(e.target.value))}
                  className="bg-[var(--bg-message-input)] border border-[var(--border-subtle)] rounded-lg px-2.5 py-1 text-xs text-[var(--text-header)] outline-none focus:border-emerald-400"
                />
                <input
                  type="number"
                  placeholder="Game Port (25565)"
                  value={newGamePort}
                  onChange={e => setNewGamePort(Number(e.target.value))}
                  className="bg-[var(--bg-message-input)] border border-[var(--border-subtle)] rounded-lg px-2.5 py-1 text-xs text-[var(--text-header)] outline-none focus:border-emerald-400"
                />
                <input
                  type="password"
                  placeholder="RCON Password (optional)"
                  value={newRconPassword}
                  onChange={e => setNewRconPassword(e.target.value)}
                  className="sm:col-span-2 bg-[var(--bg-message-input)] border border-[var(--border-subtle)] rounded-lg px-2.5 py-1 text-xs text-[var(--text-header)] outline-none focus:border-emerald-400"
                />
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  className="px-3.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs cursor-pointer"
                >
                  Save &amp; Connect
                </button>
                <button
                  type="button"
                  onClick={() => setShowAddServer(false)}
                  className="px-3 py-1 rounded-lg bg-[var(--bg-userpanel)] hover:bg-[var(--bg-item-hover)] text-[var(--text-normal)] text-xs cursor-pointer border border-[var(--border-subtle)]"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {/* Live Online Players Strip */}
          {currentServer?.players && currentServer.players.length > 0 && (
            <div className="px-3 py-1.5 bg-[var(--bg-channels)] border-b border-[var(--border-subtle)] flex items-center gap-1.5 flex-wrap flex-shrink-0">
              <span className="text-[10px] font-bold text-emerald-400 flex items-center gap-1 mr-1">
                <Users className="w-3 h-3" /> Players:
              </span>
              {currentServer.players.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => {
                    setInputMode('rcon');
                    setCommandInput(`/tell ${p} `);
                  }}
                  className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/15 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/30 cursor-pointer"
                >
                  🟢 {p}
                </button>
              ))}
            </div>
          )}

          {/* Console Output Screen */}
          <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-4 font-mono text-xs space-y-1 bg-[var(--bg-popout)] text-[var(--text-normal)] select-text">
            {logs.map(log => (
              <div
                key={log.id}
                className={`leading-relaxed break-all ${
                  log.message.startsWith('>')
                    ? 'text-[var(--text-link)] font-bold'
                    : log.message.includes('ERROR')
                    ? 'text-[var(--status-dnd)]'
                    : log.message.includes('WARN')
                    ? 'text-[var(--status-idle)]'
                    : 'text-[var(--status-online)]'
                }`}
              >
                <span className="text-[var(--text-muted)] text-[10px] select-none mr-2">
                  [{new Date(log.timestamp).toLocaleTimeString()}]
                </span>
                <span>{log.message}</span>
              </div>
            ))}
            <div ref={logsEndRef} />
          </div>

          {/* Quick Command Pills */}
          <div className="px-3 py-1.5 bg-[var(--bg-channels)] border-t border-[var(--border-subtle)] flex items-center gap-1.5 flex-wrap flex-shrink-0">
            <span className="text-[10px] text-[var(--text-muted)] uppercase font-bold">Quick:</span>
            {QUICK_COMMANDS.map(q => (
              <button
                key={q}
                type="button"
                onClick={() => setCommandInput(q)}
                className="text-[11px] px-2 py-0.5 rounded bg-[var(--bg-userpanel)] hover:bg-emerald-500/20 text-[var(--text-normal)] hover:text-emerald-300 border border-[var(--border-subtle)] font-mono cursor-pointer transition-colors"
              >
                /{q}
              </button>
            ))}
          </div>

          {/* Command / Chat Prompt Input */}
          <form onSubmit={handleRunCommand} className="p-2.5 sm:p-3 bg-[var(--bg-userpanel)] border-t border-[var(--border-subtle)] flex items-center gap-2 flex-shrink-0">
            <button
              type="button"
              onClick={() => setInputMode((m) => (m === 'chat' ? 'rcon' : 'chat'))}
              className={`px-2 py-1 rounded text-[10px] font-bold flex items-center gap-1 cursor-pointer flex-shrink-0 ${
                inputMode === 'chat'
                  ? 'bg-emerald-600 text-white'
                  : 'bg-[#5865f2] text-white'
              }`}
              title="Toggle between In-Game Chat (say) and RCON Command"
            >
              {inputMode === 'chat' ? <MessageSquare className="w-3 h-3" /> : <Terminal className="w-3 h-3" />}
              <span>{inputMode === 'chat' ? 'Chat' : 'RCON'}</span>
            </button>
            <input
              type="text"
              aria-label="Minecraft RCON command or chat"
              placeholder={
                inputMode === 'chat'
                  ? 'Chat with in-game players (or prefix / for RCON command)...'
                  : 'Type server command (e.g. /say Hello, /time set day, /tps)...'
              }
              value={commandInput}
              onChange={e => setCommandInput(e.target.value)}
              className="flex-1 min-w-0 bg-[var(--bg-message-input)] border border-[var(--border-subtle)] rounded-lg px-3 py-1.5 text-xs text-[var(--text-header)] placeholder:text-[var(--text-muted)] font-mono outline-none focus:border-emerald-400"
              autoFocus
            />
            <button
              type="submit"
              disabled={isExecuting}
              className="px-4 py-1.5 bg-[var(--discord-blurple)] hover:bg-[var(--discord-blurple-hover)] text-white rounded-lg text-xs font-bold transition-all shadow-md flex items-center gap-1.5 cursor-pointer disabled:opacity-50 flex-shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Execute</span>
            </button>
          </form>
        </div>
          </div>
        )}
      </div>
    </div>
  );
};
