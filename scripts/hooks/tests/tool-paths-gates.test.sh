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

# --- caps (#1067 round 3): sized so the worst case stays far below the 10 s hook timeout,
# because a timeout counts as allow. jq --arg would hit ARG_MAX on big inputs, so build via stdin.
pj() { jq -Rsc '{tool_name:"apply_patch",tool_input:.}'; }
lines() { yes "$1" | head -n "$2"; }
ms() { perl -MTime::HiRes=time -e 'printf "%d\n", time * 1000'; }
fast() { # name max-ms gate json
  local s el; s=$(ms); run "$3" "$main" "$4"; el=$(($(ms) - s))
  if [[ $el -lt $2 ]]; then ok; else bad "$1 took ${el}ms (limit $2ms)"; fi
}
aa() { head -c "$1" /dev/zero | tr '\0' 'a'; }
under_cap() { if [[ ${#1} -lt 65536 ]]; then ok; else bad "$2: test input is ${#1} bytes, not under the 64 KB cap"; fi; }

# total input cap: 64 KB
J="$(printf '%s' "$(P "*** Add File: scripts/big.sh${nl}+$(aa 70000)")" | pj)"
run "$foreman" "$main" "$J"; deny_reason "foreman input over 64 KB" "split the patch"
run "$uitaste" "$main" "$(printf 'src/%s' "$(aa 70000)" | jq -Rsc '{tool_name:"Write",tool_input:{file_path:.}}')"; deny_reason "ui object input over 64 KB" "too large"
# the reviewer's timeout input: 250 headers with ~4082-char paths, allowed ones first, src/ last
J="$({ printf '*** Begin Patch\n'; for i in $(seq 249); do printf '*** Add File: docs/ai/%s%s\n+x\n' "$i" "$(aa 4070)"; done; printf '*** Add File: src/%s\n+x\n*** End Patch' "$(aa 4078)"; } | pj)"
fast "foreman 250 x 4082-char headers" 2000 "$foreman" "$J"; deny_reason "foreman 250 x 4082-char headers" "too large"
fast "ui 250 x 4082-char headers" 2000 "$uitaste" "$J"; deny_reason "ui 250 x 4082-char headers" "too large"

# per-path cap: 1024
run "$uitaste" "$main" "$(obj file_path "src/$(aa 1100)")"; deny_reason "ui obj 1100-char path" "too long"
run "$foreman" "$main" "$(patch "$(P "*** Add File: scripts/$(aa 1100)${nl}+x")")"; deny_reason "foreman patch 1100-char path" "too long"
run "$foreman" "$main" "$(patch "$(P "*** Update File: scripts/a${nl}*** Move to: scripts/$(aa 1100)")")"; deny_reason "foreman Move 1100-char path" "too long"
run "$foreman" "$main" "$(patch "$(P "*** Add File: scripts/$(aa 1016)${nl}+x")")"; allow "foreman patch 1024-char path"

# worst case under the caps: as many 1024-char header paths as fit in 64 KB, forbidden one last
J="$({ printf '*** Begin Patch\n'; for i in $(seq 10 70); do printf '*** Add File: docs/ai/%s%s\n' "$i" "$(aa 1014)"; done; printf '*** Add File: src/x.ts\n*** Add File: docs/lane-brief.md\n*** End Patch'; } | pj)"
under_cap "$J" "worst-case headers"
fast "foreman worst-case headers under caps" 2000 "$foreman" "$J"; deny_reason "foreman worst-case headers under caps" "$FD"
fast "ui worst-case headers under caps" 2000 "$uitaste" "$J"; deny_reason "ui worst-case headers under caps" "$UD"
J="$({ printf '*** Begin Patch\n'; for i in $(seq 10 39); do printf '*** Update File: docs/ai/%s%s\n*** Move to: docs/ai/m%s%s\n' "$i" "$(aa 1014)" "$i" "$(aa 1013)"; done; printf '*** End Patch'; } | pj)"
under_cap "$J" "worst-case moves"
fast "foreman worst-case Update+Move under caps" 2000 "$foreman" "$J"; allow "foreman worst-case Update+Move under caps"
# many short lines under the cap: body runs are collapsed before the bash loop
for spec in "empty::32000" "plus:+:21000" "ctx: x:16000"; do
  IFS=: read -r name l n <<<"$spec"
  J="$({ printf '*** Begin Patch\n*** Update File: scripts/a.md\n@@\n'; lines "$l" "$n"; printf '*** End Patch'; } | pj)"
  under_cap "$J" "$name lines"
  fast "foreman $n $name lines" 2000 "$foreman" "$J"; allow "foreman $n $name lines"
done
J="$({ printf '*** Begin Patch\n*** Update File: scripts/a.md\n'; lines '*** End of File' 3700; printf '*** End Patch'; } | pj)"
under_cap "$J" "End of File lines"
fast "foreman 3700 End of File lines" 2000 "$foreman" "$J"; allow "foreman 3700 End of File lines"
J="$({ printf '*** Begin Patch\n*** Add File: scripts/a.md\n'; lines '*x' 15000; printf '*** End Patch'; } | pj)"
fast "foreman 15k *x lines" 2000 "$foreman" "$J"; deny_reason "foreman 15k *x lines" "unsupported header"

# line cap (5000 after collapsing) and target cap (1000)
J="$({ printf '*** Begin Patch\n*** Update File: scripts/a.md\n'; for _ in $(seq 2600); do printf '+\n*** End of File\n'; done; printf '*** End Patch'; } | pj)"
under_cap "$J" "line cap"
run "$foreman" "$main" "$J"; deny_reason "foreman over 5000 lines" "too many lines after collapsing"
J="$({ printf '*** Begin Patch\n'; lines '*** Delete File: scripts/a' 1001; printf '*** End Patch'; } | pj)"
run "$foreman" "$main" "$J"; deny_reason "foreman 1001 targets" "too many file targets"
J="$({ printf '*** Begin Patch\n'; lines '*** Delete File: scripts/a' 1000; printf '*** End Patch'; } | pj)"
run "$foreman" "$main" "$J"; allow "foreman 1000 targets"

# a deny reason quoting a long line is truncated and still emitted
run "$uitaste" "$main" "$({ printf '*** Begin Patch\n*** Add File: lane-brief.md\n+x\nx'; aa 60000; printf '\n*** End Patch'; } | pj)"
deny_reason "ui deny reason with 60 KB line" "non-patch line"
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
for r in run runc; do
  for gate in "$foreman" "$uitaste"; do
    g="$(basename "$gate" .sh) $r"
    run=$r
    for ws in "$nbsp" "$nel"; do
      $run "$gate" "$main" "$(patch "$(P "*** Add File: docs/agents/ok.md${nl}+hi${nl} ${ws}*** Add File: lane-brief.md${nl}+x")")"; deny_reason "$g space+$(printf '%s' "$ws" | od -An -tx1 | tr -d ' ') indented header" "indented"
    done
    $run "$gate" "$main" "$(patch "$(P "*** Update File: docs/agents/ok.md${nl}@@${nl}   *** Move to: lane-brief.md")")"; deny_reason "$g spaces-only indented Move" "indented"
  done
done
# context lines that quote patch syntax (code, docs) are ordinary content
run "$foreman" "$main" "$(patch "$(P "*** Update File: docs/agents/a.md${nl}@@${nl}      '*** End Patch') seen_end=1 ;;${nl}    \"*** Add File: x\"${nl}  - *** Delete File: y${nl}-a${nl}+b")")"; allow "foreman quoted header in context lines"
run "$uitaste" "$main" "$(patch "$(P "*** Update File: docs/agents/a.md${nl}@@${nl}      '*** Add File: lane-brief.md'${nl}-a${nl}+b")")"; allow "ui quoted header in context line"

# every Rust char::is_whitespace character, before a header in three placements, is denied
# (a real parser trims all of them); CR first, by name, since round 3 missed it
rm -f "$sent"
ws_table=($'\x09' $'\x0a' $'\x0b' $'\x0c' $'\x0d' ' ' "${nel}" "${nbsp}" $'\xe1\x9a\x80' $'\xe2\x80\x80' $'\xe2\x80\x81'
  $'\xe2\x80\x82' $'\xe2\x80\x83' $'\xe2\x80\x84' $'\xe2\x80\x85' $'\xe2\x80\x86' $'\xe2\x80\x87' $'\xe2\x80\x88' $'\xe2\x80\x89'
  $'\xe2\x80\x8a' $'\xe2\x80\xa8' $'\xe2\x80\xa9' $'\xe2\x80\xaf' $'\xe2\x81\x9f' $'\xe3\x80\x80')
for r in run runc; do
  for gate in "$foreman" "$uitaste"; do
    g="$(basename "$gate" .sh) $r"; run=$r
    if [[ "$gate" == "$foreman" ]]; then target="src/evil.ts"; else target="docs/lane-brief.md"; fi
    for pre in " ${cr}" " ${tab}${cr}" "${tab}${cr}" "${cr} "; do
      $run "$gate" "$main" "$(patch "$(P "*** Add File: docs/agents/ok.md${nl}+x${nl}${pre}*** Add File: ${target}${nl}+boom")")"
      deny "$g CR lookalike $(printf '%s' "$pre" | od -An -tx1 | tr -d ' ')"
    done
    for c in "${ws_table[@]}"; do
      cx="$(printf '%s' "$c" | od -An -tx1 | tr -d ' ')"
      for pre in " $c" "$c " "$c$c"; do
        $run "$gate" "$main" "$(patch "$(P "*** Add File: docs/agents/ok.md${nl}+x${nl}${pre}*** Add File: ${target}${nl}+boom")")"
        deny "$g whitespace $cx lookalike ($(printf '%s' "$pre" | od -An -tx1 | tr -d ' '))"
      done
    done
  done
done

# C0 control characters (other than tab, CR, LF) are denied anywhere in a patch
for c in 01 08 0b 0c 1c 1d 1e 1f; do
  ch="$(printf '%b' "\\x$c")"
  run "$foreman" "$main" "$(patch "$(P "*** Add File: scripts/a.sh${nl}+a${ch}b")")"; deny_reason "foreman C0 0x$c in body" "control character"
  run "$uitaste" "$main" "$(patch "$(P "*** Add File: docs/a${ch}lane-brief.md${nl}+x")")"; deny_reason "ui C0 0x$c in header" "control character"
done
run "$foreman" "$main" "$(patch "$(P "*** Add File: scripts/a.sh${nl}+a${tab}b")")"; allow "foreman tab in body allowed"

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
# nocasematch is on only for the lane-brief loop: Lane-Brief.md is caught, and the shell state the
# gate leaves behind (seen by an EXIT trap in the same shell) is case-sensitive again
nc_run() { OUT="$(cd "$main" && printf '%s' "$1" | bash -c 'trap "shopt -q nocasematch && echo NOCASEMATCH-STILL-ON" EXIT; source "$1"' _ "$uitaste" 2>&1)"; RC=$?; }
rm -f "$sent"
nc_run "$(obj file_path "docs/Lane-Brief.md")"
if [[ "$(printf '%s' "$OUT" | grep -v NOCASEMATCH)" == *"$UD"* && "$OUT" != *NOCASEMATCH-STILL-ON* ]]; then ok; else bad "ui nocasematch: mixed case caught, reset after loop"; fi
nc_run "$(obj file_path "docs/readme.md")"
if [[ -z "$OUT" ]]; then ok; else bad "ui nocasematch reset on the early-exit path"; fi

echo "passed=$pass failed=$fail"
[[ $fail -eq 0 ]]
