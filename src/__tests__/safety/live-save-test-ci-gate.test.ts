import { readFileSync } from 'node:fs';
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

  it('when a PR touches the edit-provider save path, CI runs the live save test against the smoke job local Supabase and fails the PR if it fails', () => {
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
    expect(names.indexOf(step.name)).toBeGreaterThan(names.indexOf('Wait for local Supabase'));
  });

  it('in CI a missing local stack fails the step instead of passing as a skip', () => {
    expect(found[0]?.step.env?.REQUIRE_LIVE_STACK).toBe('1');
    const test = readFileSync(path.join(root, FILE), 'utf8');
    expect(test).toContain('process.env.REQUIRE_LIVE_STACK');
  });
});
