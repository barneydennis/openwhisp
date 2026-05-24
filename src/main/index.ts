import { app, BrowserWindow, Menu, Tray, nativeImage } from 'electron';
import path from 'node:path';
import { createIdleStatus, getInitialStatus } from './pipeline/dictation';
import {
  ensureHotkeyListener as registerHotkeyListener,
  stopHotkeyListener,
  waitForHotkeyListenerToStop,
} from './native/hotkeys';
import { registerIpcHandlers } from './ipc';
import { applyLaunchAtLogin } from './system/login-item';
import { ensureNativeHelper } from './native/helper';
import { getPermissionState } from './native/permissions';
import { getAppPlatform, isMac, isLinux } from './platform';
import { usesElectronGlobalShortcut } from '../shared/triggers';
import { loadSettings } from './settings/settings';
import { ensureStorage } from './settings/storage';
import { getProjectRoot } from './paths';
import { getFocusInfo } from './native/helper';
import { createMainWindow, createOverlayWindow, positionOverlayWindow } from './windows';
import type { AppSettings, AppStatus } from '../shared/types';

const projectRoot = getProjectRoot();

let mainWindow: BrowserWindow | null = null;
let overlayWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let settings: AppSettings;
let status: AppStatus = getInitialStatus();
let helperReady = false;
let isQuitting = false;

function shutdown(): void {
  if (isQuitting) {
    return;
  }

  isQuitting = true;
  stopHotkeyListener();
}

function broadcast(channel: string, payload: unknown): void {
  for (const window of [mainWindow, overlayWindow]) {
    if (window && !window.isDestroyed()) {
      window.webContents.send(channel, payload);
    }
  }
}

async function ensureOverlayWindow(): Promise<BrowserWindow | null> {
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    return overlayWindow;
  }

  overlayWindow = await createOverlayWindow();
  attachWindowDiagnostics(overlayWindow, 'overlay');
  return overlayWindow;
}

async function showOverlay(): Promise<void> {
  const window = await ensureOverlayWindow();
  if (!window || window.isDestroyed()) {
    return;
  }

  positionOverlayWindow(window);
  window.showInactive();
}

function hideOverlay(): void {
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.hide();
  }
}

function setStatus(nextStatus: AppStatus): void {
  status = nextStatus;
  broadcast('app:status', nextStatus);

  // Keep the overlay hidden while pasting so it cannot steal keyboard focus.
  if (nextStatus.phase === 'pasting') {
    hideOverlay();
    return;
  }

  if (settings.showOverlay || nextStatus.phase !== 'idle') {
    void showOverlay();
  } else {
    hideOverlay();
  }
}

function prepareForPaste(): void {
  hideOverlay();

  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused()) {
    mainWindow.blur();
  }
}

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }

  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }

  mainWindow.show();
  mainWindow.focus();
}

function hideMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }

  mainWindow.hide();
}

function attachWindowDiagnostics(window: BrowserWindow, label: string): void {
  window.webContents.on('did-finish-load', () => {
    console.log(`[openwhisp] ${label} did-finish-load`);
  });

  window.webContents.on(
    'did-fail-load',
    (_event, errorCode, errorDescription, validatedURL) => {
      console.error(
        `[openwhisp] ${label} did-fail-load`,
        JSON.stringify({ errorCode, errorDescription, validatedURL }),
      );
    },
  );

  window.webContents.on('render-process-gone', (_event, details) => {
    console.error(`[openwhisp] ${label} render-process-gone`, JSON.stringify(details));
  });

  window.on('unresponsive', () => {
    console.error(`[openwhisp] ${label} unresponsive`);
  });
}

