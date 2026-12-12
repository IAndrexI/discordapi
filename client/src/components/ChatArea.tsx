import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  Hash,
  Search,
  Bell,
  BellOff,
  Pin,
  Users,
  PlusCircle,
  Smile,
  PhoneCall,
  FileText,
  Trash2,
  Link as LinkIcon,
  Gamepad2,
  Send,
  Paperclip,
  Reply,
  Pencil,
  Check,
  X,
  CornerUpRight,
  Music,
  Package,
  Globe,
  Download,
  FileArchive,
  Pickaxe,
  Terminal,
  MoreVertical,
  Mic,
  MicOff,
  HeadphoneOff,
  Square,
  Clock,
  BarChart2,
  UserPlus,
  Film,
  Copy,
  Video,
  Bot,
  EyeOff,
} from 'lucide-react';
import type { MatrixMessage, MatrixRoom, MatrixUser } from '../types';
import { EmojiPicker } from './EmojiPicker';
import { LinkPreviewCard, extractUrlsFromText } from './LinkPreviewCard';
import { BlurrableImage, ControllableGif } from './ControllableMedia';
import { CallTimer } from './CallTimer';
import { mediaPrefs } from '../services/mediaPrefs';
import {
  DiscordRichText,
  DiscordEmbedCard,
  DiscordComponentRows,
  DiscordGuildTagBadge,
  DiscordInteractionHeader,
  formatDiscordTimestamp,
} from './DiscordMessageFormat';
import {
  DiscordStreamPreviewCard,
  DiscordStreamViewerModal,
  type DiscordStreamTarget,
} from './DiscordStreamViewerModal';
import { matrix } from '../services/matrix';
import { steamService } from '../services/steam';
import { vencord } from '../services/vencord';
import { scriptEngine } from '../services/scriptEngine';
import { aiAgent } from '../services/aiAgent';
import { discordSettingsSync } from '../services/discordSettingsSync';
import {
  fileTransferService,
  formatBytes,
  parseLargeFileFromMessage,
} from '../services/fileTransfer';

const BAR_QUICK_EMOJIS = ['👍', '❤️', '😂'];
const PINNED_STORAGE_KEY = 'protutech_pinned_messages_v1';

function loadPinnedMessages(): Record<string, string[]> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(PINNED_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const cleaned: Record<string, string[]> = {};
    for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (Array.isArray(val)) {
        cleaned[key] = val.filter((id): id is string => typeof id === 'string');
      }
    }
    return cleaned;
  } catch {
    return {};
  }
}

interface ReplyTarget {
  id: string;
  sender: string;
  body: string;
}

export interface ChatAreaProps {
  room: MatrixRoom;
  messages: MatrixMessage[];
  onSendMessage: (text: string, replyTo?: ReplyTarget) => void;
  onMediaSent?: (message: MatrixMessage) => void;
  onSendMediaGuest?: (roomId: string, file: File) => Promise<void> | void;
  onEditMessage?: (roomId: string, messageId: string, newText: string) => void;
  onAddReaction?: (roomId: string, messageId: string, emoji: string) => void;
  onJoinVoice: (room: MatrixRoom, options?: { silent?: boolean }) => void;
  isVoiceActive: boolean;
  onToggleMemberList: () => void;
  showMemberList: boolean;
  onOpenSyncLater?: (room: MatrixRoom) => void;
  onDeleteMessage?: (roomId: string, messageId: string) => void;
  onOpenActivity?: () => void;
  onOpenLargeFileShare?: () => void;
  onOpenCoBrowse?: () => void;
  onOpenClipper?: () => void;
  onOpenAiAgent?: () => void;
  onOpenScripts?: () => void;
  onMessageInjected?: (message: MatrixMessage) => void;
  currentUserId?: string;
  currentUserName?: string;
  isGuestMode?: boolean;
  onEditChannel?: (room: MatrixRoom) => void;
  onSelectUser?: (user: MatrixUser) => void;
  onOpenInviteModal?: () => void;
}

