#!/usr/bin/env bash
# #1193: run the lane self-check in a real browser at desktop and phone width, against this lane's
# port and the shared local Supabase (the e2e guards refuse anything that is not local).
# Extra args go to playwright, e.g. `npm run lane:browser -- --headed`. Never reset the shared stack.
# LANE_CHECK_PATH=/some/route checks that route instead of the home page.

set -euo pipefail

# Only these two keys, read as data: sourcing would run whatever else the file holds (#1225).
if [[ -f .env.lane ]]; then
  while IFS="=" read -r key value || [[ -n "$key" ]]; do
    value="${value%$'\r'}"
    # One pair of surrounding quotes, as a shell would strip them.
    if [[ ${#value} -ge 2 && ( "$value" == \"*\" || "$value" == \'*\' ) ]]; then
      value="${value:1:${#value}-2}"
    fi
    [[ "$key" == PORT || "$key" == PLAYWRIGHT_BASE_URL ]] && export "$key=$value"
  done <.env.lane
fi

# Reusing a server skips the local-target check on its Supabase env (see playwright.config.ts). Playwright
# must start its own server here, so your own dev server on the lane port has to be stopped first.
if [[ "${E2E_REUSE_SERVER:-}" == "1" ]]; then
  echo "lane:browser refuses E2E_REUSE_SERVER=1: the reused server's Supabase target is not verified. Unset it." >&2
  exit 1
fi

if ! command -v supabase >/dev/null 2>&1; then
  echo "The supabase CLI is not installed: brew install supabase/tap/supabase" >&2
  exit 1
fi
if ! supabase status >/dev/null 2>&1; then
  echo "Local Supabase is not running: start it with 'supabase start', never reset it (other lanes share it)." >&2
  exit 1
fi

rm -rf .lane-evidence
LANE_BROWSER=1 exec npx playwright test e2e/lane-self-check.spec.ts "$@"
