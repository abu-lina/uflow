import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const dir = resolve(process.cwd(), '.github/workflows');
const read = (file: string): string => readFileSync(resolve(dir, file), 'utf8');
const files = (root: string): string[] =>
  readdirSync(root).flatMap((name) => {
    const p = join(root, name);
    return statSync(p).isDirectory() ? files(p) : [p];
  });

describe('#1253 halal compliance and food enrichment: no schedule, still manual', () => {
  it.each(['enrich-halal-compliance.yml', 'enrich-food-providers.yml'])(
    '%s has no schedule trigger but keeps workflow_dispatch',
    (file) => {
      const wf = read(file);
      expect(wf).not.toMatch(/^ {2}schedule:/m);
      expect(wf).not.toMatch(/cron:/);
      expect(wf).toMatch(/^ {2}workflow_dispatch:/m);
    },
  );

  it('halal compliance manual runs are dry-run by default', () => {
    expect(read('enrich-halal-compliance.yml')).toMatch(/^ {6}mode:[\s\S]*?default: 'dry-run'/m);
  });
});

describe('#1253 weekly quality gates is gone', () => {
  it('the workflow file is deleted', () => {
    expect(existsSync(resolve(dir, 'weekly-quality-gates.yml'))).toBe(false);
  });

  it('nothing in .github refers to it', () => {
    const hits = files(resolve(process.cwd(), '.github')).filter((f) =>
      /weekly-quality-gates|weekly quality gates/i.test(readFileSync(f, 'utf8')),
    );
    expect(hits).toEqual([]);
  });
});

describe('#1253 halal discovery: weekly scheduled run writes via prod-discovery', () => {
  const wf = read('discover-halal.yml');
  const code = wf.replace(/^\s*#.*$/gm, '');

  it('still runs Mondays 06:00 UTC', () => {
    expect(code).toMatch(/cron: '0 6 \* \* 1'/);
  });

  it('a scheduled run uses the prod-discovery environment', () => {
    expect(code).toMatch(
      /^ {4}environment: \$\{\{ github\.event_name == 'schedule' && 'prod-discovery' \|\| inputs\.environment \}\}$/m,
    );
  });

  it('a scheduled run is write mode; manual runs follow the chosen mode', () => {
    expect(code).not.toMatch(/!= "schedule"/);
    expect(code).toMatch(/"\$EVENT_NAME" = "schedule"/);
    expect(code).toMatch(/default: 'dry-run'/);
  });

  it('the step summary shows found, duplicates and inserted counts', () => {
    expect(code).toContain('DISCOVERY_SUMMARY');
    expect(code).toMatch(/Duplicates skipped/);
    expect(code).toMatch(/Inserted as pending/);
  });
});
