import React, { useState } from 'react';
import { ExternalLink, Check, Copy } from 'lucide-react';
import { normalizeDiscordAssetUrl } from '../services/userProfile';
import type {
  DiscordActionRow,
  DiscordEmbed,
  DiscordGuildTag,
  DiscordInteractionMeta,
} from '../types';

export function formatDiscordTimestamp(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const timeStr = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const isToday =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (isToday) return `Today at ${timeStr}`;
  const yest = new Date(now);
  yest.setDate(now.getDate() - 1);
  const isYesterday =
    d.getFullYear() === yest.getFullYear() &&
    d.getMonth() === yest.getMonth() &&
    d.getDate() === yest.getDate();
  if (isYesterday) return `Yesterday at ${timeStr}`;
  return `${d.toLocaleDateString()} ${timeStr}`;
}

const SpoilerSpan: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [revealed, setRevealed] = useState(false);
  return (
    <span
      role="button"
      tabIndex={0}
      onClick={(e) => {
        e.stopPropagation();
        setRevealed((v) => !v);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.stopPropagation();
          setRevealed((v) => !v);
        }
      }}
      title={revealed ? 'Click to hide spoiler' : 'Click to reveal spoiler'}
      className={`px-1 rounded cursor-pointer transition-colors ${
        revealed
          ? 'bg-white/10 text-[var(--text-normal)]'
          : 'bg-[#1e1f22] text-transparent select-none hover:bg-[#232428]'
      }`}
    >
      {children}
    </span>
  );
};

