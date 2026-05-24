import { clipboard } from 'electron';
import { randomUUID } from 'node:crypto';

import type {
  AppSettings,
  AppStatus,
  FocusInfo,
  PipelineMetrics,
  ProcessAudioResult,
  SessionHistoryRecord,
} from '../../shared/types';
import { getEnhancementPrompt } from './prompts';
import { rewriteWithOllama } from '../integrations/ollama';
import { getFocusInfo, triggerPaste } from '../native/helper';
import { recordSessionHistory } from '../data/history';
import { recordPipelineMetrics, startTimer } from '../data/metrics';
import { getIdleStatusDetail, isLinux } from '../platform';
import { fetchLinuxSetupState } from '../native/permissions';
import { ensureStorage } from '../settings/storage';

interface ProcessDictationOptions {
  wavBase64: string;
  settings: AppSettings;
  targetFocus?: FocusInfo;
  recordingMs?: number;
  setStatus: (status: AppStatus) => void;
  prepareForPaste?: () => void;
}

export function createIdleStatus(triggerMode: import('../../shared/types').TriggerMode = 'right-cmd-double'): AppStatus {
  return {
    phase: 'idle',
    title: 'Ready',
    detail: getIdleStatusDetail(triggerMode),
  };
}

export function getInitialStatus(): AppStatus {
  return createIdleStatus();
}

