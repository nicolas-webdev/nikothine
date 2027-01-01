#!/bin/sh
# Packages nikothine and publishes it as a GitHub release.
#
#   scripts/publish.sh <version> [--dry-run] [--assets DIR] [--extra FILE]...
#
# --dry-run      run every check and show the notes, without building or publishing
# --assets DIR   publish files that scripts/package.sh already made
# --extra FILE   attach one more file, such as a video
set -eu
umask 022
cd "$(dirname "$0")/.."

fail() { echo "publish: $*" >&2; exit 1; }
usage() { echo "Usage: scripts/publish.sh <version> [--dry-run] [--assets DIR] [--extra FILE]..." >&2; exit 2; }

version=
dry=no
dir=
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM
: > "$work/extra"
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) dry=yes ;;
    --assets) [ $# -ge 2 ] || usage; dir=$2; shift ;;
    --extra)
      [ $# -ge 2 ] || usage
      [ -f "$2" ] || fail "$2 does not exist."
      printf '%s/%s\n' "$(cd "$(dirname "$2")" && pwd)" "$(basename "$2")" >> "$work/extra"
      shift ;;
    -*) usage ;;
    *) [ -z "$version" ] || usage; version=${1#v} ;;
  esac
  shift
done
[ -n "$version" ] || usage
printf '%s\n' "$version" | grep -Eq '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$' ||
  fail "'$version' is not a version like 1.0.0."
tag="v$version"

field() { sed -n "/^\[workspace.package\]/,/^\[/s/^$1 = \"\(.*\)\"\$/\1/p" Cargo.toml; }
current=$(field version)
[ "$current" = "$version" ] || fail "Cargo.toml says $current, not $version. Run scripts/release.sh $version first."
lower() { printf '%s' "$1" | tr '[:upper:]' '[:lower:]'; }
declared=$(field repository)
declared=${declared%/}
declared=${declared%.git}
repository=$declared
# In GitHub Actions a fork releases under its own name.
if [ "${GITHUB_ACTIONS:-}" = true ] && [ -n "${GITHUB_REPOSITORY:-}" ]; then
  repository=https://github.com/$GITHUB_REPOSITORY
fi
slug=${repository#https://github.com/}
[ -n "$slug" ] && [ "$slug" != "$repository" ] || fail "Cargo.toml names no GitHub repository."
origin=$(git config --get remote.origin.url || :)
case "$origin" in
  *github.com[:/]*)
    from=${origin#*github.com?}
    from=${from%/}
    from=${from%.git}
    [ "$(lower "$from")" = "$(lower "$slug")" ] ||
      fail "origin is $from but Cargo.toml names $slug. Set repository and homepage in Cargo.toml. See docs/releasing.md." ;;
esac
site=$(field homepage)
site=${site%/}
if [ -z "$site" ] || [ "$(lower "$repository")" != "$(lower "$declared")" ]; then
  host=$(lower "${slug%%/*}").github.io
  site=https://$host
  [ "$(lower "${slug#*/}")" = "$host" ] || site=$site/${slug#*/}
fi

changes=$(git status --porcelain --untracked-files=normal)
[ -z "$changes" ] || fail "the working tree has changes:
$changes"
commit=$(git rev-parse --verify HEAD)
tagged=$(git rev-parse -q --verify "refs/tags/$tag^{commit}") || fail "tag $tag does not exist. Run: git tag -a $tag -m \"nikothine $version\""
[ "$tagged" = "$commit" ] || fail "HEAD is not the commit tagged $tag. Run: git switch main"

# CI checks out the tag itself, so there the commit only has to be on main.
if [ "${GITHUB_ACTIONS:-}" = true ]; then
  git merge-base --is-ancestor "$commit" origin/main 2>/dev/null || fail "$tag is not on origin/main."
else
  branch=$(git symbolic-ref -q --short HEAD || :)
  [ "$branch" = main ] || fail "switch to main first (now on ${branch:-a detached HEAD})."
fi

awk -v h="## [$version]" '
  /^## / { if (inside) exit; inside = (index($0, h) == 1); next }
  inside && /^\[[^]]+\]: / { next }
  inside { print }' CHANGELOG.md | sed '/./,$!d' > "$work/body"
grep -q '[^[:space:]]' "$work/body" || fail "CHANGELOG.md has no notes under '## [$version]'."
{
  # Pin translated notes to this tag so older releases still open the right file.
  for translation in CHANGELOG.*.md; do
    [ -f "$translation" ] || continue
    title=$(sed -n '1s/^# //p' "$translation")
    printf '[%s](%s/blob/%s/%s)\n\n' "$title" "$repository" "$tag" "$translation"
  done
  cat "$work/body"
  cat <<EOF

## Install

\`\`\`sh
curl -fsSL $repository/releases/latest/download/install.sh | sh
\`\`\`

Or download \`nikothine-macos-arm64.dmg\` (Apple silicon) or \`nikothine-macos-x64.dmg\` (Intel) below. Installed copies offer this update in Settings, or run \`nikothine update\`.
[Install guide]($site/docs/getting-started) · [How updates work]($site/docs/updates)
EOF
} > "$work/notes.md"

assets="nikothine-macos-arm64.dmg nikothine-macos-arm64.app.tar.gz nikothine-cli-macos-arm64.tar.gz nikothine-macos-x64.dmg nikothine-macos-x64.app.tar.gz nikothine-cli-macos-x64.tar.gz nikothine-cli-linux-arm64.tar.gz nikothine-cli-linux-x64.tar.gz install.sh THIRD_PARTY_LICENSES.txt SHA256SUMS release.json release.json.sig"

remote=$(git ls-remote origin "refs/tags/$tag" "refs/tags/$tag^{}") || fail "could not reach origin."
pushed=$(printf '%s\n' "$remote" | awk 'END { print $1 }')
printf '%s\n' "$remote" | grep -q '\^{}$' && pushed=$(printf '%s\n' "$remote" | awk '/\^\{\}$/ { print $1 }')
[ "$pushed" = "$commit" ] || fail "origin does not have $tag at this commit. Run: git push origin $tag"

command -v gh >/dev/null 2>&1 || fail "the GitHub CLI (gh) is not installed."
if gh release view "$tag" --repo "$slug" >/dev/null 2>&1; then
  fail "release $tag already exists on $slug."
fi

verify() {
  for name in $assets; do [ -s "$dir/$name" ] || fail "$dir/$name is missing."; done
  (cd "$dir" && shasum -a 256 -c SHA256SUMS >/dev/null) || fail "the files in $dir do not match SHA256SUMS."
  grep -q "\"version\": \"$version\"" "$dir/release.json" || fail "$dir/release.json is not for $version."
  grep -q "\"commit\": \"$commit\"" "$dir/release.json" || fail "$dir/release.json was built from another commit."
  grep -qF "\"notes_url\": \"$repository/releases/tag/$tag\"" "$dir/release.json" ||
    fail "$dir/release.json was made for another repository than $repository."
  env -u NIKOTHINE_SIGNING_KEY cargo run --locked -q -p nikothine-core --example release -- verify "$dir"
}

if [ -n "$dir" ]; then
  verify
fi

if [ "$dry" = yes ]; then
  echo "Dry run. Nothing was built or published."
  echo
  echo "Would create release $tag on $slug from $commit with:"
  for name in $assets; do echo "  $name"; done
  while IFS= read -r extra; do echo "  $extra"; done < "$work/extra"
  echo
  echo "Release notes:"
  echo
  cat "$work/notes.md"
  exit 0
fi

if [ -z "$dir" ]; then
  dir=${CARGO_TARGET_DIR:-$PWD/target}/dist
  scripts/package.sh --out "$dir"
  verify
fi

set --
for name in $assets; do set -- "$@" "$dir/$name"; done
while IFS= read -r extra; do set -- "$@" "$extra"; done < "$work/extra"

# Upload into a draft, so nobody sees a release with missing files.
gh release create "$tag" "$@" --repo "$slug" --verify-tag --draft \
  --title "nikothine $version" --notes-file "$work/notes.md" ||
  fail "creating the release failed. Remove a leftover draft with: gh release delete $tag --repo $slug"
gh release edit "$tag" --repo "$slug" --draft=false --latest ||
  fail "the draft $tag is uploaded but not published. Publish it on GitHub."
echo "Published $repository/releases/tag/$tag"
