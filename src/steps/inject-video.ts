import { HubBridge } from '../bridge.js';
import { PatternExecutor } from '../patterns.js';
import { StepResult } from '../types.js';

// Returns immediately with a Promise<StepResult> so the caller can do other work
// (fill description, check checkbox) while injection runs.
// The injection itself completes in ~2 seconds for a 7.7MB file.
export function startVideoInjection(
  bridge: HubBridge,
  tabId: number,
  _patterns: PatternExecutor,
  filePath: string,
  videoName: string,
): Promise<StepResult> {
  const t0 = Date.now();
  return bridge.injectFile(tabId, filePath, videoName).then(result => ({
    success: result.bytes > 0,
    strategy: 'hub-inject',
    elapsed: Date.now() - t0,
    data: { chunks: result.chunks, bytes: result.bytes },
  })).catch(err => ({
    success: false,
    strategy: 'hub-inject',
    elapsed: Date.now() - t0,
    error: (err as Error).message,
  }));
}

// Verify file input is present before starting injection.
export async function waitForFileInput(
  bridge: HubBridge,
  tabId: number,
  patterns: PatternExecutor,
  timeoutMs = 5_000,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const state = await patterns.query(bridge, tabId, 'fileInputReady');
    if (state === 'ready') return true;
    await sleep(300);
  }
  return false;
}

function sleep(ms: number) { return new Promise(r => setTimeout(r, ms)); }
