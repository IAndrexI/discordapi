import React, { useCallback, useEffect, useState } from 'react';
import { RotateCcw, Share2, Delete } from 'lucide-react';

const WORDS = [
  'APPLE', 'BRAIN', 'CHAIR', 'DANCE', 'EAGLE', 'FLAME', 'GRAPE', 'HOUSE', 'INPUT', 'JOKER',
  'KNIFE', 'LIGHT', 'MUSIC', 'NIGHT', 'OCEAN', 'PIANO', 'QUEST', 'RIVER', 'SMILE', 'TRAIN',
  'ULTRA', 'VOICE', 'WATER', 'YOUTH', 'ZEBRA', 'AUDIO', 'BLAZE', 'CLOUD', 'DREAM', 'EMBER',
  'FROST', 'GHOST', 'HEART', 'IMAGE', 'JUICE', 'KARMA', 'LASER', 'MAGIC', 'NOBLE', 'ORBIT',
  'PIXEL', 'QUICK', 'RADIO', 'SOLAR', 'TIGER', 'UNITY', 'VIVID', 'WORLD', 'XENON', 'YIELD',
  'STORM', 'SPACE', 'SPARK', 'SOUND', 'SHARE', 'GAMES', 'PARTY', 'CHILL', 'NEXUS', 'PULSE',
];

const KEY_ROWS = [
  ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'],
  ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L'],
  ['ENTER', 'Z', 'X', 'C', 'V', 'B', 'N', 'M', 'BACK'],
];

type LetterState = 'correct' | 'present' | 'absent' | 'empty';

function evaluateGuess(guess: string, target: string): LetterState[] {
  const res: LetterState[] = Array(5).fill('absent');
  const remaining = target.split('');
  for (let i = 0; i < 5; i++) {
    if (guess[i] === target[i]) {
      res[i] = 'correct';
      remaining[i] = '';
    }
  }
  for (let i = 0; i < 5; i++) {
    if (res[i] === 'correct') continue;
    const idx = remaining.indexOf(guess[i]);
    if (idx !== -1) {
      res[i] = 'present';
      remaining[idx] = '';
    }
  }
  return res;
}

export const BuiltInWordle: React.FC<{
  onShareToChat?: (text: string) => void;
}> = ({ onShareToChat }) => {
  const [target, setTarget] = useState(() => WORDS[Math.floor(Math.random() * WORDS.length)]);
  const [guesses, setGuesses] = useState<string[]>([]);
  const [current, setCurrent] = useState('');
  const [status, setStatus] = useState<'playing' | 'won' | 'lost'>('playing');

  const resetGame = () => {
    setTarget(WORDS[Math.floor(Math.random() * WORDS.length)]);
    setGuesses([]);
    setCurrent('');
    setStatus('playing');
  };

  const handleKey = useCallback(
    (key: string) => {
      if (status !== 'playing') return;
      if (key === 'BACK' || key === 'BACKSPACE') {
        setCurrent(c => c.slice(0, -1));
        return;
      }
      if (key === 'ENTER') {
        if (current.length !== 5) return;
        const next = [...guesses, current];
        setGuesses(next);
        setCurrent('');
        if (current === target) setStatus('won');
        else if (next.length >= 6) setStatus('lost');
        return;
      }
      if (/^[A-Z]$/.test(key) && current.length < 5) {
        setCurrent(c => c + key);
      }
    },
    [status, current, guesses, target]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toUpperCase();
      if (k === 'ENTER' || k === 'BACKSPACE' || /^[A-Z]$/.test(k)) {
        handleKey(k);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleKey]);

  const keyColors = new Map<string, LetterState>();
  for (const g of guesses) {
    const evals = evaluateGuess(g, target);
    for (let i = 0; i < 5; i++) {
      const ch = g[i];
      const st = evals[i];
      const prev = keyColors.get(ch);
      if (prev === 'correct') continue;
      if (prev === 'present' && st === 'absent') continue;
      keyColors.set(ch, st);
    }
  }

  const shareGrid = () => {
    if (!onShareToChat) return;
    const rows = guesses.map(g =>
      evaluateGuess(g, target)
        .map(s => (s === 'correct' ? '🟩' : s === 'present' ? '🟨' : '⬛'))
        .join('')
    );
    onShareToChat(
      `🟩 **Protutech Wordle** ${status === 'won' ? `${guesses.length}/6` : 'X/6'}\n${rows.join('\n')}`
    );
  };

  return (
    <div className="w-full h-full bg-[#121318] text-white flex flex-col items-center justify-between p-3 select-none overflow-y-auto">
      <div className="w-full max-w-sm flex items-center justify-between">
        <div className="text-xs font-extrabold tracking-wider uppercase text-emerald-400">
          Wordle (Built-In)
        </div>
        <div className="flex items-center gap-1.5">
          {status !== 'playing' && onShareToChat && (
            <button
              type="button"
              onClick={shareGrid}
              className="px-2 py-1 rounded bg-[var(--discord-blurple)] text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
            >
              <Share2 className="w-3 h-3" />
              <span>Share</span>
            </button>
          )}
          <button
            type="button"
            onClick={resetGame}
            className="px-2 py-1 rounded bg-white/10 hover:bg-white/20 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            <span>New Word</span>
          </button>
        </div>
      </div>

      <div className="grid grid-rows-6 gap-1.5 my-2">
        {Array.from({ length: 6 }).map((_, r) => {
          const word = r < guesses.length ? guesses[r] : r === guesses.length ? current : '';
          const evals = r < guesses.length ? evaluateGuess(word, target) : null;
          return (
            <div key={r} className="grid grid-cols-5 gap-1.5">
              {Array.from({ length: 5 }).map((__, c) => {
                const ch = word[c] || '';
                const st = evals ? evals[c] : 'empty';
                const cls =
                  st === 'correct'
                    ? 'bg-emerald-600 border-emerald-500 text-white'
                    : st === 'present'
                      ? 'bg-amber-500 border-amber-400 text-white'
                      : st === 'absent'
                        ? 'bg-[#2c2f38] border-[#3a3e49] text-[#b5bac1]'
                        : ch
                          ? 'bg-[#1b1d24] border-[#565b69] text-white'
                          : 'bg-[#16181f] border-[#2d323e] text-white';
                return (
                  <div
                    key={c}
                    className={`w-10 h-10 rounded-md border-2 flex items-center justify-center font-extrabold text-base ${cls}`}
                  >
                    {ch}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>

      {status !== 'playing' && (
        <div className="text-xs font-bold mb-1 text-center">
          {status === 'won' ? (
            <span className="text-emerald-400">You got it in {guesses.length}/6!</span>
          ) : (
            <span className="text-rose-400">Word was {target}</span>
          )}
        </div>
      )}

      <div className="w-full max-w-md space-y-1">
        {KEY_ROWS.map((row, idx) => (
          <div key={idx} className="flex items-center justify-center gap-1">
            {row.map(k => {
              const st = keyColors.get(k);
              const bg =
                st === 'correct'
                  ? 'bg-emerald-600 text-white'
                  : st === 'present'
                    ? 'bg-amber-500 text-white'
                    : st === 'absent'
                      ? 'bg-[#23262e] text-[#6d7380]'
                      : 'bg-[#353945] hover:bg-[#444958] text-white';
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => handleKey(k)}
                  className={`h-8 ${k.length > 1 ? 'px-2.5 text-[10px]' : 'flex-1 max-w-[34px] text-xs'} rounded font-bold cursor-pointer flex items-center justify-center ${bg}`}
                >
                  {k === 'BACK' ? <Delete className="w-3.5 h-3.5" /> : k}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
};
