import { spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { spawnTestTimeoutMs } from './helpers/timeout';

// #1131: scripts/db/backup.sh, the nightly production backup run on the Hetzner server.
const script = new URL('../../scripts/db/backup.sh', import.meta.url).pathname;

const PROD_REF = 'abcdefghijklmnopqrst';
const UAT_REF = 'rdtdtcfntopcxcigkqoq';
const PASSWORD = 's3cret-PW';
const DIRECT_URL = `postgresql://postgres:${PASSWORD}@db.${PROD_REF}.supabase.co:5432/postgres`;
const POOLER_URL = `postgresql://postgres.${PROD_REF}:${PASSWORD}@aws-1-eu-central-1.pooler.supabase.com:5432/postgres`;
const PLAINTEXT = 'PLAINTEXT-DUMP-MARKER';
const HEARTBEAT = 'https://hc-ping.example/secret-uuid-1131';
const OLD = new Date('2000-01-01');

// Each non-pg_dump tool logs which secrets reached its environment; only pg_dump may see PGPASSWORD.
// A lingering child must never hold the backup lock (fd 9).
const fd9Probe = (tool: string) =>
  `(: >&9) 2>/dev/null && printf '${tool} fd9-open\\n' >> "$STUB_LOG"`;

const envLine = (tool: string) =>
  `printf '${tool}-env PGPASSWORD=%s HEARTBEAT_URL=%s RCLONE_CONFIG=%s RCLONE_STRAY=%s\\n' "$PGPASSWORD" "$HEARTBEAT_URL" "$RCLONE_CONFIG" "$RCLONE_STRAY" >> "$STUB_LOG"`;

// Stubs log their argv (and the env they care about) to $STUB_LOG so tests see what ran.
// Hangs use exec so the process that gets signalled is the sleep itself.
const stubs: Record<string, string> = {
  pg_dump: `#!/bin/sh
printf 'pg_dump %s\\n' "$*" >> "$STUB_LOG"
printf 'pg_dump-env PGPASSWORD=%s PGSSLMODE=%s PGSSLROOTCERT=%s PGCONNECT_TIMEOUT=%s PGSSLKEY=%s SUPABASE_DB_URL=%s\\n' \\
  "$PGPASSWORD" "$PGSSLMODE" "$PGSSLROOTCERT" "$PGCONNECT_TIMEOUT" "$PGSSLKEY" "$SUPABASE_DB_URL" >> "$STUB_LOG"
printf 'pg_dump-pid %s\\n' "$$" >> "$STUB_LOG"
${fd9Probe('pg_dump')}
if [ -n "$STUB_DUMP_HANG" ]; then exec sleep 30; fi
# Slow to die: on TERM it takes 2 s to exit, like a pg_dump finishing a write.
if [ -n "$STUB_DUMP_SLOW_DIE" ]; then
  trap 'kill "$s" 2>/dev/null; sleep 2; printf "pg_dump-exited\\n" >> "$STUB_LOG"; exit 143' TERM
  sleep 30 & s=$!
  wait "$s"
fi
if [ -n "$STUB_DUMP_FAIL" ]; then echo 'pg_dump: error: connection failed' >&2; exit 1; fi
printf '${PLAINTEXT}\\n'
`,
  // Fake encryption: a header plus base64, so the plaintext marker cannot appear in the output.
  age: `#!/bin/sh
printf 'age %s\\n' "$*" >> "$STUB_LOG"
${envLine('age')}
${fd9Probe('age')}
if [ -n "$STUB_AGE_KILL_PARENT" ]; then kill -9 "$PPID"; cat > /dev/null; exit 0; fi
if [ -n "$AGE_FAIL" ]; then cat > /dev/null; exit 1; fi
printf 'age-encryption.org/v1\\n'
base64
`,
  // Honours --max-delete like rclone: more removals than the cap is a fatal error (exit 7).
  rclone: `#!/bin/sh
printf 'rclone %s\\n' "$*" >> "$STUB_LOG"
${envLine('rclone')}
${fd9Probe('rclone')}
max=-1; prev=
for arg in "$@"; do [ "$prev" = --max-delete ] && max=$arg; prev=$arg; done
if [ -n "$STUB_RCLONE_WOULD_DELETE" ] && [ "$max" -ge 0 ] && [ "$STUB_RCLONE_WOULD_DELETE" -gt "$max" ]; then
  echo 'ERROR : Fatal error received - not deleting any more files: max delete limit reached' >&2
  exit 7
fi
if [ -n "$STUB_RCLONE_HANG" ]; then exec sleep 30; fi
if [ -n "$STUB_RCLONE_FAIL" ]; then exit 1; fi
`,
  logger: `#!/bin/sh
printf 'logger %s\\n' "$*" >> "$STUB_LOG"
${fd9Probe('logger')}
`,
  curl: `#!/bin/sh
printf 'curl %s\\n' "$*" >> "$STUB_LOG"
${envLine('curl')}
${fd9Probe('curl')}
printf 'curl-stdin %s\\n' "$(cat)" >> "$STUB_LOG"
[ -z "$CURL_FAIL" ]
`,
};

// macOS (bash 3.2, BSD userland) is not representative of the server: there the tests fall back to perl
// shims for GNU timeout and util-linux flock. On Linux (CI) the real tools run; command -v decides.
// The timeout shim keeps GNU's contract: forwards TERM to the command, exit 124 on expiry. With
// TIMEOUT_LOG set it also logs its argv (used only by the argv test). -k is accepted, not simulated.
const timeoutShim = `#!/usr/bin/perl
if ($ENV{TIMEOUT_LOG}) { open(my $log, '>>', $ENV{STUB_LOG}); print $log "timeout @ARGV\\n"; close $log; }
if ($ARGV[0] eq '-k') { shift; shift; }
my $t = shift; my $pid = fork();
if ($pid == 0) { exec @ARGV or exit 127; }
$SIG{TERM} = sub { kill 'TERM', $pid; waitpid($pid, 0); exit 143; };
$SIG{ALRM} = sub { kill 'TERM', $pid; waitpid($pid, 0); exit 124; };
alarm $t; waitpid($pid, 0); alarm 0;
exit($? & 127 ? 128 + ($? & 127) : $? >> 8);
`;
const hasTool = (tool: string) =>
  spawnSync('sh', ['-c', `command -v ${tool}`], {
    env: { NODE_ENV: 'test', PATH: '/usr/bin:/bin' },
  }).status === 0;
const hasTimeout = hasTool('timeout');

// macOS has no flock(1); CI (Linux) uses util-linux flock. The shim takes a real flock(2) lock on the
// inherited fd: the lock belongs to the open file, which the script keeps, so it holds after perl exits.
const flockShim = `#!/usr/bin/perl
use Fcntl ':flock';
my ($opt, $fd) = @ARGV;
open(my $fh, '>&=', $fd) or exit 1;
exit(flock($fh, LOCK_EX | LOCK_NB) ? 0 : 1);
`;
const hasFlock = hasTool('flock');

const fixtures: string[] = [];
afterEach(() => {
  for (const dir of fixtures.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const tempDir = (prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  fixtures.push(dir);
  return dir;
};

const setup = (extraStubs: Record<string, string> = {}) => {
  const root = tempDir('db-backup-');
  const bin = join(root, 'bin');
  mkdirSync(bin);
  for (const [name, body] of Object.entries({ ...stubs, ...extraStubs })) {
    writeFileSync(join(bin, name), body, { mode: 0o755 });
  }
  if (!hasFlock) writeFileSync(join(bin, 'flock'), flockShim, { mode: 0o755 });
  if (!hasTimeout) writeFileSync(join(bin, 'timeout'), timeoutShim, { mode: 0o755 });
  const ca = join(root, 'supabase-ca.crt');
  writeFileSync(ca, 'dummy CA');
  chmodSync(ca, 0o644);
  return { root, bin, ca, backupDir: join(root, 'backups'), log: join(root, 'stub.log') };
};

type Fixture = ReturnType<typeof setup>;
type Env = Record<string, string | undefined>;

const buildEnv = (fx: Fixture, env: Env): NodeJS.ProcessEnv => {
  const fullEnv: NodeJS.ProcessEnv = {
    NODE_ENV: 'test',
    PATH: `${fx.bin}:/usr/bin:/bin`,
    HOME: fx.root,
    STUB_LOG: fx.log,
    SUPABASE_DB_URL: DIRECT_URL,
    BACKUP_PROJECT_REF: PROD_REF,
    BACKUP_AGE_RECIPIENT: 'age1examplepublickey',
    BACKUP_DIR: fx.backupDir,
    BACKUP_STORAGE_REMOTE: 'supabase-s3:provider-images',
    BACKUP_SSL_ROOT_CERT: fx.ca,
  };
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete fullEnv[key];
    else fullEnv[key] = value;
  }
  return fullEnv;
};

const readLog = (fx: Fixture) => (existsSync(fx.log) ? readFileSync(fx.log, 'utf8') : '');

const run = (fx: Fixture, env: Env = {}, bashArgs: string[] = []) => {
  const result = spawnSync('bash', [...bashArgs, script], {
    cwd: fx.root,
    env: buildEnv(fx, env),
    encoding: 'utf8',
  });
  return { ...result, output: `${result.stdout}${result.stderr}`, log: readLog(fx) };
};

// For tests that act on a run while it is still going (signals, a held lock).
const start = (fx: Fixture, env: Env = {}) => {
  const child = spawn('bash', [script], { cwd: fx.root, env: buildEnv(fx, env) });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => (stdout += chunk));
  child.stderr.on('data', (chunk) => (stderr += chunk));
  // 'exit' fires when bash exits; 'close' waits until every holder of its stdout/stderr (children
  // included) is gone. Tests about what is still alive when the script exits must use onExit.
  let onExit: (() => void) | undefined;
  const exited = new Promise<void>((resolve) => {
    onExit = resolve;
  });
  child.on('exit', () => onExit?.());
  const done = new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve) =>
    child.on('close', (status) => resolve({ status, stdout, stderr })),
  );
  return { child, exited, done };
};

