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
run "$foreman" "$main" "$(obj file_path "$main/src/a.ts")"; deny_reason "foreman obj file_path forbidden" "Editing implementation files"
run "$foreman" "$main" "$(obj path "docs/agents/x.md")"; allow "foreman obj path allowed"
run "$foreman" "$main" "$(obj path "src/x.ts")"; deny_reason "foreman obj path forbidden" "Editing implementation files"
run "$foreman" "$main" '{"tool_name":"Write","tool_input":{"command":"ls"}}'; allow "foreman obj without path"
run "$foreman" "$lane" "$(obj file_path "src/a.ts")"; allow "foreman worktree short-circuit"
run "$foreman" "$lane" "$(patch 'garbage')"; allow "foreman worktree short-circuit even for string"

# --- foreman gate: apply_patch single file ---
run "$foreman" "$main" "$(patch "$(P '*** Add File: scripts/new.sh
+echo hi')")"; allow "foreman Add allowed"
run "$foreman" "$main" "$(patch "$(P '*** Update File: src/app/page.tsx
@@
-a
+b')")"; deny_reason "foreman Update forbidden" "Editing implementation files"
run "$foreman" "$main" "$(patch "$(P '*** Delete File: src/old.ts')")"; deny_reason "foreman Delete forbidden" "Editing implementation files"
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
+b')")"; deny_reason "foreman multi mixed (forbidden last)" "Editing implementation files"
run "$foreman" "$main" "$(patch "$(P '*** Update File: src/bad.ts
@@
-a
+b
*** Add File: scripts/a.sh
+x')")"; deny_reason "foreman multi mixed (forbidden first)" "Editing implementation files"

# --- moves ---
run "$foreman" "$main" "$(patch "$(P '*** Update File: scripts/a.sh
*** Move to: src/a.ts
@@
-a
+b')")"; deny_reason "foreman move allowed -> forbidden" "Editing implementation files"
run "$foreman" "$main" "$(patch "$(P '*** Update File: src/a.ts
*** Move to: scripts/a.sh
@@
-a
+b')")"; deny_reason "foreman move forbidden -> allowed" "Editing implementation files"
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
+x')")"; deny_reason "foreman spaces forbidden" "Editing implementation files"
run "$foreman" "$main" "$(patch "$(P "*** Add File: $main/scripts/abs.sh
+x")")"; allow "foreman absolute allowed"
run "$foreman" "$main" "$(patch "$(P "*** Add File: $main/src/abs.ts
+x")")"; deny_reason "foreman absolute forbidden" "Editing implementation files"
run "$foreman" "$main" "$(patch "$(P '*** Add File: scripts/../src/x.ts
+x')")"; deny_reason "foreman .. traversal" "Editing implementation files"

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
run "$uitaste" "$main" "$(obj file_path "x/lane-brief-1.md")"; deny_reason "ui obj lane-brief no sentinel" "ui-taste must be invoked"
run "$uitaste" "$main" "$(obj file_path "x/readme.md")"; allow "ui obj other file"
run "$uitaste" "$main" "$(obj path "lane-brief.md")"; deny_reason "ui obj path lane-brief" "ui-taste must be invoked"
run "$uitaste" "$main" '{"tool_name":"Write","tool_input":{"command":"ls"}}'; allow "ui obj without path"
run "$uitaste" "$main" "$(patch "$(P '*** Add File: docs/lane-brief-7.md
+x')")"; deny_reason "ui patch lane-brief no sentinel" "ui-taste must be invoked"
run "$uitaste" "$main" "$(patch "$(P '*** Add File: src/a.ts
+x
*** Add File: my dir/lane-brief 2.md
+x')")"; deny_reason "ui patch lane-brief second file, spaces" "ui-taste must be invoked"
run "$uitaste" "$main" "$(patch "$(P '*** Update File: src/a.ts
*** Move to: docs/lane-brief-3.md
@@
-a
+b')")"; deny_reason "ui patch move destination lane-brief" "ui-taste must be invoked"
run "$uitaste" "$main" "$(patch "$(P '*** Add File: src/a.ts
+x')")"; allow "ui patch no lane-brief"
touch "$sent"
run "$uitaste" "$main" "$(patch "$(P '*** Add File: docs/lane-brief-7.md
+x')")"; allow "ui patch lane-brief with sentinel"
run "$uitaste" "$main" "$(obj file_path "lane-brief.md")"; allow "ui obj lane-brief with sentinel"
run "$uitaste" "$main" "$(patch 'hello')"; deny_reason "ui malformed denied even with sentinel" "apply_patch"

# --- review round (#1067): hardening ---
FD="Editing implementation files" UD="ui-taste must be invoked"
tab=$'\t'
rm -f "$sent"
# leading-dash and case-insensitive lane-brief names are still gated
run "$uitaste" "$main" "$(obj file_path "-n/lane-brief.md")"; deny_reason "ui obj leading-dash lane-brief" "$UD"
run "$uitaste" "$main" "$(patch "$(P '*** Add File: -n/lane-brief.md
+x')")"; deny_reason "ui patch leading-dash lane-brief" "$UD"
run "$uitaste" "$main" "$(obj file_path "docs/Lane-Brief.md")"; deny_reason "ui obj mixed-case lane-brief" "$UD"
run "$uitaste" "$main" "$(obj file_path "docs/LANE-BRIEF-2.MD")"; deny_reason "ui obj upper-case lane-brief" "$UD"
run "$uitaste" "$main" "$(patch "$(P '*** Add File: docs/Lane-Brief.md
+x')")"; deny_reason "ui patch mixed-case lane-brief" "$UD"
run "$uitaste" "$main" "$(patch "$(P '*** Update File: src/a.ts
*** Move to: docs/Lane-Brief-3.md
@@
-a
+b')")"; deny_reason "ui patch move mixed-case lane-brief" "$UD"
run "$uitaste" "$main" "$(patch "$(P '*** Update File: src/a.ts
*** Move to: src/b.ts
@@
-a
+b')")"; allow "ui patch move to non-lane-brief"

for gate in "$foreman" "$uitaste"; do
  g="$(basename "$gate" .sh)"
  # whitespace around header paths is ambiguous: reject
  run "$gate" "$main" "$(patch "$(P "*** Add File: scripts/lane-brief.md $nl+x")")"; deny_reason "$g trailing space path" "whitespace"
  run "$gate" "$main" "$(patch "$(P "*** Add File: scripts/lane-brief.md${tab}${nl}+x")")"; deny_reason "$g trailing tab path" "whitespace"
  run "$gate" "$main" "$(patch "$(P "*** Add File:  scripts/a.sh${nl}+x")")"; deny_reason "$g leading space path" "whitespace"
  run "$gate" "$main" "$(patch "$(P "*** Update File: scripts/a.sh${nl}*** Move to: scripts/b.sh ${nl}@@${nl}-a${nl}+b")")"; deny_reason "$g move trailing space" "whitespace"
  run "$gate" "$main" "$(patch "$(P "*** Update File: scripts/a.sh${nl}*** Move to:  scripts/b.sh${nl}@@${nl}-a${nl}+b")")"; deny_reason "$g move leading space" "whitespace"
  # indented header lookalikes
  run "$gate" "$main" "$(patch "$(P "*** Add File: scripts/a.sh${nl}+x${nl} *** Add File: src/x.ts")")"; deny_reason "$g indented Add header" "indented"
  run "$gate" "$main" "$(patch "$(P "*** Update File: scripts/a.sh${nl} *** Move to: src/x.ts")")"; deny_reason "$g indented Move header" "indented"
  run "$gate" "$main" "$(patch "$(P "${tab}*** Delete File: src/x.ts")")"; deny_reason "$g tab-indented header" "indented"
  # object path must be a single-line string
  run "$gate" "$main" '{"tool_name":"Write","tool_input":{"file_path":5}}'; deny_reason "$g file_path number" "string"
  run "$gate" "$main" '{"tool_name":"Write","tool_input":{"file_path":["src/a.ts"]}}'; deny_reason "$g file_path array" "string"
  run "$gate" "$main" '{"tool_name":"Write","tool_input":{"path":{"a":1}}}'; deny_reason "$g path object" "string"
  run "$gate" "$main" '{"tool_name":"Write","tool_input":{"file_path":false}}'; deny_reason "$g file_path false" "string"
  run "$gate" "$main" "$(obj file_path "scripts/a.sh${nl}src/x.ts")"; deny_reason "$g newline in path" "single-line"
  run "$gate" "$main" "$(obj file_path "scripts/a.sh${nl}")"; deny_reason "$g trailing newline in path" "single-line"
  # NUL byte
  run "$gate" "$main" "$(jq -nc '{tool_name:"apply_patch",tool_input:"*** Begin Patch\n*** Add File: scripts/a\u0000.sh\n+x\n*** End Patch"}')"; deny_reason "$g NUL byte" "NUL"
  # content after End Patch
  run "$gate" "$main" "$(patch "$(P '*** Add File: scripts/a.sh
+x')${nl}*** Add File: src/x.ts")"; deny_reason "$g content after End Patch" "after"
done

# CRLF patches
crlf() { printf '%s' "$1" | sed 's/$/\r/'; }
run "$foreman" "$main" "$(patch "$(crlf "$(P '*** Add File: scripts/a.sh
+x')")")"; allow "foreman CRLF allowed path"
run "$foreman" "$main" "$(patch "$(crlf "$(P '*** Add File: src/a.ts
+x')")")"; deny_reason "foreman CRLF forbidden path" "$FD"
run "$uitaste" "$main" "$(patch "$(crlf "$(P '*** Add File: docs/lane-brief.md
+x')")")"; deny_reason "ui CRLF lane-brief" "$UD"

# End of File marker, '..' in Move target, leading-dash path
run "$foreman" "$main" "$(patch "$(P '*** Update File: scripts/a.sh
@@
-a
+b
*** End of File')")"; allow "foreman End of File marker"
run "$foreman" "$main" "$(patch "$(P '*** Update File: scripts/a.sh
*** Move to: scripts/../src/x.ts
@@
-a
+b')")"; deny_reason "foreman .. in Move target" "$FD"
run "$foreman" "$main" "$(patch "$(P '*** Add File: -x/a.ts
+x')")"; deny_reason "foreman leading-dash path forbidden" "$FD"
run "$foreman" "$main" "$(obj file_path "-x/a.ts")"; deny_reason "foreman obj leading-dash path forbidden" "$FD"

# --- review round 2 (#1067, 2026-12-14) ---
emsp=$'\xe2\x80\x83' nbsp=$'\xc2\xa0' nel=$'\xc2\x85' cr=$'\r'
for gate in "$foreman" "$uitaste"; do
  g="$(basename "$gate" .sh)"
  # Unicode-whitespace header lookalikes after an allowed header are denied by the line shape check
  for ws in "$emsp" "$nbsp" "$nel"; do
    run "$gate" "$main" "$(patch "$(P "*** Add File: scripts/a.sh${nl}+x${nl}${ws}*** Add File: src/x.ts")")"; deny_reason "$g unicode-space lookalike $(printf '%s' "$ws" | od -An -tx1 | tr -d ' ')" "apply_patch"
  done
  run "$gate" "$main" "$(patch "$(P "*** Add File: scripts/a.sh${nl}+x${nl}stray text")")"; deny_reason "$g stray non-patch line" "apply_patch"
  # lone CR inside a header line
  run "$gate" "$main" "$(patch "$(P "*** Add File: scripts/a${cr}.sh${nl}+x")")"; deny_reason "$g lone CR in header" "carriage return"
  run "$gate" "$main" "$(patch "$(P "*** Update File: scripts/a.sh${nl}*** Move to: scripts/b${cr}src/x.ts${nl}@@${nl}-a${nl}+b")")"; deny_reason "$g lone CR in Move" "carriage return"
done
# markdown context lines starting with a space and *** are ordinary patch content
run "$foreman" "$main" "$(patch "$(P '*** Update File: docs/agents/a.md
@@
 ***bold***
-a
+b')")"; allow "foreman markdown ***bold*** context line"
run "$foreman" "$main" "$(patch "$(P '*** Add File: docs/agents/a.md
+x

+y')")"; allow "foreman empty line inside patch"
run "$foreman" "$main" "$(patch "$(P '*** Update File: docs/agents/a.md
@@
 write *** Add File: <path> to add a file
-a
+b')")"; allow "foreman context line mentioning a header mid-line"

# input over 1 MB is denied before parsing (a hook timeout counts as allow)
# built via stdin: jq --arg would hit ARG_MAX (1 MB on macOS)
big="$(head -c 1100000 /dev/zero | tr '\0' 'a')"
run "$foreman" "$main" "$(printf '%s' "$(P "*** Add File: scripts/big.sh${nl}+$big")" | jq -Rsc '{tool_name:"apply_patch",tool_input:.}')"; deny_reason "foreman input over 1 MB" "too large"
run "$uitaste" "$main" "$(printf 'src/%s' "$big" | jq -Rsc '{tool_name:"Write",tool_input:{file_path:.}}')"; deny_reason "ui object input over 1 MB" "too large"
# input under the cap must still finish well inside the 10 s hook timeout (bash 3.2 prefix/suffix
# expansions are quadratic, so long paths are denied and long body lines are never expanded)
long="$(head -c 100000 /dev/zero | tr '\0' 'a')"
fast() { # name expect-fn args...
  local n="$1" f="$2" s=$SECONDS; shift 2; "$f" "$@"
  if [[ $((SECONDS - s)) -lt 5 ]]; then ok; else bad "$n took $((SECONDS - s))s"; fi
}
timed_run() { run "$@"; }
fast "ui obj 100 KB path" timed_run "$uitaste" "$main" "$(printf 'src/%s' "$long" | jq -Rsc '{tool_name:"Write",tool_input:{file_path:.}}')"
deny_reason "ui obj 100 KB path" "too long"
fast "foreman patch 100 KB path" timed_run "$foreman" "$main" "$(patch "$(P "*** Add File: scripts/$long${nl}+x")")"
deny_reason "foreman patch 100 KB path" "too long"
body="$(head -c 1000000 /dev/zero | tr '\0' 'a')"
fast "foreman patch 1 MB body line" timed_run "$foreman" "$main" "$(printf '%s' "$(P "*** Add File: scripts/a.sh${nl}+$body")" | jq -Rsc '{tool_name:"apply_patch",tool_input:.}')"
allow "foreman patch 1 MB body line"
# many short lines under 1 MB: the bash loop costs ~50 us per line, so body runs must not reach it
pj() { jq -Rsc '{tool_name:"apply_patch",tool_input:.}'; }
lines() { yes "$1" | head -n "$2"; }
fast "foreman 490k empty lines" timed_run "$foreman" "$main" "$({ printf '*** Begin Patch\n*** Add File: scripts/a.md\n'; lines '' 490000; printf '*** End Patch'; } | pj)"
allow "foreman 490k empty lines"
fast "foreman 330k + lines" timed_run "$foreman" "$main" "$({ printf '*** Begin Patch\n*** Add File: scripts/a.md\n'; lines '+' 330000; printf '*** End Patch'; } | pj)"
allow "foreman 330k + lines"
fast "foreman 240k context lines" timed_run "$foreman" "$main" "$({ printf '*** Begin Patch\n*** Update File: scripts/a.md\n@@\n'; lines ' x' 240000; printf '*** End Patch'; } | pj)"
allow "foreman 240k context lines"
fast "foreman 20k Update+Move pairs" timed_run "$foreman" "$main" "$({ printf '*** Begin Patch\n'; for _ in $(seq 20000); do printf '*** Update File: scripts/a\n*** Move to: scripts/b\n'; done; printf '*** End Patch'; } | pj)"
deny_reason "foreman 20k Update+Move pairs" "too many"
fast "foreman 250k *x lines" timed_run "$foreman" "$main" "$({ printf '*** Begin Patch\n*** Add File: scripts/a.md\n'; lines '*x' 250000; printf '*** End Patch'; } | pj)"
deny_reason "foreman 250k *x lines" "unsupported header"
fast "foreman 60k End of File lines" timed_run "$foreman" "$main" "$({ printf '*** Begin Patch\n*** Update File: scripts/a.md\n'; lines '*** End of File' 60000; printf '*** End Patch'; } | pj)"
deny_reason "foreman 60k End of File lines" "too many"
# a deny reason quoting a huge line must still be emitted (jq --arg would hit ARG_MAX and print nothing)
run "$uitaste" "$main" "$({ printf '*** Begin Patch\n*** Add File: lane-brief.md\n+x\nx'; printf '%s' "$body"; printf '\n*** End Patch'; } | pj)"
deny_reason "ui deny reason with 1 MB line" "non-patch line"
# trailing newline(s) after End Patch are normal payloads; text after blank lines is still denied
run "$foreman" "$main" "$(patch "$(P '*** Add File: scripts/a.sh
+x')${nl}")"; allow "foreman patch ending in LF"
run "$foreman" "$main" "$(patch "$(crlf "$(P '*** Add File: scripts/a.sh
+x')")"$'\r\n')"; deny_reason "foreman patch ending in a stray CR line" "carriage return"
run "$foreman" "$main" "$(patch "$(crlf "$(P '*** Add File: scripts/a.sh
+x')")"$'\n')"; allow "foreman patch ending in CRLF"
run "$foreman" "$main" "$(patch "$(P '*** Add File: scripts/a.sh
+x')${nl}${nl}${nl}")"; allow "foreman patch ending in several LFs"
run "$foreman" "$main" "$(patch "$(P '*** Add File: scripts/a.sh
+x')${nl}${nl}*** Add File: src/x.ts")"; deny_reason "foreman header after blank lines past End Patch" "after"
# a body line between Update and Move still breaks adjacency after collapsing
run "$foreman" "$main" "$(patch "$(P '*** Update File: scripts/a.sh
@@
-a
*** Move to: scripts/b.sh')")"; deny_reason "foreman Move after hunk lines" "Move"

# mixed indents and Unicode whitespace around header paths, in UTF-8 and C locales
runc() { OUT="$(cd "$2" && printf '%s' "$3" | LC_ALL=C bash "$1" 2>&1)"; RC=$?; }
for r in run runc; do
  for gate in "$foreman" "$uitaste"; do
    g="$(basename "$gate" .sh) $r"
    run=$r
    $run "$gate" "$main" "$(patch "$(P "*** Add File: docs/agents/ok.md${nl}+hi${nl} ${tab}*** Add File: lane-brief.md${nl}+x")")"; deny_reason "$g space+tab indented header" "indented"
    $run "$gate" "$main" "$(patch "$(P "*** Add File: docs/agents/ok.md${nl}+hi${nl} ${emsp}*** Add File: lane-brief.md${nl}+x")")"; deny_reason "$g space+emsp indented header" "indented"
    for ws in "$emsp" "$nbsp" "$nel"; do
      wx="$(printf '%s' "$ws" | od -An -tx1 | tr -d ' ')"
      $run "$gate" "$main" "$(patch "$(P "*** Add File: docs/agents/lane-brief.md${ws}${nl}+x")")"; deny_reason "$g trailing $wx in path" "whitespace"
      $run "$gate" "$main" "$(patch "$(P "*** Add File: ${ws}docs/agents/lane-brief.md${nl}+x")")"; deny_reason "$g leading $wx in path" "whitespace"
      $run "$gate" "$main" "$(patch "$(P "*** Update File: docs/agents/a.md${nl}*** Move to: docs/agents/lane-brief.md${ws}${nl}@@${nl}-a${nl}+b")")"; deny_reason "$g Move trailing $wx" "whitespace"
    done
  done
done
run "$foreman" "$main" "$(patch "$(P '*** Add File: docs/agents/Übersicht.md
+x')")"; allow "foreman non-ASCII path still allowed"

# shared three-state helper in lib/tool-paths.sh
lib="$repo/.claude/hooks/lib/tool-paths.sh"
gate_rc() { OUT="$(printf '%s' "$1" | bash -c 'source "$1"; tool_paths_gate "$(cat)" "T GATE"; echo "paths=${TOOL_PATHS[*]}"' _ "$lib" 2>&1)"; RC=$?; }
gate_rc "$(obj file_path "scripts/a.sh")"
if [[ $RC -eq 0 && "$OUT" == "paths=scripts/a.sh" ]]; then ok; else bad "helper returns with paths"; fi
gate_rc '{"tool_name":"Write","tool_input":{"command":"ls"}}'; allow "helper exits allow for object without path"
gate_rc "$(patch 'hello')"; deny_reason "helper denies malformed with gate prefix" "T GATE: apply_patch"
for gate in "$foreman" "$uitaste"; do
  if grep -q 'tool_paths_gate ' "$gate" && ! grep -q 'rc -eq' "$gate"; then ok; else bad "$(basename "$gate") uses shared helper"; fi
done
if grep -q 'shopt -u nocasematch' "$uitaste"; then ok; else bad "ui-taste resets nocasematch after loop"; fi

echo "passed=$pass failed=$fail"
[[ $fail -eq 0 ]]
