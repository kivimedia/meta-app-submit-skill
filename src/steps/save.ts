import { HubBridge } from '../bridge.js';
import { PatternExecutor } from '../patterns.js';
import { StepResult } from '../types.js';

export async function savePermission(
  bridge: HubBridge,
  tabId: number,
  patterns: PatternExecutor,
): Promise<StepResult> {
  const t0 = Date.now();
  const result = await patterns.run(bridge, tabId, 'save');
  // Give Meta's React state a moment to process
  await sleep(800);
  return {
    success: result.value === 'clicked' || result.value === 'clicked_fallback',
    strategy: result.strategy,
    elapsed: Date.now() - t0,
  };
}

export async function closeProcessingDialog(
  bridge: HubBridge,
  tabId: number,
  patterns: PatternExecutor,
): Promise<StepResult> {
  const t0 = Date.now();
  // Processing dialog may take a moment to appear
  await sleep(1_000);
  try {
    const result = await patterns.run(bridge, tabId, 'closeProcessingDialog');
    return { success: true, strategy: result.strategy, elapsed: Date.now() - t0 };
  } catch {
    // Dialog may not appear for permissions without video - that's fine
    return { success: true, strategy: 'no-dialog', elapsed: Date.now() - t0 };
  }
}

function sleep(ms: number) { return new Promise(r => setTimeout(r, ms)); }