const waitFor = async (check: () => boolean, ms = 10_000) => {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error('waitFor timed out');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
};

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const dumps = (dir: string) =>
  existsSync(dir)
    ? readdirSync(dir)
        .filter((name) => name.endsWith('.dump.age'))
        .sort()
    : [];

const logLine = (log: string, prefix: string) =>
  log.split('\n').find((line) => line.startsWith(prefix));

// Every file under dir, recursively.
const allFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? allFiles(path) : [path];
  });

// 16 old dumps (2000-01-01 .. 2000-01-16) and 16 removed-image folders with an old mtime.
const makeBackupDir = (fx: Fixture) => mkdirSync(fx.backupDir, { mode: 0o700 });

const seed = (fx: Fixture, count = 16) => {
  makeBackupDir(fx);
  mkdirSync(join(fx.backupDir, 'storage', 'deleted'), { recursive: true });
  for (let day = 1; day <= count; day += 1) {
    const stamp = `200001${String(day).padStart(2, '0')}T030000Z`;
    writeFileSync(join(fx.backupDir, `db-${stamp}.dump.age`), 'old');
    const deleted = join(fx.backupDir, 'storage', 'deleted', stamp);
    mkdirSync(deleted);
    utimesSync(deleted, OLD, OLD);
  }
};

