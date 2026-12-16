import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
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

// Stubs log their argv (and the env they care about) to $STUB_LOG so tests see what ran.
// Hangs use exec so the timeout kills the sleeping process itself and the pipe closes.
const stubs: Record<string, string> = {
  pg_dump: `#!/bin/sh
printf 'pg_dump %s\\n' "$*" >> "$STUB_LOG"
printf 'pg_dump-env PGPASSWORD=%s PGSSLMODE=%s PGSSLROOTCERT=%s PGCONNECT_TIMEOUT=%s PGSSLKEY=%s SUPABASE_DB_URL=%s\\n' \\
  "$PGPASSWORD" "$PGSSLMODE" "$PGSSLROOTCERT" "$PGCONNECT_TIMEOUT" "$PGSSLKEY" "$SUPABASE_DB_URL" >> "$STUB_LOG"
if [ -n "$STUB_DUMP_HANG" ]; then exec sleep 30; fi
if [ -n "$STUB_DUMP_FAIL" ]; then echo 'pg_dump: error: connection failed' >&2; exit 1; fi
printf '${PLAINTEXT}\\n'
`,
  // Fake encryption: a header plus base64, so the plaintext marker cannot appear in the output.
  age: `#!/bin/sh
printf 'age %s\\n' "$*" >> "$STUB_LOG"
if [ -n "$AGE_FAIL" ]; then cat > /dev/null; exit 1; fi
printf 'age-encryption.org/v1\\n'
base64
`,
  rclone: `#!/bin/sh
printf 'rclone %s\\n' "$*" >> "$STUB_LOG"
if [ -n "$RCLONE_HANG" ]; then exec sleep 30; fi
if [ -n "$RCLONE_FAIL" ]; then exit 1; fi
`,
  logger: `#!/bin/sh
printf 'logger %s\\n' "$*" >> "$STUB_LOG"
`,
  curl: `#!/bin/sh
printf 'curl %s\\n' "$*" >> "$STUB_LOG"
printf 'curl-stdin %s\\n' "$(cat)" >> "$STUB_LOG"
[ -z "$CURL_FAIL" ]
`,
};

// macOS has no GNU timeout; CI (Linux) uses the real one. Same contract: exit 124 on expiry.
const timeoutShim = `#!/usr/bin/perl
my $t = shift; my $pid = fork();
if ($pid == 0) { exec @ARGV or exit 127; }
local $SIG{ALRM} = sub { kill 'TERM', $pid; waitpid($pid, 0); exit 124; };
alarm $t; waitpid($pid, 0); alarm 0;
exit($? & 127 ? 128 + ($? & 127) : $? >> 8);
`;
const hasTimeout =
  spawnSync('sh', ['-c', 'command -v timeout'], {
    env: { NODE_ENV: 'test', PATH: '/usr/bin:/bin' },
  }).status === 0;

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
  if (!hasTimeout) writeFileSync(join(bin, 'timeout'), timeoutShim, { mode: 0o755 });
  const ca = join(root, 'supabase-ca.crt');
  writeFileSync(ca, 'dummy CA');
  return { root, bin, ca, backupDir: join(root, 'backups'), log: join(root, 'stub.log') };
};

type Fixture = ReturnType<typeof setup>;

const run = (
  fx: Fixture,
  env: Record<string, string | undefined> = {},
  bashArgs: string[] = [],
) => {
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
  const result = spawnSync('bash', [...bashArgs, script], {
    cwd: fx.root,
    env: fullEnv,
    encoding: 'utf8',
  });
  const log = existsSync(fx.log) ? readFileSync(fx.log, 'utf8') : '';
  return { ...result, output: `${result.stdout}${result.stderr}`, log };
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
const seed = (fx: Fixture, count = 16) => {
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

    it.each([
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
        { BACKUP_DUMP_TIMEOUT: '1h' },
        'BACKUP_DUMP_TIMEOUT must be whole seconds',
      ],
    ])('refuses %s with a clear reason and never runs pg_dump', (_label, env, reason) => {
      const fx = setup();
      const result = run(fx, env);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(`BACKUP FAILED: ${reason}`);
      expect(result.log).not.toContain('pg_dump');
      expect(dumps(fx.backupDir)).toHaveLength(0);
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

    it('stops a hanging pg_dump at the timeout and keeps no dump', () => {
      const fx = setup();
      seed(fx);
      const started = Date.now();
      const result = run(fx, { STUB_DUMP_HANG: '1', BACKUP_DUMP_TIMEOUT: '1' });
      expect(Date.now() - started).toBeLessThan(20_000);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('BACKUP FAILED: database dump timed out after 1 s');
      expect(dumps(fx.backupDir)).toHaveLength(16);
    });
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

    it('fails on an rclone error: keeps the new dump, prunes nothing', () => {
      const fx = setup();
      seed(fx);
      const result = run(fx, { RCLONE_FAIL: '1' });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('BACKUP FAILED: storage copy failed (rclone exit 1)');
      expect(dumps(fx.backupDir)).toHaveLength(17);
      expect(readdirSync(join(fx.backupDir, 'storage', 'deleted'))).toHaveLength(16);
    });

    it('stops a hanging rclone at the timeout', () => {
      const fx = setup();
      const started = Date.now();
      const result = run(fx, { RCLONE_HANG: '1', BACKUP_STORAGE_TIMEOUT: '1' });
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
      mkdirSync(fx.backupDir);
      const stale = join(fx.backupDir, '.db-20000101T030000Z.partial');
      writeFileSync(stale, 'ciphertext from a killed run');
      utimesSync(stale, OLD, OLD);
      const result = run(fx);
      expect(result.status, result.output).toBe(0);
      expect(existsSync(stale)).toBe(false);
    });

    it('refuses to start while another run holds the lock, and leaves its lock alone', () => {
      const fx = setup();
      seed(fx);
      mkdirSync(join(fx.backupDir, '.lock'));
      const result = run(fx);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toMatch(/BACKUP FAILED: another run holds/);
      expect(result.log).not.toContain('pg_dump');
      expect(dumps(fx.backupDir)).toHaveLength(16);
      expect(existsSync(join(fx.backupDir, '.lock'))).toBe(true);
    });

    it('takes over a lock older than the stale limit, says so, and releases it', () => {
      const fx = setup();
      mkdirSync(join(fx.backupDir, '.lock'), { recursive: true });
      utimesSync(join(fx.backupDir, '.lock'), OLD, OLD);
      const result = run(fx);
      expect(result.status, result.output).toBe(0);
      expect(result.stderr).toContain('BACKUP WARNING: removed a stale lock');
      expect(result.log).toMatch(/^logger .*stale lock/m);
      expect(existsSync(join(fx.backupDir, '.lock'))).toBe(false);
    });

    it('releases the lock after a run', () => {
      const fx = setup();
      expect(run(fx).status).toBe(0);
      expect(existsSync(join(fx.backupDir, '.lock'))).toBe(false);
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

    it('makes an existing BACKUP_DIR private (mode 700)', () => {
      const fx = setup();
      mkdirSync(fx.backupDir, { mode: 0o755 });
      expect(run(fx).status).toBe(0);
      expect(statSync(fx.backupDir).mode & 0o777).toBe(0o700);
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
      expect(logLine(result.log, 'curl ')).toMatch(/-fsS -m 10 -K -/);
      expect(logLine(result.log, 'curl ')).not.toContain('hc-ping');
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
