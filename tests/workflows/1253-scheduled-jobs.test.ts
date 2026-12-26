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

describe('#1253 halal discovery: review round 1 hardening', () => {
  const code = read('discover-halal.yml').replace(/^\s*#.*$/gm, '');

  it('the job name shows write for a scheduled run', () => {
    expect(code).toContain(
      `name: "Wolt Discovery (\${{ github.event_name == 'schedule' && 'write' || inputs.mode }})"`,
    );
  });

  it('a scheduled run never gets --refresh-links; only a manual write run does', () => {
    const scheduleBranch = code
      .split('if [ "$EVENT_NAME" = "schedule" ]; then')[1]
      .split(/^ {10}elif/m)[0];
    expect(scheduleBranch).toContain('ARGS="--write"');
    expect(scheduleBranch).not.toContain('--refresh-links');
    expect(code.match(/--refresh-links/g)).toHaveLength(1);
    expect(code).toMatch(/elif \[ "\$MODE" = "write" \]; then\s+ARGS="--write --refresh-links"/);
  });

  it('the pending-approval note only appears for write runs, not dry runs', () => {
    expect(code).toMatch(/\*--write\*[\s\S]*Approve via admin moderation/);
  });

  it('the limit input must be a positive integer before it reaches the script', () => {
    expect(code).toContain('^[1-9][0-9]*$');
    expect(code).toMatch(/INPUT_LIMIT[\s\S]*exit 1/);
  });

  it('a manual run on an environment other than production or uat fails before discovery', () => {
    expect(code).toMatch(/"\$EVENT_NAME" = "workflow_dispatch"/);
    expect(code).toMatch(/"\$TARGET_ENV" != "production"/);
    expect(code).toMatch(/"\$TARGET_ENV" != "uat"/);
  });

  it('only the discovery step can read secrets', () => {
    const steps = code.split(/^ {6}- name: /m).slice(1);
    const withSecrets = steps.filter((s) => s.includes('secrets.')).map((s) => s.split('\n')[0]);
    expect(withSecrets).toEqual(['Run Wolt discovery']);
  });
});

describe('#1253 halal compliance: no dead production fallback', () => {
  it('the job environment comes straight from the required input', () => {
    expect(read('enrich-halal-compliance.yml')).not.toMatch(
      /inputs\.environment \|\| 'production'/,
    );
  });
});
