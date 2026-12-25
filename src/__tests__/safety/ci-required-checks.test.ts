import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

// #1252: CI Summary is gone (owner decision); the ruleset requires the two work jobs directly.
// GitHub treats a skipped required check as passing, so neither job may ever be skipped.
type Step = { run?: string };
type Job = {
  name?: string;
  needs?: unknown;
  if?: unknown;
  'continue-on-error'?: unknown;
  steps?: Step[];
};
type Workflow = { on?: Record<string, unknown>; jobs: Record<string, Job> };

const workflowsDir = path.join(process.cwd(), '.github/workflows');
const ci = parse(readFileSync(path.join(workflowsDir, 'ci.yml'), 'utf8')) as Workflow;

// The "CI gates for main" ruleset matches these exact names. Change this list only together
// with the ruleset, or PRs wait forever on a check that no longer exists.
const REQUIRED = { test: 'Run Tests', 'e2e-smoke': 'Playwright smoke suite' };

describe('CI required checks (#1252)', () => {
  it('the workflow has exactly the two required jobs, with their exact names', () => {
    const jobs = Object.fromEntries(Object.entries(ci.jobs).map(([id, job]) => [id, job.name]));
    expect(jobs).toEqual(REQUIRED);
  });

  it('neither required job can be skipped or ignored', () => {
    for (const id of Object.keys(REQUIRED)) {
      const job = ci.jobs[id];
      for (const key of ['needs', 'if', 'continue-on-error'] as const) {
        expect(job[key], `${id} must not set ${key}`).toBeUndefined();
      }
    }
  });

  it('every pull request runs CI: no branch or path filter on the trigger', () => {
    expect(ci.on).toHaveProperty('pull_request');
    const pr = (ci.on?.pull_request ?? {}) as Record<string, unknown>;
    for (const key of ['branches', 'branches-ignore', 'paths', 'paths-ignore']) {
      expect(pr[key], key).toBeUndefined();
    }
  });

  it('Playwright runs once per PR', () => {
    const runs = readdirSync(workflowsDir)
      .filter((f) => /\.ya?ml$/.test(f))
      .flatMap((f) => {
        const wf = parse(readFileSync(path.join(workflowsDir, f), 'utf8')) as Workflow;
        if (!wf.on || !('pull_request' in wf.on)) return [];
        return Object.values(wf.jobs).filter((j) =>
          (j.steps ?? []).some((s) => s.run?.includes('playwright test')),
        );
      });
    expect(runs).toHaveLength(1);
  });
});
