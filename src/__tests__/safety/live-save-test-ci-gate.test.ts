import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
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
    expect(step.run).toMatch(/npx vitest run /);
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
    writeFileSync(path.join(bin, 'supabase'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    const run = (extra: Record<string, string>) =>
      spawnSync('npx', ['vitest', 'run', FILE], {
        cwd: root,
        env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, ...extra },
        encoding: 'utf8',
        timeout: 60_000,
      });
    expect(run({ REQUIRE_LIVE_STACK: '1' }).status).not.toBe(0);
    // Control: without the flag (Run Tests job) the same file skips and passes.
    expect(run({}).status).toBe(0);
  }, 120_000);
});
