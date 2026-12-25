import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

// #1007: scripts/db SQL tests run in CI through one runner and gate CI Summary.
type Step = { run?: string; env?: Record<string, string> };
type Job = { needs?: string[]; steps?: Step[] };
type Workflow = { jobs: Record<string, Job> };

const root = process.cwd();
const ci = parse(readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8')) as Workflow;
const runner = path.join(root, 'scripts/db/run-all.sh');

// Runs the CI Summary check step with every job succeeding except the ones in `overrides`.
function runSummary(overrides: Record<string, string>) {
  const summary = ci.jobs['ci-summary'];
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

function runRunner(dbUrl: string) {
  return spawnSync('bash', [runner], {
    env: { ...process.env, DB_URL: dbUrl },
    encoding: 'utf8',
    timeout: 20_000,
  });
}

describe('db tests in CI (#1007)', () => {
  it('when the job running the DB tests fails or does not run, CI Summary does not report success', () => {
    // #1252: the DB tests share the Playwright job's Supabase stack.
    const dbJobs = Object.entries(ci.jobs).filter(([, job]) =>
      (job.steps ?? []).some((s) => s.run?.includes('npm run db:test')),
    );
    expect(dbJobs).toHaveLength(1);
    const [dbJob] = dbJobs[0];
    expect(ci.jobs['ci-summary'].needs).toContain(dbJob);
    expect(runSummary({}).status).toBe(0);
    for (const result of ['failure', 'cancelled', 'skipped']) {
      expect(runSummary({ [dbJob]: result }).status, result).not.toBe(0);
    }
  });

  it('against an unreachable local database, the runner names its skips and fails', () => {
    const result = runRunner('postgresql://postgres:postgres@127.0.0.1:1/postgres');
    // Reached psql and reported the failure itself (not a missing file, binary or the local-only guard).
    expect(result.stderr).toContain('FAIL check-definer-grants.sql');
    expect(result.status).not.toBe(0);
    const skipped = readdirSync(path.join(root, 'scripts/db')).filter(
      (f) => f.startsWith('test-') && !f.endsWith('.sql'),
    );
    expect(skipped.length).toBeGreaterThan(0);
    for (const file of skipped) {
      expect(result.stdout).toMatch(new RegExp(`skip ${file.replace('.', '\\.')}: \\S+`));
    }
  });

  it.each([
    'postgresql://postgres:secret@db.example.supabase.co:5432/postgres',
    'postgresql://u:p@db.prod.invalid:5432/postgres?options=x@127.0.0.1:1',
    'postgresql://u:p@127.0.0.1:5432/postgres?host=prod.invalid',
    'postgresql://u@localhost:1/postgres?host=prod.invalid',
  ])('the runner refuses a database that is not local: %s', (url) => {
    const result = runRunner(url);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('DB_URL must be a local database');
  });
});
