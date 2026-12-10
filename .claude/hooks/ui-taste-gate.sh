#!/usr/bin/env bash
# PreToolUse gate: block writing lane-brief*.md unless ui-taste was invoked.
set -euo pipefail

command -v jq >/dev/null 2>&1 || exit 0

# shellcheck source-path=SCRIPTDIR source=lib/tool-paths.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/tool-paths.sh"

input=$(cat)
rc=0
tool_paths "$input" || rc=$?
if [[ $rc -eq 1 ]]; then
  tool_paths_deny "UI-TASTE GATE: $TOOL_PATHS_ERR"
  exit 0
fi
[[ $rc -eq 2 ]] && exit 0

# Only gate lane-brief*.md files (any target path of the edit)
gated=0
shopt -s nocasematch # APFS is case-insensitive: Lane-Brief.md is the same file
for file_path in "${TOOL_PATHS[@]}"; do
  [[ "${file_path##*/}" =~ ^lane-brief.*\.md$ ]] && gated=1
done
[[ $gated -eq 1 ]] || exit 0

root="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
repo_name="$(basename "$root")"
repo_name="${repo_name//[^a-zA-Z0-9_-]/}"
sentinel="/tmp/.${repo_name}-ui-taste-invoked"

[[ -f "$sentinel" ]] && exit 0

jq -n --arg r "$repo_name" \
  '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":("ui-taste must be invoked before writing a lane brief. Run the ui-taste skill first, then: touch /tmp/." + $r + "-ui-taste-invoked")}}'
exit 0
