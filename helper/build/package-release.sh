#!/usr/bin/env bash
# Turns the four built helper files into the release files and writes SHA256SUMS.
#   package-release.sh <in-dir> <out-dir>
# <in-dir> holds captains-helper-windows-x64.exe, captains-helper-macos-arm64,
# captains-helper-macos-x64 and captains-helper-linux-x64. <in-dir> is not changed.
set -euo pipefail

if [ "$#" -ne 2 ]; then
  echo "usage: package-release.sh <in-dir> <out-dir>" >&2
  exit 2
fi
in="$1"
out="$2"

for f in captains-helper-windows-x64.exe captains-helper-macos-arm64 captains-helper-macos-x64 captains-helper-linux-x64; do
  test -f "$in/$f" || { echo "::error::missing $f"; exit 1; }
done

mkdir -p "$out"
if [ -n "$(ls -A "$out")" ]; then
  echo "::error::$out is not empty"
  exit 1
fi
out="$(cd "$out" && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cp "$in/captains-helper-windows-x64.exe" "$in/captains-helper-macos-arm64" "$in/captains-helper-macos-x64" "$in/captains-helper-linux-x64" "$work/"
chmod +x "$work/captains-helper-macos-arm64" "$work/captains-helper-macos-x64" "$work/captains-helper-linux-x64"

cd "$work"
if command -v zip >/dev/null 2>&1; then
  zip -X -j "$out/captains-helper-macos-arm64.zip" captains-helper-macos-arm64
  zip -X -j "$out/captains-helper-macos-x64.zip" captains-helper-macos-x64
else
  # Windows runners have no zip command; the macOS archives are not used there.
  py="$(command -v python || command -v python3)"
  "$py" -m zipfile -c "$out/captains-helper-macos-arm64.zip" captains-helper-macos-arm64
  "$py" -m zipfile -c "$out/captains-helper-macos-x64.zip" captains-helper-macos-x64
fi
tar -czf "$out/captains-helper-linux-x64.tar.gz" captains-helper-linux-x64
cp captains-helper-windows-x64.exe "$out/"

cd "$out"
if command -v sha256sum >/dev/null 2>&1; then
  # Git Bash on Windows prints "<hash> *<name>"; the installers expect two spaces.
  sha256sum captains-helper-* | sed 's/ \*/  /' > SHA256SUMS
else
  shasum -a 256 captains-helper-* | sed 's/ \*/  /' > SHA256SUMS
fi
cat SHA256SUMS