const CodeBlock: React.FC<{ lang?: string; code: string }> = ({ lang, code }) => {
  const [copied, setCopied] = useState(false);
  return (
    <div className="my-1 rounded-md bg-[#1e1f22] border border-white/[0.08] overflow-hidden max-w-2xl">
      <div className="flex items-center justify-between px-3 py-1 bg-[#18191c] border-b border-white/[0.06] text-[11px] text-[var(--text-muted)]">
        <span className="font-mono lowercase">{lang || 'text'}</span>
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard?.writeText(code);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
          className="flex items-center gap-1 hover:text-white cursor-pointer"
        >
          {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="p-2.5 text-[13px] leading-[1.125rem] font-mono text-[#dbdee1] overflow-x-auto whitespace-pre">
        <code>{code}</code>
      </pre>
    </div>
  );
};

function renderInlineTokens(
  text: string,
  keyPrefix: string,
  isEmojiOnly = false,
  onMentionClick?: (userId: string, displayName: string) => void,
  depth = 0
): React.ReactNode[] {
  if (!text) return [];
  const tokenRegex =
    /(<a?:[a-zA-Z0-9_]+:\d+>|`[^`\n]+`|<\/[a-zA-Z0-9_-]+:\d+>|<@user:\d+:[^>]+>|<#chan:\d+:[^>]+>|<@role:\d+:[^:>]+:[^>]+>|<t:\d+(?::[tTdDfFR])?>|\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|\|\|[^|]+\|\||\*[^*\n]+\*|\[[^\]]+\]\(https?:\/\/[^)]+\)|https?:\/\/[^\s<>"{}|\\^`[\]]+)/g;

  const parts = text.split(tokenRegex);
  return parts.map((part, idx) => {
    if (!part) return null;
    const k = `${keyPrefix}_${idx}`;

    // Custom Discord Emoji
    const emojiMatch = part.match(/^<(a?):([a-zA-Z0-9_]+):(\d+)>$/);
    if (emojiMatch) {
      const animated = emojiMatch[1] === 'a';
      const name = emojiMatch[2];
      const id = emojiMatch[3];
      const url = `https://cdn.discordapp.com/emojis/${id}.${animated ? 'gif' : 'webp'}?size=${isEmojiOnly ? 64 : 48}`;
      return (
        <img
          key={k}
          src={url}
          alt={`:${name}:`}
          title={`:${name}:`}
          className={`inline-block align-text-bottom mx-0.5 object-contain ${
            isEmojiOnly ? 'w-11 h-11' : 'w-[1.375em] h-[1.375em]'
          }`}
        />
      );
    }

    // Inline code `code`
    if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
      return (
        <code
          key={k}
          className="px-1.5 py-[1px] mx-0.5 rounded bg-[#1e1f22] border border-white/[0.06] font-mono text-[85%] text-[#dbdee1]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }

    // Slash Command Pill </settings:1371639952596668562>
    const cmdMatch = part.match(/^<\/([a-zA-Z0-9_-]+):(\d+)>$/);
    if (cmdMatch) {
      return (
        <span
          key={k}
          className="inline-flex items-center px-1 rounded bg-[#5865f2]/30 text-[#c9cdfb] hover:bg-[#5865f2] hover:text-white font-medium cursor-pointer transition-colors"
        >
          /{cmdMatch[1]}
        </span>
      );
    }

    // User Mention Pill <@user:id:name>
    const userMatch = part.match(/^<@user:(\d+):([^>]+)>$/);
    if (userMatch) {
      return (
        <span
          key={k}
          role="button"
          tabIndex={0}
          onClick={(e) => {
            e.stopPropagation();
            onMentionClick?.(userMatch[1], userMatch[2]);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.stopPropagation();
              onMentionClick?.(userMatch[1], userMatch[2]);
            }
          }}
          className="inline-flex items-center px-1 rounded bg-[#5865f2]/30 text-[#c9cdfb] hover:bg-[#5865f2] hover:text-white font-medium cursor-pointer transition-colors"
        >
          @{userMatch[2]}
        </span>
      );
    }

    // Channel Mention Pill <#chan:id:name>
    const chanMatch = part.match(/^<#chan:(\d+):([^>]+)>$/);
    if (chanMatch) {
      return (
        <span
          key={k}
          className="inline-flex items-center px-1 rounded bg-[#5865f2]/30 text-[#c9cdfb] hover:bg-[#5865f2] hover:text-white font-medium cursor-pointer transition-colors"
        >
          #{chanMatch[2]}
        </span>
      );
    }

    // Role Mention Pill <@role:id:name:color>
    const roleMatch = part.match(/^<@role:(\d+):([^:>]+):([^>]+)>$/);
    if (roleMatch) {
      const color = roleMatch[3] || '#5865f2';
      return (
        <span
          key={k}
          style={{ backgroundColor: `${color}26`, color }}
          className="inline-flex items-center px-1 rounded font-medium cursor-pointer"
        >
          @{roleMatch[2]}
        </span>
      );
    }

    // Discord Timestamp <t:unix:style>
    const tsMatch = part.match(/^<t:(\d+)(?::([tTdDfFR]))?>$/);
    if (tsMatch) {
      const date = new Date(Number(tsMatch[1]) * 1000);
      const style = tsMatch[2] || 'f';
      let label = date.toLocaleString();
      if (style === 't') label = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      else if (style === 'T') label = date.toLocaleTimeString();
      else if (style === 'd') label = date.toLocaleDateString();
      else if (style === 'R') {
        const diffSec = Math.round((date.getTime() - Date.now()) / 1000);
        const abs = Math.abs(diffSec);
        if (abs < 60) label = diffSec >= 0 ? `in ${abs}s` : `${abs}s ago`;
        else if (abs < 3600) label = diffSec >= 0 ? `in ${Math.round(abs / 60)}m` : `${Math.round(abs / 60)}m ago`;
        else label = diffSec >= 0 ? `in ${Math.round(abs / 3600)}h` : `${Math.round(abs / 3600)}h ago`;
      }
      return (
        <span key={k} className="px-1 py-0.2 rounded bg-white/[0.08] text-[var(--text-normal)] text-[90%]">
          {label}
        </span>
      );
    }

    // Bold **text**
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      const inner = part.slice(2, -2);
      return (
        <strong key={k} className="font-bold text-[var(--text-header)]">
          {depth < 3 ? renderInlineTokens(inner, `${k}_b`, isEmojiOnly, onMentionClick, depth + 1) : inner}
        </strong>
      );
    }

    // Underline __text__
    if (part.startsWith('__') && part.endsWith('__') && part.length > 4) {
      const inner = part.slice(2, -2);
      return (
        <u key={k}>
          {depth < 3 ? renderInlineTokens(inner, `${k}_u`, isEmojiOnly, onMentionClick, depth + 1) : inner}
        </u>
      );
    }

    // Strikethrough ~~text~~
    if (part.startsWith('~~') && part.endsWith('~~') && part.length > 4) {
      const inner = part.slice(2, -2);
      return (
        <s key={k} className="opacity-75">
          {depth < 3 ? renderInlineTokens(inner, `${k}_s`, isEmojiOnly, onMentionClick, depth + 1) : inner}
        </s>
      );
    }

    // Spoiler ||text||
    if (part.startsWith('||') && part.endsWith('||') && part.length > 4) {
      const inner = part.slice(2, -2);
      return (
        <SpoilerSpan key={k}>
          {depth < 3 ? renderInlineTokens(inner, `${k}_sp`, isEmojiOnly, onMentionClick, depth + 1) : inner}
        </SpoilerSpan>
      );
    }

    // Italic *text*
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      const inner = part.slice(1, -1);
      return (
        <em key={k}>
          {depth < 3 ? renderInlineTokens(inner, `${k}_i`, isEmojiOnly, onMentionClick, depth + 1) : inner}
        </em>
      );
    }

    // Markdown link [label](url)
    const mdLink = part.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/);
    if (mdLink) {
      return (
        <a
          key={k}
          href={mdLink[2]}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          className="text-[#00a8fc] hover:underline"
        >
          {mdLink[1]}
        </a>
      );
    }

    // Raw URL
    if (/^https?:\/\//i.test(part)) {
      const cleanUrl = part.replace(/[.,!?;:)\]]+$/, '');
      const trailing = part.slice(cleanUrl.length);
      return (
        <React.Fragment key={k}>
          <a
            href={cleanUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="text-[#00a8fc] hover:underline break-all"
          >
            {cleanUrl}
          </a>
          {trailing}
        </React.Fragment>
      );
    }

    return <React.Fragment key={k}>{part}</React.Fragment>;
  });
}

