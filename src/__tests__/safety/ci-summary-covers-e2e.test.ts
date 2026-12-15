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
  env?: Record<string, string>;
};
type Job = { name?: string; needs?: string[]; if?: string; steps?: Step[] };
type Workflow = { on?: Record<string, unknown>; jobs: Record<string, Job> };

const root = process.cwd();
const workflowsDir = path.join(root, '.github/workflows');
const ci = parse(readFileSync(path.join(workflowsDir, 'ci.yml'), 'utf8')) as Workflow;
const summary = ci.jobs['ci-summary'];
const summaryStep = (summary.steps ?? []).find((s) => s.run?.includes('exit 1'));
const e2eJobId = Object.keys(ci.jobs).find((id) => ci.jobs[id].name === 'Playwright smoke suite');
const e2e = ci.jobs[e2eJobId ?? ''];
const neededJob = (expr: string) => /needs\.([\w-]+)\.result/.exec(expr)?.[1];
const runsAlways = (job: Job) => /^(\$\{\{\s*)?always\(\)(\s*\}\})?$/.test(job.if?.trim() ?? '');

const GUARD = 'Require a passing IOC scan';
const guard = (job: Job) => job.steps?.find((s) => s.name === GUARD);
// Either key would let the job pass with the guard skipped or ignored.
function requireGuard(job: Job): Step {
  const steps = (job.steps ?? []).filter((s) => s.name === GUARD);
  if (steps.length !== 1)
    throw new Error(`expected one step named "${GUARD}", found ${steps.length}`);
  for (const key of ['if', 'continue-on-error'] as const) {
    if (key in steps[0]) throw new Error(`"${GUARD}" must not set ${key}:`);
  }
  return steps[0];
}
const withSteps = (steps: Step[]): Job => ({ ...e2e, steps });

// Runs `step` with every `needs.<job>.result` set to success except the ones in `overrides`.
function runStep(step: Step | undefined, overrides: Record<string, string>) {
  if (!step?.run) throw new Error('step has no run script');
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
    expect(summary.needs).toContain(e2eJobId);
    const checked = Object.values(summaryStep?.env ?? {}).map(neededJob);
    for (const job of summary.needs ?? []) {
      expect(checked, `${job} has no result variable`).toContain(job);
      for (const result of ['failure', 'cancelled', 'skipped']) {
        expect(runStep(summaryStep, { [job]: result }).status, `${job}=${result}`).not.toBe(0);
      }
    }
  });

  it('a check named exactly "Playwright smoke suite" always reports on PRs to main', () => {
    expect(e2eJobId).toBeDefined();
    // A skipped required check counts as passing, so the job must never skip.
    expect(runsAlways(e2e)).toBe(true);
    const pr = ci.on?.pull_request as { branches?: string[]; paths?: unknown } | undefined;
    expect(pr?.branches).toContain('main');
    expect(pr?.paths).toBeUndefined();
  });

  it('when the IOC scan fails, is skipped or cancelled, the Playwright smoke suite fails', () => {
    expect(e2e.needs).toEqual(['supply-chain-ioc-scan']);
    const gate = requireGuard(e2e);
    expect(runStep(gate, {}).status).toBe(0);
    for (const result of ['failure', 'cancelled', 'skipped']) {
      expect(runStep(gate, { 'supply-chain-ioc-scan': result }).status, result).not.toBe(0);
    }
  });

  it('when I add continue-on-error: true or an if: to the guard step, the guard check fails', () => {
    const others = (e2e.steps ?? []).filter((s) => s.name !== GUARD);
    for (const patch of [{ 'continue-on-error': true }, { if: 'always()' }]) {
      const job = withSteps([{ ...guard(e2e), ...patch }, ...others]);
      expect(() => requireGuard(job), JSON.stringify(patch)).toThrow(/must not set/);
    }
  });

  it('when I insert a step before the guard, the guard is still found by name', () => {
    const job = withSteps([{ name: 'Inserted', run: 'true' }, ...(e2e.steps ?? [])]);
    expect(requireGuard(job).name).toBe(GUARD);
    const dup = withSteps([{ ...guard(e2e), 'continue-on-error': true }, ...(e2e.steps ?? [])]);
    expect(() => requireGuard(dup)).toThrow(/expected one step/);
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
