import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

// #1007: scripts/db SQL tests run in CI through one runner, in a required job.
type Step = { run?: string; if?: unknown; 'continue-on-error'?: unknown };
type Job = { name?: string; if?: unknown; 'continue-on-error'?: unknown; steps?: Step[] };
type Workflow = { jobs: Record<string, Job> };

const root = process.cwd();
const ci = parse(readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8')) as Workflow;
const runner = path.join(root, 'scripts/db/run-all.sh');

function runRunner(dbUrl: string) {
  return spawnSync('bash', [runner], {
    env: { ...process.env, DB_URL: dbUrl },
    encoding: 'utf8',
    timeout: 20_000,
  });
}

describe('db tests in CI (#1007)', () => {
  it('the DB tests run in a required job, in a step that cannot be skipped or ignored', () => {
    // #1252: they share the Playwright job's Supabase stack; that job is a required check.
    const found = Object.values(ci.jobs).flatMap((job) =>
      (job.steps ?? [])
        .filter((s) => s.run?.includes('npm run db:test'))
        .map((step) => ({ job, step })),
    );
    expect(found).toHaveLength(1);
    const [{ job, step }] = found;
    expect(job.name).toBe('Playwright smoke suite');
    for (const key of ['if', 'continue-on-error'] as const) {
      expect(step[key], key).toBeUndefined();
      expect(job[key], key).toBeUndefined();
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
