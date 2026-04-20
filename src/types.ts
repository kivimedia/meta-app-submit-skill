export interface Permission {
  id: string;
  uiLabel: string;      // exact text after "How will this app use " in Meta portal
  description: string;
  video: 'ads' | 'biz' | null;  // null = no video upload section for this permission
}

export interface Config {
  tabId: number;
  hubPort: number;
  hubHost: string;
  videos: Record<string, string>;  // 'ads' -> absolute file path, 'biz' -> ...
  permissions: Permission[];
}

// Result of a single step execution
export interface StepResult {
  success: boolean;
  strategy: string;     // which strategy (primary/fallback-N) was used
  elapsed: number;      // ms
  error?: string;
  data?: unknown;
}

// Per-permission run tracking
export interface PermissionRunState {
  id: string;
  modalOpened: boolean;
  descriptionFilled: boolean;
  videoStarted: boolean;
  videoInjected: boolean;
  checkboxChecked: boolean;
  saved: boolean;
  complete: boolean;
  errors: string[];
  strategies: Record<string, string>;  // stepName -> strategyUsed
}

export interface RunState {
  runId: string;
  startedAt: string;
  tabId: number;
  permissions: Record<string, PermissionRunState>;
}

// A single DOM strategy (primary or fallback)
export interface Strategy {
  id: string;        // 'primary' | 'fallback-1' | 'fallback-2' ...
  js: string;        // JS expression to evaluate in the tab. Must return truthy on success.
  description: string;
}

// A named pattern with multiple strategies, tried in order
export interface Pattern {
  description: string;
  strategies: Strategy[];
}

export interface SelectorsConfig {
  version: string;
  lastVerified: string;  // ISO date - when these patterns were last confirmed working
  patterns: Record<string, Pattern>;
}

// Diagnose result: per-pattern health
export interface DiagnoseResult {
  pattern: string;
  ok: boolean;
  strategy?: string;
  error?: string;
  elapsed: number;
}
