import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { HugeiconsIcon } from '@hugeicons/react';
import {
  Analytics01Icon,
  Clock01Icon,
  CubeIcon,
  Home01Icon,
  PaintBrush01Icon,
  Settings01Icon,
} from '@hugeicons/core-free-icons';

import { AudioRecorder } from './audio-recorder';
import logoUrl from './logo.png';
import type {
  AppPlatform,
  AppStatus,
  BootstrapState,
  EnhancementLevel,
  FocusInfo,
  PermissionsState,
  PipelineMetrics,
  PipelineOutcome,
  SessionHistoryRecord,
  StyleMode,
  TriggerMode,
} from '../shared/types';
import { RECOMMENDED_TEXT_MODEL, RECOMMENDED_WHISPER_LABEL } from '../shared/recommendations';
import {
  areSystemPermissionsReady,
  getIdleStatusDetail,
  getOverlayIdleHint,
  getTriggerBannerHeadline,
  getTriggerOptions,
  getTriggerStopHint,
  requiresNativeInputAccess,
  usesElectronGlobalShortcut,
  type TriggerOption,
} from '../shared/triggers';
import { getLinuxPermissionLabels } from '../shared/linux-setup';

const OVERLAY_VIEW = window.location.hash === '#overlay';

type Page = 'home' | 'style' | 'models' | 'metrics' | 'history' | 'preferences';

interface LevelOption {
  value: EnhancementLevel;
  label: string;
  caption: string;
  detail: string;
  intensity: number;
}

interface StyleOption {
  value: StyleMode;
  label: string;
  description: string;
  levels: Record<EnhancementLevel, { example: string }>;
}

function getPlatformDeviceLabel(platform: AppPlatform): string {
  if (platform === 'darwin') return 'Mac';
  if (platform === 'win32') return 'PC';
  return 'machine';
}

function RefreshButton({
  busy,
  onClick,
  label = 'Refresh',
  disabled = false,
}: {
  busy: boolean;
  onClick: () => void | Promise<void>;
  label?: string;
  disabled?: boolean;
}) {
  return (
    <button
      className={`btn btn-link refresh-btn${busy ? ' refresh-btn-busy' : ''}`}
      type="button"
      onClick={() => void onClick()}
      disabled={busy || disabled}
      aria-busy={busy}
    >
      {busy ? 'Refreshing…' : label}
    </button>
  );
}

function isPasteReady(bootstrap: BootstrapState): boolean {
  if (bootstrap.platform === 'linux' && bootstrap.linuxSetup) {
    return bootstrap.linuxSetup.pasteTool !== 'none';
  }

  return bootstrap.permissions.postEvents;
}

function CopyCommandButton({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) {
      return;
    }

    const timeout = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timeout);
  }, [copied]);

  const handleCopy = async () => {
    try {
      await window.openWhisp.copyText(text);
      setCopied(true);
    } catch {
      try {
        await navigator.clipboard.writeText(text);
        setCopied(true);
      } catch {
        setCopied(false);
      }
    }
  };

  return (
    <button
      className={`btn btn-sm btn-secondary copy-command-btn${copied ? ' copy-command-btn-copied' : ''}`}
      type="button"
      onClick={() => void handleCopy()}
      aria-live="polite"
    >
      {copied ? (
        <>
          <CheckIcon size={12} />
          Copied!
        </>
      ) : (
        label
      )}
    </button>
  );
}

function isInputMonitoringReady(bootstrap: BootstrapState): boolean {
  if (bootstrap.platform === 'linux') {
    if (usesElectronGlobalShortcut(bootstrap.settings.triggerMode)) {
      return true;
    }
    return bootstrap.linuxSetup?.inputDeviceAccess ?? bootstrap.permissions.inputMonitoring;
  }

  return bootstrap.permissions.inputMonitoring;
}

function PermItem({
  name,
  ok,
  label,
  action,
  children,
}: {
  name: string;
  ok: boolean;
  label: string;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="perm-item">
      <div className="perm-row">
        <span className="perm-name">{name}</span>
        <span className={`perm-status${ok ? ' perm-ok' : ' perm-missing'}`}>{label}</span>
        {action}
      </div>
      {!ok && children ? <div className="perm-help">{children}</div> : null}
    </div>
  );
}

