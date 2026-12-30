const {
  app,
  BrowserWindow,
  ipcMain,
  desktopCapturer,
  dialog,
  Menu,
  Tray,
  globalShortcut,
  screen,
  session,
} = require('electron');
const path = require('path');
const fs = require('fs');
const { startStandaloneServer } = require('./selfHostedServer.cjs');

const SELF_HOSTED_PORT = 4175;
const ZOOM_FACTORS = [0.5, 0.67, 0.75, 0.8, 0.9, 1.0, 1.1, 1.25, 1.5, 1.75, 2.0];

// Microsoft Store & Windows taskbar identity
app.setAppUserModelId('vip.protutech.chat');

// Enforce strict single-instance app (prevents multiple system tray icons / duplicate instances)
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
  process.exit(0);
}

app.on('second-instance', (_event, argv) => {
  const args = Array.isArray(argv) ? argv.map(a => String(a).toLowerCase()) : [];
  if (args.includes('--quit')) {
    isQuitting = true;
    app.quit();
    return;
  }
  if (args.includes('--minimized') || args.includes('--hidden')) return;
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    if (!mainWindow.isVisible()) mainWindow.show();
    mainWindow.focus();
  }
});

// Optimize Chromium audio/video flags for ultra-low latency WebRTC LiveKit & lightweight idle footprint
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');
app.commandLine.appendSwitch('enable-features', 'WebRTCPCM16kAudio,WebRTC-H264WithOpenH264FFmpeg');
app.commandLine.appendSwitch('force-webrtc-ip-handling-policy', 'default_public_interface_only');
app.commandLine.appendSwitch('ignore-certificate-errors');
app.commandLine.appendSwitch('enable-usermedia-screen-capturing');
app.commandLine.appendSwitch('auto-select-desktop-capture-source', 'Entire screen');
app.commandLine.appendSwitch('js-flags', '--max-old-space-size=512');

let mainWindow = null;
let tray = null;
let isQuitting = false;
let pendingCaptureSourceId = null;
let localServer = null;
let activeServerDataDir = path.join(__dirname, '../server-data');
let saveBoundsTimer = null;

function getBoundsFilePath() {
  return path.join(app.getPath('userData'), 'window-bounds.json');
}

function clampZoomFactor(factor) {
  const num = Number(factor);
  if (!Number.isFinite(num)) return 1.0;
  return Math.round(Math.max(0.5, Math.min(2.0, num)) * 100) / 100;
}

function applyZoomFactor(factor) {
  const clamped = clampZoomFactor(factor);
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.setZoomFactor(clamped);
    mainWindow.webContents.send('zoom-changed', clamped);
  }
  return clamped;
}

function getDefaultBounds() {
  const primary = screen.getPrimaryDisplay();
  const workArea = primary.workArea || { x: 0, y: 0, width: 1280, height: 800 };
  const maxWidth = Math.max(320, workArea.width);
  const maxHeight = Math.max(240, workArea.height);
  const targetWidth = Math.min(1280, Math.max(320, workArea.width - 40));
  const targetHeight = Math.min(780, Math.max(240, workArea.height - 40));
  const width = Math.min(maxWidth, Math.max(Math.min(760, maxWidth), targetWidth));
  const height = Math.min(maxHeight, Math.max(Math.min(480, maxHeight), targetHeight));
  const x = Math.round(workArea.x + Math.max(0, (workArea.width - width) / 2));
  const y = Math.round(workArea.y + Math.max(0, (workArea.height - height) / 2));
  return { x, y, width, height };
}

function clampBoundsToWorkArea(bounds, workArea) {
  const minW = Math.min(760, workArea.width);
  const minH = Math.min(480, workArea.height);
  const width = Math.round(Math.max(minW, Math.min(workArea.width, bounds.width)));
  const height = Math.round(Math.max(minH, Math.min(workArea.height, bounds.height)));
  const maxX = workArea.x + Math.max(0, workArea.width - width);
  const maxY = workArea.y + Math.max(0, workArea.height - height);
  const x = Math.round(Math.max(workArea.x, Math.min(maxX, bounds.x)));
  const y = Math.round(Math.max(workArea.y, Math.min(maxY, bounds.y)));
  return { x, y, width, height };
}

function resolveInitialBounds() {
  try {
    const boundsPath = getBoundsFilePath();
    if (!fs.existsSync(boundsPath)) {
      return getDefaultBounds();
    }
    const raw = fs.readFileSync(boundsPath, 'utf8');
    const saved = JSON.parse(raw);
    if (
      !saved ||
      !Number.isFinite(saved.x) ||
      !Number.isFinite(saved.y) ||
      !Number.isFinite(saved.width) ||
      !Number.isFinite(saved.height) ||
      saved.width <= 0 ||
      saved.height <= 0
    ) {
      return getDefaultBounds();
    }

    const displays = screen.getAllDisplays();
    let bestDisplay = null;
    let bestArea = 0;

    for (const display of displays) {
      const wa = display.workArea;
      if (!wa) continue;
      const overlapW = Math.min(saved.x + saved.width, wa.x + wa.width) - Math.max(saved.x, wa.x);
      const overlapH = Math.min(saved.y + saved.height, wa.y + wa.height) - Math.max(saved.y, wa.y);
      if (overlapW >= 120 && overlapH >= 120) {
        const area = overlapW * overlapH;
        if (area > bestArea) {
          bestArea = area;
          bestDisplay = display;
        }
      }
    }

    if (!bestDisplay || !bestDisplay.workArea) {
      return getDefaultBounds();
    }

    return clampBoundsToWorkArea(saved, bestDisplay.workArea);
  } catch {
    return getDefaultBounds();
  }
}

function saveWindowBoundsNow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMaximized() || mainWindow.isMinimized()) return;
  try {
    const bounds = mainWindow.getBounds();
    const display = screen.getDisplayMatching(bounds);
    const targetWorkArea = display?.workArea || screen.getPrimaryDisplay().workArea;
    const clamped = clampBoundsToWorkArea(bounds, targetWorkArea);
    fs.writeFileSync(getBoundsFilePath(), JSON.stringify(clamped, null, 2), 'utf8');
  } catch (err) {
    console.error('Failed to persist window bounds:', err);
  }
}

function scheduleSaveBounds() {
  if (saveBoundsTimer) {
    clearTimeout(saveBoundsTimer);
  }
  saveBoundsTimer = setTimeout(() => {
    saveBoundsTimer = null;
    saveWindowBoundsNow();
  }, 250);
}

function resetWindowBounds() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  if (mainWindow.isMaximized()) {
    mainWindow.unmaximize();
  }
  const defaults = getDefaultBounds();
  mainWindow.setBounds(defaults);
  mainWindow.show();
  mainWindow.focus();
  try {
    fs.writeFileSync(getBoundsFilePath(), JSON.stringify(defaults, null, 2), 'utf8');
  } catch (err) {
    console.error('Failed to reset window bounds:', err);
  }
}

function sortSourcesScreenFirst(sources) {
  return [...sources].sort((a, b) => {
    const aScreen = String(a.id || '').startsWith('screen:');
    const bScreen = String(b.id || '').startsWith('screen:');
    if (aScreen && !bScreen) return -1;
    if (!aScreen && bScreen) return 1;
    return 0;
  });
}

