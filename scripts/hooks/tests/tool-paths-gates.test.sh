#!/usr/bin/env bash
# Tests for .claude/hooks/{foreman-no-code-gate,ui-taste-gate}.sh with object and
# apply_patch (string) tool_input. Run: bash scripts/hooks/tests/tool-paths-gates.test.sh
set -uo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/../../.." && pwd)"
foreman="$repo/.claude/hooks/foreman-no-code-gate.sh"
uitaste="$repo/.claude/hooks/ui-taste-gate.sh"

command -v jq >/dev/null || { echo "jq required"; exit 1; }

main="$(cd -P "$(mktemp -d)" && pwd -P)"   # non-worktree main checkout; resolve symlinks like git
lane="$(mktemp -d)/.worktrees/1-x"
mkdir -p "$lane"
git init -q "$main"
git init -q "$lane"
sentinel_for() { local n; n="$(basename "$1")"; echo "/tmp/.${n//[^a-zA-Z0-9_-]/}-ui-taste-invoked"; }
trap 'rm -rf "$main" "$(dirname "$(dirname "$lane")")" "$(sentinel_for "$main")"' EXIT

pass=0 fail=0
OUT="" RC=0
run() { # gate dir json
  OUT="$(cd "$2" && printf '%s' "$3" | bash "$1" 2>&1)"; RC=$?
}
decision() { printf '%s' "$OUT" | jq -r '.hookSpecificOutput.permissionDecision // empty' 2>/dev/null; }
ok() { pass=$((pass + 1)); }
bad() { fail=$((fail + 1)); echo "FAIL: $1"; echo "  rc=$RC out=${OUT:0:300}"; }
allow() { if [[ $RC -eq 0 && -z "$OUT" ]]; then ok; else bad "$1 (expected allow)"; fi; }
deny() { if [[ $RC -eq 0 && "$(decision)" == deny ]]; then ok; else bad "$1 (expected deny)"; fi; }
deny_reason() { # name substring
  if [[ $RC -eq 0 && "$(decision)" == deny && "$OUT" == *"$2"* ]]; then ok; else bad "$1 (expected deny with '$2')"; fi
}

obj() { jq -nc --arg k "$1" --arg v "$2" '{tool_name:"Write",tool_input:{($k):$v}}'; }
patch() { jq -nc --arg p "$1" '{tool_name:"apply_patch",tool_input:$p}'; }
nl=$'\n'
P() { printf '%s' "*** Begin Patch${nl}$1${nl}*** End Patch"; } # wrap body

# --- foreman gate: object inputs (existing behaviour) ---
run "$foreman" "$main" "$(obj file_path "$main/scripts/a.sh")"; allow "foreman obj file_path allowed"
run "$foreman" "$main" "$(obj file_path "$main/src/a.ts")"; deny "foreman obj file_path forbidden"
run "$foreman" "$main" "$(obj path "docs/agents/x.md")"; allow "foreman obj path allowed"
run "$foreman" "$main" "$(obj path "src/x.ts")"; deny "foreman obj path forbidden"
run "$foreman" "$main" '{"tool_name":"Write","tool_input":{"command":"ls"}}'; allow "foreman obj without path"
run "$foreman" "$lane" "$(obj file_path "src/a.ts")"; allow "foreman worktree short-circuit"
run "$foreman" "$lane" "$(patch 'garbage')"; allow "foreman worktree short-circuit even for string"

