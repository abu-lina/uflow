import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (file: string): string => readFileSync(resolve(process.cwd(), file), 'utf8');
const wf = read('.github/workflows/enrich-food-providers.yml').replace(/^\s*#.*$/gm, '');
const step = (name: string): string =>
  wf.split(/^ {6}- /m).find((s) => s.includes(`name: ${name}`)) ?? '';

describe('#1254 AC1: a manual run with default inputs completes inside its timeout', () => {
  it('the job has room for every source plus the menu step (GitHub maximum, 6 h)', () => {
    expect(wf).toMatch(/^ {4}timeout-minutes: 360$/m);
  });

  it('the delivery-menu step still runs after a failed source, but not after bad inputs', () => {
    const gate = "if: ${{ !cancelled() && steps.validate.outcome == 'success' }}";
    expect(step('Run delivery menu enrichment')).toContain(gate);
    expect(step('Install Playwright for delivery menu enrichment')).toContain(gate);
    expect(wf).not.toMatch(/if: \$\{\{ !cancelled\(\) \}\}/);
  });

  it('the delivery-menu step follows the chosen mode and limit', () => {
    const menu = step('Run delivery menu enrichment');
    expect(menu).toMatch(/--dry-run/);
    expect(menu).toMatch(/--limit/);
  });
});

describe('#1254 review: inputs are validated once, before anything runs', () => {
  const validate = step('Validate inputs');
  const names = Array.from(wf.matchAll(/^ {6}- (?:name: (.+)|uses: (\S+))/gm), (m) => m[1] ?? m[2]);

  it('a "Validate inputs" step with id validate runs right after checkout', () => {
    expect(validate).toMatch(/^ {8}id: validate$/m);
    const i = names.indexOf('Validate inputs');
    expect(names[i - 1]).toMatch(/^actions\/checkout@/);
  });

  // Runs the step's own script the way GitHub does (bash -e), with the input in env
  const script = validate
    .split(/^ {8}run: \|\n/m)[1]
    .split('\n')
    .map((l) => l.replace(/^ {10}/, ''))
    .join('\n');
  const accepts = (env: Record<string, string>): boolean =>
    spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', script], {
      env: {
        NODE_ENV: 'test',
        PATH: process.env.PATH ?? '',
        INPUT_LIMIT: '',
        INPUT_PROVIDER_ID: '',
        ...env,
      },
    }).status === 0;
  const uuid = '12540000-0000-4000-8000-000000001254';

  it.each([
    ['blank', ''],
    ['5', '5'],
    ['120', '120'],
  ])('accepts limit %s', (_, v) => expect(accepts({ INPUT_LIMIT: v })).toBe(true));

  it.each([
    ['0', '0'],
    ['abc', 'abc'],
    ['5 --write', '5 --write'],
    ['5 with an embedded newline and extra args', '5\n--mode write'],
  ])('rejects limit %s', (_, v) => expect(accepts({ INPUT_LIMIT: v })).toBe(false));

  it('accepts a UUID provider-id, and blank', () => {
    expect(accepts({ INPUT_PROVIDER_ID: uuid })).toBe(true);
    expect(accepts({ INPUT_PROVIDER_ID: uuid.toUpperCase() })).toBe(true);
  });

  it.each([
    ['not a uuid', 'abc'],
    ['a UUID with an embedded newline and extra args', `${uuid}\n--force`],
  ])('rejects provider-id: %s', (_, v) => expect(accepts({ INPUT_PROVIDER_ID: v })).toBe(false));

  it('the error message leaves the input value out', () => {
    const errors = validate.split('\n').filter((l) => l.includes('::error::'));
    expect(errors).toHaveLength(2);
    for (const line of errors) expect(line).not.toMatch(/\$INPUT_/);
  });

  it('the run steps no longer carry their own checks', () => {
    for (const name of ['Run enrichment sources', 'Run delivery menu enrichment']) {
      expect(step(name)).not.toContain('::error::');
    }
  });
});

describe('#1254 review: a source that crashes still shows in the summary', () => {
  it('the failure branch adds a crashed row when the script wrote none', () => {
    expect(step('Run enrichment sources')).toMatch(
      /grep -q "\^\| \$SOURCE \|" "\$GITHUB_STEP_SUMMARY" \|\|[^\n]*crashed/,
    );
  });

  it('no step name still mentions the removed schedule', () => {
    expect(wf).not.toMatch(/name: .*schedule/);
  });
});

describe('#1254 AC3: a non-zero exit turns the job red', () => {
  it('a failed source is remembered and the sources step exits 1 at the end', () => {
    const sources = step('Run enrichment sources');
    expect(sources).not.toMatch(/continuing/);
    // the failing branch records the source ...
    expect(sources).toMatch(
      /if \[ \$RC -ne 0 \]; then[^]*?FAILED="\$FAILED \$SOURCE"[^]*?\n\s+fi\n/,
    );
    // ... and after the loop a non-empty list ends the step red
    expect(sources).toMatch(/done\n[^]*if \[ -n "\$FAILED" \]; then[^]*?\n\s+exit 1\n\s+fi/);
  });

  it('the delivery-menu step is not allowed to fail quietly', () => {
    const menu = step('Run delivery menu enrichment');
    expect(menu).not.toMatch(/continue-on-error/);
    expect(menu).not.toMatch(/completed with warnings/);
    expect(menu).toMatch(/exit \$RC/);
  });

  it('a tripped circuit breaker exits non-zero', () => {
    expect(read('scripts/enrich-providers.ts')).toMatch(
      /circuitBreakerTriggered\) process\.exitCode = 1/,
    );
  });
});

describe('#1254 AC4: the step summary shows per-source counts', () => {
  it('the workflow writes the table header once', () => {
    expect(wf).toContain('| Source | Processed | Unchanged | Rows written | Failed |');
    expect(wf).toMatch(/>> "\$GITHUB_STEP_SUMMARY"/);
  });

  it.each(['scripts/enrich-providers.ts', 'scripts/enrich-delivery-menus.ts'])(
    '%s appends its row to the step summary',
    (file) => {
      expect(read(file)).toMatch(/appendStepSummary\(/);
    },
  );
});

describe('#1254 AC5: no run starts by itself', () => {
  it('the workflow keeps only workflow_dispatch', () => {
    const on = wf.split(/^on:\n/m)[1].split(/^\S/m)[0];
    expect(Array.from(on.matchAll(/^ {2}(\w+):/gm), (m) => m[1])).toEqual(['workflow_dispatch']);
  });
});
