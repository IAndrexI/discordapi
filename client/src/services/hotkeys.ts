export type HotkeyAction =
  | 'toggleMute'
  | 'toggleDeafen'
  | 'toggleScreenShare'
  | 'toggleCamera'
  | 'saveClip'
  | 'disconnectVoice'
  | 'toggleBlurImages'
  | 'toggleOverlay';

export interface HotkeyBinding {
  action: HotkeyAction;
  label: string;
  combo: string;
  enabled: boolean;
}

const STORAGE_KEY = 'protutech_hotkeys_v1';

export const DEFAULT_HOTKEYS: Record<HotkeyAction, HotkeyBinding> = {
  toggleMute: { action: 'toggleMute', label: 'Toggle Mute', combo: 'Ctrl+Shift+M', enabled: true },
  toggleDeafen: { action: 'toggleDeafen', label: 'Toggle Deafen', combo: 'Ctrl+Shift+D', enabled: true },
  toggleScreenShare: { action: 'toggleScreenShare', label: 'Toggle Screen Share', combo: 'Ctrl+Shift+E', enabled: true },
  toggleCamera: { action: 'toggleCamera', label: 'Toggle Camera', combo: 'Ctrl+Shift+V', enabled: true },
  saveClip: { action: 'saveClip', label: 'Save Instant Clip', combo: 'Alt+C', enabled: true },
  disconnectVoice: { action: 'disconnectVoice', label: 'Disconnect Voice', combo: 'Ctrl+Shift+X', enabled: true },
  toggleBlurImages: { action: 'toggleBlurImages', label: 'Toggle Blur Images', combo: 'Ctrl+Shift+B', enabled: true },
  toggleOverlay: { action: 'toggleOverlay', label: 'Toggle In-Game Overlay', combo: 'Ctrl+Shift+O', enabled: true },
};

function loadHotkeys(): Record<HotkeyAction, HotkeyBinding> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Record<HotkeyAction, Partial<HotkeyBinding>>>;
      const merged = { ...DEFAULT_HOTKEYS };
      for (const k of Object.keys(DEFAULT_HOTKEYS) as HotkeyAction[]) {
        if (parsed[k]) {
          merged[k] = {
            ...DEFAULT_HOTKEYS[k],
            ...parsed[k],
            action: k,
          };
        }
      }
      return merged;
    }
  } catch {
    // Ignore
  }
  return { ...DEFAULT_HOTKEYS };
}

class HotkeysService {
  private bindings: Record<HotkeyAction, HotkeyBinding> = loadHotkeys();
  private listeners = new Set<(b: Record<HotkeyAction, HotkeyBinding>) => void>();

  private save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.bindings));
    } catch {
      // Ignore
    }
    this.syncToElectron();
    const snap = { ...this.bindings };
    this.listeners.forEach((cb) => cb(snap));
  }

  public getBindings(): Record<HotkeyAction, HotkeyBinding> {
    return { ...this.bindings };
  }

  public updateBinding(action: HotkeyAction, patch: Partial<Pick<HotkeyBinding, 'combo' | 'enabled'>>) {
    this.bindings[action] = { ...this.bindings[action], ...patch };
    this.save();
  }

  public resetDefaults() {
    this.bindings = { ...DEFAULT_HOTKEYS };
    this.save();
  }

  public syncToElectron() {
    const api = (typeof window !== 'undefined' ? window.electronAPI : undefined) as
      | { updateGlobalHotkeys?: (b: Record<HotkeyAction, HotkeyBinding>) => Promise<unknown> }
      | undefined;
    if (api?.updateGlobalHotkeys) {
      void api.updateGlobalHotkeys(this.bindings).catch(() => {});
    }
  }

  public matchesKeyboardEvent(e: KeyboardEvent, combo: string): boolean {
    if (!combo) return false;
    const parts = combo.split('+').map((p) => p.trim().toLowerCase());
    const needCtrl = parts.includes('ctrl') || parts.includes('control') || parts.includes('commandorcontrol');
    const needShift = parts.includes('shift');
    const needAlt = parts.includes('alt');
    const keyPart = parts.find((p) => !['ctrl', 'control', 'commandorcontrol', 'shift', 'alt'].includes(p));
    if (!keyPart) return false;
    if ((e.ctrlKey || e.metaKey) !== needCtrl) return false;
    if (e.shiftKey !== needShift) return false;
    if (e.altKey !== needAlt) return false;
    return e.key.toLowerCase() === keyPart;
  }

  public subscribe(cb: (b: Record<HotkeyAction, HotkeyBinding>) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }
}

export const hotkeysService = new HotkeysService();
