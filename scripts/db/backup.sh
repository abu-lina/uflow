#!/usr/bin/env bash
# #1131: nightly production backup, run by cron on the Hetzner server (runbook: docs/deployment/DATABASE_BACKUP.md).
# 1. pg_dump of schemas public, auth and storage (metadata), piped straight into age: no plaintext on disk.
# 2. rclone mirror of the provider-images bucket files; removed files move to a dated folder.
# 3. Keep the newest 14 dumps and 14 removed-file folders, only after both steps succeeded.
# Env: SUPABASE_DB_URL, BACKUP_PROJECT_REF (production ref), BACKUP_AGE_RECIPIENT (age public key),
#      BACKUP_DIR (private local folder), BACKUP_STORAGE_REMOTE (rclone remote:bucket).
set -euo pipefail

KEEP=14
UAT_REF=rdtdtcfntopcxcigkqoq

fail() {
  echo "BACKUP FAILED: $1" >&2
  logger -t uflow-backup "BACKUP FAILED: $1" 2>/dev/null || true
  exit 1
}

[[ -z "${GITHUB_ACTIONS:-}" ]] || fail "refusing to run in GitHub Actions; backups must never become CI artifacts"
for var in SUPABASE_DB_URL BACKUP_PROJECT_REF BACKUP_AGE_RECIPIENT BACKUP_DIR BACKUP_STORAGE_REMOTE; do
  [[ -n "${!var:-}" ]] || fail "$var is not set"
done

ref="$BACKUP_PROJECT_REF"
[[ "$ref" =~ ^[a-z]{20}$ ]] || fail "BACKUP_PROJECT_REF is not a Supabase project ref"
[[ "$ref" != "$UAT_REF" ]] || fail "BACKUP_PROJECT_REF is the UAT project"
# Anchored on the whole URL (same idea as scripts/db/run-all.sh, #1007): only the production direct host or
# its session pooler (port 5432; pg_dump needs a session), no query string, so libpq cannot be redirected.
url_re='^postgres(ql)?://(postgres:[^@/?#]+@db\.'"$ref"'\.supabase\.co|postgres\.'"$ref"':[^@/?#]+@aws-[0-9]+-[a-z0-9-]+\.pooler\.supabase\.com):5432/postgres$'
# Never print the URL: it holds the password.
[[ "$SUPABASE_DB_URL" =~ $url_re ]] || fail "SUPABASE_DB_URL is not the production project $ref (direct or session pooler, no query string)"

existing="$BACKUP_DIR"
while [[ ! -d "$existing" ]]; do existing=$(dirname "$existing"); done
if git -C "$existing" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  fail "BACKUP_DIR is inside a git checkout; the repo is public"
fi

# These env vars can redirect or alter a connection even with a URL.
unset PGHOST PGHOSTADDR PGSERVICE PGSERVICEFILE PGPASSFILE PGOPTIONS
export PGSSLMODE=require
umask 077
mkdir -p "$BACKUP_DIR/storage"

stamp=$(date -u +%Y%m%dT%H%M%SZ)
partial="$BACKUP_DIR/.db-$stamp.partial"
trap 'rm -f "$partial"' EXIT

# Supabase's own dump guide excludes the data of these two storage tables.
pg_dump --format=custom -n public -n auth -n storage \
  --exclude-table-data=storage.buckets_vectors --exclude-table-data=storage.vector_indexes \
  "$SUPABASE_DB_URL" | age -r "$BACKUP_AGE_RECIPIENT" >"$partial" || fail "database dump"
mv "$partial" "$BACKUP_DIR/db-$stamp.dump.age"

rclone sync "$BACKUP_STORAGE_REMOTE" "$BACKUP_DIR/storage/current" \
  --backup-dir "$BACKUP_DIR/storage/deleted/$stamp" || fail "storage copy"

# Globs expand sorted and the UTC stamps sort by time, so the oldest come first.
prune() {
  local count=$#
  if ((count > KEEP)); then rm -rf -- "${@:1:count-KEEP}"; fi
}
shopt -s nullglob
prune "$BACKUP_DIR"/db-*.dump.age
prune "$BACKUP_DIR"/storage/deleted/*/

echo "BACKUP OK: db-$stamp.dump.age"
logger -t uflow-backup "BACKUP OK: db-$stamp.dump.age" 2>/dev/null || true
