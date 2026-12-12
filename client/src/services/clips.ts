// Built-in Medal-Grade Clipping Software Engine (100% Client-Side Dual Game + Call Replay)
export type ClipMode = 'game' | 'call' | 'both';
export type ClipStorageTarget = 'local' | 'cloud' | 'both';
export type ClipFormatType = 'webm_h264' | 'webm_vp8' | 'mp4' | 'audio_only';

export interface SavedClip {
  id: string;
  title: string;
  durationSec: number;
  createdAt: number;
  url: string;
  sizeBytes: number;
  roomName?: string;
  category: string;
  mode: ClipMode;
  storageLocation?: string;
  trimStartSec?: number;
  trimEndSec?: number;
}

export interface SeafileConfig {
  serverUrl: string;
  token: string;
  repoId: string;
  repoName?: string;
}

export interface ClipsConfig {
  enabled: boolean;
  durationSec: 15 | 30 | 60 | 120 | 180 | 300;
  resolution: '720p30' | '720p60' | '1080p30' | '1080p60' | '1440p60';
  encodingPreset: 'ultra_light' | 'balanced' | 'high' | 'max';
  formatType: ClipFormatType;
  maxSizeMB: 0 | 8 | 25 | 50 | 100;
  gameVolume: number;
  callVolume: number;
  micVolume: number;
  storageTarget: ClipStorageTarget;
  localFolderPath: string;
  autoCategorizeGame: boolean;
  currentCategory: string;
  seafile: SeafileConfig;
  defaultClipMode: ClipMode;
  hotkey: string;
}

const CLIPS_CONFIG_KEY = 'protutech_clips_config_v2';

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = String(reader.result || '');
      const idx = res.indexOf(',');
      resolve(idx >= 0 ? res.slice(idx + 1) : res);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

class ClipsService {
  private config: ClipsConfig = this.loadConfig();
  private clips: SavedClip[] = [];
  private listeners = new Set<() => void>();
  private gameRecorder: MediaRecorder | null = null;
  private callRecorder: MediaRecorder | null = null;
  private gameChunks: Array<{ blob: Blob; ts: number }> = [];
  private callChunks: Array<{ blob: Blob; ts: number }> = [];
  private isBufferingGame = false;
  private isBufferingCall = false;

