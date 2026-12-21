import React, { useEffect, useState } from 'react';
import {
  Shield,
  Crown,
  EyeOff,
  Check,
  X,
  Sparkles,
  Lock,
} from 'lucide-react';
import { matrix } from '../services/matrix';

export type AdminStyleId =
  | 'obsidian_gold'
  | 'crimson_crown'
  | 'cyber_violet'
  | 'stealth_shadow'
  | 'off';

export interface AdminAccountConfig {
  isAdmin: boolean;
  adminStyle: AdminStyleId;
  showAdminBadge: boolean;
  adminBadgeText: string;
  stealthMode: boolean;
  hideTypingIndicator: boolean;
  hideVoiceActivity: boolean;
  hideGameActivity: boolean;
  permissions: {
    administrator: boolean;
    manageServer: boolean;
    manageChannels: boolean;
    manageRoles: boolean;
    kickMembers: boolean;
    banMembers: boolean;
    muteMembers: boolean;
    deafenMembers: boolean;
    moveMembers: boolean;
    deleteAnyMessage: boolean;
    bypassSlowmode: boolean;
    viewHiddenChannels: boolean;
    forceRing: boolean;
    customBadges: boolean;
  };
}

export const ADMIN_STYLE_PRESETS: Array<{
  id: AdminStyleId;
  label: string;
  badgeClass: string;
  nameClass: string;
}> = [
  {
    id: 'obsidian_gold',
    label: 'Obsidian Gold',
    badgeClass: 'bg-amber-500/20 text-amber-300 border-amber-400/50',
    nameClass: 'text-amber-300',
  },
  {
    id: 'crimson_crown',
    label: 'Crimson Crown',
    badgeClass: 'bg-rose-500/20 text-rose-300 border-rose-400/50',
    nameClass: 'text-rose-300',
  },
  {
    id: 'cyber_violet',
    label: 'Cyber Violet',
    badgeClass: 'bg-violet-500/20 text-violet-300 border-violet-400/50',
    nameClass: 'text-violet-300',
  },
  {
    id: 'stealth_shadow',
    label: 'Stealth Shadow',
    badgeClass: 'bg-zinc-700/40 text-zinc-300 border-zinc-500/50',
    nameClass: 'text-zinc-300',
  },
  {
    id: 'off',
    label: 'Standard',
    badgeClass: 'bg-[var(--bg-card)] text-[var(--text-muted)] border-[var(--border-subtle)]',
    nameClass: 'text-[var(--text-header)]',
  },
];

const PERMISSION_LABELS: Array<{
  key: keyof AdminAccountConfig['permissions'];
  label: string;
}> = [
  { key: 'administrator', label: 'Administrator (All)' },
  { key: 'manageServer', label: 'Manage Server' },
  { key: 'manageChannels', label: 'Manage Channels' },
  { key: 'manageRoles', label: 'Manage Roles' },
  { key: 'kickMembers', label: 'Kick Members' },
  { key: 'banMembers', label: 'Ban Members' },
  { key: 'muteMembers', label: 'Mute Members' },
  { key: 'deafenMembers', label: 'Deafen Members' },
  { key: 'moveMembers', label: 'Move Members' },
  { key: 'deleteAnyMessage', label: 'Delete Any Message' },
  { key: 'bypassSlowmode', label: 'Bypass Slowmode' },
  { key: 'viewHiddenChannels', label: 'View Hidden Channels' },
  { key: 'forceRing', label: 'Force Ring' },
  { key: 'customBadges', label: 'Custom Badges' },
];

function apiBase(): string {
  const custom = (matrix.getCustomServerUrl() || '').replace(/\/+$/, '');
  if (custom) return custom;
  if (typeof window !== 'undefined' && window.location.protocol === 'file:') {
    return 'http://127.0.0.1:4175';
  }
  return '';
}

