export interface MediaPrefs {
  blurImagesByDefault: boolean;
  autoPlayGifs: boolean;
  linkPreviews: boolean;
}

const STORAGE_KEY = 'protutech_media_prefs_v1';

function loadMediaPrefs(): MediaPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        blurImagesByDefault: Boolean(parsed.blurImagesByDefault),
        autoPlayGifs: parsed.autoPlayGifs !== false,
        linkPreviews: parsed.linkPreviews !== false,
      };
    }
  } catch {
    // Ignore
  }
  return {
    blurImagesByDefault: false,
    autoPlayGifs: true,
    linkPreviews: true,
  };
}

class MediaPrefsService {
  private prefs: MediaPrefs = loadMediaPrefs();
  private listeners = new Set<(prefs: MediaPrefs) => void>();

  private save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.prefs));
    } catch {
      // Ignore
    }
    const snap = { ...this.prefs };
    this.listeners.forEach((cb) => cb(snap));
  }

  public getPrefs(): MediaPrefs {
    return { ...this.prefs };
  }

  public updatePrefs(patch: Partial<MediaPrefs>) {
    this.prefs = { ...this.prefs, ...patch };
    this.save();
  }

  public toggleBlurImagesByDefault(): boolean {
    const next = !this.prefs.blurImagesByDefault;
    this.updatePrefs({ blurImagesByDefault: next });
    return next;
  }

  public setAutoPlayGifs(val: boolean) {
    this.updatePrefs({ autoPlayGifs: val });
  }

  public subscribe(cb: (prefs: MediaPrefs) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }
}

export const mediaPrefs = new MediaPrefsService();
