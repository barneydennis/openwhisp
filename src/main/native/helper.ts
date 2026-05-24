import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, mkdir } from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import type { Readable } from 'node:stream';

import { app } from 'electron';

import type { FocusInfo, HotkeyEvent, LinuxSetupState, PermissionsState, TriggerMode } from '../../shared/types';
import { getProjectRoot } from '../paths';
import { isLinux, isMac } from '../platform';
import { pathExists } from '../settings/storage';

const projectRoot = getProjectRoot();
const macHelperSourcePath = path.join(projectRoot, 'swift', 'OpenWhispHelper.swift');
const linuxHelperSourcePath = path.join(projectRoot, 'linux', 'openwhisp-helper.py');

type ListenerProcess = ChildProcessByStdio<null, Readable, Readable>;

let listenerProcess: ListenerProcess | null = null;

function getMacHelperBinaryPath(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'native', 'openwhisp-helper')
    : path.join(projectRoot, 'build', 'native', 'openwhisp-helper');
}

function getLinuxHelperScriptPath(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'native', 'openwhisp-helper.py')
    : linuxHelperSourcePath;
}

function getHelperLaunch(args: string[]): { command: string; args: string[] } {
  if (isLinux()) {
    const python = ['/usr/bin/python3', '/bin/python3'].find((candidate) => existsSync(candidate));

    return {
      command: python ?? 'python3',
      args: [getLinuxHelperScriptPath(), ...args],
    };
  }

  return {
    command: getMacHelperBinaryPath(),
    args,
  };
}

function helperSpawnEnv(): NodeJS.ProcessEnv {
  if (!isLinux()) {
    return process.env;
  }

  return {
    ...process.env,
    PATH: `/usr/local/bin:/usr/bin:/bin:${process.env.PATH ?? ''}`,
  };
}

async function compileMacHelper(): Promise<boolean> {
  if (app.isPackaged) {
    return pathExists(getMacHelperBinaryPath());
  }

  const outputPath = getMacHelperBinaryPath();
  const outputDirectory = path.dirname(outputPath);
  await mkdir(outputDirectory, { recursive: true });

  return new Promise<boolean>((resolve) => {
    const child = spawn('swiftc', [macHelperSourcePath, '-o', outputPath], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    child.on('error', () => resolve(false));
    child.on('close', (code) => resolve(code === 0));
  });
}

async function ensureLinuxHelper(): Promise<boolean> {
  const scriptPath = getLinuxHelperScriptPath();
  if (!(await pathExists(scriptPath))) {
    return false;
  }

  if (!app.isPackaged) {
    try {
      await chmod(scriptPath, 0o755);
    } catch {
      // Best-effort; python3 can still execute the script directly.
    }
  }

  return new Promise<boolean>((resolve) => {
    const launch = getHelperLaunch(['permissions', 'status']);
    const child = spawn(launch.command, launch.args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: helperSpawnEnv(),
    });

    child.on('error', () => resolve(false));
    child.on('close', (code) => resolve(code === 0));
  });
}

export async function ensureNativeHelper(): Promise<boolean> {
  if (isLinux()) {
    return ensureLinuxHelper();
  }

  if (isMac()) {
    if (await pathExists(getMacHelperBinaryPath())) {
      return true;
    }

    if (!(await pathExists(macHelperSourcePath))) {
      return false;
    }

    return compileMacHelper();
  }

  return false;
}

async function runHelperJson<T>(args: string[]): Promise<T> {
  const helperReady = await ensureNativeHelper();
  if (!helperReady) {
    throw new Error('The native OpenWhisp helper is not available.');
  }

  const launch = getHelperLaunch(args);

  return new Promise<T>((resolve, reject) => {
    const child = spawn(launch.command, launch.args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: helperSpawnEnv(),
    });

    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(stderr.trim() || stdout.trim() || 'The helper exited unexpectedly.'));
        return;
      }

      try {
        resolve(JSON.parse(stdout.trim()) as T);
      } catch (error) {
        reject(error);
      }
    });
  });
}

