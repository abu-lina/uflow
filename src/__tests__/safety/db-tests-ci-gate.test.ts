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
  it('when db-tests fails, CI Summary does not report success', () => {
    expect(ci.jobs['ci-summary'].needs).toContain('db-tests');
    expect(runSummary({}).status).toBe(0);
    expect(runSummary({ 'db-tests': 'failure' }).status).not.toBe(0);
    expect(runSummary({ 'db-tests': 'cancelled' }).status).not.toBe(0);
  });

  it('the db-tests job runs the same runner as npm run db:test', () => {
    const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts['db:test']).toContain('scripts/db/run-all.sh');
    const runs = (ci.jobs['db-tests']?.steps ?? []).map((s) => s.run ?? '').join('\n');
    expect(runs).toContain('npm run db:test');
  });

  it('when the database is unreachable, the runner fails instead of passing', () => {
    const result = runRunner('postgresql://postgres:postgres@127.0.0.1:1/postgres');
    // Proves the runner reached psql and reported the failure itself (not a missing file or binary).
    expect(result.stderr).toContain('FAIL check-definer-grants.sql');
    expect(result.status).not.toBe(0);
  });

  it('the runner refuses a database that is not local', () => {
    const result = runRunner('postgresql://postgres:secret@db.example.supabase.co:5432/postgres');
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('DB_URL must be a local database');
  });

  it('the runner names every scripts/db test it cannot run, with a reason', () => {
    const output = runRunner('postgresql://postgres:postgres@127.0.0.1:1/postgres').stdout;
    const skipped = readdirSync(path.join(root, 'scripts/db')).filter(
      (f) => f.startsWith('test-') && !f.endsWith('.sql'),
    );
    expect(skipped.length).toBeGreaterThan(0);
    for (const file of skipped) {
      expect(output).toMatch(new RegExp(`skip ${file.replace('.', '\\.')}: \\S+`));
    }
  });
});
