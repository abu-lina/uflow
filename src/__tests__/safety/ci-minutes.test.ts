import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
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
// Every job that checks out code does real work; only CI Summary reads results without a checkout.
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
    expect((ci.on?.pull_request as { branches?: string[] }).branches).toEqual(['main']);
  });

  it('the Next.js production build happens once, not twice', () => {
    expect(runs(/\bnext build\b|npm run build\b/)).toHaveLength(1);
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

  it('the scan step fails its job when the scanner reports an IOC', () => {
    const [, job] = workJobs[0];
    const dir = mkdtempSync(path.join(tmpdir(), 'ioc-'));
    mkdirSync(path.join(dir, 'scripts/security'), { recursive: true });
    writeFileSync(path.join(dir, 'scripts/security/ioc-scan.sh'), 'exit 1\n');
    const result = spawnSync('bash', ['-e', '-c', requireScan(job).run ?? ''], { cwd: dir });
    expect(result.status).not.toBe(0);
  });

  it('a scan step with if:, continue-on-error, shell, a duplicate or none is refused', () => {
    const [, job] = workJobs[0];
    const scan = requireScan(job);
    const list = job.steps ?? [];
    const withSteps = (s: Step[]): Job => ({ ...job, steps: s });
    const patched = (patch: Step) =>
      withSteps(list.map((s) => (s === scan ? { ...s, ...patch } : s)));
    const bad: [Job, RegExp][] = [
      [patched({ if: 'always()' }), /set if:/],
      [patched({ 'continue-on-error': true }), /set continue-on-error:/],
      [patched({ shell: 'true {0}' }), /set shell:/],
      [withSteps([scan, ...list]), /found 2/],
      [withSteps(list.filter((s) => s !== scan)), /found 0/],
    ];
    for (const [input, error] of bad)
      expect(() => requireScan(input), String(error)).toThrow(error);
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
      /npm run build:sw/,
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

  it("Playwright's browser and the Next.js build cache are cached between runs", () => {
    const cached = steps
      .filter((s) => s.uses?.startsWith('actions/cache'))
      .map((s) => String(s.with?.path ?? ''));
    expect(cached.some((p) => p.includes('ms-playwright'))).toBe(true);
    expect(cached.some((p) => p.includes('.next/cache'))).toBe(true);
  });
});
