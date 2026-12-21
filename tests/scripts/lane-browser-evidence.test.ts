import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

// #1193: a lane that changes UI must leave browser evidence before it signals done.
const SCRIPT = path.resolve(__dirname, '../../scripts/lane-browser-evidence.sh');
const dirs: string[] = [];

function run(changed: string[], evidence: string[] = []) {
  const dir = mkdtempSync(path.join(tmpdir(), 'lane-evidence-'));
  dirs.push(dir);
  for (const name of evidence) writeFileSync(path.join(dir, name), 'png');
  return spawnSync('bash', [SCRIPT, dir], { input: changed.join('\n') + '\n', encoding: 'utf8' });
}

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe('lane browser evidence gate', () => {
  it('refuses a UI change with no screenshots, and names the command to run', () => {
    const r = run(['src/features/providers/components/ProviderCard.tsx']);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('npm run lane:browser');
  });

  it('passes a UI change that has desktop and mobile screenshots', () => {
    const r = run(['src/app/(public)/page.tsx'], ['desktop.png', 'mobile.png']);
    expect(r.status).toBe(0);
  });

  it('refuses a UI change with only the desktop screenshot', () => {
    const r = run(['src/components/ui/button.tsx'], ['desktop.png']);
    expect(r.status).toBe(1);
  });

  it('passes a change with no UI files', () => {
    const r = run(['docs/agents/lane.md', 'scripts/verify', 'src/lib/utils/format.ts']);
    expect(r.status).toBe(0);
  });

  it('does not count UI test files as UI changes', () => {
    const r = run(['src/features/providers/components/ProviderCard.test.tsx']);
    expect(r.status).toBe(0);
  });

  it('skips migration lanes even when UI files changed', () => {
    const r = run(['supabase/migrations/175_x.sql', 'src/components/ui/button.tsx']);
    expect(r.status).toBe(0);
  });
});
