import { spawn } from 'node:child_process';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import type { AudioFeedbackKind } from '../../shared/types';
import { isLinux, isMac } from '../platform';

const execFileAsync = promisify(execFile);

const MAC_SYSTEM_SOUNDS_DIRECTORY = '/System/Library/Sounds';

const MAC_FEEDBACK_SOUND_FILES: Record<AudioFeedbackKind, string> = {
  start: `${MAC_SYSTEM_SOUNDS_DIRECTORY}/Tink.aiff`,
  stop: `${MAC_SYSTEM_SOUNDS_DIRECTORY}/Pop.aiff`,
};

const LINUX_FEEDBACK_SOUND_FILES: Record<AudioFeedbackKind, string[]> = {
  start: [
    '/usr/share/sounds/freedesktop/stereo/message-new-instant.oga',
    '/usr/share/sounds/freedesktop/stereo/bell.oga',
    '/usr/share/sounds/oxygen/stereo/message.ogg',
  ],
  stop: [
    '/usr/share/sounds/freedesktop/stereo/complete.oga',
    '/usr/share/sounds/freedesktop/stereo/dialog-information.oga',
    '/usr/share/sounds/oxygen/stereo/phone-hang-up.ogg',
  ],
};

function spawnDetached(command: string, args: string[]): void {
  try {
    const child = spawn(command, args, {
      stdio: 'ignore',
      detached: true,
    });
    child.on('error', () => undefined);
    child.unref();
  } catch {
    // Audio feedback is best-effort; do not surface failures.
  }
}

async function playLinuxFeedback(kind: AudioFeedbackKind): Promise<void> {
  const candidates = LINUX_FEEDBACK_SOUND_FILES[kind];

  for (const soundPath of candidates) {
    if (await playLinuxSoundFile(soundPath)) {
      return;
    }
  }

  spawnDetached('canberra-gtk-play', ['-i', kind === 'start' ? 'message-new-instant' : 'complete']);
}

async function playLinuxSoundFile(soundPath: string): Promise<boolean> {
  for (const [command, args] of [
    ['paplay', [soundPath]],
    ['pw-play', [soundPath]],
    ['aplay', [soundPath]],
  ] as const) {
    try {
      await execFileAsync(command, args);
      return true;
    } catch {
      // Try the next player.
    }
  }
  return false;
}

export function playFeedbackSound(kind: AudioFeedbackKind): void {
  if (isMac()) {
    const soundPath = MAC_FEEDBACK_SOUND_FILES[kind];
    spawnDetached('/usr/bin/afplay', [soundPath]);
    return;
  }

  if (isLinux()) {
    void playLinuxFeedback(kind);
  }
}
