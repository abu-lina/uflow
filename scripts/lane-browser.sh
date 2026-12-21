#!/usr/bin/env bash
# #1193: run the lane self-check in a real browser at desktop and phone width, against this lane's
# port and the shared local Supabase (the e2e guards refuse anything that is not local).
# Extra args go to playwright, e.g. `npm run lane:browser -- --headed`. Never reset the shared stack.
# LANE_CHECK_PATH=/some/route checks that route instead of the home page.

set -euo pipefail

if [[ -f .env.lane ]]; then
  set -a
  # shellcheck disable=SC1091
  source .env.lane
  set +a
fi

rm -rf .lane-evidence
LANE_BROWSER=1 exec npx playwright test e2e/lane-self-check.spec.ts "$@"