function getDesktopPrefsPath() {
  return path.join(app.getPath('userData'), 'desktop-prefs.json');
}

function loadDesktopPrefs() {
  try {
    const raw = fs.readFileSync(getDesktopPrefsPath(), 'utf8');
    const parsed = JSON.parse(raw);
    return {
      openAtLogin: Boolean(parsed.openAtLogin),
      startMinimized: Boolean(parsed.startMinimized),
      closeBehavior: parsed.closeBehavior === 'exit' ? 'exit' : 'minimize',
    };
  } catch {
    return { openAtLogin: false, startMinimized: false, closeBehavior: 'minimize' };
  }
}

function saveDesktopPrefs(next) {
  const merged = {
    ...loadDesktopPrefs(),
    ...next,
    closeBehavior: next.closeBehavior === 'exit' ? 'exit' : (next.closeBehavior === 'minimize' ? 'minimize' : loadDesktopPrefs().closeBehavior),
  };
  try {
    fs.writeFileSync(getDesktopPrefsPath(), JSON.stringify(merged, null, 2), 'utf8');
  } catch {
    // Ignore write failure
  }
  try {
    app.setLoginItemSettings({
      openAtLogin: Boolean(merged.openAtLogin),
      path: process.execPath,
      args: merged.startMinimized ? ['--minimized'] : [],
    });
  } catch {
    // Ignore on unsupported platforms
  }
  updateTrayMenu();
  return merged;
}

function compareSemverMain(a, b) {
  const pa = String(a || '0.0.0').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  const pb = String(b || '0.0.0').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff > 0) return 1;
    if (diff < 0) return -1;
  }
  return 0;
}

function getActiveOtaDir() {
  try {
    const activePointerPath = path.join(app.getPath('userData'), 'ota-active.json');
    if (fs.existsSync(activePointerPath)) {
      const pointer = JSON.parse(fs.readFileSync(activePointerPath, 'utf8'));
      if (
        pointer?.dir &&
        fs.existsSync(path.join(pointer.dir, 'index.html')) &&
        fs.existsSync(path.join(pointer.dir, 'version.json')) &&
        fs.existsSync(path.join(pointer.dir, 'assets'))
      ) {
        return pointer.dir;
      }
    }
  } catch {
    // Ignore pointer read errors
  }
  const legacyDir = path.join(app.getPath('userData'), 'ota-dist');
  return fs.existsSync(legacyDir) ? legacyDir : null;
}

function getValidOtaIndexPath() {
  try {
    const otaDir = getActiveOtaDir();
    if (!otaDir) return null;
    const otaIndex = path.join(otaDir, 'index.html');
    const otaVersionPath = path.join(otaDir, 'version.json');
    const otaAssetsDir = path.join(otaDir, 'assets');
    if (!fs.existsSync(otaIndex) || !fs.existsSync(otaVersionPath) || !fs.existsSync(otaAssetsDir)) {
      return null;
    }
    const assetFiles = fs.readdirSync(otaAssetsDir);
    if (!assetFiles.some(f => f.endsWith('.js'))) {
      return null;
    }
    const otaVer = JSON.parse(fs.readFileSync(otaVersionPath, 'utf8'))?.version;
    const bundledVer = app.getVersion();
    if (otaVer && compareSemverMain(otaVer, bundledVer) > 0) {
      return otaIndex;
    }
    return null;
  } catch {
    return null;
  }
}

