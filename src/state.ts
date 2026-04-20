import { mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
export type { RunState } from './types.js';
import { RunState, PermissionRunState } from './types.js';

const RUNS_DIR = 'runs';

function runsDir(): string {
  mkdirSync(RUNS_DIR, { recursive: true });
  return RUNS_DIR;
}

export function blankPermissionState(id: string): PermissionRunState {
  return {
    id,
    modalOpened: false,
    descriptionFilled: false,
    videoStarted: false,
    videoInjected: false,
    checkboxChecked: false,
    saved: false,
    complete: false,
    errors: [],
    strategies: {},
  };
}

export function createRunState(tabId: number, permissionIds: string[]): RunState {
  const state: RunState = {
    runId: randomUUID().slice(0, 8),
    startedAt: new Date().toISOString(),
    tabId,
    permissions: {},
  };
  for (const id of permissionIds) {
    state.permissions[id] = blankPermissionState(id);
  }
  return state;
}

export function saveRunState(state: RunState): string {
  const dir = runsDir();
  const path = join(dir, `${state.runId}.json`);
  writeFileSync(path, JSON.stringify(state, null, 2));
  return path;
}

// Load most recent run that has the same tab and some incomplete permissions.
// Returns null if none found - caller should create a fresh run.
export function loadResumeableRun(tabId: number): RunState | null {
  const dir = runsDir();
  if (!existsSync(dir)) return null;

  const files = readdirSync(dir)
    .filter(f => f.endsWith('.json'))
    .map(f => join(dir, f))
    .sort()
    .reverse();  // most recent first

  for (const file of files) {
    try {
      const state = JSON.parse(readFileSync(file, 'utf-8')) as RunState;
      if (state.tabId !== tabId) continue;
      const hasPending = Object.values(state.permissions).some(p => !p.complete);
      if (hasPending) return state;
    } catch { /* skip malformed */ }
  }
  return null;
}

// Write a failure snapshot to runs/failures/ for post-mortem analysis.
export function saveFailure(runId: string, step: string, permissionId: string, error: string, context?: unknown) {
  const dir = join(runsDir(), 'failures');
  mkdirSync(dir, { recursive: true });
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const path = join(dir, `${ts}-${runId}-${step}-${permissionId}.json`);
  writeFileSync(path, JSON.stringify({ runId, step, permissionId, error, context, ts: new Date().toISOString() }, null, 2));
}

// Summary stats for a completed run
export function runSummary(state: RunState) {
  const perms = Object.values(state.permissions);
  return {
    total: perms.length,
    complete: perms.filter(p => p.complete).length,
    failed: perms.filter(p => p.errors.length > 0 && !p.complete).length,
    pending: perms.filter(p => !p.complete && p.errors.length === 0).length,
  };
}
