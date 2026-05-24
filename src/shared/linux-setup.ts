import type { LinuxSetupState, PermissionsState } from './types';
import { usesElectronGlobalShortcut } from './triggers';
import type { TriggerMode } from './types';

export function buildLinuxSetupState(raw: LinuxSetupState): LinuxSetupState {
  return raw;
}

export function getLinuxPermissionLabels(
  permissions: PermissionsState,
  setup: LinuxSetupState,
  triggerMode: TriggerMode,
): {
  inputMonitoring: string;
  postEvents: string;
  accessibility: string;
} {
  const pasteReady = setup.pasteTool !== 'none';

  if (usesElectronGlobalShortcut(triggerMode)) {
    return {
      inputMonitoring: 'Granted (keyboard shortcut)',
      postEvents: pasteReady
        ? `Granted (${setup.pasteTool})`
        : setup.sessionType === 'wayland'
          ? 'Install wtype for auto-paste'
          : 'Install xdotool for auto-paste',
      accessibility: permissions.accessibility
        ? 'Granted'
        : 'Optional — helps detect text fields',
    };
  }

  return {
    inputMonitoring: setup.inputDeviceAccess
      ? 'Granted'
      : setup.inputGroupMember
        ? 'Log out and back in'
        : 'Add your user to the input group',
    postEvents: pasteReady
      ? `Granted (${setup.pasteTool})`
      : setup.sessionType === 'wayland'
        ? 'Install wtype for auto-paste'
        : 'Install xdotool for auto-paste',
    accessibility: permissions.accessibility ? 'Granted' : 'Enable in system settings',
  };
}
