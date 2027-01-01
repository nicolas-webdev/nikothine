#!/bin/sh
# Builds static Linux helpers (musl) with cargo-zigbuild, also from a Mac.
# scripts/package.sh uses the same builds for the Linux downloads.
#
#   scripts/build-linux-helpers.sh [--check] [--install] [aarch64] [x86_64]
#
# --check    only report whether the cross toolchain is ready
# --install  also put the helpers where nikothine looks for them on this Mac
#
# Output: ${CARGO_TARGET_DIR:-target}/<arch>-unknown-linux-musl/release/nikothine
# Exit codes: 0 done, 2 bad usage, 3 cross toolchain missing, 1 build failed.
set -eu
umask 022

root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"

check=no
install=no
arches=
for arg in "$@"; do
  case "$arg" in
    --check) check=yes ;;
    --install) install=yes ;;
    aarch64 | arm64 | linux-aarch64) arches="$arches aarch64" ;;
    x86_64 | amd64 | linux-x86_64) arches="$arches x86_64" ;;
    -h | --help)
      sed -n '2,11p' "$root/scripts/build-linux-helpers.sh" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "Unknown argument: $arg" >&2
      echo "Usage: scripts/build-linux-helpers.sh [--check] [--install] [aarch64] [x86_64]" >&2
      exit 2
      ;;
  esac
done
arches=${arches:-aarch64 x86_64}

missing=
for tool in cargo rustc zig cargo-zigbuild; do
  command -v "$tool" >/dev/null 2>&1 || missing="$missing $tool"
done
if command -v rustc >/dev/null 2>&1; then
  sysroot=$(rustc --print sysroot)
  for arch in $arches; do
    [ -d "$sysroot/lib/rustlib/$arch-unknown-linux-musl/lib" ] || missing="$missing $arch-unknown-linux-musl"
  done
fi
if [ -n "$missing" ]; then
  echo "The Linux cross toolchain is missing:$missing" >&2
  echo "Install it with:" >&2
  echo "  brew install zig" >&2
  echo "  cargo install cargo-zigbuild --locked" >&2
  echo "  rustup target add aarch64-unknown-linux-musl x86_64-unknown-linux-musl" >&2
  echo "zig and cargo-zigbuild must be on your PATH." >&2
  exit 3
fi
if [ "$check" = yes ]; then
  echo "The Linux cross toolchain is ready."
  exit 0
fi

target=${CARGO_TARGET_DIR:-$root/target}
case "$target" in /*) ;; *) target="$root/$target" ;; esac
export CARGO_TARGET_DIR="$target"
unset CARGO_BUILD_TARGET

# Bytes of a file as decimal numbers.
bytes() { od -An -tu1 -j "$2" -N "$3" "$1" | tr -s ' \n' ' ' | sed 's/^ //; s/ $//'; }

# A 64-bit little-endian ELF for the right machine, without a dynamic loader.
verify() {
  file=$1
  arch=$2
  case "$arch" in aarch64) machine=183 ;; x86_64) machine=62 ;; esac
  if [ "$(bytes "$file" 0 6)" != "127 69 76 70 2 1" ] || [ "$(bytes "$file" 18 2)" != "$machine 0" ]; then
    echo "$file is not a Linux $arch executable." >&2
    exit 1
  fi
  number() {
    total=0
    scale=1
    for b in $(bytes "$file" "$1" "$2"); do
      total=$((total + b * scale))
      scale=$((scale * 256))
    done
    echo "$total"
  }
  offset=$(number 32 4)
  size=$(number 54 2)
  count=$(number 56 2)
  i=0
  while [ "$i" -lt "$count" ]; do
    # PT_INTERP names a loader, which a static executable does not have.
    if [ "$(number $((offset + i * size)) 4)" = 3 ]; then
      echo "$file is dynamically linked." >&2
      exit 1
    fi
    i=$((i + 1))
  done
}

for arch in $arches; do
  triple="$arch-unknown-linux-musl"
  echo "Building the Linux $arch helper…"
  cargo zigbuild --release --locked -p nikothine-cli --target "$triple"
  built="$target/$triple/release/nikothine"
  verify "$built" "$arch"
  echo "Built $built"
done

if [ "$install" = yes ]; then
  for arch in $arches; do
    built="$target/$arch-unknown-linux-musl/release/nikothine"
    dir="$HOME/Library/Application Support/nikothine/helpers/linux-$arch"
    live="$dir/nikothine"
    mkdir -p "$dir"
    if [ -L "$live" ]; then
      echo "$live is a link. Move it away first." >&2
      exit 1
    fi
    if [ -f "$live" ] && cmp -s "$built" "$live"; then
      echo "Already installed: $live"
      continue
    fi
    staged="$dir/.nikothine-stage-$$"
    cp "$built" "$staged"
    chmod 755 "$staged"
    if [ -f "$live" ]; then
      mkdir -p "$dir/.nikothine-backups"
      cp -p "$live" "$dir/.nikothine-backups/previous"
    fi
    mv -f "$staged" "$live"
    echo "Installed $live"
  done
fi
