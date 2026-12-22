import React from 'react';

export const DiscordStatusIcon: React.FC<{
  presence: 'online' | 'idle' | 'dnd' | 'offline';
  platform?: 'mobile' | 'web' | 'desktop';
  size?: 'sm' | 'lg';
  ringClass?: string;
}> = ({ presence, platform, size = 'lg', ringClass }) => {
  const dim = size === 'sm' ? 'w-3 h-3 ring-2' : 'w-[18px] h-[18px] ring-[4px]';
  const ringColor = ringClass || (size === 'sm' ? 'ring-[var(--bg-userpanel)]' : 'ring-[#0c0d10]');

  if (platform === 'mobile' && presence !== 'offline') {
    const color =
      presence === 'dnd' ? '#f23f42' : presence === 'idle' ? '#f0b232' : '#23a55a';
    const px = size === 'sm' ? 12 : 16;
    return (
      <span
        className={`inline-flex items-center justify-center rounded-[3px] bg-[#0c0d10] ring-2 ${ringColor}`}
        title={
          presence === 'dnd'
            ? 'Do Not Disturb on Mobile'
            : presence === 'idle'
              ? 'Idle on Mobile'
              : 'Online on Mobile'
        }
      >
        <svg width={px} height={px} viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <rect x="3.5" y="1" width="9" height="14" rx="2" fill={color} />
          <rect x="5" y="3" width="6" height="8.5" rx="0.5" fill="#0c0d10" />
          <circle cx="8" cy="13.2" r="0.9" fill="#0c0d10" />
        </svg>
      </span>
    );
  }

  const platformSuffix =
    platform === 'web' ? ' on Web' : platform === 'desktop' ? ' on Desktop' : '';

  if (presence === 'dnd') {
    return (
      <span
        className={`relative inline-flex items-center justify-center rounded-full bg-[#f23f42] ${dim} ${ringColor}`}
        title={`Do Not Disturb${platformSuffix}`}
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
        title={`Idle${platformSuffix}`}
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
      title={`Online${platformSuffix}`}
    />
  );
};
