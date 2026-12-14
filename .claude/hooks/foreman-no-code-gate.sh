#!/usr/bin/env bash
# PreToolUse gate (Write|Edit|MultiEdit|NotebookEdit|Bash): block the foreman from writing
# implementation files. The foreman runs in the main checkout; lanes run in
# .worktrees/<issue>-<slug>/ and are never blocked.
# Fails closed: any error exits 2, which Claude Code treats as a block and shows stderr.
set -euo pipefail

fail_closed() { echo "FOREMAN GATE: $1 Denying until the hook is fixed." >&2; exit 2; }
# shellcheck disable=SC2154 # code is assigned inside the trap string
trap 'code=$?; [[ $code -eq 0 || $code -eq 2 ]] || fail_closed "hook failed (exit $code)."' EXIT

# The hook's cwd follows `cd`, so a foreman shell that cd'd into .worktrees/ would pass as a lane;
# CLAUDE_PROJECT_DIR is where the session started.
root="$(git -C "${CLAUDE_PROJECT_DIR:-$PWD}" rev-parse --show-toplevel 2>/dev/null)" \
  || fail_closed "not inside a git repository, so the session role is unknown."

# If we're inside a worktree, this is a lane — allow everything.
[[ "$root" == */.worktrees/* ]] && exit 0

command -v jq >/dev/null 2>&1 || fail_closed "jq is not installed."
lib="$(dirname "${BASH_SOURCE[0]}")/lib/tool-paths.sh"
[[ -f "$lib" ]] || fail_closed "missing $lib."
# shellcheck source-path=SCRIPTDIR source=lib/tool-paths.sh
source "$lib"

input="$(cat)"
cwd="$(jq -r '.cwd // empty' <<<"$input" 2>/dev/null)" || cwd=""
[[ -n "$cwd" ]] || cwd="$PWD"
home="$(cd -P "$HOME" 2>/dev/null && pwd -P)" || home="$HOME"

# Resolve $1 (relative to $cwd) into R as a physical absolute path. Symlinks are followed, so a
# link in scripts/ that points into src/ is judged by its target. Returns 1 if it can't resolve.
R=""
resolve() {
  local p="$1" rest="" t hops=0 here="$PWD"
  [[ "$p" == /* ]] || p="$cwd/$p"
  while [[ -L "$p" ]]; do
    hops=$((hops + 1)); [[ $hops -le 40 ]] || return 1
    t="$(readlink "$p")" || return 1
    [[ "$t" == /* ]] || t="${p%/*}/$t"
    p="$t"
  done
  while [[ ! -d "$p" ]]; do # walk up to the deepest existing directory
    [[ -L "$p" ]] && return 1 # dangling symlinked directory
    rest="/${p##*/}$rest"; p="${p%/*}"; [[ -n "$p" ]] || p=/
  done
  cd -P "$p" 2>/dev/null || return 1
  R="${PWD%/}$rest"
  cd "$here"
  # ".." or "." left in the part that doesn't exist yet can't be judged
  case "$R/" in */../* | */./*) return 1 ;; esac
}

# True if the foreman may write the resolved path $1.
allowed() {
  local rel r
  if [[ "$1" == "$root"/* ]]; then
    rel="${1#"$root"/}"
    case "$rel" in
      .claude/hooks/* | .claude/settings*.json) return 1 ;;
      # foreman.md stage 5: reviewer subagents write findings into the lane worktree
      .worktrees/*) r="${rel#.worktrees/*/}"; [[ "$r" == .review-results/* ]]; return ;;
      AGENTS.md | docs/agents/* | docs/ai/* | docs/adr/* | scripts/* | .claude/* | reference/* | .github/*) return 0 ;;
      */*) return 1 ;;
      *.md) return 0 ;; # root-level markdown only (README etc.)
    esac
    return 1
  fi
  # Outside the repo, only TRAP memory files: ~/.claude/projects/<project>/memory/...
  r="${1#"$home"/.claude/projects/}"
  [[ "$r" != "$1" && "$r" =~ ^[^/]+/memory/[^/] ]]
}