const formatTimestamp = (ts: number) => {
  const date = new Date(ts);
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

interface MessageRowProps {
  msg: MatrixMessage;
  roomId: string;
  messageIndex: number;
  isSameSender: boolean;
  isOwnMessage: boolean;
  isPinned: boolean;
  isLoggerEnabled: boolean;
  isCompactMode: boolean;
  currentUserId?: string;
  onReply: (target: ReplyTarget) => void;
  onTogglePin: (messageId: string) => void;
  registerMessageRef: (id: string, el: HTMLDivElement | null) => void;
  onDeleteMessage?: (roomId: string, messageId: string) => void;
  onEditMessage?: (roomId: string, messageId: string, newText: string) => void;
  onAddReaction?: (roomId: string, messageId: string, emoji: string) => void;
  onMentionClick?: (userId: string, displayName: string) => void;
  blurImagesByDefault?: boolean;
  autoPlayGifs?: boolean;
}

const MessageRow = React.memo<MessageRowProps>(
  ({
    msg,
    roomId,
    messageIndex,
    isSameSender,
    isOwnMessage,
    isPinned,
    isLoggerEnabled,
    isCompactMode,
    currentUserId,
    onReply,
    onTogglePin,
    registerMessageRef,
    onDeleteMessage,
    onEditMessage,
    onAddReaction,
    onMentionClick,
    blurImagesByDefault = false,
    autoPlayGifs = true,
  }) => {
    const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null);
    const [isEditing, setIsEditing] = useState(false);
    const [editText, setEditText] = useState(msg.body);
    const [showReactionPicker, setShowReactionPicker] = useState(false);
    const reactionPickerRef = useRef<HTMLDivElement>(null);
    const rowRef = useRef<HTMLDivElement>(null);

    const isTopMessage = messageIndex < 2;
    const avatarError = Boolean(msg.avatarUrl && failedAvatarUrl === msg.avatarUrl);

    useEffect(() => {
      registerMessageRef(msg.id, rowRef.current);
      return () => registerMessageRef(msg.id, null);
    }, [msg.id, registerMessageRef]);

    useEffect(() => {
      if (!showReactionPicker) return;
      const onPointerDown = (e: MouseEvent) => {
        if (reactionPickerRef.current && !reactionPickerRef.current.contains(e.target as Node)) {
          setShowReactionPicker(false);
        }
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          setShowReactionPicker(false);
        }
      };
      window.addEventListener('mousedown', onPointerDown);
      window.addEventListener('keydown', onKey);
      return () => {
        window.removeEventListener('mousedown', onPointerDown);
        window.removeEventListener('keydown', onKey);
      };
    }, [showReactionPicker]);

    const handleSaveEdit = () => {
      const trimmed = editText.trim();
      if (trimmed && trimmed !== msg.body && onEditMessage) {
        onEditMessage(roomId, msg.id, trimmed);
      }
      setIsEditing(false);
    };

    const handleEditKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleSaveEdit();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        setEditText(msg.body);
        setIsEditing(false);
      }
    };

    const reactionEntries = msg.reactions
      ? Object.entries(msg.reactions).filter(([, users]) => Array.isArray(users) && users.length > 0)
      : [];
    const largeFile = parseLargeFileFromMessage(msg);
    const isMinecraftBridge = msg.webhookMeta?.bridge === 'minecraft';
    const isWebhookBridge =
      msg.webhookMeta?.bridge === 'webhook' || msg.webhookMeta?.bridge === 'script';

    const renderSourceBadges = (compact = false) => (
      <>
        {msg.isBot && (
          <span
            className={`px-1 py-[1px] rounded-[3px] text-[10px] font-semibold uppercase tracking-wide bg-[#5865f2] text-white leading-tight inline-flex items-center gap-0.5 ${
              compact ? 'mr-1' : ''
            }`}
            title={msg.isVerifiedBot ? 'Verified App / Bot' : 'App / Bot'}
          >
            {msg.isVerifiedBot && <Check className="w-2.5 h-2.5 stroke-[3]" />}
            <span>APP</span>
          </span>
        )}
        {isMinecraftBridge && (
          <span
            className={`px-1 py-0.2 rounded-[3px] text-[10px] font-semibold uppercase tracking-wide bg-[var(--status-online)]/20 text-[var(--status-online)] leading-tight inline-flex items-center gap-0.5 ${
              compact ? 'mr-1' : ''
            }`}
            title="Minecraft Bridge"
          >
            <Pickaxe className="w-2.5 h-2.5" />
            <span>MC</span>
          </span>
        )}
        {isWebhookBridge && (
          <span
            className={`px-1 py-0.2 rounded-[3px] text-[10px] font-semibold uppercase tracking-wide bg-[var(--status-idle)]/20 text-[var(--status-idle)] leading-tight inline-flex items-center gap-0.5 ${
              compact ? 'mr-1' : ''
            }`}
            title="Script / Webhook"
          >
            <Terminal className="w-2.5 h-2.5" />
            <span>Script</span>
          </span>
        )}
        {isPinned && (
          <span
            className={`px-1 py-0.2 rounded-[3px] text-[10px] font-semibold uppercase tracking-wide bg-[var(--bg-item-active)] text-[var(--text-header)] leading-tight inline-flex items-center gap-0.5 ${
              compact ? 'mr-1' : ''
            }`}
            title="Pinned Message"
          >
            <Pin className="w-2.5 h-2.5" />
            <span>Pinned</span>
          </span>
        )}
      </>
    );

    const renderRichBody = () => {
      if (isEditing) {
        return (
          <div className="my-1 space-y-1">
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={editText}
                onChange={e => setEditText(e.target.value)}
                onKeyDown={handleEditKeyDown}
                aria-label="Edit message text"
                autoFocus
                className="flex-1 bg-[var(--bg-message-input)] border border-[var(--discord-blurple)] rounded px-3 py-1.5 text-sm text-[var(--text-header)] outline-none"
              />
              <button
                type="button"
                onClick={handleSaveEdit}
                aria-label="Save edit"
                className="p-1.5 rounded bg-[var(--status-online)] hover:opacity-90 text-white cursor-pointer"
                title="Save (Enter)"
              >
                <Check className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditText(msg.body);
                  setIsEditing(false);
                }}
                aria-label="Cancel edit"
                className="p-1.5 rounded bg-[var(--bg-item-hover)] hover:bg-[var(--bg-item-active)] text-[var(--text-normal)] cursor-pointer"
                title="Cancel (Esc)"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="text-[11px] text-[var(--text-muted)]">
              Esc to cancel • Enter to save
            </div>
          </div>
        );
      }

      if (msg.body.includes('[STEAM GAME INVITE]')) {
        const match = msg.body.match(/steam:\/\/[\w\d/._-]+/);
        const url = match ? match[0] : null;
        return (
          <div className="p-3 my-1 rounded-r-md bg-[var(--bg-card)] border border-[var(--border-subtle)] border-l-4 border-l-[var(--discord-blurple)] max-w-md flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <Gamepad2 className="w-5 h-5 text-[var(--discord-blurple)] flex-shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[var(--text-header)]">
                  Steam Game Invite
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  {msg.senderName} wants to play
                </div>
              </div>
            </div>
            <div className="text-xs text-[var(--text-normal)] whitespace-pre-wrap">
              {msg.body.replace('[STEAM GAME INVITE]', '').trim()}
            </div>
            {url && (
              <div>
                <button
                  type="button"
                  onClick={() => window.open(url, '_blank')}
                  className="px-3 py-1.5 rounded bg-[var(--discord-blurple)] hover:bg-[var(--discord-blurple-hover)] text-white font-medium text-xs cursor-pointer transition-colors"
                >
                  Join in Steam
                </button>
              </div>
            )}
          </div>
        );
      }

      if (largeFile) {
        return (
          <div
            data-testid="large-file-attachment-card"
            className="my-1.5 p-3 rounded-md bg-[var(--bg-card)] border border-[var(--border-subtle)] border-l-4 border-l-[var(--discord-blurple)] max-w-md flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded bg-[var(--bg-channels)] flex items-center justify-center text-[var(--discord-blurple)] flex-shrink-0">
                <FileArchive className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-medium text-[var(--text-header)] truncate">
                  {largeFile.fileName}
                </div>
                <div className="text-[11px] text-[var(--text-muted)] flex items-center gap-1.5 flex-wrap">
                  <span>{formatBytes(largeFile.fileSize)}</span>
                  <span>•</span>
                  <span className="uppercase">
                    {largeFile.mode === 'p2p' ? 'P2P Direct' : 'Chunked Stream'}
                  </span>
                  {largeFile.speedMBps > 0 && (
                    <>
                      <span>•</span>
                      <span>{largeFile.speedMBps} MB/s</span>
                    </>
                  )}
                </div>
              </div>
            </div>

            <a
              href={fileTransferService.getDownloadHref(largeFile)}
              download={largeFile.fileName}
              target="_blank"
              rel="noreferrer"
              data-testid="large-file-download-link"
              className="px-3 py-1.5 rounded bg-[var(--discord-blurple)] hover:bg-[var(--discord-blurple-hover)] text-white font-medium text-xs flex items-center gap-1.5 flex-shrink-0 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download</span>
            </a>
          </div>
        );
      }

      if (isCompactMode) {
        return (
          <span className="text-[var(--text-normal)] text-[14px] leading-[1.375rem] break-words select-text">
            {msg.body && <DiscordRichText text={msg.body} className="inline" onMentionClick={onMentionClick} />}
            {msg.isEdited && (
              <span className="ml-1.5 text-[10px] text-[var(--text-muted)]">(edited)</span>
            )}
            {msg.isDeleted && isLoggerEnabled && (
              <span className="ml-1.5 inline-flex items-center gap-0.5 bg-[var(--status-dnd)]/20 text-[var(--status-dnd)] text-[10px] font-semibold px-1 rounded">
                <Trash2 className="w-2.5 h-2.5" />
                DELETED
              </span>
            )}
          </span>
        );
      }

      return (
        <div className="text-[var(--text-normal)] text-[15px] leading-[1.375rem] break-words select-text">
          {msg.body && <DiscordRichText text={msg.body} onMentionClick={onMentionClick} />}
          {isSameSender && !msg.replyTo && msg.isEdited && (
            <span className="ml-1.5 text-[10px] text-[var(--text-muted)]">(edited)</span>
          )}
          {isSameSender && !msg.replyTo && msg.isDeleted && isLoggerEnabled && (
            <span className="ml-1.5 inline-flex items-center gap-0.5 bg-[var(--status-dnd)]/20 text-[var(--status-dnd)] text-[10px] font-semibold px-1 rounded">
              <Trash2 className="w-2.5 h-2.5" />
              DELETED
            </span>
          )}
        </div>
      );
    };

    const resolvedMediaUrl = msg.mediaUrl
      ? matrix.mxcToHttp(msg.mediaUrl) || msg.mediaUrl
      : undefined;
    let decodedMediaUrl = resolvedMediaUrl || '';
    try {
      decodedMediaUrl = decodeURIComponent(decodedMediaUrl);
    } catch {
      // Keep raw
    }
    const isGifvVideo = Boolean(
      msg.mediaType === 'video' &&
        resolvedMediaUrl &&
        /(tenor\.com|giphy\.com|\.gif)/i.test(decodedMediaUrl)
    );
    const isGifImage = Boolean(
      msg.mediaType === 'image' &&
        resolvedMediaUrl &&
        /(\.gif(\?|$|&)|tenor\.com|giphy\.com)/i.test(decodedMediaUrl)
    );
    const inlineGifMatch = !resolvedMediaUrl
      ? (msg.body || '').match(/https?:\/\/[^\s<>"]+\.gif(?:\?[^\s<>"]*)?|https?:\/\/(?:www\.)?(?:tenor\.com\/view\/|giphy\.com\/gifs\/)[^\s<>"]+/i)
      : null;
    const inlineGifUrl = inlineGifMatch ? inlineGifMatch[0] : null;
    const inlineGifSrc = inlineGifUrl
      ? /(?:tenor\.com\/view\/|giphy\.com\/gifs\/)/i.test(inlineGifUrl)
        ? `/api/discord/media?url=${encodeURIComponent(inlineGifUrl)}`
        : inlineGifUrl
      : null;
    const directGameUriMatch = (msg.body || '').match(
      /(?:steam|com\.epicgames\.launcher|roblox|minecraft|battlenet|xbox|riotclient):\/\/[^\s<>")]+/i
    );
    const directGameUri = directGameUriMatch ? directGameUriMatch[0] : null;

    const renderAttachmentsAndReactions = () => (
      <>
        {directGameUri && (
          <div className="mt-1.5 max-w-md rounded-lg bg-[var(--bg-card)] border border-[var(--discord-blurple)]/40 p-2.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <Gamepad2 className="w-5 h-5 text-[var(--text-link)] flex-shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-bold text-[var(--text-header)] truncate">
                  Direct Game Invite
                </div>
                <div className="text-[10px] font-mono text-[var(--text-muted)] truncate">
                  {directGameUri}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => steamService.launchGame(directGameUri)}
              className="px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex-shrink-0 cursor-pointer transition-colors"
            >
              Join Game
            </button>
          </div>
        )}

        {msg.mediaType === 'video' && resolvedMediaUrl && (
          isGifvVideo ? (
            <ControllableGif src={resolvedMediaUrl} isVideo autoPlayGifs={autoPlayGifs} blurByDefault={blurImagesByDefault} />
          ) : (
            <div className="mt-1.5 max-w-lg rounded-md overflow-hidden border border-[var(--border-subtle)] bg-black">
              <video
                src={resolvedMediaUrl}
                controls
                playsInline
                className="w-full max-h-[360px] object-contain"
              />
            </div>
          )
        )}

        {inlineGifSrc && (
          <ControllableGif src={inlineGifSrc} alt="GIF" autoPlayGifs={autoPlayGifs} blurByDefault={blurImagesByDefault} />
        )}

        {msg.mediaType === 'image' && resolvedMediaUrl && (
          isGifImage ? (
            <ControllableGif src={resolvedMediaUrl} alt={msg.body || 'GIF'} autoPlayGifs={autoPlayGifs} blurByDefault={blurImagesByDefault} />
          ) : (
            <BlurrableImage
              src={resolvedMediaUrl}
              alt={msg.body || 'Attachment'}
              blurByDefault={blurImagesByDefault}
              onOpenOriginal={() => window.open(resolvedMediaUrl, '_blank', 'noopener,noreferrer')}
              onDownload={() => {
                void (async () => {
                  const cleanBase = (msg.body || '')
                    .replace(/[^\w.\-]+/g, '_')
                    .replace(/^_+|_+$/g, '');
                  let filename = cleanBase;
                  if (!filename || !/\.\w{2,5}$/.test(filename)) {
                    try {
                      const urlPath = new URL(resolvedMediaUrl).pathname.split('/').pop() || '';
                      filename = urlPath && /\.\w{2,5}$/.test(urlPath) ? urlPath : `image-${Date.now()}.png`;
                    } catch {
                      filename = `image-${Date.now()}.png`;
                    }
                  }
                  try {
                    const resp = await fetch(resolvedMediaUrl);
                    if (!resp.ok) throw new Error('Fetch failed');
                    const blob = await resp.blob();
                    const objUrl = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = objUrl;
                    a.download = filename;
                    document.body.appendChild(a);
                    a.click();
                    a.remove();
                    setTimeout(() => URL.revokeObjectURL(objUrl), 1500);
                  } catch {
                    const a = document.createElement('a');
                    a.href = resolvedMediaUrl;
                    a.download = filename;
                    a.target = '_blank';
                    a.rel = 'noopener noreferrer';
                    document.body.appendChild(a);
                    a.click();
                    a.remove();
                  }
                })();
              }}
            />
          )
        )}

        {msg.mediaType === 'audio' && resolvedMediaUrl && (
          <div className="mt-1.5 max-w-md rounded-md bg-[var(--bg-card)] border border-[var(--border-subtle)] p-2.5 flex items-center gap-2.5">
            <Music className="w-4 h-4 text-[var(--discord-blurple)] flex-shrink-0" />
            <audio src={resolvedMediaUrl} controls className="w-full h-8" />
          </div>
        )}

        {msg.mediaType === 'file' && resolvedMediaUrl && (
          <div className="mt-1.5 inline-flex items-center gap-2.5 bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded-md p-3 text-sm">
            <FileText className="w-6 h-6 text-[var(--discord-blurple)]" />
            <a
              href={resolvedMediaUrl}
              target="_blank"
              rel="noreferrer"
              className="text-[var(--text-link)] hover:underline truncate max-w-xs"
            >
              {msg.body || 'Download Attachment'}
            </a>
          </div>
        )}

        {Array.isArray(msg.embeds) &&
          msg.embeds.map((emb, idx) => <DiscordEmbedCard key={`emb_${idx}`} embed={emb} />)}

        {Array.isArray(msg.components) && msg.components.length > 0 && (
          <DiscordComponentRows
            rows={msg.components}
            channelId={msg.discordChannelId || roomId}
            guildId={msg.discordGuildId}
            messageId={msg.id}
          />
        )}

        {extractUrlsFromText(msg.body || '')
          .filter((u) => u !== resolvedMediaUrl)
          .map((u) => (
            <LinkPreviewCard key={u} url={u} />
          ))}

        {reactionEntries.length > 0 && (
          <div className="flex items-center flex-wrap gap-1 mt-1.5">
            {reactionEntries.map(([emoji, users]) => {
              const hasReacted = currentUserId ? users.includes(currentUserId) : false;
              return (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => onAddReaction?.(roomId, msg.id, emoji)}
                  aria-label={`Reaction ${emoji}, ${users.length}`}
                  aria-pressed={hasReacted}
                  className={`px-1.5 py-0.5 rounded-[6px] text-xs font-medium flex items-center gap-1 border transition-colors cursor-pointer ${
                    hasReacted
                      ? 'bg-[var(--discord-blurple)]/20 border-[var(--discord-blurple)] text-[var(--text-header)]'
                      : 'bg-[var(--bg-card)] border-[var(--border-subtle)] text-[var(--text-normal)] hover:border-[var(--discord-blurple)]/50'
                  }`}
                  title={`${users.length} reaction${users.length > 1 ? 's' : ''}`}
                >
                  <span>{emoji}</span>
                  <span className="text-[11px] tabular-nums">{users.length}</span>
                </button>
              );
            })}
          </div>
        )}
      </>
    );

    const renderHoverActions = () => (
      <div
        className={`absolute right-3 ${
          isTopMessage ? 'top-1' : '-top-3.5'
        } transition-opacity flex items-center bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded-md shadow-md p-0.5 z-20 ${
          showReactionPicker
            ? 'opacity-100'
            : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'
        }`}
      >
        {onAddReaction && (
          <>
            {BAR_QUICK_EMOJIS.map(emoji => (
              <button
                key={emoji}
                type="button"
                onClick={() => onAddReaction(roomId, msg.id, emoji)}
                aria-label={`React with ${emoji}`}
                title={`React ${emoji}`}
                className="w-7 h-7 rounded hover:bg-[var(--bg-item-hover)] flex items-center justify-center text-sm cursor-pointer transition-colors"
              >
                {emoji}
              </button>
            ))}

            <div className="relative" ref={reactionPickerRef}>
              <button
                type="button"
                onClick={() => setShowReactionPicker(p => !p)}
                aria-label="Add Reaction"
                aria-expanded={showReactionPicker}
                aria-haspopup="dialog"
                title="Add Reaction"
                className="w-7 h-7 hover:bg-[var(--bg-item-hover)] text-[var(--text-muted)] hover:text-[var(--text-header)] rounded flex items-center justify-center transition-colors cursor-pointer"
              >
                <Smile className="w-4 h-4" />
              </button>
              {showReactionPicker && (
                <div
                  className={`absolute right-0 ${
                    isTopMessage ? 'top-full mt-1' : 'bottom-full mb-1'
                  } z-[9999]`}
                >
                  <EmojiPicker
                    ariaLabel="Reaction Picker"
                    onSelect={emoji => {
                      onAddReaction(roomId, msg.id, emoji);
                      setShowReactionPicker(false);
                    }}
                    onClose={() => setShowReactionPicker(false)}
                  />
                </div>
              )}
            </div>
          </>
        )}

        <button
          type="button"
          onClick={() => onTogglePin(msg.id)}
          aria-label={isPinned ? 'Unpin message' : 'Pin message'}
          aria-pressed={isPinned}
          title={isPinned ? 'Unpin' : 'Pin'}
          className={`w-7 h-7 rounded flex items-center justify-center transition-colors cursor-pointer ${
            isPinned
              ? 'text-[var(--discord-blurple)] bg-[var(--bg-item-active)]'
              : 'hover:bg-[var(--bg-item-hover)] text-[var(--text-muted)] hover:text-[var(--text-header)]'
          }`}
        >
          <Pin className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={() =>
            onReply({
              id: msg.id,
              sender: msg.senderName || msg.sender,
              body: msg.body,
            })
          }
          aria-label="Reply"
          title="Reply"
          className="w-7 h-7 hover:bg-[var(--bg-item-hover)] text-[var(--text-muted)] hover:text-[var(--text-header)] rounded flex items-center justify-center transition-colors cursor-pointer"
        >
          <Reply className="w-4 h-4" />
        </button>

        {onEditMessage && isOwnMessage && (
          <button
            type="button"
            onClick={() => {
              setEditText(msg.body);
              setIsEditing(true);
            }}
            aria-label="Edit message"
            title="Edit"
            className="w-7 h-7 hover:bg-[var(--bg-item-hover)] text-[var(--text-muted)] hover:text-[var(--text-header)] rounded flex items-center justify-center transition-colors cursor-pointer"
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
        )}

        {onDeleteMessage && (
          <button
            type="button"
            onClick={() => onDeleteMessage(roomId, msg.id)}
            aria-label="Delete message"
            title="Delete"
            className="w-7 h-7 hover:bg-[var(--status-dnd)]/20 text-[var(--text-muted)] hover:text-[var(--status-dnd)] rounded flex items-center justify-center transition-colors cursor-pointer"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        )}
      </div>
    );

    if (isCompactMode) {
      return (
        <div
          ref={rowRef}
          className="group relative px-4 -mx-4 py-0.5 mt-0.5 hover:bg-[var(--bg-message-hover)] transition-colors"
        >
          {msg.replyTo && (
            <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)] mb-0.5 pl-12">
              <CornerUpRight className="w-3 h-3 text-[var(--discord-blurple)] flex-shrink-0" />
              <span className="font-medium text-[var(--text-normal)] truncate max-w-[140px]">
                @{msg.replyTo.sender}
              </span>
              <span className="truncate opacity-80">{msg.replyTo.body}</span>
            </div>
          )}

          <div className="flex items-baseline gap-1.5 min-w-0">
            <span className="w-11 flex-shrink-0 text-[10px] text-[var(--text-muted)] tabular-nums select-none text-right pr-1">
              {formatTimestamp(msg.timestamp)}
            </span>
            <div className="flex-1 min-w-0">
              <span className="font-semibold text-[var(--text-header)] text-[14px] hover:underline cursor-pointer mr-1.5">
                {msg.senderName}
              </span>
              {renderSourceBadges(true)}
              {renderRichBody()}
              {renderAttachmentsAndReactions()}
            </div>
          </div>

          {renderHoverActions()}
        </div>
      );
    }

    return (
      <div
        ref={rowRef}
        className={`group relative flex gap-4 px-4 -mx-4 py-0.5 hover:bg-[var(--bg-message-hover)] transition-colors ${
          isSameSender && !msg.replyTo ? 'mt-0.5' : 'mt-[17px]'
        }`}
      >
        {/* Left Gutter: Avatar or Hover Timestamp */}
        {!isSameSender || msg.replyTo ? (
          msg.avatarUrl && !avatarError ? (
            <img
              src={msg.avatarUrl}
              alt={msg.senderName}
              onError={() => setFailedAvatarUrl(msg.avatarUrl || null)}
              className="w-10 h-10 rounded-full object-cover flex-shrink-0 mt-0.5 bg-[var(--bg-channels)]"
            />
          ) : (
            <div className="w-10 h-10 rounded-full bg-[var(--discord-blurple)] flex items-center justify-center text-white font-semibold text-sm flex-shrink-0 mt-0.5">
              {(msg.senderName || 'U').slice(0, 2).toUpperCase()}
            </div>
          )
        ) : (
          <div className="w-10 flex-shrink-0 text-[10px] text-right text-[var(--text-muted)] opacity-0 group-hover:opacity-100 select-none pt-1 tabular-nums">
            {formatTimestamp(msg.timestamp)}
          </div>
        )}

        {/* Main Message Body */}
        <div className="flex-1 min-w-0">
          {msg.interaction && <DiscordInteractionHeader interaction={msg.interaction} onMentionClick={onMentionClick} />}

          {msg.replyTo && (
            <div className="flex items-center gap-1.5 text-xs text-[var(--text-muted)] mb-1">
              <CornerUpRight className="w-3.5 h-3.5 text-[var(--text-muted)] flex-shrink-0" />
              <span className="font-medium text-[var(--text-normal)] truncate max-w-[160px]">
                @{msg.replyTo.sender}
              </span>
              <span className="truncate opacity-80">{msg.replyTo.body}</span>
            </div>
          )}

          {(!isSameSender || msg.replyTo || msg.interaction) && (
            <div className="flex items-baseline gap-2 mb-0.5 flex-wrap">
              <span
                role="button"
                tabIndex={0}
                onClick={() => onMentionClick?.(msg.sender, msg.senderName)}
                style={msg.senderRoleColor ? { color: msg.senderRoleColor } : undefined}
                className="font-medium text-[var(--text-header)] text-[15px] hover:underline cursor-pointer"
              >
                {msg.senderName}
              </span>
              <DiscordGuildTagBadge guildTag={msg.senderGuildTag} />
              {renderSourceBadges(false)}
              <span className="text-[11px] text-[var(--text-muted)] font-normal tabular-nums">
                {formatDiscordTimestamp(msg.timestamp)}
              </span>
              {msg.isEdited && (
                <span className="text-[10px] text-[var(--text-muted)]">(edited)</span>
              )}
              {msg.isDeleted && isLoggerEnabled && (
                <span className="bg-[var(--status-dnd)]/20 text-[var(--status-dnd)] text-[10px] font-semibold px-1 rounded flex items-center gap-0.5">
                  <Trash2 className="w-2.5 h-2.5" />
                  DELETED
                </span>
              )}
            </div>
          )}

          {renderRichBody()}
          {renderAttachmentsAndReactions()}
        </div>

        {renderHoverActions()}
      </div>
    );
  }
);

