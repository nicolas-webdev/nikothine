#!/bin/sh
# Installs nikothine on macOS (Apple silicon, Intel) and Linux (arm64, x64).
#
#   curl -fsSL https://github.com/nicolas-webdev/nikothine/releases/latest/download/install.sh | sh
#   curl -fsSL https://github.com/nicolas-webdev/nikothine/releases/latest/download/install.sh | sh -s -- --cli-only
#
# Options:
#   --cli-only        install only the command-line tool
#   --version X.Y.Z   install that version instead of the latest
#   --uninstall       remove nikothine (with --cli-only, only the command)
#
# Environment:
#   NIKOTHINE_BASE_URL  repository address that serves /releases/...
#   NIKOTHINE_BIN_DIR   folder for the command (default ~/.local/bin)
#   NIKOTHINE_APP_DIR   folder for the app (default /Applications or ~/Applications)

set -eu

# scripts/package.sh writes the repository of each release here.
repository=https://github.com/nicolas-webdev/nikothine
installer=$repository/releases/latest/download/install.sh

say() { printf '%s\n' "$*"; }
fail() { printf 'nikothine install: %s\n' "$*" >&2; exit 1; }

usage() {
  cat <<EOF
Installs nikothine.

  curl -fsSL $installer | sh -s -- [options]

  --cli-only        install only the command-line tool
  --version X.Y.Z   install that version instead of the latest
  --uninstall       remove nikothine (with --cli-only, only the command)
EOF
}

exists() { [ -e "$1" ] || [ -L "$1" ]; }

# The version stamped into a nikothine executable.
stamp() {
  LC_ALL=C grep -aoE 'nikothine-build:[0-9]+\.[0-9]+\.[0-9]+\+' "$1" 2>/dev/null |
    head -n 1 | sed 's/^nikothine-build://; s/+$//' || :
}

ours_cli() {
  [ -f "$1" ] && [ ! -L "$1" ] && [ -n "$(stamp "$1")" ]
}

ours_app() {
  [ -d "$1" ] && [ ! -L "$1" ] &&
    [ -f "$1/Contents/MacOS/nikothine-desktop" ] &&
    grep -q 'dev\.nikothine\.desktop' "$1/Contents/Info.plist" 2>/dev/null
}

fetch() { # fetch <name> <file>
  url="$downloads/$1"
  case "$url" in
    file://*)
      cp "${url#file://}" "$2" 2>/dev/null || fail "could not find $1 at $downloads."
      return ;;
    https://*) proto='=https' ;;
    http://127.0.0.1:* | http://localhost:*) proto='=http,https' ;;
    *) fail "NIKOTHINE_BASE_URL must start with https://." ;;
  esac
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL --proto "$proto" --proto-redir "$proto" --retry 3 --connect-timeout 20 \
      -o "$2" "$url" || fail "could not download $url. Check your connection${version:+ and that version $version exists}."
  elif command -v wget >/dev/null 2>&1; then
    wget -q -O "$2" "$url" || fail "could not download $url. Check your connection${version:+ and that version $version exists}."
  else
    fail "curl or wget is needed."
  fi
}

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | cut -d ' ' -f 1
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | cut -d ' ' -f 1
  else
    fail "sha256sum or shasum is needed to verify the download."
  fi
}

verified() { # verified <name>
  want=$(awk -v n="$1" '$2 == n || $2 == "*" n { print $1; exit }' "$work/SHA256SUMS")
  [ -n "$want" ] || fail "$1 is not listed in SHA256SUMS."
  say "Downloading $1"
  fetch "$1" "$work/$1"
  got=$(sha256 "$work/$1")
  [ "$got" = "$want" ] || fail "$1 failed its checksum. Nothing was installed. Try again."
}

# Refuses archives that reach outside their folder or hold links.
unpack() { # unpack <name> <top> <dir>
  list=$(tar -tzf "$work/$1") || fail "could not read $1."
  if printf '%s\n' "$list" | grep -Ev "^$2(/.*)?\$" | grep -q . ||
    printf '%s\n' "$list" | grep -Eq '(^|/)\.\.(/|$)'; then
    fail "$1 holds unexpected files. Nothing was installed."
  fi
  if tar -tvzf "$work/$1" | grep -qv '^[-d]'; then
    fail "$1 holds links or special files. Nothing was installed."
  fi
  mkdir -p "$3"
  tar -xzf "$work/$1" -C "$3" || fail "could not unpack $1."
}

expect_version() {
  got=$(stamp "$1")
  [ -n "$got" ] || fail "the download is not a nikothine build."
  if [ -n "$version" ] && [ "$got" != "$version" ]; then
    fail "asked for $version but downloaded $got."
  fi
  installed=$got
}

