import { clipboard, ipcMain, shell } from 'electron';

import type {
  AppPlatform,
  AppSettings,
  AppStatus,
  AudioFeedbackKind,
  BootstrapState,
  DictationRequest,
  UpdateSettingsInput,
} from '../shared/types';
import { RECOMMENDED_TEXT_MODEL } from '../shared/recommendations';
import { usesElectronGlobalShortcut } from '../shared/triggers';
import { playFeedbackSound } from './system/audio';
import { createIdleStatus, processDictationAudio } from './pipeline/dictation';
import { readSessionHistory } from './data/history';
import { applyLaunchAtLogin } from './system/login-item';
import { readPipelineMetrics } from './data/metrics';
import { pullOllamaModel, listOllamaModels, isOllamaReachable, ensureOllamaRunning } from './integrations/ollama';
import { getFocusInfo } from './native/helper';
import { getPermissionState, fetchLinuxSetupState, requestMicrophoneAccess, requestSystemAccess } from './native/permissions';
import { isLinux } from './platform';
import { updateSettings as persistSettings, chooseStorageDirectory } from './settings/settings';
import { directoryHasEntries, ensureStorage } from './settings/storage';

interface IpcDependencies {
  getSettings: () => AppSettings;
  setSettings: (settings: AppSettings) => void;
  getStatus: () => AppStatus;
  setStatus: (status: AppStatus) => void;
  getHelperReady: () => boolean;
  getPlatform: () => AppPlatform;
  showMainWindow: () => void;
  hideMainWindow: () => void;
  prepareForPaste: () => void;
  ensureHotkeyListener: () => Promise<void>;
  restartHotkeyListener: () => Promise<void>;
}

function hotkeysReady(
  permissions: BootstrapState['permissions'],
  settings: AppSettings,
): boolean {
  if (isLinux() && usesElectronGlobalShortcut(settings.triggerMode)) {
    return true;
  }

  return permissions.accessibility && permissions.inputMonitoring && permissions.postEvents;
}

function resolveBootstrapStatus(settings: AppSettings, status: AppStatus): AppStatus {
  if (status.phase === 'idle' && status.title === 'Ready') {
    return createIdleStatus(settings.triggerMode);
  }

  return status;
}