describe('db backup script (#1131)', { timeout: spawnTestTimeoutMs }, () => {
  describe('dumps production public, auth and storage metadata from SUPABASE_DB_URL', () => {
    it.each([
      ['direct connection', DIRECT_URL],
      ['session pooler', POOLER_URL],
    ])('accepts the production %s', (_label, url) => {
      const fx = setup();
      const result = run(fx, { SUPABASE_DB_URL: url });
      expect(result.status, result.output).toBe(0);
      expect(result.log).toMatch(/^pg_dump .*-n public/m);
      expect(result.log).toMatch(/^pg_dump .*-n auth/m);
      expect(result.log).toMatch(/^pg_dump .*-n storage/m);
      expect(dumps(fx.backupDir)).toHaveLength(1);
    });

    it.each<[string, Env, string]>([
      [
        'the UAT project',
        { SUPABASE_DB_URL: DIRECT_URL.replaceAll(PROD_REF, UAT_REF), BACKUP_PROJECT_REF: UAT_REF },
        'BACKUP_PROJECT_REF is the UAT project',
      ],
      [
        'an unknown host',
        { SUPABASE_DB_URL: `postgresql://postgres:${PASSWORD}@db.example.com:5432/postgres` },
        'SUPABASE_DB_URL is not the production project',
      ],
      [
        'another project ref',
        { SUPABASE_DB_URL: DIRECT_URL.replace(PROD_REF, 'zzzzzzzzzzzzzzzzzzzz') },
        'SUPABASE_DB_URL is not the production project',
      ],
      [
        'a query string that can redirect libpq',
        { SUPABASE_DB_URL: `${DIRECT_URL}?host=evil.example.com` },
        'SUPABASE_DB_URL is not the production project',
      ],
      [
        'the transaction pooler port',
        { SUPABASE_DB_URL: POOLER_URL.replace(':5432/', ':6543/') },
        'SUPABASE_DB_URL is not the production project',
      ],
      [
        'a host that only contains the ref',
        {
          SUPABASE_DB_URL: `postgresql://postgres:${PASSWORD}@db.${PROD_REF}.supabase.co.evil.com:5432/postgres`,
        },
        'SUPABASE_DB_URL is not the production project',
      ],
      [
        'a missing age recipient',
        { BACKUP_AGE_RECIPIENT: undefined },
        'BACKUP_AGE_RECIPIENT is not set',
      ],
      [
        'a missing storage remote',
        { BACKUP_STORAGE_REMOTE: undefined },
        'BACKUP_STORAGE_REMOTE is not set',
      ],
      ['GitHub Actions', { GITHUB_ACTIONS: 'true' }, 'refusing to run in GitHub Actions'],
      [
        'a missing Supabase CA file',
        { BACKUP_SSL_ROOT_CERT: '/nonexistent/supabase-ca.crt' },
        'CA certificate not found',
      ],
      [
        'a timeout that is not whole seconds',
        { BACKUP_TIMEOUT: '1h' },
        'BACKUP_TIMEOUT must be whole seconds',
      ],
      [
        'a heartbeat URL that is not https',
        { HEARTBEAT_URL: 'http://hc-ping.example/x' },
        'HEARTBEAT_URL must start with https://',
      ],
      ...['"', '\\', ' ', '\n'].map(
        (bad) =>
          [
            `a heartbeat URL containing ${JSON.stringify(bad)}`,
            { HEARTBEAT_URL: `https://hc-ping.example/a${bad}b` },
            'HEARTBEAT_URL must start with https://',
          ] as [string, Env, string],
      ),
    ])('refuses %s with a clear reason and never runs pg_dump', (_label, env, reason) => {
      const fx = setup();
      const result = run(fx, env);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(`BACKUP FAILED: ${reason}`);
      expect(result.log).not.toContain('pg_dump');
      expect(dumps(fx.backupDir)).toHaveLength(0);
    });

    it.each([
      ['group-writable', 0o664],
      ['world-writable', 0o646],
    ])('refuses a %s CA file', (_label, mode) => {
      const fx = setup();
      chmodSync(fx.ca, mode);
      const result = run(fx);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(
        'BACKUP FAILED: CA certificate must be owned by root or the running user and not group- or world-writable',
      );
      expect(result.log).not.toContain('pg_dump');
    });

    it('never logs the connection URL or password, on refusal or on pg_dump failure', () => {
      const refused = run(setup(), { SUPABASE_DB_URL: `${DIRECT_URL}?host=x` });
      const failed = run(setup(), { STUB_DUMP_FAIL: '1' });
      for (const result of [refused, failed]) {
        expect(result.status).not.toBe(0);
        expect(result.output).not.toContain(PASSWORD);
        expect(result.log.replace(/^pg_dump.*$/gm, '')).not.toContain(PASSWORD);
      }
    });

    it.each([
      ['bash -x', {}, ['-x']],
      ['SHELLOPTS=xtrace', { SHELLOPTS: 'xtrace' }, []],
    ])('does not leak the URL or password under %s', (_label, env, bashArgs) => {
      const ok = run(setup(), env, bashArgs);
      const refused = run(setup(), { ...env, SUPABASE_DB_URL: `${DIRECT_URL}?x` }, bashArgs);
      expect(ok.status, ok.output).toBe(0);
      for (const result of [ok, refused]) {
        expect(result.output).not.toContain(PASSWORD);
        expect(result.output).not.toContain('postgresql://');
      }
    });

    it.each([
      ['direct connection', DIRECT_URL],
      ['session pooler', POOLER_URL],
    ])('keeps the password out of the pg_dump command line (%s)', (_label, url) => {
      // Percent-encoded in the URL, as Supabase's connection strings require for special characters.
      const fx = setup();
      const result = run(fx, { SUPABASE_DB_URL: url.replace(PASSWORD, 'p%40ss%24w0rd') });
      expect(result.status, result.output).toBe(0);
      const argv = logLine(result.log, 'pg_dump ');
      expect(argv).toBeDefined();
      expect(argv).not.toContain('p%40ss');
      expect(argv).toContain(`${PROD_REF}`);
      expect(result.log).toContain('pg_dump-env PGPASSWORD=p@ss$w0rd ');
    });

    // CI runs these on Linux bash 5 (the server needs bash 4+); macOS bash 3.2 is not representative.
    it.each([
      ['%00', 'pw%00x'],
      ['%zz', 'pw%zz'],
      ['a trailing %4', 'pw%4'],
    ])('refuses a password with %s before connecting', (_label, password) => {
      const fx = setup();
      const result = run(fx, { SUPABASE_DB_URL: DIRECT_URL.replace(PASSWORD, password) });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toMatch(
        /BACKUP FAILED: the SUPABASE_DB_URL password has a malformed percent escape or %00/,
      );
      expect(result.log).not.toContain('pg_dump');
    });

    it('keeps a plus sign literal (URL userinfo, not form encoding)', () => {
      const fx = setup();
      const result = run(fx, { SUPABASE_DB_URL: DIRECT_URL.replace(PASSWORD, 'a+b') });
      expect(result.status, result.output).toBe(0);
      expect(result.log).toContain('pg_dump-env PGPASSWORD=a+b ');
    });

    it('keeps a trailing newline in a percent-encoded password (%0a)', () => {
      const fx = setup();
      const result = run(fx, { SUPABASE_DB_URL: DIRECT_URL.replace(PASSWORD, 'pw%0a') });
      expect(result.status, result.output).toBe(0);
      expect(result.log).toContain('pg_dump-env PGPASSWORD=pw\n PGSSLMODE=');
    });

    it('gives pg_dump only its own libpq settings: verify-full TLS, no inherited PG* or URL', () => {
      const fx = setup();
      const result = run(fx, { PGSSLKEY: '/tmp/attacker.key', PGSSLMODE: 'disable' });
      expect(result.status, result.output).toBe(0);
      const env = logLine(result.log, 'pg_dump-env ');
      expect(env).toContain('PGSSLMODE=verify-full ');
      expect(env).toContain(`PGSSLROOTCERT=${fx.ca} `);
      expect(env).toMatch(/PGCONNECT_TIMEOUT=\d+ /);
      expect(env).toContain('PGSSLKEY= ');
      expect(env).toMatch(/SUPABASE_DB_URL=$/);
    });

    it('gives PGPASSWORD to pg_dump only, HEARTBEAT_URL to no tool, and a clean rclone env', () => {
      const fx = setup();
      const result = run(fx, {
        HEARTBEAT_URL: HEARTBEAT,
        RCLONE_STRAY: 'from-caller',
        RCLONE_CONFIG: '/tmp/caller-rclone.conf',
      });
      expect(result.status, result.output).toBe(0);
      expect(logLine(result.log, 'pg_dump-env ')).toContain(`PGPASSWORD=${PASSWORD} `);
      for (const tool of ['age', 'rclone', 'curl']) {
        const env = logLine(result.log, `${tool}-env `);
        expect(env, tool).toContain('PGPASSWORD= ');
        expect(env, tool).toContain('HEARTBEAT_URL= ');
      }
      expect(logLine(result.log, 'rclone-env ')).toMatch(
        new RegExp(`RCLONE_CONFIG=${fx.root}/\\.config/rclone/rclone\\.conf RCLONE_STRAY=$`),
      );
    });

    it('runs pg_dump and rclone under one timeout with a kill-after grace', () => {
      // The one test that needs timeout's argv, so it always uses the logging shim.
      const fx = setup({ timeout: timeoutShim });
      const result = run(fx, { BACKUP_TIMEOUT: '120', TIMEOUT_LOG: '1' });
      expect(result.status, result.output).toBe(0);
      expect(result.log).toMatch(/^timeout -k 30 120 pg_dump /m);
      expect(result.log).toMatch(/^timeout -k 30 120 rclone sync /m);
    });

    it('stops a hanging pg_dump at the timeout and keeps no dump', () => {
      const fx = setup();
      seed(fx);
      const started = Date.now();
      const result = run(fx, { STUB_DUMP_HANG: '1', BACKUP_TIMEOUT: '1' });
      expect(Date.now() - started).toBeLessThan(20_000);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('BACKUP FAILED: database dump timed out after 1 s');
      expect(dumps(fx.backupDir)).toHaveLength(16);
    });

    it.each(['SIGTERM', 'SIGINT', 'SIGHUP'] as const)(
      'on %s waits for a slow-to-die pg_dump, then fails once and cleans up',
      async (signal) => {
        const fx = setup();
        const { child, exited, done } = start(fx, {
          STUB_DUMP_SLOW_DIE: '1',
          BACKUP_TIMEOUT: '600',
        });
        await waitFor(() => readLog(fx).includes('pg_dump-pid '));
        const pid = Number(/^pg_dump-pid (\d+)$/m.exec(readLog(fx))?.[1]);
        const started = Date.now();
        child.kill(signal);
        await exited;
        // The script may only exit once pg_dump is gone.
        const pgDumpAliveAtExit = alive(pid);
        const elapsedAtExit = Date.now() - started;
        const result = await done;
        expect(pgDumpAliveAtExit).toBe(false);
        expect(readLog(fx)).toContain('pg_dump-exited');
        expect(elapsedAtExit).toBeGreaterThanOrEqual(1_500);
        expect(Date.now() - started).toBeLessThan(15_000);
        expect(result.status).not.toBe(0);
        expect(result.stdout).not.toContain('BACKUP OK');
        expect(result.stderr.match(/BACKUP FAILED/g)).toEqual(['BACKUP FAILED']);
        expect(result.stderr).toContain('BACKUP FAILED: interrupted by a signal');
        expect(readdirSync(fx.backupDir).filter((name) => name.includes('partial'))).toEqual([]);
        expect(dumps(fx.backupDir)).toHaveLength(0);
        // The lock is free again: a fresh run succeeds.
        expect(run(fx).status).toBe(0);
      },
    );
  });

  describe('encrypts the dump with age before it is written anywhere', () => {
    it('writes only age output; the plaintext dump never reaches disk', () => {
      const fx = setup();
      const result = run(fx);
      expect(result.status, result.output).toBe(0);
      expect(result.log).toMatch(/^age -r age1examplepublickey/m);
      const [dump] = dumps(fx.backupDir);
      expect(readFileSync(join(fx.backupDir, dump), 'utf8')).toMatch(/^age-encryption\.org\/v1\n/);
      // bin/ holds the stub sources, which contain the marker by design.
      for (const file of allFiles(fx.root).filter((path) => !path.startsWith(fx.bin))) {
        expect(readFileSync(file, 'utf8'), file).not.toContain(PLAINTEXT);
      }
    });

    it('fails on an age error: no new dump, no partial file, nothing pruned', () => {
      const fx = setup();
      seed(fx);
      const result = run(fx, { AGE_FAIL: '1' });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('BACKUP FAILED: encryption failed (age exit 1)');
      expect(dumps(fx.backupDir)).toHaveLength(16);
      expect(readdirSync(fx.backupDir).filter((name) => name.includes('partial'))).toEqual([]);
      expect(readdirSync(join(fx.backupDir, 'storage', 'deleted'))).toHaveLength(16);
    });
  });

  describe('copies the provider-images bucket files to the same location', () => {
    it('mirrors the bucket with rclone and moves removed files to a dated folder', () => {
      const fx = setup();
      const result = run(fx);
      expect(result.status, result.output).toBe(0);
      const rclone = logLine(result.log, 'rclone ');
      expect(rclone).toContain('sync supabase-s3:provider-images');
      expect(rclone).toContain(`${fx.backupDir}/storage/current`);
      expect(rclone).toMatch(
        new RegExp(`--backup-dir ${fx.backupDir}/storage/deleted/\\d{8}T\\d{6}Z`),
      );
    });

    it.each([
      ['a safe default', {}, '--max-delete 100'],
      ['BACKUP_MAX_DELETE', { BACKUP_MAX_DELETE: '5' }, '--max-delete 5'],
    ])('caps how many files one sync may remove (%s)', (_label, env, flag) => {
      const fx = setup();
      const result = run(fx, env);
      expect(result.status, result.output).toBe(0);
      expect(logLine(result.log, 'rclone ')).toContain(flag);
    });

    it('a tripped delete cap fails the run, keeps tonight’s dump and prunes nothing', () => {
      const fx = setup();
      seed(fx);
      const result = run(fx, { STUB_RCLONE_WOULD_DELETE: '150' });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('BACKUP FAILED: storage copy failed (rclone exit 7)');
      expect(dumps(fx.backupDir)).toHaveLength(17);
      expect(readdirSync(join(fx.backupDir, 'storage', 'deleted'))).toHaveLength(16);
    });

    it('a raised BACKUP_MAX_DELETE lets an intended clean-up through', () => {
      const fx = setup();
      const result = run(fx, { STUB_RCLONE_WOULD_DELETE: '150', BACKUP_MAX_DELETE: '200' });
      expect(result.status, result.output).toBe(0);
    });

    it('fails on an rclone error: keeps the new dump, prunes nothing', () => {
      const fx = setup();
      seed(fx);
      const result = run(fx, { STUB_RCLONE_FAIL: '1' });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('BACKUP FAILED: storage copy failed (rclone exit 1)');
      expect(dumps(fx.backupDir)).toHaveLength(17);
      expect(readdirSync(join(fx.backupDir, 'storage', 'deleted'))).toHaveLength(16);
    });

    it('stops a hanging rclone at the timeout', () => {
      const fx = setup();
      const started = Date.now();
      const result = run(fx, { STUB_RCLONE_HANG: '1', BACKUP_TIMEOUT: '1' });
      expect(Date.now() - started).toBeLessThan(20_000);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('BACKUP FAILED: storage copy timed out after 1 s');
    });
  });

  describe('keeps the last 14 daily dumps and deletes older ones', () => {
    it('deletes the oldest dumps beyond 14 and removed-file folders older than 14 days', () => {
      const fx = setup();
      seed(fx);
      const recent = join(fx.backupDir, 'storage', 'deleted', '20991231T030000Z');
      mkdirSync(recent);
      const result = run(fx);
      expect(result.status, result.output).toBe(0);
      const left = dumps(fx.backupDir);
      expect(left).toHaveLength(14);
      expect(left).not.toContain('db-20000101T030000Z.dump.age');
      expect(left).not.toContain('db-20000103T030000Z.dump.age');
      expect(left).toContain('db-20000104T030000Z.dump.age');
      expect(readdirSync(join(fx.backupDir, 'storage', 'deleted'))).toEqual(['20991231T030000Z']);
    });

    it('ignores hand-named and empty files: they take no slot and are never deleted', () => {
      const fx = setup();
      seed(fx);
      writeFileSync(join(fx.backupDir, 'db-manual-before-migration.dump.age'), 'kept by hand');
      writeFileSync(join(fx.backupDir, 'db-20991231T000000Z.dump.age'), '');
      const result = run(fx);
      expect(result.status, result.output).toBe(0);
      const left = dumps(fx.backupDir);
      expect(left).toContain('db-manual-before-migration.dump.age');
      expect(left).toContain('db-20991231T000000Z.dump.age');
      // 16 seeded + 1 new = 17 real dumps; the 3 oldest go.
      expect(left).not.toContain('db-20000103T030000Z.dump.age');
      expect(left).toContain('db-20000104T030000Z.dump.age');
      expect(left).toHaveLength(16);
    });

    it('removes partial files older than a day left by a killed run', () => {
      const fx = setup();
      makeBackupDir(fx);
      const stale = join(fx.backupDir, '.db-20000101T030000Z.partial');
      writeFileSync(stale, 'ciphertext from a killed run');
      utimesSync(stale, OLD, OLD);
      const result = run(fx);
      expect(result.status, result.output).toBe(0);
      expect(existsSync(stale)).toBe(false);
    });

    it('refuses a second run while another holds the lock, and deletes nothing', async () => {
      const fx = setup();
      seed(fx);
      // Another process holds flock(2) on the lock file, as a running backup would.
      const holder = spawn('perl', [
        '-e',
        'use Fcntl ":flock"; $| = 1; open(my $f, ">>", $ARGV[0]) or die; flock($f, LOCK_EX) or die; print "locked\\n"; sleep 30',
        join(fx.backupDir, '.lock'),
      ]);
      try {
        await new Promise<void>((resolve) => holder.stdout.once('data', () => resolve()));
        const result = run(fx);
        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain('BACKUP FAILED: another backup run holds the lock');
        expect(result.log).not.toContain('pg_dump');
        expect(dumps(fx.backupDir)).toHaveLength(16);
      } finally {
        holder.kill();
      }
    });

    it('is not blocked by a lock file left behind by a dead run', () => {
      const fx = setup();
      makeBackupDir(fx);
      writeFileSync(join(fx.backupDir, '.lock'), '');
      utimesSync(join(fx.backupDir, '.lock'), OLD, OLD);
      const result = run(fx);
      expect(result.status, result.output).toBe(0);
    });

    it('deletes nothing when the dump fails, and leaves no partial file', () => {
      const fx = setup();
      seed(fx);
      const result = run(fx, { STUB_DUMP_FAIL: '1' });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('BACKUP FAILED: database dump failed (pg_dump exit 1)');
      expect(dumps(fx.backupDir)).toHaveLength(16);
      expect(readdirSync(fx.backupDir).filter((name) => name.includes('partial'))).toEqual([]);
    });
  });

  describe('writes to a private location, never the repo or a CI artifact', () => {
    const gitRepo = () => {
      const repo = tempDir('db-backup-repo-');
      spawnSync('git', ['init', '-q', repo]);
      mkdirSync(join(repo, 'sub'));
      return repo;
    };

    it.each([
      ['plain', () => ({})],
      ['GIT_DIR pointing elsewhere', () => ({ GIT_DIR: '/nonexistent' })],
      ['GIT_WORK_TREE pointing elsewhere', () => ({ GIT_WORK_TREE: tmpdir() })],
      [
        'GIT_CEILING_DIRECTORIES hiding the repo',
        (repo: string) => ({ GIT_CEILING_DIRECTORIES: repo }),
      ],
    ])('refuses a BACKUP_DIR inside a git checkout (%s)', (_label, gitEnv) => {
      const fx = setup();
      const repo = gitRepo();
      const backupDir = join(repo, 'sub', 'backups');
      const result = run(fx, { BACKUP_DIR: backupDir, ...gitEnv(repo) });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('BACKUP FAILED: BACKUP_DIR is inside a git checkout');
      expect(existsSync(backupDir)).toBe(false);
    });

    it('fails closed when git gives any answer but "not a git repository"', () => {
      const fx = setup({
        git: `#!/bin/sh
echo "fatal: detected dubious ownership in repository at '/srv'" >&2
exit 128
`,
      });
      const result = run(fx);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(
        'BACKUP FAILED: could not confirm BACKUP_DIR is outside a git checkout',
      );
      expect(result.log).not.toContain('pg_dump');
    });

    it('creates a new BACKUP_DIR with mode 700', () => {
      const fx = setup();
      expect(run(fx).status).toBe(0);
      expect(statSync(fx.backupDir).mode & 0o777).toBe(0o700);
    });

    it.each([
      ['group-readable', 0o750],
      ['world-readable', 0o705],
    ])('refuses an existing %s BACKUP_DIR instead of fixing it', (_label, mode) => {
      const fx = setup();
      mkdirSync(fx.backupDir);
      chmodSync(fx.backupDir, mode);
      const result = run(fx);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('BACKUP FAILED: BACKUP_DIR must be mode 700 or stricter');
      expect(result.log).not.toContain('pg_dump');
    });

    it('refuses a BACKUP_DIR that is a symlink', () => {
      const fx = setup();
      const real = join(fx.root, 'real-backups');
      mkdirSync(real, { mode: 0o700 });
      symlinkSync(real, fx.backupDir);
      const result = run(fx);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('BACKUP FAILED: BACKUP_DIR must be a real directory');
      expect(result.log).not.toContain('pg_dump');
    });

    it('refuses a lock path that is a symlink', () => {
      const fx = setup();
      makeBackupDir(fx);
      symlinkSync(join(fx.root, 'elsewhere'), join(fx.backupDir, '.lock'));
      const result = run(fx);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('BACKUP FAILED: the lock path');
      expect(result.log).not.toContain('pg_dump');
    });

    it('names the lock file when it cannot be opened', () => {
      const fx = setup();
      makeBackupDir(fx);
      mkdirSync(join(fx.backupDir, '.lock'));
      const result = run(fx);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('BACKUP FAILED: cannot open the lock file');
      expect(result.log).not.toContain('pg_dump');
    });
  });

  describe('reports success and failure in a visible log line', () => {
    it('logs BACKUP OK to stdout and syslog on success', () => {
      const fx = setup();
      const result = run(fx);
      expect(result.stdout).toMatch(/BACKUP OK/);
      expect(result.log).toMatch(/^logger .*BACKUP OK/m);
    });

    it('logs BACKUP FAILED to stderr and syslog on failure', () => {
      const fx = setup();
      const result = run(fx, { STUB_DUMP_FAIL: '1' });
      expect(result.stderr).toMatch(/BACKUP FAILED/);
      expect(result.log).toMatch(/^logger .*BACKUP FAILED/m);
    });

    it('names the cause when the dump step dies without recording its exit codes', () => {
      const fx = setup();
      const result = run(fx, { STUB_AGE_KILL_PARENT: '1' });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(
        'BACKUP FAILED: the dump step ended without recording its exit codes',
      );
    });

    it('no child process inherits the lock fd (fd 9)', () => {
      const fx = setup();
      const ok = run(fx, { HEARTBEAT_URL: HEARTBEAT });
      const failed = run(setup(), { STUB_DUMP_FAIL: '1' });
      expect(ok.status, ok.output).toBe(0);
      for (const tool of ['pg_dump', 'age', 'rclone', 'curl', 'logger']) {
        expect(ok.log, tool).toContain(`${tool} `);
      }
      expect(ok.log).not.toContain('fd9-open');
      expect(failed.log).not.toContain('fd9-open');
    });

    it('logs BACKUP FAILED on an unexpected error too', () => {
      const fx = setup();
      writeFileSync(fx.backupDir, 'a file where the folder should be');
      const result = run(fx);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toMatch(/BACKUP FAILED/);
    });
  });

  describe('optional dead-man switch (HEARTBEAT_URL)', () => {
    it('pings after a successful run, with the URL only on stdin, never in argv or output', () => {
      const fx = setup();
      const result = run(fx, { HEARTBEAT_URL: HEARTBEAT });
      expect(result.status, result.output).toBe(0);
      expect(logLine(result.log, 'curl ')).toMatch(/^curl -q -fsS -m 10 -K -$/);
      expect(logLine(result.log, 'curl-stdin ')).toContain(HEARTBEAT);
      expect(result.output).not.toContain('secret-uuid');
    });

    it('only warns when the ping fails', () => {
      const fx = setup();
      const result = run(fx, { HEARTBEAT_URL: HEARTBEAT, CURL_FAIL: '1' });
      expect(result.status, result.output).toBe(0);
      expect(result.stderr).toContain('BACKUP WARNING: heartbeat ping failed');
      expect(result.output).not.toContain('secret-uuid');
    });

    it('does not ping after a failed run or when unset', () => {
      const failed = run(setup(), { HEARTBEAT_URL: HEARTBEAT, STUB_DUMP_FAIL: '1' });
      const unset = run(setup());
      expect(failed.log).not.toContain('curl ');
      expect(unset.status, unset.output).toBe(0);
      expect(unset.log).not.toContain('curl ');
    });
  });
});
