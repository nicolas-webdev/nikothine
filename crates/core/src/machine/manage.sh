set -eu
umask 077
os=$(uname -s)
arch=$(uname -m)
if test "$os" = Darwin && test "$arch" = x86_64 && test "$(sysctl -n hw.optional.arm64 2>/dev/null || :)" = 1; then arch=arm64; fi
case "$os" in
  Darwin) dir="$HOME/Applications"; name=nikothine.app; exe=/Contents/MacOS/nikothine-desktop ;;
  Linux) dir="$HOME/.local/bin"; name=nikothine; exe= ;;
  *) exit 10 ;;
esac
live="$dir/$name"
store="$dir/.nikothine-backups"
previous="$store/previous"
digest() {
  test ! -L "$1" || exit 11
  if test ! -e "$1"; then echo missing; return; fi
  test -f "$1$exe" && test -x "$1$exe" && test ! -L "$1$exe" || exit 11
  if test "$os" = Darwin; then sum=$(shasum -a 256 "$1$exe"); else sum=$(sha256sum "$1"); fi
  echo "${sum%% *}"
}
test ! -L "$store" || exit 11
if test "$1" = inspect; then
  current=$(digest "$live")
  backup=$(digest "$previous")
  shadow=no
  for p in "$HOME/.local/bin/nikothine" "$HOME/.cargo/bin/nikothine" "$HOME/Applications/nikothine.app/Contents/MacOS/nikothine-desktop" /Applications/nikothine.app/Contents/MacOS/nikothine-desktop "$(command -v nikothine || :)"; do
    if test -x "$p" && test "$p" != "$live$exe"; then shadow=yes; fi
  done
  version=unknown
  if test "$current" != missing; then
    if test "$os" = Darwin; then
      record=$(LC_ALL=C grep -aEo "nikothine-build:[0-9]+[.][0-9]+[.][0-9]+[+]git[.]([a-f0-9]{12}|unknown)[.]built[.][0-9]{4}-[0-9]{2}-[0-9]{2}[.][0-9]{1,12};" "$live$exe" | head -n 1)
      if test -n "$record"; then
        version=${record#nikothine-build:}
        version=${version%;}
      else
        version=$(/usr/libexec/PlistBuddy -c "Print :CFBundleShortVersionString" "$live/Contents/Info.plist" 2>/dev/null || echo unknown)
      fi
    else
      info=$("$live" --version </dev/null 2>/dev/null || :)
      case "$info" in "nikothine-cli "*) version=${info#* } ;; esac
    fi
  fi
  case "$version" in ""|*[!0-9a-zA-Z.+_-]*) version=unknown ;; esac
  echo "$os $arch $current $backup $shadow $version"
  exit
fi
mkdir -p "$dir" "$store"
mkdir "$store/lock" || exit 12
stage=
swapped=no
rotated=no
complete=no
finish() {
  if test "$complete" = no; then
    if test "$swapped" = yes; then
      if test -e "$live"; then mv "$live" "$stage/failed"; fi
      if test "$had_live" = yes; then mv "$previous" "$live"; fi
    fi
    if test "$rotated" = yes; then mv "$stage/backup" "$previous"; fi
  fi
  if test -n "$stage"; then rmdir "$stage" 2>/dev/null || :; fi
  rmdir "$store/lock"
}
trap finish EXIT
trap "exit 1" HUP INT TERM
test "$(digest "$live")" = "$2" && test "$(digest "$previous")" = "$3" || exit 13
stage=$(mktemp -d "$store/version.XXXXXXXX")
candidate="$stage/$name"
case "$1" in
  install)
    if test "$os" = Darwin; then tar -C "$stage" -xf -; else cat > "$candidate"; chmod 755 "$candidate"; fi ;;
  rollback) cp -Rp "$previous" "$candidate" ;;
  uninstall) ;;
  *) exit 14 ;;
esac
check() {
  test "$(digest "$1")" = "$2" || exit 15
  if test "$2" != missing; then
    if test "$os" = Darwin; then codesign --verify --deep --strict "$1"; fi
    hello=$("$1$exe" machine </dev/null)
    test "$hello" = nikothine/1 || exit 16
  fi
}
check "$candidate" "$4"
test "$(digest "$live")" = "$2" && test "$(digest "$previous")" = "$3" || exit 13
had_live=no
if test -e "$live"; then
  if test -e "$previous"; then mv "$previous" "$stage/backup"; rotated=yes; fi
  mv "$live" "$previous"
  had_live=yes
fi
swapped=yes
if test "$1" != uninstall; then mv "$candidate" "$live"; fi
check "$live" "$4"
complete=yes
