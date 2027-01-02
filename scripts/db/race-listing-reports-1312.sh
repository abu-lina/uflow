#!/usr/bin/env bash
# #1312: report_listing limits hold under parallel submits. Two simultaneous identical reports create one row; a 5th
# and a 6th report submitted at the same time never leave 6 rows. Needs two sessions, so it commits fixtures and
# removes them at the end. LOCAL DB ONLY; needs migration 182 applied. Run by scripts/db/run-all.sh.
# Session 1 reports and holds its transaction open (pg_sleep); session 2 starts only once 1 is seen sleeping, so
# without a per-user lock session 2 would not see session 1's row and would insert too.
set -euo pipefail
DB_URL="${DB_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}"
if ! [[ "$DB_URL" =~ ^postgres(ql)?://[^@/?#]*@(127\.0\.0\.1|localhost|\[::1\])(:[0-9]+)?/[A-Za-z0-9_]+$ ]]; then
  echo "FAIL: DB_URL must be a local database" >&2
  exit 1
fi
unset PGHOST PGHOSTADDR PGSERVICE PGSERVICEFILE PGPASSFILE PGOPTIONS

U=00000000-0000-0000-0000-000000071312
P=51312000-0000-0000-0000-000000000001
q() { psql -X -q -At "$DB_URL" -v ON_ERROR_STOP=1 "$@"; }

# The shared local stack may not be migrated yet (CI always is: it builds from every file in supabase/migrations).
if [[ "$(q -c "SELECT to_regprocedure('public.report_listing(text,uuid,text,text)') IS NULL")" == "t" ]]; then
  if [[ -n "${CI:-}" ]]; then
    echo "FAIL #1312 race: migration 182 missing in CI" >&2
    exit 1
  fi
  echo "skip race-listing-reports-1312.sh: migration 182 not applied on this DB"
  exit 0
fi

cleanup() {
  q -c "DELETE FROM public.providers WHERE provider_id = '$P';
        DELETE FROM public.users WHERE user_id = '$U';
        DELETE FROM auth.users WHERE id = '$U';" >/dev/null
}
trap cleanup EXIT
cleanup

# Eligible reporter (#1389: confirmed email, 7+ days old).
q -c "INSERT INTO auth.users (id, email, email_confirmed_at, created_at)
      VALUES ('$U', 'race-1312@example.com', now() - interval '30 days', now() - interval '30 days');
      INSERT INTO public.users (user_id, email) VALUES ('$U', 'race-1312@example.com') ON CONFLICT (user_id) DO NOTHING;
      INSERT INTO public.providers (provider_id, provider_name, listing_type, review_status, address_city)
      VALUES ('$P', 'Race Community 1312', 'ummah', 'approved', 'Testort');" >/dev/null

# SQL prefix that makes the session user U through PostgREST's role and claims.
as_u="SET ROLE authenticated; SELECT set_config('request.jwt.claims', '{\"sub\": \"$U\", \"role\": \"authenticated\"}', false);"

# poll <sql> <tries>: true as soon as the query returns t (every 0.05 s).
poll() {
  local i
  for (( i = 0; i < $2; i++ )); do
    [[ "$(q -c "$1")" == "t" ]] && return 0
    sleep 0.05
  done
  return 1
}

# race <label> <reason 1> <reason 2>: session 1 reports reason 1 and sleeps in its transaction; session 2 reports
# reason 2 and must wait for session 1. Prints session 2's result.
race() {
  local out2
  out2=$(mktemp)
  PGAPPNAME="race1312a$1" q -c "BEGIN; $as_u SELECT public.report_listing('community_service', '$P', '$2', NULL);
        SELECT pg_sleep(3); COMMIT;" >/dev/null &
  local pid_a=$!
  if ! poll "SELECT EXISTS (SELECT 1 FROM pg_stat_activity
                             WHERE application_name = 'race1312a$1' AND wait_event = 'PgSleep')" 100; then
    echo "FAIL #1312 race ($1): session 1 never reached pg_sleep" >&2
    exit 1
  fi
  PGAPPNAME="race1312b$1" q -c "$as_u" -c "SELECT public.report_listing('community_service', '$P', '$3', NULL);" \
    >"$out2" &
  local pid_b=$!
  local saw_lock=no
  if poll "SELECT EXISTS (SELECT 1 FROM pg_stat_activity
                           WHERE application_name = 'race1312b$1' AND wait_event_type = 'Lock')" 40; then
    saw_lock=yes
  fi
  wait "$pid_a"
  wait "$pid_b"
  if [[ "$saw_lock" != yes ]]; then
    echo "FAIL #1312 race ($1): session 2 was never seen waiting on a lock held by session 1" >&2
    exit 1
  fi
  tail -n 1 "$out2"
  rm -f "$out2"
}

rows() { q -c "SELECT count(*) FROM public.listing_reports WHERE reporter_user_id = '$U'"; }

# 1. Same report twice at once: one row, both callers get the same success result.
got=$(race dup wrong_info wrong_info)
if [[ "$got" != ok || "$(rows)" != 1 ]]; then
  echo "FAIL #1312 race (dup): expected result ok and 1 row, got '$got' and $(rows) row(s)" >&2
  exit 1
fi

# 2. Three more reports, then the 5th and 6th at once: 5 rows, the later one gets 'limit'.
for r in fake_or_scam halal_alcohol halal_pork; do
  q -c "$as_u" -c "SELECT public.report_listing('community_service', '$P', '$r', NULL);" >/dev/null
done
got=$(race limit halal_gambling haram_or_offensive)
if [[ "$got" != limit || "$(rows)" != 5 ]]; then
  echo "FAIL #1312 race (limit): expected result limit and 5 rows, got '$got' and $(rows) row(s)" >&2
  exit 1
fi
echo "#1312 race checks: all passed"
