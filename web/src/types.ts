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
  presets: ConfigPreset[];
}