# Puts <new> at <live> and keeps the old one as the backup that rollback uses.
place() { # place <new> <live>
  dir=$(dirname "$2")
  store="$dir/.nikothine-backups"
  if exists "$2"; then
    if [ -L "$store" ] || { [ -e "$store" ] && [ ! -d "$store" ]; }; then
      fail "$store is in the way. Move it and try again."
    fi
    mkdir -p "$store"
    chmod 700 "$store"
    rm -rf "$store/previous"
    mv "$2" "$store/previous" || fail "could not move $2 aside."
    if ! mv "$1" "$2"; then
      mv "$store/previous" "$2"
      fail "could not install $2. The previous version is back in place."
    fi
  else
    mv "$1" "$2" || fail "could not install $2."
  fi
}

drop_backup() { # drop_backup <live> <check>
  store="$(dirname "$1")/.nikothine-backups"
  if [ -d "$store" ] && [ ! -L "$store" ]; then
    if "$2" "$store/previous"; then rm -rf "$store/previous"; fi
    rmdir "$store" 2>/dev/null || :
  fi
}

remove() { # remove <live> <check>
  exists "$1" || return 0
  if "$2" "$1"; then
    rm -rf "$1" || fail "could not remove $1."
    drop_backup "$1" "$2"
    say "Removed $1"
    removed=yes
  else
    say "Left $1 alone: it does not look like nikothine."
  fi
}

cleanup() {
  if [ -n "${work:-}" ]; then rm -rf "$work"; fi
  if [ -n "${stage_cli:-}" ]; then rm -rf "$stage_cli"; fi
  if [ -n "${stage_app:-}" ]; then rm -rf "$stage_app"; fi
}