export async function getNativePermissionState(): Promise<PermissionsState> {
  try {
    return await runHelperJson<PermissionsState>(['permissions', 'status']);
  } catch (error) {
    console.warn(
      '[openwhisp] native permission check failed:',
      error instanceof Error ? error.message : error,
    );
    return {
      accessibility: false,
      inputMonitoring: false,
      postEvents: false,
      microphone: 'unknown',
    };
  }
}

export async function getLinuxSetupState(): Promise<LinuxSetupState | null> {
  if (!isLinux()) {
    return null;
  }

  try {
    return await runHelperJson<LinuxSetupState>(['setup']);
  } catch {
    return {
      sessionType: process.env.XDG_SESSION_TYPE === 'x11' ? 'x11' : 'wayland',
      pasteTool: 'none',
      atspiEnabled: false,
      inputDeviceAccess: false,
      inputGroupMember: false,
      desktopEnvironment: 'other',
      installPasteCommand: 'sudo pacman -S wtype',
      inputGroupCommand: 'sudo usermod -aG input $USER',
    };
  }
}

export async function requestNativePermissions(): Promise<PermissionsState> {
  try {
    return await runHelperJson<PermissionsState>(['permissions', 'request']);
  } catch {
    return getNativePermissionState();
  }
}

export async function getFocusInfo(): Promise<FocusInfo> {
  return runHelperJson<FocusInfo>(['focus']);
}

export async function triggerPaste(targetFocus?: FocusInfo): Promise<boolean> {
  const args = ['paste'];

  if (targetFocus) {
    args.push(targetFocus.bundleIdentifier ?? '');
    args.push(String(targetFocus.processIdentifier ?? ''));
    args.push(targetFocus.atspiFocusPath ?? '');
    args.push(targetFocus.appName ?? '');
  }

  const result = await runHelperJson<{ ok: boolean }>(args);
  return result.ok;
}

export async function startFnListener(
  triggerMode: TriggerMode,
  onEvent: (event: HotkeyEvent) => void,
  onError?: (message: string) => void,
): Promise<boolean> {
  const helperReady = await ensureNativeHelper();
  if (!helperReady || listenerProcess) {
    return helperReady;
  }

  const launch = getHelperLaunch(['listen', triggerMode]);
  const child = spawn(launch.command, launch.args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: helperSpawnEnv(),
  });

  listenerProcess = child;
  const stdoutInterface = readline.createInterface({ input: child.stdout });

  stdoutInterface.on('line', (line) => {
    if (!line.trim()) {
      return;
    }

    try {
      const message = JSON.parse(line) as { type?: string; message?: string };

      if (message.type === 'fnDown') {
        onEvent({ type: 'down' });
      }

      if (message.type === 'fnUp') {
        onEvent({ type: 'up' });
      }

      if (message.type === 'toggle') {
        onEvent({ type: 'toggle' });
      }

      if (message.type === 'cancel') {
        onEvent({ type: 'cancel' });
      }

      if (message.type === 'error') {
        onError?.(message.message ?? 'The native helper could not watch the trigger key.');
      }
    } catch {
      // Ignore malformed lines from the native helper.
    }
  });

  child.stderr.on('data', (chunk) => {
    const message = chunk.toString().trim();
    if (message) {
      onError?.(message);
    }
  });

  child.on('close', () => {
    stdoutInterface.close();
    listenerProcess = null;
  });

  return true;
}

export function isFnListenerRunning(): boolean {
  return listenerProcess !== null;
}

export function stopFnListener(): void {
  const child = listenerProcess;
  listenerProcess = null;
  child?.kill();
}

export async function waitForFnListenerToStop(): Promise<void> {
  const child = listenerProcess;
  if (!child) return;
  await new Promise<void>((resolve) => {
    child.once('close', () => resolve());
    child.kill();
  });
  listenerProcess = null;
}