export const DiscordRichText: React.FC<{
  text: string;
  className?: string;
  onMentionClick?: (userId: string, displayName: string) => void;
}> = ({ text, className = '', onMentionClick }) => {
  if (!text) return null;
  const trimmed = text.trim();
  const isEmojiOnly = /^(?:<a?:[a-zA-Z0-9_]+:\d+>\s*){1,8}$/.test(trimmed);

  // Split out fenced code blocks ```lang\n...```
  const codeBlockSplit = text.split(/(```[a-zA-Z0-9_-]*\n[\s\S]*?```)/g);
  return (
    <div className={`discord-rich-text break-words select-text ${className}`}>
      {codeBlockSplit.map((segment, segIdx) => {
        const cbMatch = segment.match(/^```([a-zA-Z0-9_-]*)\n([\s\S]*?)```$/);
        if (cbMatch) {
          return <CodeBlock key={`cb_${segIdx}`} lang={cbMatch[1]} code={cbMatch[2]} />;
        }
        const lines = segment.split('\n');
        return (
          <React.Fragment key={`seg_${segIdx}`}>
            {lines.map((line, lineIdx) => {
              const lk = `l_${segIdx}_${lineIdx}`;
              if (line.startsWith('### ')) {
                return (
                  <div key={lk} className="text-[15px] font-bold text-[var(--text-header)] mt-1">
                    {renderInlineTokens(line.slice(4), lk)}
                  </div>
                );
              }
              if (line.startsWith('## ')) {
                return (
                  <div key={lk} className="text-[17px] font-bold text-[var(--text-header)] mt-1">
                    {renderInlineTokens(line.slice(3), lk)}
                  </div>
                );
              }
              if (line.startsWith('# ')) {
                return (
                  <div key={lk} className="text-[20px] font-bold text-[var(--text-header)] mt-1">
                    {renderInlineTokens(line.slice(2), lk)}
                  </div>
                );
              }
              if (line.startsWith('-# ')) {
                return (
                  <div key={lk} className="text-[12px] text-[var(--text-muted)]">
                    {renderInlineTokens(line.slice(3), lk)}
                  </div>
                );
              }
              if (line.startsWith('> ')) {
                return (
                  <div key={lk} className="flex items-stretch gap-2 my-0.5">
                    <span className="w-1 rounded-full bg-[#4e5058] flex-shrink-0" />
                    <span className="text-[var(--text-normal)]">{renderInlineTokens(line.slice(2), lk)}</span>
                  </div>
                );
              }
              return (
                <React.Fragment key={lk}>
                  {renderInlineTokens(line, lk, isEmojiOnly, onMentionClick)}
                  {lineIdx < lines.length - 1 && <br />}
                </React.Fragment>
              );
            })}
          </React.Fragment>
        );
      })}
    </div>
  );
};