MessageRow.displayName = 'MessageRow';

interface ChatInputBarProps {
  room: MatrixRoom;
  replyingTo: ReplyTarget | null;
  onCancelReply: () => void;
  onSendMessage: (text: string, replyTo?: ReplyTarget) => void;
  onMediaSent?: (message: MatrixMessage) => void;
  onSendMediaGuest?: (roomId: string, file: File) => Promise<void> | void;
  onOpenLargeFileShare?: () => void;
  onOpenClipper?: () => void;
  onMessageInjected?: (message: MatrixMessage) => void;
  currentUserName?: string;
  isGuestMode?: boolean;
}

const ChatInputBar = React.memo<ChatInputBarProps>(
  ({
    room,
    replyingTo,
    onCancelReply,
    onSendMessage,
    onMediaSent,
    onSendMediaGuest,
    onOpenLargeFileShare,
    onOpenClipper,
    onMessageInjected,
    currentUserName,
    isGuestMode,
  }) => {
    const [inputText, setInputText] = useState('');
    const [isUploading, setIsUploading] = useState(false);
    const [showEmojiTray, setShowEmojiTray] = useState(false);
    const [showPlusMenu, setShowPlusMenu] = useState(false);
    const [mentionQuery, setMentionQuery] = useState<string | null>(null);
    const [mentionIndex, setMentionIndex] = useState(0);

    // Build deduplicated @mention candidates using real Discord display names
    const mentionCandidates = useMemo(() => {
      if (mentionQuery === null) return [];
      const q = mentionQuery.toLowerCase();
      const seen = new Set<string>();
      const list: Array<{ id: string; displayName: string; avatarUrl?: string; tag?: string }> = [];
      for (const m of room.members || []) {
        const name = (m.displayName || '').trim();
        if (!name || name.startsWith('@dc_')) continue;
        const key = name.toLowerCase();
        if (seen.has(key)) continue;
        if (!q || key.includes(q)) {
          seen.add(key);
          list.push({
            id: m.userId,
            displayName: name,
            avatarUrl: m.avatarUrl,
            tag: m.discordId ? 'Discord' : 'Protutech',
          });
        }
      }
      if (!q || 'everyone'.includes(q)) {
        list.push({ id: '@everyone', displayName: 'everyone', tag: 'Notify all' });
      }
      if (!q || 'here'.includes(q)) {
        list.push({ id: '@here', displayName: 'here', tag: 'Notify online' });
      }
      return list.slice(0, 8);
    }, [mentionQuery, room.members]);

    const handleInputChange = (val: string) => {
      setInputText(val);
      const match = val.match(/(?:^|\s)@([^\s@]{0,24})$/);
      if (match) {
        setMentionQuery(match[1]);
        setMentionIndex(0);
      } else {
        setMentionQuery(null);
      }
    };

    const insertMention = (displayName: string) => {
      const next = inputText.replace(/(^|\s)@([^\s@]{0,24})$/, `$1@${displayName} `);
      setInputText(next);
      setMentionQuery(null);
      textareaRef.current?.focus();
    };

    // Voice Message Recording State
    const [isRecordingVoice, setIsRecordingVoice] = useState(false);
    const [voiceSeconds, setVoiceSeconds] = useState(0);
    const mediaRecorderRef = useRef<MediaRecorder | null>(null);
    const voiceChunksRef = useRef<Blob[]>([]);
    const voiceTimerRef = useRef<number | null>(null);

    // Schedule Message Modal State
    const [showScheduleModal, setShowScheduleModal] = useState(false);
    const [scheduleText, setScheduleText] = useState('');
    const [scheduleDelayMin, setScheduleDelayMin] = useState<number>(5);
    const [scheduleCustomTime, setScheduleCustomTime] = useState('');
    const [scheduledQueue, setScheduledQueue] = useState<
      Array<{ id: string; roomId: string; body: string; sendAt: number }>
    >(() => {
      try {
        const raw = localStorage.getItem('protutech_scheduled_messages_v1');
        return raw ? JSON.parse(raw) : [];
      } catch {
        return [];
      }
    });

    // Create Poll Modal State
    const [showPollModal, setShowPollModal] = useState(false);
    const [pollQuestion, setPollQuestion] = useState('');
    const [pollOptions, setPollOptions] = useState<string[]>(['', '']);

    const fileInputRef = useRef<HTMLInputElement>(null);
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const plusMenuRef = useRef<HTMLDivElement>(null);
    const emojiTrayRef = useRef<HTMLDivElement>(null);

    // Process due scheduled messages every second
    useEffect(() => {
      const iv = window.setInterval(() => {
        const now = Date.now();
        setScheduledQueue(prev => {
          const due = prev.filter(item => item.roomId === room.id && item.sendAt <= now);
          if (due.length === 0) return prev;
          due.forEach(item => onSendMessage(item.body));
          const remaining = prev.filter(item => !(item.roomId === room.id && item.sendAt <= now));
          try {
            localStorage.setItem('protutech_scheduled_messages_v1', JSON.stringify(remaining));
          } catch {
            // Ignore
          }
          return remaining;
        });
      }, 1000);
      return () => window.clearInterval(iv);
    }, [room.id, onSendMessage]);

    const startVoiceRecording = async () => {
      setShowPlusMenu(false);
      if (isRecordingVoice) return;
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const recorder = new MediaRecorder(stream);
        voiceChunksRef.current = [];
        recorder.ondataavailable = ev => {
          if (ev.data && ev.data.size > 0) voiceChunksRef.current.push(ev.data);
        };
        recorder.onstop = async () => {
          stream.getTracks().forEach(t => t.stop());
          if (voiceTimerRef.current) {
            window.clearInterval(voiceTimerRef.current);
            voiceTimerRef.current = null;
          }
          const chunks = voiceChunksRef.current;
          voiceChunksRef.current = [];
          if (chunks.length === 0) return;
          const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
          const voiceFile = new File([blob], `voice-message-${Date.now()}.webm`, {
            type: blob.type || 'audio/webm',
          });
          setIsUploading(true);
          try {
            if (!isGuestMode) {
              const sent = await matrix.sendMediaMessage(room.id, voiceFile);
              if (sent) {
                onMediaSent?.(sent);
                return;
              }
            }
            if (isGuestMode && onSendMediaGuest) {
              await onSendMediaGuest(room.id, voiceFile);
              return;
            }
            onSendMessage(`🎤 Voice Message (${Math.max(1, voiceSeconds)}s)`);
          } finally {
            setIsUploading(false);
            setVoiceSeconds(0);
          }
        };
        mediaRecorderRef.current = recorder;
        recorder.start();
        setVoiceSeconds(0);
        setIsRecordingVoice(true);
        voiceTimerRef.current = window.setInterval(() => {
          setVoiceSeconds(s => s + 1);
        }, 1000);
      } catch {
        window.alert('Microphone permission is required to send voice messages.');
      }
    };

    const stopAndSendVoice = () => {
      setIsRecordingVoice(false);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
    };

    const cancelVoiceRecording = () => {
      voiceChunksRef.current = [];
      setIsRecordingVoice(false);
      setVoiceSeconds(0);
      if (voiceTimerRef.current) {
        window.clearInterval(voiceTimerRef.current);
        voiceTimerRef.current = null;
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.onstop = null;
        mediaRecorderRef.current.stream.getTracks().forEach(t => t.stop());
        mediaRecorderRef.current.stop();
      }
    };

    const handleScheduleSubmit = (e: React.FormEvent) => {
      e.preventDefault();
      const body = scheduleText.trim();
      if (!body) return;
      const targetTs = scheduleCustomTime
        ? Math.max(Date.now() + 5000, Date.parse(scheduleCustomTime) || Date.now() + scheduleDelayMin * 60000)
        : Date.now() + scheduleDelayMin * 60000;
      const next = [
        ...scheduledQueue,
        { id: `sched_${Date.now()}`, roomId: room.id, body, sendAt: targetTs },
      ];
      setScheduledQueue(next);
      try {
        localStorage.setItem('protutech_scheduled_messages_v1', JSON.stringify(next));
      } catch {
        // Ignore
      }
      setScheduleText('');
      setScheduleCustomTime('');
      setShowScheduleModal(false);
    };

    const handlePollSubmit = (e: React.FormEvent) => {
      e.preventDefault();
      const q = pollQuestion.trim();
      const opts = pollOptions.map(o => o.trim()).filter(Boolean);
      if (!q || opts.length < 2) return;
      const numberEmojis = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣'];
      const formatted = [
        `📊 **POLL: ${q}**`,
        ...opts.map((opt, idx) => `${numberEmojis[idx] || `${idx + 1}.`} ${opt}`),
        '_React with the matching number emoji to vote!_',
      ].join('\n');
      onSendMessage(formatted);
      setPollQuestion('');
      setPollOptions(['', '']);
      setShowPollModal(false);
    };

    useEffect(() => {
      if (replyingTo) {
        textareaRef.current?.focus();
      }
    }, [replyingTo]);

    useEffect(() => {
      if (!showPlusMenu) return;
      const onPointerDown = (e: MouseEvent) => {
        if (plusMenuRef.current && !plusMenuRef.current.contains(e.target as Node)) {
          setShowPlusMenu(false);
        }
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') setShowPlusMenu(false);
      };
      window.addEventListener('mousedown', onPointerDown);
      window.addEventListener('keydown', onKey);
      return () => {
        window.removeEventListener('mousedown', onPointerDown);
        window.removeEventListener('keydown', onKey);
      };
    }, [showPlusMenu]);

    useEffect(() => {
      if (!showEmojiTray) return;
      const onPointerDown = (e: MouseEvent) => {
        if (emojiTrayRef.current && !emojiTrayRef.current.contains(e.target as Node)) {
          setShowEmojiTray(false);
        }
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') setShowEmojiTray(false);
      };
      window.addEventListener('mousedown', onPointerDown);
      window.addEventListener('keydown', onKey);
      return () => {
        window.removeEventListener('mousedown', onPointerDown);
        window.removeEventListener('keydown', onKey);
      };
    }, [showEmojiTray]);

    const submitCurrentMessage = async () => {
      const trimmed = inputText.trim();
      if (!trimmed) return;

      setInputText('');
      const activeReply = replyingTo || undefined;
      if (replyingTo) onCancelReply();

      // Direct /ai or @ai question to connected AI Agent (optional feature)
      const aiMatch = trimmed.match(/^(?:\/ai|@ai)\s+(.+)$/is);
      if (aiMatch) {
        const aiCfg = aiAgent.getConfig();
        if (aiCfg.enabled && aiCfg.allowSlashAiInChat) {
          const question = aiMatch[1].trim();
          onSendMessage(trimmed, activeReply);
          const aiRes = await aiAgent.ask(question, { saveToHistory: true });
          if (aiRes.ok && aiRes.reply) {
            onSendMessage(`🤖 **AI (${aiRes.model || aiCfg.model}):**\n${aiRes.reply}`);
          } else if (aiRes.error) {
            onSendMessage(`🤖 **AI Error:** ${aiRes.error}`);
          }
          return;
        }
      }

      if (trimmed.startsWith('/')) {
        const cmdResult = await scriptEngine.executeSlashCommand(
          trimmed,
          room.id,
          room.name,
          currentUserName || 'andrex',
          onMessageInjected
        );
        if (cmdResult.handled) {
          return;
        }
      }

      const vencordExt = vencord as unknown as {
        executeMessageSendHooks?: (text: string) => string;
      };
      const finalBody =
        typeof vencordExt.executeMessageSendHooks === 'function'
          ? vencordExt.executeMessageSendHooks(trimmed)
          : trimmed;

      onSendMessage(finalBody, activeReply);
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        void submitCurrentMessage();
      }
    };

    const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;

      setIsUploading(true);
      try {
        const canUseMatrixMedia =
          !isGuestMode &&
          matrix.isAuthenticated() &&
          !room.id.startsWith('guest_') &&
          !room.id.startsWith('temp_');

        if (file.size > 15 * 1024 * 1024 && onOpenLargeFileShare) {
          onOpenLargeFileShare();
          return;
        }
        if (canUseMatrixMedia) {
          const sent = await matrix.sendMediaMessage(room.id, file);
          if (sent) {
            onMediaSent?.(sent);
          } else {
            const mxcUrl = await matrix.uploadMedia(file);
            if (mxcUrl) {
              const httpUrl = matrix.mxcToHttp(mxcUrl);
              onSendMessage(`${file.name} - ${httpUrl}`);
            }
          }
        } else if (onSendMediaGuest) {
          await onSendMediaGuest(room.id, file);
        } else {
          onSendMessage(
            `📎 Attachment: ${file.name} (${Math.max(1, Math.round(file.size / 1024))} KB)`
          );
        }
      } catch (err) {
        console.error('File upload failed:', err);
      } finally {
        setIsUploading(false);
        if (fileInputRef.current) fileInputRef.current.value = '';
      }
    };

    const roomScheduled = scheduledQueue.filter(s => s.roomId === room.id);

    return (
      <div className="px-4 pb-5 pt-1 flex-shrink-0">
        {roomScheduled.length > 0 && (
          <div className="mb-1.5 px-3 py-1.5 rounded-lg bg-indigo-500/15 border border-indigo-500/30 text-xs text-indigo-200 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Clock className="w-3.5 h-3.5 text-indigo-400 flex-shrink-0" />
              <span className="truncate">
                Scheduled ({roomScheduled.length}): &quot;{roomScheduled[0].body}&quot; at{' '}
                {new Date(roomScheduled[0].sendAt).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                const next = scheduledQueue.filter(s => s.id !== roomScheduled[0].id);
                setScheduledQueue(next);
                try {
                  localStorage.setItem('protutech_scheduled_messages_v1', JSON.stringify(next));
                } catch {
                  // Ignore
                }
              }}
              className="text-[11px] text-rose-300 hover:underline cursor-pointer flex-shrink-0"
            >
              Cancel
            </button>
          </div>
        )}

        {isRecordingVoice && (
          <div className="mb-1.5 px-3 py-2 rounded-lg bg-rose-500/15 border border-rose-500/40 text-xs text-rose-200 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse" />
              <span className="font-semibold">
                Recording Voice Message — {Math.floor(voiceSeconds / 60)}:
                {String(voiceSeconds % 60).padStart(2, '0')}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={cancelVoiceRecording}
                className="px-2 py-1 rounded bg-white/10 hover:bg-white/20 text-white text-[11px] font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={stopAndSendVoice}
                className="px-2.5 py-1 rounded bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
              >
                <Square className="w-3 h-3 fill-current" />
                <span>Send Voice</span>
              </button>
            </div>
          </div>
        )}
        {replyingTo && (
          <div className="bg-[var(--bg-channels)] border border-[var(--border-subtle)] border-b-0 rounded-t-lg px-3.5 py-1.5 flex items-center justify-between text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <Reply className="w-3.5 h-3.5 text-[var(--text-muted)] flex-shrink-0" />
              <span className="text-[var(--text-muted)]">Replying to</span>
              <span className="font-semibold text-[var(--text-header)] truncate max-w-[140px]">
                @{replyingTo.sender}
              </span>
              <span className="text-[var(--text-muted)] truncate max-w-xs opacity-80">
                "{replyingTo.body}"
              </span>
            </div>
            <button
              type="button"
              onClick={onCancelReply}
              aria-label="Cancel Reply"
              className="text-[var(--text-muted)] hover:text-[var(--text-header)] p-0.5 rounded hover:bg-[var(--bg-item-hover)] cursor-pointer"
              title="Cancel Reply"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <div
          className={`bg-[var(--bg-message-input)] border border-[var(--border-subtle)] px-3.5 py-2 flex items-center gap-2.5 relative ${
            replyingTo ? 'rounded-b-lg border-t-0' : 'rounded-lg'
          }`}
        >
          <input
            type="file"
            ref={fileInputRef}
            onChange={handleFileUpload}
            className="hidden"
          />

          {/* + Upload / Actions Popover */}
          <div className="relative flex-shrink-0" ref={plusMenuRef}>
            <button
              type="button"
              onClick={() => setShowPlusMenu(prev => !prev)}
              disabled={isUploading}
              aria-label="Message Actions"
              aria-expanded={showPlusMenu}
              aria-haspopup="menu"
              className="text-[var(--text-muted)] hover:text-[var(--text-header)] transition-colors cursor-pointer disabled:opacity-50 flex items-center justify-center"
              title={isUploading ? 'Uploading...' : 'Actions'}
            >
              <PlusCircle className={`w-5 h-5 ${isUploading ? 'animate-spin text-[var(--discord-blurple)]' : ''}`} />
            </button>

            {showPlusMenu && (
              <div
                className="absolute left-0 bottom-full mb-2.5 w-56 max-w-[calc(100vw/var(--app-zoom,1)-24px)] bg-[var(--bg-popout)] border border-[var(--border-subtle)] rounded-md shadow-2xl p-1.5 z-[9999] max-h-[calc(60vh/var(--app-zoom,1))] overflow-y-auto text-xs text-[var(--text-normal)] space-y-0.5"
                role="menu"
              >
                {/* Merged Upload Files (Standard + Large Zero-Cap) */}
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShowPlusMenu(false);
                      fileInputRef.current?.click();
                    }}
                    className="flex-1 flex items-center gap-2 px-2.5 py-1.5 rounded hover:bg-[var(--discord-blurple)] hover:text-white transition-colors cursor-pointer text-left"
                  >
                    <Paperclip className="w-3.5 h-3.5" />
                    <span>Upload Files</span>
                  </button>
                  {onOpenLargeFileShare && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowPlusMenu(false);
                        onOpenLargeFileShare();
                      }}
                      title="Open Zero-Cap Large File Transfer"
                      className="px-1.5 py-1 rounded bg-[var(--bg-channels)] hover:bg-[var(--discord-blurple)] hover:text-white text-[10px] font-bold cursor-pointer"
                    >
                      Zero-Cap
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setShowPlusMenu(false);
                    setShowPollModal(true);
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded hover:bg-[var(--discord-blurple)] hover:text-white transition-colors cursor-pointer text-left"
                >
                  <BarChart2 className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Create Poll</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setShowPlusMenu(false);
                    setScheduleText(inputText);
                    setShowScheduleModal(true);
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded hover:bg-[var(--discord-blurple)] hover:text-white transition-colors cursor-pointer text-left"
                >
                  <Clock className="w-3.5 h-3.5 text-amber-400" />
                  <span>Schedule Message</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void startVoiceRecording()}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded hover:bg-[var(--discord-blurple)] hover:text-white transition-colors cursor-pointer text-left"
                >
                  <Mic className="w-3.5 h-3.5 text-rose-400" />
                  <span>Send Voice Message</span>
                </button>

                {onOpenClipper && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShowPlusMenu(false);
                      onOpenClipper();
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded hover:bg-[var(--discord-blurple)] hover:text-white transition-colors cursor-pointer text-left"
                  >
                    <Film className="w-3.5 h-3.5 text-fuchsia-400" />
                    <span>Insert Clip / Recorder</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* @Mention Autocomplete Popover (real Discord display names) */}
          {mentionQuery !== null && mentionCandidates.length > 0 && (
            <div className="absolute left-3 right-3 bottom-full mb-2 bg-[var(--bg-popout)] border border-[var(--border-subtle)] rounded-lg shadow-2xl p-1.5 z-[9999] max-h-60 overflow-y-auto">
              <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                Members matching @{mentionQuery}
              </div>
              {mentionCandidates.map((cand, idx) => (
                <button
                  key={cand.id}
                  type="button"
                  onMouseDown={e => {
                    e.preventDefault();
                    insertMention(cand.displayName);
                  }}
                  className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded text-xs transition-colors cursor-pointer text-left ${
                    idx === mentionIndex
                      ? 'bg-[var(--discord-blurple)] text-white'
                      : 'text-[var(--text-normal)] hover:bg-[var(--bg-item-hover)]'
                  }`}
                >
                  {cand.avatarUrl ? (
                    <img
                      src={cand.avatarUrl}
                      alt={cand.displayName}
                      className="w-5 h-5 rounded-full object-cover flex-shrink-0"
                    />
                  ) : (
                    <div className="w-5 h-5 rounded-full bg-[var(--discord-blurple)]/80 text-white text-[10px] font-bold flex items-center justify-center flex-shrink-0">
                      @
                    </div>
                  )}
                  <span className="font-semibold truncate flex-1">{cand.displayName}</span>
                  {cand.tag && (
                    <span className="text-[10px] opacity-75 flex-shrink-0">{cand.tag}</span>
                  )}
                </button>
              ))}
            </div>
          )}

          {/* Text Area */}
          <textarea
            ref={textareaRef}
            rows={1}
            value={inputText}
            onChange={e => handleInputChange(e.target.value)}
            onKeyDown={e => {
              if (mentionQuery !== null && mentionCandidates.length > 0) {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setMentionIndex(i => (i + 1) % mentionCandidates.length);
                  return;
                }
                if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setMentionIndex(i => (i - 1 + mentionCandidates.length) % mentionCandidates.length);
                  return;
                }
                if (e.key === 'Enter' || e.key === 'Tab') {
                  e.preventDefault();
                  insertMention(mentionCandidates[mentionIndex]?.displayName || mentionCandidates[0].displayName);
                  return;
                }
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setMentionQuery(null);
                  return;
                }
              }
              handleKeyDown(e);
            }}
            aria-label={`Message #${room.name}`}
            placeholder={`Message #${room.name}`}
            className="bg-transparent border-none outline-none flex-1 min-w-0 text-[var(--text-normal)] placeholder:text-[var(--text-muted)] resize-none max-h-36 py-1 text-sm"
          />

          {/* Quick Insert Clip Button */}
          {onOpenClipper && (
            <button
              type="button"
              onClick={onOpenClipper}
              aria-label="Insert Clip"
              title="Insert Clip / Game Clipper"
              className="text-[var(--text-muted)] hover:text-fuchsia-400 transition-colors cursor-pointer flex-shrink-0"
            >
              <Film className="w-5 h-5" />
            </button>
          )}

          {/* Emoji Picker Button */}
          <div className="relative flex-shrink-0" ref={emojiTrayRef}>
            <button
              type="button"
              onClick={() => setShowEmojiTray(v => !v)}
              aria-label="Add Emoji"
              aria-expanded={showEmojiTray}
              aria-haspopup="dialog"
              className="text-[var(--text-muted)] hover:text-[var(--text-header)] transition-colors cursor-pointer flex items-center justify-center"
              title="Emoji"
            >
              <Smile className="w-5 h-5" />
            </button>
            {showEmojiTray && (
              <div className="absolute right-0 bottom-full mb-2 z-[9999]">
                <EmojiPicker
                  ariaLabel="Emoji Picker"
                  onSelect={emoji => {
                    setInputText(prev => prev + emoji);
                    setShowEmojiTray(false);
                    textareaRef.current?.focus();
                  }}
                  onSelectGif={gifUrl => {
                    onSendMessage(gifUrl);
                    setShowEmojiTray(false);
                  }}
                  onClose={() => setShowEmojiTray(false)}
                />
              </div>
            )}
          </div>

          {/* Voice Message Quick Button */}
          <button
            type="button"
            onClick={() => (isRecordingVoice ? stopAndSendVoice() : void startVoiceRecording())}
            aria-label={isRecordingVoice ? 'Stop & Send Voice Message' : 'Send Voice Message'}
            className={`transition-colors cursor-pointer flex-shrink-0 ${
              isRecordingVoice
                ? 'text-rose-400 animate-pulse'
                : 'text-[var(--text-muted)] hover:text-[var(--text-header)]'
            }`}
            title={isRecordingVoice ? 'Stop & Send Voice Message' : 'Send Voice Message'}
          >
            {isRecordingVoice ? <Square className="w-5 h-5 fill-current" /> : <Mic className="w-5 h-5" />}
          </button>

          {/* Send Message Button */}
          <button
            type="button"
            onClick={() => void submitCurrentMessage()}
            disabled={!inputText.trim()}
            aria-label="Send Message"
            className={`p-1.5 rounded transition-colors cursor-pointer flex-shrink-0 ${
              inputText.trim()
                ? 'bg-[var(--discord-blurple)] text-white hover:bg-[var(--discord-blurple-hover)]'
                : 'text-[var(--text-muted)] opacity-50 cursor-not-allowed'
            }`}
            title="Send"
          >
            <Send className="w-4 h-4" />
          </button>
        </div>

        {/* Schedule Message Modal */}
        {showScheduleModal && (
          <div
            className="fixed inset-0 z-[9999] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setShowScheduleModal(false)}
          >
            <form
              onSubmit={handleScheduleSubmit}
              onClick={e => e.stopPropagation()}
              className="w-full max-w-md rounded-xl bg-[var(--bg-popout)] border border-[var(--border-subtle)] shadow-2xl p-4 space-y-3 text-xs"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-[var(--text-header)] flex items-center gap-1.5">
                  <Clock className="w-4 h-4 text-amber-400" />
                  <span>Schedule Message</span>
                </h3>
                <button
                  type="button"
                  onClick={() => setShowScheduleModal(false)}
                  className="text-[var(--text-muted)] hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <textarea
                rows={3}
                value={scheduleText}
                onChange={e => setScheduleText(e.target.value)}
                placeholder={`Message to send in #${room.name}...`}
                className="w-full rounded-lg bg-[var(--bg-message-input)] border border-[var(--border-subtle)] p-2.5 text-sm text-[var(--text-header)] outline-none focus:border-[var(--discord-blurple)]"
                required
              />
              <div className="flex items-center gap-1.5 flex-wrap">
                {[1, 5, 15, 60].map(m => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => {
                      setScheduleDelayMin(m);
                      setScheduleCustomTime('');
                    }}
                    className={`px-2.5 py-1 rounded font-semibold cursor-pointer ${
                      !scheduleCustomTime && scheduleDelayMin === m
                        ? 'bg-[var(--discord-blurple)] text-white'
                        : 'bg-[var(--bg-channels)] text-[var(--text-normal)] hover:bg-[var(--bg-item-hover)]'
                    }`}
                  >
                    In {m >= 60 ? '1 hour' : `${m}m`}
                  </button>
                ))}
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-[var(--text-muted)] mb-1">
                  Or pick exact date &amp; time
                </label>
                <input
                  type="datetime-local"
                  value={scheduleCustomTime}
                  onChange={e => setScheduleCustomTime(e.target.value)}
                  className="w-full rounded-lg bg-[var(--bg-channels)] border border-[var(--border-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-header)]"
                />
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowScheduleModal(false)}
                  className="px-3 py-1.5 rounded-lg bg-[var(--bg-channels)] text-[var(--text-normal)] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-3.5 py-1.5 rounded-lg bg-[var(--discord-blurple)] hover:bg-[var(--discord-blurple-hover)] text-white font-bold cursor-pointer"
                >
                  Schedule
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Create Poll Modal */}
        {showPollModal && (
          <div
            className="fixed inset-0 z-[9999] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setShowPollModal(false)}
          >
            <form
              onSubmit={handlePollSubmit}
              onClick={e => e.stopPropagation()}
              className="w-full max-w-md rounded-xl bg-[var(--bg-popout)] border border-[var(--border-subtle)] shadow-2xl p-4 space-y-3 text-xs"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-[var(--text-header)] flex items-center gap-1.5">
                  <BarChart2 className="w-4 h-4 text-cyan-400" />
                  <span>Create Poll</span>
                </h3>
                <button
                  type="button"
                  onClick={() => setShowPollModal(false)}
                  className="text-[var(--text-muted)] hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <input
                type="text"
                value={pollQuestion}
                onChange={e => setPollQuestion(e.target.value)}
                placeholder="Ask a question..."
                className="w-full rounded-lg bg-[var(--bg-message-input)] border border-[var(--border-subtle)] px-3 py-2 text-sm text-[var(--text-header)] outline-none focus:border-[var(--discord-blurple)]"
                required
              />
              <div className="space-y-1.5">
                {pollOptions.map((opt, idx) => (
                  <div key={idx} className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={opt}
                      onChange={e =>
                        setPollOptions(prev => prev.map((v, i) => (i === idx ? e.target.value : v)))
                      }
                      placeholder={`Option ${idx + 1}`}
                      className="flex-1 rounded-lg bg-[var(--bg-channels)] border border-[var(--border-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-header)] outline-none focus:border-[var(--discord-blurple)]"
                      required={idx < 2}
                    />
                    {pollOptions.length > 2 && (
                      <button
                        type="button"
                        onClick={() => setPollOptions(prev => prev.filter((_, i) => i !== idx))}
                        className="p-1 text-[var(--text-muted)] hover:text-rose-400 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
                {pollOptions.length < 6 && (
                  <button
                    type="button"
                    onClick={() => setPollOptions(prev => [...prev, ''])}
                    className="text-[11px] font-semibold text-[var(--text-link)] hover:underline cursor-pointer"
                  >
                    + Add another option
                  </button>
                )}
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowPollModal(false)}
                  className="px-3 py-1.5 rounded-lg bg-[var(--bg-channels)] text-[var(--text-normal)] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-3.5 py-1.5 rounded-lg bg-[var(--discord-blurple)] hover:bg-[var(--discord-blurple-hover)] text-white font-bold cursor-pointer"
                >
                  Post Poll
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    );
  }
);

ChatInputBar.displayName = 'ChatInputBar';

export const ChatArea: React.FC<ChatAreaProps> = React.memo(({
  room,
  messages,
  onSendMessage,
  onMediaSent,
  onSendMediaGuest,
  onEditMessage,
  onAddReaction,
  onJoinVoice,
  isVoiceActive,
  onToggleMemberList,
  showMemberList,
  onOpenSyncLater,
  onDeleteMessage,
  onOpenActivity,
  onOpenLargeFileShare,
  onOpenCoBrowse,
  onOpenClipper,
  onOpenAiAgent,
  onOpenScripts,
  onMessageInjected,
  currentUserId,
  currentUserName,
  isGuestMode,
  onEditChannel,
  onSelectUser,
  onOpenInviteModal,
}) => {
  const [pinSearch, setPinSearch] = useState('');
  const [mPrefs, setMPrefs] = useState(() => mediaPrefs.getPrefs());
  useEffect(() => mediaPrefs.subscribe(setMPrefs), []);

  const handleMentionClick = useCallback(
    (rawId: string, displayName: string) => {
      if (!onSelectUser) return;
      const cleanId = String(rawId || '').replace(/^@dc_|:discord\.bridge$/g, '');
      const matched = (room.members || []).find(
        m =>
          m.userId === rawId ||
          (cleanId && (String(m.discordId || '') === cleanId || m.userId.includes(cleanId))) ||
          m.displayName.toLowerCase() === displayName.toLowerCase()
      );
      if (matched) {
        onSelectUser(matched);
        return;
      }
      onSelectUser({
        userId: cleanId ? `@dc_${cleanId}:discord.bridge` : `@${displayName}:local.protutech`,
        displayName: displayName || 'Discord User',
        discordId: /^\d+$/.test(cleanId) ? cleanId : undefined,
        isDiscordBridged: /^\d+$/.test(cleanId),
      });
    },
    [onSelectUser, room.members]
  );
  const [slowmodeRemaining, setSlowmodeRemaining] = useState(0);
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [inviteCopied, setInviteCopied] = useState(false);
  const [inviteSearch, setInviteSearch] = useState('');
  const [invitedRoomIds, setInvitedRoomIds] = useState<Record<string, boolean>>({});
  const [activeStreamTarget, setActiveStreamTarget] = useState<DiscordStreamTarget | null>(null);
  const [visibleMessageLimit, setVisibleMessageLimit] = useState(80);
  useEffect(() => {
    setVisibleMessageLimit(80);
  }, [room.id]);

  useEffect(() => {
    setSlowmodeRemaining(0);
  }, [room.id]);

  useEffect(() => {
    if (slowmodeRemaining <= 0) return;
    const timer = window.setInterval(() => {
      setSlowmodeRemaining(prev => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [slowmodeRemaining]);
  const [searchState, setSearchState] = useState<{ roomId: string; query: string }>({
    roomId: room.id,
    query: '',
  });
  const [replyState, setReplyState] = useState<{ roomId: string; target: ReplyTarget } | null>(null);
  const [isCompactMode, setIsCompactMode] = useState<boolean>(
    () => discordSettingsSync.getSettings().messageDisplayCompact
  );
  const [isChannelMuted, setIsChannelMuted] = useState(false);
  const [showToolsMenu, setShowToolsMenu] = useState(false);
  const [pinnedByRoom, setPinnedByRoom] = useState<Record<string, string[]>>(loadPinnedMessages);
  const [pinsPopoverRoomId, setPinsPopoverRoomId] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const toolsMenuRef = useRef<HTMLDivElement>(null);
  const pinsPopoverRef = useRef<HTMLDivElement>(null);
  const pinsButtonRef = useRef<HTMLButtonElement>(null);
  const messageElementsRef = useRef<Map<string, HTMLDivElement>>(new Map());

  const showPinsPopover = pinsPopoverRoomId === room.id;

  useEffect(() => {
    return discordSettingsSync.subscribe(settings => {
      setIsCompactMode(settings.messageDisplayCompact);
    });
  }, []);

  useEffect(() => {
    if (!showToolsMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      if (toolsMenuRef.current && !toolsMenuRef.current.contains(e.target as Node)) {
        setShowToolsMenu(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowToolsMenu(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [showToolsMenu]);

  useEffect(() => {
    if (!showPinsPopover) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      const inPopover = pinsPopoverRef.current?.contains(target);
      const inTrigger = pinsButtonRef.current?.contains(target);
      if (!inPopover && !inTrigger) {
        setPinsPopoverRoomId(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPinsPopoverRoomId(null);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [showPinsPopover]);

  const searchQuery = searchState.roomId === room.id ? searchState.query : '';
  const replyingTo = replyState?.roomId === room.id ? replyState.target : null;

  const setSearchQuery = useCallback(
    (query: string) => {
      setSearchState({ roomId: room.id, query });
    },
    [room.id]
  );

  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, []);

  useEffect(() => {
    scrollToBottom();
  }, [messages.length, room.id, scrollToBottom]);

  const handleReply = useCallback(
    (target: ReplyTarget) => {
      setReplyState({ roomId: room.id, target });
    },
    [room.id]
  );

  const handleCancelReply = useCallback(() => {
    setReplyState(null);
  }, []);

  const registerMessageRef = useCallback((id: string, el: HTMLDivElement | null) => {
    if (el) {
      messageElementsRef.current.set(id, el);
    } else {
      messageElementsRef.current.delete(id);
    }
  }, []);

  const handleTogglePin = useCallback(
    (messageId: string) => {
      setPinnedByRoom(prev => {
        const current = prev[room.id] || [];
        const exists = current.includes(messageId);
        const updated = exists
          ? current.filter(id => id !== messageId)
          : [...current, messageId];
        const next = { ...prev, [room.id]: updated };
        try {
          localStorage.setItem(PINNED_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // Ignore storage quota errors
        }
        return next;
      });
    },
    [room.id]
  );

  const handleJumpToMessage = useCallback(
    (messageId: string) => {
      setPinsPopoverRoomId(null);
      if (searchQuery) {
        setSearchState({ roomId: room.id, query: '' });
      }
      requestAnimationFrame(() => {
        const el = messageElementsRef.current.get(messageId);
        el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    },
    [room.id, searchQuery]
  );

  const isLoggerEnabled = vencord.isPluginEnabled('messageLogger');
  const effectiveUserId = currentUserId || matrix.getUserId() || '@guest:chat.protutech.vip';

  const pinnedIdsForRoom = useMemo(
    () => pinnedByRoom[room.id] || [],
    [pinnedByRoom, room.id]
  );
  const pinnedIdSet = useMemo(() => new Set(pinnedIdsForRoom), [pinnedIdsForRoom]);
  const pinnedMessages = useMemo(
    () => messages.filter(m => pinnedIdSet.has(m.id)),
    [messages, pinnedIdSet]
  );

  const displayedMessages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return messages;
    return messages.filter(
      m =>
        m.body.toLowerCase().includes(q) ||
        m.senderName.toLowerCase().includes(q)
    );
  }, [messages, searchQuery]);

  return (
    <div className="flex-1 h-full bg-[var(--bg-chat)] flex flex-col min-w-0 select-text overflow-hidden">
      {/* Channel Header */}
      <div className="h-12 relative border-b border-[var(--border-subtle)] px-3 sm:px-4 flex items-center justify-between gap-2 select-none flex-shrink-0 z-10 bg-[var(--bg-chat)]">
        {/* Left: # + Channel Name + Topic */}
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <Hash className="w-5 h-5 text-[var(--text-muted)] flex-shrink-0" />
          <span className="font-semibold text-[var(--text-header)] text-[15px] truncate">
            {room.name}
          </span>
          {room.isSynced ||
          room.syncSource === 'discord' ||
          room.discordChannelId ||
          room.serverKind === 'discord' ? (
            <span
              className="text-[10px] px-1.5 py-0.5 rounded-full bg-[#5865F2]/20 text-[#9aa4ff] border border-[#5865F2]/35 font-bold uppercase tracking-wide flex-shrink-0"
              title="Synced Discord Conversation"
            >
              Discord
            </span>
          ) : (
            <span
              className="text-[10px] px-1.5 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 font-bold uppercase tracking-wide flex-shrink-0"
              title="Protutech Exclusive Native Conversation"
            >
              Protutech Exclusive
            </span>
          )}
          {room.topic && (
            <>
              <div className="w-[1px] h-5 bg-[var(--border-subtle)] mx-1 flex-shrink-0 hidden sm:block" />
              <span className="text-xs text-[var(--text-muted)] truncate min-w-0 hidden sm:block">
                {room.topic}
              </span>
            </>
          )}
          {room.nsfw && (
            <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 text-[10px] font-bold flex-shrink-0">
              18+
            </span>
          )}
          {(room.slowmodeSeconds || 0) > 0 && (
            <span className="px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 text-[10px] font-semibold flex-shrink-0">
              Slowmode {slowmodeRemaining > 0 ? `${slowmodeRemaining}s` : `${room.slowmodeSeconds}s`}
            </span>
          )}
          {room.isPrivate && (
            <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px] font-semibold flex-shrink-0">
              Private
            </span>
          )}
          {onEditChannel && (
            <button
              type="button"
              onClick={() => onEditChannel(room)}
              title="Channel Settings"
              className="p-1 rounded hover:bg-[var(--bg-item-hover)] text-[var(--text-muted)] hover:text-[var(--text-header)] transition-colors cursor-pointer flex-shrink-0"
            >
              ⚙️
            </button>
          )}
        </div>

        {/* Right: Channel Actions & Search */}
        <div className="flex items-center gap-0.5 text-[var(--text-muted)] flex-shrink-0">
          {/* Voice Call */}
          <button
            type="button"
            onClick={() => onJoinVoice(room)}
            aria-label="Join Voice Call"
            aria-pressed={isVoiceActive}
            className={`w-8 h-8 rounded hover:bg-[var(--bg-item-hover)] flex items-center justify-center transition-colors cursor-pointer ${
              isVoiceActive
                ? 'text-[var(--status-online)]'
                : 'hover:text-[var(--text-header)]'
            }`}
            title="Start Voice Call"
          >
            <PhoneCall className="w-[18px] h-[18px]" />
          </button>

          {/* Silent Call (Start Call Without Ringing Everyone) */}
          {(room.isGroupChat || room.isDirect) && (
            <button
              type="button"
              onClick={() => onJoinVoice(room, { silent: true })}
              aria-label="Start Silent Call (No Ring)"
              data-testid="chat-silent-call-btn"
              className="px-2 h-8 rounded hover:bg-[var(--bg-item-hover)] hover:text-[var(--text-header)] flex items-center gap-1 text-[11px] font-semibold transition-colors cursor-pointer"
              title="Start Call Silently (Join without ringing everyone in the group)"
            >
              <BellOff className="w-3.5 h-3.5 text-amber-400" />
              <span className="hidden md:inline">Silent Call</span>
            </button>
          )}

          {/* Notification Bell */}
          <button
            type="button"
            onClick={() => mediaPrefs.toggleBlurImagesByDefault()}
            aria-label="Toggle Blur Images"
            title={mPrefs.blurImagesByDefault ? 'Images Blurred by Default (Click to Unblur)' : 'Blur All Images by Default'}
            className={`w-8 h-8 rounded hover:bg-[var(--bg-item-hover)] flex items-center justify-center transition-colors cursor-pointer ${
              mPrefs.blurImagesByDefault ? 'text-amber-400 bg-amber-500/15' : 'hover:text-[var(--text-header)]'
            }`}
          >
            <EyeOff className="w-[18px] h-[18px]" />
          </button>

          {onOpenInviteModal && (
            <button
              type="button"
              onClick={onOpenInviteModal}
              aria-label="Invite People"
              title="Invite Friends (Web & App Link)"
              className="w-8 h-8 rounded hover:bg-[var(--bg-item-hover)] hover:text-[var(--text-header)] flex items-center justify-center transition-colors cursor-pointer"
            >
              <UserPlus className="w-[18px] h-[18px]" />
            </button>
          )}

          {/* Notification Bell */}
          <button
            type="button"
            onClick={() => setIsChannelMuted(m => !m)}
            aria-label={isChannelMuted ? 'Unmute Channel' : 'Mute Channel'}
            aria-pressed={isChannelMuted}
            className="w-8 h-8 rounded hover:bg-[var(--bg-item-hover)] hover:text-[var(--text-header)] flex items-center justify-center transition-colors cursor-pointer"
            title={isChannelMuted ? 'Unmute Channel' : 'Mute Channel'}
          >
            {isChannelMuted ? (
              <BellOff className="w-[18px] h-[18px]" />
            ) : (
              <Bell className="w-[18px] h-[18px]" />
            )}
          </button>

          {/* Pinned Messages */}
          <button
            ref={pinsButtonRef}
            type="button"
            data-testid="chat-pins-btn"
            aria-label="Pinned Messages"
            aria-expanded={showPinsPopover}
            aria-haspopup="dialog"
            onClick={() => setPinsPopoverRoomId(prev => (prev === room.id ? null : room.id))}
            className={`relative flex w-8 h-8 rounded hover:bg-[var(--bg-item-hover)] items-center justify-center transition-colors cursor-pointer ${
              showPinsPopover || pinnedMessages.length > 0
                ? 'text-[var(--text-header)]'
                : 'hover:text-[var(--text-header)]'
            } ${showPinsPopover ? 'bg-[var(--bg-item-hover)]' : ''}`}
            title="Pinned Messages"
          >
            <Pin className="w-[18px] h-[18px]" />
            {pinnedMessages.length > 0 && (
              <span className="absolute -top-0.5 -right-0.5 min-w-[14px] h-[14px] px-0.5 rounded-full bg-[var(--discord-blurple)] text-white text-[9px] font-bold flex items-center justify-center leading-none">
                {pinnedMessages.length}
              </span>
            )}
          </button>

          {/* Member List Toggle */}
          <button
            type="button"
            onClick={onToggleMemberList}
            aria-label="Toggle Member List"
            aria-pressed={showMemberList}
            className={`w-8 h-8 rounded hover:bg-[var(--bg-item-hover)] flex items-center justify-center transition-colors cursor-pointer ${
              showMemberList ? 'text-[var(--text-header)]' : 'hover:text-[var(--text-header)]'
            }`}
            title="Members"
          >
            <Users className="w-[18px] h-[18px]" />
          </button>

          {/* Large File Share */}
          {onOpenLargeFileShare && (
            <button
              type="button"
              onClick={onOpenLargeFileShare}
              data-testid="chat-large-file-btn"
              aria-label="Large Files"
              className="w-8 h-8 rounded hover:bg-[var(--bg-item-hover)] hover:text-[var(--text-header)] flex items-center justify-center transition-colors cursor-pointer"
              title="Large Files"
            >
              <Package className="w-[18px] h-[18px]" />
            </button>
          )}

          {/* Optional AI Agent (All APIs + Self-Hosted) */}
          {onOpenAiAgent && (
            <button
              type="button"
              onClick={onOpenAiAgent}
              data-testid="chat-ai-agent-btn"
              aria-label="AI Agent"
              className="w-8 h-8 rounded hover:bg-[var(--bg-item-hover)] hover:text-indigo-400 flex items-center justify-center transition-colors cursor-pointer"
              title="AI Agent (Connect API or Self-Hosted LLM)"
            >
              <Bot className="w-[18px] h-[18px]" />
            </button>
          )}

          {/* Invite People from Chat */}
          <button
            type="button"
            onClick={() => {
              setInviteCopied(false);
              setInviteSearch('');
              setShowInviteModal(true);
            }}
            aria-label="Invite People"
            className="w-8 h-8 rounded hover:bg-[var(--bg-item-hover)] hover:text-emerald-400 flex items-center justify-center transition-colors cursor-pointer"
            title="Invite People to Chat / Call"
          >
            <UserPlus className="w-[18px] h-[18px]" />
          </button>

          {/* Co-Browse */}
          {onOpenCoBrowse && (
            <button
              type="button"
              onClick={onOpenCoBrowse}
              data-testid="chat-cobrowse-btn"
              aria-label="Co-Browse"
              className="w-8 h-8 rounded hover:bg-[var(--bg-item-hover)] hover:text-[var(--text-header)] flex items-center justify-center transition-colors cursor-pointer"
              title="Co-Browse"
            >
              <Globe className="w-[18px] h-[18px]" />
            </button>
          )}

          {/* Channel Tools Popover */}
          <div className="relative" ref={toolsMenuRef}>
            <button
              type="button"
              onClick={() => setShowToolsMenu(prev => !prev)}
              aria-label="Channel Tools"
              aria-expanded={showToolsMenu}
              aria-haspopup="menu"
              className={`w-8 h-8 rounded hover:bg-[var(--bg-item-hover)] flex items-center justify-center transition-colors cursor-pointer ${
                showToolsMenu ? 'text-[var(--text-header)] bg-[var(--bg-item-hover)]' : 'hover:text-[var(--text-header)]'
              }`}
              title="Tools"
            >
              <MoreVertical className="w-[18px] h-[18px]" />
            </button>

            {showToolsMenu && (
              <div
                className="absolute right-0 top-9 w-48 max-w-[calc(100vw/var(--app-zoom,1)-24px)] bg-[var(--bg-popout)] border border-[var(--border-subtle)] rounded-md shadow-2xl p-1.5 z-[9999] max-h-[calc(60vh/var(--app-zoom,1))] overflow-y-auto text-xs text-[var(--text-normal)]"
                role="menu"
              >
                {onOpenLargeFileShare && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShowToolsMenu(false);
                      onOpenLargeFileShare();
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded hover:bg-[var(--discord-blurple)] hover:text-white transition-colors cursor-pointer text-left"
                  >
                    <Package className="w-3.5 h-3.5" />
                    <span>Large Files</span>
                  </button>
                )}

                {onOpenCoBrowse && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShowToolsMenu(false);
                      onOpenCoBrowse();
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded hover:bg-[var(--discord-blurple)] hover:text-white transition-colors cursor-pointer text-left"
                  >
                    <Globe className="w-3.5 h-3.5" />
                    <span>Co-Browse</span>
                  </button>
                )}

                {onOpenActivity && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShowToolsMenu(false);
                      onOpenActivity();
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded hover:bg-[var(--discord-blurple)] hover:text-white transition-colors cursor-pointer text-left"
                  >
                    <Gamepad2 className="w-3.5 h-3.5" />
                    <span>Activities</span>
                  </button>
                )}

                {onOpenScripts && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShowToolsMenu(false);
                      onOpenScripts();
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded hover:bg-[var(--discord-blurple)] hover:text-white transition-colors cursor-pointer text-left"
                  >
                    <Terminal className="w-3.5 h-3.5" />
                    <span>Scripts</span>
                  </button>
                )}

                <div className="h-px bg-[var(--border-subtle)] my-1" />

                {room.isSynced ? (
                  <div className="px-2.5 py-1.5 text-[11px] text-[var(--status-online)] flex items-center gap-1.5 font-medium">
                    <Check className="w-3.5 h-3.5" />
                    <span>Synced</span>
                  </div>
                ) : (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShowToolsMenu(false);
                      onOpenSyncLater?.(room);
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded hover:bg-[var(--discord-blurple)] hover:text-white transition-colors cursor-pointer text-left"
                  >
                    <LinkIcon className="w-3.5 h-3.5" />
                    <span>Sync Channel</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Search Input */}
          <div className="ml-1 bg-[var(--bg-message-input)] border border-[var(--border-subtle)] rounded px-2 py-1 flex items-center gap-1.5 text-xs text-[var(--text-normal)] w-28 sm:w-36 focus-within:w-44 focus-within:border-[var(--discord-blurple)] transition-all duration-200">
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              aria-label="Search messages"
              placeholder="Search"
              className="bg-transparent border-none outline-none w-full min-w-0 text-[var(--text-normal)] placeholder:text-[var(--text-muted)] text-xs"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="text-[var(--text-muted)] hover:text-[var(--text-header)] cursor-pointer flex-shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            ) : (
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] flex-shrink-0" />
            )}
          </div>
        </div>

        {/* Pinned Messages Popover */}
        {showPinsPopover && (
          <div
            ref={pinsPopoverRef}
            data-testid="chat-pins-popover"
            role="dialog"
            aria-label="Pinned Messages"
            className="absolute right-3 top-11 w-80 max-w-[calc(100vw/var(--app-zoom,1)-24px)] bg-[var(--bg-popout)] border border-[var(--border-subtle)] rounded-lg shadow-2xl p-2.5 z-[9999] max-h-[calc(60vh/var(--app-zoom,1))] overflow-y-auto text-[var(--text-normal)]"
          >
            <div className="flex items-center justify-between pb-2 mb-2 border-b border-[var(--border-subtle)]">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--text-header)]">
                <Pin className="w-3.5 h-3.5 text-[var(--discord-blurple)]" />
                <span>Pinned Messages</span>
                <span className="text-[11px] font-normal text-[var(--text-muted)]">
                  ({pinnedMessages.length})
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPinsPopoverRoomId(null)}
                aria-label="Close pinned messages"
                className="p-1 rounded hover:bg-[var(--bg-item-hover)] text-[var(--text-muted)] hover:text-[var(--text-header)] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {pinnedMessages.length > 0 && (
              <div className="mb-2">
                <input
                  type="text"
                  value={pinSearch}
                  onChange={e => setPinSearch(e.target.value)}
                  placeholder="Search pinned messages..."
                  className="w-full px-2.5 py-1 rounded bg-[var(--bg-message-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-header)] placeholder:text-[var(--text-muted)] outline-none focus:border-[#5865f2]"
                />
              </div>
            )}
            {pinnedMessages.length === 0 ? (
              <div className="py-6 text-center text-xs text-[var(--text-muted)]">
                No pinned messages yet
              </div>
            ) : (
              <div className="space-y-2">
                {pinnedMessages
                  .filter(
                    pm =>
                      !pinSearch.trim() ||
                      (pm.body || '').toLowerCase().includes(pinSearch.trim().toLowerCase()) ||
                      (pm.senderName || '').toLowerCase().includes(pinSearch.trim().toLowerCase())
                  )
                  .map(pinnedMsg => (
                  <div
                    key={pinnedMsg.id}
                    className="p-2.5 rounded-md bg-[var(--bg-card)] border border-[var(--border-subtle)] space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-semibold text-[var(--text-header)] truncate">
                        {pinnedMsg.senderName}
                      </span>
                      <span className="text-[var(--text-muted)] tabular-nums flex-shrink-0">
                        {formatTimestamp(pinnedMsg.timestamp)}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--text-normal)] line-clamp-3 break-words">
                      {pinnedMsg.body || (pinnedMsg.mediaType ? `[${pinnedMsg.mediaType}]` : '')}
                    </p>
                    <div className="flex items-center justify-end gap-1.5 pt-0.5">
                      <button
                        type="button"
                        onClick={() => handleJumpToMessage(pinnedMsg.id)}
                        aria-label={`Jump to message from ${pinnedMsg.senderName}`}
                        className="px-2 py-0.5 rounded bg-[var(--discord-blurple)] hover:bg-[var(--discord-blurple-hover)] text-white text-[11px] font-medium cursor-pointer transition-colors"
                      >
                        Jump
                      </button>
                      <button
                        type="button"
                        onClick={() => handleTogglePin(pinnedMsg.id)}
                        aria-label={`Unpin message from ${pinnedMsg.senderName}`}
                        className="px-2 py-0.5 rounded bg-[var(--bg-item-hover)] hover:bg-[var(--bg-item-active)] text-[var(--text-normal)] text-[11px] font-medium cursor-pointer transition-colors"
                      >
                        Unpin
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Discord-Style Centered Call Stage Banner (Large Profile Avatars + Green Call Buttons) */}
      {room.activeCall && room.activeCall.participants.length > 0 && (
        <div className="px-4 py-4 bg-[#0b0d12] border-b border-[var(--border-subtle)] flex flex-col items-center justify-center gap-3 flex-shrink-0 select-none">
          {room.activeCall.startedAt && (
            <div className="px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-[11px] font-semibold text-emerald-400 flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
              <span>Call Duration:</span>
              <CallTimer startedAt={room.activeCall.startedAt} />
            </div>
          )}
          <div className="flex items-center justify-center flex-wrap gap-4">
            {room.activeCall.participants.map(rawP => {
              const uid = String(rawP.userId || '');
              const matchedMember = (room.members || []).find(
                m =>
                  String(m.discordId || '') === uid ||
                  m.userId === `@dc_${uid}:discord.bridge` ||
                  (uid.length >= 4 &&
                    (String(m.discordId || '').endsWith(uid) || m.userId.includes(uid)))
              );
              const isGeneric = !rawP.username || /^User\s+\d+$/i.test(rawP.username.trim());
              const displayName =
                (isGeneric && matchedMember?.displayName) ||
                rawP.username ||
                matchedMember?.displayName ||
                'Discord User';
              const avatarUrl = rawP.avatarUrl || matchedMember?.avatarUrl;

              return (
                <div
                  key={rawP.userId}
                  title={displayName}
                  className="flex flex-col items-center gap-1 group"
                >
                  <div className="relative">
                    {avatarUrl ? (
                      <img
                        src={avatarUrl}
                        alt={displayName}
                        className="w-16 h-16 rounded-full object-cover ring-2 ring-emerald-500/70 shadow-lg transition-transform group-hover:scale-105"
                      />
                    ) : (
                      <div className="w-16 h-16 rounded-full bg-[var(--discord-blurple)] text-white text-lg font-bold flex items-center justify-center ring-2 ring-emerald-500/70 shadow-lg">
                        {displayName.slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    {rawP.selfStream && (
                      <button
                        type="button"
                        onClick={() =>
                          setActiveStreamTarget({
                            userId: uid,
                            username: displayName,
                            avatarUrl,
                            guildId: rawP.guildId || room.discordGuildId,
                            channelId: rawP.channelId || room.discordChannelId,
                            channelName: room.name,
                            streamKey: rawP.streamKey,
                          })
                        }
                        title={`Preview & Watch ${displayName}'s Screen Share`}
                        className="absolute -top-1 -right-1 px-1.5 py-0.5 rounded-full bg-rose-600 hover:bg-rose-500 text-white text-[8px] font-extrabold uppercase shadow cursor-pointer"
                      >
                        LIVE
                      </button>
                    )}
                    {(rawP.selfDeaf || rawP.selfMute) && (
                      <span
                        title={rawP.selfDeaf ? 'Deafened' : 'Muted'}
                        className="absolute -bottom-0.5 -right-0.5 w-6 h-6 rounded-full bg-[#da373c] ring-2 ring-[#0b0d12] flex items-center justify-center text-white shadow"
                      >
                        {rawP.selfDeaf ? (
                          <HeadphoneOff className="w-3.5 h-3.5" />
                        ) : (
                          <MicOff className="w-3.5 h-3.5" />
                        )}
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] font-medium text-[var(--text-normal)] max-w-[84px] truncate">
                    {displayName}
                  </span>
                </div>
              );
            })}
          </div>

          {/* Live Discord Shared Screen Preview Cards */}
          {(() => {
            const streamers = room.activeCall!.participants.filter(p => p.selfStream);
            if (streamers.length === 0) return null;
            return (
              <div className="flex items-center justify-center flex-wrap gap-2.5 pt-1">
                {streamers.map(rawP => {
                  const uid = String(rawP.userId || '');
                  const matchedMember = (room.members || []).find(
                    m =>
                      String(m.discordId || '') === uid ||
                      m.userId === `@dc_${uid}:discord.bridge` ||
                      (uid.length >= 4 &&
                        (String(m.discordId || '').endsWith(uid) || m.userId.includes(uid)))
                  );
                  const isGeneric = !rawP.username || /^User\s+\d+$/i.test(rawP.username.trim());
                  const displayName =
                    (isGeneric && matchedMember?.displayName) ||
                    rawP.username ||
                    matchedMember?.displayName ||
                    'Discord User';
                  const target: DiscordStreamTarget = {
                    userId: uid,
                    username: displayName,
                    avatarUrl: rawP.avatarUrl || matchedMember?.avatarUrl,
                    guildId: rawP.guildId || room.discordGuildId,
                    channelId: rawP.channelId || room.discordChannelId,
                    channelName: room.name,
                    streamKey: rawP.streamKey,
                  };
                  return (
                    <DiscordStreamPreviewCard
                      key={`stream_${uid}`}
                      target={target}
                      onOpenViewer={setActiveStreamTarget}
                    />
                  );
                })}
              </div>
            );
          })()}

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => onJoinVoice(room)}
              title="Join Call with Video"
              className="w-11 h-9 rounded-lg bg-[#23a559] hover:bg-[#1f934e] text-white flex items-center justify-center cursor-pointer transition-colors shadow"
            >
              <Video className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onJoinVoice(room)}
              title="Join Voice Call"
              className="w-11 h-9 rounded-lg bg-[#23a559] hover:bg-[#1f934e] text-white flex items-center justify-center cursor-pointer transition-colors shadow"
            >
              <PhoneCall className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Messages Scroll Viewport */}
      <div className="flex-1 overflow-y-auto px-4 py-4">
        {displayedMessages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center p-8 text-[var(--text-muted)]">
            <div className="w-16 h-16 rounded-full bg-[var(--bg-channels)] border border-[var(--border-subtle)] flex items-center justify-center mb-4 text-[var(--text-header)]">
              <Hash className="w-8 h-8" />
            </div>
            <h3 className="text-xl font-bold text-[var(--text-header)] mb-1">
              {searchQuery ? 'No matching messages' : `Welcome to #${room.name}`}
            </h3>
            <p className="text-sm max-w-sm">
              {searchQuery
                ? `No messages match "${searchQuery}".`
                : `Start of #${room.name}.`}
            </p>
          </div>
        ) : (
          <>
            {displayedMessages.length > visibleMessageLimit && (
              <div className="flex justify-center py-2">
                <button
                  type="button"
                  onClick={() => setVisibleMessageLimit(v => v + 80)}
                  className="px-3 py-1 rounded-full bg-[var(--bg-channels)] hover:bg-[var(--discord-blurple)] text-xs font-semibold text-[var(--text-normal)] hover:text-white border border-[var(--border-subtle)] transition-colors cursor-pointer"
                >
                  Show earlier messages ({displayedMessages.length - visibleMessageLimit} more)
                </button>
              </div>
            )}
            {displayedMessages.slice(-visibleMessageLimit).map((msg, index, sliced) => {
            const prevMsg = sliced[index - 1];
            const isSameSender = Boolean(
              prevMsg &&
                prevMsg.sender === msg.sender &&
                msg.timestamp - prevMsg.timestamp < 300000
            );
            const isOwnMessage =
              msg.sender === effectiveUserId ||
              (Boolean(isGuestMode) && msg.sender === '@guest:chat.protutech.vip');

            return (
              <MessageRow
                key={msg.id || `${msg.timestamp}_${index}`}
                msg={msg}
                roomId={room.id}
                messageIndex={index}
                isSameSender={isSameSender}
                isOwnMessage={isOwnMessage}
                isPinned={pinnedIdSet.has(msg.id)}
                onMentionClick={handleMentionClick}
                blurImagesByDefault={mPrefs.blurImagesByDefault}
                autoPlayGifs={mPrefs.autoPlayGifs}
                isLoggerEnabled={isLoggerEnabled}
                isCompactMode={isCompactMode}
                currentUserId={effectiveUserId}
                onReply={handleReply}
                onTogglePin={handleTogglePin}
                registerMessageRef={registerMessageRef}
                onDeleteMessage={onDeleteMessage}
                onEditMessage={onEditMessage}
                onAddReaction={onAddReaction}
              />
            );
          })}
          </>
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Isolated Message Input Bar */}
      <ChatInputBar
        room={room}
        replyingTo={replyingTo}
        onCancelReply={handleCancelReply}
        onSendMessage={onSendMessage}
        onMediaSent={onMediaSent}
        onSendMediaGuest={onSendMediaGuest}
        onOpenLargeFileShare={onOpenLargeFileShare}
        onOpenClipper={onOpenClipper}
        onMessageInjected={onMessageInjected}
        currentUserName={currentUserName}
        isGuestMode={isGuestMode}
      />

      {/* Invite People From Chat Modal */}
      {showInviteModal && (() => {
        const inviteCode = encodeURIComponent(room.discordChannelId || room.id);
        const inviteLink = `https://chat.protutech.vip/?invite=${inviteCode}&room=${encodeURIComponent(room.name)}`;
        const dmTargets = matrix
          .getCachedRooms()
          .rooms
          .filter((r: MatrixRoom) => (r.isDirect || r.isGroupChat) && r.id !== room.id)
          .filter((r: MatrixRoom) => !inviteSearch.trim() || r.name.toLowerCase().includes(inviteSearch.trim().toLowerCase()))
          .slice(0, 25);

        return (
          <div className="fixed inset-0 z-[10000] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="w-full max-w-md bg-[var(--bg-modal)] border border-[var(--border-subtle)] rounded-xl shadow-2xl overflow-hidden text-xs">
              <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between">
                <div className="flex items-center gap-2 font-bold text-sm text-[var(--text-header)]">
                  <UserPlus className="w-4 h-4 text-emerald-400" />
                  <span>Invite People to #{room.name}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowInviteModal(false)}
                  className="text-[var(--text-muted)] hover:text-[var(--text-header)] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-4 space-y-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-[var(--text-muted)] mb-1">
                    Instant Invite Link
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      readOnly
                      value={inviteLink}
                      className="flex-1 bg-[var(--bg-servers)] border border-[var(--border-subtle)] rounded-lg px-2.5 py-1.5 text-[var(--text-normal)] font-mono text-[11px]"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(inviteLink).catch(() => {});
                        setInviteCopied(true);
                        window.setTimeout(() => setInviteCopied(false), 2000);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-[var(--discord-blurple)] hover:bg-[var(--discord-blurple-hover)] text-white font-bold flex items-center gap-1 cursor-pointer"
                    >
                      {inviteCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{inviteCopied ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase text-[var(--text-muted)] mb-1">
                    Direct Invite Friends &amp; DMs
                  </label>
                  <input
                    type="text"
                    value={inviteSearch}
                    onChange={e => setInviteSearch(e.target.value)}
                    placeholder="Search friends or groups..."
                    className="w-full bg-[var(--bg-servers)] border border-[var(--border-subtle)] rounded-lg px-2.5 py-1.5 text-[var(--text-normal)] mb-2 outline-none"
                  />
                  <div className="max-h-56 overflow-y-auto space-y-1 pr-1">
                    {dmTargets.length === 0 ? (
                      <div className="text-center py-6 text-[var(--text-muted)]">
                        No matching friends or chats found.
                      </div>
                    ) : (
                      dmTargets.map(target => {
                        const alreadySent = Boolean(invitedRoomIds[target.id]);
                        return (
                          <div
                            key={target.id}
                            className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-item-hover)]"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              {target.avatarUrl ? (
                                <img
                                  src={target.avatarUrl}
                                  alt={target.name}
                                  className="w-7 h-7 rounded-full object-cover flex-shrink-0"
                                />
                              ) : (
                                <div className="w-7 h-7 rounded-full bg-[var(--discord-blurple)] text-white text-[10px] font-bold flex items-center justify-center flex-shrink-0">
                                  {target.name.slice(0, 2).toUpperCase()}
                                </div>
                              )}
                              <span className="font-medium text-[var(--text-normal)] truncate">
                                {target.name}
                              </span>
                            </div>
                            <button
                              type="button"
                              disabled={alreadySent}
                              onClick={() => {
                                setInvitedRoomIds(prev => ({ ...prev, [target.id]: true }));
                                void matrix.sendMessage(
                                  target.id,
                                  `📨 **You've been invited to join #${room.name}!**\n${inviteLink}`
                                );
                              }}
                              className={`px-2.5 py-1 rounded-md font-bold transition-colors cursor-pointer flex-shrink-0 ${
                                alreadySent
                                  ? 'bg-emerald-600/25 text-emerald-300 border border-emerald-500/40 cursor-default'
                                  : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                              }`}
                            >
                              {alreadySent ? 'Sent ✓' : 'Invite'}
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })()}
      {/* Discord Screen Share Live Preview & Viewer Modal */}
      <DiscordStreamViewerModal
        target={activeStreamTarget}
        onClose={() => setActiveStreamTarget(null)}
      />
    </div>
  );
});