main() {
  cli_only=no
  uninstall=no
  version=
  work=
  stage_cli=
  stage_app=
  while [ $# -gt 0 ]; do
    case "$1" in
      --cli-only) cli_only=yes ;;
      --uninstall) uninstall=yes ;;
      --version)
        [ $# -ge 2 ] || fail "--version needs a version like 1.0.0."
        version=${2#v}; shift
        [ -n "$version" ] || fail "--version needs a version like 1.0.0." ;;
      --version=*)
        version=${1#--version=}; version=${version#v}
        [ -n "$version" ] || fail "--version needs a version like 1.0.0." ;;
      -h | --help) usage; exit 0 ;;
      *) usage >&2; fail "unknown option $1." ;;
    esac
    shift
  done
  if [ -n "$version" ]; then
    printf '%s\n' "$version" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$' ||
      fail "'$version' is not a version like 1.0.0."
    [ "$uninstall" = no ] || fail "--uninstall takes no --version."
  fi

  [ -n "${HOME:-}" ] || fail "HOME is not set."
  os=$(uname -s)
  arch=$(uname -m)
  case "$os" in
    Darwin)
      # A shell running under Rosetta reports x86_64 on Apple silicon.
      if [ "$arch" = x86_64 ] && [ "$(sysctl -n hw.optional.arm64 2>/dev/null || :)" = 1 ]; then
        arch=arm64
      fi
      case "$arch" in
        arm64 | aarch64) chip=arm64 ;;
        x86_64) chip=x64 ;;
        *) fail "there is no nikothine build for macOS on $arch. Apple silicon and Intel are supported." ;;
      esac
      asset=nikothine-cli-macos-$chip.tar.gz
      app_asset=nikothine-macos-$chip.app.tar.gz
      if [ "$uninstall" = no ]; then
        major=$(sw_vers -productVersion 2>/dev/null | cut -d . -f 1 || :)
        case "$major" in
          '' | *[!0-9]*) ;;
          *) [ "$major" -ge 13 ] || fail "nikothine needs macOS 13 or later. This Mac has macOS $major." ;;
        esac
      fi ;;
    Linux)
      cli_only=yes
      case "$arch" in
        aarch64 | arm64) asset=nikothine-cli-linux-arm64.tar.gz ;;
        x86_64 | amd64) asset=nikothine-cli-linux-x64.tar.gz ;;
        *) fail "there is no nikothine build for Linux on $arch. arm64 and x64 are supported." ;;
      esac ;;
    MINGW* | MSYS* | CYGWIN* | Windows*)
      fail "nikothine does not run on Windows. It supports macOS and Linux." ;;
    *) fail "nikothine does not support $os. It supports macOS and Linux." ;;
  esac

  bin=${NIKOTHINE_BIN_DIR:-$HOME/.local/bin}
  bin=${bin%/}
  case "$bin" in /*) ;; *) fail "NIKOTHINE_BIN_DIR must be an absolute path." ;; esac
  cli="$bin/nikothine"
  apps=${NIKOTHINE_APP_DIR:-}
  apps=${apps%/}
  case "$apps" in '' | /*) ;; *) fail "NIKOTHINE_APP_DIR must be an absolute path." ;; esac

  if [ "$uninstall" = yes ]; then
    removed=no
    remove "$cli" ours_cli
    if [ "$cli_only" = no ]; then
      if [ -n "$apps" ]; then
        remove "$apps/nikothine.app" ours_app
      else
        remove /Applications/nikothine.app ours_app
        remove "$HOME/Applications/nikothine.app" ours_app
      fi
    fi
    if [ "$removed" = yes ]; then
      if [ "$os" = Darwin ]; then
        say "Your agents' files and nikothine's data in ~/Library/Application Support/nikothine were kept."
      else
        say "Your agents' files and nikothine's data in ~/.local/share/nikothine were kept."
      fi
    else
      say "No nikothine installation was found."
    fi
    return 0
  fi

  if exists "$cli" && ! ours_cli "$cli"; then
    fail "$cli already exists and is not a nikothine build. Move it away or set NIKOTHINE_BIN_DIR."
  fi
  if [ "$cli_only" = no ]; then
    if [ -z "$apps" ]; then
      if exists /Applications/nikothine.app; then apps=/Applications
      elif exists "$HOME/Applications/nikothine.app"; then apps="$HOME/Applications"
      elif [ -w /Applications ]; then apps=/Applications
      else apps="$HOME/Applications"; fi
    fi
    app="$apps/nikothine.app"
    if exists "$app" && ! ours_app "$app"; then
      fail "$app already exists and is not the nikothine app. Move it away or set NIKOTHINE_APP_DIR."
    fi
  fi

  base=${NIKOTHINE_BASE_URL:-$repository}
  base=${base%/}
  if [ -n "$version" ]; then
    downloads="$base/releases/download/v$version"
  else
    downloads="$base/releases/latest/download"
  fi

  trap cleanup EXIT
  trap 'exit 1' HUP INT TERM
  umask 022
  work=$(mktemp -d "${TMPDIR:-/tmp}/nikothine-install.XXXXXX")
  fetch SHA256SUMS "$work/SHA256SUMS"

  verified "$asset"
  unpack "$asset" nikothine "$work/cli"
  new_cli="$work/cli/nikothine"
  [ -f "$new_cli" ] || fail "$asset holds no nikothine command."
  expect_version "$new_cli"
  chmod 755 "$new_cli"
  "$new_cli" --version </dev/null >/dev/null 2>&1 || fail "the downloaded command does not run on this machine."

  if [ "$cli_only" = no ]; then
    verified "$app_asset"
    unpack "$app_asset" 'nikothine\.app' "$work/app"
    new_app="$work/app/nikothine.app"
    ours_app "$new_app" || fail "the download holds no nikothine app."
    expect_version "$new_app/Contents/MacOS/nikothine-desktop"
    codesign --verify --deep --strict "$new_app" 2>/dev/null || fail "the downloaded app is damaged. Nothing was installed."
  fi

  # Everything is verified. Stage beside each target so the swap is one rename.
  mkdir -p "$bin" 2>/dev/null || fail "could not create $bin."
  stage_cli=$(mktemp -d "$bin/.nikothine-install.XXXXXX" 2>/dev/null) || fail "cannot write to $bin."
  cp "$new_cli" "$stage_cli/nikothine"
  chmod 755 "$stage_cli/nikothine"
  if [ "$cli_only" = no ]; then
    mkdir -p "$apps" 2>/dev/null || fail "could not create $apps."
    stage_app=$(mktemp -d "$apps/.nikothine-install.XXXXXX" 2>/dev/null) ||
      fail "cannot write to $apps. Set NIKOTHINE_APP_DIR to a folder you own."
    cp -R "$new_app" "$stage_app/nikothine.app"
    if cmp -s "$new_app/Contents/MacOS/nikothine-desktop" "$app/Contents/MacOS/nikothine-desktop"; then
      say "$app is already installed."
    else
      place "$stage_app/nikothine.app" "$app"
      say "Installed $app"
    fi
  fi
  if cmp -s "$new_cli" "$cli"; then
    say "$cli is already installed."
  else
    place "$stage_cli/nikothine" "$cli"
    say "Installed $cli"
  fi

  say ""
  say "nikothine $installed is ready."
  if [ "$cli_only" = no ]; then say "Open nikothine from $apps."; fi
  case ":${PATH:-}:" in
    *":$bin:"* | *":$bin/:"*)
      found=$(command -v nikothine || :)
      if [ -n "$found" ] && [ "$found" != "$cli" ]; then
        say "Note: $found comes first on your PATH and hides $cli."
      fi ;;
    *)
      say "$bin is not on your PATH. Add it to run nikothine from any folder:"
      case "${SHELL:-}" in
        */fish) say "  fish_add_path $bin" ;;
        */zsh) say "  echo 'export PATH=\"$bin:\$PATH\"' >> ~/.zshrc" ;;
        */bash) say "  echo 'export PATH=\"$bin:\$PATH\"' >> ~/.bashrc" ;;
        *) say "  export PATH=\"$bin:\$PATH\"" ;;
      esac ;;
  esac
  if [ "$os" = Darwin ] && [ "$bin" != "$HOME/.local/bin" ] && [ "$bin" != "$HOME/.cargo/bin" ]; then
    say "nikothine update manages only ~/.local/bin and ~/.cargo/bin on a Mac."
    say "To update this copy later, run the installer again:"
    say "  curl -fsSL $installer | NIKOTHINE_BIN_DIR=\"$bin\" sh -s -- --cli-only"
  else
    say "Update later with: nikothine update"
  fi
}

# Runs last, so a partly downloaded script does nothing.
main "$@"
