#!/bin/sh
# Captain's Draft Board helper installer for macOS and Linux.
#   curl -fsSL https://captains-board.vercel.app/install.sh | sh
# Downloads the latest helper release, checks that SHA256SUMS carries the release signature,
# checks the download against it, installs it to ~/.captains-helper and opens its setup page.
# Run it again to update.
# Everything lives inside main, which runs on the last line: a cut-off download runs nothing.

main() {
  set -eu

  # Public half of the release signing key (RSA, SHA-256). Only the owner holds the private half,
  # so a changed GitHub release cannot carry a valid SHA256SUMS.sig. Set by helper/build/set-installer-key.mjs.
  # BEGIN CAPTAINS HELPER PUBLIC KEY
  PUBLIC_KEY='-----BEGIN PUBLIC KEY-----
MIIBojANBgkqhkiG9w0BAQEFAAOCAY8AMIIBigKCAYEAxjitIlCZ6+HYX3ur9SMM
Qj7B+6S2XFJA+RNtWJWWaPtR+qSko2koRJKzDgsdq2tb9CVOCXo5wY2TkcBmriKF
wHdmuqPBjrkB4Til05PuEvRAXCc/XBiTFzz/pKGQ1iLzla4oewx1xRIIBrHHUeIo
Ms6hdjByHHjngvXhDYP2lMgOPDvQBaEHOD+mglDpYdSlXlKu7Z88C3+gXi3DyN9H
nMsbFw8UJQ9fBGDFNRRMSb1Du7+ZiWR63eh1S/CCA1juLnASlSm49Bxk1qJ45wG5
sDoLDF51fQkSI8q4kSDhrabAfHVsbpl4q6mrf7GqbN79B1vTISiUGgc8ZdW9/QI1
yepCZGnSlPt82g6+MedVCZQHaCm033PQ4AtSg1/mOAwex5XFS7+Zn1F0LVLDLGLF
verZ3YPteQlyGZ15gXw/gMLiuD88RbkU9IRDe8kGpKKXjZHbCFZ5P6pAgTkFUyWv
aM8dIHSWXsZzF8I9VH3QhiVnBvNeXzgJM1U288sKkti/AgMBAAE=
-----END PUBLIC KEY-----'
  # END CAPTAINS HELPER PUBLIC KEY

  DEFAULT_BASE="https://github.com/selezenart/dota-scout/releases/latest/download"
  BASE="${CAPTAINS_HELPER_BASE_URL:-$DEFAULT_BASE}"
  BASE="${BASE%/}"
  PORT="${HELPER_PORT:-8765}"
  DIR="$HOME/.captains-helper"
  EXE="$DIR/captains-helper"

  fail() { printf 'Install stopped: %s\n' "$1" >&2; exit 1; }

  case "$BASE" in
    http://*|https://*) ;;
    *) fail "CAPTAINS_HELPER_BASE_URL must start with http:// or https://" ;;
  esac
  case "$PORT" in
    ''|*[!0-9]*) fail "HELPER_PORT must be digits only." ;;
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

  # Only the default GitHub address is pinned to https; a test override may be plain http.
  get() {
    if [ "$BASE" = "$DEFAULT_BASE" ]; then
      curl -fsSL --proto '=https' --proto-redir '=https' "$1" -o "$2"
    else
      curl -fsSL "$1" -o "$2"
    fi
  }
  listening() { curl -s -o /dev/null --max-time 1 "http://127.0.0.1:$PORT/status"; }

  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM

  echo "Downloading $asset..."
  get "$BASE/$asset" "$tmp/$asset" || fail "could not download $asset."
  get "$BASE/SHA256SUMS" "$tmp/SHA256SUMS" || fail "could not download SHA256SUMS."
  get "$BASE/SHA256SUMS.sig" "$tmp/SHA256SUMS.sig" || fail "could not download SHA256SUMS.sig. The release is not signed, so nothing was installed."
  command -v openssl >/dev/null 2>&1 || fail "openssl is needed to check the release signature. Install it, then run this again."
  printf '%s\n' "$PUBLIC_KEY" > "$tmp/release-key.pem"
  openssl dgst -sha256 -verify "$tmp/release-key.pem" -signature "$tmp/SHA256SUMS.sig" "$tmp/SHA256SUMS" >/dev/null 2>&1 \
    || fail "SHA256SUMS is not signed with the Captain's Draft Board release key. Nothing was installed."
  expected="$(awk -v f="$asset" '$2 == f { print $1 }' "$tmp/SHA256SUMS" | head -n 1)"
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
  if [ -x "$EXE" ]; then "$EXE" --stop </dev/null >/dev/null 2>&1 || true; fi

  # --stop answers before the old helper has exited; wait until it lets go of the port.
  i=0
  while listening && [ "$i" -lt 20 ]; do sleep 0.25 2>/dev/null || sleep 1; i=$((i + 1)); done
  if listening; then
    rm -f "$DIR/.captains-helper.new"
    fail "something is still using port $PORT. Close the old helper and run this again."
  fi
  mv -f "$DIR/.captains-helper.new" "$EXE"

  nohup "$EXE" --setup </dev/null >/dev/null 2>&1 &
  i=0
  while ! listening && [ "$i" -lt 20 ]; do sleep 0.25 2>/dev/null || sleep 1; i=$((i + 1)); done
  if ! listening; then
    printf 'Installed to %s, but the helper did not start. Start it with: %s --setup\n' "$EXE" "$EXE" >&2
    exit 1
  fi

  echo "Installed to $EXE. Opening the setup page..."
  echo "The helper runs in the background. Stop it with: $EXE --stop"
  echo "To start it with your computer, use the switch on the setup page (http://127.0.0.1:$PORT)."
}

main "$@"