function createWindow(startMinimized = false) {
  const iconPath = path.join(__dirname, 'icon.png');
  const initialBounds = resolveInitialBounds();

  mainWindow = new BrowserWindow({
    x: initialBounds.x,
    y: initialBounds.y,
    width: initialBounds.width,
    height: initialBounds.height,
    minWidth: 760,
    minHeight: 480,
    frame: false,
    titleBarStyle: 'hidden',
    backgroundColor: '#1e1f22',
    icon: iconPath,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: false,
      backgroundThrottling: true,
      webviewTag: true,
    },
  });

  mainWindow.webContents.on('will-attach-webview', (_event, webPreferences, params) => {
    try {
      const equicordAsar = path.join(app.getPath('appData'), 'Equicord', 'equicord.asar');
      if (params?.partition === 'persist:discord-login' && fs.existsSync(equicordAsar)) {
        webPreferences.preload = path.join(__dirname, 'equicordWebviewPreload.cjs');
        webPreferences.contextIsolation = true;
        webPreferences.sandbox = false;
      }
    } catch {
      // Ignore webview preload attach errors
    }
  });

  const otaIndex = getValidOtaIndexPath();
  const distIndex = path.join(__dirname, '../dist/index.html');
  if (process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else if (otaIndex) {
    mainWindow.loadFile(otaIndex);
  } else if (fs.existsSync(distIndex)) {
    mainWindow.loadFile(distIndex);
  } else {
    mainWindow.loadURL('https://chat.protutech.vip/chat/');
  }

  mainWindow.webContents.session.setPermissionRequestHandler((webContents, permission, callback) => {
    const allowed = ['media', 'display-capture', 'screen', 'notifications', 'mediaKeySystem'];
    callback(allowed.includes(permission));
  });

  mainWindow.webContents.session.setDisplayMediaRequestHandler((request, callback) => {
    desktopCapturer
      .getSources({ types: ['screen', 'window'] })
      .then((sources) => {
        const sorted = sortSourcesScreenFirst(sources);
        if (sorted.length > 0) {
          const selected = pendingCaptureSourceId
            ? sorted.find((s) => s.id === pendingCaptureSourceId) || sorted[0]
            : sorted[0];
          pendingCaptureSourceId = null;
          const wantsAudio = request && request.audioRequested !== false;
          callback({ video: selected, audio: wantsAudio ? 'loopback' : undefined });
        } else {
          pendingCaptureSourceId = null;
          callback({});
        }
      })
      .catch(() => {
        pendingCaptureSourceId = null;
        callback({});
      });
  });

  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const hasPrimaryMod = Boolean(input.control || input.meta) && !input.alt;
    if (!hasPrimaryMod) return;

    const isZoomIn =
      input.key === '=' ||
      input.key === '+' ||
      input.code === 'Equal' ||
      input.code === 'NumpadAdd';
    const isZoomOut =
      input.key === '-' ||
      input.key === '_' ||
      input.code === 'Minus' ||
      input.code === 'NumpadSubtract';
    const isZoomReset = input.key === '0' || input.code === 'Numpad0';

    if (!isZoomIn && !isZoomOut && !isZoomReset) return;

    event.preventDefault();
    const current = clampZoomFactor(mainWindow.webContents.getZoomFactor());
    let next = 1.0;

    if (isZoomIn) {
      next =
        ZOOM_FACTORS.find((step) => step > current + 0.005) ??
        ZOOM_FACTORS[ZOOM_FACTORS.length - 1];
    } else if (isZoomOut) {
      next = ZOOM_FACTORS[0];
      for (let i = ZOOM_FACTORS.length - 1; i >= 0; i -= 1) {
        if (ZOOM_FACTORS[i] < current - 0.005) {
          next = ZOOM_FACTORS[i];
          break;
        }
      }
    } else {
      next = 1.0;
    }

    applyZoomFactor(next);
  });

  mainWindow.once('ready-to-show', () => {
    if (!startMinimized && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
    }
  });

  // Fast fallback in case ready-to-show is delayed by cached resources
  if (!startMinimized) {
    setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
        mainWindow.show();
      }
    }, 350);
  }

  mainWindow.on('move', scheduleSaveBounds);
  mainWindow.on('resize', scheduleSaveBounds);

  mainWindow.on('maximize', () => {
    mainWindow.webContents.send('window-maximize-changed', true);
  });

  mainWindow.on('unmaximize', () => {
    mainWindow.webContents.send('window-maximize-changed', false);
    scheduleSaveBounds();
  });

  // Respect user's closeBehavior preference ('minimize' to tray vs 'exit' app)
  mainWindow.on('close', (event) => {
    saveWindowBoundsNow();
    const prefs = loadDesktopPrefs();
    if (!isQuitting && prefs.closeBehavior !== 'exit') {
      event.preventDefault();
      mainWindow.hide();
      if (tray && process.platform === 'win32' && typeof tray.displayBalloon === 'function') {
        tray.displayBalloon({
          iconType: 'info',
          title: 'Protutech',
          content: 'Running in the background. Double-click tray icon to restore.',
        });
      }
    } else {
      isQuitting = true;
    }
  });

  // Global Shortcuts for native desktop feel
  const registerShortcut = (accelerator, channel) => {
    try {
      globalShortcut.register(accelerator, () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(channel);
        }
      });
    } catch (err) {
      console.error(`Error registering global shortcut ${accelerator}:`, err);
    }
  };

  registerShortcut('CommandOrControl+Shift+M', 'native-toggle-mute');
  registerShortcut('CommandOrControl+Shift+D', 'native-toggle-deafen');
  registerShortcut('Alt+Shift+O', 'native-toggle-overlay');
  registerShortcut('CommandOrControl+Shift+O', 'native-toggle-overlay');

  let customRegisteredAccelerators = [];
  ipcMain.handle('update-global-hotkeys', (_, bindings) => {
    for (const acc of customRegisteredAccelerators) {
      try {
        globalShortcut.unregister(acc);
      } catch {
        // Ignore
      }
    }
    customRegisteredAccelerators = [];
    if (!bindings || typeof bindings !== 'object') return { ok: true, count: 0 };
    for (const [action, cfg] of Object.entries(bindings)) {
      if (!cfg || !cfg.enabled || !cfg.combo) continue;
      const acc = String(cfg.combo).replace(/Ctrl\+/gi, 'CommandOrControl+');
      try {
        const ok = globalShortcut.register(acc, () => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('native-hotkey-action', { action });
          }
        });
        if (ok) customRegisteredAccelerators.push(acc);
      } catch {
        // Ignore invalid/occupied accelerator
      }
    }
    return { ok: true, count: customRegisteredAccelerators.length };
  });

  ipcMain.handle('choose-clips-folder', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose Clips Save Folder',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || !res.filePaths?.length) return { ok: false };
    return { ok: true, folderPath: res.filePaths[0] };
  });

  ipcMain.handle('save-clip-local', async (_, { folderPath, category, fileName, base64Data }) => {
    try {
      const baseDir = folderPath && String(folderPath).trim()
        ? String(folderPath).trim()
        : path.join(app.getPath('videos'), 'Protutech Clips');
      const safeCat = String(category || 'General').replace(/[<>:"/\\|?*]+/g, '_').trim() || 'General';
      const safeName = path.basename(String(fileName || `clip_${Date.now()}.webm`));
      const targetDir = path.join(baseDir, safeCat);
      fs.mkdirSync(targetDir, { recursive: true });
      const targetPath = path.join(targetDir, safeName);
      const buf = Buffer.from(String(base64Data || ''), 'base64');
      fs.writeFileSync(targetPath, buf);
      return { ok: true, filePath: targetPath, category: safeCat, folderPath: baseDir };
    } catch (err) {
      return { ok: false, error: err?.message || 'Failed to save clip locally' };
    }
  });

  ipcMain.handle('list-local-clips', async (_, { folderPath }) => {
    try {
      const baseDir = folderPath && String(folderPath).trim()
        ? String(folderPath).trim()
        : path.join(app.getPath('videos'), 'Protutech Clips');
      if (!fs.existsSync(baseDir)) return { ok: true, folderPath: baseDir, clips: [] };
      const clips = [];
      const cats = fs.readdirSync(baseDir, { withFileTypes: true });
      for (const ent of cats) {
        if (!ent.isDirectory()) continue;
        const catDir = path.join(baseDir, ent.name);
        const files = fs.readdirSync(catDir, { withFileTypes: true });
        for (const f of files) {
          if (!f.isFile() || !/\.(webm|mp4|ogg)$/i.test(f.name)) continue;
          const full = path.join(catDir, f.name);
          const st = fs.statSync(full);
          clips.push({
            id: `local_${Buffer.from(full).toString('base64url').slice(0, 16)}`,
            fileName: f.name,
            category: ent.name,
            filePath: full,
            sizeBytes: st.size,
            createdAt: st.mtimeMs,
            fileUrl: `/api/clips/local-file?path=${encodeURIComponent(full)}`,
          });
        }
      }
      clips.sort((a, b) => b.createdAt - a.createdAt);
      return { ok: true, folderPath: baseDir, clips: clips.slice(0, 100) };
    } catch (err) {
      return { ok: false, error: err?.message || 'Failed to list local clips', clips: [] };
    }
  });
}

function updateTrayMenu() {
  if (!tray || tray.isDestroyed()) return;
  const prefs = loadDesktopPrefs();
  const contextMenu = Menu.buildFromTemplate([
    {
      label: 'Open Protutech',
      click: () => {
        if (mainWindow) {
          mainWindow.show();
          mainWindow.focus();
        }
      },
    },
    {
      label: 'Center / Reset Window Position',
      click: () => {
        resetWindowBounds();
      },
    },
    { type: 'separator' },
    {
      label: 'Open on Windows Startup',
      type: 'checkbox',
      checked: Boolean(prefs.openAtLogin),
      click: (item) => {
        saveDesktopPrefs({ openAtLogin: Boolean(item.checked) });
      },
    },
    {
      label: 'Start Minimized to Tray',
      type: 'checkbox',
      checked: Boolean(prefs.startMinimized),
      click: (item) => {
        saveDesktopPrefs({ startMinimized: Boolean(item.checked) });
      },
    },
    { type: 'separator' },
    {
      label: 'Join Voice Lounge (<30ms)',
      click: () => {
        if (mainWindow) {
          mainWindow.show();
          mainWindow.focus();
          mainWindow.webContents.send('native-join-voice', 'livekit_lounge');
        }
      },
    },
    {
      label: 'Toggle Mute (Ctrl+Shift+M)',
      click: () => {
        if (mainWindow) {
          mainWindow.webContents.send('native-toggle-mute');
        }
      },
    },
    {
      label: 'Toggle Deafen (Ctrl+Shift+D)',
      click: () => {
        if (mainWindow) {
          mainWindow.webContents.send('native-toggle-deafen');
        }
      },
    },
    {
      label: 'Toggle In-Game Overlay (Alt+Shift+O)',
      click: () => {
        if (mainWindow) {
          mainWindow.webContents.send('native-toggle-overlay');
        }
      },
    },
    { type: 'separator' },
    {
      label: 'Quit',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(contextMenu);
}

function createTray() {
  if (tray && !tray.isDestroyed()) return;
  const iconPath = path.join(__dirname, process.platform === 'win32' ? 'icon.ico' : 'icon.png');
  tray = new Tray(iconPath);
  tray.setToolTip('Protutech');
  updateTrayMenu();

  tray.on('double-click', () => {
    if (mainWindow) {
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

// Window controls IPC
ipcMain.on('window-minimize', () => {
  if (mainWindow) mainWindow.minimize();
});

ipcMain.on('window-maximize', () => {
  if (mainWindow) {
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow.maximize();
    }
  }
});

ipcMain.on('window-close', () => {
  if (mainWindow) mainWindow.close();
});

ipcMain.handle('window-is-maximized', () => {
  return mainWindow ? mainWindow.isMaximized() : false;
});

ipcMain.on('reset-window-bounds', () => {
  resetWindowBounds();
});

ipcMain.on('set-zoom-factor', (_, factor) => {
  applyZoomFactor(factor);
});

ipcMain.handle('get-zoom-factor', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return 1.0;
  return clampZoomFactor(mainWindow.webContents.getZoomFactor());
});

// Native Desktop Screen Capture Source Enumeration & Selection
ipcMain.handle('get-desktop-sources', async () => {
  let sources = [];
  try {
    sources = await desktopCapturer.getSources({
      types: ['screen', 'window'],
      thumbnailSize: { width: 320, height: 180 },
      fetchWindowIcons: true,
    });
  } catch {
    sources = await desktopCapturer.getSources({
      types: ['screen', 'window'],
      thumbnailSize: { width: 320, height: 180 },
    });
  }

  const sorted = sortSourcesScreenFirst(sources);
  return sorted.map((s) => ({
    id: s.id,
    name: s.name,
    thumbnail: s.thumbnail && !s.thumbnail.isEmpty() ? s.thumbnail.toDataURL() : '',
    appIcon: s.appIcon && !s.appIcon.isEmpty() ? s.appIcon.toDataURL() : null,
  }));
});

ipcMain.handle('select-capture-source', (_, sourceId) => {
  pendingCaptureSourceId = sourceId || null;
  return true;
});

// Optional In-Game Overlay window mode
ipcMain.handle('set-overlay-mode', (_, payload) => {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  const enabled = Boolean(payload && payload.enabled);
  const interactive =
    payload && payload.interactive !== undefined ? Boolean(payload.interactive) : true;

  if (enabled) {
    mainWindow.setAlwaysOnTop(true, 'screen-saver');
    mainWindow.setIgnoreMouseEvents(!interactive, { forward: true });
  } else {
    mainWindow.setAlwaysOnTop(false);
    mainWindow.setIgnoreMouseEvents(false);
  }
  return true;
});

// Custom Theme File Dialog
ipcMain.handle('open-theme-dialog', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
    title: 'Select Custom CSS Theme',
    filters: [{ name: 'CSS Stylesheets (*.css)', extensions: ['css'] }],
    properties: ['openFile'],
  });

  if (canceled || filePaths.length === 0) {
    return null;
  }

  const filePath = filePaths[0];
  try {
    const content = fs.readFileSync(filePath, 'utf-8');
    return { path: filePath, name: path.basename(filePath), content };
  } catch (err) {
    return { error: String(err) };
  }
});

ipcMain.on('set-badge', (_, count) => {
  if (app.setBadgeCount) {
    app.setBadgeCount(count);
  }
});

ipcMain.on('set-app-icon', (_, iconDataUrl) => {
  try {
    const { nativeImage } = require('electron');
    if (!iconDataUrl) return;
    const img = nativeImage.createFromDataURL(iconDataUrl);
    if (!img.isEmpty()) {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.setIcon(img);
      }
      if (tray) {
        tray.setImage(img);
      }
    }
  } catch (err) {
    console.error('Failed to set app icon dynamically:', err);
  }
});

ipcMain.handle('get-server-info', () => {
  return {
    port: SELF_HOSTED_PORT,
    url: `http://127.0.0.1:${SELF_HOSTED_PORT}`,
    dataDir: activeServerDataDir,
  };
});

let discordCallWindow = null;
ipcMain.handle('open-discord-call', (_, targetUrl) => {
  try {
    const parsed = new URL(String(targetUrl || 'https://discord.com/channels/@me'));
    if (parsed.protocol !== 'https:' || (parsed.hostname !== 'discord.com' && !parsed.hostname.endsWith('.discord.com'))) {
      return { ok: false, error: 'Only discord.com URLs are permitted.' };
    }
    if (discordCallWindow && !discordCallWindow.isDestroyed()) {
      discordCallWindow.loadURL(parsed.toString());
      discordCallWindow.focus();
      return { ok: true };
    }
    discordCallWindow = new BrowserWindow({
      width: 1120,
      height: 760,
      title: 'Protutech — Discord Call Companion',
      icon: path.join(__dirname, 'icon.png'),
      backgroundColor: '#080c16',
      autoHideMenuBar: true,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
      },
    });
    discordCallWindow.webContents.session.setPermissionRequestHandler((_, permission, callback) => {
      if (['media', 'mediaKeySystem', 'display-capture', 'fullscreen', 'notifications'].includes(permission)) {
        callback(true);
      } else {
        callback(false);
      }
    });
    discordCallWindow.on('closed', () => {
      discordCallWindow = null;
    });
    discordCallWindow.loadURL(parsed.toString());
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err?.message || 'Failed to open Discord call window.' };
  }
});

