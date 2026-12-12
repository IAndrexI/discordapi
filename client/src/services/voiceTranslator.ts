export interface VoiceTranslatorConfig {
  enabled: boolean; // Off by default — only visible if user enables it
  sourceLang: string;
  targetLang: string;
  showOriginal: boolean;
}

export interface TranslatedCaption {
  id: string;
  original: string;
  translated: string;
  timestamp: number;
  isFinal: boolean;
}

export const TRANSLATOR_LANGUAGES = [
  { code: 'en-US', label: 'English' },
  { code: 'es-ES', label: 'Spanish' },
  { code: 'ja-JP', label: 'Japanese' },
  { code: 'ko-KR', label: 'Korean' },
  { code: 'fr-FR', label: 'French' },
  { code: 'de-DE', label: 'German' },
  { code: 'zh-CN', label: 'Chinese' },
  { code: 'pt-BR', label: 'Portuguese' },
  { code: 'ru-RU', label: 'Russian' },
  { code: 'ar-SA', label: 'Arabic' },
  { code: 'hi-IN', label: 'Hindi' },
  { code: 'it-IT', label: 'Italian' },
  { code: 'vi-VN', label: 'Vietnamese' },
  { code: 'tl-PH', label: 'Tagalog' },
];

const STORAGE_KEY = 'protutech_voice_translator_v1';

function loadConfig(): VoiceTranslatorConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      return {
        enabled: Boolean(p.enabled),
        sourceLang: p.sourceLang || 'es-ES',
        targetLang: p.targetLang || 'en-US',
        showOriginal: p.showOriginal !== false,
      };
    }
  } catch {
    // Ignore
  }
  return { enabled: false, sourceLang: 'es-ES', targetLang: 'en-US', showOriginal: true };
}

class VoiceTranslatorService {
  private config: VoiceTranslatorConfig = loadConfig();
  private captions: TranslatedCaption[] = [];
  private isListening = false;
  private recognition: unknown = null;
  private listeners = new Set<() => void>();

  private notify() {
    this.listeners.forEach((cb) => cb());
  }

  public subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  public getConfig(): VoiceTranslatorConfig {
    return { ...this.config };
  }

  public getCaptions(): TranslatedCaption[] {
    return [...this.captions];
  }

  public getIsListening(): boolean {
    return this.isListening;
  }

  public updateConfig(patch: Partial<VoiceTranslatorConfig>) {
    this.config = { ...this.config, ...patch };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.config));
    } catch {
      // Ignore
    }
    if (!this.config.enabled && this.isListening) {
      this.stopListening();
    }
    this.notify();
  }

  public toggleEnabled(): boolean {
    const next = !this.config.enabled;
    this.updateConfig({ enabled: next });
    return next;
  }

  public clearCaptions() {
    this.captions = [];
    this.notify();
  }

  public startListening() {
    if (this.isListening || typeof window === 'undefined') return;
    const SR =
      (window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;
    if (!SR) return;

    const rec = new SR() as {
      continuous: boolean;
      interimResults: boolean;
      lang: string;
      onresult: ((ev: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
      onerror: (() => void) | null;
      onend: (() => void) | null;
      start: () => void;
      stop: () => void;
    };
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = this.config.sourceLang || 'en-US';
    rec.onresult = (ev) => {
      const idx = ev.results.length - 1;
      if (idx < 0) return;
      const res = ev.results[idx];
      const text = String(res[0]?.transcript || '').trim();
      if (!text) return;
      const isFinal = Boolean(res.isFinal);
      const id = `cap_${idx}`;
      void this.translateAndPush(id, text, isFinal);
    };
    rec.onerror = () => {
      this.isListening = false;
      this.notify();
    };
    rec.onend = () => {
      if (this.isListening && this.config.enabled) {
        try {
          rec.start();
        } catch {
          this.isListening = false;
          this.notify();
        }
      }
    };
    try {
      rec.start();
      this.recognition = rec;
      this.isListening = true;
      this.notify();
    } catch {
      this.isListening = false;
    }
  }

  public stopListening() {
    this.isListening = false;
    try {
      (this.recognition as { stop?: () => void } | null)?.stop?.();
    } catch {
      // Ignore
    }
    this.recognition = null;
    this.notify();
  }

  private async translateAndPush(id: string, original: string, isFinal: boolean) {
    let translated = original;
    const fromCode = this.config.sourceLang.split('-')[0];
    const toCode = this.config.targetLang.split('-')[0];
    if (isFinal && fromCode !== toCode) {
      try {
        const res = await fetch('/api/translate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: original, from: fromCode, to: toCode }),
        });
        if (res.ok) {
          const d = await res.json();
          if (d?.translatedText) translated = d.translatedText;
        }
      } catch {
        // Keep original
      }
    }
    const entry: TranslatedCaption = { id, original, translated, timestamp: Date.now(), isFinal };
    const existingIdx = this.captions.findIndex((c) => c.id === id);
    if (existingIdx >= 0) {
      this.captions[existingIdx] = entry;
    } else {
      this.captions = [...this.captions.slice(-11), entry];
    }
    this.notify();
  }
}

export const voiceTranslator = new VoiceTranslatorService();
