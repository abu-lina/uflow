import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

// #1252: fewer billed CI minutes per PR run without dropping a check.
type Step = {
  name?: string;
  run?: string;
  uses?: string;
  if?: string;
  'continue-on-error'?: unknown;
  shell?: string;
  with?: Record<string, unknown>;
};
type Job = { name?: string; needs?: string[]; if?: string; steps?: Step[] };
type Workflow = { on?: Record<string, unknown>; jobs: Record<string, Job> };

const ci = parse(readFileSync('.github/workflows/ci.yml', 'utf8')) as Workflow;
const jobs = Object.entries(ci.jobs);
const steps = jobs.flatMap(([, job]) => job.steps ?? []);
const runs = (pattern: RegExp) => steps.filter((s) => s.run && pattern.test(s.run));

const SCAN = 'Supply Chain IOC Scan';
// Every job checks out code; a job without a checkout would have nothing for the scan to read.
const workJobs = jobs.filter(([, job]) =>
  (job.steps ?? []).some((s) => s.uses?.startsWith('actions/checkout')),
);

function requireScan(job: Job): Step {
  const found = (job.steps ?? []).filter((s) => s.name === SCAN);
  if (found.length !== 1) throw new Error(`expected one "${SCAN}" step, found ${found.length}`);
  for (const key of ['if', 'continue-on-error', 'shell'] as const) {
    if (key in found[0]) throw new Error(`"${SCAN}" step must not set ${key}:`);
  }
  return found[0];
}

describe('CI billed minutes (#1252)', () => {
  it('when I merge a PR to main, no CI Pipeline run starts for that push', () => {
    expect(Object.keys(ci.on ?? {}).sort()).toEqual(['pull_request', 'workflow_dispatch']);
  });

  it('the Next.js production build happens once, not twice', () => {
    expect(runs(/\bnext build\b|npm run build\b/)).toHaveLength(1);
    // `npm run build`, so prebuild (manifest) and postbuild (worker + PWA guards) run with it.
    expect(runs(/npm run build 2>&1/)).toHaveLength(1);
    const scripts = JSON.parse(readFileSync('package.json', 'utf8')).scripts;
    expect(scripts.postbuild).toBe('npm run build:sw');
    expect(scripts['build:sw']).toContain('verify-pwa-output.js');
  });

  it('there is no Security Audit job', () => {
    expect(jobs.map(([, job]) => job.name)).not.toContain('Security Audit');
    expect(runs(/npm audit/)).toHaveLength(0);
  });

  it('when the IOC scan fails, every other job fails before it installs, builds or tests', () => {
    expect(workJobs.length).toBeGreaterThan(0);
    for (const [id, job] of workJobs) {
      const list = job.steps ?? [];
      const scan = requireScan(job);
      expect(scan.run?.trim(), id).toBe('bash scripts/security/ioc-scan.sh');
      // Right after checkout: nothing installs, restores a cache or starts a service before it.
      const checkout = list.findIndex((s) => s.uses?.startsWith('actions/checkout'));
      expect(list.indexOf(scan), id).toBe(checkout + 1);
      expect(job.if, `${id} must not run when an earlier step failed`).toBeUndefined();
    }
  });

  it('every check that ran before still runs and can fail CI', () => {
    const checks = [
      /npm run lint:shell/,
      /npm run lint:hooks/,
      /npm run test:hooks/,
      /npm run lint -- --max-warnings 131/,
      /npm run type-check/,
      /npm run format:check/,
      /npm run i18n:check/,
      /npm test --prefix tools\/memory-backend/,
      /npm run test:coverage/,
      /BUILD_OUTPUT\.txt/,
      /npm run perf:check-budgets/,
      /npm run db:test/,
      /npx playwright test/,
    ];
    for (const check of checks) {
      const found = runs(check);
      expect(found, String(check)).toHaveLength(1);
      expect(found[0]['continue-on-error'], String(check)).toBeUndefined();
      expect(found[0].if, String(check)).toBeUndefined();
    }
    expect(steps.some((s) => s.uses?.startsWith('codecov/codecov-action'))).toBe(true);
  });

  it('when any one check in a parallel step fails, the step fails and names it', () => {
    const parallel = runs(/scripts\/ci\/parallel-checks\.sh/);
    expect(parallel).toHaveLength(2);
    // A stub npm on PATH that fails only when its first two arguments equal FAIL.
    const bin = mkdtempSync(path.join(tmpdir(), 'npm-stub-'));
    writeFileSync(
      path.join(bin, 'npm'),
      '#!/usr/bin/env bash\n[ "$1 $2" = "$FAIL" ] && { echo "boom $*"; exit 1; }\nexit 0\n',
      { mode: 0o755 },
    );
    const runWith = (step: Step, fail: string) =>
      spawnSync('bash', ['-e', '-c', step.run ?? ''], {
        encoding: 'utf8',
        env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, FAIL: fail },
      });
    for (const step of parallel) expect(runWith(step, 'none').status, step.name).toBe(0);
    const failing = [
      'run lint:shell',
      'run lint:hooks',
      'run test:hooks',
      'run lint',
      'run type-check',
      'run format:check',
      'run i18n:check',
      'test --prefix',
    ];
    for (const fail of failing) {
      const results = parallel.map((step) => runWith(step, fail));
      const failed = results.filter((r) => r.status !== 0);
      expect(failed, fail).toHaveLength(1);
      expect(failed[0].stdout, fail).toContain(`boom ${fail}`);
      expect(failed[0].stdout, fail).toMatch(/::error::Failed checks: \S+/);
    }
  }, 20_000);

  it("Playwright's browser and the Next.js build cache are cached between runs", () => {
    const cached = steps
      .filter((s) => s.uses?.startsWith('actions/cache'))
      .map((s) => String(s.with?.path ?? ''));
    expect(cached.some((p) => p.includes('ms-playwright'))).toBe(true);
    expect(cached.some((p) => p.includes('.next/cache'))).toBe(true);
  });
});
