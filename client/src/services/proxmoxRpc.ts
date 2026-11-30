export interface ProxmoxRpcScreen {
  name: string;
  screen_type?: string;
  details: string;
  state: string;
  large_image?: string;
}

export interface ProxmoxRpcSnapshot {
  connected: boolean;
  enabled: boolean;
  sourceUrl: string;
  currentScreenName: string;
  activeScreen: ProxmoxRpcScreen | null;
  screens: ProxmoxRpcScreen[];
  updatedAt: number;
}

const RPC_ENABLED_KEY = 'protutech_discord_rpc_enabled';
const RPC_ENDPOINTS = [
  'http://127.0.0.1:8989/api/stats',
  'https://discordrpc.protutech.vip/api/stats?user=andrex',
];

class ProxmoxRpcService {
  private listeners = new Set<(snap: ProxmoxRpcSnapshot) => void>();
  private timer: number | null = null;
  private snapshot: ProxmoxRpcSnapshot = {
    connected: false,
    enabled: this.loadEnabled(),
    sourceUrl: 'http://127.0.0.1:8989',
    currentScreenName: '',
    activeScreen: null,
    screens: [],
    updatedAt: 0,
  };

  private loadEnabled(): boolean {
    try {
      return localStorage.getItem(RPC_ENABLED_KEY) !== 'false';
    } catch {
      return true;
    }
  }

  public isEnabled(): boolean {
    return this.snapshot.enabled;
  }

  public setEnabled(enabled: boolean): void {
    this.snapshot = { ...this.snapshot, enabled };
    try {
      localStorage.setItem(RPC_ENABLED_KEY, enabled ? 'true' : 'false');
    } catch {
      // Ignore storage error
    }
    if (!enabled) {
      this.stopPolling();
      this.snapshot = {
        ...this.snapshot,
        connected: false,
        activeScreen: null,
      };
    } else {
      this.startPolling();
      void this.pollNow();
    }
    this.emit();
  }

  public getSnapshot(): ProxmoxRpcSnapshot {
    return this.snapshot;
  }

  public getDashboardUrl(): string {
    return this.snapshot.sourceUrl || 'https://discordrpc.protutech.vip/?user=andrex';
  }

  public subscribe(cb: (snap: ProxmoxRpcSnapshot) => void): () => void {
    this.listeners.add(cb);
    if (this.snapshot.enabled && this.timer === null) {
      this.startPolling();
      void this.pollNow();
    }
    cb(this.snapshot);
    return () => {
      this.listeners.delete(cb);
      if (this.listeners.size === 0) {
        this.stopPolling();
      }
    };
  }

  private emit(): void {
    for (const cb of this.listeners) {
      cb(this.snapshot);
    }
  }

  private startPolling(): void {
    if (typeof window === 'undefined' || this.timer !== null) return;
    this.timer = window.setInterval(() => {
      void this.pollNow();
    }, 6000);
  }

  private stopPolling(): void {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
  }

  public async pollNow(): Promise<void> {
    if (!this.snapshot.enabled) return;
    // Skip remote polling in headless/preview test mode on localhost:4174
    if (typeof window !== 'undefined' && window.location.port === '4174') return;

    for (const url of RPC_ENDPOINTS) {
      try {
        const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(2500) });
        if (!res.ok) continue;
        const data = (await res.json()) as {
          current_screen_name?: string;
          screens?: ProxmoxRpcScreen[];
        };
        const screens = Array.isArray(data.screens) ? data.screens : [];
        const currentName = String(data.current_screen_name || screens[0]?.name || '');
        const activeScreen =
          screens.find(s => s.name === currentName) || screens[0] || null;
        this.snapshot = {
          connected: true,
          enabled: this.snapshot.enabled,
          sourceUrl: url.startsWith('http://127.0.0.1:8989')
            ? 'http://127.0.0.1:8989'
            : 'https://discordrpc.protutech.vip/?user=andrex',
          currentScreenName: currentName,
          activeScreen,
          screens,
          updatedAt: Date.now(),
        };
        this.emit();
        return;
      } catch {
        // Try next RPC endpoint
      }
    }
    if (this.snapshot.connected) {
      this.snapshot = { ...this.snapshot, connected: false };
      this.emit();
    }
  }
}

export const proxmoxRpc = new ProxmoxRpcService();
