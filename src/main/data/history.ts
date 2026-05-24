import { appendFile, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import type { SessionHistoryRecord } from '../../shared/types';

const HISTORY_FILE_NAME = 'history.jsonl';
const HISTORY_READ_LIMIT = 500;

function getHistoryFilePath(logsDirectory: string): string {
  return path.join(logsDirectory, HISTORY_FILE_NAME);
}

export async function recordSessionHistory(
  record: SessionHistoryRecord,
  logsDirectory: string,
): Promise<void> {
  try {
    await mkdir(logsDirectory, { recursive: true });
    await appendFile(
      getHistoryFilePath(logsDirectory),
      `${JSON.stringify(record)}\n`,
      'utf8',
    );
  } catch (error) {
    console.warn(
      '[openwhisp:history] could not persist session record:',
      error instanceof Error ? error.message : error,
    );
  }
}

export async function readSessionHistory(
  logsDirectory: string,
  limit = HISTORY_READ_LIMIT,
): Promise<SessionHistoryRecord[]> {
  const filePath = getHistoryFilePath(logsDirectory);
  let raw: string;
  try {
    raw = await readFile(filePath, 'utf8');
  } catch {
    return [];
  }

  const records: SessionHistoryRecord[] = [];
  const lines = raw.split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      records.push(JSON.parse(trimmed) as SessionHistoryRecord);
    } catch {
      // Skip malformed lines silently — the log is append-only and best-effort.
    }
  }

  records.sort((left, right) => right.timestamp.localeCompare(left.timestamp));

  return records.slice(0, Math.max(1, limit));
}
