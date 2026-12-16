#!/usr/bin/env bash
# Never trace: a -x run or SHELLOPTS=xtrace would print the URL and password. SHELLOPTS is readonly in
# bash and cannot be unset, so stop exporting it instead: child shells must not inherit our -x or -eu.
set +x
export -n SHELLOPTS
unset BASH_XTRACEFD
# Secrets leave the environment before any tool starts; plain shell variables are not inherited.
supabase_db_url="${SUPABASE_DB_URL:-}"
heartbeat_url="${HEARTBEAT_URL:-}"
unset SUPABASE_DB_URL HEARTBEAT_URL
set -euo pipefail

# #1131: nightly production backup, run by cron on the Hetzner server. Setup and restore:
# docs/deployment/DATABASE_BACKUP.md. Linux, bash 4+; needs pg_dump, age, rclone, git, flock,
# coreutils timeout, pkill; curl only with HEARTBEAT_URL.
#
# One run:
# 1. pg_dump of schemas public, auth and storage (metadata), piped straight into age: no plaintext on disk.
# 2. rclone sync of the provider-images bucket to storage/current; removed files move to storage/deleted/<stamp>.
# 3. Only if 1 and 2 succeeded: keep the newest 14 dumps named exactly db-YYYYMMDDTHHMMSSZ.dump.age
#    (non-empty; other files take no slot and are never deleted) and delete deleted/ folders older than 14 days.
#    So if step 2 keeps failing, dumps pile up and every night fails loudly. That is on purpose.
#
# Guards, each ending the run with "BACKUP FAILED: <reason>" on stderr and in syslog (tag uflow-backup):
# - SUPABASE_DB_URL must be the production project (BACKUP_PROJECT_REF, never the UAT ref) on the direct host or
#   the session pooler, port 5432, no query string. The password reaches pg_dump only, via PGPASSWORD.
# - TLS is verify-full against the Supabase CA (BACKUP_SSL_ROOT_CERT), which must be owned by root or the
#   running user and not group- or world-writable. Inherited PG* and RCLONE_* variables are dropped.
# - pg_dump and rclone each get BACKUP_TIMEOUT seconds (default 3600), then TERM, then KILL 30 s later.
#   SIGTERM, SIGINT or SIGHUP stops the running step, waits (at most 40 s) until it is gone, then fails.
# - rclone may remove at most BACKUP_MAX_DELETE files (default 100) per run.
# - BACKUP_DIR must be a real directory (no symlink) owned by root or the running user, mode 700 or stricter.
# - flock on BACKUP_DIR/.lock (no symlink): a second run is refused. The kernel drops the lock when a run
#   dies, and no child process inherits the lock fd.
# - The password may hold only plain characters and %XX escapes, no %00.
# - Refuses GitHub Actions and any BACKUP_DIR inside a git checkout (fails closed on any other git answer).
# Success prints "BACKUP OK"; then HEARTBEAT_URL (https only) is pinged if set; a failed ping only warns.

KEEP=14
UAT_REF=rdtdtcfntopcxcigkqoq
SSL_ROOT_CERT="${BACKUP_SSL_ROOT_CERT:-/etc/uflow-backup/supabase-ca.crt}"
TIMEOUT="${BACKUP_TIMEOUT:-3600}"
MAX_DELETE="${BACKUP_MAX_DELETE:-100}"