# --- foreman gate: apply_patch single file ---
run "$foreman" "$main" "$(patch "$(P '*** Add File: scripts/new.sh
+echo hi')")"; allow "foreman Add allowed"
run "$foreman" "$main" "$(patch "$(P '*** Update File: src/app/page.tsx
@@
-a
+b')")"; deny "foreman Update forbidden"
run "$foreman" "$main" "$(patch "$(P '*** Delete File: src/old.ts')")"; deny "foreman Delete forbidden"
run "$foreman" "$main" "$(patch "$(P '*** Delete File: docs/agents/old.md')")"; allow "foreman Delete allowed"

# --- multi-file ---
run "$foreman" "$main" "$(patch "$(P '*** Add File: scripts/a.sh
+x
*** Update File: .claude/hooks/b.sh
@@
-a
+b
*** Delete File: AGENTS.md')")"; allow "foreman multi all allowed"
run "$foreman" "$main" "$(patch "$(P '*** Add File: scripts/a.sh
+x
*** Update File: src/bad.ts
@@
-a
+b')")"; deny "foreman multi mixed (forbidden last)"
run "$foreman" "$main" "$(patch "$(P '*** Update File: src/bad.ts
@@
-a
+b
*** Add File: scripts/a.sh
+x')")"; deny "foreman multi mixed (forbidden first)"

# --- moves ---
run "$foreman" "$main" "$(patch "$(P '*** Update File: scripts/a.sh
*** Move to: src/a.ts
@@
-a
+b')")"; deny "foreman move allowed -> forbidden"
run "$foreman" "$main" "$(patch "$(P '*** Update File: src/a.ts
*** Move to: scripts/a.sh
@@
-a
+b')")"; deny "foreman move forbidden -> allowed"
run "$foreman" "$main" "$(patch "$(P '*** Update File: scripts/a.sh
*** Move to: docs/agents/a.md
@@
-a
+b')")"; allow "foreman move within allowed"
run "$foreman" "$main" "$(patch "$(P '*** Move to: scripts/a.sh
@@
-a
+b')")"; deny_reason "foreman Move without Update" "Move"
run "$foreman" "$main" "$(patch "$(P '*** Add File: scripts/a.sh
*** Move to: scripts/b.sh
+x')")"; deny_reason "foreman Move after Add" "Move"

# --- spaces, absolute vs relative ---
run "$foreman" "$main" "$(patch "$(P '*** Add File: scripts/my file name.sh
+x')")"; allow "foreman spaces allowed"
run "$foreman" "$main" "$(patch "$(P '*** Add File: src/my file.ts
+x')")"; deny "foreman spaces forbidden"
run "$foreman" "$main" "$(patch "$(P "*** Add File: $main/scripts/abs.sh
+x")")"; allow "foreman absolute allowed"
run "$foreman" "$main" "$(patch "$(P "*** Add File: $main/src/abs.ts
+x")")"; deny "foreman absolute forbidden"
run "$foreman" "$main" "$(patch "$(P '*** Add File: scripts/../src/x.ts
+x')")"; deny "foreman .. traversal"

# --- explicit rejects (both gates) ---
for gate in "$foreman" "$uitaste"; do
  g="$(basename "$gate" .sh)"
  run "$gate" "$main" "$(patch '')"; deny_reason "$g empty string" "apply_patch"
  run "$gate" "$main" "$(patch 'hello')"; deny_reason "$g malformed" "apply_patch"
  run "$gate" "$main" "$(patch "*** Begin Patch${nl}*** Add File: scripts/a.sh${nl}+x")"; deny_reason "$g truncated" "apply_patch"
  run "$gate" "$main" "$(patch "$(P '')")"; deny_reason "$g no file headers" "apply_patch"
  run "$gate" "$main" "$(patch "$(P '*** Rename File: a')")"; deny_reason "$g unsupported header" "apply_patch"
  run "$gate" "$main" "$(patch "$(P '*** Add File: ')")"; deny_reason "$g empty path" "apply_patch"
  run "$gate" "$main" '{"tool_name":"Write","tool_input":["a"]}'; deny_reason "$g array input" "tool_input"
  run "$gate" "$main" '{"tool_name":"Write","tool_input":5}'; deny_reason "$g number input" "tool_input"
  run "$gate" "$main" '{"tool_name":"Write","tool_input":null}'; deny_reason "$g null input" "tool_input"
  run "$gate" "$main" '{"tool_name":"Write"}'; deny_reason "$g missing input" "tool_input"
  run "$gate" "$main" 'not json'; deny_reason "$g invalid json" "tool_input"
done

# --- ui-taste gate ---
sent="$(sentinel_for "$main")"; rm -f "$sent"
run "$uitaste" "$main" "$(obj file_path "x/lane-brief-1.md")"; deny "ui obj lane-brief no sentinel"
run "$uitaste" "$main" "$(obj file_path "x/readme.md")"; allow "ui obj other file"
run "$uitaste" "$main" "$(obj path "lane-brief.md")"; deny "ui obj path lane-brief"
run "$uitaste" "$main" '{"tool_name":"Write","tool_input":{"command":"ls"}}'; allow "ui obj without path"
run "$uitaste" "$main" "$(patch "$(P '*** Add File: docs/lane-brief-7.md
+x')")"; deny "ui patch lane-brief no sentinel"
run "$uitaste" "$main" "$(patch "$(P '*** Add File: src/a.ts
+x
*** Add File: my dir/lane-brief 2.md
+x')")"; deny "ui patch lane-brief second file, spaces"
run "$uitaste" "$main" "$(patch "$(P '*** Update File: src/a.ts
*** Move to: docs/lane-brief-3.md
@@
-a
+b')")"; deny "ui patch move destination lane-brief"
run "$uitaste" "$main" "$(patch "$(P '*** Add File: src/a.ts
+x')")"; allow "ui patch no lane-brief"
touch "$sent"
run "$uitaste" "$main" "$(patch "$(P '*** Add File: docs/lane-brief-7.md
+x')")"; allow "ui patch lane-brief with sentinel"
run "$uitaste" "$main" "$(obj file_path "lane-brief.md")"; allow "ui obj lane-brief with sentinel"
run "$uitaste" "$main" "$(patch 'hello')"; deny "ui malformed denied even with sentinel"

echo "passed=$pass failed=$fail"
[[ $fail -eq 0 ]]
