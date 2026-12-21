#!/usr/bin/env bash
# Gate for #1193: a lane that changes UI leaves fresh browser screenshots before it signals done.
# stdin: changed paths, one per line (run from the repo root; scripts/verify feeds it git diff).
# $1: evidence dir (default .lane-evidence).
# Exit 1 when UI files changed and desktop.png or mobile.png is missing, or older than a changed UI file.
# It checks freshness only, not which route the screenshots show. Migration lanes are skipped.

set -euo pipefail

dir="${1:-.lane-evidence}"
changed="$(cat)"

# Case patterns, not `grep -q` in a pipeline: an early-exiting reader would SIGPIPE the writer and, under
# pipefail, turn a match into a pass on a large diff.
[[ $'\n'"$changed" == *$'\n'supabase/migrations/* ]] && exit 0

# A leading quote is how git writes non-ASCII paths when core.quotepath is on; accept it so that fails closed.
ui_re='^"?src/(app|components|features)/.*\.(tsx|css)"?$'
test_re='(\.(test|spec)\.|/__tests__/|/__mocks__/)'
ui="$(grep -E "$ui_re" <<<"$changed" | grep -Ev "$test_re" || true)"
[[ -z "$ui" ]] && exit 0

stale=0
for name in desktop mobile; do
  png="$dir/$name.png"
  if [[ ! -f "$png" ]]; then
    echo "Browser evidence missing: $png" >&2
    stale=1
    continue
  fi
  while IFS= read -r file; do
    file="${file#\"}"
    file="${file%\"}"
    if [[ -f "$file" && "$file" -nt "$png" ]]; then
      echo "Browser evidence is older than $file: $png" >&2
      stale=1
      break
    fi
  done <<<"$ui"
done

[[ $stale -eq 0 ]] && exit 0
echo "UI files changed, so re-run the browser check: npm run lane:browser" >&2
exit 1
