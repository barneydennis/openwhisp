import { globalShortcut } from 'electron';

import type { AppSettings, HotkeyEvent, TriggerMode } from '../../shared/types';
import { getElectronAccelerator, usesElectronGlobalShortcut } from '../../shared/triggers';
import { isLinux } from '../platform';
import {
  isFnListenerRunning as isNativeListenerRunning,
  startFnListener as startNativeListener,
  stopFnListener as stopNativeListener,
  waitForFnListenerToStop as waitForNativeListenerToStop,
} from './helper';

const LINUX_CANCEL_ACCELERATOR = 'Escape';

let registeredToggleAccelerator: string | null = null;
let electronHotkeysRegistered = false;

function usesElectronHotkeys(triggerMode: TriggerMode): boolean {
  return isLinux() && usesElectronGlobalShortcut(triggerMode);
}

export function isHotkeyListenerRunning(): boolean {
  if (electronHotkeysRegistered) {
    return true;
  }
  return isNativeListenerRunning();
}

async function startHotkeyListener(
  triggerMode: TriggerMode,
  onEvent: (event: HotkeyEvent) => void,
  onError?: (message: string) => void,
): Promise<boolean> {
  if (usesElectronHotkeys(triggerMode)) {
    stopHotkeyListener();

    const toggleAccelerator = getElectronAccelerator(triggerMode);
    if (!toggleAccelerator) {
      onError?.('OpenWhisp could not resolve the Linux trigger shortcut.');
      return false;
    }

    try {
      const toggleRegistered = globalShortcut.register(toggleAccelerator, () => {
        onEvent({ type: 'toggle' });
      });

      const cancelRegistered = globalShortcut.register(LINUX_CANCEL_ACCELERATOR, () => {
        onEvent({ type: 'cancel' });
      });

      if (!toggleRegistered) {
        onError?.(
          `OpenWhisp could not register ${toggleAccelerator}. It may be used by another app — try a different trigger in Preferences.`,
        );
        return false;
      }

      registeredToggleAccelerator = toggleAccelerator;
      electronHotkeysRegistered = cancelRegistered;
      return true;
    } catch (error) {
      onError?.(
        error instanceof Error
          ? error.message
          : 'OpenWhisp could not register the Linux trigger shortcut.',
      );
      return false;
    }
  }

  return startNativeListener(triggerMode, onEvent, onError);
}

export async function ensureHotkeyListener(
  settings: AppSettings,
  onEvent: (event: HotkeyEvent) => void,
  onError?: (message: string) => void,
): Promise<void> {
  if (isHotkeyListenerRunning()) {
    return;
  }

  await startHotkeyListener(settings.triggerMode, onEvent, onError);
}

export async function restartHotkeyListener(
  settings: AppSettings,
  onEvent: (event: HotkeyEvent) => void,
  onError?: (message: string) => void,
): Promise<void> {
  await waitForHotkeyListenerToStop();
  await ensureHotkeyListener(settings, onEvent, onError);
}

export function stopHotkeyListener(): void {
  if (electronHotkeysRegistered) {
    if (registeredToggleAccelerator) {
      globalShortcut.unregister(registeredToggleAccelerator);
      registeredToggleAccelerator = null;
    }
    globalShortcut.unregister(LINUX_CANCEL_ACCELERATOR);
    electronHotkeysRegistered = false;
  }

  stopNativeListener();
}

export async function waitForHotkeyListenerToStop(): Promise<void> {
  if (electronHotkeysRegistered) {
    stopHotkeyListener();
    return;
  }

  await waitForNativeListenerToStop();
}

export function linuxHotkeysSatisfyInputMonitoring(triggerMode: TriggerMode): boolean {
  return usesElectronHotkeys(triggerMode);
}
