import { readFileSync, writeFileSync } from 'node:fs';
import { SelectorsConfig, DiagnoseResult } from './types.js';
import { HubBridge } from './bridge.js';

// Loads patterns/selectors.json and executes strategies with automatic fallback.
// When a fallback fires instead of the primary, it logs which one - a signal that
// the primary pattern is stale and should be updated.
export class PatternExecutor {
  private config: SelectorsConfig;
  private configPath: string;

  // strategyUsageLog[patternKey][strategyId]++ each time that strategy fires
  readonly strategyUsageLog: Record<string, Record<string, number>> = {};

  constructor(configPath: string) {
    this.configPath = configPath;
    this.config = JSON.parse(readFileSync(configPath, 'utf-8')) as SelectorsConfig;
  }

  get version() { return this.config.version; }
  get lastVerified() { return this.config.lastVerified; }

  // Run a pattern by key, substituting {{KEY}} template vars.
  // Tries strategies in order; returns on first success.
  async run(
    bridge: HubBridge,
    tabId: number,
    patternKey: string,
    vars: Record<string, string> = {},
    successPrefixes = ['clicked', 'filled', 'checked', 'closed', 'open', 'ready', 'already'],
  ): Promise<{ value: string; strategy: string }> {
    const pattern = this.config.patterns[patternKey];
    if (!pattern) throw new Error(`Unknown pattern: ${patternKey}`);

    const errors: string[] = [];
    for (const strategy of pattern.strategies) {
      const js = this.interpolate(strategy.js, vars);
      try {
        const result = await bridge.execJS(tabId, js);
        const val = result.value;
        const ok = val !== 'null' && val !== 'false' && val !== '' &&
          (successPrefixes.some(s => val.startsWith(s)) || /^\d+$/.test(val));
        if (ok) {
          this.logStrategy(patternKey, strategy.id);
          return { value: val, strategy: strategy.id };
        }
        errors.push(`${strategy.id}: returned '${val}'`);
      } catch (e) {
        errors.push(`${strategy.id}: threw ${(e as Error).message}`);
      }
    }

    throw new Error(`All strategies failed for '${patternKey}': ${errors.join('; ')}`);
  }

  // Run a pattern for its raw return value without success-checking (for queries).
  async query(
    bridge: HubBridge,
    tabId: number,
    patternKey: string,
    vars: Record<string, string> = {},
  ): Promise<string> {
    const pattern = this.config.patterns[patternKey];
    if (!pattern) throw new Error(`Unknown pattern: ${patternKey}`);
    const js = this.interpolate(pattern.strategies[0].js, vars);
    const result = await bridge.execJS(tabId, js);
    return result.value;
  }

  private interpolate(js: string, vars: Record<string, string>): string {
    let out = js;
    for (const [k, v] of Object.entries(vars)) {
      // Simple template substitution - vars must not contain JS injection characters
      out = out.replaceAll(`{{${k}}}`, v);
    }
    return out;
  }

  private logStrategy(patternKey: string, strategyId: string) {
    if (!this.strategyUsageLog[patternKey]) this.strategyUsageLog[patternKey] = {};
    this.strategyUsageLog[patternKey][strategyId] = (this.strategyUsageLog[patternKey][strategyId] ?? 0) + 1;
  }

  // Test each pattern against a live tab without performing real actions.
  // Returns a health report. Patterns requiring fallbacks signal stale primaries.
  async diagnose(bridge: HubBridge, tabId: number): Promise<DiagnoseResult[]> {
    const results: DiagnoseResult[] = [];
    for (const [key, pattern] of Object.entries(this.config.patterns)) {
      const t0 = Date.now();
      let ok = false, strategy: string | undefined, error: string | undefined;
      for (const s of pattern.strategies) {
        // Skip patterns that mutate state (we only diagnose read-only patterns here)
        const isMutating = ['openModal', 'save', 'checkCheckbox', 'submitButton',
          'confirmSubmitCheckbox', 'confirmSubmitButton', 'closeProcessingDialog'].includes(key);
        if (isMutating) {
          ok = true; strategy = 'skipped-mutating'; break;
        }
        try {
          const res = await bridge.execJS(tabId, s.js, 10_000);
          if (res.value !== 'null' && res.value !== '') {
            ok = true; strategy = s.id; break;
          }
        } catch (e) {
          error = (e as Error).message;
        }
      }
      results.push({ pattern: key, ok, strategy, error, elapsed: Date.now() - t0 });
    }
    return results;
  }

  // Overwrite a specific strategy JS in the config file on disk.
  // How broken patterns get fixed without touching source code.
  updateStrategy(patternKey: string, strategyId: string, newJs: string) {
    const pattern = this.config.patterns[patternKey];
    if (!pattern) throw new Error(`Unknown pattern: ${patternKey}`);
    const strategy = pattern.strategies.find(s => s.id === strategyId);
    if (!strategy) throw new Error(`Unknown strategy ${strategyId} in ${patternKey}`);
    strategy.js = newJs;
    this.config.lastVerified = new Date().toISOString().slice(0, 10);
    writeFileSync(this.configPath, JSON.stringify(this.config, null, 2));
  }

  // Which fallback strategies fired this run (non-empty = primaries need updating).
  fallbackReport(): Record<string, string[]> {
    const report: Record<string, string[]> = {};
    for (const [pattern, strategies] of Object.entries(this.strategyUsageLog)) {
      const fallbacks = Object.keys(strategies).filter(s => s !== 'primary');
      if (fallbacks.length > 0) report[pattern] = fallbacks;
    }
    return report;
  }
}
