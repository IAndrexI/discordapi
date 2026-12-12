import { useCallback, useEffect, useRef, useState } from 'react';
import pkg from '../../package.json';

interface VersionPayload {
  version: string;
  buildTime: number;
  updatedAt?: string;
  source?: 'github' | 'server';
  downloadUrl?: string;
}

export interface ManualUpdateCheckResult {
  status: 'up-to-date' | 'update-available' | 'error';
  currentVersion: string;
  latestVersion?: string;
  downloadUrl?: string;
  source?: 'github' | 'server';
}

const GITHUB_VERSION_URL = 'https://raw.githubusercontent.com/IAndrexI/discordapi/main/version.json';
const UPDATER_PREF_KEY = 'protutech_auto_updater_enabled';
const UPDATER_PREF_EVENT = 'protutech:updater-pref-changed';

export const CURRENT_APP_VERSION: string = pkg.version || '1.0.13';

export function compareSemver(a: string, b: string): number {
  const pa = String(a || '0.0.0').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  const pb = String(b || '0.0.0').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff > 0) return 1;
    if (diff < 0) return -1;
  }
  return 0;
}

export function getEffectiveAppVersion(): string {
  try {
    const ota = localStorage.getItem('protutech_ota_version') || '';
    if (ota && compareSemver(ota, CURRENT_APP_VERSION) > 0) return ota;
  } catch {
    // Ignore
  }
  return CURRENT_APP_VERSION;
}

export function isAutoUpdaterEnabled(): boolean {
  try {
    const val = localStorage.getItem(UPDATER_PREF_KEY);
    return val !== 'false';
  } catch {
    return true;
  }
}

export function setAutoUpdaterEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(UPDATER_PREF_KEY, enabled ? 'true' : 'false');
    window.dispatchEvent(new CustomEvent(UPDATER_PREF_EVENT, { detail: enabled }));
  } catch {
    // Ignore storage errors
  }
}

async function fetchLatestVersionPayload(): Promise<VersionPayload | null> {
  // 1. In Electron desktop, use native main-process GitHub updater check (no CORS/cache limits)
  if (typeof window !== 'undefined' && window.electronAPI?.checkForUpdates) {
    try {
      const ipcRes = await window.electronAPI.checkForUpdates();
      if (ipcRes?.ok && ipcRes.version) {
        return {
          version: ipcRes.version,
          buildTime: Number(ipcRes.buildTime || 0),
          updatedAt: ipcRes.updatedAt,
          source: ipcRes.source === 'github' ? 'github' : 'server',
          downloadUrl: ipcRes.downloadUrl,
        };
      }
    } catch {
      // Fall through to direct fetch
    }
  }

  // 2. Check GitHub first, then Proxmox server, then local /version.json; pick highest version
  const endpoints: Array<{ url: string; source: 'github' | 'server' }> = [
    { url: `${GITHUB_VERSION_URL}?_nocache=${Date.now()}`, source: 'github' },
    { url: `https://chat.protutech.vip/version.json?_nocache=${Date.now()}`, source: 'server' },
    { url: `/version.json?_nocache=${Date.now()}`, source: 'server' },
  ];

  let best: VersionPayload | null = null;
  for (const ep of endpoints) {
    try {
      // Use a CORS simple request (no custom Cache-Control/Pragma headers) so raw.githubusercontent.com succeeds without preflight
      const res = await fetch(ep.url, { cache: 'no-store' });
      if (!res.ok) continue;
      const data = (await res.json()) as VersionPayload;
      if (!data?.version) continue;
      const candidate: VersionPayload = {
        ...data,
        version: String(data.version).replace(/^v/i, ''),
        source: ep.source,
      };
      if (!best) {
        best = candidate;
      } else {
        const cmp = compareSemver(candidate.version, best.version);
        if (cmp > 0 || (cmp === 0 && (candidate.buildTime || 0) > (best.buildTime || 0))) {
          best = candidate;
        }
      }
      // If GitHub returned a valid version, we already have the primary source — return immediately
      if (ep.source === 'github') return best;
    } catch {
      // Try next endpoint
    }
  }
  return best;
}

