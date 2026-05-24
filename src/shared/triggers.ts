import type { AppPlatform, TriggerMode } from './types';

export interface TriggerOption {
  value: TriggerMode;
  label: string;
  description: string;
}

interface TriggerDefinition extends TriggerOption {
  platforms: AppPlatform[];
}

const TRIGGER_DEFINITIONS: TriggerDefinition[] = [
  {
    value: 'ctrl-shift-space',
    label: 'Ctrl+Shift+Space',
    description: 'Recommended. Works without special Linux permissions.',
    platforms: ['linux'],
  },
  {
    value: 'alt-space',
    label: 'Alt+Space',
    description: 'Laptop-friendly shortcut. Works without input-group access.',
    platforms: ['linux'],
  },
  {
    value: 'super-space',
    label: 'Super+Space',
    description: 'Uses the Windows/Super key. May conflict with desktop launchers.',
    platforms: ['linux'],
  },
  {
    value: 'right-alt-double',
    label: 'Double-tap right Alt',
    description: 'Requires input-group access (see Linux setup below).',
    platforms: ['linux'],
  },
  {
    value: 'right-alt-single',
    label: 'Single-tap right Alt',
    description: 'Requires input-group access (see Linux setup below).',
    platforms: ['linux'],
  },
  {
    value: 'right-cmd-double',
    label: 'Double-tap right Super',
    description: 'Requires input-group access (see Linux setup below).',
    platforms: ['linux'],
  },
  {
    value: 'right-cmd-single',
    label: 'Single-tap right Super',
    description: 'Requires input-group access (see Linux setup below).',
    platforms: ['linux'],
  },
  {
    value: 'fn',
    label: 'Function key',
    description: 'Hold Fn to talk; release to stop. Requires input-group access.',
    platforms: ['linux'],
  },
  {
    value: 'right-cmd-double',
    label: 'Double-tap right ⌘',
    description: 'Double-tap the right Command key to start, again to stop.',
    platforms: ['darwin'],
  },
  {
    value: 'right-cmd-single',
    label: 'Single-tap right ⌘',
    description: 'Single-tap the right Command key to toggle dictation.',
    platforms: ['darwin'],
  },
  {
    value: 'fn',
    label: 'Function (Globe) key',
    description: 'Hold the Fn / Globe key to talk; release to stop.',
    platforms: ['darwin'],
  },
];

const ALL_TRIGGER_MODES: TriggerMode[] = [
  'fn',
  'right-cmd-double',
  'right-cmd-single',
  'right-alt-double',
  'right-alt-single',
  'ctrl-shift-space',
  'alt-space',
  'super-space',
];

export function getDefaultTriggerMode(platform: AppPlatform): TriggerMode {
  return platform === 'linux' ? 'ctrl-shift-space' : 'right-cmd-double';
}

export function normalizeTriggerMode(
  mode: string | undefined,
  platform: AppPlatform,
): TriggerMode {
  if (mode && ALL_TRIGGER_MODES.includes(mode as TriggerMode)) {
    const available = getTriggerOptions(platform).some((option) => option.value === mode);
    if (available) {
      return mode as TriggerMode;
    }
  }

  return getDefaultTriggerMode(platform);
}

export function getTriggerOptions(platform: AppPlatform): TriggerOption[] {
  return TRIGGER_DEFINITIONS.filter((definition) => definition.platforms.includes(platform)).map(
    ({ value, label, description }) => ({ value, label, description }),
  );
}

export function usesElectronGlobalShortcut(triggerMode: TriggerMode): boolean {
  return triggerMode === 'ctrl-shift-space' || triggerMode === 'alt-space' || triggerMode === 'super-space';
}

export function getElectronAccelerator(triggerMode: TriggerMode): string | null {
  switch (triggerMode) {
    case 'ctrl-shift-space':
      return 'Control+Shift+Space';
    case 'alt-space':
      return 'Alt+Space';
    case 'super-space':
      return 'Super+Space';
    default:
      return null;
  }
}

export function requiresNativeInputAccess(triggerMode: TriggerMode): boolean {
  return !usesElectronGlobalShortcut(triggerMode);
}

export function areSystemPermissionsReady(
  permissions: {
    accessibility: boolean;
    inputMonitoring: boolean;
    postEvents: boolean;
  },
  platform: AppPlatform,
  triggerMode: TriggerMode,
): boolean {
  if (platform === 'linux' && usesElectronGlobalShortcut(triggerMode)) {
    return true;
  }

  return permissions.accessibility && permissions.inputMonitoring && permissions.postEvents;
}

function getTriggerKeyLabel(triggerMode: TriggerMode, platform: AppPlatform): string {
  if (triggerMode === 'ctrl-shift-space') {
    return 'Ctrl+Shift+Space';
  }
  if (triggerMode === 'alt-space') {
    return 'Alt+Space';
  }
  if (triggerMode === 'super-space') {
    return 'Super+Space';
  }
  if (triggerMode === 'fn') {
    return 'Fn';
  }
  if (triggerMode === 'right-alt-single' || triggerMode === 'right-alt-double') {
    return 'right Alt';
  }
  return platform === 'linux' ? 'right Super' : 'right ⌘';
}

export function getTriggerStopHint(triggerMode: TriggerMode, platform: AppPlatform): string {
  if (triggerMode === 'ctrl-shift-space') {
    return 'Press Ctrl+Shift+Space again to stop.';
  }
  if (triggerMode === 'fn') {
    return 'Release Fn to stop.';
  }

  const key = getTriggerKeyLabel(triggerMode, platform);
  if (triggerMode === 'right-cmd-single' || triggerMode === 'right-alt-single') {
    return `Tap ${key} again to stop.`;
  }

  return `Double-tap ${key} again to stop.`;
}

export function getTriggerBannerHeadline(triggerMode: TriggerMode, platform: AppPlatform): string {
  if (triggerMode === 'ctrl-shift-space') {
    return 'Press Ctrl+Shift+Space. Speak. Press again.';
  }
  if (triggerMode === 'fn') {
    return 'Hold Fn. Speak. Release.';
  }

  const key = getTriggerKeyLabel(triggerMode, platform);
  if (triggerMode === 'right-cmd-single' || triggerMode === 'right-alt-single') {
    return `Tap ${key}. Speak. Tap again.`;
  }

  return `Double-tap ${key}. Speak. Double-tap again.`;
}

export function getOverlayIdleHint(triggerMode: TriggerMode, platform: AppPlatform): string {
  if (triggerMode === 'ctrl-shift-space') {
    return 'Press Ctrl+Shift+Space to dictate';
  }
  if (triggerMode === 'fn') {
    return 'Hold Fn to dictate';
  }

  const key = getTriggerKeyLabel(triggerMode, platform);
  if (triggerMode === 'right-cmd-single' || triggerMode === 'right-alt-single') {
    return `Tap ${key} to dictate`;
  }

  return `Double-tap ${key} to dictate`;
}

export function getIdleStatusDetail(triggerMode: TriggerMode, platform: AppPlatform): string {
  return `${getTriggerBannerHeadline(triggerMode, platform).replace(/\.$/, '')}.`;
}
