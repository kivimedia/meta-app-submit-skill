import chalk from 'chalk';
import { HubBridge } from './bridge.js';
import { PatternExecutor } from './patterns.js';
import { Config } from './types.js';

// Pre-run audit: scans the live Meta portal tab and reports which permissions
// are already complete vs. still need work. Run this before runBatch to understand state.
export async function auditTab(
  config: Config,
  patterns: PatternExecutor,
): Promise<void> {
  const bridge = new HubBridge();
  try {
    await bridge.connect(config.hubHost, config.hubPort);
    console.log(chalk.cyan('Connected. Scanning tab...'));

    const pending = await patterns.query(bridge, config.tabId, 'countPending');
    console.log(`\nPermissions with 'Get started' (not yet opened): ${chalk.bold(pending)}`);

    const modalState = await patterns.query(bridge, config.tabId, 'modalIsOpen');
    console.log(`Modal currently open: ${chalk.bold(modalState)}`);

    const fileInput = await patterns.query(bridge, config.tabId, 'fileInputReady');
    console.log(`File input present: ${chalk.bold(fileInput)}`);

    console.log(chalk.bold('\nPattern health (read-only checks):'));
    const diagnoseResults = await patterns.diagnose(bridge, config.tabId);
    for (const r of diagnoseResults) {
      const icon = r.ok ? chalk.green('✓') : chalk.red('✗');
      const strategy = r.strategy ? chalk.dim(` [${r.strategy}]`) : '';
      const err = r.error ? chalk.red(` - ${r.error}`) : '';
      console.log(`  ${icon} ${r.pattern}${strategy}${err} ${chalk.dim(`${r.elapsed}ms`)}`);
    }

    const stale = diagnoseResults.filter(r => r.strategy && r.strategy.startsWith('fallback'));
    if (stale.length > 0) {
      console.log(chalk.yellow(`\n${stale.length} pattern(s) using fallback strategies - primaries may need updating`));
    }
  } finally {
    bridge.disconnect();
  }
}

// Diagnose run: test each pattern and report health without running the full workflow.
export async function diagnosePatterns(
  config: Config,
  patterns: PatternExecutor,
): Promise<void> {
  const bridge = new HubBridge();
  try {
    await bridge.connect(config.hubHost, config.hubPort);
    console.log(chalk.cyan(`Pattern file: ${patterns.version} (last verified: ${patterns.lastVerified})\n`));

    const results = await patterns.diagnose(bridge, config.tabId);
    let failures = 0;
    for (const r of results) {
      const icon = r.ok ? chalk.green('✓') : chalk.red('✗');
      if (!r.ok) failures++;
      console.log(`${icon} ${chalk.bold(r.pattern.padEnd(30))} ${r.strategy ?? 'FAILED'} ${chalk.dim(`${r.elapsed}ms`)}${r.error ? chalk.red(` - ${r.error}`) : ''}`);
    }
    console.log(`\n${results.length - failures} passing, ${failures} failing`);
    if (failures > 0) {
      console.log(chalk.yellow('Fix failing patterns with: meta-submit update-pattern <pattern> <strategy> "<new JS>"'));
    }
  } finally {
    bridge.disconnect();
  }
}
