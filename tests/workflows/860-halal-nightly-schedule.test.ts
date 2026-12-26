import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const wf = readFileSync(
  resolve(process.cwd(), '.github/workflows/enrich-halal-compliance.yml'),
  'utf8',
);

// The nightly and quarterly schedules were removed in #1253; manual runs stay.
describe('#860 halal compliance workflow (manual only since #1253)', () => {
  it('A3: workflow_dispatch keeps mode, provider-id, limit and environment inputs', () => {
    expect(wf).toMatch(/^ {2}workflow_dispatch:/m);
    for (const input of ['mode', 'provider-id', 'limit', 'environment']) {
      expect(wf).toMatch(new RegExp(`^ {6}${input}:`, 'm'));
    }
  });

  it('A3b: runs target production when no environment input exists', () => {
    expect(wf).toMatch(/environment: \$\{\{ inputs\.environment \|\| 'production' \}\}/);
  });

  it('A4: summary reports processed count from the script output', () => {
    expect(wf).toContain('SUMMARY processed=');
    expect(wf).toContain('staged=');
  });
});
