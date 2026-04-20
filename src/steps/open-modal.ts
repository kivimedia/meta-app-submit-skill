import { HubBridge } from '../bridge.js';
import { PatternExecutor } from '../patterns.js';
import { StepResult } from '../types.js';

export async function openModal(
  bridge: HubBridge,
  tabId: number,
  patterns: PatternExecutor,
  uiLabel: string,
): Promise<StepResult> {
  const t0 = Date.now();

  // Check if modal is already open (resume case)
  const currentState = await patterns.query(bridge, tabId, 'modalIsOpen');
  if (currentState === 'open') {
    return { success: true, strategy: 'already-open', elapsed: Date.now() - t0 };
  }

  const result = await patterns.run(bridge, tabId, 'openModal', { LABEL: uiLabel });

  // Wait up to 5s for modal to appear
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const modalState = await patterns.query(bridge, tabId, 'modalIsOpen');
    if (modalState === 'open') break;
    await sleep(300);
  }

  return { success: result.value === 'clicked', strategy: result.strategy, elapsed: Date.now() - t0 };
}

function sleep(ms: number) { return new Promise(r => setTimeout(r, ms)); }
