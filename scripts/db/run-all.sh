#!/usr/bin/env bash
# #1007: run every scripts/db/test-*.sql and the SECURITY DEFINER allow-list check against a migrated DB.
# Local and CI use this same runner: `npm run db:test` (DB_URL defaults to local Supabase).
# Each SQL test rolls back; the run stops at the first failing file and names it.
set -euo pipefail
DB_URL="${DB_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}"
# The tests write fixtures (rolled back); never point them at UAT or prod. Anchored on the whole URL:
# no query string, so libpq's host=/hostaddr=/service= cannot redirect the connection.
if ! [[ "$DB_URL" =~ ^postgres(ql)?://[^@/?#]*@(127\.0\.0\.1|localhost|\[::1\])(:[0-9]+)?/[A-Za-z0-9_]+$ ]]; then
  echo "FAIL: DB_URL must be a local database (127.0.0.1, localhost or [::1], no query string)" >&2
  exit 1
fi
# These env vars can redirect or alter a connection even with a URL.
unset PGHOST PGHOSTADDR PGSERVICE PGSERVICEFILE PGPASSFILE PGOPTIONS
cd "$(dirname "$0")"

# Non-SQL tests are never skipped silently: each one needs a reason here.
for f in test-*; do
  case "$f" in
    *.sql) ;;
    test-backfill-987.sh | test-editor-987.sh)
      echo "skip $f: one-off commit-and-restore script, needs 6+ approved food providers" ;;
    test-auth-context.sh | test-direct-insert-with-debug.sh | test-direct-postgrest.sh | test-policy-condition.sh | \
      test-provider-insert.sh | test-without-return.sh | test-without-user-created-id.sh)
      echo "skip $f: needs .env.local and PostgREST, not DB-only" ;;
    *)
      echo "FAIL $f: not run and no skip reason; add it to scripts/db/run-all.sh" >&2
      exit 1 ;;
  esac
done

run() {
  echo "run $1"
  if ! psql -X -q "$DB_URL" -v ON_ERROR_STOP=1 -f "$1"; then
    echo "FAIL $1" >&2
    exit 1
  fi
}

run check-definer-grants.sql
echo "allow-list checked (SECURITY DEFINER functions anon/authenticated may execute):"
if ! allow=$(grep -o "('public\.[^']*', ARRAY\[[^]]*\])" check-definer-grants.sql); then
  echo "FAIL: no allow-list entries found in check-definer-grants.sql" >&2
  exit 1
fi
echo "  ${allow//$'\n'/$'\n'  }"

for f in test-*.sql; do run "$f"; done
# Two-session test (not test-*: that glob is for single-file tests and named skips).
echo "run race-listing-address-1276.sh"
if ! DB_URL="$DB_URL" bash race-listing-address-1276.sh; then
  echo "FAIL race-listing-address-1276.sh" >&2
  exit 1
fi
echo "run race-listing-reports-1312.sh"
if ! DB_URL="$DB_URL" bash race-listing-reports-1312.sh; then
  echo "FAIL race-listing-reports-1312.sh" >&2
  exit 1
fi
# Applies migration 180 inside a rolled-back transaction (prod-like data, second run, missing slug).
echo "run rerun-store-approval-1316.sh"
if ! DB_URL="$DB_URL" bash rerun-store-approval-1316.sh; then
  echo "FAIL rerun-store-approval-1316.sh" >&2
  exit 1
fi
echo "db tests: all passed"
