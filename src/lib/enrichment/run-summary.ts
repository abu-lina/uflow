import { appendFileSync } from 'node:fs';

export interface SourceSummary {
  source: string;
  processed: number;
  unchanged: number;
  written: number;
  failed: number;
}

/** One row of the GitHub step summary table; the workflow writes the header. */
export function summaryRow(s: SourceSummary): string {
  return `| ${s.source} | ${s.processed} | ${s.unchanged} | ${s.written} | ${s.failed} |\n`;
}

/** Appends the row when running in GitHub Actions; no-op locally. */
export function appendStepSummary(s: SourceSummary): void {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (file) appendFileSync(file, summaryRow(s));
}
