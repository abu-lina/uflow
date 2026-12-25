import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

// #1030: CI Summary must cover the Playwright smoke suite, which now lives in ci.yml.
type Step = {
  name?: string;
  run?: string;
  if?: string;
  'continue-on-error'?: unknown;
  shell?: string;
  env?: Record<string, string>;
};
type Job = {
  name?: string;
  needs?: string[];
  if?: string;
  'continue-on-error'?: unknown;
  steps?: Step[];
};
type Workflow = { on?: Record<string, unknown>; jobs: Record<string, Job> };

const root = process.cwd();
const workflowsDir = path.join(root, '.github/workflows');
const ci = parse(readFileSync(path.join(workflowsDir, 'ci.yml'), 'utf8')) as Workflow;
function requireJob(id: string): Job {
  const job = ci.jobs[id];
  if (!job) throw new Error(`ci.yml has no job "${id}"`);
  return job;
}
// Each key lets a step be skipped, ignored or run by a no-op shell.
function requireStep(job: Job, label: string, match: (s: Step) => boolean): Step {
  const steps = (job.steps ?? []).filter(match);
  if (steps.length !== 1) throw new Error(`expected one ${label} step, found ${steps.length}`);
  for (const key of ['if', 'continue-on-error', 'shell'] as const) {
    if (key in steps[0]) throw new Error(`${label} step must not set ${key}:`);
  }
  return steps[0];
}
const E2E = 'e2e-smoke';
const summary = requireJob('ci-summary');
const e2e = requireJob(E2E);
const summaryStep = requireStep(summary, 'CI Summary', (s) => !!s.run?.includes('exit 1'));
const neededJob = (expr: string) => /needs\.([\w-]+)\.result/.exec(expr)?.[1];
const runsAlways = (job: Job) => /^(\$\{\{\s*)?always\(\)(\s*\}\})?$/.test(job.if?.trim() ?? '');

// Runs `step` with every `needs.<job>.result` set to success except the ones in `overrides`.
function runStep(step: Step, overrides: Record<string, string>) {
  if (!step.run) throw new Error('step has no run script');
  const env: typeof process.env = { ...process.env, GITHUB_STEP_SUMMARY: '/dev/null' };
  for (const [name, expr] of Object.entries(step.env ?? {})) {
    const job = neededJob(expr);
    env[name] = job ? (overrides[job] ?? 'success') : expr;
  }
  return spawnSync('bash', ['-e', '-c', step.run], { env, encoding: 'utf8' });
}

describe('CI Summary covers the Playwright smoke suite (#1030)', () => {
  it('when all jobs pass, CI Summary is green', () => {
    expect(runStep(summaryStep, {}).status).toBe(0);
  });

  it('when any needed job, including Playwright, fails, is skipped or cancelled, CI Summary is red', () => {
    expect(runsAlways(summary)).toBe(true);
    expect(summary.needs).toContain(E2E);
    const checked = Object.values(summaryStep.env ?? {}).map(neededJob);
    for (const job of summary.needs ?? []) {
      expect(checked, `${job} has no result variable`).toContain(job);
      for (const result of ['failure', 'cancelled', 'skipped']) {
        expect(runStep(summaryStep, { [job]: result }).status, `${job}=${result}`).not.toBe(0);
      }
    }
  });

  it('the required checks keep their exact names and never set job-level continue-on-error', () => {
    // The ruleset waits on these names; a rename would leave it waiting forever.
    expect(summary.name).toBe('CI Summary');
    expect(e2e.name).toBe('Playwright smoke suite');
    for (const id of [E2E, 'test', 'ci-summary']) {
      expect(requireJob(id)['continue-on-error'], id).toBeUndefined();
    }
  });

  it('the Playwright smoke suite always reports on PRs to main', () => {
    // A skipped required check counts as passing, so the job must never skip: it needs no other
    // job and has no if:. The IOC scan is its own first step (#1252, ci-minutes.test.ts).
    expect(e2e.needs).toBeUndefined();
    expect(e2e.if).toBeUndefined();
    const pr = ci.on?.pull_request as { branches?: string[]; paths?: unknown } | undefined;
    expect(pr?.branches).toContain('main');
    expect(pr?.paths).toBeUndefined();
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
