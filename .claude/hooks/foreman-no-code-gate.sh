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
bash_protected() {
  local t="${1//[\"\']/}" rel top
  case "$t" in '' | /dev/* | '&'*) return 1 ;; esac
  # shellcheck disable=SC2088,SC2016 # matching the literal text the command contains
  case "$t" in '~/'*) t="$HOME/${t#\~/}" ;; '$HOME/'*) t="$HOME/${t#\$HOME/}" ;; '${HOME}/'*) t="$HOME/${t#\$\{HOME\}/}" ;; esac
  resolve "$t" || return 0
  [[ "$R" == "$root"/* ]] || return 1 # outside the repo is out of scope for Bash
  allowed "$R" && return 1
  rel="${R#"$root"/}"
  case "$rel" in .worktrees/* | .claude/*) return 0 ;; esac
  # shortcut: only existing top-level entries count as product code, so sed scripts and plain words
  # aren't taken for paths; a brand-new top-level file slips through. Upgrade: a real shell parser.
  top="$root/${rel%%/*}"
  [[ -e "$top" || -L "$top" ]]
}

bash_deny() {
  tool_paths_deny "FOREMAN GATE: this Bash command writes to $1 (product code, hooks, settings or .worktrees/). The foreman does not write code: open a lane with scripts/lane start <issue> <slug>."
  exit 0
}

# shortcut: a pattern scan, not a shell parser. It splits on ; & | and newlines and reads redirect
# targets and the operands of common write commands. Quoting, $(...), variables, eval and
# interpreters (python -c, node -e) are not followed. It stops honest mistakes, not a determined
# attacker. Upgrade: a real shell parser if that threat model changes.
bash_gate() {
  local cmd="$1" seg rest t name base i in_place sub
  local re='>+\|?[[:space:]]*([^[:space:]<>]*)(.*)'
  local -a segs words
  [[ -n "$cmd" ]] || return 0
  cmd="${cmd//&>/ >}"
  cmd="${cmd//$'\n'/;}"
  IFS=$'\x1f' read -ra segs <<<"${cmd//[;&|]/$'\x1f'}"
  for seg in "${segs[@]}"; do
    rest="$seg"
    while [[ "$rest" =~ $re ]]; do
      t="${BASH_REMATCH[1]}"; rest="${BASH_REMATCH[2]}"
      bash_protected "$t" && bash_deny "$t"
    done
    read -ra words <<<"$seg" || true
    i=0
    while [[ $i -lt ${#words[@]} && "${words[$i]}" =~ ^([A-Za-z_][A-Za-z0-9_]*=.*|sudo|env|command|exec|nohup|time)$ ]]; do i=$((i + 1)); done
    [[ $i -lt ${#words[@]} ]] || continue
    name="${words[$i]//[\"\']/}"; base="${name##*/}"
    case "$base" in
      cd)
        [[ -n "${words[$((i + 1))]:-}" ]] && resolve "${words[$((i + 1))]//[\"\']/}" && cwd="$R" ;;
      git)
        # the subcommand is the first word that isn't an option or the value of -C / -c
        sub=""; i=$((i + 1))
        while [[ $i -lt ${#words[@]} ]]; do
          case "${words[$i]}" in -C | -c) i=$((i + 2)) ;; -*) i=$((i + 1)) ;; *) sub="${words[$i]}"; break ;; esac
        done
        [[ "$sub" == apply ]] && bash_deny "the working tree (git apply)" ;;
      tee | cp | mv | rm | ln | install | truncate | touch | mkdir | rmdir | chmod | chown | rsync | patch | unlink | sed | perl | dd)
        in_place=1
        if [[ "$base" == sed || "$base" == perl ]]; then
          in_place=0
          for t in "${words[@]:$((i + 1))}"; do [[ "$t" =~ ^(-[a-zA-Z]*i|--in-place) ]] && in_place=1; done
        fi
        [[ $in_place -eq 1 ]] || continue
        for t in "${words[@]:$((i + 1))}"; do
          if [[ "$base" == dd ]]; then [[ "$t" == of=* ]] || continue; t="${t#of=}"; fi
          [[ "$t" == -* ]] && continue
          bash_protected "$t" && bash_deny "$t"
        done ;;
    esac
  done
  return 0
}

if [[ "$(jq -r '.tool_name // empty' <<<"$input" 2>/dev/null || true)" == Bash ]]; then
  bash_gate "$(jq -r '.tool_input.command // empty' <<<"$input")"
  exit 0
fi

tool_paths_gate "$input" "FOREMAN GATE" deny

# Every target path must be allowed; one forbidden path denies the whole edit.
for file_path in "${TOOL_PATHS[@]}"; do
  resolve "$file_path" && allowed "$R" && continue
  tool_paths_deny "FOREMAN GATE: You are running in the main checkout (foreman role). Editing implementation files is not allowed. Use scripts/lane start <issue> <slug> to open a lane, then let the lane agent do the work. Allowed edits: docs/agents/, docs/ai/, docs/adr/, scripts/, .claude/ (except hooks/ and settings*.json), reference/, .github/, AGENTS.md, root *.md files, .worktrees/*/.review-results/, and ~/.claude/projects/*/memory/."
  exit 0
done
exit 0
