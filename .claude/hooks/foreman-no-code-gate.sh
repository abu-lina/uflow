#!/usr/bin/env bash
# PreToolUse gate (Edit|Write): block the foreman from editing implementation files.
# The foreman runs in the main checkout; lanes run in .worktrees/<issue>-<slug>/.
# If cwd is the main checkout (not a worktree), block writes to anything outside
# the allowed set: docs/agents/, scripts/, .claude/, AGENTS.md, docs/ai/, docs/adr/.
set -euo pipefail

command -v jq >/dev/null 2>&1 || exit 0

root="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"

# If we're inside a worktree, this is a lane — allow everything.
[[ "$root" == */.worktrees/* ]] && exit 0

# shellcheck source-path=SCRIPTDIR source=lib/tool-paths.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/tool-paths.sh"

input=$(cat)
rc=0
tool_paths "$input" || rc=$?
if [[ $rc -eq 1 ]]; then
  tool_paths_deny "FOREMAN GATE: $TOOL_PATHS_ERR"
  exit 0
fi
[[ $rc -eq 2 ]] && exit 0

# Every target path must be allowed; one forbidden path denies the whole edit.
forbidden=0
for file_path in "${TOOL_PATHS[@]}"; do
  # Resolve to a path relative to the repo root.
  # Strip the root prefix; if file_path doesn't start with root, use it as-is.
  rel="${file_path#"$root"/}"

  # ".." segments would let scripts/../src/x.ts pass the allowlist.
  case "/$rel/" in */../*) rel="/forbidden" ;; esac

  # Allowed paths the foreman may edit (docs, scripts, agent config, learnings).
  case "$rel" in
    AGENTS.md)                  continue ;;
    docs/agents/*)              continue ;;
    docs/ai/*)                  continue ;;
    docs/adr/*)                 continue ;;
    scripts/*)                  continue ;;
    .claude/*)                  continue ;;
    reference/*)                continue ;;
    .github/*)                  continue ;;
    *.md)                       continue ;;  # any markdown at repo root (README, etc.)
  esac
  forbidden=1
  break
done
[[ $forbidden -eq 1 ]] || exit 0

jq -n '{
  "hookSpecificOutput": {
    "hookEventName": "PreToolUse",
    "permissionDecision": "deny",
    "permissionDecisionReason": "FOREMAN GATE: You are running in the main checkout (foreman role). Editing implementation files is not allowed. Use scripts/lane start <issue> <slug> to open a lane, then let the lane agent do the work. Allowed edits: docs/agents/, docs/ai/, docs/adr/, scripts/, .claude/, reference/, .github/, AGENTS.md, and root *.md files."
  }
}'
exit 0
