import chalk from 'chalk';
import { existsSync } from 'node:fs';
import { Config, PermissionRunState, StepResult } from './types.js';
import { HubBridge } from './bridge.js';
import { PatternExecutor } from './patterns.js';
import { RunState, createRunState, saveRunState, saveFailure, runSummary, blankPermissionState } from './state.js';
import { openModal } from './steps/open-modal.js';
import { fillDescription } from './steps/fill-description.js';
import { startVideoInjection, waitForFileInput } from './steps/inject-video.js';
import { checkCheckbox } from './steps/check-checkbox.js';
import { savePermission, closeProcessingDialog } from './steps/save.js';

export interface RunOptions {
  dryRun?: boolean;
  resumeState?: RunState;
  onProgress?: (msg: string) => void;
}

function log(msg: string) { process.stdout.write(msg + '\n'); }
function ok(msg: string) { log(chalk.green('  ✓ ') + msg); }
function warn(msg: string) { log(chalk.yellow('  ! ') + msg); }
function fail(msg: string) { log(chalk.red('  ✗ ') + msg); }
function info(msg: string) { log(chalk.cyan('  → ') + msg); }

function recordStep(pState: PermissionRunState, step: string, result: StepResult) {
  if (result.strategy) pState.strategies[step] = result.strategy;
  if (!result.success && result.error) pState.errors.push(`${step}: ${result.error}`);
}

// Run the full permission workflow for a single permission.
async function processPermission(
  perm: Config['permissions'][0],
  pState: PermissionRunState,
  bridge: HubBridge,
  tabId: number,
  patterns: PatternExecutor,
  config: Config,
  options: RunOptions,
): Promise<void> {
  const prefix = chalk.bold(`[${perm.id}]`);
  log(`\n${prefix}`);

  if (options.dryRun) {
    info(`DRY RUN: would open modal '${perm.uiLabel}', fill ${perm.description.length} chars, ${perm.video ? `inject ${perm.video}.mp4` : 'no video'}, save`);
    pState.complete = true;
    return;
  }

  // 1. Open modal
  if (!pState.modalOpened) {
    info(`Opening modal for '${perm.uiLabel}'...`);
    const r = await openModal(bridge, tabId, patterns, perm.uiLabel);
    recordStep(pState, 'openModal', r);
    if (!r.success) {
      fail(`Could not open modal (${r.error ?? r.strategy})`);
      saveFailure(pState.id, 'openModal', perm.id, r.error ?? r.strategy ?? 'unknown');
      return;
    }
    pState.modalOpened = true;
    ok(`Modal open (${r.strategy}, ${r.elapsed}ms)`);
  }

  // 2. Start video injection immediately (runs concurrently with description + checkbox)
  let injectionPromise: Promise<StepResult> | null = null;
  if (perm.video && !pState.videoInjected) {
    const filePath = config.videos[perm.video];
    if (!filePath || !existsSync(filePath)) {
      warn(`Video file not found for key '${perm.video}': ${filePath ?? 'undefined'}. Skipping video.`);
    } else {
      const hasInput = await waitForFileInput(bridge, tabId, patterns, 3_000);
      if (hasInput) {
        info(`Starting injection of ${perm.video}.mp4 in background...`);
        injectionPromise = startVideoInjection(bridge, tabId, patterns, filePath, `${perm.video}.mp4`);
        pState.videoStarted = true;
      } else {
        warn('No file input found in modal - permission may not require video');
      }
    }
  }

  // 3. Fill description while injection runs
  if (!pState.descriptionFilled) {
    info(`Filling description (${perm.description.length} chars)...`);
    const r = await fillDescription(bridge, tabId, patterns, perm.description);
    recordStep(pState, 'fillDescription', r);
    if (!r.success) { fail(`Description fill failed: ${r.error}`); }
    else { pState.descriptionFilled = true; ok(`Description filled (${r.strategy})`); }
  }

  // 4. Check checkbox while injection may still be running
  if (!pState.checkboxChecked) {
    const r = await checkCheckbox(bridge, tabId, patterns);
    recordStep(pState, 'checkCheckbox', r);
    if (!r.success) { warn(`Checkbox: ${r.error ?? r.strategy}`); }
    else { pState.checkboxChecked = true; ok(`Checkbox checked (${r.strategy})`); }
  }

  // 5. Wait for injection to finish before saving
  if (injectionPromise) {
    info('Waiting for video injection to complete...');
    const r = await injectionPromise;
    recordStep(pState, 'injectVideo', r);
    if (!r.success) {
      fail(`Video injection failed: ${r.error}`);
      saveFailure(pState.id, 'injectVideo', perm.id, r.error ?? 'unknown', r.data);
    } else {
      const d = r.data as { chunks: number; bytes: number } | undefined;
      pState.videoInjected = true;
      ok(`Video injected - ${d?.chunks ?? '?'} chunks, ${((d?.bytes ?? 0) / 1024 / 1024).toFixed(1)}MB (${r.elapsed}ms)`);
    }
  }

  // 6. Save
  if (!pState.saved) {
    info('Saving...');
    const r = await savePermission(bridge, tabId, patterns);
    recordStep(pState, 'save', r);
    if (!r.success) { fail(`Save failed: ${r.error}`); return; }
    pState.saved = true;
    ok(`Saved (${r.strategy})`);
  }

  // 7. Close the "Processing Video" dialog
  await closeProcessingDialog(bridge, tabId, patterns);

  pState.complete = true;
  ok(chalk.bold('Complete'));
}

