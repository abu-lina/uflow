import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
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
    ['a UI file next to a migration (#1225)', ['supabase/migrations/175_x.sql', UI], []],
    ['a route .ts file under src/app', ['src/app/(public)/sitemap/page.ts'], []],
    ['a stylesheet under src/styles', ['src/styles/tokens.css'], []],
    ['a public asset', ['public/icons/logo.svg'], []],
    ['the tailwind config', ['tailwind.config.ts'], []],
    ['a globals.css outside src/app', ['src/globals.css'], []],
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

  it.each([['loading.ts'], ['not-found.ts'], ['layout.ts']])(
    'refuses a rendering %s under src/app',
    (f) => {
      expect(run(lines([`src/app/(public)/x/${f}`])).status).toBe(1);
    },
  );

  it('refuses an empty screenshot', () => {
    const dir = tmp();
    writeFileSync(path.join(dir, 'desktop.png'), '');
    writeFileSync(path.join(dir, 'mobile.png'), 'png');
    const r = spawnSync('bash', [SCRIPT, dir], {
      input: lines([UI]),
      cwd: tmp(),
      encoding: 'utf8',
    });
    expect(r.status).toBe(1);
  });

  it('refuses a symlinked screenshot', () => {
    const dir = tmp();
    const real = path.join(tmp(), 'real.png');
    writeFileSync(real, 'png');
    symlinkSync(real, path.join(dir, 'desktop.png'));
    writeFileSync(path.join(dir, 'mobile.png'), 'png');
    const r = spawnSync('bash', [SCRIPT, dir], {
      input: lines([UI]),
      cwd: tmp(),
      encoding: 'utf8',
    });
    expect(r.status).toBe(1);
  });

  it('passes a UI change that has desktop and mobile screenshots', () => {
    expect(run(lines(['src/app/(public)/page.tsx']), BOTH).status).toBe(0);
  });

  it.each([
    ['empty input', ''],
    ['no UI files', lines(['docs/agents/lane.md', 'scripts/verify', 'src/lib/utils/format.ts'])],
    ['only UI test files', lines(['src/features/providers/components/ProviderCard.test.tsx'])],
    ['a migration with no UI files', lines(['supabase/migrations/175_x.sql'])],
    ['an API route handler', lines(['src/app/api/health/route.ts'])],
    [
      'non-rendering .ts files under src/app',
      lines(['src/app/sitemap.ts', 'src/app/(public)/x/actions.ts', 'src/app/manifest.ts']),
    ],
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

// Stub commands on PATH: each name maps to a shell body.
function stubBin(stubs: Record<string, string>) {
  const bin = tmp();
  for (const [name, body] of Object.entries(stubs)) {
    writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`);
    chmodSync(path.join(bin, name), 0o755);
  }
  return bin;
}

function runRunner(cwd: string, stubs: Record<string, string>) {
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: `${stubBin(stubs)}:${process.env.PATH}` };
  for (const key of ['E2E_REUSE_SERVER', 'PORT', 'PLAYWRIGHT_BASE_URL', 'OTHER']) delete env[key];
  return spawnSync('bash', [RUNNER], { cwd, encoding: 'utf8', env });
}

describe('lane:browser runner preflight (#1225)', () => {
  it('refuses with a clear message when local Supabase is not running, before it starts playwright', () => {
    const r = runRunner(tmp(), { supabase: 'echo stack dump >&2; exit 1', npx: 'exit 99' });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('Local Supabase is not running');
    expect(r.stderr).toContain('never reset');
  });

  it('says the supabase CLI is missing when it is not installed, before it starts playwright', () => {
    const bin = stubBin({ npx: 'exit 99' });
    const r = spawnSync('/bin/bash', [RUNNER], {
      cwd: tmp(),
      encoding: 'utf8',
      env: { NODE_ENV: 'test', HOME: process.env.HOME, PATH: `${bin}:/usr/bin:/bin` },
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('supabase CLI is not installed');
    expect(r.stderr).not.toContain('not running');
  });

  it('reads quoted and CRLF values from .env.lane', () => {
    const cwd = tmp();
    writeFileSync(
      path.join(cwd, '.env.lane'),
      'PORT="3193"\r\nPLAYWRIGHT_BASE_URL=\'http://127.0.0.1:3193\'\r\n',
    );
    const r = runRunner(cwd, {
      supabase: 'exit 0',
      npx: 'printf "PORT=[%s] URL=[%s]" "$PORT" "$PLAYWRIGHT_BASE_URL"',
    });
    expect(r.stdout).toBe('PORT=[3193] URL=[http://127.0.0.1:3193]');
  });

  it('reads only PORT and PLAYWRIGHT_BASE_URL from .env.lane, without running it', () => {
    const cwd = tmp();
    writeFileSync(
      path.join(cwd, '.env.lane'),
      'PORT=3193\nPLAYWRIGHT_BASE_URL=http://127.0.0.1:3193\nOTHER=$(touch pwned)\n',
    );
    const r = runRunner(cwd, {
      supabase: 'exit 0',
      npx: 'echo "PORT=$PORT URL=$PLAYWRIGHT_BASE_URL OTHER=${OTHER:-unset}"',
    });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('PORT=3193 URL=http://127.0.0.1:3193 OTHER=unset');
    expect(existsSync(path.join(cwd, 'pwned'))).toBe(false);
  });
});

// #1225: scripts/verify must feed the gate uncommitted and untracked files too, not only commits.
describe('scripts/verify evidence gate input', () => {
  const VERIFY = path.resolve(__dirname, '../../scripts/verify');
  const git = (cwd: string, ...args: string[]) => {
    const r = spawnSync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args],
      { cwd, encoding: 'utf8' },
    );
    if (r.status !== 0) throw new Error(r.stderr);
  };

  // A repo whose origin/main already has src/components/a.tsx, with the real verify + gate scripts.
  function repo() {
    const cwd = tmp();
    mkdirSync(path.join(cwd, 'scripts'));
    copyFileSync(VERIFY, path.join(cwd, 'scripts/verify'));
    copyFileSync(SCRIPT, path.join(cwd, 'scripts/lane-browser-evidence.sh'));
    mkdirSync(path.join(cwd, 'src/components'), { recursive: true });
    writeFileSync(path.join(cwd, 'src/components/a.tsx'), 'a');
    git(cwd, 'init', '-q', '-b', 'feature');
    git(cwd, 'add', '.');
    git(cwd, 'commit', '-qm', 'base');
    git(cwd, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    return cwd;
  }
  // npm and npx stubbed so only the gate decides the exit code.
  const verify = (cwd: string) =>
    spawnSync('bash', ['scripts/verify'], {
      cwd,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${stubBin({ npm: 'exit 0', npx: 'exit 0' })}:${process.env.PATH}`,
      },
    });

  it('passes a lane with no UI changes (the stubs work)', () => {
    expect(verify(repo()).status).toBe(0);
  });

  it('fails on an untracked UI file with no screenshots', () => {
    const cwd = repo();
    writeFileSync(path.join(cwd, 'src/components/b.tsx'), 'b');
    const r = verify(cwd);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('npm run lane:browser');
  });

  it('fails on an uncommitted change to a UI file with no screenshots', () => {
    const cwd = repo();
    writeFileSync(path.join(cwd, 'src/components/a.tsx'), 'changed');
    const r = verify(cwd);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('npm run lane:browser');
  });

  it('still fails on a committed UI change with no screenshots', () => {
    const cwd = repo();
    writeFileSync(path.join(cwd, 'src/components/a.tsx'), 'changed');
    git(cwd, 'commit', '-qam', 'ui');
    expect(verify(cwd).status).toBe(1);
  });
});
