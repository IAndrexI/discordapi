import React, { useEffect, useState } from 'react';
import { X, Bot, Play, Trash2, Plus, Globe } from 'lucide-react';
import { activityTracker } from '../services/activityTracker';

interface CustomBot {
  id: string;
  name: string;
  accentColor: string;
  trigger: string;
  triggerType: 'prefix' | 'keyword';
  apiUrl: string;
  method: string;
  headersJson?: string;
  bodyTemplate?: string;
  responseTemplate: string;
  enabled: boolean;
}

interface BotBuilderModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeRoomId?: string | null;
}

const TEMPLATES = [
  {
    name: 'GitHub Repo Lookup',
    trigger: '!gh',
    apiUrl: 'https://api.github.com/repos/{{raw_query}}',
    method: 'GET',
    responseTemplate: '⭐ **{{full_name}}** — {{description}}\nStars: `{{stargazers_count}}` • Forks: `{{forks_count}}`',
    accentColor: '#5865f2',
  },
  {
    name: 'Crypto Price Bot',
    trigger: '!price',
    apiUrl: 'https://api.coingecko.com/api/v3/simple/price?ids={{query}}&vs_currencies=usd',
    method: 'GET',
    responseTemplate: '💰 Live Price Response:\n```json\n{{text}}\n```',
    accentColor: '#23a55a',
  },
  {
    name: 'Advice Slip Bot',
    trigger: '!advice',
    apiUrl: 'https://api.adviceslip.com/advice',
    method: 'GET',
    responseTemplate: '💡 {{slip.advice}}',
    accentColor: '#f0b232',
  },
];

