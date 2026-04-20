import { HubBridge } from '../bridge.js';
import { PatternExecutor } from '../patterns.js';
import { StepResult } from '../types.js';

export async function fillDescription(
  bridge: HubBridge,
  tabId: number,
  patterns: PatternExecutor,
  text: string,
): Promise<StepResult> {
  const t0 = Date.now();

  // Escape single quotes in the description for safe JS string interpolation.
  // The pattern uses function-call syntax so the text is passed as an argument.
  const safeText = text.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

  const result = await patterns.run(bridge, tabId, 'fillDescription', { TEXT: safeText });

  return {
    success: result.value.startsWith('filled'),
    strategy: result.strategy,
    elapsed: Date.now() - t0,
    data: { chars: parseInt(result.value.split(':')[1] ?? '0') },
  };
}
