# Production database and storage backup

Supabase Free has no automatic backups. `scripts/db/backup.sh` (#1131) runs every night on the Hetzner server in Nuremberg, Germany, and writes to `/var/backups/uflow` on that server. Each run dumps the database (schemas `public`, `auth`, `storage`) encrypted with `age`, mirrors the `provider-images` bucket, and keeps 14 days. What one run does, every guard and every failure reason are listed in the header of `scripts/db/backup.sh`; this page covers setup, operation and restore.

Claims marked **(unverified)** were not checked against a primary source. Everything else names where it was checked.

## First run on the server: checklist

Do these in order, as root on the server unless a step says Mac. Tick each one.

1. **Tools.** Install them:

   ```bash
   apt-get install -y age rclone git coreutils util-linux procps curl
   ```

   `util-linux` gives `flock`, `procps` gives `pkill`. The server needs bash 4 or newer (`bash --version`).

2. **pg_dump version.** In the Supabase SQL editor run `select version();`. Install `postgresql-client-<major>` with that major version or newer from the PGDG apt repo (a Debian/Ubuntu default may be older). Check with `pg_dump --version`. A `pg_dump` older than the server refuses to dump.

3. **Mac: create the age key.** On your Mac, not the server:

   ```bash
   age-keygen -o uflow-backup.key   # prints "Public key: age1..."
   ```

   Store `uflow-backup.key` in Proton Pass and on one offline medium. It is the only way to read a backup. **The private key never goes on the server.** Only the public key (`age1...`) does, in step 6.

4. **Supabase CA file.** Supabase dashboard > Database Settings > SSL Configuration, download the certificate ([SSL enforcement docs](https://supabase.com/docs/guides/platform/ssl-enforcement)). Then:

   ```bash
   install -d -m 755 /etc/uflow-backup
   install -m 644 -o root -g root prod-ca.crt /etc/uflow-backup/supabase-ca.crt
   ```

   The script refuses a CA file that isn't owned by root (or the user running it) or that is group- or world-writable.

5. **Storage S3 key and rclone.** Supabase dashboard > Storage > S3 Connection: enable it and create an access key. Whether this is offered on the Free plan is **(unverified)**; if it isn't, stop and tell the foreman. Write `/root/.config/rclone/rclone.conf` with mode 600 (the script always uses `$HOME/.config/rclone/rclone.conf` and ignores any `RCLONE_*` variables):

   ```ini
   [supabase-s3]
   type = s3
   provider = Other
   access_key_id = <from dashboard>
   secret_access_key = <from dashboard>
   endpoint = https://<prod-ref>.storage.supabase.co/storage/v1/s3
   region = <project region from the same page>
   ```

   The endpoint format is from Supabase's [S3 authentication docs](https://supabase.com/docs/guides/storage/s3/authentication). `provider = Other` as the right rclone setting for Supabase is **(unverified)**. This key can read and write every bucket; treat it like the service role key.

6. **Env file.** Create `/etc/uflow-backup.env`, then `chown root:root` and `chmod 600` it:

   ```bash
   SUPABASE_DB_URL='postgresql://postgres:<password>@db.<prod-ref>.supabase.co:5432/postgres'
   BACKUP_PROJECT_REF='<prod-ref>'
   BACKUP_AGE_RECIPIENT='age1...'
   BACKUP_DIR='/var/backups/uflow'
   BACKUP_STORAGE_REMOTE='supabase-s3:provider-images'
   # Optional, defaults shown:
   # BACKUP_SSL_ROOT_CERT='/etc/uflow-backup/supabase-ca.crt'
   # BACKUP_TIMEOUT='3600'
   # BACKUP_MAX_DELETE='100'
   # HEARTBEAT_URL='https://hc-ping.com/<uuid>'
   ```

   - Keep the single quotes: the shell reads this file, so an unquoted `$` or backtick in the password would be expanded.
   - Percent-encode special characters in the password (`@` is `%40`). The script decodes it and hands it to `pg_dump` alone.
   - Direct host or pooler: use the direct host if the server has IPv6 (`ip -6 addr`; Hetzner Cloud servers get IPv6 by default **(unverified)**). Without IPv6, use the session pooler string from Supabase > Connect (`postgres.<prod-ref>:<password>@aws-N-<region>.pooler.supabase.com:5432`).

7. **Script.** `install -m 700 scripts/db/backup.sh /opt/uflow-backup/backup.sh`. Copy it again whenever it changes on `main`.

8. **One manual run.**

   ```bash
   set -a; . /etc/uflow-backup.env; set +a; /opt/uflow-backup/backup.sh
   ```

   It must end with `BACKUP OK: db-<stamp>.dump.age`. TLS is `verify-full`. Supabase's docs show `verify-full` against the pooler host only; against the direct host it is **(unverified)**. This run is the check: if the direct host fails with a certificate or host-name error, switch `SUPABASE_DB_URL` to the session pooler string and run again.

9. **Schedule.** Add the cron file from the next section, then check the next morning with `journalctl -t uflow-backup --since today`.

10. **Restore one dump into a scratch database.** Copy that night's `db-<stamp>.dump.age` to your Mac and follow "Test restore" below. Then fill in the production row of the restore record. Until that row is filled in, nobody has restored a production backup.

## Schedule and failure alert

`/etc/cron.d/uflow-backup`:

```cron
MAILTO=<owner email>
15 3 * * * root umask 077; touch /var/log/uflow-backup.log; chmod 600 /var/log/uflow-backup.log; set -a; . /etc/uflow-backup.env; set +a; /opt/uflow-backup/backup.sh >>/var/log/uflow-backup.log
```

- Success: one `BACKUP OK` line in `/var/log/uflow-backup.log` and in syslog. No mail.
- Failure: `BACKUP FAILED: <reason>` goes to stderr, which cron mails to `MAILTO` (needs a working mail setup on the server), and to syslog. Failure mails can contain the database host and the project ref, never the password; keep `MAILTO` to the owner.
- Check any time: `journalctl -t uflow-backup --since "2 days ago"`. No line for today means cron didn't run.
- Dead-man switch (recommended, because cron mail may not be set up): create a check at a healthchecks-style service such as healthchecks.io (free tier **(unverified)**), one ping per day with a few hours' grace, and put its `https://` ping URL in `HEARTBEAT_URL`. The script pings only after a fully successful run. The service then emails you when a night is missed for any reason, including the server being down. Without `HEARTBEAT_URL`, no ping is sent.

Optional copy to your Mac: `rsync -a --delete root@<server>:/var/backups/uflow/ ~/Backups/uflow/`. Keep `--delete`, or the Mac keeps backups past 14 days. The dumps are encrypted; `storage/current` holds the image files as they are.

## When a night fails

- **`storage copy failed (rclone exit 7)` every night:** most likely the delete cap tripped. rclone wanted to remove more than `BACKUP_MAX_DELETE` files, so it stopped. The exit code 7 for this case is **(unverified)**; read the rclone line in the log or mail. The cap trips again every night until someone steps in. Check the bucket in the Supabase dashboard:
  - Files really gone by mistake: restore them from `storage/current` (they are still there) before anything else.
  - Clean-up was intended: run once by hand with a higher cap, e.g. `BACKUP_MAX_DELETE=500` added to the manual-run command.
  - Wrong bucket or remote in the env file: fix `BACKUP_STORAGE_REMOTE`.

  The cap protects only buckets with more than `BACKUP_MAX_DELETE` files. A bucket with 100 files or fewer can be emptied in one run without tripping it; the removed files then sit in `storage/deleted/<stamp>/` for 14 days. That removals into `deleted/` count toward the cap comes from reading rclone's source (`DeleteFileWithBackupDir` calls `Stats.DeleteFile`, which enforces `--max-delete`), not from a test against real rclone: **(unverified)**.

- **Any storage failure:** tonight's dump is kept and nothing is pruned, so dumps pile up until storage works again. That is on purpose.
- **`another backup run holds the lock`:** a run is still going (check `pgrep -af backup.sh`). The lock is a `flock`; the kernel drops it when a run dies, so a dead run never blocks the next one.
- **`timed out after N s`:** the step took longer than `BACKUP_TIMEOUT`. Check the network and database size, then raise `BACKUP_TIMEOUT` if needed.

## Restore

You need the private key (`uflow-backup.key`) and a `pg_restore` of the same major version as the dump. Always pipe `age -d` into `pg_restore`; don't write the decrypted dump to disk.

### Test restore into a scratch database (local Supabase)

```bash
P=/opt/homebrew/opt/postgresql@17/bin   # macOS; match the server's major version
L=postgresql://postgres:postgres@127.0.0.1:54322
psql "$L/postgres" -c "create database restore_check"
psql "$L/restore_check" -c "drop schema public cascade"   # the dump creates it
age -d -i uflow-backup.key db-<stamp>.dump.age | $P/pg_restore --no-owner -d "$L/restore_check"
```

Then run the same count query on prod and on `restore_check` and compare:

```sql
select (select count(*) from public.providers) providers, (select count(*) from public.offers) offers,
       (select count(*) from auth.users) users, (select count(*) from storage.objects) objects,
       (select count(*) from pg_policies where schemaname in ('public','storage')) policies;
```

Expected noise: 6 `permission denied to change default privileges` errors (Supabase-owned defaults, harmless). Any other error is a finding. Drop the scratch database afterwards.

### Disaster restore into a new Supabase project (not rehearsed, #1135)

1. Create a project in the same region. Restore auth and storage rows first (the new project already has these tables), then `public`, whose foreign keys point at `auth.users`:

   ```bash
   age -d -i uflow-backup.key db-<stamp>.dump.age | PGOPTIONS='-c session_replication_role=replica' \
     pg_restore --no-owner --data-only -n auth -n storage -d "$NEW_URL"
   age -d -i uflow-backup.key db-<stamp>.dump.age | pg_restore --no-owner -n public -d "$NEW_URL"
   ```

   Known gaps, to be settled by the rehearsal in #1135:
   - The first step will hit duplicate keys on rows the new project already has: `auth.schema_migrations`, `storage.migrations` and any bucket you created. Leave those tables out with a `pg_restore -l` list edited down and passed as `-L`.
   - If the new project's auth tables have different columns than the dump, the first step fails; restore `auth` into a scratch database and copy the rows with matching columns.
   - The dump is read from a pipe, so `pg_restore` can't seek. Selective restores (`-n`, `-L`) from a pipe can fail with `could not find block ID`. If that happens, decrypt to a file on an encrypted disk, restore, and delete the file.

2. Files: configure an rclone remote for the new project and run `rclone copy /var/backups/uflow/storage/current <new-remote>:provider-images`.
3. Point the app's env vars at the new project, then redo Auth settings (URLs, SMTP, providers) by hand; they are not in the dump.

One table deleted by mistake: restore the dump into a scratch database as above and copy the rows back with `\copy` or `insert ... select` through `dblink`.

## Test restore record

| Date | Dump | Target | Result |
| --- | --- | --- | --- |
| 2026-12-16 | local Supabase (PG 17.6), real `pg_dump \| age` with a throwaway key, no TLS | scratch DB on the same server | Counts equal on both sides: 45 providers, 169 offers, 29 users, 4 buckets, 96 policies, 61 public functions. 7 errors: 6 default-privileges (harmless) and 1 failed FK: 8 local seed `offers` rows point at a user that doesn't exist, so `offers_created_by_fkey` was not created in the restored DB. This proves the dump and restore commands, not a production backup. |
| **pending** | first production dump | local scratch DB | Owner runs checklist step 10 and fills in this row. If `offers_created_by_fkey` fails here too, prod has orphan rows: file an issue. |

## Retention

Backups, including account data from `auth.users`, are kept 14 days, then deleted.
