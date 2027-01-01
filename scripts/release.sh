#!/bin/sh
# Prepares a release: sets the version everywhere, dates the changelog and runs
# all checks. It never commits, tags or pushes. See docs/releasing.md.
#
#   scripts/release.sh <major.minor.patch>
set -eu
umask 022
cd "$(dirname "$0")/.."

fail() { echo "release: $*" >&2; exit 1; }

[ $# -eq 1 ] || { echo "Usage: scripts/release.sh <major.minor.patch>" >&2; exit 2; }
version=${1#v}
# The build stamp that installed copies read has room for three numbers only.
echo "$version" | grep -Eq '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$' ||
  fail "'$1' is not a version like 0.3.0. Pre-release suffixes are not supported."

cargo_toml=Cargo.toml
package=apps/desktop/package.json
gateway=apps/gateway/package.json
site=apps/site/package.json
tauri=apps/desktop/src-tauri/tauri.conf.json
# Each translation has its own heading for pending changes. Save and restore all
# changelogs together, including when the last check fails.
changelogs=CHANGELOG.md
for translation in CHANGELOG.*.md; do
  [ -f "$translation" ] || continue
  printf '%s\n' "$translation" | grep -Eq '^CHANGELOG\.[a-z]{2,3}(-[a-zA-Z0-9]+)*\.md$' ||
    fail "unexpected changelog name: $translation"
  changelogs="$changelogs $translation"
done

current=$(sed -n '/^\[workspace.package\]/,/^\[/s/^version = "\(.*\)"$/\1/p' "$cargo_toml")
[ -n "$current" ] || fail "no [workspace.package] version in $cargo_toml."

newer=$(echo "$current $version" | awk '{
  split($1, a, "."); split($2, b, ".")
  for (i = 1; i <= 3; i++) {
    if (b[i] + 0 > a[i] + 0) { print "yes"; exit }
    if (b[i] + 0 < a[i] + 0) { print "no"; exit }
  }
  print "same"
}')
[ "$newer" != no ] || fail "$version is older than $current."
if git rev-parse -q --verify "refs/tags/v$version" >/dev/null 2>&1; then
  fail "tag v$version already exists."
fi
[ -f CHANGELOG.md ] || fail "CHANGELOG.md is missing."

files="$cargo_toml Cargo.lock $package $gateway $changelogs"
has_tauri=no
if [ -f "$tauri" ] && grep -q '^  "version":' "$tauri"; then
  has_tauri=yes
  files="$files $tauri"
fi
has_site=no
if [ -f "$site" ]; then
  has_site=yes
  files="$files $site"
fi

# Other edits would be checked along with the release and end up in its commit.
# shellcheck disable=SC2086
others=$(git status --porcelain --untracked-files=normal | cut -c4- | grep -vxF "$(echo $files | tr ' ' '\n')" || :)
[ -z "$others" ] || fail "commit or set aside these changes first:
$others"

saved=$(mktemp -d)
restore=yes
# shellcheck disable=SC2086
tar -cf "$saved/files.tar" $files
finish() {
  if [ "$restore" = yes ]; then
    tar -xf "$saved/files.tar"
    echo "release: stopped. The version files are back as they were." >&2
  fi
  rm -rf "$saved"
}
trap finish EXIT
trap 'exit 1' HUP INT TERM

edit() { # edit <file> <awk program>
  awk -v v="$version" "$2" "$1" > "$saved/out"
  cat "$saved/out" > "$1"
}

edit "$cargo_toml" '/^\[/ { inside = ($0 == "[workspace.package]") }
  inside && /^version = "/ { $0 = "version = \"" v "\"" } { print }'
edit Cargo.lock 'ours && /^version = "/ { $0 = "version = \"" v "\"" }
  { ours = /^name = "nikothine-(cli|core|desktop)"$/; print }'
json='!done && /^  "version":/ { sub(/"version": *"[^"]*"/, "\"version\": \"" v "\""); done = 1 } { print }'
edit "$package" "$json"
edit "$gateway" "$json"
if [ "$has_tauri" = yes ]; then edit "$tauri" "$json"; fi
if [ "$has_site" = yes ]; then edit "$site" "$json"; fi

heading="## [$version]"
day=$(date -u +%Y-%m-%d)
for changelog in $changelogs; do
  if grep -qF "$heading" "$changelog"; then continue; fi
  # A single undated, non-numeric heading precedes the dated releases.
  pending=$(awk '/^## / { print; exit }' "$changelog")
  printf '%s\n' "$pending" | grep -Eq '^## \[[^0-9].*\]$' ||
    fail "missing unreleased section in $changelog."
  notes=$(awk -v h="$pending" '/^## / { inside = ($0 == h); next } inside && NF' "$changelog")
  [ -n "$notes" ] || fail "add notes under '$pending' in $changelog."
  awk -v v="$version" -v day="$day" -v h="$pending" '
    !done && $0 == h { print; print ""; print "## [" v "] - " day; done = 1; next }
    { print }' "$changelog" > "$saved/out"
  cat "$saved/out" > "$changelog"
done

scripts/check.sh
restore=no

cat <<EOF

nikothine $version is ready. Nothing was committed, tagged or pushed.

Review and commit:
  git diff
  git commit -am "Release $version"

Get that commit onto main, then tag it there:
  git switch main && git pull --ff-only
  git tag -a v$version -m "nikothine $version"
  git push origin v$version

Then publish the downloads, unless the release workflow does it:
  scripts/publish.sh $version --dry-run
  scripts/publish.sh $version

Downloaded copies update from the published release. Builds from source follow main.
See docs/releasing.md.
EOF
