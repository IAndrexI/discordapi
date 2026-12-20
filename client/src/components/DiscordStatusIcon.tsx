import React from 'react';

export const DiscordStatusIcon: React.FC<{
  presence: 'online' | 'idle' | 'dnd' | 'offline';
  size?: 'sm' | 'lg';
}> = ({ presence, size = 'lg' }) => {
  const dim = size === 'sm' ? 'w-3 h-3 ring-2' : 'w-[18px] h-[18px] ring-[4px]';
  const ringColor = size === 'sm' ? 'ring-[var(--bg-userpanel)]' : 'ring-[#0c0d10]';
  if (presence === 'dnd') {
    return (
      <span
        className={`relative inline-flex items-center justify-center rounded-full bg-[#f23f42] ${dim} ${ringColor}`}
        title="Do Not Disturb"
      >
        <span
          className={
            size === 'sm'
              ? 'w-1.5 h-[2px] rounded-full bg-[#0c0d10]'
              : 'w-2.5 h-[3.5px] rounded-full bg-[#0c0d10]'
          }
        />
      </span>
    );
  }
  if (presence === 'idle') {
    return (
      <span
        className={`relative inline-flex items-center justify-center rounded-full bg-[#f0b232] ${dim} ${ringColor}`}
        title="Idle"
      >
        <span
          className={
            size === 'sm'
              ? 'w-1.5 h-1.5 rounded-full bg-[#0c0d10] -translate-x-0.5 -translate-y-0.5'
              : 'w-2.5 h-2.5 rounded-full bg-[#0c0d10] -translate-x-0.5 -translate-y-0.5'
          }
        />
      </span>
    );
  }
  if (presence === 'offline') {
    return (
      <span
        className={`relative inline-flex items-center justify-center rounded-full bg-[#80848e] ${dim} ${ringColor}`}
        title="Offline"
      >
        <span
          className={
            size === 'sm' ? 'w-1 h-1 rounded-full bg-[#0c0d10]' : 'w-2 h-2 rounded-full bg-[#0c0d10]'
          }
        />
      </span>
    );
  }
  return (
    <span
      className={`inline-block rounded-full bg-[#23a55a] ${dim} ${ringColor}`}
      title="Online"
    />
  );
};
