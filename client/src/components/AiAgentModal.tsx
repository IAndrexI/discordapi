import React, { useState, useEffect, useRef } from 'react';
import {
  Bot,
  X,
  Send,
  Settings,
  Trash2,
  Share2,
  Copy,
  Check,
  RefreshCw,
  Server,
  Cloud,
  Sparkles,
  Eye,
  EyeOff,
} from 'lucide-react';
import {
  aiAgent,
  AI_PROVIDER_PRESETS,
  type AiAgentConfig,
  type AiChatMessage,
} from '../services/aiAgent';

export interface AiAgentModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeRoomName?: string;
  recentRoomContext?: string;
  onShareToChat?: (text: string) => void;
}

export const AiAgentModal: React.FC<AiAgentModalProps> = ({
  isOpen,
  onClose,
  activeRoomName,
  recentRoomContext,
  onShareToChat,
}) => {
  const [config, setConfig] = useState<AiAgentConfig>(() => aiAgent.getConfig());
  const [history, setHistory] = useState<AiChatMessage[]>(() => aiAgent.getHistory());
  const [tab, setTab] = useState<'chat' | 'config'>(() => (aiAgent.getConfig().enabled ? 'chat' : 'config'));
  const [prompt, setPrompt] = useState('');
  const [isAsking, setIsAsking] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [useContext, setUseContext] = useState<boolean>(() => aiAgent.getConfig().includeRoomContext);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [testStatus, setTestStatus] = useState<string>('');
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    return aiAgent.subscribe(() => {
      setConfig(aiAgent.getConfig());
      setHistory(aiAgent.getHistory());
    });
  }, []);

  useEffect(() => {
    if (isOpen && tab === 'chat') {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [isOpen, tab, history.length]);

  if (!isOpen) return null;

  const activePreset = AI_PROVIDER_PRESETS.find(p => p.id === config.provider) || AI_PROVIDER_PRESETS[0];

  const handleAsk = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const q = prompt.trim();
    if (!q || isAsking) return;
    setErrorMsg('');
    setPrompt('');
    setIsAsking(true);
    try {
      const res = await aiAgent.ask(q, {
        contextText: useContext && recentRoomContext ? recentRoomContext : undefined,
      });
      if (!res.ok) {
        setErrorMsg(res.error || 'Failed to get response from AI Agent.');
      }
    } finally {
      setIsAsking(false);
    }
  };

  const handleFetchModels = async () => {
    setFetchingModels(true);
    setTestStatus('');
    try {
      const res = await aiAgent.fetchAvailableModels(config);
      if (res.ok && res.models.length > 0) {
        setAvailableModels(res.models);
        setTestStatus(`Found ${res.models.length} models ✓`);
      } else {
        setTestStatus(res.error || 'No models returned (you can still type any model name).');
      }
    } finally {
      setFetchingModels(false);
    }
  };

  const handleTestConnection = async () => {
    setTestStatus('Testing connection...');
    const res = await aiAgent.ask('Reply with only: Connected!', {
      saveToHistory: false,
      overrideConfig: config,
    });
    if (res.ok) {
      setTestStatus(`✓ Connected (${res.model || config.model}): ${res.reply?.slice(0, 60)}`);
    } else {
      setTestStatus(`✕ ${res.error || 'Connection failed'}`);
    }
  };

  return (
    <div className="fixed inset-0 z-[9850] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-3xl h-[82vh] bg-[var(--bg-modal)] border border-[var(--border-subtle)] rounded-xl shadow-2xl flex flex-col overflow-hidden text-xs text-[var(--text-normal)]">
        {/* Header */}
        <div className="px-4 py-3 bg-[var(--bg-channels)] border-b border-[var(--border-subtle)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-indigo-500/20 border border-indigo-400/40 flex items-center justify-center text-indigo-300 flex-shrink-0">
              <Bot className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="font-bold text-sm text-[var(--text-header)] flex items-center gap-2">
                <span>AI Agent</span>
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                    config.enabled
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'bg-white/10 text-[var(--text-muted)]'
                  }`}
                >
                  {config.enabled ? `${activePreset.name} • ${config.model}` : 'Optional (Off)'}
                </span>
              </div>
              <div className="text-[11px] text-[var(--text-muted)] truncate">
                Supports Self-Hosted (Ollama, LM Studio, vLLM, LocalAI) &amp; Cloud APIs (Gemini, OpenAI, Claude, OpenRouter, Groq, xAI, DeepSeek)
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-shrink-0">
            <div className="flex bg-[var(--bg-servers)] p-0.5 rounded-lg border border-[var(--border-subtle)]">
              <button
                type="button"
                onClick={() => setTab('chat')}
                className={`px-2.5 py-1 rounded-md font-bold cursor-pointer ${
                  tab === 'chat'
                    ? 'bg-[var(--discord-blurple)] text-white'
                    : 'text-[var(--text-muted)] hover:text-white'
                }`}
              >
                Ask AI
              </button>
              <button
                type="button"
                onClick={() => setTab('config')}
                className={`px-2.5 py-1 rounded-md font-bold flex items-center gap-1 cursor-pointer ${
                  tab === 'config'
                    ? 'bg-[var(--discord-blurple)] text-white'
                    : 'text-[var(--text-muted)] hover:text-white'
                }`}
              >
                <Settings className="w-3 h-3" />
                <span>Connect</span>
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-md hover:bg-white/10 text-[var(--text-muted)] hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        {tab === 'config' ? (
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {/* Master Optional Toggle */}
            <div className="p-3.5 rounded-xl bg-[var(--bg-channels)] border border-[var(--border-subtle)] flex items-center justify-between gap-3">
              <div>
                <div className="font-bold text-sm text-[var(--text-header)]">
                  Enable AI Agent Integration (Optional)
                </div>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Connect your own API key or self-hosted local/LAN LLM. Also unlocks <code className="text-cyan-300">/ai</code> and <code className="text-cyan-300">@ai</code> directly inside chats.
                </p>
              </div>
              <button
                type="button"
                onClick={() => aiAgent.updateConfig({ enabled: !config.enabled })}
                className={`px-4 py-1.5 rounded-lg font-bold cursor-pointer transition-colors ${
                  config.enabled
                    ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                    : 'bg-white/10 hover:bg-white/20 text-[var(--text-normal)]'
                }`}
              >
                {config.enabled ? 'Enabled ✓' : 'Enable AI'}
              </button>
            </div>

            {/* Provider Selector: Self-Hosted vs Cloud APIs */}
            <div className="space-y-2.5">
              <div className="flex items-center gap-1.5 font-bold text-[11px] uppercase tracking-wider text-cyan-300">
                <Server className="w-3.5 h-3.5" />
                <span>Self-Hosted / Local / Proxmox</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {AI_PROVIDER_PRESETS.filter(p => p.category === 'self-hosted').map(p => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      aiAgent.selectProvider(p.id);
                      setAvailableModels([]);
                      setTestStatus('');
                    }}
                    className={`p-2.5 rounded-lg border text-left cursor-pointer transition-colors ${
                      config.provider === p.id
                        ? 'bg-cyan-500/15 border-cyan-400 text-white'
                        : 'bg-[var(--bg-channels)] border-[var(--border-subtle)] hover:border-white/25'
                    }`}
                  >
                    <div className="font-bold text-xs">{p.name}</div>
                    <div className="text-[10px] text-[var(--text-muted)] mt-0.5 line-clamp-2">
                      {p.description}
                    </div>
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5 font-bold text-[11px] uppercase tracking-wider text-indigo-300 pt-2">
                <Cloud className="w-3.5 h-3.5" />
                <span>Cloud APIs</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {AI_PROVIDER_PRESETS.filter(p => p.category === 'cloud').map(p => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      aiAgent.selectProvider(p.id);
                      setAvailableModels([]);
                      setTestStatus('');
                    }}
                    className={`p-2.5 rounded-lg border text-left cursor-pointer transition-colors ${
                      config.provider === p.id
                        ? 'bg-indigo-500/20 border-indigo-400 text-white'
                        : 'bg-[var(--bg-channels)] border-[var(--border-subtle)] hover:border-white/25'
                    }`}
                  >
                    <div className="font-bold text-xs truncate">{p.name}</div>
                    <div className="text-[10px] text-[var(--text-muted)] mt-0.5 truncate">
                      {p.defaultModel}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* Connection Details */}
            <div className="p-3.5 rounded-xl bg-[var(--bg-channels)] border border-[var(--border-subtle)] space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-[var(--text-muted)] mb-1">
                    API Base URL / Self-Host Endpoint
                  </label>
                  <input
                    type="text"
                    value={config.baseUrl}
                    onChange={e => aiAgent.updateConfig({ baseUrl: e.target.value })}
                    placeholder={activePreset.defaultBaseUrl}
                    className="w-full bg-[var(--bg-servers)] border border-[var(--border-subtle)] rounded-lg px-2.5 py-1.5 text-white font-mono text-[11px] outline-none focus:border-indigo-400"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-[var(--text-muted)] mb-1">
                    API Key {activePreset.requiresKey ? '(Required)' : '(Optional for Self-Host)'}
                  </label>
                  <div className="relative flex items-center">
                    <input
                      type={showKey ? 'text' : 'password'}
                      value={config.apiKey}
                      onChange={e => aiAgent.updateConfig({ apiKey: e.target.value })}
                      placeholder={activePreset.requiresKey ? 'sk-... / AIza...' : 'Optional Bearer token'}
                      className="w-full bg-[var(--bg-servers)] border border-[var(--border-subtle)] rounded-lg pl-2.5 pr-8 py-1.5 text-white font-mono text-[11px] outline-none focus:border-indigo-400"
                    />
                    <button
                      type="button"
                      onClick={() => setShowKey(s => !s)}
                      className="absolute right-2 text-[var(--text-muted)] hover:text-white cursor-pointer"
                    >
                      {showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[10px] font-bold uppercase text-[var(--text-muted)]">
                      Model Name
                    </label>
                    <button
                      type="button"
                      disabled={fetchingModels}
                      onClick={() => void handleFetchModels()}
                      className="text-[10px] font-bold text-cyan-300 hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <RefreshCw className={`w-3 h-3 ${fetchingModels ? 'animate-spin' : ''}`} />
                      <span>Fetch Models</span>
                    </button>
                  </div>
                  <input
                    type="text"
                    value={config.model}
                    onChange={e => aiAgent.updateConfig({ model: e.target.value })}
                    placeholder={activePreset.defaultModel}
                    className="w-full bg-[var(--bg-servers)] border border-[var(--border-subtle)] rounded-lg px-2.5 py-1.5 text-white font-mono text-[11px] outline-none focus:border-indigo-400"
                  />
                  {availableModels.length > 0 && (
                    <select
                      value={config.model}
                      onChange={e => aiAgent.updateConfig({ model: e.target.value })}
                      className="mt-1.5 w-full bg-[var(--bg-servers)] border border-[var(--border-subtle)] rounded-lg px-2 py-1 text-[11px] text-white"
                    >
                      {availableModels.map(m => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-[var(--text-muted)] mb-1">
                    System Prompt (Agent Personality)
                  </label>
                  <input
                    type="text"
                    value={config.systemPrompt}
                    onChange={e => aiAgent.updateConfig({ systemPrompt: e.target.value })}
                    className="w-full bg-[var(--bg-servers)] border border-[var(--border-subtle)] rounded-lg px-2.5 py-1.5 text-white text-[11px] outline-none focus:border-indigo-400"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)]">
                <label className="flex items-center gap-2 cursor-pointer text-[11px]">
                  <input
                    type="checkbox"
                    checked={config.allowSlashAiInChat}
                    onChange={e => aiAgent.updateConfig({ allowSlashAiInChat: e.target.checked })}
                    className="accent-[var(--discord-blurple)]"
                  />
                  <span>Allow <code className="text-cyan-300">/ai</code> &amp; <code className="text-cyan-300">@ai</code> commands directly in chat</span>
                </label>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleTestConnection()}
                    className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white font-bold cursor-pointer"
                  >
                    Test Connection
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      aiAgent.updateConfig({ enabled: true });
                      setTab('chat');
                    }}
                    className="px-3.5 py-1.5 rounded-lg bg-[var(--discord-blurple)] hover:bg-[var(--discord-blurple-hover)] text-white font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Save &amp; Ask AI</span>
                  </button>
                </div>
              </div>

              {testStatus && (
                <div className="text-[11px] font-mono px-2.5 py-1.5 rounded bg-black/30 text-cyan-200">
                  {testStatus}
                </div>
              )}
            </div>
          </div>
        ) : (
          <>
            {/* Chat Viewport */}
            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {history.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center p-6 space-y-2 text-[var(--text-muted)]">
                  <Bot className="w-10 h-10 text-indigo-400 opacity-80" />
                  <div className="text-sm font-bold text-[var(--text-header)]">
                    Ask {config.model || 'your AI Agent'} anything
                  </div>
                  <p className="text-xs max-w-sm">
                    Connected to <strong>{activePreset.name}</strong>. You can also type{' '}
                    <code className="text-cyan-300">/ai your question</code> directly inside any chat!
                  </p>
                </div>
              ) : (
                history.map(msg => (
                  <div
                    key={msg.id}
                    className={`flex flex-col gap-1 ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className={`max-w-[85%] rounded-xl px-3.5 py-2.5 whitespace-pre-wrap break-words text-[13px] leading-relaxed ${
                        msg.role === 'user'
                          ? 'bg-[var(--discord-blurple)] text-white'
                          : 'bg-[var(--bg-channels)] border border-[var(--border-subtle)] text-[var(--text-normal)]'
                      }`}
                    >
                      {msg.content}
                    </div>
                    {msg.role === 'assistant' && (
                      <div className="flex items-center gap-2 px-1 text-[10px] text-[var(--text-muted)]">
                        {msg.model && <span className="font-mono">{msg.model}</span>}
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(msg.content).catch(() => {});
                            setCopiedId(msg.id);
                            window.setTimeout(() => setCopiedId(null), 1500);
                          }}
                          className="hover:text-white flex items-center gap-0.5 cursor-pointer"
                        >
                          {copiedId === msg.id ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                          <span>{copiedId === msg.id ? 'Copied' : 'Copy'}</span>
                        </button>
                        {onShareToChat && (
                          <button
                            type="button"
                            onClick={() => {
                              onShareToChat(`🤖 **AI (${msg.model || config.model}):**\n${msg.content}`);
                              onClose();
                            }}
                            className="hover:text-emerald-300 flex items-center gap-0.5 cursor-pointer"
                          >
                            <Share2 className="w-3 h-3" />
                            <span>Share to #{activeRoomName || 'chat'}</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))
              )}
              {isAsking && (
                <div className="text-xs text-indigo-300 animate-pulse px-2">
                  🤖 Thinking ({config.model})...
                </div>
              )}
              {errorMsg && (
                <div className="p-2.5 rounded-lg bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs">
                  {errorMsg}
                </div>
              )}
              <div ref={bottomRef} />
            </div>

            {/* Bottom Input Bar */}
            <form
              onSubmit={e => void handleAsk(e)}
              className="p-3 bg-[var(--bg-channels)] border-t border-[var(--border-subtle)] space-y-2"
            >
              <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={useContext}
                    onChange={e => {
                      setUseContext(e.target.checked);
                      aiAgent.updateConfig({ includeRoomContext: e.target.checked });
                    }}
                    className="accent-[var(--discord-blurple)]"
                  />
                  <span>Include recent #{activeRoomName || 'chat'} messages as context</span>
                </label>
                {history.length > 0 && (
                  <button
                    type="button"
                    onClick={() => aiAgent.clearHistory()}
                    className="text-rose-300 hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Clear</span>
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={prompt}
                  onChange={e => setPrompt(e.target.value)}
                  placeholder={`Ask ${config.model || 'AI Agent'} a question...`}
                  className="flex-1 bg-[var(--bg-servers)] border border-[var(--border-subtle)] rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-indigo-400"
                />
                <button
                  type="submit"
                  disabled={!prompt.trim() || isAsking}
                  className="px-3.5 py-2 rounded-lg bg-[var(--discord-blurple)] hover:bg-[var(--discord-blurple-hover)] disabled:opacity-50 text-white font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Ask</span>
                </button>
              </div>
            </form>
          </>
        )}
      </div>
    </div>
  );
};
