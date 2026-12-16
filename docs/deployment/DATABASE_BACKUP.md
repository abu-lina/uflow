# Production database and storage backup

Supabase Free has no automatic backups. `scripts/db/backup.sh` (#1131) runs every night on the Hetzner server (EU) and writes to `/var/backups/uflow` on that server. Nothing goes to GitHub: the script refuses to run in GitHub Actions or to write into a git checkout.

What one run does:

1. `pg_dump` (custom format) of schemas `public`, `auth` (accounts) and `storage` (bucket and object rows), piped straight into `age`. The plaintext dump never touches disk. Output: `db-<UTC stamp>.dump.age`.
2. `rclone sync` of the `provider-images` bucket files to `storage/current/`. Files removed since the last run move to `storage/deleted/<stamp>/`.
3. Keeps the newest 14 dumps and deletes `deleted/` folders older than 14 days. Runs only if steps 1 and 2 succeeded, so a broken night never eats good backups.

A lock folder (`BACKUP_DIR/.lock`) stops a second run from racing the first. If a run was killed, the next one fails with `another run holds ...`; remove the folder once you're sure no backup is running.

It refuses any `SUPABASE_DB_URL` that isn't the production project on port 5432 (direct host or session pooler), refuses the UAT ref, and refuses a query string (same anchored check as `scripts/db/run-all.sh`, #1007). It never prints the URL.

## One-time setup (owner, on the server as root)

1. Install the tools. `pg_dump` must be the same major version as the database or newer (check with `select version();` in the SQL editor):

   ```bash
   apt-get install -y postgresql-client-17 age rclone   # postgresql-client-17 needs the PGDG apt repo
   ```

2. On your Mac (not the server), create the key pair. The private key is the only way to read a backup: store it in Proton Pass and on one offline medium.

   ```bash
   age-keygen -o uflow-backup.key   # prints "Public key: age1..."
   ```

   Only the public key (`age1...`) goes on the server.

3. Supabase dashboard > Storage > S3 Connection: enable it and create an access key. If S3 access isn't offered on the Free plan, stop and tell the foreman; the files step needs another route. Then on the server, `rclone config` a remote named `supabase-s3`, or write `/root/.config/rclone/rclone.conf` (mode 600):

   ```ini
   [supabase-s3]
   type = s3
   provider = Other
   access_key_id = <from dashboard>
   secret_access_key = <from dashboard>
   endpoint = https://<prod-ref>.storage.supabase.co/storage/v1/s3
   region = <project region from the same page>
   ```

   This key can read and write every bucket. Treat it like the service role key.

4. Create `/etc/uflow-backup.env`, owner root, mode 600:

   ```bash
   SUPABASE_DB_URL='postgresql://postgres:<password>@db.<prod-ref>.supabase.co:5432/postgres'
   BACKUP_PROJECT_REF='<prod-ref>'
   BACKUP_AGE_RECIPIENT='age1...'
   BACKUP_DIR='/var/backups/uflow'
   BACKUP_STORAGE_REMOTE='supabase-s3:provider-images'
   ```

   Keep the single quotes: the file is read by the shell, so an unquoted `$` or backtick in the password would be expanded. Special characters in the password must be percent-encoded in the URL (`@` is `%40`), as in the string Supabase shows; the script decodes it and passes it to `pg_dump` in `PGPASSWORD`, never on the command line.

   Use the direct host if the server has IPv6 (Hetzner Cloud does by default). Without IPv6, use the session pooler string from Supabase > Connect (`postgres.<prod-ref>:<password>@aws-N-<region>.pooler.supabase.com:5432`). The transaction pooler (port 6543) is refused.

5. Copy the script: `install -m 700 scripts/db/backup.sh /opt/uflow-backup/backup.sh`. Copy it again whenever it changes on `main`.

6. Run it once by hand and check the output ends with `BACKUP OK`:

   ```bash
   set -a; . /etc/uflow-backup.env; set +a; /opt/uflow-backup/backup.sh
   ```

## Schedule and failure alert

`/etc/cron.d/uflow-backup`:

```cron
MAILTO=<owner email>
15 3 * * * root set -a; . /etc/uflow-backup.env; set +a; /opt/uflow-backup/backup.sh >>/var/log/uflow-backup.log
```

- Success: one `BACKUP OK: db-<stamp>.dump.age` line in `/var/log/uflow-backup.log` and in syslog. No mail.
- Failure, including unexpected errors: `BACKUP FAILED: <step>` goes to stderr, which cron mails to `MAILTO` (needs a working mail setup on the server), and to syslog.
- Check any time, mail or not: `journalctl -t uflow-backup --since "2 days ago"`. No line for today means cron didn't run.

Optional copy to your Mac: `rsync -a --delete root@<server>:/var/backups/uflow/ ~/Backups/uflow/`. Keep `--delete`, or the Mac keeps backups past the 14 days the privacy policy promises. The dumps are encrypted; `storage/current` holds the image files as they are.

## Restore

You need the private key (`uflow-backup.key`) and a `pg_restore` of the same major version. Always pipe `age -d` into `pg_restore`; don't write the decrypted dump to disk.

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

### Disaster restore into a new Supabase project (not yet rehearsed)

1. Create a project in the same region. Restore auth and storage rows first (the new project already has these tables), then `public`, whose foreign keys point at `auth.users`:

   ```bash
   age -d -i uflow-backup.key db-<stamp>.dump.age | PGOPTIONS='-c session_replication_role=replica' \
     pg_restore --no-owner --data-only -n auth -n storage -d "$NEW_URL"
   age -d -i uflow-backup.key db-<stamp>.dump.age | pg_restore --no-owner -n public -d "$NEW_URL"
   ```

   Known gaps, to be settled by a rehearsal (#1135):
   - The first step will hit duplicate keys on rows the new project already has: `auth.schema_migrations`, `storage.migrations` and any bucket you created. Leave those tables out with a `pg_restore -l` list edited down and passed as `-L`.
   - If the new project's auth tables have different columns than the dump, the first step fails; restore `auth` into a scratch database and copy the rows with matching columns.
   - The dump is read from a pipe, so `pg_restore` can't seek. Selective restores (`-n`, `-L`) from a pipe can fail with `could not find block ID`. If that happens, decrypt to a file on an encrypted disk, restore, and delete the file.
2. Files: configure an rclone remote for the new project and run `rclone copy /var/backups/uflow/storage/current <new-remote>:provider-images`.
3. Point the app's env vars at the new project, then redo Auth settings (URLs, SMTP, providers) by hand; they are not in the dump.

One table deleted by mistake: restore the dump into a scratch database as above and copy the rows back with `\copy` or `insert ... select` through `dblink`.

## Test restore record

| Date | Dump | Target | Result |
| --- | --- | --- | --- |
| 2026-12-16 | local Supabase (PG 17.6), real `pg_dump \| age` with a throwaway key | scratch DB on the same server | Counts equal on both sides: 45 providers, 169 offers, 29 users, 4 buckets, 96 policies, 61 public functions. 7 errors: 6 default-privileges (harmless) and 1 failed FK: 8 local seed `offers` rows point at a user that doesn't exist, so `offers_created_by_fkey` was not created in the restored DB. |
| pending | first production dump | local scratch DB | Owner runs this after the first nightly run and fills in this row. If `offers_created_by_fkey` fails here too, prod has orphan rows: file an issue. |

## Retention and privacy

Backups, including account data from `auth.users`, are kept 14 days, then deleted. The privacy policy wording is tracked in #1127.