export const AdminControlsModal: React.FC<{
  isOpen: boolean;
  onClose: () => void;
  onConfigChanged?: (cfg: AdminAccountConfig) => void;
}> = ({ isOpen, onClose, onConfigChanged }) => {
  const [config, setConfig] = useState<AdminAccountConfig | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    void fetch(`${apiBase()}/api/admin/config`, { cache: 'no-store' })
      .then(r => r.json())
      .then((d: { ok?: boolean; adminConfig?: AdminAccountConfig }) => {
        if (d.ok && d.adminConfig) setConfig(d.adminConfig);
      })
      .catch(() => undefined);
  }, [isOpen]);

  const patchConfig = async (patch: Partial<AdminAccountConfig>) => {
    setSaving(true);
    try {
      const res = await fetch(`${apiBase()}/api/admin/config`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = (await res.json()) as { ok?: boolean; adminConfig?: AdminAccountConfig };
      if (data.ok && data.adminConfig) {
        setConfig(data.adminConfig);
        onConfigChanged?.(data.adminConfig);
        window.dispatchEvent(
          new CustomEvent('protutech:admin-config-updated', { detail: data.adminConfig })
        );
      }
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[9910] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={e => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl max-h-[90vh] bg-[var(--bg-chat)] border border-[var(--border-subtle)] rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        <div className="px-5 py-4 bg-[var(--bg-userpanel)] border-b border-[var(--border-subtle)] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-400/40 flex items-center justify-center text-amber-300">
              <Crown className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[var(--text-header)]">
                Admin Account & Stealth Controls
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                Admin visual styles, complete status stealth, and special permissions for @andrex
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-white hover:bg-[var(--bg-item-hover)] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {!config ? (
            <div className="py-8 text-center text-xs text-[var(--text-muted)]">
              Loading admin configuration...
            </div>
          ) : (
            <>
              {/* Stealth Mode */}
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-userpanel)] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <EyeOff className="w-4 h-4 text-zinc-300" />
                    <div>
                      <div className="text-sm font-bold text-[var(--text-header)]">
                        Complete Stealth Mode (Hide Status Completely)
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        Forces invisible/offline presence on Protutech & Discord and hides activity
                      </div>
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={config.stealthMode}
                    disabled={saving}
                    onChange={e => void patchConfig({ stealthMode: e.target.checked })}
                    className="w-4 h-4 accent-[var(--discord-blurple)] cursor-pointer"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-[var(--border-subtle)]">
                  {(
                    [
                      { key: 'hideTypingIndicator', label: 'Hide Typing' },
                      { key: 'hideVoiceActivity', label: 'Hide Voice Presence' },
                      { key: 'hideGameActivity', label: 'Hide Game Activity' },
                    ] as const
                  ).map(opt => (
                    <label
                      key={opt.key}
                      className="flex items-center justify-between px-2.5 py-2 rounded-lg bg-[var(--bg-channels)] text-xs text-[var(--text-normal)] cursor-pointer"
                    >
                      <span>{opt.label}</span>
                      <input
                        type="checkbox"
                        checked={Boolean(config[opt.key])}
                        onChange={e => void patchConfig({ [opt.key]: e.target.checked })}
                        className="accent-[var(--discord-blurple)] cursor-pointer"
                      />
                    </label>
                  ))}
                </div>
              </div>

              {/* Admin Styles */}
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-userpanel)] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-sm font-bold text-[var(--text-header)]">
                    <Sparkles className="w-4 h-4 text-amber-300" />
                    <span>Admin Visual Style</span>
                  </div>
                  <label className="flex items-center gap-2 text-xs text-[var(--text-muted)] cursor-pointer">
                    <span>Show Badge</span>
                    <input
                      type="checkbox"
                      checked={config.showAdminBadge}
                      onChange={e => void patchConfig({ showAdminBadge: e.target.checked })}
                      className="accent-[var(--discord-blurple)] cursor-pointer"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {ADMIN_STYLE_PRESETS.map(st => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => void patchConfig({ adminStyle: st.id })}
                      className={`px-2.5 py-2 rounded-lg border text-xs font-semibold cursor-pointer transition-all ${
                        config.adminStyle === st.id
                          ? 'border-[var(--discord-blurple)] ring-2 ring-[var(--discord-blurple)]/40 bg-[var(--bg-item-active)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-channels)] hover:bg-[var(--bg-item-hover)]'
                      }`}
                    >
                      <span className={st.nameClass}>{st.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Special Permissions */}
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-userpanel)] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-sm font-bold text-[var(--text-header)]">
                    <Lock className="w-4 h-4 text-emerald-400" />
                    <span>Special Permissions</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const allTrue = Object.fromEntries(
                        PERMISSION_LABELS.map(p => [p.key, true])
                      ) as AdminAccountConfig['permissions'];
                      void patchConfig({ permissions: allTrue });
                    }}
                    className="px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold cursor-pointer"
                  >
                    Enable All
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {PERMISSION_LABELS.map(p => {
                    const enabled = Boolean(config.permissions?.[p.key]);
                    return (
                      <label
                        key={p.key}
                        className="flex items-center justify-between px-3 py-2 rounded-lg bg-[var(--bg-channels)] text-xs text-[var(--text-normal)] cursor-pointer hover:bg-[var(--bg-item-hover)]"
                      >
                        <span className="flex items-center gap-1.5">
                          <Shield className="w-3.5 h-3.5 text-amber-300" />
                          <span>{p.label}</span>
                        </span>
                        <span className="flex items-center gap-1">
                          {enabled && <Check className="w-3 h-3 text-emerald-400" />}
                          <input
                            type="checkbox"
                            checked={enabled}
                            onChange={e =>
                              void patchConfig({
                                permissions: {
                                  ...config.permissions,
                                  [p.key]: e.target.checked,
                                },
                              })
                            }
                            className="accent-[var(--discord-blurple)] cursor-pointer"
                          />
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