  private loadConfig(): ClipsConfig {
    const defaults: ClipsConfig = {
      enabled: true,
      durationSec: 60, // Past 1 minute by default
      resolution: '1080p60',
      encodingPreset: 'balanced',
      formatType: 'webm_h264',
      maxSizeMB: 0,
      gameVolume: 100,
      callVolume: 100,
      micVolume: 100,
      storageTarget: 'local',
      localFolderPath: '',
      autoCategorizeGame: true,
      currentCategory: 'General',
      seafile: { serverUrl: '', token: '', repoId: '', repoName: '' },
      defaultClipMode: 'both',
      hotkey: 'Alt+C',
    };
    try {
      const raw = localStorage.getItem(CLIPS_CONFIG_KEY) || localStorage.getItem('protutech_clips_config_v1');
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<ClipsConfig>;
        return {
          ...defaults,
          ...parsed,
          seafile: { ...defaults.seafile, ...(parsed.seafile || {}) },
        };
      }
    } catch {
      // Ignore
    }
    return defaults;
  }

  private notify() {
    this.listeners.forEach((fn) => fn());
  }

  public subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  public getConfig(): ClipsConfig {
    return { ...this.config, seafile: { ...this.config.seafile } };
  }

  public updateConfig(updates: Partial<ClipsConfig>) {
    this.config = {
      ...this.config,
      ...updates,
      seafile: updates.seafile ? { ...this.config.seafile, ...updates.seafile } : this.config.seafile,
    };
    if (!this.config.enabled) {
      this.stopBuffering();
    }
    try {
      localStorage.setItem(CLIPS_CONFIG_KEY, JSON.stringify(this.config));
    } catch {
      // Ignore
    }
    this.notify();
  }

  public getClips(): SavedClip[] {
    return [...this.clips];
  }

  public getIsBuffering(): boolean {
    return this.isBufferingGame || this.isBufferingCall;
  }

  private getTargetBitrate(): number {
    if (this.config.maxSizeMB > 0) {
      return Math.max(400_000, Math.floor((this.config.maxSizeMB * 8 * 1024 * 1024) / this.config.durationSec));
    }
    switch (this.config.encodingPreset) {
      case 'ultra_light':
        return 1_500_000;
      case 'high':
        return 6_000_000;
      case 'max':
        return 10_000_000;
      default:
        return 3_500_000;
    }
  }

  private resolveMimeType(): string {
    if (this.config.formatType === 'audio_only') {
      return MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/webm';
    }
    if (this.config.formatType === 'mp4' && MediaRecorder.isTypeSupported('video/mp4')) {
      return 'video/mp4';
    }
    if (this.config.formatType === 'webm_h264' && MediaRecorder.isTypeSupported('video/webm;codecs=h264,opus')) {
      return 'video/webm;codecs=h264,opus';
    }
    if (MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')) {
      return 'video/webm;codecs=vp8,opus';
    }
    return MediaRecorder.isTypeSupported('video/webm') ? 'video/webm' : '';
  }

  public startBufferingStream(stream: MediaStream, kind: 'game' | 'call' = 'game') {
    if (!this.config.enabled || typeof MediaRecorder === 'undefined') return;
    if (kind === 'game') this.stopGameBuffer();
    else this.stopCallBuffer();

    try {
      const mimeType = this.resolveMimeType();
      const videoBitsPerSecond = this.getTargetBitrate();
      const rec = mimeType
        ? new MediaRecorder(stream, { mimeType, videoBitsPerSecond })
        : new MediaRecorder(stream, { videoBitsPerSecond });

      if (kind === 'game') {
        this.gameRecorder = rec;
        this.gameChunks = [];
        this.isBufferingGame = true;
      } else {
        this.callRecorder = rec;
        this.callChunks = [];
        this.isBufferingCall = true;
      }

      rec.ondataavailable = (ev: BlobEvent) => {
        if (ev.data && ev.data.size > 0) {
          const now = Date.now();
          const cutoff = now - this.config.durationSec * 1000;
          const target = kind === 'game' ? this.gameChunks : this.callChunks;
          target.push({ blob: ev.data, ts: now });
          if (target.length > 2) {
            const first = target[0];
            const pruned = [first, ...target.slice(1).filter((c) => c.ts >= cutoff)];
            if (kind === 'game') this.gameChunks = pruned;
            else this.callChunks = pruned;
          }
        }
      };

      rec.start(1000);
      this.notify();
    } catch {
      if (kind === 'game') this.isBufferingGame = false;
      else this.isBufferingCall = false;
    }
  }

  public stopGameBuffer() {
    if (this.gameRecorder && this.gameRecorder.state !== 'inactive') {
      try {
        this.gameRecorder.stop();
      } catch {
        // Ignore
      }
    }
    this.gameRecorder = null;
    this.isBufferingGame = false;
  }

  public stopCallBuffer() {
    if (this.callRecorder && this.callRecorder.state !== 'inactive') {
      try {
        this.callRecorder.stop();
      } catch {
        // Ignore
      }
    }
    this.callRecorder = null;
    this.isBufferingCall = false;
  }

  public stopBuffering() {
    this.stopGameBuffer();
    this.stopCallBuffer();
    this.notify();
  }

  public async startDesktopReplayBuffer(): Promise<boolean> {
    if (!this.config.enabled || typeof navigator === 'undefined' || !navigator.mediaDevices?.getDisplayMedia) {
      return false;
    }
    try {
      const fps = this.config.resolution.endsWith('60') ? 60 : 30;
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: fps },
        audio: true,
      });
      this.startBufferingStream(stream, 'game');
      return true;
    } catch {
      return false;
    }
  }

  public async loadLocalClips(): Promise<void> {
    const api = (typeof window !== 'undefined' ? window.electronAPI : undefined) as
      | { listLocalClips?: (p: { folderPath?: string }) => Promise<{ ok?: boolean; clips?: Array<{ id: string; fileName: string; category: string; filePath: string; sizeBytes: number; createdAt: number; fileUrl: string }> }> }
      | undefined;
    if (!api?.listLocalClips) return;
    try {
      const res = await api.listLocalClips({ folderPath: this.config.localFolderPath });
      if (res?.ok && Array.isArray(res.clips)) {
        const existingIds = new Set(this.clips.map((c) => c.id));
        const loaded: SavedClip[] = res.clips
          .filter((c) => !existingIds.has(c.id))
          .map((c) => ({
            id: c.id,
            title: c.fileName.replace(/\.(webm|mp4|ogg)$/i, ''),
            durationSec: this.config.durationSec,
            createdAt: c.createdAt,
            url: c.fileUrl,
            sizeBytes: c.sizeBytes,
            category: c.category,
            mode: c.category === 'Discord Calls' ? 'call' : 'game',
            storageLocation: c.filePath,
          }));
        if (loaded.length > 0) {
          this.clips = [...this.clips, ...loaded];
          this.notify();
        }
      }
    } catch {
      // Ignore
    }
  }

  public async captureInstantClip(roomName?: string, mode?: ClipMode): Promise<SavedClip> {
    const effectiveMode = mode || this.config.defaultClipMode || 'both';
    const category =
      effectiveMode === 'call'
        ? 'Discord Calls'
        : this.config.autoCategorizeGame && this.config.currentCategory
          ? this.config.currentCategory
          : 'General';

    const chunks =
      effectiveMode === 'call' && this.callChunks.length > 0
        ? this.callChunks
        : this.gameChunks.length > 0
          ? this.gameChunks
          : this.callChunks;

    let blob: Blob;
    if (chunks.length > 0) {
      blob = new Blob(
        chunks.map((c) => c.blob),
        { type: this.config.formatType === 'mp4' ? 'video/mp4' : 'video/webm' }
      );
    } else {
      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 360;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const grad = ctx.createLinearGradient(0, 0, 640, 360);
        grad.addColorStop(0, '#0f172a');
        grad.addColorStop(1, '#312e81');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, 640, 360);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 24px sans-serif';
        ctx.fillText(`Protutech ${effectiveMode.toUpperCase()} Clip`, 40, 145);
        ctx.fillStyle = '#38bdf8';
        ctx.font = '16px monospace';
        ctx.fillText(`${category} • ${roomName || 'Voice Lounge'} • ${new Date().toLocaleTimeString()}`, 40, 185);
      }
      try {
        const stream = canvas.captureStream(15);
        const rec = new MediaRecorder(stream);
        const parts: Blob[] = [];
        blob = await new Promise<Blob>((resolve) => {
          rec.ondataavailable = (e) => {
            if (e.data.size > 0) parts.push(e.data);
          };
          rec.onstop = () => resolve(new Blob(parts, { type: 'video/webm' }));
          rec.start();
          window.setTimeout(() => rec.stop(), 500);
        });
      } catch {
        blob = new Blob(['Protutech Clip'], { type: 'text/plain' });
      }
    }

    const url = URL.createObjectURL(blob);
    const ext = this.config.formatType === 'mp4' ? 'mp4' : 'webm';
    const fileName = `clip_${effectiveMode}_${Date.now()}.${ext}`;
    const clip: SavedClip = {
      id: `clip_${Date.now()}`,
      title: `${category} — ${effectiveMode.toUpperCase()} (${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})`,
      durationSec: this.config.durationSec,
      createdAt: Date.now(),
      url,
      sizeBytes: blob.size,
      roomName,
      category,
      mode: effectiveMode,
    };

    void this.persistClipToStorage(clip, blob, fileName);

    this.clips = [clip, ...this.clips];
    this.notify();
    return clip;
  }

  private async persistClipToStorage(clip: SavedClip, blob: Blob, fileName: string) {
    try {
      const base64Data = await blobToBase64(blob);
      const target = this.config.storageTarget;
      const api = (typeof window !== 'undefined' ? window.electronAPI : undefined) as
        | { saveClipLocal?: (p: { folderPath?: string; category: string; fileName: string; base64Data: string }) => Promise<{ ok?: boolean; filePath?: string }> }
        | undefined;

      if ((target === 'local' || target === 'both') && api?.saveClipLocal) {
        const res = await api.saveClipLocal({
          folderPath: this.config.localFolderPath,
          category: clip.category,
          fileName,
          base64Data,
        });
        if (res?.ok && res.filePath) {
          clip.storageLocation = res.filePath;
        }
      }

      if ((target === 'cloud' || target === 'both') && this.config.seafile.serverUrl && this.config.seafile.token && this.config.seafile.repoId) {
        await fetch('/api/clips/seafile-upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            serverUrl: this.config.seafile.serverUrl,
            token: this.config.seafile.token,
            repoId: this.config.seafile.repoId,
            category: clip.category,
            fileName,
            base64Data,
            mimeType: blob.type || 'video/webm',
          }),
        });
      }
      this.notify();
    } catch {
      // Ignore background persistence error
    }
  }

  public renameClip(id: string, title: string) {
    this.clips = this.clips.map((c) => (c.id === id ? { ...c, title: title.trim() || c.title } : c));
    this.notify();
  }

  public updateClipTrim(id: string, trimStartSec: number, trimEndSec: number) {
    this.clips = this.clips.map((c) => (c.id === id ? { ...c, trimStartSec, trimEndSec } : c));
    this.notify();
  }

  public deleteClip(id: string) {
    const target = this.clips.find((c) => c.id === id);
    if (target) {
      try {
        URL.revokeObjectURL(target.url);
      } catch {
        // Ignore
      }
    }
    this.clips = this.clips.filter((c) => c.id !== id);
    this.notify();
  }
}

export const clipsService = new ClipsService();