export const BotBuilderModal: React.FC<BotBuilderModalProps> = ({
  isOpen,
  onClose,
  activeRoomId,
}) => {
  const [bots, setBots] = useState<CustomBot[]>([]);
  const [name, setName] = useState('');
  const [trigger, setTrigger] = useState('!api');
  const [apiUrl, setApiUrl] = useState('');
  const [method, setMethod] = useState('GET');
  const [responseTemplate, setResponseTemplate] = useState('{{text}}');
  const [accentColor, setAccentColor] = useState('#5865f2');
  const [testQuery, setTestQuery] = useState('facebook/react');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const loadBots = async () => {
    try {
      const res = await fetch('/api/bots');
      if (res.ok) {
        const data = await res.json();
        setBots(Array.isArray(data.bots) ? data.bots : []);
      }
    } catch {
      // Ignore
    }
  };

  useEffect(() => {
    if (isOpen) void loadBots();
  }, [isOpen]);

  const handleSaveBot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !apiUrl.trim()) return;
    const res = await fetch('/api/bots', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: name.trim(),
        trigger: trigger.trim() || '!api',
        triggerType: 'prefix',
        apiUrl: apiUrl.trim(),
        method,
        responseTemplate,
        accentColor,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.bot) {
        setBots((prev) => [data.bot, ...prev.filter((b) => b.id !== data.bot.id)]);
        activityTracker.recordBotCreated();
        setName('');
        setApiUrl('');
        setStatusMsg(`Saved bot "${data.bot.name}"! Type "${data.bot.trigger}" in chat to run it.`);
      }
    }
  };

  const handleTestBot = async (botId: string) => {
    setStatusMsg('Running API request...');
    const res = await fetch(`/api/bots/${encodeURIComponent(botId)}/trigger`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomId: activeRoomId, query: testQuery }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      setStatusMsg(activeRoomId ? 'Bot executed and posted embed to active chat!' : `Response: ${data.rendered}`);
    } else {
      setStatusMsg(`Error: ${data.error || 'Failed'}`);
    }
  };

  const handleDeleteBot = async (id: string) => {
    const res = await fetch(`/api/bots/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (res.ok) setBots((prev) => prev.filter((b) => b.id !== id));
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4 backdrop-blur-sm"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="w-full max-w-3xl max-h-[88vh] bg-[var(--bg-channels)] border border-[var(--border-subtle)] rounded-xl shadow-2xl flex flex-col overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between bg-[var(--bg-userpanel)]">
          <div className="flex items-center gap-2.5">
            <Bot className="w-5 h-5 text-[#5865f2]" />
            <div>
              <h2 className="text-sm font-bold text-[var(--text-header)]">Custom Bot &amp; External API Studio</h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                Connect any website or REST API to chat triggers (!cmd, /cmd) with rich Discord embeds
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
          {/* Starter Templates */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold text-[var(--text-muted)]">Templates:</span>
            {TEMPLATES.map((t) => (
              <button
                key={t.name}
                type="button"
                onClick={() => {
                  setName(t.name);
                  setTrigger(t.trigger);
                  setApiUrl(t.apiUrl);
                  setMethod(t.method);
                  setResponseTemplate(t.responseTemplate);
                  setAccentColor(t.accentColor);
                }}
                className="px-2.5 py-1 rounded-md bg-[var(--bg-chat)] hover:bg-[#5865f2]/20 border border-[var(--border-subtle)] text-xs text-[var(--text-normal)] cursor-pointer"
              >
                + {t.name}
              </button>
            ))}
          </div>

          {statusMsg && (
            <div className="p-2.5 rounded-lg bg-[#5865f2]/15 border border-[#5865f2]/40 text-xs text-[#c9cdfb]">
              {statusMsg}
            </div>
          )}

          {/* Create Bot Form */}
          <form onSubmit={handleSaveBot} className="p-4 rounded-xl bg-[var(--bg-chat)] border border-[var(--border-subtle)] space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Bot Name (e.g. GitHub Bot)"
                className="px-3 py-2 rounded-md bg-[var(--bg-message-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-header)] outline-none"
              />
              <input
                type="text"
                value={trigger}
                onChange={(e) => setTrigger(e.target.value)}
                placeholder="Trigger (e.g. !gh)"
                className="px-3 py-2 rounded-md bg-[var(--bg-message-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-header)] outline-none font-mono"
              />
              <div className="flex items-center gap-2">
                <select
                  value={method}
                  onChange={(e) => setMethod(e.target.value)}
                  className="flex-1 px-3 py-2 rounded-md bg-[var(--bg-message-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-header)] outline-none"
                >
                  <option value="GET">GET</option>
                  <option value="POST">POST</option>
                </select>
                <input
                  type="color"
                  value={accentColor}
                  onChange={(e) => setAccentColor(e.target.value)}
                  title="Embed Accent Color"
                  className="w-9 h-8 rounded cursor-pointer bg-transparent"
                />
              </div>
            </div>
            <div className="flex items-center gap-2 px-3 py-2 rounded-md bg-[var(--bg-message-input)] border border-[var(--border-subtle)]">
              <Globe className="w-3.5 h-3.5 text-[var(--text-muted)]" />
              <input
                type="url"
                value={apiUrl}
                onChange={(e) => setApiUrl(e.target.value)}
                placeholder="https://api.example.com/endpoint?q={{query}}"
                className="flex-1 bg-transparent outline-none text-xs text-[var(--text-header)] font-mono"
              />
            </div>
            <textarea
              value={responseTemplate}
              onChange={(e) => setResponseTemplate(e.target.value)}
              rows={2}
              placeholder="Response template using {{json.field}} or {{text}}"
              className="w-full px-3 py-2 rounded-md bg-[var(--bg-message-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-header)] font-mono outline-none"
            />
            <div className="flex justify-end">
              <button
                type="submit"
                className="px-4 py-1.5 rounded-md bg-[#5865f2] hover:bg-[#4752c4] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Save Custom Bot</span>
              </button>
            </div>
          </form>

          {/* Optional Discord Console / Game Activity Bot & Plugin */}
          <div className="p-4 rounded-xl bg-gradient-to-r from-[#5865f2]/15 to-emerald-500/10 border border-[#5865f2]/35 space-y-2">
            <div className="text-xs font-bold text-[var(--text-header)] flex items-center justify-between">
              <span>🎮 Optional Discord Console &amp; Game Activity Reader (PS5 / Xbox / PC)</span>
              <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300">Auto-Synced</span>
            </div>
            <p className="text-[11px] text-[var(--text-muted)]">
              Protutech automatically reads your Discord game activity (including PS5/Xbox GTA V, etc.) when connected. Want a standalone Discord bot to relay activity from any server? Download it below:
            </p>
            <div className="flex items-center gap-2 flex-wrap pt-1">
              <button
                type="button"
                onClick={async () => {
                  const res = await fetch('/api/activity/discord-webhook').then(r => r.json()).catch(() => ({}));
                  const secret = res?.secret || 'YOUR_SECRET';
                  const code = `// Protutech Discord Console/Game Activity Relay Bot\nconst { Client, GatewayIntentBits } = require('discord.js');\nconst client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildPresences] });\nclient.on('presenceUpdate', async (_, np) => {\n  const game = np?.activities?.find(a => a.type === 0);\n  if (!game) return;\n  await fetch('http://127.0.0.1:4175/api/activity/discord-webhook', {\n    method: 'POST',\n    headers: { 'Content-Type': 'application/json' },\n    body: JSON.stringify({ secret: '${secret}', userId: np.userId, username: np.user?.username, gameName: game.name, platform: game.platform || 'console', details: game.details || '', state: game.state || '' })\n  });\n});\nclient.login(process.env.DISCORD_BOT_TOKEN);`;
                  const blob = new Blob([code], { type: 'application/javascript' });
                  const a = document.createElement('a');
                  a.href = URL.createObjectURL(blob);
                  a.download = 'discord-activity-bot.js';
                  a.click();
                  setStatusMsg('Downloaded discord-activity-bot.js! Run with DISCORD_BOT_TOKEN=... node discord-activity-bot.js');
                }}
                className="px-3 py-1.5 rounded bg-[#5865f2] hover:bg-[#4752c4] text-white text-xs font-semibold cursor-pointer"
              >
                Download Discord Activity Bot (.js)
              </button>
            </div>
          </div>

          {/* Active Bots List */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[var(--text-muted)] uppercase tracking-wider">
                Configured Bots ({bots.length})
              </span>
              <input
                type="text"
                value={testQuery}
                onChange={(e) => setTestQuery(e.target.value)}
                placeholder="Test query..."
                className="px-2.5 py-1 rounded bg-[var(--bg-message-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-header)] outline-none w-44"
              />
            </div>
            {bots.map((b) => (
              <div
                key={b.id}
                className="p-3 rounded-lg bg-[var(--bg-chat)] border border-[var(--border-subtle)] flex items-center justify-between gap-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: b.accentColor }} />
                    <span className="text-xs font-bold text-[var(--text-header)]">{b.name}</span>
                    <code className="text-[10px] px-1.5 py-0.2 rounded bg-[#5865f2]/20 text-[#c9cdfb] font-mono">
                      {b.trigger}
                    </code>
                  </div>
                  <div className="text-[10px] font-mono text-[var(--text-muted)] truncate mt-1">{b.apiUrl}</div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleTestBot(b.id)}
                    className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <Play className="w-3 h-3" />
                    <span>Test</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteBot(b.id)}
                    className="p-1.5 rounded hover:bg-rose-500/20 text-[var(--text-muted)] hover:text-rose-400 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
