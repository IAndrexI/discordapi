'use strict';

const { contextBridge, ipcRenderer, webFrame } = require('electron');

function invoke(channel, ...args) {
  return ipcRenderer.invoke(channel, ...args);
}

function sendSync(channel, ...args) {
  return ipcRenderer.sendSync(channel, ...args);
}

let pluginHelpers = {};
try {
  const methodMap = sendSync('VencordGetPluginIpcMethodMap') || {};
  for (const [pluginName, methods] of Object.entries(methodMap)) {
    const helperObj = {};
    for (const [methodName, ipcChannel] of Object.entries(methods || {})) {
      helperObj[methodName] = (...args) => invoke(ipcChannel, ...args);
    }
    pluginHelpers[pluginName] = helperObj;
  }
} catch {
  pluginHelpers = {};
}

const vencordNative = {
  themes: {
    uploadTheme: async () => {
      throw new Error('uploadTheme is WEB only');
    },
    deleteTheme: async () => {
      throw new Error('deleteTheme is WEB only');
    },
    getThemesList: () => invoke('VencordGetThemesList'),
    getThemeData: (fileName) => invoke('VencordGetThemeData', fileName),
    getSystemValues: () => invoke('VencordGetThemeSystemValues'),
    openFolder: () => invoke('VencordOpenThemesFolder'),
  },
  updater: {
    getRepo: () => invoke('VencordGetRepo'),
    getUpdates: () => invoke('VencordListUpdates'),
    fetchUpdate: () => invoke('VencordFetchUpdate'),
    applyUpdate: () => invoke('VencordApplyUpdate'),
  },
  settings: {
    get: () => sendSync('VencordGetSettings'),
    set: (settings, path) => invoke('VencordSetSettings', settings, path),
    getSettingsDir: () => sendSync('VencordGetSettingsDir'),
    openFolder: () => invoke('VencordOpenSettingsFolder'),
  },
  quickCss: {
    get: () => invoke('VencordGetQuickCss'),
    set: (css) => invoke('VencordSetQuickCss', css),
    addChangeListener: (cb) => {
      ipcRenderer.on('VencordQuickCssUpdate', (_event, css) => cb(css));
    },
    addThemeChangeListener: (cb) => {
      ipcRenderer.on('VencordThemeUpdate', () => cb());
    },
    openFile: () => invoke('VencordOpenQuickCss'),
    openEditor: () => invoke('VencordOpenMonacoEditor'),
    getEditorTheme: () => sendSync('VencordGetMonacoTheme'),
  },
  native: {
    getVersions: () => process.versions,
    supportsWindowsMaterial: () => sendSync('VencordSupportsWindowsMaterial'),
    openExternal: (url) => invoke('VencordOpenExternal', url),
    getRendererCss: () => invoke('VencordGetRendererCss'),
    onRendererCssUpdate: () => {},
  },
  csp: {
    isDomainAllowed: (url, directives) => invoke('VencordCspIsDomainAllowed', url, directives),
    removeOverride: (url) => invoke('VencordCspRemoveOverride', url),
    requestAddOverride: (url, directives, callerName) =>
      invoke('VencordCspRequestAddOverride', url, directives, callerName),
  },
  pluginHelpers,
};

try {
  contextBridge.exposeInMainWorld('VencordNative', vencordNative);
} catch {
  // Ignore if already exposed
}

invoke('VencordInitFileWatchers').catch(() => {});

try {
  const rendererJs = sendSync('VencordPreloadGetRendererJs');
  if (rendererJs && typeof rendererJs === 'string') {
    void webFrame.executeJavaScript(rendererJs).catch(() => {});
  }
} catch {
  // Ignore renderer injection errors
}

if (typeof window !== 'undefined') {
  window.addEventListener('DOMContentLoaded', () => {
    invoke('VencordGetRendererCss')
      .then((css) => {
        if (!css || typeof css !== 'string') return;
        if (document.getElementById('vencord-css-core') || document.getElementById('protutech-equicord-renderer-css')) {
          return;
        }
        const style = document.createElement('style');
        style.id = 'protutech-equicord-renderer-css';
        style.textContent = css;
        (document.head || document.documentElement).appendChild(style);
      })
      .catch(() => {});
  });
}