# Every external command after the lock is taken gets 9>&-: no child may hold the lock fd.
log() {
  logger -t uflow-backup "$1" 9>&- 2>/dev/null || true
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

# Long steps run in the background and are awaited: a trapped signal interrupts `wait` at once, whereas
# bash would hold the trap until a foreground pipeline ended. timeout runs in its own process group, so
# the trap signals the step's children (timeout, age) itself; timeout passes TERM on to pg_dump and, with
# -k 30, KILLs it 30 s later. The script exits only after the step is gone; whatever is left of it after
# 40 s is KILLed. Repeated signals are ignored meanwhile, so cleanup runs once, on EXIT.
child=""
on_signal() {
  trap '' TERM INT HUP
  if [[ -n "$child" ]]; then
    pkill -TERM -P "$child" 9>&- 2>/dev/null || true
    # bash reaps the finished step itself, so kill -0 turns false once it is gone.
    local tenths=0
    while kill -0 "$child" 2>/dev/null && ((tenths < 400)); do
      sleep 0.1 9>&-
      tenths=$((tenths + 1))
    done
    if kill -0 "$child" 2>/dev/null; then
      pkill -KILL -P "$child" 9>&- 2>/dev/null || true
      kill -KILL "$child" 2>/dev/null || true
    fi
    wait "$child" 2>/dev/null || true
  fi
  fail "interrupted by a signal"
}
trap on_signal TERM INT HUP

run_step() {
  {
    exec 9>&-
    "$@"
  } &
  child=$!
  local rc=0
  wait "$child" || rc=$?
  child=""
  return "$rc"
}

[[ -z "${GITHUB_ACTIONS:-}" ]] || fail "refusing to run in GitHub Actions; backups must never become CI artifacts"
[[ -n "$supabase_db_url" ]] || fail "SUPABASE_DB_URL is not set"
for var in BACKUP_PROJECT_REF BACKUP_AGE_RECIPIENT BACKUP_DIR BACKUP_STORAGE_REMOTE; do
  [[ -n "${!var:-}" ]] || fail "$var is not set"
done
[[ "$TIMEOUT" =~ ^[1-9][0-9]*$ ]] || fail "BACKUP_TIMEOUT must be whole seconds"
[[ "$MAX_DELETE" =~ ^[0-9]+$ ]] || fail "BACKUP_MAX_DELETE must be a whole number"
# The URL goes into a curl config line on stdin, so it must not be able to break out of the quotes.
if [[ -n "$heartbeat_url" && ("$heartbeat_url" != https://* || "$heartbeat_url" == *[[:space:]\"\\]*) ]]; then
  fail "HEARTBEAT_URL must start with https:// and contain no quotes, backslashes or whitespace"
fi
for tool in timeout flock pkill; do
  command -v "$tool" >/dev/null || fail "$tool is not installed"
done

ref="$BACKUP_PROJECT_REF"
[[ "$ref" =~ ^[a-z]{20}$ ]] || fail "BACKUP_PROJECT_REF is not a Supabase project ref"
[[ "$ref" != "$UAT_REF" ]] || fail "BACKUP_PROJECT_REF is the UAT project"
# Anchored on the whole URL (same idea as scripts/db/run-all.sh, #1007): only the production direct host or
# its session pooler (port 5432; pg_dump needs a session), no query string, so libpq cannot be redirected.
url_re='^postgres(ql)?://(postgres:([^@/?#]+)@db\.'"$ref"'\.supabase\.co|postgres\.'"$ref"':([^@/?#]+)@aws-[0-9]+-[a-z0-9-]+\.pooler\.supabase\.com):5432/postgres$'
# Never print the URL: it holds the password.
[[ "$supabase_db_url" =~ $url_re ]] || fail "SUPABASE_DB_URL is not the production project $ref (direct or session pooler, no query string)"
pg_password="${BASH_REMATCH[3]}${BASH_REMATCH[4]}"
db_url="${supabase_db_url/:"$pg_password"@/@}"
unset supabase_db_url
# Only plain characters and %XX escapes; %00 cannot be a password byte. Fail here, not as a login error.
escape_re='^([^%]|%[0-9A-Fa-f]{2})*$'
if ! [[ "$pg_password" =~ $escape_re ]] || [[ "$pg_password" == *%00* ]]; then
  fail "the SUPABASE_DB_URL password has a malformed percent escape or %00 (encode it as Supabase shows)"
fi
# Percent-decode. The trailing X keeps command substitution from eating a decoded trailing newline (%0a).
pg_password="${pg_password//\\/\\\\}"
pg_password=$(printf '%bX' "${pg_password//%/\\x}")
pg_password="${pg_password%X}"

# Drop every inherited libpq and rclone setting (PGSSLKEY, PGSYSCONFDIR, RCLONE_CONFIG...), then set only ours.
for var in "${!PG@}" "${!RCLONE_@}"; do unset "$var"; done
[[ -f "$SSL_ROOT_CERT" ]] || fail "CA certificate not found at $SSL_ROOT_CERT (download it from the Supabase dashboard, see the runbook)"
if [[ -z "$(find "$SSL_ROOT_CERT" -maxdepth 0 \( -user 0 -o -user "$(id -u)" \) ! -perm -020 ! -perm -002)" ]]; then
  fail "CA certificate must be owned by root or the running user and not group- or world-writable ($SSL_ROOT_CERT)"
fi
export PGSSLMODE=verify-full PGSSLROOTCERT="$SSL_ROOT_CERT" PGCONNECT_TIMEOUT=30
export RCLONE_CONFIG="${HOME:-/root}/.config/rclone/rclone.conf"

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

# A real directory, owned by root or the running user, mode 700 or stricter. Refused, never repaired.
[[ ! -L "$BACKUP_DIR" ]] || fail "BACKUP_DIR must be a real directory, not a symlink ($BACKUP_DIR)"
umask 077
mkdir -p "$BACKUP_DIR/storage"
read -r dir_uid dir_mode < <(stat -c '%u %a' "$BACKUP_DIR" 2>/dev/null || stat -f '%u %Lp' "$BACKUP_DIR")
[[ "$dir_uid" == 0 || "$dir_uid" == "$(id -u)" ]] || fail "BACKUP_DIR must be owned by root or the running user ($BACKUP_DIR)"
(((8#$dir_mode & 8#077) == 0)) || fail "BACKUP_DIR must be mode 700 or stricter (it is $dir_mode: $BACKUP_DIR)"

lockfile="$BACKUP_DIR/.lock"
[[ ! -L "$lockfile" ]] || fail "the lock path $lockfile is a symlink"
{ exec 9>>"$lockfile"; } 2>/dev/null || fail "cannot open the lock file $lockfile"
# flock locks the open file behind fd 9 and exits; the lock stays with this shell's fd.
flock -n 9 || fail "another backup run holds the lock ($lockfile)"

partial=""
cleanup() {
  if [[ -n "$partial" ]]; then rm -f "$partial" "$partial.rc" 9>&-; fi
}
trap cleanup EXIT

# Ciphertext and status files left by a killed run.
find "$BACKUP_DIR" -maxdepth 1 -type f -name '.db-*.partial*' -mtime +0 -delete 9>&-

# Explains a non-zero exit from `timeout ... <tool>`: step, status, tool.
reason() {
  if (($2 == 124)); then echo "$1 timed out after $TIMEOUT s"; else echo "$1 failed ($3 exit $2)"; fi
}

stamp=$(date -u +%Y%m%dT%H%M%SZ 9>&-)
partial="$BACKUP_DIR/.db-$stamp.partial"
# Runs as a background subshell; records both exit codes for the parent.
dump_and_encrypt() {
  set +e
  # Supabase's dump guide excludes the data of these two storage tables.
  PGPASSWORD="$pg_password" timeout -k 30 "$TIMEOUT" pg_dump --format=custom -n public -n auth -n storage \
    --exclude-table-data=storage.buckets_vectors --exclude-table-data=storage.vector_indexes \
    "$db_url" | age -r "$BACKUP_AGE_RECIPIENT" >"$partial"
  echo "${PIPESTATUS[*]}" >"$partial.rc"
}
run_step dump_and_encrypt || true
if [[ ! -f "$partial.rc" ]] || ! read -r dump_rc age_rc <"$partial.rc"; then
  fail "the dump step ended without recording its exit codes (killed?)"
fi
((dump_rc == 0)) || fail "$(reason "database dump" "$dump_rc" pg_dump)"
((age_rc == 0)) || fail "encryption failed (age exit $age_rc)"
mv "$partial" "$BACKUP_DIR/db-$stamp.dump.age" 9>&-
rm -f "$partial.rc" 9>&-
partial=""

rclone_rc=0
run_step timeout -k 30 "$TIMEOUT" rclone sync "$BACKUP_STORAGE_REMOTE" "$BACKUP_DIR/storage/current" \
  --backup-dir "$BACKUP_DIR/storage/deleted/$stamp" --max-delete "$MAX_DELETE" || rclone_rc=$?
((rclone_rc == 0)) || fail "$(reason "storage copy" "$rclone_rc" rclone)"

# Globs expand sorted and UTC stamps sort by time, so the oldest come first.
shopt -s nullglob
dumps=()
for file in "$BACKUP_DIR"/db-[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]T[0-9][0-9][0-9][0-9][0-9][0-9]Z.dump.age; do
  if [[ -s "$file" ]]; then dumps+=("$file"); fi
done
if ((${#dumps[@]} > KEEP)); then rm -f -- "${dumps[@]:0:${#dumps[@]}-KEEP}" 9>&-; fi
# rclone only makes a deleted/ folder on nights it moved something, so prune those by age, not count.
if [[ -d "$BACKUP_DIR/storage/deleted" ]]; then
  find "$BACKUP_DIR/storage/deleted" -mindepth 1 -maxdepth 1 -type d -name '[0-9]*T[0-9]*Z' \
    -mtime +"$((KEEP - 1))" -exec rm -rf -- {} + 9>&-
fi

echo "BACKUP OK: db-$stamp.dump.age"
log "BACKUP OK: db-$stamp.dump.age"

# The URL is a secret: curl gets it on stdin (-q ignores ~/.curlrc), never in argv, env or output.
if [[ -n "$heartbeat_url" ]]; then
  if ! printf 'url = "%s"\n' "$heartbeat_url" | curl -q -fsS -m 10 -K - >/dev/null 2>&1 9>&-; then
    warn "heartbeat ping failed"
  fi
fi
