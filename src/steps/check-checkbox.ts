import { HubBridge } from '../bridge.js';
import { PatternExecutor } from '../patterns.js';
import { StepResult } from '../types.js';

export async function checkCheckbox(
  bridge: HubBridge,
  tabId: number,
  patterns: PatternExecutor,
): Promise<StepResult> {
  const t0 = Date.now();
  const result = await patterns.run(bridge, tabId, 'checkCheckbox');
  return {
    success: result.value === 'checked' || result.value === 'already_checked',
    strategy: result.strategy,
    elapsed: Date.now() - t0,
  };
}
