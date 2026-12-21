import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

// #1193: a lane that changes UI must leave fresh browser evidence before it signals done.
const SCRIPT = path.resolve(__dirname, '../../scripts/lane-browser-evidence.sh');
const RUNNER = path.resolve(__dirname, '../../scripts/lane-browser.sh');
const dirs: string[] = [];

function tmp() {
  const dir = mkdtempSync(path.join(tmpdir(), 'lane-evidence-'));
  dirs.push(dir);
  return dir;
}

// Runs the gate in an empty cwd so the fake changed paths do not resolve to real repo files.
function run(input: string, evidence: string[] = [], cwd = tmp()) {
  const dir = tmp();
  for (const name of evidence) writeFileSync(path.join(dir, name), 'png');
  return spawnSync('bash', [SCRIPT, dir], { input, cwd, encoding: 'utf8' });
}
const lines = (paths: string[]) => paths.join('\n') + '\n';

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

const UI = 'src/features/providers/components/ProviderCard.tsx';
const BOTH = ['desktop.png', 'mobile.png'];

describe('lane browser evidence gate', () => {
  it.each([
    ['a .tsx file and no screenshots', [UI], []],
    ['a .css file and no screenshots', ['src/app/globals.css'], []],
    ['only the desktop screenshot', ['src/components/ui/button.tsx'], ['desktop.png']],
    ['only the mobile screenshot', ['src/components/ui/button.tsx'], ['mobile.png']],
    ['a git-quoted non-ASCII path', ['"src/components/\\303\\274ber.tsx"'], []],
    ['a non-ASCII path', ['src/components/über.tsx'], []],
  ])('refuses %s, and names the command to run', (_name, changed, evidence) => {
    const r = run(lines(changed), evidence);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('npm run lane:browser');
    expect(r.stderr).not.toContain('Start your dev server');
  });

  it('refuses a huge diff of UI files (the matcher must not stop at the first hit)', () => {
    const many = Array.from({ length: 20_000 }, (_, i) => `src/components/c${i}.tsx`);
    expect(run(lines(many)).status).toBe(1);
  });

  it('passes a UI change that has desktop and mobile screenshots', () => {
    expect(run(lines(['src/app/(public)/page.tsx']), BOTH).status).toBe(0);
  });

  it.each([
    ['empty input', ''],
    ['no UI files', lines(['docs/agents/lane.md', 'scripts/verify', 'src/lib/utils/format.ts'])],
    ['only UI test files', lines(['src/features/providers/components/ProviderCard.test.tsx'])],
    ['a migration lane, even with UI files', lines(['supabase/migrations/175_x.sql', UI])],
  ])('passes %s', (_name, input) => {
    expect(run(input).status).toBe(0);
  });

  describe('freshness', () => {
    function withFile(pngAgeSeconds: number) {
      const cwd = tmp();
      mkdirSync(path.join(cwd, 'src/components'), { recursive: true });
      const file = path.join(cwd, 'src/components/a.tsx');
      writeFileSync(file, 'x');
      const now = Date.now() / 1000;
      utimesSync(file, now - 100, now - 100);
      const evidence = tmp();
      for (const name of BOTH) {
        const png = path.join(evidence, name);
        writeFileSync(png, 'png');
        utimesSync(png, now - 100 + pngAgeSeconds, now - 100 + pngAgeSeconds);
      }
      return spawnSync('bash', [SCRIPT, evidence], {
        input: lines(['src/components/a.tsx']),
        cwd,
        encoding: 'utf8',
      });
    }

    it('refuses screenshots older than a changed UI file', () => {
      const r = withFile(-50);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain('npm run lane:browser');
    });

    it('passes screenshots newer than every changed UI file', () => {
      expect(withFile(+50).status).toBe(0);
    });
  });
});

describe('lane:browser runner', () => {
  it('refuses to run with E2E_REUSE_SERVER=1, before it starts playwright', () => {
    // A stub npx proves playwright was not started: it would exit 99.
    const bin = tmp();
    writeFileSync(path.join(bin, 'npx'), '#!/bin/sh\nexit 99\n');
    chmodSync(path.join(bin, 'npx'), 0o755);
    const r = spawnSync('bash', [RUNNER], {
      cwd: tmp(),
      encoding: 'utf8',
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, E2E_REUSE_SERVER: '1' },
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('E2E_REUSE_SERVER');
  });
});