# True if the Bash write target $1 lands on product code, hooks, settings or .worktrees/.
checks=0
bash_protected() {
  local t
  checks=$((checks + 1)); [[ $checks -le 2000 ]] || bash_too_big "has too many paths to check (over 2000)"
  t="$(unquote_home "$1")"
  case "$t" in '' | /dev/* | '&'*) return 1 ;; esac
  if [[ "$t" != /* ]]; then
    [[ $cwd_known -eq 1 ]] || return 0 # relative after a cd we couldn't follow
    # after a cd into a directory that doesn't exist yet, the cd may fail and leave the old cwd
    [[ -n "$cwd_alt" ]] && path_protected "$cwd_alt/$t" && return 0
    t="$cwd/$t"
  fi
  path_protected "$t"
}

# Strip quotes from word $1 and expand a leading ~/, $HOME/ or ${HOME}/.
unquote_home() {
  local t="${1//[\"\']/}"
  # shellcheck disable=SC2088,SC2016 # matching the literal text the command contains
  case "$t" in '~' | '~/'*) t="$HOME${t#\~}" ;; '$HOME' | '$HOME/'*) t="$HOME${t#\$HOME}" ;; '${HOME}' | '${HOME}/'*) t="$HOME${t#\$\{HOME\}}" ;; esac
  printf '%s' "$t"
}

# True if absolute path $1 is product code, hooks, settings, .worktrees/ or the repo root itself.
path_protected() {
  local rel top
  resolve "$1" || return 0
  [[ "$R" == "$root" ]] && return 0 # git checkout -- . / git restore .
  [[ "$R" == "$root"/* ]] || return 1 # outside the repo is out of scope for Bash
  allowed "$R" && return 1
  rel="${R#"$root"/}"
  case "$rel" in .worktrees/* | .claude/*) return 0 ;; esac
  # shortcut: only existing top-level entries count as product code, so sed scripts and plain words
  # aren't taken for paths; a brand-new top-level file slips through. Upgrade: a real shell parser.
  top="$root/${rel%%/*}"
  [[ -e "$top" || -L "$top" ]]
}

bash_too_big() { tool_paths_deny "FOREMAN GATE: Bash command $1; split it."; exit 0; }

bash_deny() {
  tool_paths_deny "FOREMAN GATE: this Bash command writes to $1 (product code, hooks, settings or .worktrees/). The foreman does not write code: open a lane with scripts/lane start <issue> <slug>."
  exit 0
}

# Split a command into one simple command per line, in one linear awk pass (bash 3.2 ${x//} is
# quadratic and a timeout counts as allow). Splits on ; & | ( ) and newlines outside quotes and
# comments, starts each redirect on its own line (>| and &> included), blanks operators inside
# quotes (so --body '-> src/x' is just text) and drops heredoc bodies (TRAP notes quote commands).
# A line holding only \001 starts the fallback rescan (see END).
bash_segments() {
  printf '%s\n' "$1" | LC_ALL=C awk -v sq="'" '
    BEGIN { q = ""; hd = "" }
    {
      line = $0; raw[NR] = line
      if (hd != "") { t = line; if (hdtab) sub(/^\t+/, "", t); if (t == hd) hd = ""; next }
      n = length(line); hs = 0; prev = ""
      for (i = 1; i <= n; i++) {
        c = substr(line, i, 1)
        if (q != "") {
          if (c == "\\" && (q == "\"" || ansi)) { printf "%s", c; i++; c = substr(line, i, 1); if (c ~ /[;&|<>()]/) c = " " }
          else if (c == q) { q = ""; ansi = 0 }
          else if (c ~ /[;&|<>()]/) c = " "
        } else if (c == "\\") { printf "%s", c; i++; c = substr(line, i, 1) }
        else if (c == "#" && (prev == "" || prev ~ /[ \t\n]/)) break # comment to end of line
        else if (c == sq && prev == "$") { q = c; ansi = 1 } # ANSI-C quote: backslash escapes the quote char
        else if (c == sq || c == "\"") q = c
        else if (substr(line, i, 3) == "<<<") { printf "<<"; i += 2; c = "<" }
        else if (substr(line, i, 2) == "<<") { hs = i; printf "<"; i++ }
        else if (c == "&" && substr(line, i + 1, 1) == ">") c = " "
        else if (c == "|" && prev == ">") c = " "
        else if (c == ">" && prev != ">") printf "\n" # each redirect on its own short line
        else if (c ~ /[;&|()]/) c = "\n"
        printf "%s", c; prev = c
      }
      printf (q == "" ? "\n" : " ")
      if (hs) {
        r = substr(line, hs + 2); hdtab = (substr(r, 1, 1) == "-"); if (hdtab) r = substr(r, 2)
        sub(/^[ \t]*/, "", r)
        if (match(r, /^[^ \t;&|<>()]+/)) { hd = substr(r, RSTART, RLENGTH); gsub("[" sq "\"\\\\]", "", hd) }
      }
    }
    # An open quote or unterminated heredoc at the end means this pass misread the command (a lone
    # apostrophe, $((a << b))), so it may have hidden real commands: rescan every line ignoring
    # quotes and heredocs. Fails safe: more denies, never fewer.
    END {
      if (q == "" && hd == "") exit
      print "\001"
      for (k = 1; k <= NR; k++) {
        l = raw[k]; gsub(/&>/, " >", l); gsub(/>\|/, ">", l); gsub(/[;&|()]/, "\n", l); gsub(/>+/, "\n&", l)
        print l
      }
    }'
}