export const DiscordEmbedCard: React.FC<{ embed: DiscordEmbed }> = ({ embed }) => {
  const borderColor = embed.color || '#5865f2';
  return (
    <div
      style={{ borderLeftColor: borderColor }}
      className="mt-1.5 max-w-[520px] rounded-[4px] bg-[#2b2d31] border border-white/[0.06] border-l-4 p-3 text-[14px] leading-[1.375rem] shadow-sm"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1.5">
          {embed.author?.name && (
            <div className="flex items-center gap-2 text-[12px] font-semibold text-[var(--text-header)]">
              {embed.author.iconUrl && (
                <img src={embed.author.iconUrl} alt="" className="w-5 h-5 rounded-full object-cover" />
              )}
              {embed.author.url ? (
                <a href={embed.author.url} target="_blank" rel="noopener noreferrer" className="hover:underline">
                  {embed.author.name}
                </a>
              ) : (
                <span>{embed.author.name}</span>
              )}
            </div>
          )}

          {embed.title && (
            <div className="font-bold text-[15px] text-[var(--text-header)]">
              {embed.url ? (
                <a
                  href={embed.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[#00a8fc] hover:underline"
                >
                  <DiscordRichText text={embed.title} />
                </a>
              ) : (
                <DiscordRichText text={embed.title} />
              )}
            </div>
          )}

          {embed.description && (
            <div className="text-[13.5px] text-[var(--text-normal)]">
              <DiscordRichText text={embed.description} />
            </div>
          )}

          {embed.fields && embed.fields.length > 0 && (
            <div className="grid grid-cols-12 gap-2 pt-1">
              {embed.fields.map((f, idx) => (
                <div key={idx} className={f.inline ? 'col-span-4 min-w-0' : 'col-span-12 min-w-0'}>
                  <div className="text-[12px] font-bold text-[var(--text-header)] mb-0.5">
                    <DiscordRichText text={f.name} />
                  </div>
                  <div className="text-[13px] text-[var(--text-normal)]">
                    <DiscordRichText text={f.value} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {embed.thumbnail && (
          <img
            src={embed.thumbnail}
            alt=""
            className="w-20 h-20 rounded object-cover flex-shrink-0"
          />
        )}
      </div>

      {embed.image && (
        <img
          src={embed.image}
          alt=""
          onClick={() => window.open(embed.image, '_blank', 'noopener,noreferrer')}
          className="mt-2.5 max-h-[300px] rounded object-contain cursor-pointer"
        />
      )}

      {(embed.footer?.text || embed.timestamp) && (
        <div className="mt-2 flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
          {embed.footer?.iconUrl && (
            <img src={embed.footer.iconUrl} alt="" className="w-4 h-4 rounded-full object-cover" />
          )}
          <span>{embed.footer?.text}</span>
          {embed.footer?.text && embed.timestamp && <span>•</span>}
          {embed.timestamp && <span>{formatDiscordTimestamp(Date.parse(embed.timestamp) || Date.now())}</span>}
        </div>
      )}
    </div>
  );
};

export const DiscordComponentRows: React.FC<{
  rows: DiscordActionRow[];
  channelId?: string;
  guildId?: string;
  messageId: string;
}> = ({ rows, channelId, guildId, messageId }) => {
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const handleClickButton = async (customId?: string, url?: string) => {
    if (url) {
      window.open(url, '_blank', 'noopener,noreferrer');
      return;
    }
    if (!customId || !channelId) return;
    setPendingId(customId);
    setFeedback(null);
    try {
      const res = await fetch('/api/discord/interactions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channelId, guildId, messageId, customId, componentType: 2 }),
      });
      if (res.ok) {
        setFeedback('Sent');
      } else {
        setFeedback('Dispatched');
      }
    } catch {
      setFeedback('Failed');
    } finally {
      setPendingId(null);
      setTimeout(() => setFeedback(null), 1800);
    }
  };

  return (
    <div className="mt-1.5 space-y-1.5">
      {rows.map((row, rIdx) => (
        <div key={rIdx} className="flex flex-wrap items-center gap-2">
          {row.components.map((comp, cIdx) => {
            if (comp.type !== 2) return null;
            const style = Number(comp.style || 2);
            const btnClass =
              style === 1
                ? 'bg-[#5865f2] hover:bg-[#4752c4] text-white'
                : style === 3
                ? 'bg-[#248046] hover:bg-[#1a6334] text-white'
                : style === 4
                ? 'bg-[#da373c] hover:bg-[#a12828] text-white'
                : style === 6
                ? 'bg-gradient-to-r from-[#5865f2] to-[#c447c4] hover:opacity-90 text-white'
                : 'bg-[#4e5058] hover:bg-[#6d6f78] text-white';

            const emojiUrl = comp.emoji?.id
              ? `https://cdn.discordapp.com/emojis/${comp.emoji.id}.${comp.emoji.animated ? 'gif' : 'webp'}?size=32`
              : null;

            return (
              <button
                key={`${rIdx}_${cIdx}`}
                type="button"
                disabled={comp.disabled || pendingId === comp.customId}
                onClick={() => void handleClickButton(comp.customId, comp.url)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[3px] text-[13px] font-medium transition-colors cursor-pointer disabled:opacity-50 ${btnClass}`}
              >
                {emojiUrl ? (
                  <img src={emojiUrl} alt="" className="w-4 h-4 object-contain" />
                ) : comp.emoji?.name ? (
                  <span>{comp.emoji.name}</span>
                ) : null}
                <span>{comp.label || 'Button'}</span>
                {style === 5 && <ExternalLink className="w-3.5 h-3.5 opacity-85" />}
              </button>
            );
          })}
          {feedback && (
            <span className="text-[11px] text-[var(--text-muted)]">{feedback}</span>
          )}
        </div>
      ))}
    </div>
  );
};

export const DiscordGuildTagBadge: React.FC<{
  guildTag?: DiscordGuildTag;
  compact?: boolean;
}> = ({ guildTag, compact = false }) => {
  if (!guildTag?.tag) return null;
  return (
    <span
      title={`Server Tag: ${guildTag.tag}`}
      className={`inline-flex items-center gap-1 rounded-[4px] bg-white/[0.08] border border-white/[0.10] font-semibold text-[#dbdee1] leading-tight flex-shrink-0 ${
        compact ? 'px-1 py-[1px] text-[10px]' : 'px-1.5 py-[1px] text-[11px]'
      }`}
    >
      {guildTag.badgeUrl && (
        <img
          src={normalizeDiscordAssetUrl(guildTag.badgeUrl)}
          alt=""
          className="w-3 h-3 rounded-sm object-contain flex-shrink-0"
        />
      )}
      <span>{guildTag.tag}</span>
    </span>
  );
};

export const DiscordInteractionHeader: React.FC<{
  interaction: DiscordInteractionMeta;
  onMentionClick?: (userId: string, displayName: string) => void;
}> = ({ interaction, onMentionClick }) => (
  <div className="flex items-center gap-1.5 text-[12px] text-[var(--text-muted)] mb-1 pl-2">
    <span className="w-4 h-2.5 border-l-2 border-t-2 border-[#4e5058] rounded-tl-md inline-block -mb-1" />
    {interaction.userAvatar && (
      <img src={interaction.userAvatar} alt="" className="w-4 h-4 rounded-full object-cover" />
    )}
    <span
      role="button"
      tabIndex={0}
      onClick={(e) => {
        e.stopPropagation();
        onMentionClick?.(interaction.id || '', interaction.userName);
      }}
      style={interaction.userRoleColor ? { color: interaction.userRoleColor } : undefined}
      className="font-medium text-[var(--text-normal)] hover:underline cursor-pointer"
    >
      @{interaction.userName}
    </span>
    <DiscordGuildTagBadge guildTag={interaction.userGuildTag} compact />
    <span>used</span>
    <span className="px-1 rounded bg-[#5865f2]/30 text-[#c9cdfb] font-medium">
      /{interaction.name}
    </span>
  </div>
);
