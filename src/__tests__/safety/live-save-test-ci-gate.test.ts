import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

// #1384: the #1370 live save test (real edit-provider route + admin_update_provider RPC) runs in CI.
type Step = {
  name?: string;
  run?: string;
  env?: Record<string, string>;
  if?: unknown;
  'continue-on-error'?: unknown;
};
type Job = { name?: string; if?: unknown; 'continue-on-error'?: unknown; steps?: Step[] };
type Workflow = { jobs: Record<string, Job> };

const root = process.cwd();
const ci = parse(readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8')) as Workflow;
const FILE = 'src/__tests__/integration/admin-edit-provider-geocode-1370.test.ts';

describe('live save test in CI (#1384)', () => {
  const found = Object.values(ci.jobs).flatMap((job) =>
    (job.steps ?? []).filter((s) => s.run?.includes(FILE)).map((step) => ({ job, step })),
  );

  // Runs on every PR, which covers every PR that touches the edit-provider save path.
  it('on every PR, CI runs the live save test against the smoke job local Supabase and fails the PR if it fails', () => {
    expect(found).toHaveLength(1);
    const [{ job, step }] = found;
    expect(job.name).toBe('Playwright smoke suite');
    // Exact command: no `|| true` or anything else that could swallow the exit code.
    expect(step.run?.trim()).toBe(`npx vitest run ${FILE}`);
    for (const key of ['if', 'continue-on-error'] as const) {
      expect(step[key], key).toBeUndefined();
      expect(job[key], key).toBeUndefined();
    }
    // After the stack is up, so the test finds it.
    const names = (job.steps ?? []).map((s) => s.name);
    const wait = names.indexOf('Wait for local Supabase');
    expect(wait).toBeGreaterThanOrEqual(0);
    expect(names.indexOf(step.name)).toBeGreaterThan(wait);
  });

  it('in CI a missing local stack fails the step instead of passing as a skip', () => {
    expect(found[0]?.step.env?.REQUIRE_LIVE_STACK).toBe('1');
    // A `supabase` that fails stands in for a stack the gate cannot find; no DB is touched.
    const bin = mkdtempSync(path.join(tmpdir(), 'no-supabase-1384-'));
    try {
      writeFileSync(path.join(bin, 'supabase'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
      const run = (flag: boolean) => {
        const env: Record<string, string | undefined> = {
          ...process.env,
          PATH: `${bin}${path.delimiter}${process.env.PATH}`,
        };
        if (flag) env.REQUIRE_LIVE_STACK = '1';
        else delete env.REQUIRE_LIVE_STACK;
        const r = spawnSync('npx', ['vitest', 'run', '--reporter=verbose', FILE], {
          cwd: root,
          env,
          encoding: 'utf8',
          timeout: 60_000,
        });
        return { status: r.status, out: stripVTControlCharacters(`${r.stdout}${r.stderr}`) };
      };
      // Exit 1 from the flag assertion itself, not a timeout (status null) or npx failing to start.
      const flagged = run(true);
      expect(flagged.status, flagged.out).toBe(1);
      expect(flagged.out).toContain('REQUIRE_LIVE_STACK set but no local stack');
      // Control (Run Tests job, no flag): the skip test ran and passed.
      const control = run(false);
      expect(control.status, control.out).toBe(0);
      expect(control.out).toMatch(
        /✓ .*#1370 live geocode-on-save tests skipped: no local Supabase stack/,
      );
    } finally {
      rmSync(bin, { recursive: true, force: true });
    }
  }, 120_000);
});
