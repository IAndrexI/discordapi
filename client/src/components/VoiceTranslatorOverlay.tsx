import React, { useEffect, useState } from 'react';
import { Languages, Mic, MicOff, X, Trash2 } from 'lucide-react';
import { voiceTranslator, TRANSLATOR_LANGUAGES } from '../services/voiceTranslator';

export const VoiceTranslatorOverlay: React.FC = () => {
  const [config, setConfig] = useState(() => voiceTranslator.getConfig());
  const [captions, setCaptions] = useState(() => voiceTranslator.getCaptions());
  const [listening, setListening] = useState(() => voiceTranslator.getIsListening());

  useEffect(() => {
    const unsub = voiceTranslator.subscribe(() => {
      setConfig(voiceTranslator.getConfig());
      setCaptions(voiceTranslator.getCaptions());
      setListening(voiceTranslator.getIsListening());
    });
    const onToggle = () => voiceTranslator.toggleEnabled();
    window.addEventListener('protutech:toggle-translator', onToggle);
    return () => {
      unsub();
      window.removeEventListener('protutech:toggle-translator', onToggle);
    };
  }, []);

  if (!config.enabled) return null;

  const latest = captions[captions.length - 1];

  return (
    <div className="fixed bottom-16 left-1/2 -translate-x-1/2 z-[9500] w-[min(36rem,94vw)] rounded-xl bg-[#111214]/95 backdrop-blur-md border border-[#5865f2]/50 shadow-2xl p-3 text-xs text-white select-text">
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/10">
        <div className="flex items-center gap-1.5 font-bold text-[#9aa4ff]">
          <Languages className="w-4 h-4" />
          <span>Live Voice Translator</span>
          <span className="text-[10px] px-1.5 py-0.2 rounded bg-white/10 text-[var(--text-muted)] font-normal">
            Private to you
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <select
            value={config.sourceLang}
            onChange={(e) => voiceTranslator.updateConfig({ sourceLang: e.target.value })}
            className="px-1.5 py-0.5 rounded bg-[#1e1f22] border border-white/10 text-[11px] text-white"
            title="Spoken Language"
          >
            {TRANSLATOR_LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>{l.label}</option>
            ))}
          </select>
          <span className="text-[var(--text-muted)]">→</span>
          <select
            value={config.targetLang}
            onChange={(e) => voiceTranslator.updateConfig({ targetLang: e.target.value })}
            className="px-1.5 py-0.5 rounded bg-[#1e1f22] border border-white/10 text-[11px] text-white"
            title="Translate To"
          >
            {TRANSLATOR_LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>{l.label}</option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => (listening ? voiceTranslator.stopListening() : voiceTranslator.startListening())}
            className={`px-2 py-0.5 rounded text-[11px] font-bold flex items-center gap-1 cursor-pointer ${
              listening ? 'bg-rose-600 text-white' : 'bg-emerald-600 text-white'
            }`}
          >
            {listening ? <MicOff className="w-3 h-3" /> : <Mic className="w-3 h-3" />}
            <span>{listening ? 'Stop' : 'Listen'}</span>
          </button>
          <button
            type="button"
            onClick={() => voiceTranslator.clearCaptions()}
            title="Clear captions"
            className="p-1 rounded hover:bg-white/10 text-[var(--text-muted)] hover:text-white cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => voiceTranslator.updateConfig({ enabled: false })}
            title="Hide Translator"
            className="p-1 rounded hover:bg-white/10 text-[var(--text-muted)] hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
      <div className="pt-2 min-h-[42px] space-y-1">
        {latest ? (
          <>
            <div className="text-sm font-semibold text-white">{latest.translated}</div>
            {config.showOriginal && latest.original !== latest.translated && (
              <div className="text-[11px] text-[var(--text-muted)] italic">{latest.original}</div>
            )}
          </>
        ) : (
          <div className="text-[11px] text-[var(--text-muted)]">
            {listening ? 'Listening for speech...' : 'Click "Listen" to start live voice-to-text translation (runs locally on your PC).'}
          </div>
        )}
      </div>
    </div>
  );
};