function LinuxPasteHelpContent({
  setup,
}: {
  setup: NonNullable<BootstrapState['linuxSetup']>;
}) {
  const steps = setup.installPasteSteps?.length ? setup.installPasteSteps : [setup.installPasteCommand];

  return (
    <div className="linux-setup-step">
      {setup.pasteIssue ? <p>{setup.pasteIssue}</p> : null}
      <p>
        Run {steps.length > 1 ? 'these commands one at a time' : 'this command'} in your terminal,
        then click Refresh.
      </p>
      {steps.map((command, index) => (
        <div className="linux-setup-command-row" key={command}>
          {steps.length > 1 ? <span className="linux-setup-step-label">Step {index + 1}</span> : null}
          <code className="linux-setup-command">{command}</code>
          <CopyCommandButton
            label={steps.length > 1 ? `Copy step ${index + 1}` : 'Copy install command'}
            text={command}
          />
        </div>
      ))}
      <p className="linux-setup-tip">
        In Konsole or Kitty, paste with <kbd>Ctrl+Shift+V</kbd> if regular paste adds strange{' '}
        <code>^[[200~</code> characters.
      </p>
    </div>
  );
}

function LinuxInputMonitoringHelpContent({
  setup,
}: {
  setup: NonNullable<BootstrapState['linuxSetup']>;
}) {
  if (setup.inputGroupMember && !setup.inputDeviceAccess) {
    return (
      <div className="linux-setup-step">
        <p>
          Your account is in the <code>input</code> group, but this login session has not picked up
          the change yet. Log out and back in (or reboot), then click Refresh.
        </p>
      </div>
    );
  }

  return (
    <div className="linux-setup-step">
      <p>
        Super, Alt, and Fn triggers need read access to <code>/dev/input</code>. Add your user to
        the input group, then log out and back in:
      </p>
      <code className="linux-setup-command">{setup.inputGroupCommand}</code>
      <CopyCommandButton label="Copy input-group command" text={setup.inputGroupCommand} />
    </div>
  );
}

function LinuxAccessibilityHelpContent({
  onAction,
}: {
  onAction: (l: string, a: () => Promise<BootstrapState>) => Promise<void>;
}) {
  return (
    <div className="linux-setup-step">
      <p>Optional — helps OpenWhisp detect focused text fields in other apps.</p>
      <button
        className="btn btn-sm btn-secondary"
        type="button"
        onClick={() => void onAction('system', () => window.openWhisp.requestSystemAccess())}
      >
        Open accessibility settings
      </button>
    </div>
  );
}

function PermissionsGrid({
  bootstrap,
  busyAction,
  onAction,
}: {
  bootstrap: BootstrapState;
  busyAction: string | null;
  onAction: (l: string, a: () => Promise<BootstrapState>) => Promise<void>;
}) {
  const p = bootstrap.permissions;
  const setup = bootstrap.linuxSetup;
  const micOk = isMicrophoneReady(p, bootstrap.platform);
  const pasteOk = isPasteReady(bootstrap);
  const inputMonitoringOk = isInputMonitoringReady(bootstrap);
  const accessibilityOk = p.accessibility;
  const linuxLabels =
    bootstrap.platform === 'linux' && setup
      ? getLinuxPermissionLabels(p, setup, bootstrap.settings.triggerMode)
      : null;
  const showInputMonitoringHelp =
    bootstrap.platform === 'linux' &&
    setup &&
    requiresNativeInputAccess(bootstrap.settings.triggerMode) &&
    !setup.inputDeviceAccess;
  const showPasteHelp = bootstrap.platform === 'linux' && setup && !pasteOk;

  return (
    <div className="perm-grid">
      <PermItem
        name="Microphone"
        ok={micOk}
        label={getMicrophoneStatusLabel(p, bootstrap.platform)}
        action={
          !micOk ? (
            <button
              className="btn btn-sm btn-primary"
              onClick={() => void onAction('mic', () => window.openWhisp.requestMicrophoneAccess())}
            >
              Allow
            </button>
          ) : undefined
        }
      >
        {bootstrap.platform === 'linux' ? (
          <p className="perm-help-text">OpenWhisp will prompt you the first time you dictate.</p>
        ) : (
          <p className="perm-help-text">Allow microphone access in System Settings, then click Refresh.</p>
        )}
      </PermItem>

      <PermItem
        name="Accessibility"
        ok={accessibilityOk}
        label={linuxLabels ? linuxLabels.accessibility : accessibilityOk ? 'Granted' : 'Not granted'}
      >
        {bootstrap.platform === 'linux' ? (
          <LinuxAccessibilityHelpContent onAction={onAction} />
        ) : (
          <p className="perm-help-text">
            Enable OpenWhisp under System Settings → Privacy &amp; Security → Accessibility, then click
            Refresh.
          </p>
        )}
      </PermItem>

      <PermItem
        name="Input Monitoring"
        ok={inputMonitoringOk}
        label={
          linuxLabels ? linuxLabels.inputMonitoring : inputMonitoringOk ? 'Granted' : 'Not granted'
        }
      >
        {showInputMonitoringHelp && setup ? (
          <LinuxInputMonitoringHelpContent setup={setup} />
        ) : (
          <p className="perm-help-text">
            Enable OpenWhisp under System Settings → Privacy &amp; Security → Input Monitoring, then click
            Refresh.
          </p>
        )}
      </PermItem>

      <PermItem
        name="Paste Events"
        ok={pasteOk}
        label={linuxLabels ? linuxLabels.postEvents : pasteOk ? 'Granted' : 'Not granted'}
      >
        {showPasteHelp && setup ? (
          <LinuxPasteHelpContent setup={setup} />
        ) : (
          <p className="perm-help-text">
            Enable OpenWhisp under System Settings → Privacy &amp; Security → Automation, then click
            Refresh.
          </p>
        )}
      </PermItem>

      {bootstrap.platform === 'darwin' && (
        <button
          className="btn btn-link btn-muted perm-settings-link"
          type="button"
          onClick={() => void window.openWhisp.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy')}
        >
          Manage in System Settings
        </button>
      )}
      {!areSystemPermissionsReady(p, bootstrap.platform, bootstrap.settings.triggerMode) &&
        bootstrap.platform === 'darwin' && (
          <button
            className="btn btn-sm btn-secondary perm-settings-link"
            type="button"
            disabled={busyAction === 'system'}
            onClick={() => void onAction('system', () => window.openWhisp.requestSystemAccess())}
          >
            {busyAction === 'system' ? 'Opening...' : 'Grant Permissions'}
          </button>
        )}
    </div>
  );
}

function isMicrophoneReady(permissions: PermissionsState, platform: AppPlatform): boolean {
  if (permissions.microphone === 'granted') {
    return true;
  }

  // Linux has no OS-level mic API; Chromium prompts when recording starts.
  return platform === 'linux' && permissions.microphone === 'unknown';
}

function getMicrophoneStatusLabel(permissions: PermissionsState, platform: AppPlatform): string {
  if (permissions.microphone === 'granted') {
    return 'Granted';
  }
  if (platform === 'linux' && permissions.microphone === 'unknown') {
    return 'Prompt on first use';
  }
  return 'Not granted';
}

const LEVEL_OPTIONS: LevelOption[] = [
  { value: 'none', label: 'No filter', caption: 'Minimal touch — fix typos only.', detail: 'Corrects spelling and punctuation. Your exact words, cleaned up.', intensity: 1 },
  { value: 'soft', label: 'Soft', caption: 'Light grammar and clarity polish.', detail: 'Fixes filler words and grammar while keeping your natural voice.', intensity: 2 },
  { value: 'medium', label: 'Medium', caption: 'Rewrite for natural, clear prose.', detail: 'Restructures awkward phrasing into clean, readable text.', intensity: 3 },
  { value: 'high', label: 'High', caption: 'Professional polish and expansion.', detail: 'Turns rough dictation into polished, professional writing.', intensity: 4 },
];

const STYLE_OPTIONS: StyleOption[] = [
  {
    value: 'conversation',
    label: 'Conversation',
    description: 'Natural conversation style. Perfect for messages, notes, and everyday writing.',
    levels: {
      none: { example: 'I went to the store and bought some stuff for the project.' },
      soft: { example: 'I went to the store and picked up some things for the project.' },
      medium: { example: 'I stopped by the store and picked up supplies for the project.' },
      high: { example: 'I visited the store to procure the necessary supplies for our project.' },
    },
  },
  {
    value: 'vibe-coding',
    label: 'Vibe Coding',
    description: 'Developer mode. Translates your speech into proper software engineering language.',
    levels: {
      none: { example: 'We need to refactor the auth thing because it\'s hitting the database too much.' },
      soft: { example: 'We need to refactor the auth module because it\'s making too many database calls.' },
      medium: { example: 'We need to refactor the authentication service to reduce excessive database queries.' },
      high: { example: 'The authentication service requires refactoring to optimize query patterns and eliminate redundant database round-trips.' },
    },
  },
];

const GRID_COLS = 7;
const GRID_ROWS = 3;
const GRID_TOTAL = GRID_COLS * GRID_ROWS;

function formatBytes(size: number): string {
  if (size <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let current = size;
  let unitIndex = 0;
  while (current >= 1024 && unitIndex < units.length - 1) {
    current /= 1024;
    unitIndex += 1;
  }
  return `${current.toFixed(current >= 10 || unitIndex === 0 ? 0 : 1)} ${units[unitIndex]}`;
}

function CheckIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

/* ────────────────────────────────────────────────
   App
   ──────────────────────────────────────────────── */

export function App() {
  const [bootstrap, setBootstrap] = useState<BootstrapState | null>(null);
  const [status, setStatus] = useState<AppStatus>({
    phase: 'idle',
    title: 'Ready',
    detail: 'Double-tap right ⌘ to start, again to stop.',
  });
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [audioLevel, setAudioLevel] = useState(0);
  const recorderRef = useRef<AudioRecorder | null>(null);
  const recordingRef = useRef(false);
  const processingRef = useRef(false);
  const bootstrapRef = useRef<BootstrapState | null>(null);
  const targetFocusRef = useRef<FocusInfo | null>(null);

  useEffect(() => { bootstrapRef.current = bootstrap; }, [bootstrap]);

  useEffect(() => {
    let mounted = true;
    const load = async () => {
      const next = await window.openWhisp.bootstrap();
      if (!mounted) return;
      setBootstrap(next);
      setStatus(next.status);
    };
    void load();
    const stopStatus = window.openWhisp.onStatus((s) => { if (mounted) setStatus(s); });
    const stopHotkey = OVERLAY_VIEW
      ? window.openWhisp.onHotkey((e) => {
          if (e.type === 'down') void handleHotkeyDown(e.targetFocus);
          if (e.type === 'up') void handleHotkeyUp();
          if (e.type === 'toggle') {
            if (recordingRef.current) {
              void handleHotkeyUp();
            } else {
              void handleHotkeyDown(e.targetFocus);
            }
          }
          if (e.type === 'cancel') {
            void handleHotkeyCancel();
          }
        })
      : () => undefined;
    return () => { mounted = false; stopStatus(); stopHotkey(); };
  }, []);

  useEffect(() => {
    if (OVERLAY_VIEW) {
      const recorder = new AudioRecorder();
      recorder.onLevel = (level) => setAudioLevel(level);
      recorderRef.current = recorder;
    }
  }, []);

  useEffect(() => {
    if (status.phase !== 'listening') setAudioLevel(0);
  }, [status.phase]);

  const refreshBootstrap = async () => {
    const next = await window.openWhisp.bootstrap();
    bootstrapRef.current = next;
    setBootstrap(next);
    setStatus(next.status);
    return next;
  };

  const pushStatus = (s: AppStatus) => { setStatus(s); window.openWhisp.pushStatus(s); };

  const runAction = async (label: string, action: () => Promise<BootstrapState>) => {
    try {
      setBusyAction(label);
      const next = await action();
      bootstrapRef.current = next;
      setBootstrap(next);
      setStatus(next.status);
    } catch (error) {
      pushStatus({
        phase: 'error',
        title: 'Action failed',
        detail: error instanceof Error ? error.message : 'Could not complete this action.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleHotkeyDown = async (capturedFocus?: FocusInfo) => {
    const current = await refreshBootstrap();
    const modelInstalled = current.ollamaModels.some((m) => m.name === current.settings.textModel);
    if (recordingRef.current || processingRef.current) return;

    if (!isMicrophoneReady(current.permissions, current.platform)) {
      pushStatus({ phase: 'error', title: 'Microphone needed', detail: 'Grant microphone access in setup.' });
      await window.openWhisp.showMainWindow();
      return;
    }
    if (!areSystemPermissionsReady(current.permissions, current.platform, current.settings.triggerMode)) {
      pushStatus({ phase: 'error', title: 'System access needed', detail: 'Enable permissions in setup.' });
      await window.openWhisp.showMainWindow();
      return;
    }
    if (!current.speechModelReady) {
      pushStatus({ phase: 'error', title: 'Speech model unavailable', detail: 'Download the speech model first.' });
      await window.openWhisp.showMainWindow();
      return;
    }
    if (!current.ollamaReachable || !modelInstalled) {
      pushStatus({ phase: 'error', title: 'Text model unavailable', detail: 'Start Ollama and install the rewrite model.' });
      await window.openWhisp.showMainWindow();
      return;
    }

    try {
      targetFocusRef.current =
        capturedFocus ?? (await window.openWhisp.captureFocusTarget());
      recordingRef.current = true;
      await recorderRef.current?.start(current.settings.microphoneDeviceId);
      if (current.settings.audioFeedback) {
        window.openWhisp.playFeedback('start');
      }
      const micName = current.settings.microphoneDeviceLabel || 'system default';
      const triggerHint = getTriggerStopHint(current.settings.triggerMode, current.platform);
      pushStatus({
        phase: 'listening',
        title: 'Listening',
        detail: `${triggerHint} (${micName})`,
      });
    } catch (error) {
      recordingRef.current = false;
      pushStatus({ phase: 'error', title: 'Microphone error', detail: error instanceof Error ? error.message : 'Microphone could not start.' });
    }
  };

  const handleHotkeyUp = async () => {
    if (!recordingRef.current || processingRef.current) return;
    recordingRef.current = false;
    processingRef.current = true;
    try {
      const stopped = await recorderRef.current?.stop();
      if (!stopped) throw new Error('No recording was captured.');
      if (bootstrapRef.current?.settings.audioFeedback) {
        window.openWhisp.playFeedback('stop');
      }
      const result = await window.openWhisp.processAudio({
        wavBase64: stopped.wavBase64,
        recordingMs: stopped.durationMs,
        targetFocus: targetFocusRef.current ?? undefined,
      });
      pushStatus({
        phase: 'done',
        title: result.pasted ? 'Pasted' : 'Copied',
        detail: result.pasted ? 'Refined text pasted into the active app.' : 'Refined text is on the clipboard.',
        preview: result.finalText,
        rawText: result.rawText,
      });
    } catch (error) {
      pushStatus({ phase: 'error', title: 'Dictation failed', detail: error instanceof Error ? error.message : 'Could not finish dictation.' });
    } finally {
      targetFocusRef.current = null;
      processingRef.current = false;
    }
  };

  const handleHotkeyCancel = async () => {
    if (!recordingRef.current || processingRef.current) return;
    recordingRef.current = false;
    try {
      await recorderRef.current?.cancel();
    } catch {
      // ignore cancellation errors
    }
    if (bootstrapRef.current?.settings.audioFeedback) {
      window.openWhisp.playFeedback('stop');
    }
    targetFocusRef.current = null;
    pushStatus({
      phase: 'idle',
      title: 'Cancelled',
      detail: 'Dictation cancelled — nothing was transcribed.',
    });
  };

  if (OVERLAY_VIEW) {
    return (
      <OverlayBar
        status={status}
        audioLevel={audioLevel}
        triggerMode={bootstrap?.settings.triggerMode ?? 'right-cmd-double'}
        platform={bootstrap?.platform ?? 'darwin'}
      />
    );
  }
  if (!bootstrap) {
    return <main className="app-shell loading-shell"><div className="loading-spinner" /><span className="loading-text">Loading Openwhisp</span></main>;
  }
  if (!bootstrap.settings.setupComplete) {
    return <SetupWizard bootstrap={bootstrap} busyAction={busyAction} onAction={runAction} onRefresh={refreshBootstrap} onComplete={() => void runAction('setup', () => window.openWhisp.updateSettings({ setupComplete: true }))} />;
  }

  return <MainView bootstrap={bootstrap} status={status} busyAction={busyAction} onAction={runAction} />;
}

/* ────────────────────────────────────────────────
   Setup Wizard (unchanged structure)
   ──────────────────────────────────────────────── */

function SetupWizard({ bootstrap, busyAction, onAction, onRefresh, onComplete }: {
  bootstrap: BootstrapState; busyAction: string | null;
  onAction: (l: string, a: () => Promise<BootstrapState>) => Promise<void>;
  onRefresh: () => Promise<BootstrapState>; onComplete: () => void;
}) {
  const steps = ['welcome', 'ollama', 'models', 'permissions', 'ready'] as const;
  type Step = (typeof steps)[number];
  const [step, setStep] = useState<Step>('welcome');
  const idx = steps.indexOf(step);
  const next = () => { if (idx + 1 < steps.length) setStep(steps[idx + 1]); };
  const back = () => { if (idx > 0) setStep(steps[idx - 1]); };

  return (
    <main className="setup-shell">
      <div className="drag-region" />
      <div className="setup-progress">
        {steps.map((s, i) => (
          <div key={s} className={`setup-dot${i <= idx ? ' setup-dot-active' : ''}${i === idx ? ' setup-dot-current' : ''}`} />
        ))}
      </div>
      <div className="setup-body" key={step}>
        {step === 'welcome' && (
          <div className="setup-step setup-step-center">
            <div className="fn-key fn-key-wide"><span>⌘ ⌘</span></div>
            <h1 className="setup-title serif">Welcome to Openwhisp</h1>
            <p className="setup-desc">Local dictation powered by Whisper and Ollama. Your voice stays on your machine.</p>
            <div className="setup-nav"><div /><button className="btn btn-primary" onClick={next}>Get Started</button></div>
          </div>
        )}
        {step === 'ollama' && <OllamaStep bootstrap={bootstrap} onRefresh={onRefresh} onNext={next} onBack={back} />}
        {step === 'models' && <ModelsStep bootstrap={bootstrap} busyAction={busyAction} onAction={onAction} onNext={next} onBack={back} />}
        {step === 'permissions' && <PermissionsStep bootstrap={bootstrap} busyAction={busyAction} onAction={onAction} onNext={next} onBack={back} />}
        {step === 'ready' && (
          <div className="setup-step setup-step-center">
            <div className="ready-icon"><CheckIcon size={32} /></div>
            <h1 className="setup-title serif">You're All Set</h1>
            <p className="setup-desc">{getTriggerBannerHeadline(bootstrap.settings.triggerMode, bootstrap.platform)} Openwhisp handles the rest.</p>
            <div className="setup-nav"><button className="btn btn-ghost" onClick={back}>Back</button><button className="btn btn-primary" onClick={onComplete}>Start Dictating</button></div>
          </div>
        )}
      </div>
    </main>
  );
}

function OllamaStep({ bootstrap, onRefresh, onNext, onBack }: { bootstrap: BootstrapState; onRefresh: () => Promise<BootstrapState>; onNext: () => void; onBack: () => void }) {
  const [checking, setChecking] = useState(false);
  const retry = async () => { setChecking(true); await onRefresh(); setChecking(false); };
  return (
    <div className="setup-step">
      <h1 className="setup-title serif">Connect to Ollama</h1>
      <p className="setup-desc">Ollama runs AI models locally. Openwhisp uses it to enhance your dictated text.</p>
      <div className="s-card">
        <div className="s-card-row">
          <div className="s-card-info"><strong>Ollama Server</strong><span>{bootstrap.settings.ollamaBaseUrl}</span></div>
          {bootstrap.ollamaReachable ? <span className="badge badge-ready"><CheckIcon size={12} /> Connected</span> : <span className="badge badge-pending">Not running</span>}
        </div>
        {!bootstrap.ollamaReachable && (
          <div className="s-card-bottom">
            <p className="s-card-hint">Install and start Ollama to continue.</p>
            <div className="btn-group">
              <button className="btn btn-secondary" onClick={() => void window.openWhisp.openExternal('https://ollama.com/download/mac')}>Install Ollama</button>
              <button className="btn btn-secondary" onClick={() => void retry()} disabled={checking}>{checking ? 'Checking...' : 'Retry'}</button>
            </div>
          </div>
        )}
        {bootstrap.ollamaReachable && bootstrap.ollamaModels.length > 0 && <div className="s-card-meta">{bootstrap.ollamaModels.length} model{bootstrap.ollamaModels.length !== 1 ? 's' : ''} available</div>}
      </div>
      <div className="setup-nav"><button className="btn btn-ghost" onClick={onBack}>Back</button><button className="btn btn-primary" onClick={onNext} disabled={!bootstrap.ollamaReachable}>Continue</button></div>
    </div>
  );
}

function ModelsStep({ bootstrap, busyAction, onAction, onNext, onBack }: { bootstrap: BootstrapState; busyAction: string | null; onAction: (l: string, a: () => Promise<BootstrapState>) => Promise<void>; onNext: () => void; onBack: () => void }) {
  return (
    <div className="setup-step">
      <h1 className="setup-title serif">Download Models</h1>
      <p className="setup-desc">Two AI models power Openwhisp — one for speech and one for text enhancement.</p>
      <div className="s-card">
        <div className="s-card-label">Speech to Text</div>
        <div className="s-card-row">
          <div className="s-card-info"><strong>{RECOMMENDED_WHISPER_LABEL}</strong><span>Local speech recognition</span></div>
          {bootstrap.speechModelReady ? <span className="badge badge-ready"><CheckIcon size={12} /> Ready</span> : <button className="btn btn-sm btn-primary" disabled={busyAction === 'speech'} onClick={() => void onAction('speech', () => window.openWhisp.prepareSpeechModel())}>{busyAction === 'speech' ? 'Downloading...' : 'Download'}</button>}
        </div>
      </div>
      <div className="s-card">
        <div className="s-card-label">Text Enhancement</div>
        <div className="s-card-row">
          <div className="s-card-info"><strong>{RECOMMENDED_TEXT_MODEL}</strong><span>Polishes your transcribed text</span></div>
          {bootstrap.recommendedModelInstalled ? <span className="badge badge-ready"><CheckIcon size={12} /> Ready</span> : <button className="btn btn-sm btn-primary" disabled={busyAction === 'model' || !bootstrap.ollamaReachable} onClick={() => void onAction('model', () => window.openWhisp.pullRecommendedModel())}>{busyAction === 'model' ? 'Downloading...' : 'Download'}</button>}
        </div>
      </div>
      <div className="setup-nav"><button className="btn btn-ghost" onClick={onBack}>Back</button><button className="btn btn-primary" onClick={onNext} disabled={!bootstrap.speechModelReady || !bootstrap.recommendedModelInstalled}>Continue</button></div>
    </div>
  );
}

function PermissionsStep({ bootstrap, busyAction, onAction, onNext, onBack }: { bootstrap: BootstrapState; busyAction: string | null; onAction: (l: string, a: () => Promise<BootstrapState>) => Promise<void>; onNext: () => void; onBack: () => void }) {
  const micOk = isMicrophoneReady(bootstrap.permissions, bootstrap.platform);
  const sysOk = areSystemPermissionsReady(
    bootstrap.permissions,
    bootstrap.platform,
    bootstrap.settings.triggerMode,
  );

  return (
    <div className="setup-step">
      <h1 className="setup-title serif">Allow Access</h1>
      <p className="setup-desc">Openwhisp needs permissions to listen, transcribe, and paste.</p>
      <div className="s-card">
        <div className="s-card-row">
          <div className="s-card-info"><strong>Dictation shortcut</strong><span>Pick the key combo that fits your keyboard</span></div>
        </div>
        <div className="s-card-divider" />
        <TriggerPicker
          platform={bootstrap.platform}
          value={bootstrap.settings.triggerMode}
          onChange={(mode) => void onAction('settings', () => window.openWhisp.updateSettings({ triggerMode: mode }))}
          hint={
            bootstrap.platform === 'linux'
              ? 'Most laptop keyboards have no right Super key — try Ctrl+Shift+Space or right Alt.'
              : undefined
          }
        />
      </div>
      <div className="s-card">
        <div className="s-card-row s-card-row-head">
          <div className="s-card-info"><strong>Permissions</strong><span>Check each item below, then refresh</span></div>
          <RefreshButton
            busy={busyAction === 'refresh-permissions'}
            onClick={() => onAction('refresh-permissions', () => window.openWhisp.bootstrap())}
          />
        </div>
        <div className="s-card-divider" />
        <PermissionsGrid bootstrap={bootstrap} busyAction={busyAction} onAction={onAction} />
      </div>
      <div className="setup-nav"><button className="btn btn-ghost" onClick={onBack}>Back</button><button className="btn btn-primary" onClick={onNext} disabled={!micOk || !sysOk}>Continue</button></div>
    </div>
  );
}

/* ────────────────────────────────────────────────
   Main View – sidebar + pages
   ──────────────────────────────────────────────── */

function MainView({ bootstrap, status, busyAction, onAction }: {
  bootstrap: BootstrapState; status: AppStatus; busyAction: string | null;
  onAction: (l: string, a: () => Promise<BootstrapState>) => Promise<void>;
}) {
  const [page, setPage] = useState<Page>('home');

  return (
    <div className="layout">
      <div className="drag-region" />

      <aside className="sidebar">
        <div className="sidebar-brand">
          <img src={logoUrl} alt="" className="sidebar-logo" />
          <h1 className="serif">Openwhisp</h1>
        </div>
        <nav className="sidebar-nav">
          <button className={`nav-item${page === 'home' ? ' nav-item-active' : ''}`} onClick={() => setPage('home')}>
            <HugeiconsIcon icon={Home01Icon} size={18} strokeWidth={2} /> Home
          </button>
          <button className={`nav-item${page === 'style' ? ' nav-item-active' : ''}`} onClick={() => setPage('style')}>
            <HugeiconsIcon icon={PaintBrush01Icon} size={18} strokeWidth={2} /> Style
          </button>
          <button className={`nav-item${page === 'models' ? ' nav-item-active' : ''}`} onClick={() => setPage('models')}>
            <HugeiconsIcon icon={CubeIcon} size={18} strokeWidth={2} /> Models
          </button>
          <button className={`nav-item${page === 'metrics' ? ' nav-item-active' : ''}`} onClick={() => setPage('metrics')}>
            <HugeiconsIcon icon={Analytics01Icon} size={18} strokeWidth={2} /> Metrics
          </button>
          <button className={`nav-item${page === 'history' ? ' nav-item-active' : ''}`} onClick={() => setPage('history')}>
            <HugeiconsIcon icon={Clock01Icon} size={18} strokeWidth={2} /> History
          </button>
          <button className={`nav-item${page === 'preferences' ? ' nav-item-active' : ''}`} onClick={() => setPage('preferences')}>
            <HugeiconsIcon icon={Settings01Icon} size={18} strokeWidth={2} /> Preferences
          </button>
        </nav>
        <div className="sidebar-footer">
          <button className="btn btn-link btn-muted" onClick={() => void onAction('setup', () => window.openWhisp.updateSettings({ setupComplete: false }))}>Reset Setup</button>
          <div className="sidebar-credits">
            <button className="credit-link" onClick={() => void window.openWhisp.openExternal('https://x.com/GiusMarci')}>@GiusMarci</button>
            <span className="credit-dot" />
            <button className="credit-link" onClick={() => void window.openWhisp.openExternal('https://raelume.ai')}>raelume.ai</button>
          </div>
        </div>
      </aside>

      <main className="content">
        {page === 'home' && <HomePage status={status} bootstrap={bootstrap} setPage={setPage} />}
        {page === 'style' && <StylePage bootstrap={bootstrap} onAction={onAction} />}
        {page === 'models' && <ModelsPage bootstrap={bootstrap} busyAction={busyAction} onAction={onAction} />}
        {page === 'metrics' && <MetricsPage status={status} />}
        {page === 'history' && <HistoryPage status={status} />}
        {page === 'preferences' && <PreferencesPage bootstrap={bootstrap} busyAction={busyAction} onAction={onAction} />}
      </main>
    </div>
  );
}

/* ── Home ─────────────────────────────────────── */

function HomePage({ status, bootstrap, setPage }: { status: AppStatus; bootstrap: BootstrapState; setPage: (p: Page) => void }) {
  const level = LEVEL_OPTIONS.find((l) => l.value === bootstrap.settings.enhancementLevel);
  const style = STYLE_OPTIONS.find((s) => s.value === bootstrap.settings.styleMode);
  const bannerHeadline = getTriggerBannerHeadline(bootstrap.settings.triggerMode, bootstrap.platform);
  const statusDetail =
    status.phase === 'idle' && status.title === 'Ready'
      ? getIdleStatusDetail(bootstrap.settings.triggerMode, bootstrap.platform)
      : status.detail;
  return (
    <div className="page">
      <div className="page-header">
        <h2 className="page-title serif">Welcome back</h2>
      </div>

      <div className="banner">
        <div className="banner-content">
          <h3 className="serif">{bannerHeadline}</h3>
          <p>Your voice, transcribed and polished entirely on your {getPlatformDeviceLabel(bootstrap.platform)}. No cloud. No latency.</p>
        </div>
        <div className="banner-visual" aria-hidden="true">
          <div className="banner-circle" />
          <div className="banner-circle banner-circle-2" />
        </div>
      </div>

      <div className="home-grid">
        <div className="card status-card">
          <div className="status-row">
            <div className={`status-dot status-${status.phase}`} />
            <div className="status-info">
              <strong>{status.title}</strong>
              <span>{statusDetail}</span>
            </div>
          </div>
          <ProgressBar phase={status.phase} progress={status.progress} />
          {status.preview && <pre className="status-preview">{status.preview}</pre>}
        </div>

        <div className="home-stats">
          <button className="stat-card" onClick={() => setPage('style')}>
            <span className="stat-value">{style?.label ?? 'Conversation'}</span>
            <span className="stat-label">{level?.label ?? 'Medium'}</span>
          </button>
          <button className="stat-card" onClick={() => setPage('models')}>
            <span className="stat-value stat-value-sm">{bootstrap.settings.textModel.split(':')[0]}</span>
            <span className="stat-label">Text model</span>
          </button>
          <button className="stat-card" onClick={() => setPage('models')}>
            <span className={`stat-value ${bootstrap.ollamaReachable ? 'stat-ok' : 'stat-off'}`}>{bootstrap.ollamaReachable ? 'Online' : 'Offline'}</span>
            <span className="stat-label">Ollama</span>
          </button>
          <button className="stat-card" onClick={() => setPage('preferences')} title={bootstrap.settings.microphoneDeviceLabel || 'System default microphone'}>
            <span className="stat-value stat-value-sm">{bootstrap.settings.microphoneDeviceLabel || 'Default'}</span>
            <span className="stat-label">Microphone</span>
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── Style ─────────────────────────────────────── */

function StylePage({ bootstrap, onAction }: { bootstrap: BootstrapState; onAction: (l: string, a: () => Promise<BootstrapState>) => Promise<void> }) {
  const activeStyle = STYLE_OPTIONS.find((s) => s.value === bootstrap.settings.styleMode) ?? STYLE_OPTIONS[0];

  return (
    <div className="page">
      <div className="page-header">
        <h2 className="page-title serif">Style</h2>
        <p className="page-desc">Choose your dictation style and enhancement level.</p>
      </div>

      <div className="style-tabs">
        {STYLE_OPTIONS.map((s) => (
          <button
            key={s.value}
            className={`style-tab${bootstrap.settings.styleMode === s.value ? ' style-tab-active' : ''}`}
            onClick={() => void onAction('settings', () => window.openWhisp.updateSettings({ styleMode: s.value }))}
          >
            {s.label}
          </button>
        ))}
      </div>

      <div className={`style-banner${activeStyle.value === 'vibe-coding' ? ' style-banner-dev' : ''}`}>
        <p>{activeStyle.description}</p>
      </div>

      <div className="enhance-grid">
        {LEVEL_OPTIONS.map((level) => {
          const active = bootstrap.settings.enhancementLevel === level.value;
          const example = activeStyle.levels[level.value].example;
          return (
            <button
              key={level.value}
              className={`enhance-card${active ? ' enhance-card-active' : ''}`}
              onClick={() => void onAction('settings', () => window.openWhisp.updateSettings({ enhancementLevel: level.value }))}
            >
              <div className="enhance-card-top">
                <strong className="serif">{level.label}</strong>
                {active && <span className="badge badge-ready">Active</span>}
              </div>
              <p className="enhance-caption">{level.caption}</p>
              <p className="enhance-example">"{example}"</p>
              <div className="intensity-bar">
                {[1, 2, 3, 4].map((i) => (
                  <span key={i} className={`intensity-dot${i <= level.intensity ? ' intensity-dot-on' : ''}`} />
                ))}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ── Models ───────────────────────────────────── */

function ModelsPage({ bootstrap, busyAction, onAction }: { bootstrap: BootstrapState; busyAction: string | null; onAction: (l: string, a: () => Promise<BootstrapState>) => Promise<void> }) {
  const [ollamaUrl, setOllamaUrl] = useState(bootstrap.settings.ollamaBaseUrl);
  useEffect(() => { setOllamaUrl(bootstrap.settings.ollamaBaseUrl); }, [bootstrap.settings.ollamaBaseUrl]);

  return (
    <div className="page">
      <div className="page-header">
        <h2 className="page-title serif">Models</h2>
        <p className="page-desc">Configure the AI models that power your dictation.</p>
      </div>

      <div className="card">
        <div className="card-head"><h3>Speech to Text</h3></div>
        <div className="model-row">
          <div className="model-info">
            <strong>{bootstrap.settings.whisperLabel}</strong>
            <span>Local Whisper model for speech recognition</span>
          </div>
          {bootstrap.speechModelReady
            ? <span className="badge badge-ready"><CheckIcon size={12} /> Ready</span>
            : <button className="btn btn-sm btn-primary" disabled={busyAction === 'speech'} onClick={() => void onAction('speech', () => window.openWhisp.prepareSpeechModel())}>{busyAction === 'speech' ? 'Downloading...' : 'Download'}</button>
          }
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h3>Text Enhancement</h3>
          <RefreshButton
            busy={busyAction === 'refresh-ollama'}
            onClick={() => onAction('refresh-ollama', () => window.openWhisp.refreshOllama())}
          />
        </div>
        <div className="setting-row">
          <label className="setting-label" htmlFor="model-select">Rewrite model</label>
          <select id="model-select" className="setting-select" value={bootstrap.settings.textModel} onChange={(e) => void onAction('settings', () => window.openWhisp.updateSettings({ textModel: e.target.value }))}>
            {bootstrap.ollamaModels.length === 0
              ? <option value={bootstrap.settings.textModel}>{bootstrap.settings.textModel}</option>
              : bootstrap.ollamaModels.map((m) => <option key={m.name} value={m.name}>{m.name} ({formatBytes(m.size)})</option>)
            }
          </select>
        </div>
        {!bootstrap.recommendedModelInstalled && bootstrap.ollamaReachable && (
          <button className="btn btn-sm btn-primary" style={{ marginTop: 10 }} disabled={busyAction === 'model'} onClick={() => void onAction('model', () => window.openWhisp.pullRecommendedModel())}>
            {busyAction === 'model' ? 'Downloading...' : `Download ${RECOMMENDED_TEXT_MODEL}`}
          </button>
        )}
      </div>

      <div className="card">
        <div className="card-head"><h3>Ollama Connection</h3></div>
        <div className="setting-row">
          <label className="setting-label" htmlFor="ollama-url">Server URL</label>
          <div className="url-field">
            <input id="ollama-url" className="setting-input" value={ollamaUrl} onChange={(e) => setOllamaUrl(e.target.value)} onBlur={() => void onAction('settings', () => window.openWhisp.updateSettings({ ollamaBaseUrl: ollamaUrl }))} />
            <span className={`url-badge${bootstrap.ollamaReachable ? ' url-badge-ok' : ' url-badge-off'}`}>{bootstrap.ollamaReachable ? 'Connected' : 'Offline'}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ── Trigger picker ───────────────────────────── */

function TriggerPicker({
  platform,
  value,
  onChange,
  hint,
}: {
  platform: AppPlatform;
  value: TriggerMode;
  onChange: (mode: TriggerMode) => void;
  hint?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const options = getTriggerOptions(platform);
  const selected = options.find((option) => option.value === value) ?? options[0];

  const handleSelect = (mode: TriggerMode) => {
    onChange(mode);
    setExpanded(false);
  };

  return (
    <>
      {hint ? <p className="card-hint">{hint}</p> : null}
      <div className="trigger-accordion">
        {!expanded ? (
          <button
            type="button"
            className="trigger-option trigger-option-active trigger-accordion-toggle"
            onClick={() => setExpanded(true)}
            aria-expanded={false}
          >
            <div className="trigger-option-radio" aria-hidden="true">
              <span className="trigger-option-dot trigger-option-dot-on" />
            </div>
            <div className="trigger-option-info">
              <strong>{selected.label}</strong>
              <span>{selected.description}</span>
            </div>
            <span className="setup-accordion-chevron" aria-hidden="true">
              +
            </span>
          </button>
        ) : (
          <>
            <button
              type="button"
              className="trigger-accordion-collapse"
              onClick={() => setExpanded(false)}
              aria-expanded={true}
            >
              <span className="trigger-accordion-collapse-label">Choose trigger</span>
              <span className="setup-accordion-chevron" aria-hidden="true">
                −
              </span>
            </button>
            <div className="trigger-options trigger-accordion-options">
              {options.map((option: TriggerOption) => {
                const active = value === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    className={`trigger-option${active ? ' trigger-option-active' : ''}`}
                    onClick={() => handleSelect(option.value)}
                    aria-pressed={active}
                  >
                    <div className="trigger-option-radio" aria-hidden="true">
                      <span className={`trigger-option-dot${active ? ' trigger-option-dot-on' : ''}`} />
                    </div>
                    <div className="trigger-option-info">
                      <strong>{option.label}</strong>
                      <span>{option.description}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </>
        )}
      </div>
    </>
  );
}

/* ── Preferences ──────────────────────────────── */

function PreferencesPage({
  bootstrap,
  busyAction,
  onAction,
}: {
  bootstrap: BootstrapState;
  busyAction: string | null;
  onAction: (l: string, a: () => Promise<BootstrapState>) => Promise<void>;
}) {
  const p = bootstrap.permissions;
  const micOk = isMicrophoneReady(p, bootstrap.platform);
  const refreshing = busyAction === 'refresh-permissions';

  return (
    <div className="page">
      <div className="page-header">
        <h2 className="page-title serif">Preferences</h2>
        <p className="page-desc">Customize how Openwhisp works.</p>
      </div>

      <MicrophoneCard bootstrap={bootstrap} onAction={onAction} micOk={micOk} />

      <div className="card">
        <div className="card-head"><h3>Trigger</h3></div>
        <TriggerPicker
          platform={bootstrap.platform}
          value={bootstrap.settings.triggerMode}
          onChange={(mode) => void onAction('settings', () => window.openWhisp.updateSettings({ triggerMode: mode }))}
          hint={
            bootstrap.platform === 'linux'
              ? 'Recommended: Ctrl+Shift+Space or Alt+Space. Super/Alt double-tap needs input-group access.'
              : 'Choose how you start and stop dictation.'
          }
        />
      </div>

      <div className="card">
        <div className="card-head"><h3>Behavior</h3></div>
        <ToggleRow title="Auto-paste" description="Paste into the active app after rewriting" checked={bootstrap.settings.autoPaste} onChange={(v) => void onAction('settings', () => window.openWhisp.updateSettings({ autoPaste: v }))} />
        <ToggleRow title="Audio feedback" description="Play a system sound when dictation starts and stops" checked={bootstrap.settings.audioFeedback} onChange={(v) => void onAction('settings', () => window.openWhisp.updateSettings({ audioFeedback: v }))} />
        <ToggleRow title="Show overlay" description="Show the dictation badge on screen" checked={bootstrap.settings.showOverlay} onChange={(v) => void onAction('settings', () => window.openWhisp.updateSettings({ showOverlay: v }))} />
        <ToggleRow title="Launch at login" description="Start Openwhisp when you log in" checked={bootstrap.settings.launchAtLogin} onChange={(v) => void onAction('settings', () => window.openWhisp.updateSettings({ launchAtLogin: v }))} />
      </div>

      <div className="card">
        <div className="card-head">
          <h3>Permissions</h3>
          <RefreshButton
            busy={refreshing}
            onClick={() => onAction('refresh-permissions', () => window.openWhisp.bootstrap())}
          />
        </div>
        <PermissionsGrid bootstrap={bootstrap} busyAction={busyAction} onAction={onAction} />
      </div>

      <div className="card">
        <div className="card-head">
          <h3>Storage</h3>
          <div className="btn-group-compact">
            <button className="btn btn-link" onClick={() => void onAction('storage', () => window.openWhisp.chooseStorage())}>Change</button>
            <button className="btn btn-link" onClick={() => void window.openWhisp.revealStorage()}>Open</button>
          </div>
        </div>
        <span className="storage-path">{bootstrap.settings.storageDirectory}</span>
      </div>
    </div>
  );
}

/* ── Microphone Card ─────────────────────────── */

interface InputDevice {
  deviceId: string;
  label: string;
}

function MicrophoneCard({
  bootstrap,
  onAction,
  micOk,
}: {
  bootstrap: BootstrapState;
  onAction: (l: string, a: () => Promise<BootstrapState>) => Promise<void>;
  micOk: boolean;
}) {
  const [devices, setDevices] = useState<InputDevice[]>([]);
  const [activeLabel, setActiveLabel] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const selectedId = bootstrap.settings.microphoneDeviceId;

  const refresh = async (): Promise<void> => {
    setRefreshing(true);
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      const inputs: InputDevice[] = all
        .filter((d) => d.kind === 'audioinput')
        .map((d, i) => ({
          deviceId: d.deviceId,
          label: d.label || `Microphone ${i + 1}`,
        }));
      setDevices(inputs);
      setError(null);

      const probe = await navigator.mediaDevices
        .getUserMedia({
          audio: selectedId ? { deviceId: { exact: selectedId } } : true,
        })
        .catch(() => null);

      if (probe) {
        const track = probe.getAudioTracks()[0];
        const probeLabel = track?.label ?? '';
        setActiveLabel(probeLabel);
        track?.stop();
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not list microphones.');
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    void refresh();
    const handler = () => void refresh();
    navigator.mediaDevices.addEventListener('devicechange', handler);
    return () => navigator.mediaDevices.removeEventListener('devicechange', handler);
  }, [selectedId]);

  const onSelect = (deviceId: string) => {
    const match = devices.find((d) => d.deviceId === deviceId);
    void onAction('microphone', () =>
      window.openWhisp.updateSettings({
        microphoneDeviceId: deviceId,
        microphoneDeviceLabel: match?.label ?? '',
      }),
    );
  };

  const effectiveLabel = (() => {
    if (!micOk) return 'Grant microphone permission to choose a device.';
    if (selectedId) {
      const match = devices.find((d) => d.deviceId === selectedId);
      if (match) return `Currently: ${match.label}`;
      return 'Currently: (saved device not detected — falling back to system default)';
    }
    if (activeLabel) return `Currently: ${activeLabel} (system default)`;
    return 'Currently: system default';
  })();

  return (
    <div className="card">
      <div className="card-head">
        <h3>Microphone</h3>
        <RefreshButton busy={refreshing} disabled={!micOk} onClick={refresh} />
      </div>

      <div className="toggle-row">
        <div className="toggle-info">
          <strong>Input device</strong>
          <span>{effectiveLabel}</span>
        </div>
        <select
          className="select"
          value={selectedId}
          onChange={(e) => onSelect(e.target.value)}
          disabled={!micOk || devices.length === 0}
        >
          <option value="">System default</option>
          {devices.map((d) => (
            <option key={d.deviceId} value={d.deviceId}>
              {d.label}
            </option>
          ))}
        </select>
      </div>

      {error && (
        <p className="setup-hint" style={{ color: 'var(--red, #c33)' }}>
          {error}
        </p>
      )}
      {!micOk && (
        <p className="setup-hint">
          Grant Microphone permission first — labels show as “Microphone 1, 2…” until access is allowed.
        </p>
      )}
    </div>
  );
}

/* ── Progress Bar ─────────────────────────────── */

function ProgressBar({
  phase,
  progress,
  variant = 'default',
}: {
  phase: AppStatus['phase'];
  progress: number | undefined;
  variant?: 'default' | 'overlay';
}) {
  const isWorking =
    phase === 'transcribing' || phase === 'rewriting' || phase === 'pasting';

  if (!isWorking && phase !== 'done') {
    return null;
  }

  const hasNumeric = typeof progress === 'number';
  const value = hasNumeric ? Math.max(0, Math.min(100, progress)) : 0;
  const showLabel = hasNumeric && phase === 'rewriting' && variant === 'default';

  return (
    <div
      className={`progress-wrap${variant === 'overlay' ? ' progress-wrap-overlay' : ''}`}
      aria-label={`${phase} progress`}
    >
      <div className="progress-track">
        <div
          className={`progress-bar progress-bar-${phase}${hasNumeric ? '' : ' progress-indeterminate'}`}
          style={hasNumeric ? { width: `${value}%` } : undefined}
        />
      </div>
      {showLabel && <span className="progress-label">{value}%</span>}
    </div>
  );
}

/* ── Toggle Row ───────────────────────────────── */

function ToggleRow({ title, description, checked, onChange }: { title: string; description: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="toggle-row">
      <div className="toggle-info"><strong>{title}</strong><span>{description}</span></div>
      <label className="switch"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /><span className="switch-slider" /></label>
    </div>
  );
}

/* ────────────────────────────────────────────────
   Metrics Page
   ──────────────────────────────────────────────── */

const OUTCOME_LABELS: Record<PipelineOutcome, string> = {
  completed: 'Completed',
  'no-speech': 'No speech',
  'rewrite-fallback': 'Rewrite fallback',
  error: 'Error',
};

const OUTCOME_TONES: Record<PipelineOutcome, string> = {
  completed: 'tone-success',
  'no-speech': 'tone-muted',
  'rewrite-fallback': 'tone-warn',
  error: 'tone-danger',
};

function formatMs(value: number | undefined): string {
  if (typeof value !== 'number' || Number.isNaN(value)) return '—';
  if (value >= 10_000) return `${(value / 1000).toFixed(1)}s`;
  if (value >= 1_000) return `${(value / 1000).toFixed(2)}s`;
  return `${Math.round(value)}ms`;
}

function average(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

interface MetricsSummary {
  total: number;
  pasted: number;
  avgTotalMs: number;
  avgStageMs: {
    recording: number;
    transcribe: number;
    rewrite: number;
    paste: number;
  };
  outcomes: Array<{ outcome: PipelineOutcome; count: number }>;
}

function summarizeMetrics(records: PipelineMetrics[]): MetricsSummary {
  const recording: number[] = [];
  const transcribe: number[] = [];
  const rewrite: number[] = [];
  const paste: number[] = [];
  const total: number[] = [];
  const outcomes = new Map<PipelineOutcome, number>();
  let pasted = 0;

  for (const record of records) {
    if (typeof record.recordingMs === 'number') recording.push(record.recordingMs);
    if (typeof record.transcribeMs === 'number') transcribe.push(record.transcribeMs);
    if (typeof record.rewriteMs === 'number') rewrite.push(record.rewriteMs);
    if (typeof record.pasteMs === 'number') paste.push(record.pasteMs);
    if (typeof record.totalMs === 'number') total.push(record.totalMs);
    if (record.pasted) pasted += 1;
    outcomes.set(record.outcome, (outcomes.get(record.outcome) ?? 0) + 1);
  }

  const orderedOutcomes: PipelineOutcome[] = [
    'completed',
    'rewrite-fallback',
    'no-speech',
    'error',
  ];

  return {
    total: records.length,
    pasted,
    avgTotalMs: average(total),
    avgStageMs: {
      recording: average(recording),
      transcribe: average(transcribe),
      rewrite: average(rewrite),
      paste: average(paste),
    },
    outcomes: orderedOutcomes
      .map((outcome) => ({ outcome, count: outcomes.get(outcome) ?? 0 }))
      .filter((entry) => entry.count > 0),
  };
}

function MetricsPage({ status }: { status: AppStatus }) {
  const [metrics, setMetrics] = useState<PipelineMetrics[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    setError(null);
    window.openWhisp
      .listMetrics()
      .then((records) => {
        if (mounted) setMetrics(records);
      })
      .catch((cause: unknown) => {
        if (mounted) {
          setError(cause instanceof Error ? cause.message : 'Could not read metrics.');
          setMetrics([]);
        }
      });
    return () => {
      mounted = false;
    };
  }, [status.phase === 'idle']);

  const summary = useMemo(() => summarizeMetrics(metrics ?? []), [metrics]);
  const stageMax = Math.max(
    summary.avgStageMs.recording,
    summary.avgStageMs.transcribe,
    summary.avgStageMs.rewrite,
    summary.avgStageMs.paste,
    1,
  );

  return (
    <div className="page">
      <div className="page-header">
        <h2 className="page-title serif">Metrics</h2>
        <p className="page-desc">A live view of pipeline performance, aggregated across recent sessions.</p>
      </div>

      {metrics === null && !error && (
        <div className="card"><span className="empty-state">Loading metrics…</span></div>
      )}

      {error && (
        <div className="card"><span className="empty-state">{error}</span></div>
      )}

      {metrics !== null && summary.total === 0 && !error && (
        <div className="card">
          <span className="empty-state">
            No metrics yet. Run a dictation session and your timings will appear here.
          </span>
        </div>
      )}

      {summary.total > 0 && (
        <>
          <div className="metrics-summary">
            <div className="metric-tile">
              <span className="metric-tile-label">Sessions</span>
              <span className="metric-tile-value">{summary.total}</span>
            </div>
            <div className="metric-tile">
              <span className="metric-tile-label">Pasted</span>
              <span className="metric-tile-value">{summary.pasted}</span>
            </div>
            <div className="metric-tile">
              <span className="metric-tile-label">Avg total</span>
              <span className="metric-tile-value">{formatMs(summary.avgTotalMs)}</span>
            </div>
            <div className="metric-tile">
              <span className="metric-tile-label">Paste rate</span>
              <span className="metric-tile-value">
                {summary.total === 0
                  ? '—'
                  : `${Math.round((summary.pasted / summary.total) * 100)}%`}
              </span>
            </div>
          </div>

          <div className="card">
            <div className="card-head"><h3>Average stage duration</h3></div>
            <div className="metric-bars">
              {(
                [
                  ['Recording', summary.avgStageMs.recording],
                  ['Transcribe', summary.avgStageMs.transcribe],
                  ['Rewrite', summary.avgStageMs.rewrite],
                  ['Paste', summary.avgStageMs.paste],
                ] as Array<[string, number]>
              ).map(([label, value]) => (
                <div className="metric-bar-row" key={label}>
                  <span className="metric-bar-label">{label}</span>
                  <div className="metric-bar-track">
                    <div
                      className="metric-bar-fill"
                      style={{ width: `${Math.max(2, (value / stageMax) * 100)}%` }}
                    />
                  </div>
                  <span className="metric-bar-value">{formatMs(value)}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="card">
            <div className="card-head"><h3>Outcomes</h3></div>
            <div className="metric-outcomes">
              {summary.outcomes.map((entry) => (
                <div className="metric-outcome" key={entry.outcome}>
                  <span className={`metric-outcome-dot ${OUTCOME_TONES[entry.outcome]}`} />
                  <span className="metric-outcome-label">{OUTCOME_LABELS[entry.outcome]}</span>
                  <span className="metric-outcome-count">{entry.count}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="card">
            <div className="card-head"><h3>Recent sessions</h3></div>
            <table className="metrics-table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Total</th>
                  <th>Transcribe</th>
                  <th>Rewrite</th>
                  <th>Outcome</th>
                </tr>
              </thead>
              <tbody>
                {(metrics ?? []).slice(0, 12).map((record) => (
                  <tr key={`${record.timestamp}-${record.totalMs}`}>
                    <td>{new Date(record.timestamp).toLocaleString()}</td>
                    <td>{formatMs(record.totalMs)}</td>
                    <td>{formatMs(record.transcribeMs)}</td>
                    <td>{formatMs(record.rewriteMs)}</td>
                    <td>
                      <span className={`metric-outcome-pill ${OUTCOME_TONES[record.outcome]}`}>
                        {OUTCOME_LABELS[record.outcome]}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

/* ────────────────────────────────────────────────
   History Page
   ──────────────────────────────────────────────── */

function formatDateGroup(timestamp: string): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return 'Unknown';

  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();

  if (sameDay(date, today)) return 'Today';
  if (sameDay(date, yesterday)) return 'Yesterday';
  return date.toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: today.getFullYear() === date.getFullYear() ? undefined : 'numeric',
  });
}

function groupHistoryByDate(records: SessionHistoryRecord[]): Array<{
  label: string;
  records: SessionHistoryRecord[];
}> {
  const groups = new Map<string, { label: string; records: SessionHistoryRecord[] }>();
  for (const record of records) {
    const dayKey = record.timestamp.slice(0, 10);
    const existing = groups.get(dayKey);
    if (existing) {
      existing.records.push(record);
    } else {
      groups.set(dayKey, { label: formatDateGroup(record.timestamp), records: [record] });
    }
  }
  return Array.from(groups.entries())
    .sort(([left], [right]) => right.localeCompare(left))
    .map(([, value]) => value);
}

function HistoryPage({ status }: { status: AppStatus }) {
  const [records, setRecords] = useState<SessionHistoryRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    setError(null);
    window.openWhisp
      .listHistory()
      .then((entries) => {
        if (mounted) setRecords(entries);
      })
      .catch((cause: unknown) => {
        if (mounted) {
          setError(cause instanceof Error ? cause.message : 'Could not read history.');
          setRecords([]);
        }
      });
    return () => {
      mounted = false;
    };
  }, [status.phase === 'idle']);

  const groups = useMemo(() => groupHistoryByDate(records ?? []), [records]);

  return (
    <div className="page">
      <div className="page-header">
        <h2 className="page-title serif">History</h2>
        <p className="page-desc">Every dictation session, grouped by day. The original transcript and the polished output are kept together.</p>
      </div>

      {records === null && !error && (
        <div className="card"><span className="empty-state">Loading history…</span></div>
      )}

      {error && (
        <div className="card"><span className="empty-state">{error}</span></div>
      )}

      {records !== null && records.length === 0 && !error && (
        <div className="card">
          <span className="empty-state">
            No sessions recorded yet. Dictation results will land here automatically.
          </span>
        </div>
      )}

      {groups.map((group) => (
        <section key={group.label} className="history-group">
          <header className="history-group-head">
            <h3 className="serif">{group.label}</h3>
            <span className="history-group-count">{group.records.length} session{group.records.length === 1 ? '' : 's'}</span>
          </header>
          <div className="history-list">
            {group.records.map((record) => {
              const expanded = expandedId === record.id;
              const time = new Date(record.timestamp).toLocaleTimeString(undefined, {
                hour: '2-digit',
                minute: '2-digit',
              });
              return (
                <button
                  key={record.id}
                  type="button"
                  className={`history-card${expanded ? ' history-card-open' : ''}`}
                  onClick={() => setExpandedId(expanded ? null : record.id)}
                  aria-expanded={expanded}
                >
                  <div className="history-card-head">
                    <span className="history-time">{time}</span>
                    <span className={`metric-outcome-pill ${OUTCOME_TONES[record.outcome]}`}>
                      {OUTCOME_LABELS[record.outcome]}
                    </span>
                    {record.pasted && <span className="history-tag">Pasted</span>}
                    {record.targetApp && <span className="history-tag history-tag-muted">{record.targetApp}</span>}
                    <span className="history-elapsed">{formatMs(record.totalMs)}</span>
                  </div>
                  <p className="history-preview">{record.finalText || record.rawText || '(no text)'}</p>
                  {expanded && (
                    <div className="history-detail">
                      <div className="history-detail-block">
                        <span className="history-detail-label">Original</span>
                        <pre className="history-detail-text">{record.rawText || '(empty)'}</pre>
                      </div>
                      <div className="history-detail-block">
                        <span className="history-detail-label">Output</span>
                        <pre className="history-detail-text">{record.finalText || '(empty)'}</pre>
                      </div>
                      {record.errorMessage && (
                        <p className="history-error">{record.errorMessage}</p>
                      )}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

/* ────────────────────────────────────────────────
   Overlay Bar
   ──────────────────────────────────────────────── */

function OverlayBar({ status, audioLevel, triggerMode, platform }: { status: AppStatus; audioLevel: number; triggerMode: TriggerMode; platform: AppPlatform }) {
  const isIdle = status.phase === 'idle';
  const isListening = status.phase === 'listening';
  const isProcessing = status.phase === 'transcribing' || status.phase === 'rewriting' || status.phase === 'pasting';
  const isDone = status.phase === 'done';
  const isActive = !isIdle;
  const showProgress = isProcessing || isDone;
  const idleHint = getOverlayIdleHint(triggerMode, platform);

  return (
    <div className="overlay-shell">
      <div className={`overlay-bar${isActive ? ' overlay-bar-active' : ''}${isProcessing ? ' overlay-processing' : ''}${isDone ? ' overlay-done' : ''}${showProgress ? ' overlay-bar-progress' : ''}`}>
        <div className="overlay-bar-main">
          <AudioGrid level={audioLevel} listening={isListening} processing={isProcessing} />
          <span className="overlay-label">{isIdle ? idleHint : status.title}</span>
        </div>
        <ProgressBar phase={status.phase} progress={status.progress} variant="overlay" />
      </div>
    </div>
  );
}

function AudioGrid({ level, listening, processing }: { level: number; listening: boolean; processing: boolean }) {
  const [cells, setCells] = useState<boolean[]>(() => new Array(GRID_TOTAL).fill(false));
  const seedRef = useRef(0);
  useEffect(() => {
    if (!listening) { if (!processing) setCells(new Array(GRID_TOTAL).fill(false)); return; }
    seedRef.current += 1;
    const onCount = Math.round(level * GRID_TOTAL);
    const next = new Array(GRID_TOTAL).fill(false);
    const indices = Array.from({ length: GRID_TOTAL }, (_, i) => i);
    let seed = seedRef.current;
    for (let i = indices.length - 1; i > 0; i--) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      const j = seed % (i + 1);
      [indices[i], indices[j]] = [indices[j], indices[i]];
    }
    for (let i = 0; i < onCount; i++) next[indices[i]] = true;
    setCells(next);
  }, [level, listening, processing]);

  return (
    <div className={`audio-grid${processing ? ' audio-grid-wave' : ''}`}>
      {cells.map((on, i) => (
        <span key={i} className={`grid-cell${on ? ' grid-cell-on' : ''}`} style={processing ? { animationDelay: `${(i % GRID_COLS) * 0.12}s` } : undefined} />
      ))}
    </div>
  );
}