// Desktop Startup & Close Behavior Preferences
ipcMain.handle('get-desktop-prefs', () => {
  return loadDesktopPrefs();
});

ipcMain.handle('set-desktop-prefs', (_, updates) => {
  return saveDesktopPrefs(updates || {});
});

// Built-in Discord Sign-In Window (captures session token cleanly after user signs in)
let discordLoginWindow = null;
ipcMain.handle('open-discord-login', () => {
  return new Promise((resolve) => {
    let resolved = false;
    const finish = (payload) => {
      if (resolved) return;
      resolved = true;
      resolve(payload);
    };

    try {
      if (discordLoginWindow && !discordLoginWindow.isDestroyed()) {
        discordLoginWindow.focus();
        return;
      }

      discordLoginWindow = new BrowserWindow({
        width: 980,
        height: 740,
        title: 'Sign in to Discord — Protutech',
        icon: path.join(__dirname, 'icon.png'),
        backgroundColor: '#1e1f22',
        autoHideMenuBar: true,
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
          partition: 'persist:discord-login',
        },
      });

      const loginSession = discordLoginWindow.webContents.session;
      const filter = { urls: ['https://discord.com/api/*'] };
      loginSession.webRequest.onBeforeSendHeaders(filter, (details, callback) => {
        const auth = details.requestHeaders?.Authorization || details.requestHeaders?.authorization;
        if (
          auth &&
          typeof auth === 'string' &&
          auth.length > 25 &&
          !auth.startsWith('Basic ') &&
          !auth.startsWith('Bearer ')
        ) {
          finish({ ok: true, token: auth.trim() });
          if (discordLoginWindow && !discordLoginWindow.isDestroyed()) {
            discordLoginWindow.close();
          }
        }
        callback({ requestHeaders: details.requestHeaders });
      });

      discordLoginWindow.on('closed', () => {
        discordLoginWindow = null;
        finish({ ok: false, cancelled: true });
      });

      discordLoginWindow.loadURL('https://discord.com/login');
    } catch (err) {
      finish({ ok: false, error: err?.message || 'Failed to open Discord sign-in window.' });
    }
  });
});

