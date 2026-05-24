import { shell, systemPreferences } from 'electron';

import type { LinuxSetupState, PermissionsState, TriggerMode } from '../../shared/types';
import { getLinuxSetupState, getNativePermissionState, requestNativePermissions } from './helper';
import { isLinux, isMac } from '../platform';
import { linuxHotkeysSatisfyInputMonitoring } from './hotkeys';

const MAC_MICROPHONE_SETTINGS_URL =
  'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone';
const MAC_ACCESSIBILITY_SETTINGS_URL =
  'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility';
const MAC_INPUT_MONITORING_SETTINGS_URL =
  'x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent';

async function openSettingsPane(targetUrl: string): Promise<void> {
  try {
    await shell.openExternal(targetUrl);
  } catch {
    // Ignore settings URL failures and still return the current permission state.
  }
}

function normalizeMicrophoneStatus(
  microphone: string,
): PermissionsState['microphone'] {
  if (
    microphone === 'granted' ||
    microphone === 'denied' ||
    microphone === 'restricted' ||
    microphone === 'not-determined'
  ) {
    return microphone;
  }
  return 'unknown';
}

function getMicrophoneStatus(): PermissionsState['microphone'] {
  if (isLinux() || typeof systemPreferences.getMediaAccessStatus !== 'function') {
    // Linux defers microphone permission to Chromium's getUserMedia prompt in the renderer.
    return 'unknown';
  }

  return normalizeMicrophoneStatus(systemPreferences.getMediaAccessStatus('microphone'));
}

export async function getPermissionState(
  triggerMode?: TriggerMode,
  linuxSetup?: LinuxSetupState | null,
): Promise<PermissionsState> {
  const nativePermissions = await getNativePermissionState();
  const microphone = getMicrophoneStatus();

  let inputMonitoring = nativePermissions.inputMonitoring;
  if (isLinux() && triggerMode && linuxHotkeysSatisfyInputMonitoring(triggerMode)) {
    inputMonitoring = true;
  }

  let postEvents = nativePermissions.postEvents;
  let setup = linuxSetup;
  if (isLinux()) {
    if (setup === undefined) {
      setup = await getLinuxSetupState();
    }
    if (setup) {
      postEvents = setup.pasteTool !== 'none';
    }
  }

  console.log(
    '[openwhisp] permissions:',
    JSON.stringify({
      microphone,
      postEvents,
      pasteTool: setup?.pasteTool,
      native: nativePermissions,
    }),
  );

  return {
    microphone: normalizeMicrophoneStatus(microphone),
    accessibility: nativePermissions.accessibility,
    inputMonitoring,
    postEvents,
  };
}

export async function fetchLinuxSetupState(): Promise<LinuxSetupState | undefined> {
  if (!isLinux()) {
    return undefined;
  }

  const setup = await getLinuxSetupState();
  return setup ?? undefined;
}

async function waitForMicrophoneAccess(attempts = 5, triggerMode?: TriggerMode): Promise<PermissionsState> {
  for (let i = 0; i < attempts; i++) {
    const state = await getPermissionState(triggerMode);
    if (state.microphone === 'granted') return state;
    await new Promise((r) => setTimeout(r, 500));
  }
  return getPermissionState(triggerMode);
}

export async function requestMicrophoneAccess(triggerMode?: TriggerMode): Promise<PermissionsState> {
  if (isLinux()) {
    return getPermissionState(triggerMode);
  }

  let granted = false;

  try {
    if (typeof systemPreferences.askForMediaAccess === 'function') {
      granted = await systemPreferences.askForMediaAccess('microphone');
    }
  } catch {
    // Electron throws when the permission cannot be requested from the current context.
  }

  if (granted) {
    return waitForMicrophoneAccess(5, triggerMode);
  }

  const nextState = await getPermissionState(triggerMode);
  if (nextState.microphone !== 'granted') {
    if (isMac()) {
      await openSettingsPane(MAC_MICROPHONE_SETTINGS_URL);
    }
    return waitForMicrophoneAccess(5, triggerMode);
  }

  return nextState;
}

async function waitForSystemAccess(attempts = 10, triggerMode?: TriggerMode): Promise<PermissionsState> {
  for (let i = 0; i < attempts; i++) {
    const state = await getPermissionState(triggerMode);
    if (state.accessibility && state.inputMonitoring && state.postEvents) return state;
    await new Promise((r) => setTimeout(r, 1000));
  }
  return getPermissionState(triggerMode);
}

export async function requestSystemAccess(triggerMode?: TriggerMode): Promise<PermissionsState> {
  await requestNativePermissions();
  const nextState = await getPermissionState(triggerMode);

  if (isMac()) {
    if (!nextState.accessibility || !nextState.postEvents) {
      await openSettingsPane(MAC_ACCESSIBILITY_SETTINGS_URL);
    } else if (!nextState.inputMonitoring) {
      await openSettingsPane(MAC_INPUT_MONITORING_SETTINGS_URL);
    }
  }

  return waitForSystemAccess(10, triggerMode);
}
