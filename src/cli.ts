#!/usr/bin/env node
import { Command } from 'commander';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import chalk from 'chalk';
import { Config, Permission } from './types.js';
import { PatternExecutor } from './patterns.js';
import { runBatch } from './runner.js';
import { auditTab, diagnosePatterns } from './auditor.js';
import { loadResumeableRun, saveRunState } from './state.js';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const ROOT = resolve(__dirname, '..');

function loadConfig(tabId?: number): Config {
  const permissionsPath = join(ROOT, 'config', 'permissions.json');
  const permissions = JSON.parse(readFileSync(permissionsPath, 'utf-8')) as Permission[];

  // Load video paths from env or meta-submit.config.json
  const configPath = join(ROOT, 'meta-submit.config.json');
  const userConfig = existsSync(configPath)
    ? JSON.parse(readFileSync(configPath, 'utf-8')) as Partial<Config>
    : {};

  return {
    tabId: tabId ?? userConfig.tabId ?? 0,
    hubPort: userConfig.hubPort ?? 18765,
    hubHost: userConfig.hubHost ?? '127.0.0.1',
    videos: userConfig.videos ?? {
      ads: process.env['ADS_VIDEO_PATH'] ?? '',
      biz: process.env['BIZ_VIDEO_PATH'] ?? '',
    },
    permissions: userConfig.permissions ?? permissions,
  };
}

function loadPatterns(): PatternExecutor {
  return new PatternExecutor(join(ROOT, 'patterns', 'selectors.json'));
}

const program = new Command();
program
  .name('meta-submit')
  .description('Automate Meta App Review submissions')
  .version('1.0.0');

// ── run ──────────────────────────────────────────────────────────────────────
program
  .command('run')
  .description('Run the full batch permission workflow')
  .requiredOption('--tab <id>', 'Browser tab ID to automate', parseInt)
  .option('--dry-run', 'Print what would happen without doing it')
  .option('--resume', 'Resume the most recent incomplete run for this tab')
  .option('--only <ids>', 'Comma-separated permission IDs to process (skips all others)')
  .action(async (opts: { tab: number; dryRun?: boolean; resume?: boolean; only?: string }) => {
    const config = loadConfig(opts.tab);
    const patterns = loadPatterns();

    if (opts.only) {
      const ids = new Set(opts.only.split(',').map(s => s.trim()));
      config.permissions = config.permissions.filter(p => ids.has(p.id));
      console.log(chalk.cyan(`Filtering to ${config.permissions.length} permission(s): ${[...ids].join(', ')}`));
    }

    let resumeState = undefined;
    if (opts.resume) {
      resumeState = loadResumeableRun(opts.tab) ?? undefined;
      if (resumeState) console.log(chalk.cyan(`Resuming run ${resumeState.runId} from ${resumeState.startedAt}`));
      else console.log(chalk.yellow('No resumable run found - starting fresh'));
    }

    const state = await runBatch(config, patterns, { dryRun: opts.dryRun, resumeState });
    const path = saveRunState(state);
    console.log(chalk.dim(`\nRun state saved to ${path}`));
  });

// ── audit ─────────────────────────────────────────────────────────────────────
program
  .command('audit')
  .description('Scan the live tab and report which permissions still need work')
  .requiredOption('--tab <id>', 'Browser tab ID to scan', parseInt)
  .action(async (opts: { tab: number }) => {
    await auditTab(loadConfig(opts.tab), loadPatterns());
  });

// ── diagnose ──────────────────────────────────────────────────────────────────
program
  .command('diagnose')
  .description('Test each DOM pattern against the live tab and report health')
  .requiredOption('--tab <id>', 'Browser tab ID', parseInt)
  .action(async (opts: { tab: number }) => {
    await diagnosePatterns(loadConfig(opts.tab), loadPatterns());
  });

// ── update-pattern ────────────────────────────────────────────────────────────
program
  .command('update-pattern <pattern> <strategy> <js>')
  .description('Update a DOM pattern strategy in selectors.json without touching source code')
  .addHelpText('after', '\nExample: meta-submit update-pattern save primary "document.querySelector(\'[data-testid=save]\').click(); \'clicked\'"')
  .action((pattern: string, strategy: string, js: string) => {
    const patterns = loadPatterns();
    patterns.updateStrategy(pattern, strategy, js);
    console.log(chalk.green(`Updated ${pattern}.${strategy} in selectors.json`));
  });

// ── init ──────────────────────────────────────────────────────────────────────
program
  .command('init')
  .description('Generate a meta-submit.config.json for this project')
  .requiredOption('--tab <id>', 'Browser tab ID', parseInt)
  .option('--ads-video <path>', 'Absolute path to ads demo video (MP4)')
  .option('--biz-video <path>', 'Absolute path to WhatsApp Business demo video (MP4)')
  .action((opts: { tab: number; adsVideo?: string; bizVideo?: string }) => {
    const config = {
      tabId: opts.tab,
      hubPort: 18765,
      hubHost: '127.0.0.1',
      videos: {
        ads: opts.adsVideo ?? '/path/to/ads-demo.mp4',
        biz: opts.bizVideo ?? '/path/to/biz-demo.mp4',
      },
    };
    writeFileSync('meta-submit.config.json', JSON.stringify(config, null, 2));
    console.log(chalk.green('Created meta-submit.config.json'));
    console.log(chalk.dim('Edit the video paths, then run: meta-submit run --tab ' + opts.tab));
  });

program.parse();
