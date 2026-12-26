#!/usr/bin/env bash
# #1276: two listings with the same name and city approved at the same moment both succeed with different
# addresses. Needs two sessions, so it commits fixtures and removes them (and their reserved addresses) at the end.
# LOCAL DB ONLY; needs migration 175 applied. Run by scripts/db/run-all.sh (DB_URL checked there).
set -euo pipefail
DB_URL="${DB_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}"
if ! [[ "$DB_URL" =~ ^postgres(ql)?://[^@/?#]*@(127\.0\.0\.1|localhost|\[::1\])(:[0-9]+)?/[A-Za-z0-9_]+$ ]]; then
  echo "FAIL: DB_URL must be a local database" >&2
  exit 1
fi
unset PGHOST PGHOSTADDR PGSERVICE PGSERVICEFILE PGPASSFILE PGOPTIONS

A=50000000-0000-0000-0000-000000000001
B=50000000-0000-0000-0000-000000000002
q() { psql -X -q -At "$DB_URL" -v ON_ERROR_STOP=1 "$@"; }

# The shared local stack may not be migrated yet (CI always is: it builds from every file in supabase/migrations).
if [[ "$(q -c "SELECT to_regclass('public.listing_address_history') IS NULL")" == "t" ]]; then
  if [[ -n "${CI:-}" ]]; then
    echo "FAIL #1276 race: migration 175 missing in CI" >&2
    exit 1
  fi
  echo "skip test-listing-address-race-1276.sh: migration 175 not applied on this DB"
  exit 0
fi

cleanup() {
  q -c "DELETE FROM public.providers WHERE provider_id IN ('$A', '$B');
        DELETE FROM public.listing_address_history WHERE address LIKE 'race-imbiss-1276-testort%';" >/dev/null
}
trap cleanup EXIT
cleanup

q -c "INSERT INTO public.providers (provider_id, provider_name, address_city, listing_type)
      VALUES ('$A', 'Race Imbiss 1276', 'Testort', 'ummah'), ('$B', 'Race Imbiss 1276', 'Testort', 'ummah');" >/dev/null

# A approves and holds its transaction open; B approves the twin while A is still open, so B's reservation of the
# same address has to wait for A's commit and then take the next suffix.
q -c "BEGIN; UPDATE public.providers SET review_status = 'approved' WHERE provider_id = '$A';
      SELECT pg_sleep(2); COMMIT;" >/dev/null &
pid_a=$!
sleep 0.7
start=$(date +%s)
q -c "BEGIN; UPDATE public.providers SET review_status = 'approved' WHERE provider_id = '$B'; COMMIT;" >/dev/null
waited=$(( $(date +%s) - start ))
wait "$pid_a"

got=$(q -c "SELECT string_agg(coalesce(listing_address, 'NULL'), ',' ORDER BY provider_id)
            FROM public.providers WHERE provider_id IN ('$A', '$B');")
if [[ "$got" != "race-imbiss-1276-testort,race-imbiss-1276-testort-2" ]]; then
  echo "FAIL #1276 race: expected race-imbiss-1276-testort,race-imbiss-1276-testort-2, got $got" >&2
  exit 1
fi
# B must have waited on A (otherwise the two approvals did not overlap and the test proves nothing).
if (( waited < 1 )); then
  echo "FAIL #1276 race: second approval did not overlap the first (waited ${waited}s)" >&2
  exit 1
fi
echo "#1276 race checks: all passed"
