#!/usr/bin/env bash
# Never trace: a -x run or SHELLOPTS=xtrace would print the URL and PGPASSWORD. SHELLOPTS is readonly in
# bash and cannot be unset, so stop exporting it instead: child shells must not inherit our -x or -eu.
set +x
export -n SHELLOPTS
unset BASH_XTRACEFD
# #1131: nightly production backup, run by cron on the Hetzner server (runbook: docs/deployment/DATABASE_BACKUP.md).
# Linux, bash 4+. Needs pg_dump, age, rclone, git, coreutils timeout; curl only with HEARTBEAT_URL.
# 1. pg_dump of schemas public, auth and storage (metadata), piped straight into age: no plaintext on disk.
# 2. rclone mirror of the provider-images bucket files; removed files move to a dated folder.
# 3. Keep the newest 14 dumps and removed-file folders up to 14 days old, only after both steps succeeded.
# Required env: SUPABASE_DB_URL, BACKUP_PROJECT_REF (production ref), BACKUP_AGE_RECIPIENT (age public key),
#   BACKUP_DIR (private local folder), BACKUP_STORAGE_REMOTE (rclone remote:bucket).
# Optional env: BACKUP_SSL_ROOT_CERT, BACKUP_DUMP_TIMEOUT, BACKUP_STORAGE_TIMEOUT, BACKUP_MAX_DELETE,
#   BACKUP_LOCK_STALE_MINUTES, HEARTBEAT_URL (defaults below).
set -euo pipefail

KEEP=14
UAT_REF=rdtdtcfntopcxcigkqoq
SSL_ROOT_CERT="${BACKUP_SSL_ROOT_CERT:-/etc/uflow-backup/supabase-ca.crt}"
DUMP_TIMEOUT="${BACKUP_DUMP_TIMEOUT:-3600}"
STORAGE_TIMEOUT="${BACKUP_STORAGE_TIMEOUT:-3600}"
MAX_DELETE="${BACKUP_MAX_DELETE:-100}"
LOCK_STALE_MINUTES="${BACKUP_LOCK_STALE_MINUTES:-360}"

log() {
  logger -t uflow-backup "$1" 2>/dev/null || true
}