// Built-in Chromium Web Browser with uBlock Origin Ad & Tracker Blocker
let sharedBrowserWindow = null;
let ublockEnabled = false;
let ublockBlockedCount = 0;
let ublockInitialized = false;

const UBLOCK_BLOCK_PATTERNS = [
  /doubleclick\.net/i,
  /googlesyndication\.com/i,
  /googleadservices\.com/i,
  /adservice\.google\./i,
  /pagead2\.googlesyndication\.com/i,
  /google-analytics\.com/i,
  /googletagmanager\.com/i,
  /youtube\.com\/(api\/stats\/ads|pagead\/|ptracking|get_midroll_info)/i,
  /googlevideo\.com\/videoplayback.*[&?]ctier=L/i,
  /adnxs\.com/i,
  /taboola\.com/i,
  /outbrain\.com/i,
  /amazon-adsystem\.com/i,
  /scorecardresearch\.com/i,
  /quantserve\.com/i,
  /criteo\.(com|net)/i,
  /pubmatic\.com/i,
  /rubiconproject\.com/i,
  /openx\.net/i,
  /adsrvr\.org/i,
  /moatads\.com/i,
  /popads\.net/i,
  /exoclick\.com/i,
  /adroll\.com/i,
  /hotjar\.com/i,
  /connect\.facebook\.net\/.*\/fbevents\.js/i,
  /ads\.twitter\.com/i,
  /static\.ads-twitter\.com/i,
  /analytics\.tiktok\.com/i,
  /serving-sys\.com/i,
];

function ensureUblockBrowserSession() {
  if (ublockInitialized) return;
  ublockInitialized = true;
  // Extensions and request blockers disabled so screen shares & WebRTC never get blocked
  try {
    const allowWebviewPerms = (_, permission, callback) => {
      const allowed = [
        'media',
        'mediaKeySystem',
        'display-capture',
        'screen',
        'fullscreen',
        'notifications',
        'audioCapture',
        'videoCapture',
        'geolocation',
      ];
      callback(allowed.includes(permission));
    };
    for (const part of ['persist:discord-login', 'persist:social-media', 'persist:games', 'persist:food-apps']) {
      session.fromPartition(part).setPermissionRequestHandler(allowWebviewPerms);
    }
    app.on('session-created', (sess) => {
      try {
        sess.setPermissionRequestHandler(allowWebviewPerms);
      } catch {}
    });
  } catch {
    // Ignore session setup errors
  }
}

ipcMain.handle('ublock-get-stats', () => ({
  enabled: ublockEnabled,
  blockedCount: ublockBlockedCount,
}));

ipcMain.handle('ublock-toggle', () => {
  ublockEnabled = !ublockEnabled;
  const stats = { enabled: ublockEnabled, blockedCount: ublockBlockedCount };
  if (sharedBrowserWindow && !sharedBrowserWindow.isDestroyed()) {
    sharedBrowserWindow.webContents.send('ublock-stats', stats);
  }
  return stats;
});

ipcMain.handle('open-shared-browser', (_, targetUrl) => {
  try {
    ensureUblockBrowserSession();
    const raw = String(targetUrl || 'https://www.youtube.com');
    const urlStr = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    if (sharedBrowserWindow && !sharedBrowserWindow.isDestroyed()) {
      sharedBrowserWindow.webContents.send('browser-navigate', urlStr);
      sharedBrowserWindow.focus();
      return { ok: true };
    }
    sharedBrowserWindow = new BrowserWindow({
      width: 1240,
      height: 820,
      title: 'Protutech Browser — uBlock Origin Protected',
      icon: path.join(__dirname, 'icon.png'),
      backgroundColor: '#0b0e14',
      autoHideMenuBar: true,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        webviewTag: true,
        preload: path.join(__dirname, 'browserPreload.cjs'),
      },
    });
    sharedBrowserWindow.on('closed', () => {
      sharedBrowserWindow = null;
    });
    sharedBrowserWindow.loadFile(path.join(__dirname, 'browser.html'), {
      query: { url: urlStr },
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err?.message || 'Failed to launch Chromium browser.' };
  }
});

const GITHUB_REPO = 'IAndrexI/discordapi';
const GITHUB_VERSION_URL = `https://raw.githubusercontent.com/${GITHUB_REPO}/main/version.json`;
const GITHUB_RELEASES_API = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;

async function fetchLatestVersionFromGithub() {
  let best = null;
  const consider = (candidate) => {
    if (!candidate?.version) return;
    if (!best) {
      best = candidate;
      return;
    }
    const cmp = compareSemverMain(candidate.version, best.version);
    if (cmp > 0 || (cmp === 0 && (candidate.buildTime || 0) > (best.buildTime || 0))) {
      best = candidate;
    }
  };

  // 1. Primary: GitHub raw version.json on main branch
  try {
    const ghRes = await fetch(`${GITHUB_VERSION_URL}?_t=${Date.now()}`, {
      cache: 'no-store',
      headers: { 'User-Agent': 'ProtutechChat-Updater', 'Cache-Control': 'no-cache' },
    });
    if (ghRes.ok) {
      const ghData = await ghRes.json();
      if (ghData?.version) {
        consider({
          version: String(ghData.version).replace(/^v/i, ''),
          buildTime: Number(ghData.buildTime || 0),
          updatedAt: ghData.updatedAt,
          changelog: ghData.changelog,
          source: 'github',
          releaseUrl: `https://github.com/${GITHUB_REPO}`,
        });
      }
    }
  } catch {
    // Fall through
  }

  // 2. Also check GitHub Releases API in case a tagged release has a newer version or installer asset
  try {
    const relRes = await fetch(GITHUB_RELEASES_API, {
      cache: 'no-store',
      headers: {
        'User-Agent': 'ProtutechChat-Updater',
        Accept: 'application/vnd.github+json',
      },
    });
    if (relRes.ok) {
      const rel = await relRes.json();
      const tagVer = String(rel?.tag_name || '').replace(/^v/i, '');
      if (/^\d+\.\d+\.\d+/.test(tagVer)) {
        const exeAsset = Array.isArray(rel.assets)
          ? rel.assets.find((a) => /Setup\.exe$/i.test(String(a?.name || '')))
          : null;
        consider({
          version: tagVer,
          buildTime: rel.published_at ? Date.parse(rel.published_at) || 0 : 0,
          updatedAt: rel.published_at,
          changelog: rel.name || rel.body,
          source: 'github',
          releaseUrl: rel.html_url || `https://github.com/${GITHUB_REPO}/releases`,
          downloadUrl: exeAsset?.browser_download_url || undefined,
        });
      }
    }
  } catch {
    // No GitHub release yet or rate-limited
  }

  // 3. Fallback: Proxmox server version.json
  try {
    const srvRes = await fetch(`https://chat.protutech.vip/version.json?_t=${Date.now()}`, {
      cache: 'no-store',
    });
    if (srvRes.ok) {
      const srvData = await srvRes.json();
      if (srvData?.version) {
        consider({
          version: String(srvData.version).replace(/^v/i, ''),
          buildTime: Number(srvData.buildTime || 0),
          updatedAt: srvData.updatedAt,
          source: 'server',
        });
      }
    }
  } catch {
    // Server offline
  }

  return best;
}

