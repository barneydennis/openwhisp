import { appendFile, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import type { PipelineMetrics } from '../../shared/types';

const METRICS_FILE_NAME = 'metrics.jsonl';
const METRICS_READ_LIMIT = 500;

export interface StageTimer {
  stop: () => number;
}

export function startTimer(): StageTimer {
  const startedAt = performance.now();
  return {
    stop: () => Math.max(0, Math.round(performance.now() - startedAt)),
  };
}

function formatLogLine(metrics: PipelineMetrics): string {
  const segments: string[] = [];
  if (typeof metrics.recordingMs === 'number') {
    segments.push(`record=${metrics.recordingMs}ms`);
  }
  if (typeof metrics.transcribeMs === 'number') {
    segments.push(`transcribe=${metrics.transcribeMs}ms`);
  }
  if (typeof metrics.rewriteMs === 'number') {
    segments.push(`rewrite=${metrics.rewriteMs}ms`);
  }
  if (typeof metrics.pasteMs === 'number') {
    segments.push(`paste=${metrics.pasteMs}ms`);
  }
  segments.push(`total=${metrics.totalMs}ms`);
  segments.push(`outcome=${metrics.outcome}`);
  segments.push(`chars=${metrics.finalTextChars}/${metrics.rawTextChars}`);
  return segments.join(' ');
}

export async function recordPipelineMetrics(
  metrics: PipelineMetrics,
  logsDirectory: string,
): Promise<void> {
  console.log(`[openwhisp:metrics] ${formatLogLine(metrics)}`);

  try {
    await mkdir(logsDirectory, { recursive: true });
    const filePath = path.join(logsDirectory, METRICS_FILE_NAME);
    await appendFile(filePath, `${JSON.stringify(metrics)}\n`, 'utf8');
  } catch (error) {
    console.warn(
      '[openwhisp:metrics] could not persist metrics:',
      error instanceof Error ? error.message : error,
    );
  }
}

export async function readPipelineMetrics(
  logsDirectory: string,
  limit = METRICS_READ_LIMIT,
): Promise<PipelineMetrics[]> {
  const filePath = path.join(logsDirectory, METRICS_FILE_NAME);
  let raw: string;
  try {
    raw = await readFile(filePath, 'utf8');
  } catch {
    return [];
  }

  const records: PipelineMetrics[] = [];
  const lines = raw.split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      records.push(JSON.parse(trimmed) as PipelineMetrics);
    } catch {
      // Skip malformed lines silently.
    }
  }

  records.sort((left, right) => right.timestamp.localeCompare(left.timestamp));

  return records.slice(0, Math.max(1, limit));
}
