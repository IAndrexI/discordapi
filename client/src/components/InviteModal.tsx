import React, { useEffect, useState } from 'react';
import { X, UserPlus, Copy, Check, Share2, Globe } from 'lucide-react';

interface InviteModalProps {
  isOpen: boolean;
  onClose: () => void;
  guildId?: string | null;
  guildName?: string;
  roomId?: string | null;
  roomName?: string;
  inviterName?: string;
  onShareToChat?: (text: string) => void;
}

export const InviteModal: React.FC<InviteModalProps> = ({
  isOpen,
  onClose,
  guildId,
  guildName = 'Protutech Server',
  roomId,
  roomName = 'general',
  inviterName = 'andrex',
  onShareToChat,
}) => {
  const [inviteCode, setInviteCode] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setLoading(true);
    setInviteCode('');
    void fetch('/api/invites', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ guildId, guildName, roomId, roomName, inviterName }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.ok && d.invite?.code) setInviteCode(d.invite.code);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [isOpen, guildId, guildName, roomId, roomName, inviterName]);

  if (!isOpen) return null;

  const origin =
    typeof window !== 'undefined' && window.location.protocol.startsWith('http')
      ? window.location.origin
      : 'http://127.0.0.1:4175';
  const inviteUrl = inviteCode ? `${origin}/?invite=${inviteCode}` : 'Generating invite...';

  const handleCopy = () => {
    if (!inviteCode) return;
    void navigator.clipboard?.writeText(inviteUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4 backdrop-blur-sm"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="w-full max-w-md bg-[var(--bg-channels)] border border-[var(--border-subtle)] rounded-xl shadow-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between bg-[var(--bg-userpanel)]">
          <div className="flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-[#5865f2]" />
            <h2 className="text-sm font-bold text-[var(--text-header)]">
              Invite Friends to {guildName}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded hover:bg-white/10 text-[var(--text-muted)] hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="p-3 rounded-lg bg-[#5865f2]/10 border border-[#5865f2]/30 text-xs text-[#c9cdfb] flex items-start gap-2">
            <Globe className="w-4 h-4 flex-shrink-0 mt-0.5" />
            <span>
              Anyone with this link can join <strong>#{roomName}</strong> directly in their web browser — no app install required!
            </span>
          </div>

          <div className="flex items-center gap-2">
            <input
              type="text"
              readOnly
              value={loading ? 'Generating...' : inviteUrl}
              className="flex-1 px-3 py-2 rounded-md bg-[var(--bg-message-input)] border border-[var(--border-subtle)] text-xs font-mono text-[var(--text-header)] outline-none"
            />
            <button
              type="button"
              disabled={!inviteCode}
              onClick={handleCopy}
              className="px-3.5 py-2 rounded-md bg-[#5865f2] hover:bg-[#4752c4] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
          </div>

          {onShareToChat && inviteCode && (
            <button
              type="button"
              onClick={() => {
                onShareToChat(`📨 **Join ${guildName} (#${roomName})**: ${inviteUrl}`);
                onClose();
              }}
              className="w-full py-2 rounded-md bg-[var(--bg-chat)] hover:bg-white/10 border border-[var(--border-subtle)] text-xs font-semibold text-[var(--text-header)] flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>Post Invite Link to Current Chat</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
