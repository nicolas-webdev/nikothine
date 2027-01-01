#!/bin/sh
# Builds and signs every file of a nikothine release. Run it on an Apple silicon Mac,
# which also cross-compiles the build for Intel Macs.
#
#   scripts/package.sh [--out DIR]
#
# --out DIR  where the files go (default: <target>/dist)
#
# Signing key: NIKOTHINE_SIGNING_KEY (a path or the key itself), or else
# ~/.config/nikothine-release/signing.key.
#
# Optional Apple signing:
#   APPLE_SIGNING_IDENTITY   "Developer ID Application: Name (TEAMID)"
#   APPLE_KEYCHAIN           keychain that holds the identity
# and notarization with either
#   APPLE_API_KEY, APPLE_API_ISSUER, APPLE_API_KEY_PATH
#   APPLE_ID, APPLE_PASSWORD, APPLE_TEAM_ID
set -eu
umask 022

fail() { echo "package: $*" >&2; exit 1; }
step() { echo "==> $*"; }

out=
while [ $# -gt 0 ]; do
  case "$1" in
    --out) [ $# -ge 2 ] && [ -n "$2" ] || { echo "package: --out needs a folder." >&2; exit 2; }; out=$2; shift ;;
    --out=*) out=${1#--out=} ;;
    -h | --help) sed -n '2,17p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Usage: scripts/package.sh [--out DIR]" >&2; exit 2 ;;
  esac
  shift
