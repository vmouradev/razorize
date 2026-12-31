#!/usr/bin/env bash
set -euo pipefail

MODE="full"
if [ "${1:-}" = "--fast" ]; then
  MODE="fast"
elif [ "${1:-}" = "--full" ] || [ -z "${1:-}" ]; then
  MODE="full"
else
  echo "Usage: ./scripts/verify.sh [--fast|--full]" >&2
  exit 2
fi

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

run_step() {
  local name="$1"
  shift
  local log
  log="$(mktemp)"
  if ! "$@" >"$log" 2>&1; then
    echo "[verify:$MODE] FAILED at '$name':" >&2
    cat "$log" >&2
    rm -f "$log"
    exit 1
  fi
  rm -f "$log"
}

if [ "$MODE" = "full" ]; then
  run_step "dotnet format" dotnet format Transpiler.sln --verify-no-changes --verbosity minimal
fi

run_step "dotnet build (Release + WarningsAsErrors)" dotnet build Transpiler.sln -c Release --nologo --verbosity quiet
run_step "dotnet test (Behavior + Architecture)" dotnet test Transpiler.sln -c Release --no-build --nologo --verbosity minimal

if [ -f "$REPO_ROOT/src/Transpiler.Tsx/package.json" ]; then
  if [ ! -d "$REPO_ROOT/src/Transpiler.Tsx/node_modules" ]; then
    run_step "Transpiler.Tsx npm ci" npm --prefix "$REPO_ROOT/src/Transpiler.Tsx" ci --ignore-scripts
  fi
  run_step "Transpiler.Tsx tests" npm --prefix "$REPO_ROOT/src/Transpiler.Tsx" test
  if [ "$MODE" = "full" ]; then
    run_step "Transpiler.Tsx integration tests" npm --prefix "$REPO_ROOT/src/Transpiler.Tsx" run test:integration
  fi
fi

run_step "diff-guard (No comments / Anti-tamper)" node "$REPO_ROOT/scripts/guards/diff-guard.mjs"

echo "[verify:$MODE] OK"