ipcMain.handle('check-for-updates', async () => {
  try {
    const latest = await fetchLatestVersionFromGithub();
    if (!latest) return { ok: false, error: 'Could not reach GitHub or update server.' };
    return { ok: true, ...latest };
  } catch (err) {
    return { ok: false, error: err?.message || 'Update check failed.' };
  }
});

function getCurrentEffectiveVersion() {
  let effective = app.getVersion() || '1.0.0';
  try {
    const activeDir = getActiveOtaDir();
    if (activeDir) {
      const otaVerPath = path.join(activeDir, 'version.json');
      if (fs.existsSync(otaVerPath)) {
        const otaData = JSON.parse(fs.readFileSync(otaVerPath, 'utf8'));
        if (otaData?.version && compareSemverMain(otaData.version, effective) > 0) {
          effective = String(otaData.version).replace(/^v/i, '');
        }
      }
    }
  } catch {
    // Ignore
  }
  return effective;
}

// Instant OTA Bundle Updater (pulls directly from GitHub /ota-bundle first, never downgrades!)
async function applyOtaBundleUpdate() {
  try {
    const currentEffective = getCurrentEffectiveVersion();
    const otaSources = [
      {
        name: 'github',
        versionUrl: `https://raw.githubusercontent.com/${GITHUB_REPO}/main/ota-bundle/version.json`,
        htmlUrl: `https://raw.githubusercontent.com/${GITHUB_REPO}/main/ota-bundle/index.html`,
        assetsBaseUrl: `https://raw.githubusercontent.com/${GITHUB_REPO}/main/ota-bundle/assets`,
      },
      {
        name: 'server',
        versionUrl: 'https://chat.protutech.vip/version.json',
        htmlUrl: 'https://chat.protutech.vip/chat/index.html',
        assetsBaseUrl: 'https://chat.protutech.vip/chat/assets',
      },
    ];

    let bestSource = null;
    let bestVersionData = null;

    for (const src of otaSources) {
      try {
        const vRes = await fetch(`${src.versionUrl}?_t=${Date.now()}`, { cache: 'no-store' });
        if (!vRes.ok) continue;
        const vData = await vRes.json();
        if (!vData?.version) continue;
        const cleanVer = String(vData.version).replace(/^v/i, '');
        if (!bestVersionData || compareSemverMain(cleanVer, bestVersionData.version) > 0) {
          bestSource = src;
          bestVersionData = { ...vData, version: cleanVer };
        }
      } catch {
        // Try next OTA mirror
      }
    }

    if (!bestSource || !bestVersionData?.version) {
      return { ok: false, error: 'Could not reach GitHub or update server for OTA bundle.' };
    }

    // Strict anti-downgrade guard: NEVER revert to an older or identical version
    if (compareSemverMain(bestVersionData.version, currentEffective) <= 0) {
      return {
        ok: true,
        alreadyUpToDate: true,
        mode: 'up-to-date',
        version: currentEffective,
      };
    }

    const htmlRes = await fetch(`${bestSource.htmlUrl}?_t=${Date.now()}`, { cache: 'no-store' });
    if (!htmlRes.ok) return { ok: false, error: `Bundle HTML failed from ${bestSource.name} (HTTP ${htmlRes.status})` };
    let html = await htmlRes.text();
    if (!html.includes('<div id="root">')) return { ok: false, error: `Invalid index.html from ${bestSource.name}` };

    // Match ./assets/..., /chat/assets/..., or /assets/... plus any manifest-listed JS/CSS chunks
    const assetMatches = [...html.matchAll(/(?:src|href)=["'](?:\.\/|\/chat\/|\/)?assets\/([^"']+)["']/g)];
    const manifestAssets = Array.isArray(bestVersionData.assets) ? bestVersionData.assets : [];
    const uniqueAssets = [...new Set([...assetMatches.map(m => m[1]), ...manifestAssets])];
    if (uniqueAssets.length === 0 || !uniqueAssets.some(f => f.endsWith('.js'))) {
      return { ok: false, error: 'No JS bundle assets found in remote index.html' };
    }

    const userDataDir = app.getPath('userData');
    const stagingDir = path.join(userDataDir, `ota-dist-${bestVersionData.version}-${Date.now()}`);
    const stagingAssets = path.join(stagingDir, 'assets');
    fs.mkdirSync(stagingAssets, { recursive: true });

    const bundledDistDir = path.join(__dirname, '../dist');
    const bundledAssetsDir = path.join(bundledDistDir, 'assets');
    for (const fileName of uniqueAssets) {
      if (
        fileName.endsWith('.wasm') &&
        fs.existsSync(path.join(bundledAssetsDir, fileName))
      ) {
        try {
          fs.copyFileSync(
            path.join(bundledAssetsDir, fileName),
            path.join(stagingAssets, fileName)
          );
          continue;
        } catch {
          // Fall through to remote fetch
        }
      }
      const aRes = await fetch(`${bestSource.assetsBaseUrl}/${fileName}`, { cache: 'no-store' });
      if (!aRes.ok) {
        try { fs.rmSync(stagingDir, { recursive: true, force: true }); } catch {}
        return { ok: false, error: `Failed to download asset ${fileName} from ${bestSource.name} (HTTP ${aRes.status})` };
      }
      const buf = Buffer.from(await aRes.arrayBuffer());
      fs.writeFileSync(path.join(stagingAssets, fileName), buf);
    }

    // Copy local WASM, mediapipe, vad, updater.js, and icon.png from bundled dist so offline AI/voice models work
    if (fs.existsSync(bundledAssetsDir)) {
      for (const f of fs.readdirSync(bundledAssetsDir)) {
        if (f.endsWith('.wasm') && !fs.existsSync(path.join(stagingAssets, f))) {
          try { fs.copyFileSync(path.join(bundledAssetsDir, f), path.join(stagingAssets, f)); } catch {}
        }
      }
    }
    for (const sub of ['mediapipe', 'vad']) {
      const srcSub = path.join(bundledDistDir, sub);
      if (fs.existsSync(srcSub)) {
        const destSub = path.join(stagingDir, sub);
        fs.mkdirSync(destSub, { recursive: true });
        for (const f of fs.readdirSync(srcSub)) {
          try { fs.copyFileSync(path.join(srcSub, f), path.join(destSub, f)); } catch {}
        }
      }
    }
    const localUpdater = path.join(bundledDistDir, 'updater.js');
    if (fs.existsSync(localUpdater)) {
      try { fs.copyFileSync(localUpdater, path.join(stagingDir, 'updater.js')); } catch {}
    }

    // Also copy local icon.png if available
    const localIcon = path.join(__dirname, 'icon.png');
    if (fs.existsSync(localIcon)) {
      fs.copyFileSync(localIcon, path.join(stagingDir, 'icon.png'));
    }

    html = html.replace(/(src|href)=["'](?:\.\/|\/chat\/|\/)?assets\//g, '$1="./assets/');
    fs.writeFileSync(path.join(stagingDir, 'index.html'), html, 'utf8');
    fs.writeFileSync(path.join(stagingDir, 'version.json'), JSON.stringify(bestVersionData, null, 2), 'utf8');

    // Atomically point ota-active.json to the new versioned directory (avoids Windows EBUSY on locked files)
    fs.writeFileSync(
      path.join(userDataDir, 'ota-active.json'),
      JSON.stringify({ version: bestVersionData.version, dir: stagingDir, updatedAt: Date.now() }, null, 2),
      'utf8'
    );

    // Best-effort cleanup of older ota-dist* folders
    try {
      for (const entry of fs.readdirSync(userDataDir)) {
        if (entry.startsWith('ota-dist') && path.join(userDataDir, entry) !== stagingDir) {
          try { fs.rmSync(path.join(userDataDir, entry), { recursive: true, force: true }); } catch {}
        }
      }
    } catch {}

    if (mainWindow && !mainWindow.isDestroyed()) {
      const nextIndex = path.join(stagingDir, 'index.html');
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          void mainWindow.webContents.session.clearCache().then(() => {
            if (mainWindow && !mainWindow.isDestroyed()) {
              void mainWindow.loadFile(nextIndex);
            }
          });
        }
      }, 120);
    }
    return {
      ok: true,
      mode: 'ota',
      source: bestSource.name,
      version: bestVersionData.version,
      assetCount: uniqueAssets.length,
    };
  } catch (err) {
    return { ok: false, error: err?.message || 'OTA update failed' };
  }
}