export function useAutoUpdater() {
  const [autoUpdaterEnabled, setEnabledState] = useState<boolean>(() => isAutoUpdaterEnabled());
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [newVersion, setNewVersion] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [lastCheckedAt, setLastCheckedAt] = useState<number | null>(null);
  const initialBuildTimeRef = useRef<number | null>(null);
  const forceUpdatingVersionRef = useRef<string | null>(null);

  const restartAndApplyUpdate = useCallback(async () => {
    setUpdateError(null);
    if (typeof window !== 'undefined' && window.electronAPI?.downloadAndInstallUpdate) {
      setUpdating(true);
      try {
        const res = (await window.electronAPI.downloadAndInstallUpdate()) as {
          ok: boolean;
          mode?: string;
          version?: string;
          error?: string;
        };
        if (res.ok) {
          if ((res.mode === 'ota' || res.mode === 'up-to-date') && res.version) {
            try {
              localStorage.setItem('protutech_ota_version', res.version);
            } catch {
              // Ignore
            }
            setUpdateAvailable(false);
          }
          return;
        }
        setUpdateError(res.error || 'Update download failed.');
      } catch (err) {
        setUpdateError(err instanceof Error ? err.message : 'Update download failed.');
      } finally {
        setUpdating(false);
      }
      return;
    }
    if ('caches' in window) {
      void caches.keys().then(names => {
        names.forEach(name => void caches.delete(name));
      });
    }
    try {
      if (newVersion) localStorage.setItem('protutech_ota_version', newVersion);
      const url = new URL(window.location.href);
      url.searchParams.set('_v', newVersion || String(Date.now()));
      window.location.replace(url.toString());
    } catch {
      window.location.reload();
    }
  }, [newVersion]);

  useEffect(() => {
    const onPrefChange = (e: Event) => {
      const detail = (e as CustomEvent<boolean>).detail;
      const next = typeof detail === 'boolean' ? detail : isAutoUpdaterEnabled();
      setEnabledState(next);
      if (!next) {
        setUpdateAvailable(false);
      }
    };
    window.addEventListener(UPDATER_PREF_EVENT, onPrefChange);
    return () => window.removeEventListener(UPDATER_PREF_EVENT, onPrefChange);
  }, []);

  useEffect(() => {
    if (!autoUpdaterEnabled) return;

    let timer: number | null = null;
    let isDisposed = false;

    const checkVersion = async () => {
      const data = await fetchLatestVersionPayload();
      if (!data || !data.version || isDisposed) return;

      const effective = getEffectiveAppVersion();
      if (initialBuildTimeRef.current === null && data.buildTime) {
        initialBuildTimeRef.current = data.buildTime;
      }

      if (compareSemver(data.version, effective) > 0 && !isDisposed) {
        setUpdateAvailable(true);
        setNewVersion(data.version);
        if (forceUpdatingVersionRef.current !== data.version) {
          forceUpdatingVersionRef.current = data.version;
          void restartAndApplyUpdate();
        }
      }
    };

    void checkVersion();
    timer = window.setInterval(() => void checkVersion(), 15000);

    const onFocus = () => void checkVersion();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void checkVersion();
    };

    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      isDisposed = true;
      if (timer) clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [autoUpdaterEnabled]);

  const checkForUpdatesNow = useCallback(async (): Promise<ManualUpdateCheckResult> => {
    setChecking(true);
    try {
      const data = await fetchLatestVersionPayload();
      setLastCheckedAt(Date.now());
      if (!data) {
        return { status: 'error', currentVersion: CURRENT_APP_VERSION };
      }
      const effective = getEffectiveAppVersion();
      const isNewer =
        compareSemver(data.version, effective) > 0 ||
        (initialBuildTimeRef.current !== null && data.buildTime > initialBuildTimeRef.current && compareSemver(data.version, effective) >= 0);
      if (isNewer) {
        setUpdateAvailable(true);
        setNewVersion(data.version);
        if (forceUpdatingVersionRef.current !== data.version) {
          forceUpdatingVersionRef.current = data.version;
          void restartAndApplyUpdate();
        }
        return {
          status: 'update-available',
          currentVersion: effective,
          latestVersion: data.version,
          downloadUrl:
            data.downloadUrl ||
            'https://github.com/IAndrexI/discordapi/releases/latest/download/ProtutechChat-Setup.exe',
          source: data.source,
        };
      }
      setUpdateAvailable(false);
      return {
        status: 'up-to-date',
        currentVersion: effective,
        latestVersion: data.version,
        source: data.source,
      };
    } finally {
      setChecking(false);
    }
  }, []);

  const dismissUpdate = useCallback(() => {
    setUpdateAvailable(false);
  }, []);

  return {
    currentVersion: getEffectiveAppVersion(),
    autoUpdaterEnabled,
    setAutoUpdaterEnabled,
    updateAvailable,
    newVersion,
    checking,
    updating,
    updateError,
    lastCheckedAt,
    checkForUpdatesNow,
    dismissUpdate,
    restartAndApplyUpdate,
  };
}
