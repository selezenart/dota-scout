#!/bin/sh
# Captain's Draft Board helper installer for macOS and Linux.
#   curl -fsSL https://captains-board.vercel.app/install.sh | sh
# Downloads the latest helper release, checks it against SHA256SUMS, installs it to
# ~/.captains-helper and opens its setup page. Run it again to update.
set -eu

BASE="${CAPTAINS_HELPER_BASE_URL:-https://github.com/selezenart/dota-scout/releases/latest/download}"
DIR="$HOME/.captains-helper"
EXE="$DIR/captains-helper"

fail() { printf 'Install stopped: %s\n' "$1" >&2; exit 1; }

case "$BASE" in
  http://*|https://*) ;;
  *) fail "CAPTAINS_HELPER_BASE_URL must start with http:// or https://" ;;
esac

case "$(uname -s)" in
  Darwin)
    if [ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" = "1" ]; then target=macos-arm64; else target=macos-x64; fi
    asset="captains-helper-$target.zip" ;;
  Linux)
    [ "$(uname -m)" = "x86_64" ] || fail "only 64-bit Intel/AMD Linux is supported."
    target=linux-x64
    asset="captains-helper-$target.tar.gz" ;;
  *) fail "this installer is for macOS and Linux. On Windows use: irm https://captains-board.vercel.app/install.ps1 | iex" ;;
esac

if command -v sha256sum >/dev/null 2>&1; then
  sha() { sha256sum "$1" | cut -d' ' -f1; }
else
  sha() { shasum -a 256 "$1" | cut -d' ' -f1; }
fi

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT INT TERM

echo "Downloading $asset..."
curl -fsSL "$BASE/$asset" -o "$tmp/$asset" || fail "could not download $asset."
curl -fsSL "$BASE/SHA256SUMS" -o "$tmp/SHA256SUMS" || fail "could not download SHA256SUMS."
expected="$(grep "  $asset\$" "$tmp/SHA256SUMS" | cut -d' ' -f1 || true)"
[ -n "$expected" ] || fail "SHA256SUMS has no entry for $asset."
[ "$(sha "$tmp/$asset")" = "$expected" ] || fail "Checksum does not match for $asset. Nothing was installed."

mkdir -p "$tmp/unpacked"
case "$asset" in
  *.zip) unzip -q -o "$tmp/$asset" -d "$tmp/unpacked" ;;
  *.tar.gz) tar -xzf "$tmp/$asset" -C "$tmp/unpacked" ;;
esac
new="$tmp/unpacked/captains-helper-$target"
[ -f "$new" ] || fail "the download did not contain captains-helper-$target."

mkdir -p "$DIR"
cp "$new" "$DIR/.captains-helper.new"
chmod 755 "$DIR/.captains-helper.new"
if [ -x "$EXE" ]; then "$EXE" --stop >/dev/null 2>&1 || true; fi
mv -f "$DIR/.captains-helper.new" "$EXE"

echo "Installed to $EXE. Opening the setup page..."
nohup "$EXE" --setup >/dev/null 2>&1 &
echo "The helper runs in the background. Stop it with: $EXE --stop"
echo "To start it with your computer, use the switch on the setup page (http://127.0.0.1:8765)."
