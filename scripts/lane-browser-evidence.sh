#!/usr/bin/env bash
# Gate for #1193: a lane that changes UI leaves browser screenshots before it signals done.
# stdin: changed paths, one per line. $1: evidence dir (default .lane-evidence).
# Exit 1 when UI files changed and desktop.png or mobile.png is missing. Migration lanes are skipped.

set -euo pipefail

dir="${1:-.lane-evidence}"
changed="$(cat)"

grep -q '^supabase/migrations/' <<<"$changed" && exit 0

ui_re='^src/(app|components|features)/.*\.(tsx|css)$'
test_re='(\.(test|spec)\.|/__tests__/|/__mocks__/)'
grep -E "$ui_re" <<<"$changed" | grep -Evq "$test_re" || exit 0

missing=()
for name in desktop mobile; do
  [[ -f "$dir/$name.png" ]] || missing+=("$name.png")
done
[[ ${#missing[@]} -eq 0 ]] && exit 0

echo "UI files changed but browser evidence is missing in $dir: ${missing[*]}." >&2
echo "Start your dev server on your lane port, then run: npm run lane:browser" >&2
exit 1
