#!/bin/sh
# Live acceptance test of GitHub sync between two temporary homes.
#
#   scripts/live/github.sh [cli]
#
# Uses the signed-in `gh`. A guard named `gh` comes first on PATH and sends
# every request for nikothine-settings to a new private repository,
# nikothine-livetest-<random>. It refuses all other repositories.
# Afterwards that repository is deleted, or archived when gh may not delete it.
set -eu
umask 077

here=$(cd "$(dirname "$0")" && pwd)
case "${1:-}" in
  -h | --help)
    sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'
    exit 0
    ;;
esac
command -v python3 >/dev/null 2>&1 || { echo "python3 is needed." >&2; exit 2; }
command -v gh >/dev/null 2>&1 || { echo "The GitHub command gh is not installed." >&2; exit 2; }
unset GH_DEBUG DEBUG GH_REPO
exec python3 -B "$here/github_sync.py" "$@"
