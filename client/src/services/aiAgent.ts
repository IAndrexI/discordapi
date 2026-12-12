import { matrix } from './matrix';

export type AiProviderId =
  | 'ollama'
  | 'lmstudio'
  | 'custom'
  | 'gemini'
  | 'openai'
  | 'anthropic'
  | 'openrouter'
  | 'groq'
  | 'xai'
  | 'deepseek'
  | 'mistral'
  | 'perplexity'
  | 'together'
  | 'github';

export interface AiProviderPreset {
  id: AiProviderId;
  name: string;
  category: 'self-hosted' | 'cloud';
  defaultBaseUrl: string;
  defaultModel: string;
  requiresKey: boolean;
  description: string;
}

export const AI_PROVIDER_PRESETS: AiProviderPreset[] = [
  {
    id: 'ollama',
    name: 'Ollama (Self-Hosted)',
    category: 'self-hosted',
    defaultBaseUrl: 'http://127.0.0.1:11434',
    defaultModel: 'llama3.2',
    requiresKey: false,
    description: 'Run local or Proxmox/LAN Ollama models completely free & private.',
  },
  {
    id: 'lmstudio',
    name: 'LM Studio (Local)',
    category: 'self-hosted',
    defaultBaseUrl: 'http://127.0.0.1:1234/v1',
    defaultModel: 'local-model',
    requiresKey: false,
    description: 'Connect to LM Studio local OpenAI-compatible server.',
  },
  {
    id: 'custom',
    name: 'Self-Hosted / Custom OpenAI API',
    category: 'self-hosted',
    defaultBaseUrl: 'http://127.0.0.1:8000/v1',
    defaultModel: 'default',
    requiresKey: false,
    description: 'vLLM, llama.cpp, LocalAI, OpenWebUI, KoboldCPP, or any OpenAI-compatible URL.',
  },
  {
    id: 'gemini',
    name: 'Google Gemini API',
    category: 'cloud',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.5-flash',
    requiresKey: true,
    description: 'Google AI Studio / Gemini models (2.5 Flash, 2.5 Pro).',
  },
  {
    id: 'openai',
    name: 'OpenAI API',
    category: 'cloud',
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    requiresKey: true,
    description: 'GPT-4o, GPT-4o-mini, o3-mini, and other OpenAI models.',
  },
  {
    id: 'anthropic',
    name: 'Anthropic Claude API',
    category: 'cloud',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-3-5-sonnet-latest',
    requiresKey: true,
    description: 'Claude 3.7 / 3.5 Sonnet & Haiku via Anthropic Messages API.',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter (200+ Models)',
    category: 'cloud',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'google/gemini-2.5-flash',
    requiresKey: true,
    description: 'One key for 200+ cloud & open-source models.',
  },
  {
    id: 'groq',
    name: 'Groq (Ultra-Fast)',
    category: 'cloud',
    defaultBaseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
    requiresKey: true,
    description: 'Instant-speed Llama 3.3 & Mixtral inference.',
  },
  {
    id: 'xai',
    name: 'xAI Grok API',
    category: 'cloud',
    defaultBaseUrl: 'https://api.x.ai/v1',
    defaultModel: 'grok-2-latest',
    requiresKey: true,
    description: 'xAI Grok models via OpenAI-compatible endpoint.',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek API',
    category: 'cloud',
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    requiresKey: true,
    description: 'DeepSeek-V3 & DeepSeek-R1 reasoning models.',
  },
  {
    id: 'mistral',
    name: 'Mistral AI API',
    category: 'cloud',
    defaultBaseUrl: 'https://api.mistral.ai/v1',
    defaultModel: 'mistral-large-latest',
    requiresKey: true,
    description: 'Mistral Large, Codestral & Ministral models.',
  },
  {
    id: 'perplexity',
    name: 'Perplexity Sonar API',
    category: 'cloud',
    defaultBaseUrl: 'https://api.perplexity.ai',
    defaultModel: 'sonar-pro',
    requiresKey: true,
    description: 'Real-time web-grounded Perplexity Sonar models.',
  },
  {
    id: 'together',
    name: 'Together AI',
    category: 'cloud',
    defaultBaseUrl: 'https://api.together.xyz/v1',
    defaultModel: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
    requiresKey: true,
    description: 'Fast cloud inference for Llama 3.3, Qwen 2.5, and DeepSeek.',
  },
  {
    id: 'github',
    name: 'GitHub Models / Copilot',
    category: 'cloud',
    defaultBaseUrl: 'https://models.inference.ai.azure.com',
    defaultModel: 'gpt-4o',
    requiresKey: true,
    description: 'Use your GitHub / Copilot token for GPT-4o, o3-mini & Claude.',
  },
];

export interface AiAgentConfig {
  enabled: boolean;
  provider: AiProviderId;
  baseUrl: string;
  apiKey: string;
  model: string;
  systemPrompt: string;
  temperature: number;
  allowSlashAiInChat: boolean;
  includeRoomContext: boolean;
}

export interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
  model?: string;
}

const STORAGE_KEY_CONFIG = 'protutech_ai_agent_config_v1';
const STORAGE_KEY_HISTORY = 'protutech_ai_agent_history_v1';