done
case "$out" in '' | /*) ;; *) out="$PWD/$out" ;; esac

root=$(cd "$(dirname "$0")/.." && pwd -P)
cd "$root"

[ "$(uname -s)" = Darwin ] && [ "$(uname -m)" = arm64 ] ||
  fail "packaging needs a Mac with Apple silicon."

clean_tree() {
  changes=$(git status --porcelain --untracked-files=normal)
  [ -z "$changes" ] || fail "the working tree has changes. Commit them first:
$changes"
}
clean_tree

field() { sed -n "/^\[workspace.package\]/,/^\[/s/^$1 = \"\(.*\)\"\$/\1/p" Cargo.toml; }
version=$(field version)
repository=$(field repository)
[ -n "$version" ] || fail "no [workspace.package] version in Cargo.toml."
# In GitHub Actions a fork releases under its own name.
if [ "${GITHUB_ACTIONS:-}" = true ] && [ -n "${GITHUB_REPOSITORY:-}" ]; then
  repository=https://github.com/$GITHUB_REPOSITORY
fi
repository=${repository%/}
repository=${repository%.git}
case "$repository" in https://*) ;; *) fail "no https [workspace.package] repository in Cargo.toml." ;; esac
case "$repository" in *[!A-Za-z0-9._:/-]*) fail "the repository address $repository has unexpected characters." ;; esac
[ -s LICENSE ] || fail "LICENSE is missing."
[ -s THIRD_PARTY_NOTICES.md ] || fail "THIRD_PARTY_NOTICES.md is missing."
commit=$(git rev-parse --verify HEAD)
short=$(printf '%s' "$commit" | cut -c1-12)

target=${CARGO_TARGET_DIR:-$root/target}
case "$target" in /*) ;; *) target="$root/$target" ;; esac
mkdir -p "$target"
target=$(cd "$target" && pwd -P)
out=${out:-$target/dist}

assets="nikothine-macos-arm64.dmg nikothine-macos-arm64.app.tar.gz nikothine-cli-macos-arm64.tar.gz nikothine-macos-x64.dmg nikothine-macos-x64.app.tar.gz nikothine-cli-macos-x64.tar.gz nikothine-cli-linux-arm64.tar.gz nikothine-cli-linux-x64.tar.gz install.sh THIRD_PARTY_LICENSES.txt"
all="$assets SHA256SUMS release.json release.json.sig"

# Secrets stay out of the environment of every build tool.
keep() { eval "kept_$1=\${$1:-}"; unset "$1"; }
for name in NIKOTHINE_SIGNING_KEY APPLE_SIGNING_IDENTITY APPLE_KEYCHAIN APPLE_CERTIFICATE \
  APPLE_CERTIFICATE_PASSWORD APPLE_API_KEY APPLE_API_ISSUER APPLE_API_KEY_PATH \
  APPLE_ID APPLE_PASSWORD APPLE_TEAM_ID; do
  keep "$name"
done
unset CARGO_BUILD_TARGET RUSTFLAGS CARGO_ENCODED_RUSTFLAGS TAURI_CONFIG

notarize=none
if [ -n "$kept_APPLE_API_KEY$kept_APPLE_API_ISSUER$kept_APPLE_API_KEY_PATH" ]; then
  [ -n "$kept_APPLE_API_KEY" ] && [ -n "$kept_APPLE_API_ISSUER" ] && [ -f "$kept_APPLE_API_KEY_PATH" ] ||
    fail "notarization needs APPLE_API_KEY, APPLE_API_ISSUER and a file at APPLE_API_KEY_PATH."
  notarize=key
elif [ -n "$kept_APPLE_ID$kept_APPLE_PASSWORD$kept_APPLE_TEAM_ID" ]; then
  [ -n "$kept_APPLE_ID" ] && [ -n "$kept_APPLE_PASSWORD" ] && [ -n "$kept_APPLE_TEAM_ID" ] ||
    fail "notarization needs APPLE_ID, APPLE_PASSWORD and APPLE_TEAM_ID."
  notarize=id
fi
if [ "$notarize" != none ] && [ -z "$kept_APPLE_SIGNING_IDENTITY" ]; then
  fail "notarization needs APPLE_SIGNING_IDENTITY."
fi

for tool in cargo rustc pnpm node; do
  command -v "$tool" >/dev/null 2>&1 || fail "$tool is not installed."
done
[ -d "$(rustc --print sysroot)/lib/rustlib/x86_64-apple-darwin/lib" ] ||
  fail "the target for Intel Macs is missing. Run: rustup target add x86_64-apple-darwin"
scripts/build-linux-helpers.sh --check >/dev/null

export CARGO_TARGET_DIR="$target"
step "Checking the signing key"
cargo build --locked -q -p nikothine-core --example release
tool="$target/debug/examples/release"
release_tool() { NIKOTHINE_SIGNING_KEY=$kept_NIKOTHINE_SIGNING_KEY "$tool" "$@"; }
public=$(release_tool public) || exit 1
grep -qxF "$public" crates/core/release-key.pub ||
  fail "the signing key does not match crates/core/release-key.pub."

work=$(mktemp -d "$target/package.XXXXXX")
trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM
mkdir -p "$work/out" "$work/cli"

# Keep the folders of this machine out of the binaries. The last match wins.
sep=$(printf '\037')
flags=
cflags=
remap() { # remap <folder> <name>
  [ -n "$1" ] && [ "$1" != / ] || return 0
  flags="${flags:+$flags$sep}--remap-path-prefix=$1=$2"
  case "$1" in *' '*) ;; *) cflags="$cflags -ffile-prefix-map=$1=$2" ;; esac
}
home=$(cd "$HOME" && pwd -P)
remap "$HOME" /build
if [ "$home" != "$HOME" ]; then remap "$home" /build; fi
remap "${CARGO_HOME:-$HOME/.cargo}" /cargo
remap "$(rustc --print sysroot)" /rustc
remap "$root" /nikothine
remap "$target" /target

export CARGO_ENCODED_RUSTFLAGS="$flags"
export CFLAGS="${CFLAGS:-}$cflags" CXXFLAGS="${CXXFLAGS:-}$cflags"
export CARGO_PROFILE_RELEASE_STRIP=symbols
export CARGO_PROFILE_RELEASE_DEBUG=false
export MACOSX_DEPLOYMENT_TARGET=13.0
export NIKOTHINE_CHANNEL=release
export NIKOTHINE_RELEASE_REPOSITORY="$repository"
# One build time for every binary of this release.
SOURCE_DATE_EPOCH=${SOURCE_DATE_EPOCH:-$(date -u +%s)}
export SOURCE_DATE_EPOCH
date_utc=$(date -u -r "$SOURCE_DATE_EPOCH" +%Y-%m-%dT%H:%M:%SZ)

# A binary must carry this release and no folder of this machine.
inspect() {
  [ -f "$1" ] || fail "$1 was not built."
  LC_ALL=C grep -aqF "nikothine-build:$version+git.$short." "$1" ||
    fail "$1 does not carry version $version of commit $short."
  LC_ALL=C grep -aqF "nikothine-source:$commit:clean;" "$1" ||
    fail "$1 was not built from a clean tree at $short."
  no_leaks "$1"
}

no_leaks() {
  for leak in "$HOME" "$home" "$root" "$target"; do
    if LC_ALL=C grep -raqF "$leak" "$1"; then
      LC_ALL=C grep -raoE "$leak[A-Za-z0-9._/-]{0,80}" "$1" 2>/dev/null | sort -u | head -n 5 >&2 || :
      fail "$1 contains the local path $leak."
    fi
  done
}

# A 64-bit Mach-O executable for the right processor. Nothing is run, so the
# Intel build needs no Rosetta.
macho() { # macho <file> <arm64|x64>
  case "$2" in arm64) cpu=12 ;; x64) cpu=7 ;; esac
  head=$(od -An -tu1 -N 8 "$1" | tr -s ' \n' ' ' | sed 's/^ //; s/ $//')
  [ "$head" = "207 250 237 254 $cpu 0 0 1" ] || fail "$1 is not a macOS $2 executable."
}

pack() { # pack <folder> <entry> <asset>
  COPYFILE_DISABLE=1 tar --format ustar --no-xattrs --no-mac-metadata --no-acls \
    --uid 0 --gid 0 --uname root --gname root -C "$1" -cf - "$2" | gzip -n -9 > "$work/out/$3"
  [ -s "$work/out/$3" ] || fail "could not pack $3."
}

pack_cli() { # pack_cli <binary> <asset>
  cp "$1" "$work/cli/nikothine"
  chmod 755 "$work/cli/nikothine"
  pack "$work/cli" nikothine "$2"
}

apple_sign() { # apple_sign [codesign options] <path>
  if [ -n "$kept_APPLE_KEYCHAIN" ]; then set -- --keychain "$kept_APPLE_KEYCHAIN" "$@"; fi
  codesign --force --timestamp --sign "$kept_APPLE_SIGNING_IDENTITY" "$@" || fail "codesign failed."
}

sign() {
  if [ -n "$kept_APPLE_SIGNING_IDENTITY" ]; then
    apple_sign --options runtime "$1"
  else
    codesign --force --options runtime --sign - "$1" || fail "codesign failed."
  fi
}

submit() { # submit <file>
  step "Notarizing $(basename "$1")"
  if [ "$notarize" = key ]; then
    result=$(xcrun notarytool submit "$1" --wait --key "$kept_APPLE_API_KEY_PATH" \
      --key-id "$kept_APPLE_API_KEY" --issuer "$kept_APPLE_API_ISSUER" 2>&1) || fail "$result"
  else
    result=$(xcrun notarytool submit "$1" --wait --apple-id "$kept_APPLE_ID" \
      --password "$kept_APPLE_PASSWORD" --team-id "$kept_APPLE_TEAM_ID" 2>&1) || fail "$result"
  fi
  printf '%s\n' "$result" | grep -q 'status: Accepted' || fail "notarization failed: $result"
}

step "Collecting third-party licenses"
CI=true pnpm install --frozen-lockfile
# Before the long builds, so a missing license text stops early.
node scripts/third-party-licenses.mjs "$work/out/THIRD_PARTY_LICENSES.txt" "$version"
no_leaks "$work/out/THIRD_PARTY_LICENSES.txt"

build_mac() { # build_mac <arm64|x64>
  chip=$1
  dir="$work/$chip"
  mkdir -p "$dir/app" "$dir/dmg"
  if [ "$chip" = arm64 ]; then
    built_in="$target/release"
    cross=
  else
    built_in="$target/x86_64-apple-darwin/release"
    cross="--target x86_64-apple-darwin"
  fi

  step "Building the command-line tool for macOS $chip"
  # shellcheck disable=SC2086
  cargo build --release --locked -p nikothine-cli $cross
  [ -f "$built_in/nikothine" ] || fail "the command-line tool was not built."
  cp "$built_in/nikothine" "$dir/nikothine"
  inspect "$dir/nikothine"
  macho "$dir/nikothine" "$chip"

  step "Building the app for macOS $chip"
  built="$built_in/bundle/macos/nikothine.app"
  rm -rf "$built"
  # shellcheck disable=SC2086
  CI=true pnpm --dir apps/desktop tauri build --bundles app $cross
  [ -d "$built" ] || fail "the app was not built."
  cp -R "$built" "$dir/app/nikothine.app"
  inspect "$dir/app/nikothine.app/Contents/MacOS/nikothine-desktop"
  macho "$dir/app/nikothine.app/Contents/MacOS/nikothine-desktop" "$chip"
  # The pages inside the app are compressed, so check them before that.
  if [ -d apps/desktop/dist ]; then no_leaks apps/desktop/dist; fi

  # Keeps the disk free for the next build on CI machines.
  if [ "${GITHUB_ACTIONS:-}" = true ]; then rm -rf "$built_in"; fi
}

build_mac arm64
build_mac x64

step "Building the Linux command-line tools"
scripts/build-linux-helpers.sh aarch64 x86_64
for pair in aarch64:arm64 x86_64:x64; do
  helper="$target/${pair%%:*}-unknown-linux-musl/release/nikothine"
  inspect "$helper"
  pack_cli "$helper" "nikothine-cli-linux-${pair#*:}.tar.gz"
done

finish_mac() { # finish_mac <arm64|x64>
  chip=$1
  dir="$work/$chip"
  app="$dir/app/nikothine.app"
  resources="$app/Contents/Resources"
  mkdir -p "$resources"
  cp LICENSE "$resources/LICENSE"
  cp "$work/out/THIRD_PARTY_LICENSES.txt" "$resources/THIRD_PARTY_LICENSES.txt"
  for arch in aarch64 x86_64; do
    mkdir -p "$resources/helpers/linux-$arch"
    cp "$target/$arch-unknown-linux-musl/release/nikothine" "$resources/helpers/linux-$arch/nikothine"
    chmod 755 "$resources/helpers/linux-$arch/nikothine"
  done
  chmod -R u+rwX,go+rX,go-w "$app"
  if [ -n "$(find "$app" -type l)" ]; then fail "the app bundle holds links, which the updater refuses."; fi

  step "Signing the app for macOS $chip"
  rm -rf "$app/Contents/_CodeSignature"
  sign "$app"
  codesign --verify --deep --strict "$app" || fail "the app signature is not valid."
  if [ -n "$kept_APPLE_SIGNING_IDENTITY" ]; then
    apple_sign --options runtime --identifier dev.nikothine.cli "$dir/nikothine"
  fi
  if [ "$notarize" != none ]; then
    mkdir "$dir/notarize"
    cp -R "$app" "$dir/notarize/"
    cp "$dir/nikothine" "$dir/notarize/"
    ditto -c -k "$dir/notarize" "$dir/notarize.zip"
    submit "$dir/notarize.zip"
    xcrun stapler staple "$app" || fail "could not staple the ticket to the app."
  fi

  step "Packing for macOS $chip"
  pack_cli "$dir/nikothine" "nikothine-cli-macos-$chip.tar.gz"
  pack "$dir/app" nikothine.app "nikothine-macos-$chip.app.tar.gz"

  cp -R "$app" "$dir/dmg/"
  ln -s /Applications "$dir/dmg/Applications"
  dmg="$work/out/nikothine-macos-$chip.dmg"
  tries=0
  # hdiutil sometimes reports a busy resource on CI machines.
  until hdiutil create -quiet -volname nikothine -srcfolder "$dir/dmg" -fs HFS+ -format UDZO -ov "$dmg"; do
    tries=$((tries + 1))
    [ "$tries" -lt 5 ] || fail "could not create the disk image."
    sleep 10
  done
  if [ -n "$kept_APPLE_SIGNING_IDENTITY" ]; then apple_sign "$dmg"; fi
  if [ "$notarize" != none ]; then
    submit "$dmg"
    xcrun stapler staple "$dmg" || fail "could not staple the ticket to the disk image."
  fi
}

finish_mac arm64
finish_mac x64

# The installer downloads from the repository that this release goes to.
declared=$(sed -n 's|^repository=\(https://[^ ]*\)$|\1|p' scripts/install.sh)
[ -n "$declared" ] || fail "scripts/install.sh names no repository."
sed "s|$declared|$repository|g" scripts/install.sh > "$work/out/install.sh"
chmod 755 "$work/out/install.sh"
# shellcheck disable=SC2086
(cd "$work/out" && shasum -a 256 $assets > SHA256SUMS)

clean_tree
[ "$(git rev-parse HEAD)" = "$commit" ] || fail "HEAD moved during the build."

step "Signing the release manifest"
# shellcheck disable=SC2086
release_tool sign "$work/out" "$version" "$commit" "$date_utc" \
  "$repository/releases/tag/v$version" $assets SHA256SUMS
"$tool" verify "$work/out"

mkdir -p "$out"
for name in $all; do mv -f "$work/out/$name" "$out/$name"; done
echo "nikothine $version is packaged in $out"
