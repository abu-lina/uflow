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

  it('the delivery-menu step still runs after a failed source', () => {
    expect(step('Run delivery menu enrichment')).toMatch(/if: \$\{\{ !cancelled\(\) \}\}/);
    expect(step('Install Playwright for delivery menu enrichment')).toMatch(
      /if: \$\{\{ !cancelled\(\) \}\}/,
    );
  });

  it('the delivery-menu step follows the chosen mode and limit', () => {
    const menu = step('Run delivery menu enrichment');
    expect(menu).toMatch(/--dry-run/);
    expect(menu).toMatch(/--limit/);
  });
});

describe('#1254 review: the limit input must be a positive integer before it reaches a script', () => {
  it.each(['Run enrichment sources', 'Run delivery menu enrichment'])('%s', (name) => {
    const s = step(name);
    expect(s).toContain("grep -Eq '^[1-9][0-9]*$'");
    expect(s.indexOf('^[1-9][0-9]*$')).toBeLessThan(s.indexOf('--limit'));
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
