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

// Stubs log their argv to $STUB_LOG so tests see what ran.
const stubs: Record<string, string> = {
  pg_dump: `#!/bin/sh
printf 'pg_dump %s\\n' "$*" >> "$STUB_LOG"
printf 'pg_dump-env PGPASSWORD=%s\\n' "$PGPASSWORD" >> "$STUB_LOG"
if [ -n "$PG_DUMP_FAIL" ]; then echo 'pg_dump: error: connection failed' >&2; exit 1; fi
printf '${PLAINTEXT}\\n'
`,
  // Fake encryption: a header plus base64, so the plaintext marker cannot appear in the output.
  age: `#!/bin/sh
printf 'age %s\\n' "$*" >> "$STUB_LOG"
printf 'age-encryption.org/v1\\n'
base64
`,
  rclone: `#!/bin/sh
printf 'rclone %s\\n' "$*" >> "$STUB_LOG"
`,
  logger: `#!/bin/sh
printf 'logger %s\\n' "$*" >> "$STUB_LOG"
`,
};

const fixtures: string[] = [];
afterEach(() => {
  for (const dir of fixtures.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const setup = () => {
  const root = mkdtempSync(join(tmpdir(), 'db-backup-'));
  fixtures.push(root);
  const bin = join(root, 'bin');
  mkdirSync(bin);
  for (const [name, body] of Object.entries(stubs)) {
    writeFileSync(join(bin, name), body, { mode: 0o755 });
  }
  return { root, bin, backupDir: join(root, 'backups'), log: join(root, 'stub.log') };
};

type Fixture = ReturnType<typeof setup>;

const run = (fx: Fixture, env: Record<string, string | undefined> = {}) => {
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
  };
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete fullEnv[key];
    else fullEnv[key] = value;
  }
  const result = spawnSync('bash', [script], { cwd: fx.root, env: fullEnv, encoding: 'utf8' });
  const log = existsSync(fx.log) ? readFileSync(fx.log, 'utf8') : '';
  return { ...result, output: `${result.stdout}${result.stderr}`, log };
};

const dumps = (dir: string) =>
  existsSync(dir)
    ? readdirSync(dir)
        .filter((name) => name.endsWith('.dump.age'))
        .sort()
    : [];

// Every file under dir, recursively.
const allFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? allFiles(path) : [path];
  });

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
      ['the UAT project', DIRECT_URL.replaceAll(PROD_REF, UAT_REF)],
      ['an unknown host', `postgresql://postgres:${PASSWORD}@db.example.com:5432/postgres`],
      ['another project ref', DIRECT_URL.replace(PROD_REF, 'zzzzzzzzzzzzzzzzzzzz')],
      ['a query string that can redirect libpq', `${DIRECT_URL}?host=evil.example.com`],
      ['the transaction pooler port', POOLER_URL.replace(':5432/', ':6543/')],
      [
        'a host that only contains the ref',
        `postgresql://postgres:${PASSWORD}@db.${PROD_REF}.supabase.co.evil.com:5432/postgres`,
      ],
    ])('refuses %s and never runs pg_dump', (_label, url) => {
      const fx = setup();
      const result = run(fx, { SUPABASE_DB_URL: url });
      expect(result.status).not.toBe(0);
      expect(result.log).not.toContain('pg_dump');
      expect(dumps(fx.backupDir)).toHaveLength(0);
    });

    it('refuses when BACKUP_PROJECT_REF is the UAT ref', () => {
      const fx = setup();
      const result = run(fx, {
        SUPABASE_DB_URL: DIRECT_URL.replaceAll(PROD_REF, UAT_REF),
        BACKUP_PROJECT_REF: UAT_REF,
      });
      expect(result.status).not.toBe(0);
      expect(result.log).not.toContain('pg_dump');
    });

    it('never logs the connection URL or password, on refusal or on pg_dump failure', () => {
      const refused = run(setup(), { SUPABASE_DB_URL: `${DIRECT_URL}?host=x` });
      const failed = run(setup(), { PG_DUMP_FAIL: '1' });
      for (const result of [refused, failed]) {
        expect(result.status).not.toBe(0);
        expect(result.output).not.toContain(PASSWORD);
        expect(result.log.replace(/^pg_dump.*$/gm, '')).not.toContain(PASSWORD);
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
      const argv = result.log.split('\n').find((line) => line.startsWith('pg_dump '));
      expect(argv).toBeDefined();
      expect(argv).not.toContain('p%40ss');
      expect(argv).toContain(`${PROD_REF}`);
      expect(result.log).toContain('pg_dump-env PGPASSWORD=p@ss$w0rd\n');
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

    it('refuses to run without an age recipient', () => {
      const fx = setup();
      const result = run(fx, { BACKUP_AGE_RECIPIENT: undefined });
      expect(result.status).not.toBe(0);
      expect(result.log).not.toContain('pg_dump');
    });
  });

  describe('copies the provider-images bucket files to the same location', () => {
    it('mirrors the bucket with rclone and moves removed files to a dated folder', () => {
      const fx = setup();
      const result = run(fx);
      expect(result.status, result.output).toBe(0);
      const rclone = result.log.split('\n').find((line) => line.startsWith('rclone '));
      expect(rclone).toContain('sync supabase-s3:provider-images');
      expect(rclone).toContain(`${fx.backupDir}/storage/current`);
      expect(rclone).toMatch(
        new RegExp(`--backup-dir ${fx.backupDir}/storage/deleted/\\d{8}T\\d{6}Z`),
      );
    });

    it('refuses to run without a storage remote', () => {
      const fx = setup();
      const result = run(fx, { BACKUP_STORAGE_REMOTE: undefined });
      expect(result.status).not.toBe(0);
      expect(result.log).not.toContain('pg_dump');
    });
  });

  describe('keeps the last 14 daily dumps and deletes older ones', () => {
    const seed = (fx: Fixture, count: number) => {
      mkdirSync(join(fx.backupDir, 'storage', 'deleted'), { recursive: true });
      for (let day = 1; day <= count; day += 1) {
        const stamp = `200001${String(day).padStart(2, '0')}T030000Z`;
        writeFileSync(join(fx.backupDir, `db-${stamp}.dump.age`), 'old');
        const deleted = join(fx.backupDir, 'storage', 'deleted', stamp);
        mkdirSync(deleted);
        utimesSync(deleted, new Date('2000-01-01'), new Date('2000-01-01'));
      }
    };

    it('deletes the oldest dumps beyond 14 and removed-file folders older than 14 days', () => {
      const fx = setup();
      seed(fx, 16);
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

    it('refuses to start while another run holds the lock, and deletes nothing', () => {
      const fx = setup();
      seed(fx, 16);
      mkdirSync(join(fx.backupDir, '.lock'));
      const result = run(fx);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toMatch(/BACKUP FAILED: .*another run/);
      expect(result.log).not.toContain('pg_dump');
      expect(dumps(fx.backupDir)).toHaveLength(16);
      expect(existsSync(join(fx.backupDir, '.lock'))).toBe(true);
    });

    it('releases the lock after a run', () => {
      const fx = setup();
      expect(run(fx).status).toBe(0);
      expect(existsSync(join(fx.backupDir, '.lock'))).toBe(false);
    });

    it('deletes nothing when the dump fails, and leaves no partial file', () => {
      const fx = setup();
      seed(fx, 16);
      const result = run(fx, { PG_DUMP_FAIL: '1' });
      expect(result.status).not.toBe(0);
      expect(dumps(fx.backupDir)).toHaveLength(16);
      expect(readdirSync(fx.backupDir).filter((name) => name.includes('partial'))).toEqual([]);
    });
  });

  describe('writes to a private location, never the repo or a CI artifact', () => {
    it('refuses a BACKUP_DIR inside a git checkout', () => {
      const fx = setup();
      const repoDir = new URL('../../tmp-backup-test', import.meta.url).pathname;
      const result = run(fx, { BACKUP_DIR: repoDir });
      expect(result.status).not.toBe(0);
      expect(existsSync(repoDir)).toBe(false);
    });

    it('refuses a BACKUP_DIR inside a git checkout even when GIT_DIR points elsewhere', () => {
      const fx = setup();
      const repoDir = new URL('../../tmp-backup-test', import.meta.url).pathname;
      const result = run(fx, { BACKUP_DIR: repoDir, GIT_DIR: join(fx.root, 'nope') });
      expect(result.status).not.toBe(0);
      expect(existsSync(repoDir)).toBe(false);
    });

    it('makes an existing BACKUP_DIR private (mode 700)', () => {
      const fx = setup();
      mkdirSync(fx.backupDir, { mode: 0o755 });
      expect(run(fx).status).toBe(0);
      expect(statSync(fx.backupDir).mode & 0o777).toBe(0o700);
    });

    it('refuses to run inside GitHub Actions', () => {
      const fx = setup();
      const result = run(fx, { GITHUB_ACTIONS: 'true' });
      expect(result.status).not.toBe(0);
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
      const result = run(fx, { PG_DUMP_FAIL: '1' });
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
});
