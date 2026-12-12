import React, { useEffect, useState } from 'react';

export interface CallTimerProps {
  startedAt?: number | null;
  className?: string;
}

export const CallTimer: React.FC<CallTimerProps> = ({ startedAt, className = '' }) => {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!startedAt) return;
    setNow(Date.now());
    const iv = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(iv);
  }, [startedAt]);

  if (!startedAt) return null;

  const totalSec = Math.max(0, Math.floor((now - startedAt) / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const formatted =
    h > 0
      ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
      : `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;

  return <span className={`tabular-nums font-mono ${className}`}>{formatted}</span>;
};
