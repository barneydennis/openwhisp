/// <reference types="vite/client" />

import type {
  AppStatus,
  AudioFeedbackKind,
  BootstrapState,
  DictationRequest,
  FocusInfo,
  HotkeyEvent,
  PipelineMetrics,
  SessionHistoryRecord,
  UpdateSettingsInput,
} from '../shared/types';

declare global {
  interface Window {
    openWhisp: {
      bootstrap: () => Promise<BootstrapState>;
      updateSettings: (updates: UpdateSettingsInput) => Promise<BootstrapState>;
      chooseStorage: () => Promise<BootstrapState>;
      requestMicrophoneAccess: () => Promise<BootstrapState>;
      requestSystemAccess: () => Promise<BootstrapState>;
      prepareSpeechModel: () => Promise<BootstrapState>;
      refreshOllama: () => Promise<BootstrapState>;
      pullRecommendedModel: () => Promise<BootstrapState>;
      captureFocusTarget: () => Promise<FocusInfo>;
      processAudio: (request: DictationRequest) => Promise<{
        rawText: string;
        finalText: string;
        pasted: boolean;
      }>;
      pushStatus: (status: AppStatus) => void;
      playFeedback: (kind: AudioFeedbackKind) => void;
      showMainWindow: () => Promise<void>;
      hideMainWindow: () => Promise<void>;
      openExternal: (targetUrl: string) => Promise<void>;
      revealStorage: () => Promise<void>;
      copyText: (text: string) => Promise<void>;
      listMetrics: () => Promise<PipelineMetrics[]>;
      listHistory: () => Promise<SessionHistoryRecord[]>;
      onStatus: (listener: (status: AppStatus) => void) => () => void;
      onHotkey: (listener: (event: HotkeyEvent) => void) => () => void;
    };
  }
}

export {};
