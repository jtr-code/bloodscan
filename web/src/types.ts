export interface BrokenLink {
  file: string;
  line: number;
  text: string;
  target: string;
}

export interface DebtItem {
  file: string;
  line: number;
  kind: 'TODO' | 'FIXME' | 'HACK' | 'XXX' | 'shortcut' | string;
  text: string;
}

export interface ExtStat {
  ext: string;
  files: number;
  lines: number;
  bytes: number;
}

export interface FileStat {
  path: string;
  lines: number;
  bytes: number;
  ext: string;
}

export interface HandoverChecks {
  has_readme: boolean;
  has_license: boolean;
  has_env_example: boolean;
  has_ci: boolean;
  has_tests: boolean;
  has_lockfile: boolean;
  exposed_secrets: number;
}

export interface ScanReport {
  root: string;
  duration_ms: number;
  total_files: number;
  total_lines: number;
  total_bytes: number;
  skipped_files: number;
  broken_links: BrokenLink[];
  debt_items: DebtItem[];
  extensions: ExtStat[];
  largest_files: FileStat[];
  broken_total?: number;
  debt_total?: number;
  truncated?: boolean;
  handover?: HandoverChecks;
}

export interface ConfigPreset {
  label: string;
  path: string;
}

export interface ScanConfig {
  defaultRoot: string;
  allowRoot: string;
  localScanEnabled?: boolean;
  defaultMode?: 'local' | 'github';
  checkoutUrl?: string;
  stripeCheckoutEnabled?: boolean;
  supportEmail?: string;
  presets: ConfigPreset[];
}