async function ensureHotkeyListener(): Promise<void> {
  const permissions = await getPermissionState(settings.triggerMode);
  const ready =
    isLinux() && usesElectronGlobalShortcut(settings.triggerMode)
      ? true
      : permissions.accessibility && permissions.inputMonitoring && permissions.postEvents;

  if (!ready) {
    return;
  }

  await registerHotkeyListener(
    settings,
    async (event) => {
      let targetFocus: Awaited<ReturnType<typeof getFocusInfo>> | undefined;

      if (event.type === 'down' || event.type === 'toggle') {
        targetFocus = await getFocusInfo().catch(() => undefined);
      }

      broadcast('hotkey:event', { ...event, targetFocus });
    },
    (message) => {
      setStatus({
        phase: 'error',
        title: 'Trigger key unavailable',
        detail: message,
      });
    },
  );
}

async function restartHotkeyListener(): Promise<void> {
  await waitForHotkeyListenerToStop();
  await ensureHotkeyListener();
}

async function createWindows(): Promise<void> {
  mainWindow = await createMainWindow();
  attachWindowDiagnostics(mainWindow, 'main');

  mainWindow.on('ready-to-show', () => {
    showMainWindow();
  });

  mainWindow.on('close', (event) => {
    if (isQuitting) {
      return;
    }

    if (!app.isPackaged) {
      shutdown();
      return;
    }

    event.preventDefault();
    mainWindow?.hide();
  });

  showMainWindow();
}

async function bootstrap(): Promise<void> {
  settings = await loadSettings();
  status = createIdleStatus(settings.triggerMode);
  await ensureStorage(settings);
  applyLaunchAtLogin(settings.launchAtLogin);

  registerIpcHandlers({
    getSettings: () => settings,
    setSettings: (nextSettings) => {
      settings = nextSettings;
    },
    getStatus: () => status,
    setStatus,
    getHelperReady: () => helperReady,
    getPlatform: () => getAppPlatform(),
    showMainWindow,
    hideMainWindow,
    prepareForPaste,
    ensureHotkeyListener,
    restartHotkeyListener,
  });

  await createWindows();
  await ensureOverlayWindow();
  if (settings.showOverlay) void showOverlay();
  createTray();

  helperReady = await ensureNativeHelper();

  await ensureHotkeyListener();
}

function getTrayIconPath(): string {
  const iconName = isLinux() ? 'trayLinux.png' : 'trayTemplate.png';
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'icons', iconName);
  }
  return path.join(projectRoot, 'build', 'icons', iconName);
}

function getTrayIconPath2x(): string {
  const iconName = isLinux() ? 'trayLinux@2x.png' : 'trayTemplate@2x.png';
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'icons', iconName);
  }
  return path.join(projectRoot, 'build', 'icons', iconName);
}

function createTray(): void {
  const icon = nativeImage.createFromPath(getTrayIconPath());
  const icon2x = nativeImage.createFromPath(getTrayIconPath2x());
  if (!icon2x.isEmpty()) {
    icon.addRepresentation({
      scaleFactor: 2,
      width: icon2x.getSize().width,
      height: icon2x.getSize().height,
      buffer: icon2x.toPNG(),
    });
  }
  if (isMac()) {
    icon.setTemplateImage(true);
  }
  tray = new Tray(icon);
  tray.setToolTip('Openwhisp');

  const contextMenu = Menu.buildFromTemplate([
    { label: 'Show Openwhisp', click: () => showMainWindow() },
    { type: 'separator' },
    { label: 'Quit', click: () => { isQuitting = true; app.quit(); } },
  ]);

  tray.setContextMenu(contextMenu);
  tray.on('click', () => showMainWindow());
}

app.whenReady().then(bootstrap);

app.on('web-contents-created', (_event, contents) => {
  contents.on('console-message', (_consoleEvent, level, message) => {
    console.log(`[openwhisp:renderer:${level}] ${message}`);
  });
});

app.on('activate', () => {
  showMainWindow();
});

app.on('will-quit', () => {
  shutdown();
});

app.on('before-quit', () => {
  shutdown();
});

process.on('SIGINT', () => {
  shutdown();
  app.quit();
});

process.on('SIGTERM', () => {
  shutdown();
  app.quit();
});

process.on('exit', () => {
  stopHotkeyListener();
});