// Main batch loop. Processes all pending permissions in config order.
export async function runBatch(
  config: Config,
  patterns: PatternExecutor,
  options: RunOptions = {},
): Promise<RunState> {
  const permIds = config.permissions.map(p => p.id);
  const state: RunState = options.resumeState ?? createRunState(config.tabId, permIds);

  // Merge any new permissions from config that aren't in the loaded state
  for (const id of permIds) {
    if (!state.permissions[id]) state.permissions[id] = blankPermissionState(id);
  }

  const pending = config.permissions.filter(p => !state.permissions[p.id].complete);
  log(chalk.bold(`\nRunning ${pending.length} permissions (${config.permissions.length - pending.length} already complete)`));

  if (!options.dryRun) {
    const bridge = new HubBridge();
    try {
      info(`Connecting to hub at ${config.hubHost}:${config.hubPort}...`);
      await bridge.connect(config.hubHost, config.hubPort);
      ok(`Connected as ${bridge.sessionId}`);

      for (const perm of pending) {
        const pState = state.permissions[perm.id];
        try {
          await processPermission(perm, pState, bridge, config.tabId, patterns, config, options);
        } catch (err) {
          fail(`Unexpected error: ${(err as Error).message}`);
          pState.errors.push(`runner: ${(err as Error).message}`);
          saveFailure(state.runId, 'runner', perm.id, (err as Error).message);
        }
        saveRunState(state);
      }
    } finally {
      bridge.disconnect();
    }
  } else {
    // Dry run: no bridge needed - processPermission exits early in dryRun mode
    const fakeBridge = null as unknown as HubBridge;
    for (const perm of pending) {
      const pState = state.permissions[perm.id];
      await processPermission(perm, pState, fakeBridge, config.tabId, patterns, config, options);
    }
  }

  // Print fallback report - any non-primary strategies that fired indicate stale patterns
  const fallbacks = patterns.fallbackReport();
  if (Object.keys(fallbacks).length > 0) {
    log(chalk.yellow('\nFallback strategies used (primaries may be stale):'));
    for (const [pattern, strategies] of Object.entries(fallbacks)) {
      log(chalk.yellow(`  ${pattern}: ${strategies.join(', ')}`));
    }
  }

  const summary = runSummary(state);
  log(chalk.bold(`\nRun complete: ${summary.complete}/${summary.total} done, ${summary.failed} failed`));
  return state;
}
