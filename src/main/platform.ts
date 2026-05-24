import {
  getDefaultTriggerMode,
  getIdleStatusDetail as getTriggerIdleStatusDetail,
} from '../shared/triggers';
import type { TriggerMode } from '../shared/types';

export type AppPlatform = 'darwin' | 'linux' | 'win32';

export function getAppPlatform(): AppPlatform {
  const platform = process.platform;
  if (platform === 'darwin' || platform === 'linux' || platform === 'win32') {
    return platform;
  }
  return 'linux';
}

export function isMac(): boolean {
  return process.platform === 'darwin';
}

export function isLinux(): boolean {
  return process.platform === 'linux';
}

export { getDefaultTriggerMode };

export function getIdleStatusDetail(triggerMode: TriggerMode): string {
  const platform = getAppPlatform();
  return getTriggerIdleStatusDetail(triggerMode, platform);
}
