import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { parse } from 'yaml';

// #1107: e2e.yml was folded into ci.yml (#1030); the spec comment must name the real job.
it('the comment in issue548-halal-review.spec.ts names the right CI job', () => {
  const ci = parse(readFileSync('.github/workflows/ci.yml', 'utf8'));
  const job: string = ci.jobs['e2e-smoke'].name;
  expect(job).toBe('Playwright smoke suite');
  expect(readFileSync('e2e/issue548-halal-review.spec.ts', 'utf8')).toContain(`CI's ${job} runs`);
});
