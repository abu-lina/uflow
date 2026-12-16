#!/usr/bin/env bash
# #1131: nightly production backup, run by cron on the Hetzner server (runbook: docs/deployment/DATABASE_BACKUP.md).
# 1. pg_dump of schemas public, auth and storage (metadata), piped straight into age: no plaintext on disk.
# 2. rclone mirror of the provider-images bucket files; removed files move to a dated folder.
# 3. Keep the newest 14 dumps and removed-file folders up to 14 days old, only after both steps succeeded.
# Env: SUPABASE_DB_URL, BACKUP_PROJECT_REF (production ref), BACKUP_AGE_RECIPIENT (age public key),
#      BACKUP_DIR (private local folder), BACKUP_STORAGE_REMOTE (rclone remote:bucket).
set -euo pipefail

KEEP=14
UAT_REF=rdtdtcfntopcxcigkqoq

log() {
  logger -t uflow-backup "$1" 2>/dev/null || true
}

fail() {
  echo "BACKUP FAILED: $1" >&2
  log "BACKUP FAILED: $1"
  exit 1
}
trap 'fail "unexpected error on line $LINENO"' ERR

[[ -z "${GITHUB_ACTIONS:-}" ]] || fail "refusing to run in GitHub Actions; backups must never become CI artifacts"
for var in SUPABASE_DB_URL BACKUP_PROJECT_REF BACKUP_AGE_RECIPIENT BACKUP_DIR BACKUP_STORAGE_REMOTE; do
  [[ -n "${!var:-}" ]] || fail "$var is not set"
done

ref="$BACKUP_PROJECT_REF"
[[ "$ref" =~ ^[a-z]{20}$ ]] || fail "BACKUP_PROJECT_REF is not a Supabase project ref"
[[ "$ref" != "$UAT_REF" ]] || fail "BACKUP_PROJECT_REF is the UAT project"
# Anchored on the whole URL (same idea as scripts/db/run-all.sh, #1007): only the production direct host or
# its session pooler (port 5432; pg_dump needs a session), no query string, so libpq cannot be redirected.
url_re='^postgres(ql)?://(postgres:([^@/?#]+)@db\.'"$ref"'\.supabase\.co|postgres\.'"$ref"':([^@/?#]+)@aws-[0-9]+-[a-z0-9-]+\.pooler\.supabase\.com):5432/postgres$'
# Never print the URL: it holds the password.
[[ "$SUPABASE_DB_URL" =~ $url_re ]] || fail "SUPABASE_DB_URL is not the production project $ref (direct or session pooler, no query string)"
# Pass the password in the environment, not in pg_dump's argv, where any local user can read it with ps.
password="${BASH_REMATCH[3]}${BASH_REMATCH[4]}"
db_url="${SUPABASE_DB_URL/:"$password"@/@}"
password="${password//\\/\\\\}"
PGPASSWORD=$(printf '%b' "${password//%/\\x}")
export PGPASSWORD

nearest_dir="$BACKUP_DIR"
while [[ ! -d "$nearest_dir" ]]; do nearest_dir=$(dirname "$nearest_dir"); done
if env -u GIT_DIR -u GIT_WORK_TREE git -C "$nearest_dir" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  fail "BACKUP_DIR is inside a git checkout; the repo is public"
fi

# These env vars can redirect or alter a connection even with a URL.
unset PGHOST PGHOSTADDR PGSERVICE PGSERVICEFILE PGPASSFILE PGOPTIONS
export PGSSLMODE=require
umask 077
mkdir -p "$BACKUP_DIR/storage"
chmod 700 "$BACKUP_DIR"

# mkdir is atomic: a second run (cron plus a manual run) stops here instead of racing the first.
lock="$BACKUP_DIR/.lock"
mkdir "$lock" 2>/dev/null || fail "another run holds $lock (remove it if no backup is running)"
stamp=$(date -u +%Y%m%dT%H%M%SZ)
partial="$BACKUP_DIR/.db-$stamp.partial"
trap 'rm -f "$partial"; rmdir "$lock"' EXIT

# Supabase's own dump guide excludes the data of these two storage tables.
pg_dump --format=custom -n public -n auth -n storage \
  --exclude-table-data=storage.buckets_vectors --exclude-table-data=storage.vector_indexes \
  "$db_url" | age -r "$BACKUP_AGE_RECIPIENT" >"$partial" || fail "database dump"
mv "$partial" "$BACKUP_DIR/db-$stamp.dump.age"

rclone sync "$BACKUP_STORAGE_REMOTE" "$BACKUP_DIR/storage/current" \
  --backup-dir "$BACKUP_DIR/storage/deleted/$stamp" || fail "storage copy"

# Dumps: keep the newest 14. Globs expand sorted and the UTC stamps sort by time, so the oldest come first.
shopt -s nullglob
dumps=("$BACKUP_DIR"/db-*.dump.age)
if ((${#dumps[@]} > KEEP)); then rm -f -- "${dumps[@]:0:${#dumps[@]}-KEEP}"; fi
# Removed images: rclone only makes a folder on nights it moved something, so prune by age, not count.
if [[ -d "$BACKUP_DIR/storage/deleted" ]]; then
  find "$BACKUP_DIR/storage/deleted" -mindepth 1 -maxdepth 1 -type d -mtime +"$((KEEP - 1))" -exec rm -rf -- {} +
fi

echo "BACKUP OK: db-$stamp.dump.age"
log "BACKUP OK: db-$stamp.dump.age"