export async function processDictationAudio({
  wavBase64,
  settings,
  targetFocus,
  recordingMs,
  setStatus,
  prepareForPaste,
}: ProcessDictationOptions): Promise<ProcessAudioResult> {
  const storage = await ensureStorage(settings);
  const totalTimer = startTimer();

  let transcribeMs: number | undefined;
  let rewriteMs: number | undefined;
  let pasteMs: number | undefined;
  let rawText = '';
  let finalText = '';
  let pasted = false;
  let usedRewriteFallback = false;
  let outcome: PipelineMetrics['outcome'] = 'completed';
  let errorMessage: string | undefined;

  const emitMetrics = (focusInfo?: FocusInfo): void => {
    const timestamp = new Date().toISOString();
    const totalMs = totalTimer.stop();
    const metrics: PipelineMetrics = {
      timestamp,
      recordingMs,
      transcribeMs,
      rewriteMs,
      pasteMs,
      totalMs,
      rawTextChars: rawText.length,
      finalTextChars: finalText.length || rawText.length,
      pasted,
      usedRewriteFallback,
      textModel: settings.textModel,
      whisperModel: settings.whisperModel,
      outcome,
      errorMessage,
    };

    void recordPipelineMetrics(metrics, storage.logs);

    if (rawText || finalText) {
      const historyRecord: SessionHistoryRecord = {
        id: randomUUID(),
        timestamp,
        rawText,
        finalText: finalText || rawText,
        pasted,
        outcome,
        totalMs,
        styleMode: settings.styleMode,
        enhancementLevel: settings.enhancementLevel,
        textModel: settings.textModel,
        whisperModel: settings.whisperModel,
        targetApp: focusInfo?.appName,
        errorMessage,
      };
      void recordSessionHistory(historyRecord, storage.logs);
    }
  };

  setStatus({
    phase: 'transcribing',
    title: 'Transcribing',
    detail: `${settings.whisperLabel} is turning your voice into text.`,
  });

  const { transcribeRecording } = await import('./transcription');

  const transcribeTimer = startTimer();
  try {
    rawText = await transcribeRecording(wavBase64, settings, storage);
  } catch (error) {
    transcribeMs = transcribeTimer.stop();
    outcome = 'error';
    errorMessage = error instanceof Error ? error.message : String(error);
    emitMetrics();
    throw error;
  }
  transcribeMs = transcribeTimer.stop();

  if (!rawText) {
    setStatus({
      phase: 'error',
      title: 'Nothing heard',
      detail: 'OpenWhisp did not detect enough speech to transcribe.',
    });
    outcome = 'no-speech';
    errorMessage = 'No speech was detected in the recording.';
    emitMetrics();
    throw new Error('No speech was detected in the recording.');
  }

  setStatus({
    phase: 'rewriting',
    title: 'Polishing',
    detail: `${settings.textModel} is warming up. First request may pause briefly.`,
    preview: rawText,
    rawText,
    progress: 0,
  });

  finalText = rawText;

  const rewriteTimer = startTimer();
  try {
    finalText = await rewriteWithOllama(
      settings.ollamaBaseUrl,
      settings.textModel,
      getEnhancementPrompt(settings.styleMode, settings.enhancementLevel),
      rawText,
      (state) => {
        setStatus({
          phase: 'rewriting',
          title: state.done ? 'Polishing' : 'Polishing',
          detail: state.done
            ? `${settings.textModel} finished — ${state.charCount} chars across ${state.tokenCount} chunks.`
            : state.charCount === 0
              ? `${settings.textModel} is generating… (waiting for first token)`
              : `${settings.textModel} is generating… (${state.charCount} chars, ${state.tokenCount} chunks)`,
          preview: state.preview || rawText,
          rawText,
          progress: state.progress,
        });
      },
    );
  } catch (error) {
    usedRewriteFallback = true;
    outcome = 'rewrite-fallback';
    errorMessage = error instanceof Error ? error.message : String(error);
    setStatus({
      phase: 'error',
      title: 'Rewrite unavailable',
      detail:
        error instanceof Error
          ? `${error.message} OpenWhisp will use the raw transcription for now.`
          : 'OpenWhisp could not finish the rewrite pass, so it will use the raw transcription.',
      preview: rawText,
      rawText,
    });
  }
  rewriteMs = rewriteTimer.stop();

  clipboard.writeText(finalText);

  let focusInfo = targetFocus;

  if (settings.autoPaste) {
    focusInfo = targetFocus ?? (await getFocusInfo().catch(() => undefined));

    prepareForPaste?.();

    setStatus({
      phase: 'pasting',
      title: 'Pasting',
      detail: 'Sending the polished text to the active app.',
      preview: finalText,
      rawText,
    });

    const pasteTimer = startTimer();
    pasted = await triggerPaste(focusInfo).catch(() => false);
    pasteMs = pasteTimer.stop();

    if (!pasted && isLinux()) {
      const linuxSetup = await fetchLinuxSetupState();
      const installSteps = linuxSetup?.installPasteSteps?.length
        ? linuxSetup.installPasteSteps
        : [linuxSetup?.installPasteCommand ?? 'sudo pacman -S ydotool'];
      const installHint = installSteps.join(' · ');
      const pasteIssue = linuxSetup?.pasteIssue;
      errorMessage = pasteIssue
        ? `${pasteIssue} Text is on the clipboard — press Ctrl+V manually, or run: ${installHint}`
        : `Auto-paste failed. Text is on the clipboard — press Ctrl+V manually, or install a paste tool (${installHint}).`;
    }
  }

  setStatus({
    phase: 'done',
    title: pasted ? 'Pasted' : 'Copied',
    detail: usedRewriteFallback
      ? pasted
        ? 'The raw transcription was pasted because the rewrite model was unavailable.'
        : 'The raw transcription is on the clipboard because the rewrite model was unavailable.'
      : pasted
        ? 'The refined text was pasted into the active app.'
        : errorMessage && isLinux() && settings.autoPaste
          ? errorMessage
          : focusInfo?.appName
            ? `OpenWhisp copied the text, but it could not paste into ${focusInfo.appName}.`
            : 'The refined text is on the clipboard.',
    preview: finalText,
    rawText,
  });

  emitMetrics(focusInfo);

  setTimeout(() => {
    setStatus(createIdleStatus(settings.triggerMode));
  }, 1_500);

  return {
    rawText,
    finalText,
    pasted,
    focusInfo,
  };
}
