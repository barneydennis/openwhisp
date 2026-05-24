import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Main-process modules compile to dist/main/*.js — repo root is two levels up.
const mainModuleDir = path.dirname(fileURLToPath(import.meta.url));

export function getProjectRoot(): string {
  return path.resolve(mainModuleDir, '..', '..');
}
