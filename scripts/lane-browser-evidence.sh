#!/usr/bin/env bash
# Gate for #1193: a lane that changes UI leaves fresh browser screenshots before it signals done.
# stdin: changed paths, one per line (run from the repo root; scripts/verify feeds it git diff).
# $1: evidence dir (default .lane-evidence).
# Exit 1 when UI files changed and desktop.png or mobile.png is missing, or older than a changed UI file.
# It is a forgetting guard, not an integrity check: it checks that screenshots exist and are newer than
# the UI files, not which route they show or that a passing run wrote them (a lane can touch the PNGs).

set -euo pipefail

dir="${1:-.lane-evidence}"
changed="$(cat)"

# A leading quote is how git writes non-ASCII paths when core.quotepath is on; accept it so that fails closed.
# Not `grep -q`: an early-exiting reader would SIGPIPE the writer and, under pipefail, pass a large diff.
ui_re='^"?(src/(app|components|features)/.*\.(tsx|css)|src/app/.*(page|layout|template|loading|error|not-found)\.ts|src/styles/.*|public/.*|tailwind\.config\..*|(.*/)?globals\.css)"?$'
# Route handlers under src/app/api render nothing.
not_ui_re='(\.(test|spec)\.[jt]sx?"?$|/__tests__/|/__mocks__/|^"?src/app/api/)'
ui="$(grep -E "$ui_re" <<<"$changed" | grep -Ev "$not_ui_re" || true)"
[[ -z "$ui" ]] && exit 0

stale=0
for name in desktop mobile; do
  png="$dir/$name.png"
  # A regular, non-empty file written by the run, not a symlink to an old one.
  if [[ ! -f "$png" || -L "$png" || ! -s "$png" ]]; then
    echo "Browser evidence missing, empty or a symlink: $png" >&2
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
