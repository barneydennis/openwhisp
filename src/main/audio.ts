import { spawn } from 'node:child_process';

import type { AudioFeedbackKind } from '../shared/types';

const SYSTEM_SOUNDS_DIRECTORY = '/System/Library/Sounds';

const FEEDBACK_SOUND_FILES: Record<AudioFeedbackKind, string> = {
  start: `${SYSTEM_SOUNDS_DIRECTORY}/Tink.aiff`,
  stop: `${SYSTEM_SOUNDS_DIRECTORY}/Pop.aiff`,
};

export function playFeedbackSound(kind: AudioFeedbackKind): void {
  if (process.platform !== 'darwin') {
    return;
  }

  const soundPath = FEEDBACK_SOUND_FILES[kind];
  try {
    const child = spawn('/usr/bin/afplay', [soundPath], {
      stdio: 'ignore',
      detached: true,
    });
    child.on('error', () => undefined);
    child.unref();
  } catch {
    // Audio feedback is best-effort; do not surface failures.
  }
}
