#!/bin/sh
# Runs every check that a change to nikothine must pass.
set -eu
umask 022
cd "$(dirname "$0")/.."

step() {
  echo "==> $*"
  "$@"
}

step cargo fmt --all --check
step cargo clippy --workspace --all-targets -- -D warnings
step cargo test --workspace --locked
step pnpm install --frozen-lockfile
step pnpm --dir apps/desktop check
step pnpm --dir apps/desktop test
step pnpm --dir apps/gateway check
step pnpm --dir apps/gateway test
step pnpm --dir apps/gateway build
step pnpm --dir apps/site check
step pnpm --dir apps/site test
step pnpm --dir apps/site build
step node scripts/check-docs.mjs
echo "All checks passed."
