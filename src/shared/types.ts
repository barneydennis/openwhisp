export type EnhancementLevel = 'none' | 'soft' | 'medium' | 'high';
export type StyleMode = 'conversation' | 'vibe-coding';

export type TriggerMode =
  | 'fn'
  | 'right-cmd-double'
  | 'right-cmd-single'
  | 'right-alt-double'
  | 'right-alt-single'
  | 'ctrl-shift-space'
  | 'alt-space'
  | 'super-space';

export type AppPlatform = 'darwin' | 'linux' | 'win32';

export type OverlayPhase =
  | 'idle'
  | 'listening'
  | 'transcribing'
  | 'rewriting'
  | 'pasting'
  | 'done'
  | 'error';

export interface AppSettings {
  storageDirectory: string;
  whisperModel: string;
  whisperLabel: string;
  ollamaBaseUrl: string;
  textModel: string;
  styleMode: StyleMode;
  enhancementLevel: EnhancementLevel;
  autoPaste: boolean;
  showOverlay: boolean;
  launchAtLogin: boolean;
  setupComplete: boolean;
  microphoneDeviceId: string;
  microphoneDeviceLabel: string;
  triggerMode: TriggerMode;
  audioFeedback: boolean;
}

export interface PermissionsState {
  microphone: 'granted' | 'denied' | 'restricted' | 'not-determined' | 'unknown';
  accessibility: boolean;
  inputMonitoring: boolean;
  postEvents: boolean;
}

export interface OllamaModelInfo {
  name: string;
  size: number;
  modifiedAt?: string;
}

export interface FocusInfo {
  canPaste: boolean;
  role?: string;
  appName?: string;
  bundleIdentifier?: string;
  processIdentifier?: number;
  /** AT-SPI dbus path for the focused element (Linux only). */
  atspiFocusPath?: string;
}

export interface AppStatus {
  phase: OverlayPhase;
  title: string;
  detail: string;
  preview?: string;
  rawText?: string;
  progress?: number;
}

export interface LinuxSetupState {
  sessionType: 'wayland' | 'x11' | 'unknown';
  pasteTool: 'wtype' | 'ydotool' | 'xdotool' | 'none';
  atspiEnabled: boolean;
  inputDeviceAccess: boolean;
  inputGroupMember: boolean;
  desktopEnvironment: 'kde' | 'gnome' | 'other';
  installPasteCommand: string;
  installPasteSteps?: string[];
  inputGroupCommand: string;
  pasteIssue?: string;
}

export interface BootstrapState {
  settings: AppSettings;
  permissions: PermissionsState;
  ollamaReachable: boolean;
  ollamaModels: OllamaModelInfo[];
  recommendedModelInstalled: boolean;
  speechModelReady: boolean;
  helperReady: boolean;
  platform: AppPlatform;
  linuxSetup?: LinuxSetupState;
  status: AppStatus;
}

export interface ProcessAudioResult {
  rawText: string;
  finalText: string;
  pasted: boolean;
  focusInfo?: FocusInfo;
}

export interface DictationRequest {
  wavBase64: string;
  targetFocus?: FocusInfo;
  recordingMs?: number;
}

export interface HotkeyEvent {
  type: 'down' | 'up' | 'toggle' | 'cancel';
  /** Focus captured in the main process before the overlay is shown. */
  targetFocus?: FocusInfo;
}

export type AudioFeedbackKind = 'start' | 'stop';

export type PipelineOutcome =
  | 'completed'
  | 'no-speech'
  | 'rewrite-fallback'
  | 'error';

export interface PipelineMetrics {
  timestamp: string;
  recordingMs?: number;
  transcribeMs?: number;
  rewriteMs?: number;
  pasteMs?: number;
  totalMs: number;
  rawTextChars: number;
  finalTextChars: number;
  pasted: boolean;
  usedRewriteFallback: boolean;
  textModel: string;
  whisperModel: string;
  outcome: PipelineOutcome;
  errorMessage?: string;
}

export interface SessionHistoryRecord {
  id: string;
  timestamp: string;
  rawText: string;
  finalText: string;
  pasted: boolean;
  outcome: PipelineOutcome;
  totalMs: number;
  styleMode: StyleMode;
  enhancementLevel: EnhancementLevel;
  textModel: string;
  whisperModel: string;
  targetApp?: string;
  errorMessage?: string;
}

export interface UpdateSettingsInput {
  styleMode?: StyleMode;
  enhancementLevel?: EnhancementLevel;
  textModel?: string;
  ollamaBaseUrl?: string;
  storageDirectory?: string;
  autoPaste?: boolean;
  showOverlay?: boolean;
  launchAtLogin?: boolean;
  setupComplete?: boolean;
  microphoneDeviceId?: string;
  microphoneDeviceLabel?: string;
  triggerMode?: TriggerMode;
  audioFeedback?: boolean;
}
