import React, { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Key,
  Clipboard,
  Check,
  RefreshCw,
  LogOut,
  ShieldCheck,
  AlertCircle,
  ExternalLink,
  QrCode,
  Sparkles,
  Eye,
  EyeOff,
  ChevronDown,
  ChevronUp,
  Smartphone,
} from 'lucide-react';
import { matrix } from '../services/matrix';
import { discordSettingsSync } from '../services/discordSettingsSync';

export interface DiscordConnectModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConnected?: () => void;
  onOpenNativeDiscord?: () => void;
}

const CONSOLE_SNIPPET =
  "copy((webpackChunkdiscord_app.push([[''],{},e=>{m=[];for(let c in e.c)m.push(e.c[c])}]),m).find(m=>m?.exports?.default?.getToken!==void 0).exports.default.getToken())";

function getApiBase(): string {
  if (typeof window === 'undefined') return '';
  if (window.location.protocol === 'file:') return 'http://127.0.0.1:4175';
  return '';
}

export const DiscordConnectModal: React.FC<DiscordConnectModalProps> = ({
  isOpen,
  onClose,
  onConnected,
  onOpenNativeDiscord,
}) => {
  const [tokenInput, setTokenInput] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [loading, setLoading] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [oauthClientId, setOauthClientId] = useState('');
  const [oauthClientSecret, setOauthClientSecret] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    type: 'ok' | 'error' | 'info';
    text: string;
  } | null>(null);
  const [activeAccount, setActiveAccount] = useState<{
    username: string;
    globalName?: string;
    avatarUrl?: string;
    id?: string;
    syncedGuilds?: number;
  } | null>(null);

  // Live Discord Remote Auth v2 QR State
  const [qrState, setQrState] = useState<{
    status: 'idle' | 'loading' | 'ready' | 'scanned' | 'connected' | 'expired' | 'cancelled' | 'error';
    sessionId?: string;
    qrDataUrl?: string;
    scannedUser?: { username: string; avatarUrl?: string | null } | null;
    error?: string;
  }>({ status: 'idle' });
  const qrPollRef = useRef<number | null>(null);

  const stopQrPolling = useCallback(() => {
    if (qrPollRef.current !== null) {
      window.clearInterval(qrPollRef.current);
      qrPollRef.current = null;
    }
  }, []);

  const handleConnectWithToken = useCallback(
    async (rawToken: string) => {
      let cleanToken = rawToken.trim();
      cleanToken = cleanToken.replace(/^["']|["']$/g, '').replace(/^token:\s*/i, '');
      if (!cleanToken) {
        setStatusMessage({ type: 'error', text: 'Please provide a valid Discord token.' });
        return;
      }
      setLoading(true);
      setStatusMessage({ type: 'info', text: 'Syncing your Discord servers, channels & DMs...' });
      try {
        discordSettingsSync.setDiscordToken(cleanToken);
        const res = await matrix.connectDiscord(cleanToken, true);
        if (res.ok && res.user) {
          const totalDms = (res.syncedDms || 0) + (res.syncedGroups || 0);
          setActiveAccount({
            username: res.user.username,
            globalName: res.user.globalName,
            avatarUrl: res.user.avatar
              ? `https://cdn.discordapp.com/avatars/${res.user.id}/${res.user.avatar}.png`
              : undefined,
            id: res.user.id,
            syncedGuilds: res.syncedGuilds || 0,
          });
          setStatusMessage({
            type: 'ok',
            text: `Connected as ${res.user.globalName || res.user.username}! Synced ${res.syncedGuilds || 0} servers, ${res.syncedRooms || 0} channels, and ${totalDms} DMs & groups.`,
          });
          onConnected?.();
        } else {
          setStatusMessage({
            type: 'error',
            text: res.error || 'Could not authenticate with Discord.',
          });
        }
      } catch (err) {
        setStatusMessage({
          type: 'error',
          text: err instanceof Error ? err.message : 'Error connecting to Discord.',
        });
      } finally {
        setLoading(false);
      }
    },
    [onConnected]
  );

  const startLiveQr = useCallback(async () => {
    stopQrPolling();
    setQrState({ status: 'loading' });
    const base = getApiBase();
    try {
      const res = await fetch(`${base}/api/discord/qr/start`, { method: 'POST' });
      const data = (await res.json()) as {
        ok?: boolean;
        sessionId?: string;
        qrDataUrl?: string;
        error?: string;
      };
      if (!data.ok || !data.sessionId || !data.qrDataUrl) {
        setQrState({
          status: 'error',
          error: data.error || 'Could not reach Discord QR Gateway. Try Sign In Window instead.',
        });
        return;
      }
      const sid = data.sessionId;
      setQrState({ status: 'ready', sessionId: sid, qrDataUrl: data.qrDataUrl });

      qrPollRef.current = window.setInterval(async () => {
        try {
          const sr = await fetch(`${base}/api/discord/qr/status/${encodeURIComponent(sid)}`);
          const sd = (await sr.json()) as {
            status?: string;
            scannedUser?: { username: string; avatarUrl?: string | null };
            token?: string;
            error?: string;
          };
          if (sd.status === 'scanned') {
            setQrState(prev => ({ ...prev, status: 'scanned', scannedUser: sd.scannedUser || null }));
          } else if (sd.status === 'connected' && sd.token) {
            stopQrPolling();
            setQrState(prev => ({ ...prev, status: 'connected' }));
            setTokenInput(sd.token);
            void handleConnectWithToken(sd.token);
          } else if (sd.status === 'expired' || sd.status === 'cancelled' || sd.status === 'error') {
            stopQrPolling();
            setQrState({
              status: sd.status as 'expired' | 'cancelled' | 'error',
              error: sd.error,
            });
          }
        } catch {
          // Ignore transient poll error
        }
      }, 1500);
    } catch {
      setQrState({
        status: 'error',
        error: 'Start the desktop app or local server to use live QR login.',
      });
    }
  }, [stopQrPolling, handleConnectWithToken]);

  useEffect(() => {
    if (!isOpen) {
      stopQrPolling();
      return;
    }
    let cancelled = false;
    const init = async () => {
      const savedToken = localStorage.getItem('protutech_discord_token')?.trim();
      if (savedToken) {
        setTokenInput(savedToken);
        try {
          const res = await matrix.getDiscordStatus();
          if (!cancelled && res && res.connected && res.user) {
            setActiveAccount({
              username: res.user.username,
              globalName: res.user.globalName,
              avatarUrl: res.user.avatar
                ? `https://cdn.discordapp.com/avatars/${res.user.id}/${res.user.avatar}.png`
                : undefined,
              id: res.user.id,
              syncedGuilds: (res as unknown as { guilds?: unknown[] }).guilds?.length || 0,
            });
            return;
          }
        } catch {
          // Fall through to QR
        }
      }
      if (!cancelled) {
        void startLiveQr();
      }
    };
    void init();
    return () => {
      cancelled = true;
      stopQrPolling();
    };
  }, [isOpen, startLiveQr, stopQrPolling]);

  const handleBuiltInDiscordLogin = async () => {
    if (!window.electronAPI?.openDiscordLogin) {
      setStatusMessage({
        type: 'info',
        text: 'Use the Live QR Code on the left, or install the Desktop app for built-in Email/Password login.',
      });
      return;
    }
    setLoading(true);
    setStatusMessage({
      type: 'info',
      text: 'Sign in inside the Discord window — your account will bind automatically...',
    });
    try {
      const res = await window.electronAPI.openDiscordLogin();
      if (res.ok && res.token) {
        setTokenInput(res.token);
        await handleConnectWithToken(res.token);
      } else if (res.cancelled) {
        setStatusMessage({ type: 'info', text: 'Discord sign-in window closed.' });
      } else {
        setStatusMessage({ type: 'error', text: res.error || 'Could not complete Discord sign-in.' });
      }
    } finally {
      setLoading(false);
    }
  };

  const handleClipboardPasteAndConnect = async () => {
    try {
      const text = navigator.clipboard?.readText
        ? await navigator.clipboard.readText()
        : window.prompt('Paste your Discord token:') || '';
      if (!text.trim()) {
        setStatusMessage({ type: 'error', text: 'Clipboard is empty.' });
        return;
      }
      setTokenInput(text.trim());
      await handleConnectWithToken(text);
    } catch {
      const fallback = window.prompt('Paste your Discord token:') || '';
      if (fallback.trim()) {
        setTokenInput(fallback.trim());
        await handleConnectWithToken(fallback);
      }
    }
  };

  const handleDisconnect = async () => {
    setLoading(true);
    try {
      discordSettingsSync.setDiscordToken('');
      localStorage.removeItem('protutech_discord_token');
      await matrix.disconnectDiscord();
      setActiveAccount(null);
      setTokenInput('');
      setStatusMessage({ type: 'info', text: 'Disconnected from Discord.' });
      void startLiveQr();
    } finally {
      setLoading(false);
    }
  };

  const handleStartOfficialOAuth = async () => {
    const base = getApiBase();
    setLoading(true);
    try {
      if (oauthClientId.trim()) {
        await fetch(`${base}/api/discord/oauth/config`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            clientId: oauthClientId.trim(),
            clientSecret: oauthClientSecret.trim() || undefined,
          }),
        });
      }
      const res = await fetch(`${base}/api/discord/oauth/url`);
      const data = (await res.json()) as { ok?: boolean; url?: string; error?: string };
      if (!data.ok || !data.url) {
        setStatusMessage({ type: 'error', text: data.error || 'Enter Client ID & Secret first.' });
        return;
      }
      window.open(data.url, '_blank', 'width=520,height=720');
      setStatusMessage({ type: 'info', text: 'Authorize Protutech in the Discord OAuth2 popup...' });
    } catch {
      setStatusMessage({ type: 'error', text: 'Could not start Official Discord OAuth2 flow.' });
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="discord-connect-modal-title"
    >
      <div
        className="w-full max-w-2xl rounded-2xl border border-[var(--discord-blurple)]/35 bg-[#16181f] text-white shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#252834] bg-[var(--discord-blurple)]/10 px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-[var(--discord-blurple)] text-white shadow-md">
              <QrCode className="h-5 w-5" />
            </div>
            <div>
              <h2 id="discord-connect-modal-title" className="text-base font-bold text-white">
                Connect Discord
              </h2>
              <p className="text-xs text-[#949ba4]">
                Use Direct Discord Mode (official Discord client) or an official Bot Token
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#949ba4] hover:bg-[#252834] hover:text-white cursor-pointer"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Account Safety Banner */}
        <div className="mx-5 mt-4 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs text-amber-100">
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
            <div className="flex-1 space-y-2">
              <p className="font-semibold text-amber-200">
                Raw Discord User-Token Syncing Disabled (Account Protection)
              </p>
              <p className="text-amber-100/85 leading-relaxed">
                Automated user-token Gateway/REST requests can trigger Discord&apos;s anti-bot lockouts and forced password resets. Use <strong>Direct Discord Mode</strong> (official Discord web client inside Protutech) or an official <strong>Discord Bot Token</strong> (prefixed with <code>Bot </code>).
              </p>
              {onOpenNativeDiscord && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenNativeDiscord();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--discord-blurple)] px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90 transition"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Open Direct Discord Mode (Safe)
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {/* Connected Account Banner */}
          {activeAccount && (
            <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/35 flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-3">
                {activeAccount.avatarUrl ? (
                  <img
                    src={activeAccount.avatarUrl}
                    alt={activeAccount.username}
                    className="w-10 h-10 rounded-full border border-emerald-400"
                  />
                ) : (
                  <div className="w-10 h-10 rounded-full bg-[var(--discord-blurple)] flex items-center justify-center font-bold text-white text-base">
                    {activeAccount.username.charAt(0).toUpperCase()}
                  </div>
                )}
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-white">
                      {activeAccount.globalName || activeAccount.username}
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-semibold flex items-center gap-1">
                      <ShieldCheck className="w-3 h-3" />
                      Connected
                    </span>
                  </div>
                  <span className="text-[11px] text-[#949ba4]">
                    @{activeAccount.username} • {activeAccount.syncedGuilds || 0} servers synced
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={loading}
                  onClick={async () => {
                    setLoading(true);
                    setStatusMessage({ type: 'info', text: 'Syncing all Discord servers, channels & DMs...' });
                    try {
                      const syncRes = await matrix.syncAllDiscord();
                      if (syncRes.ok) {
                        const totalDms = syncRes.syncedDms + syncRes.syncedGroups;
                        setActiveAccount((prev) =>
                          prev ? { ...prev, syncedGuilds: syncRes.syncedGuilds } : prev
                        );
                        setStatusMessage({
                          type: 'ok',
                          text: `Resynced ${syncRes.syncedGuilds} servers, ${syncRes.syncedRooms} channels, and ${totalDms} DMs & groups!`,
                        });
                        onConnected?.();
                      } else {
                        setStatusMessage({ type: 'error', text: 'Could not resync Discord right now.' });
                      }
                    } finally {
                      setLoading(false);
                    }
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-[#252834] hover:bg-[#323646] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                  <span>{loading ? 'Syncing...' : 'Resync All'}</span>
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void handleDisconnect()}
                  className="px-2.5 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Disconnect</span>
                </button>
              </div>
            </div>
          )}

          {/* Main 2-Column Easy Connect */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Left: Live Discord Remote Auth v2 QR Code */}
            <div className="p-4 rounded-xl bg-[#101218] border border-[#252834] flex flex-col items-center text-center space-y-3">
              <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                <Smartphone className="w-4 h-4 text-[var(--discord-blurple)]" />
                <span>Log in with QR Code</span>
              </div>

              <div className="w-[184px] h-[184px] rounded-xl bg-white p-2 flex items-center justify-center shadow-inner relative">
                {qrState.status === 'loading' && (
                  <div className="text-slate-600 text-xs font-semibold flex flex-col items-center gap-2">
                    <RefreshCw className="w-6 h-6 animate-spin text-indigo-600" />
                    <span>Generating QR...</span>
                  </div>
                )}
                {qrState.status === 'ready' && qrState.qrDataUrl && (
                  <img
                    src={qrState.qrDataUrl}
                    alt="Live Discord QR Login Code"
                    className="w-full h-full object-contain"
                  />
                )}
                {qrState.status === 'scanned' && (
                  <div className="text-slate-900 text-xs font-bold flex flex-col items-center gap-2 p-2">
                    {qrState.scannedUser?.avatarUrl && (
                      <img
                        src={qrState.scannedUser.avatarUrl}
                        alt={qrState.scannedUser.username}
                        className="w-12 h-12 rounded-full border-2 border-indigo-500"
                      />
                    )}
                    <span>@{qrState.scannedUser?.username || 'Discord User'}</span>
                    <span className="text-[11px] text-emerald-700">
                      Tap &quot;Yes, log me in&quot; on your phone!
                    </span>
                  </div>
                )}
                {qrState.status === 'connected' && (
                  <div className="text-emerald-700 font-bold flex flex-col items-center gap-1.5">
                    <Check className="w-8 h-8" />
                    <span>Signed In!</span>
                  </div>
                )}
                {(qrState.status === 'expired' ||
                  qrState.status === 'cancelled' ||
                  qrState.status === 'error' ||
                  qrState.status === 'idle') && (
                  <button
                    type="button"
                    onClick={() => void startLiveQr()}
                    className="px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Generate QR</span>
                  </button>
                )}
              </div>

              <p className="text-[11px] text-[#949ba4] leading-snug">
                {qrState.error
                  ? qrState.error
                  : 'Open Discord Mobile → Settings → Scan QR Code to log in instantly.'}
              </p>

              <button
                type="button"
                onClick={() => void startLiveQr()}
                className="text-[11px] text-indigo-400 hover:underline flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Refresh QR Code</span>
              </button>
            </div>

            {/* Right: 1-Click Direct Sign-In & Native Discord Mode */}
            <div className="p-4 rounded-xl bg-[#101218] border border-[#252834] flex flex-col justify-between space-y-3">
              <div className="space-y-3">
                <div className="text-xs font-bold text-white flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-emerald-400" />
                  <span>1-Click Direct Sign-In</span>
                </div>
                <p className="text-[11.5px] text-[#949ba4] leading-relaxed">
                  Prefer email &amp; password or full native Discord? Sign in directly inside Protutech — no tokens required.
                </p>

                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void handleBuiltInDiscordLogin()}
                  className="w-full py-2.5 px-4 rounded-xl bg-[var(--discord-blurple)] hover:bg-[var(--discord-blurple-hover)] text-white font-bold text-xs flex items-center justify-center gap-2 shadow-lg cursor-pointer disabled:opacity-50"
                >
                  <Key className="w-4 h-4" />
                  <span>{loading ? 'Signing in...' : 'Sign In with Discord Window'}</span>
                </button>

                {onOpenNativeDiscord && (
                  <button
                    type="button"
                    onClick={onOpenNativeDiscord}
                    className="w-full py-2.5 px-4 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-300 font-bold text-xs flex items-center justify-center gap-2 cursor-pointer transition-colors"
                  >
                    <Sparkles className="w-4 h-4" />
                    <span>Open Native Discord Mode</span>
                  </button>
                )}
              </div>

              <div className="pt-2 border-t border-[#232734] flex items-center justify-between text-[11px] text-[#949ba4]">
                <span>Standalone QR Portal</span>
                <a
                  href={`${getApiBase()}/discord-qr.html`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-indigo-400 hover:underline flex items-center gap-1"
                >
                  <span>Open Page</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
          </div>

          {/* Status Feedback */}
          {statusMessage && (
            <div
              className={`p-3 rounded-lg border flex items-center gap-2 text-xs ${
                statusMessage.type === 'ok'
                  ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                  : statusMessage.type === 'error'
                    ? 'bg-rose-500/15 border-rose-500/30 text-rose-300'
                    : 'bg-indigo-500/15 border-indigo-500/30 text-indigo-300'
              }`}
            >
              {statusMessage.type === 'ok' ? (
                <Check className="w-4 h-4 flex-shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 flex-shrink-0" />
              )}
              <span>{statusMessage.text}</span>
            </div>
          )}

          {/* Collapsible Advanced Options (Manual Token + Official OAuth2) */}
          <div className="rounded-xl border border-[#232734] bg-[#12141a] overflow-hidden">
            <button
              type="button"
              onClick={() => setShowAdvanced(v => !v)}
              className="w-full px-4 py-2.5 flex items-center justify-between text-xs font-semibold text-[#949ba4] hover:text-white hover:bg-[#1a1d26] cursor-pointer"
            >
              <span>Advanced: Manual Token / Clipboard / Official OAuth2</span>
              {showAdvanced ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>
            {showAdvanced && (
              <div className="p-4 pt-3 border-t border-[#232734] space-y-4">
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <input
                      type={showToken ? 'text' : 'password'}
                      value={tokenInput}
                      onChange={e => setTokenInput(e.target.value)}
                      placeholder="Paste Discord token..."
                      className="w-full rounded-lg border border-[#2d323e] bg-[#101218] px-3 py-2 pr-9 text-xs text-white font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => setShowToken(!showToken)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#72767d] hover:text-white"
                    >
                      {showToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => void handleClipboardPasteAndConnect()}
                    className="px-3 py-2 rounded-lg bg-[#252834] hover:bg-[#323646] text-white font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Clipboard className="w-3.5 h-3.5" />
                    <span>Paste</span>
                  </button>
                  <button
                    type="button"
                    disabled={loading || !tokenInput.trim()}
                    onClick={() => void handleConnectWithToken(tokenInput)}
                    className="px-3.5 py-2 rounded-lg bg-[var(--discord-blurple)] hover:bg-[var(--discord-blurple-hover)] text-white font-semibold cursor-pointer disabled:opacity-40"
                  >
                    Connect
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <div className="flex-1 bg-[#101218] border border-[#2d323e] rounded-lg p-2 font-mono text-[10px] text-indigo-300 truncate select-all">
                    {CONSOLE_SNIPPET}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(CONSOLE_SNIPPET);
                      setCopiedCode(true);
                      setTimeout(() => setCopiedCode(false), 2000);
                    }}
                    className="px-3 py-2 rounded-lg bg-[#252834] hover:bg-[#323646] text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    {copiedCode ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Clipboard className="w-3.5 h-3.5" />}
                    <span>{copiedCode ? 'Copied' : 'Copy Code'}</span>
                  </button>
                </div>

                <div className="pt-3 border-t border-[#232734] space-y-2">
                  <div className="text-[11px] font-bold text-[#dbdee1]">
                    Official Discord OAuth2 API (Developer Portal)
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={oauthClientId}
                      onChange={e => setOauthClientId(e.target.value)}
                      placeholder="Discord Client ID"
                      className="rounded-lg border border-[#2d323e] bg-[#101218] px-2.5 py-1.5 text-xs text-white font-mono"
                    />
                    <input
                      type="password"
                      value={oauthClientSecret}
                      onChange={e => setOauthClientSecret(e.target.value)}
                      placeholder="Discord Client Secret"
                      className="rounded-lg border border-[#2d323e] bg-[#101218] px-2.5 py-1.5 text-xs text-white font-mono"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => void handleStartOfficialOAuth()}
                    className="w-full py-2 rounded-lg bg-[#252834] hover:bg-[#323646] text-white text-xs font-bold cursor-pointer"
                  >
                    Authorize with Official Discord OAuth2
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
