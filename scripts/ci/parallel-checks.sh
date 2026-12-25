#!/usr/bin/env bash
# Runs CI checks side by side and fails if any of them failed (#1252).
# Usage: bash scripts/ci/parallel-checks.sh <name> '<command>' [<name> '<command>' ...]
# Every check runs to the end. Each log is printed in its own group, then the failed names.
set -uo pipefail

if [ "$#" -eq 0 ] || [ $(($# % 2)) -ne 0 ]; then
  echo "usage: $0 <name> '<command>' [<name> '<command>' ...]" >&2
  exit 2
fi

logs="$(mktemp -d)"
names=()
pids=()
while [ "$#" -gt 0 ]; do
  names+=("$1")
  bash -c "$2" > "$logs/${#names[@]}.log" 2>&1 &
  pids+=("$!")
  shift 2
done

failed=()
for i in "${!names[@]}"; do
  status=0
  wait "${pids[$i]}" || status=$?
  echo "::group::${names[$i]} (exit $status)"
  cat "$logs/$((i + 1)).log"
  echo "::endgroup::"
  [ "$status" -eq 0 ] || failed+=("${names[$i]}")
done

if [ "${#failed[@]}" -gt 0 ]; then
  echo "::error::Failed checks: ${failed[*]}"
  exit 1
fi