ipcMain.handle('download-and-install-update', async (_, downloadUrl) => {
  try {
    const isMsStore =
      Boolean(process.windowsStore) ||
      process.execPath.toLowerCase().includes('windowsapps');
    if (isMsStore) {
      return {
        ok: true,
        mode: 'microsoft-store',
        storeUrl: 'ms-windows-store://downloadsandupdates',
        version: currentEffective,
      };
    }

    // 1. Try instant OTA bundle update first (GitHub /ota-bundle primary, never downgrades)
    const otaRes = await applyOtaBundleUpdate();
    if (otaRes.ok) return otaRes;

    // 2. Fallback: download full PE-verified Windows Setup / Portable .exe (GitHub Releases only unless Proxmox is newer)
    const { spawn } = require('child_process');
    const currentEffective = getCurrentEffectiveVersion();
    const portableExe = process.env.PORTABLE_EXECUTABLE_FILE || '';
    const isPortable = Boolean(portableExe && fs.existsSync(portableExe));
    const fileName = isPortable ? 'ProtutechChat-Portable.exe' : 'ProtutechChat-Setup.exe';
    const candidateUrls = [
      downloadUrl,
      `https://github.com/${GITHUB_REPO}/releases/latest/download/${fileName}`,
    ].filter(Boolean);

    // Only include Proxmox mirror if Proxmox is actually newer than the installed version
    try {
      const srvRes = await fetch(`https://chat.protutech.vip/version.json?_t=${Date.now()}`, { cache: 'no-store' });
      if (srvRes.ok) {
        const srvData = await srvRes.json();
        if (srvData?.version && compareSemverMain(srvData.version, currentEffective) > 0) {
          candidateUrls.push(`https://chat.protutech.vip/downloads/${fileName}`);
        }
      }
    } catch {
      // Ignore
    }

    let buffer = null;
    let lastStatus = 0;
    for (const baseUrl of candidateUrls) {
      try {
        const res = await fetch(`${baseUrl}?_t=${Date.now()}`, {
          redirect: 'follow',
          cache: 'no-store',
          headers: { 'Cache-Control': 'no-cache', Pragma: 'no-cache' },
        });
        lastStatus = res.status;
        if (!res.ok) continue;
        const candidate = Buffer.from(await res.arrayBuffer());
        if (candidate.length >= 1_000_000 && candidate[0] === 0x4d && candidate[1] === 0x5a) {
          buffer = candidate;
          break;
        }
      } catch {
        // Try next mirror
      }
    }

    if (!buffer) {
      return {
        ok: false,
        error: `Could not download a valid Windows executable (HTTP ${lastStatus || 404}).`,
      };
    }

    if (isPortable) {
      const tempNewExe = path.join(app.getPath('temp'), `ProtutechChat-Portable-${Date.now()}.exe`);
      fs.writeFileSync(tempNewExe, buffer);
      const batPath = path.join(app.getPath('temp'), `protutech-portable-update-${Date.now()}.bat`);
      const batContent = [
        '@echo off',
        'timeout /t 2 /nobreak >nul',
        `copy /y "${tempNewExe}" "${portableExe}" >nul`,
        `if exist "${portableExe}" start "" "${portableExe}"`,
        `del /f /q "${tempNewExe}" >nul 2>&1`,
        'del "%~f0" >nul 2>&1',
      ].join('\r\n');
      fs.writeFileSync(batPath, batContent, 'utf8');
      spawn('cmd.exe', ['/c', batPath], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
      isQuitting = true;
      app.exit(0);
      return { ok: true, mode: 'portable', path: portableExe };
    }

    const destPath = path.join(app.getPath('temp'), `ProtutechChat-Setup-${Date.now()}.exe`);
    fs.writeFileSync(destPath, buffer);
    spawn(destPath, [], { detached: true, stdio: 'ignore' }).unref();
    isQuitting = true;
    app.exit(0);
    return { ok: true, mode: 'installer', path: destPath };
  } catch (err) {
    return { ok: false, error: err?.message || 'Failed to download update.' };
  }
});

// Discord-style App Relaunch & In-Place Update Handler
ipcMain.on('relaunch-app', () => {
  app.relaunch();
  app.exit(0);
});

ipcMain.on('clear-cache-and-reload', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.session.clearCache().then(() => {
      mainWindow.reload();
    });
  }
});