# shortcut: a pattern scan, not a shell parser. It reads redirect targets and the operands of
# common write commands. Variables, eval, quoted bash -c strings and interpreters (python -c,
# node -e) are not followed. It stops honest mistakes, not a determined attacker. Upgrade: a real
# shell parser if that threat model changes.
cwd_known=1 cwd_alt=""
bash_gate() {
  local cmd="$1" seg t name base i j in_place sub roots hit n=0 cwd0="$cwd"
  local re='^>+[[:space:]]*([^[:space:]<>]*)'
  local -a words
  [[ ${#cmd} -le 65536 ]] || bash_too_big "is too large to check (over 64 KB)"
  shopt -s nocasematch # APFS is case-insensitive: .claude/HOOKS is .claude/hooks
  while IFS= read -r seg; do
    n=$((n + 1)); [[ $n -le 2000 ]] || bash_too_big "has too many commands to check (over 2000)"
    if [[ "$seg" == $'\001' ]]; then cwd="$cwd0" cwd_known=1 cwd_alt=""; continue; fi
    if [[ "$seg" =~ $re ]]; then
      bash_protected "${BASH_REMATCH[1]}" && bash_deny "${BASH_REMATCH[1]}"
      continue
    fi
    read -ra words <<<"$seg" || true
    i=0
    while [[ $i -lt ${#words[@]} && "${words[$i]}" =~ ^([A-Za-z_][A-Za-z0-9_]*=.*|sudo|env|command|exec|nohup|time|then|do|else|if|while|until|!|\{)$ ]]; do i=$((i + 1)); done
    [[ $i -lt ${#words[@]} ]] || continue
    name="${words[$i]//[\"\']/}"; base="${name##*/}"
    if [[ "$base" == xargs ]]; then # xargs <write command>: the targets come from stdin
      for t in "${words[@]:$((i + 1))}"; do
        [[ "$t" == -* ]] && continue
        is_write_cmd "${t##*/}" && bash_deny "the files piped into xargs ${t##*/}"
        break
      done
      continue
    fi
    case "$base" in
      cd | pushd)
        t="$(unquote_home "${words[$((i + 1))]:-}")"
        if [[ -z "$t" || "$t" == -* ]] || { [[ "$t" != /* && $cwd_known -eq 0 ]]; } || ! resolve "$t"; then
          cwd_known=0 # cd, cd -, or relative to an unknown cwd
        elif [[ -d "$R" ]]; then
          cwd="$R" cwd_known=1 cwd_alt=""
        else # not there yet (mkdir -p d && cd d), or a typo the shell will reject: check both cwds
          [[ -n "$cwd_alt" ]] || cwd_alt="$cwd"
          cwd="$R" cwd_known=1
        fi ;;
      popd) cwd_known=0 ;;
      git)
        # the subcommand is the first word that isn't an option or the value of -C / -c
        sub=""; j=$((i + 1))
        while [[ $j -lt ${#words[@]} ]]; do
          case "${words[$j]}" in -C | -c) j=$((j + 2)) ;; -*) j=$((j + 1)) ;; *) sub="${words[$j]}"; break ;; esac
        done
        case "$sub" in
          apply) [[ " ${words[*]} " =~ \ --(check|stat|numstat|summary)\  ]] || bash_deny "the working tree (git apply)" ;;
          checkout | restore)
            hit=0; [[ "$sub" == restore ]] && hit=1
            for t in "${words[@]:$((j + 1))}"; do
              [[ "$t" == -- ]] && { hit=1; continue; }
              [[ $hit -eq 1 && "$t" != -* ]] && bash_protected "$t" && bash_deny "$t"
            done ;;
        esac ;;
      patch) [[ " ${words[*]} " == *" --dry-run "* ]] || bash_deny "the working tree (patch)" ;;
      find)
        roots=() hit=0
        for ((j = i + 1; j < ${#words[@]}; j++)); do
          t="${words[$j]}"
          case "$t" in -delete) hit=1 ;; -exec | -execdir | -ok | -okdir) is_write_cmd "${words[$((j + 1))]:-}" && hit=1 ;; esac
          [[ ${#roots[@]} -eq $((j - i - 1)) && "$t" != [-\(\!]* ]] && roots+=("$t")
        done
        if [[ $hit -eq 1 ]]; then for t in ${roots[@]+"${roots[@]}"}; do bash_protected "$t" && bash_deny "$t"; done; fi ;;
      curl | wget)
        for ((j = i + 1; j < ${#words[@]}; j++)); do
          t="${words[$j]}"
          if [[ ("$base" == curl && ("$t" =~ ^-[a-z]*o$ || "$t" == --output)) || ("$base" == wget && "$t" == --output-document) ]] \
            || [[ "$base" == wget && "$t" =~ ^-[a-z]*O$ ]]; then
            bash_protected "${words[$((j + 1))]:-}" && bash_deny "${words[$((j + 1))]}"
          fi
          case "$t" in --output=* | --output-document=*) bash_protected "${t#*=}" && bash_deny "${t#*=}" ;; esac
        done ;;
      *)
        is_write_cmd "$base" || continue
        in_place=1
        if [[ "$base" == sed || "$base" == perl ]]; then
          in_place=0
          for t in "${words[@]:$((i + 1))}"; do [[ "$t" =~ ^(-[a-z]*i|--in-place) ]] && in_place=1; done
        fi
        [[ $in_place -eq 1 ]] || continue
        for t in "${words[@]:$((i + 1))}"; do
          if [[ "$base" == dd ]]; then [[ "$t" == of=* ]] || continue; t="${t#of=}"; fi
          [[ "$t" == -* ]] && continue
          bash_protected "$t" && bash_deny "$t"
        done ;;
    esac
  done < <(bash_segments "$cmd")
  return 0
}

is_write_cmd() {
  case "$1" in tee | cp | mv | rm | ln | install | truncate | touch | mkdir | rmdir | chmod | chown | rsync | unlink | sed | perl | dd) return 0 ;; esac
  return 1
}

if [[ "$(jq -r '.tool_name // empty' <<<"$input" 2>/dev/null || true)" == Bash ]]; then
  bash_gate "$(jq -r '.tool_input.command // empty' <<<"$input")"
  exit 0
fi

tool_paths_gate "$input" "FOREMAN GATE" deny
shopt -s nocasematch # after the decoder: APFS is case-insensitive, so .claude/HOOKS is .claude/hooks

# Every target path must be allowed; one forbidden path denies the whole edit.
for file_path in "${TOOL_PATHS[@]}"; do
  resolve "$file_path" && allowed "$R" && continue
  tool_paths_deny "FOREMAN GATE: You are running in the main checkout (foreman role). Editing implementation files is not allowed. Use scripts/lane start <issue> <slug> to open a lane, then let the lane agent do the work. Allowed edits: docs/agents/, docs/ai/, docs/adr/, scripts/, .claude/ (except hooks/ and settings*.json), reference/, .github/, AGENTS.md, root *.md files, .worktrees/*/.review-results/, and ~/.claude/projects/*/memory/."
  exit 0
done
exit 0