warn() {
  echo "BACKUP WARNING: $1" >&2
  log "BACKUP WARNING: $1"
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
[[ "$DUMP_TIMEOUT" =~ ^[1-9][0-9]*$ ]] || fail "BACKUP_DUMP_TIMEOUT must be whole seconds"
[[ "$STORAGE_TIMEOUT" =~ ^[1-9][0-9]*$ ]] || fail "BACKUP_STORAGE_TIMEOUT must be whole seconds"
[[ "$MAX_DELETE" =~ ^[0-9]+$ ]] || fail "BACKUP_MAX_DELETE must be a whole number"
[[ "$LOCK_STALE_MINUTES" =~ ^[1-9][0-9]*$ ]] || fail "BACKUP_LOCK_STALE_MINUTES must be whole minutes"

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
unset SUPABASE_DB_URL
password="${password//\\/\\\\}"
password=$(printf '%b' "${password//%/\\x}")

# Drop every inherited libpq setting (PGSSLKEY, PGSYSCONFDIR, PGOPTIONS, PGHOST...), then set only ours.
# verify-full checks the server certificate against Supabase's CA and the host name.
for var in "${!PG@}"; do unset "$var"; done
[[ -f "$SSL_ROOT_CERT" ]] || fail "CA certificate not found at $SSL_ROOT_CERT (download it from the Supabase dashboard, see the runbook)"
export PGPASSWORD="$password" PGSSLMODE=verify-full PGSSLROOTCERT="$SSL_ROOT_CERT" PGCONNECT_TIMEOUT=30
unset password
command -v timeout >/dev/null || fail "timeout (coreutils) is not installed"

# Fail closed: only git's explicit "not a git repository" counts as safe. A clean env stops GIT_DIR,
# GIT_WORK_TREE or GIT_CEILING_DIRECTORIES from steering the answer.
nearest_dir="$BACKUP_DIR"
while [[ ! -d "$nearest_dir" ]]; do nearest_dir=$(dirname "$nearest_dir"); done
git_rc=0
git_out=$(cd "$nearest_dir" && env -i PATH="$PATH" HOME="${HOME:-/root}" LC_ALL=C \
  GIT_DISCOVERY_ACROSS_FILESYSTEM=1 git rev-parse --is-inside-work-tree 2>&1) || git_rc=$?
if ((git_rc == 0)); then
  fail "BACKUP_DIR is inside a git checkout; the repo is public"
elif [[ "$git_out" != *"not a git repository"* ]]; then
  fail "could not confirm BACKUP_DIR is outside a git checkout (git: ${git_out%%$'\n'*})"
fi

umask 077
mkdir -p "$BACKUP_DIR/storage"
chmod 700 "$BACKUP_DIR"

# mkdir is atomic: a second run (cron plus a manual run) stops here instead of racing the first.
# The trap goes in first and removes the lock only if this run created it.
lock="$BACKUP_DIR/.lock"
own_lock=0
partial=""
cleanup() {
  if [[ -n "$partial" ]]; then rm -f "$partial"; fi
  if ((own_lock)); then rmdir "$lock" 2>/dev/null || true; fi
}
trap cleanup EXIT
if [[ -d "$lock" && -n "$(find "$lock" -maxdepth 0 -mmin +"$LOCK_STALE_MINUTES")" ]]; then
  warn "removed a stale lock older than $LOCK_STALE_MINUTES minutes ($lock); the run that held it died"
  rm -rf -- "$lock"
fi
mkdir "$lock" 2>/dev/null || fail "another run holds $lock (it is taken over after $LOCK_STALE_MINUTES minutes)"
own_lock=1

# Ciphertext left by a killed run.
find "$BACKUP_DIR" -maxdepth 1 -type f -name '.db-*.partial' -mtime +0 -delete

# Explains a non-zero exit from `timeout <seconds> <tool>`: step, status, seconds, tool.
reason() {
  if (($2 == 124)); then echo "$1 timed out after $3 s"; else echo "$1 failed ($4 exit $2)"; fi
}

stamp=$(date -u +%Y%m%dT%H%M%SZ)
partial="$BACKUP_DIR/.db-$stamp.partial"
# Supabase's dump guide excludes the data of these two storage tables.
pipe_rc=(0 0)
{
  timeout "$DUMP_TIMEOUT" pg_dump --format=custom -n public -n auth -n storage \
    --exclude-table-data=storage.buckets_vectors --exclude-table-data=storage.vector_indexes \
    "$db_url" | age -r "$BACKUP_AGE_RECIPIENT" >"$partial"
  pipe_rc=("${PIPESTATUS[@]}")
} || true
((pipe_rc[0] == 0)) || fail "$(reason "database dump" "${pipe_rc[0]}" "$DUMP_TIMEOUT" pg_dump)"
((pipe_rc[1] == 0)) || fail "encryption failed (age exit ${pipe_rc[1]})"
mv "$partial" "$BACKUP_DIR/db-$stamp.dump.age"
partial=""

# --max-delete also counts files moved into --backup-dir (rclone fs/operations DeleteFileWithBackupDir
# calls Stats.DeleteFile, which enforces it), so an empty or wrong source cannot sweep the mirror.
rclone_rc=0
timeout "$STORAGE_TIMEOUT" rclone sync "$BACKUP_STORAGE_REMOTE" "$BACKUP_DIR/storage/current" \
  --backup-dir "$BACKUP_DIR/storage/deleted/$stamp" --max-delete "$MAX_DELETE" || rclone_rc=$?
((rclone_rc == 0)) || fail "$(reason "storage copy" "$rclone_rc" "$STORAGE_TIMEOUT" rclone)"

# Dumps: keep the newest 14 with the exact name this script writes, non-empty. Hand-named or empty files
# take no slot and are never deleted. Globs expand sorted; UTC stamps sort by time, oldest first.
shopt -s nullglob
dumps=()
for file in "$BACKUP_DIR"/db-[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]T[0-9][0-9][0-9][0-9][0-9][0-9]Z.dump.age; do
  if [[ -s "$file" ]]; then dumps+=("$file"); fi
done
if ((${#dumps[@]} > KEEP)); then rm -f -- "${dumps[@]:0:${#dumps[@]}-KEEP}"; fi
# Removed images: rclone only makes a folder on nights it moved something, so prune by age, not count.
if [[ -d "$BACKUP_DIR/storage/deleted" ]]; then
  find "$BACKUP_DIR/storage/deleted" -mindepth 1 -maxdepth 1 -type d -name '[0-9]*T[0-9]*Z' \
    -mtime +"$((KEEP - 1))" -exec rm -rf -- {} +
fi

echo "BACKUP OK: db-$stamp.dump.age"
log "BACKUP OK: db-$stamp.dump.age"

# Optional dead-man switch. The URL is a secret: it goes to curl on stdin, never argv or output.
if [[ -n "${HEARTBEAT_URL:-}" ]]; then
  if ! printf 'url = "%s"\n' "$HEARTBEAT_URL" | curl -fsS -m 10 -K - >/dev/null 2>&1; then
    warn "heartbeat ping failed"
  fi
fi