const DEFAULT_CONFIG: AiAgentConfig = {
  enabled: false, // Completely optional — off by default until user enables it
  provider: 'ollama',
  baseUrl: 'http://127.0.0.1:11434',
  apiKey: '',
  model: 'llama3.2',
  systemPrompt: 'You are a helpful, concise AI assistant integrated into Protutech Chat.',
  temperature: 0.7,
  allowSlashAiInChat: true,
  includeRoomContext: true,
};

function resolveProxyBase(): string {
  const custom = (matrix.getCustomServerUrl() || '').replace(/\/+$/, '');
  if (custom) return custom;
  if (typeof window !== 'undefined' && window.location.protocol === 'file:') {
    return 'http://127.0.0.1:4175';
  }
  return '';
}

class AiAgentService {
  private config: AiAgentConfig = this.loadConfig();
  private history: AiChatMessage[] = this.loadHistory();
  private listeners: Set<() => void> = new Set();

  private loadConfig(): AiAgentConfig {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_CONFIG);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<AiAgentConfig>;
        return { ...DEFAULT_CONFIG, ...parsed };
      }
    } catch {
      // Ignore storage errors
    }
    return { ...DEFAULT_CONFIG };
  }

  private loadHistory(): AiChatMessage[] {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_HISTORY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed.slice(-60);
      }
    } catch {
      // Ignore
    }
    return [];
  }

  private saveConfig() {
    try {
      localStorage.setItem(STORAGE_KEY_CONFIG, JSON.stringify(this.config));
    } catch {
      // Ignore
    }
    this.notify();
  }

  private saveHistory() {
    try {
      localStorage.setItem(STORAGE_KEY_HISTORY, JSON.stringify(this.history.slice(-60)));
    } catch {
      // Ignore
    }
    this.notify();
  }

  public subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private notify() {
    this.listeners.forEach(fn => fn());
  }

  public getConfig(): AiAgentConfig {
    return { ...this.config };
  }

  public updateConfig(patch: Partial<AiAgentConfig>) {
    this.config = { ...this.config, ...patch };
    this.saveConfig();
  }

  public selectProvider(providerId: AiProviderId) {
    const preset = AI_PROVIDER_PRESETS.find(p => p.id === providerId);
    if (!preset) return;
    this.config = {
      ...this.config,
      provider: preset.id,
      baseUrl: preset.defaultBaseUrl,
      model: preset.defaultModel,
    };
    this.saveConfig();
  }

  public getHistory(): AiChatMessage[] {
    return [...this.history];
  }

  public clearHistory() {
    this.history = [];
    this.saveHistory();
  }

  public async fetchAvailableModels(
    override?: Partial<AiAgentConfig>
  ): Promise<{ ok: boolean; models: string[]; error?: string }> {
    const cfg = { ...this.config, ...(override || {}) };
    const base = resolveProxyBase();
    try {
      const res = await fetch(`${base}/api/ai/models`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: cfg.provider,
          baseUrl: cfg.baseUrl,
          apiKey: cfg.apiKey,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; models?: string[]; error?: string };
      return {
        ok: Boolean(data.ok),
        models: Array.isArray(data.models) ? data.models : [],
        error: data.error,
      };
    } catch (err) {
      return {
        ok: false,
        models: [],
        error: err instanceof Error ? err.message : 'Failed to fetch models',
      };
    }
  }

  public async ask(
    question: string,
    options?: {
      contextText?: string;
      saveToHistory?: boolean;
      overrideConfig?: Partial<AiAgentConfig>;
    }
  ): Promise<{ ok: boolean; reply?: string; error?: string; model?: string }> {
    const cfg = { ...this.config, ...(options?.overrideConfig || {}) };
    const trimmed = question.trim();
    if (!trimmed) return { ok: false, error: 'Empty question' };

    const saveToHistory = options?.saveToHistory !== false;
    const userMsg: AiChatMessage = {
      id: `ai_u_${Date.now()}`,
      role: 'user',
      content: trimmed,
      timestamp: Date.now(),
    };

    const convo = saveToHistory
      ? [...this.history.slice(-16), userMsg]
      : [userMsg];

    if (saveToHistory) {
      this.history = [...this.history, userMsg];
      this.saveHistory();
    }

    const systemPrompt = options?.contextText
      ? `${cfg.systemPrompt}\n\nRecent chat context:\n${options.contextText}`
      : cfg.systemPrompt;

    const base = resolveProxyBase();
    try {
      const res = await fetch(`${base}/api/ai/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: cfg.provider,
          baseUrl: cfg.baseUrl,
          apiKey: cfg.apiKey,
          model: cfg.model,
          systemPrompt,
          temperature: cfg.temperature,
          messages: convo.map(m => ({ role: m.role, content: m.content })),
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        reply?: string;
        error?: string;
        model?: string;
      };
      if (!data.ok) {
        return { ok: false, error: data.error || 'AI provider returned an error' };
      }
      const reply = String(data.reply || '').trim();
      if (saveToHistory) {
        this.history = [
          ...this.history,
          {
            id: `ai_a_${Date.now()}`,
            role: 'assistant',
            content: reply,
            timestamp: Date.now(),
            model: data.model || cfg.model,
          },
        ];
        this.saveHistory();
      }
      return { ok: true, reply, model: data.model || cfg.model };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Could not connect to AI provider',
      };
    }
  }
}

export const aiAgent = new AiAgentService();
