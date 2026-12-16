import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

// #1107: e2e.yml was folded into ci.yml (#1030); live docs and comments must say so.
const root = process.cwd();
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');
const ci = parse(read('.github/workflows/ci.yml')) as { jobs: Record<string, { name?: string }> };
const playwrightJob = ci.jobs['e2e-smoke']?.name;
if (!playwrightJob) throw new Error('ci.yml has no named job "e2e-smoke"');

// History may still name the old file.
const historyPaths = ['agent-output/', 'docs/archive/', 'docs/ai/learnings/'];

describe('#1107 stale e2e.yml references', () => {
  it('setup-decisions.md describes the Playwright job as part of ci.yml, with no mention of e2e.yml', () => {
    const doc = read('docs/agents/setup-decisions.md');
    expect(doc).not.toContain('e2e.yml');
    const ciLine = doc.split('\n').find((line) => line.includes('.github/workflows/ci.yml'));
    expect(ciLine).toContain(`\`${playwrightJob}\``);
  });

  it('grep for e2e.yml finds no live references outside history and archive docs', () => {
    const hits = execFileSync('git', ['grep', '-n', '-F', 'e2e.yml'], {
      cwd: root,
      encoding: 'utf8',
    })
      .split('\n')
      .filter(Boolean)
      .filter((hit) => !historyPaths.some((p) => hit.startsWith(p)))
      .filter(
        (hit) =>
          !(hit.startsWith('.github/workflows/ci.yml:') && hit.includes('moved from e2e.yml')),
      )
      .filter((hit) => !hit.startsWith('src/__tests__/safety/no-stale-e2e-yml-refs.test.ts'));
    expect(hits).toEqual([]);
  });

  it('the comment in issue548-halal-review.spec.ts names the right CI job', () => {
    const spec = read('e2e/issue548-halal-review.spec.ts');
    expect(spec).not.toContain('E2E Smoke');
    expect(spec).toContain(`CI's ${playwrightJob}`);
  });
});