let equicordBridgeInitialized = false;
function initPreinstalledEquicordBridge() {
  if (equicordBridgeInitialized) return;
  equicordBridgeInitialized = true;

  const equicordDir = path.join(app.getPath('appData'), 'Equicord');
  const equicordAsar = path.join(equicordDir, 'equicord.asar');
  const settingsDir = path.join(equicordDir, 'settings');
  const settingsFile = path.join(settingsDir, 'settings.json');
  const quickCssFile = path.join(settingsDir, 'quickCss.css');
  const themesDir = path.join(equicordDir, 'themes');
  const asarCache = new Map();

  function readFileFromEquicordAsar(fileName) {
    if (asarCache.has(fileName)) return asarCache.get(fileName);
    if (!fs.existsSync(equicordAsar)) return '';
    try {
      const direct = fs.readFileSync(path.join(equicordAsar, fileName), 'utf8');
      asarCache.set(fileName, direct);
      return direct;
    } catch {
      // Fallback: parse ASAR binary header directly
      try {
        const fd = fs.openSync(equicordAsar, 'r');
        const hdr = Buffer.alloc(16);
        fs.readSync(fd, hdr, 0, 16, 0);
        const jsonLen = hdr.readUInt32LE(12);
        const jbuf = Buffer.alloc(jsonLen);
        fs.readSync(fd, jbuf, 0, jsonLen, 16);
        const tree = JSON.parse(jbuf.toString('utf8'));
        const info = tree?.files?.[fileName];
        if (!info) {
          fs.closeSync(fd);
          return '';
        }
        const base = 16 + ((jsonLen + 3) & ~3);
        const buf = Buffer.alloc(info.size);
        fs.readSync(fd, buf, 0, info.size, base + Number(info.offset));
        fs.closeSync(fd);
        const text = buf.toString('utf8');
        asarCache.set(fileName, text);
        return text;
      } catch {
        return '';
      }
    }
  }

  function readSettingsObj() {
    try {
      if (fs.existsSync(settingsFile)) {
        return JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
      }
    } catch {
      // Ignore parse error
    }
    return {};
  }

  function listThemes() {
    try {
      if (!fs.existsSync(themesDir)) return [];
      return fs
        .readdirSync(themesDir)
        .filter((f) => f.toLowerCase().endsWith('.css'))
        .map((fileName) => ({
          fileName,
          name: fileName.replace(/\.theme\.css$/i, '').replace(/\.css$/i, ''),
        }));
    } catch {
      return [];
    }
  }

  ipcMain.on('VencordGetPluginIpcMethodMap', (e) => {
    e.returnValue = {};
  });
  ipcMain.on('VencordGetSettings', (e) => {
    e.returnValue = readSettingsObj();
  });
  ipcMain.on('VencordGetSettingsDir', (e) => {
    e.returnValue = settingsDir;
  });
  ipcMain.on('VencordSupportsWindowsMaterial', (e) => {
    e.returnValue = false;
  });
  ipcMain.on('VencordGetMonacoTheme', (e) => {
    e.returnValue = 'vs-dark';
  });
  ipcMain.on('VencordPreloadGetRendererJs', (e) => {
    e.returnValue = readFileFromEquicordAsar('renderer.js');
  });

  ipcMain.handle('VencordSetSettings', (_e, nextSettings) => {
    try {
      fs.mkdirSync(settingsDir, { recursive: true });
      fs.writeFileSync(settingsFile, JSON.stringify(nextSettings ?? {}, null, 2), 'utf8');
      return true;
    } catch {
      return false;
    }
  });
  ipcMain.handle('VencordOpenSettingsFolder', () => {
    if (fs.existsSync(settingsDir)) void shell.openPath(settingsDir);
  });
  ipcMain.handle('VencordGetThemesList', () => listThemes());
  ipcMain.handle('VencordGetThemeData', (_e, fileName) => {
    try {
      const safeName = path.basename(String(fileName || ''));
      const fullPath = path.join(themesDir, safeName);
      if (fs.existsSync(fullPath)) return fs.readFileSync(fullPath, 'utf8');
    } catch {
      // Ignore
    }
    return '';
  });
  ipcMain.handle('VencordGetThemeSystemValues', () => ({}));
  ipcMain.handle('VencordOpenThemesFolder', () => {
    if (fs.existsSync(themesDir)) void shell.openPath(themesDir);
  });
  ipcMain.handle('VencordGetQuickCss', () => {
    try {
      if (fs.existsSync(quickCssFile)) return fs.readFileSync(quickCssFile, 'utf8');
    } catch {
      // Ignore
    }
    return '';
  });
  ipcMain.handle('VencordSetQuickCss', (_e, css) => {
    try {
      fs.mkdirSync(settingsDir, { recursive: true });
      fs.writeFileSync(quickCssFile, String(css || ''), 'utf8');
      return true;
    } catch {
      return false;
    }
  });
  ipcMain.handle('VencordOpenQuickCss', () => {
    if (fs.existsSync(quickCssFile)) void shell.openPath(quickCssFile);
  });
  ipcMain.handle('VencordOpenMonacoEditor', () => {});
  ipcMain.handle('VencordGetRendererCss', () => readFileFromEquicordAsar('renderer.css'));
  ipcMain.handle('VencordOpenExternal', (_e, url) => {
    if (url && /^https?:\/\//i.test(String(url))) void shell.openExternal(String(url));
  });
  ipcMain.handle('VencordInitFileWatchers', () => true);
  ipcMain.handle('VencordCspIsDomainAllowed', () => true);
  ipcMain.handle('VencordCspRemoveOverride', () => true);
  ipcMain.handle('VencordCspRequestAddOverride', () => true);
  ipcMain.handle('VencordGetRepo', () => 'https://github.com/Equicord/Equicord');
  ipcMain.handle('VencordListUpdates', () => []);
  ipcMain.handle('VencordFetchUpdate', () => false);
  ipcMain.handle('VencordApplyUpdate', () => false);

  ipcMain.handle('get-equicord-status', () => ({
    installed: fs.existsSync(equicordAsar),
    asarPath: equicordAsar,
    settingsDir,
    themesCount: listThemes().length,
  }));

  try {
    const dcSession = session.fromPartition('persist:discord-login');
    dcSession.webRequest.onHeadersReceived(
      { urls: ['https://discord.com/*', 'https://*.discord.com/*'] },
      (details, callback) => {
        const headers = { ...(details.responseHeaders || {}) };
        delete headers['content-security-policy'];
        delete headers['Content-Security-Policy'];
        delete headers['content-security-policy-report-only'];
        callback({ responseHeaders: headers });
      }
    );
  } catch {
    // Ignore CSP strip setup errors
  }
}

app.whenReady().then(() => {
  initPreinstalledEquicordBridge();
  activeServerDataDir = app.isPackaged
    ? path.join(app.getPath('userData'), 'server-data')
    : path.join(__dirname, '../server-data');
  localServer = startStandaloneServer(SELF_HOSTED_PORT, activeServerDataDir);

  const launchArgs = process.argv.map(a => String(a).toLowerCase());
  const hasMinimizedFlag = launchArgs.includes('--minimized') || launchArgs.includes('--hidden');
  let wasOpenedAtLogin = false;
  try {
    wasOpenedAtLogin = Boolean(app.getLoginItemSettings({ args: ['--minimized'] })?.wasOpenedAtLogin);
  } catch {
    wasOpenedAtLogin = false;
  }
  const desktopPrefs = loadDesktopPrefs();
  const shouldStartMinimized =
    hasMinimizedFlag || Boolean(desktopPrefs.startMinimized) || (wasOpenedAtLogin && desktopPrefs.startMinimized);

  createTray();
  createWindow(shouldStartMinimized);
  setTimeout(() => {
    try {
      ensureUblockBrowserSession();
    } catch {
      // Ignore deferred ad-block init error
    }
  }, 1500);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow(false);
    } else if (mainWindow) {
      mainWindow.show();
    }
  });
});

app.on('before-quit', () => {
  saveWindowBoundsNow();
  isQuitting = true;
  if (tray && !tray.isDestroyed()) {
    try {
      tray.destroy();
    } catch {
      // Ignore
    }
    tray = null;
  }
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  if (localServer) {
    try {
      localServer.close();
    } catch {
      // Ignore close error
    }
    localServer = null;
  }
});
