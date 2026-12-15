import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

// #1030: CI Summary must cover the Playwright smoke suite, which now lives in ci.yml.
type Step = { run?: string; env?: Record<string, string> };
type Job = { name?: string; needs?: string[]; if?: string; steps?: Step[] };
type Workflow = { on?: Record<string, unknown>; jobs: Record<string, Job> };

const root = process.cwd();
const workflowsDir = path.join(root, '.github/workflows');
const ci = parse(readFileSync(path.join(workflowsDir, 'ci.yml'), 'utf8')) as Workflow;
const summary = ci.jobs['ci-summary'];
const e2eJobId = Object.keys(ci.jobs).find((id) => ci.jobs[id].name === 'Playwright smoke suite');

// Runs the CI Summary check step with every job succeeding except the ones in `overrides`.
function runSummary(overrides: Record<string, string>) {
  const step = (summary.steps ?? []).find((s) => s.run?.includes('exit 1'));
  if (!step?.run) throw new Error('CI Summary has no pass/fail step');
  const env: typeof process.env = {
    ...process.env,
    GITHUB_STEP_SUMMARY: path.join(mkdtempSync(path.join(tmpdir(), 'ci-summary-')), 'summary.md'),
  };
  for (const [name, expr] of Object.entries(step.env ?? {})) {
    const job = /needs\.([\w-]+)\.result/.exec(expr)?.[1];
    env[name] = job ? (overrides[job] ?? 'success') : expr;
  }
  return spawnSync('bash', ['-e', '-c', step.run], { env, encoding: 'utf8' });
}

describe('CI Summary covers the Playwright smoke suite (#1030)', () => {
  it('when the Playwright smoke suite fails on a PR, CI Summary is red', () => {
    expect(e2eJobId).toBeDefined();
    expect(summary.needs).toContain(e2eJobId);
    expect(summary.if).toBe('always()');
    expect(runSummary({ [e2eJobId as string]: 'failure' }).status).not.toBe(0);
  });

  it('when all jobs pass, CI Summary is green', () => {
    expect(runSummary({}).status).toBe(0);
  });

  it('when any needed job is skipped, cancelled or failed, CI Summary is red', () => {
    const step = (summary.steps ?? []).find((s) => s.run?.includes('exit 1'));
    const checked = Object.values(step?.env ?? {}).map(
      (e) => /needs\.([\w-]+)\.result/.exec(e)?.[1],
    );
    for (const job of summary.needs ?? []) {
      expect(checked, `${job} has no result variable`).toContain(job);
      for (const result of ['failure', 'cancelled', 'skipped']) {
        expect(runSummary({ [job]: result }).status, `${job}=${result}`).not.toBe(0);
      }
    }
  });

  it('a check named exactly "Playwright smoke suite" still reports on PRs to main', () => {
    expect(e2eJobId).toBeDefined();
    const job = ci.jobs[e2eJobId as string];
    // A skipped required check counts as passing, so nothing may skip this job.
    expect(job.if).toBeUndefined();
    expect(job.needs).toBeUndefined();
    const pr = ci.on?.pull_request as { branches?: string[]; paths?: unknown } | undefined;
    expect(pr?.branches).toContain('main');
    expect(pr?.paths).toBeUndefined();
  });

  it('the repo docs list the required checks and note Security Audit and DB Tests are not required', () => {
    const docs = readFileSync(path.join(root, '.github/README.md'), 'utf8');
    const section = docs.slice(docs.indexOf('## Required checks'));
    expect(section.startsWith('## Required checks')).toBe(true);
    for (const check of [
      'Run Tests',
      'Lint & Type Check',
      'Build Verification',
      'Playwright smoke suite',
    ]) {
      expect(section).toContain(`\`${check}\``);
    }
    expect(section).toMatch(/`Security Audit`.*`DB Tests`[^\n]*not required/);
    expect(section).toContain('#544');
  });

  it('there is no e2e.yml and Playwright runs once per PR', () => {
    expect(existsSync(path.join(workflowsDir, 'e2e.yml'))).toBe(false);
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