export function registerIpcHandlers(dependencies: IpcDependencies): void {
  const buildBootstrapState = async (): Promise<BootstrapState> => {
    const settings = dependencies.getSettings();
    const storage = await ensureStorage(settings);
    const linuxSetup = await fetchLinuxSetupState();
    const permissions = await getPermissionState(settings.triggerMode, linuxSetup ?? null);
    if (hotkeysReady(permissions, settings)) {
      await dependencies.ensureHotkeyListener();
    }
    const ollamaReachable = await ensureOllamaRunning(settings.ollamaBaseUrl);
    const ollamaModels = ollamaReachable ? await listOllamaModels(settings.ollamaBaseUrl) : [];

    console.log('[openwhisp] bootstrap linuxSetup:', JSON.stringify(linuxSetup));

    return {
      settings,
      permissions,
      ollamaReachable,
      ollamaModels,
      recommendedModelInstalled: ollamaModels.some(
        (model) => model.name === settings.textModel || model.name === RECOMMENDED_TEXT_MODEL,
      ),
      speechModelReady: await directoryHasEntries(storage.models),
      helperReady: dependencies.getHelperReady(),
      platform: dependencies.getPlatform(),
      linuxSetup,
      status: resolveBootstrapStatus(settings, dependencies.getStatus()),
    };
  };

  ipcMain.handle('app:bootstrap', buildBootstrapState);

  ipcMain.handle('settings:update', async (_event, updates: UpdateSettingsInput) => {
    const previousSettings = dependencies.getSettings();
    const nextSettings = await persistSettings(previousSettings, updates);
    await ensureStorage(nextSettings);
    applyLaunchAtLogin(nextSettings.launchAtLogin);
    dependencies.setSettings(nextSettings);

    if (previousSettings.triggerMode !== nextSettings.triggerMode) {
      await dependencies.restartHotkeyListener();

      const currentStatus = dependencies.getStatus();
      if (currentStatus.phase === 'idle' && currentStatus.title === 'Ready') {
        dependencies.setStatus(createIdleStatus(nextSettings.triggerMode));
      }
    }

    return buildBootstrapState();
  });

  ipcMain.handle('settings:chooseStorage', async () => {
    const selected = await chooseStorageDirectory(dependencies.getSettings().storageDirectory);
    if (!selected) {
      return buildBootstrapState();
    }

    const nextSettings = await persistSettings(dependencies.getSettings(), {
      storageDirectory: selected,
    });

    await ensureStorage(nextSettings);
    dependencies.setSettings(nextSettings);
    return buildBootstrapState();
  });

  ipcMain.handle('permissions:requestMicrophone', async () => {
    await requestMicrophoneAccess(dependencies.getSettings().triggerMode);
    return buildBootstrapState();
  });

  ipcMain.handle('permissions:requestSystem', async () => {
    await requestSystemAccess(dependencies.getSettings().triggerMode);
    await dependencies.ensureHotkeyListener();
    return buildBootstrapState();
  });

  ipcMain.handle('models:prepareSpeech', async () => {
    const settings = dependencies.getSettings();
    dependencies.setStatus({
      phase: 'transcribing',
      title: 'Preparing speech model',
      detail: 'Downloading and warming the local Whisper model.',
    });

    const storage = await ensureStorage(settings);
    const { prepareTranscriber } = await import('./pipeline/transcription');
    await prepareTranscriber(settings, storage);

    dependencies.setStatus(createIdleStatus(settings.triggerMode));

    return buildBootstrapState();
  });

  ipcMain.handle('models:refreshOllama', buildBootstrapState);

  ipcMain.handle('models:pullRecommended', async () => {
    const settings = dependencies.getSettings();
    if (!(await isOllamaReachable(settings.ollamaBaseUrl))) {
      throw new Error(
        `Ollama is not running at ${settings.ollamaBaseUrl}. Start the Ollama app or run \`ollama serve\`, then try again.`,
      );
    }

    dependencies.setStatus({
      phase: 'rewriting',
      title: 'Downloading model',
      detail: `Pulling ${RECOMMENDED_TEXT_MODEL} from Ollama.`,
    });

    await pullOllamaModel(settings.ollamaBaseUrl, RECOMMENDED_TEXT_MODEL, (detail) => {
      dependencies.setStatus({
        phase: 'rewriting',
        title: 'Downloading model',
        detail,
      });
    });

    dependencies.setStatus(createIdleStatus(settings.triggerMode));

    return buildBootstrapState();
  });

  ipcMain.handle('dictation:captureTarget', async () => getFocusInfo());

  ipcMain.handle('dictation:processAudio', async (_event, request: DictationRequest) =>
    processDictationAudio({
      wavBase64: request.wavBase64,
      settings: dependencies.getSettings(),
      targetFocus: request.targetFocus,
      recordingMs: request.recordingMs,
      setStatus: dependencies.setStatus,
      prepareForPaste: dependencies.prepareForPaste,
    }),
  );

  ipcMain.on('dictation:status', (_event, status: AppStatus) => {
    dependencies.setStatus(status);
  });

  ipcMain.on('audio:playFeedback', (_event, kind: AudioFeedbackKind) => {
    if (!dependencies.getSettings().audioFeedback) {
      return;
    }
    playFeedbackSound(kind);
  });

  ipcMain.handle('system:showMainWindow', () => {
    dependencies.showMainWindow();
  });

  ipcMain.handle('system:hideMainWindow', () => {
    dependencies.hideMainWindow();
  });

  ipcMain.handle('system:openExternal', async (_event, targetUrl: string) => {
    await shell.openExternal(targetUrl);
  });

  ipcMain.handle('system:revealStorage', async () => {
    await shell.openPath(dependencies.getSettings().storageDirectory);
  });

  ipcMain.handle('system:copyText', (_event, text: string) => {
    clipboard.writeText(
      text
        .replace(/\u001b\[[0-9;]*~/g, '')
        .replace(/\r\n/g, '\n')
        .trim(),
    );
  });

  ipcMain.handle('metrics:list', async () => {
    const storage = await ensureStorage(dependencies.getSettings());
    return readPipelineMetrics(storage.logs);
  });

  ipcMain.handle('history:list', async () => {
    const storage = await ensureStorage(dependencies.getSettings());
    return readSessionHistory(storage.logs);
  });
}
