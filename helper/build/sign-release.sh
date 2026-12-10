#!/bin/sh
# Signs a helper release on the owner's own computer, before the draft release is published.
#   helper/build/sign-release.sh helper-v0.2.2 ~/.captains-helper-release-key.pem
# Downloads SHA256SUMS from the (draft) GitHub release, signs it with the private release key,
# checks the signature against the public key in web/public/install.sh, and uploads
# SHA256SUMS.sig to the release. The private key never leaves this computer.
# Needs: gh (signed in), openssl.
set -eu
tag="${1:?usage: sign-release.sh <helper-vX.Y.Z> <private-key.pem>}"
key="${2:?usage: sign-release.sh <helper-vX.Y.Z> <private-key.pem>}"
repo="${CAPTAINS_RELEASE_REPO:-selezenart/dota-scout}"
[ -f "$key" ] || { echo "Private key not found: $key" >&2; exit 1; }
here="$(cd "$(dirname "$0")/../.." && pwd)"
work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT

gh release download "$tag" --repo "$repo" --pattern SHA256SUMS --dir "$work"
openssl dgst -sha256 -sign "$key" -out "$work/SHA256SUMS.sig" "$work/SHA256SUMS"

# The installers must accept this signature, or players could not install the release.
sed -n "/# BEGIN CAPTAINS HELPER PUBLIC KEY/,/# END CAPTAINS HELPER PUBLIC KEY/p" "$here/web/public/install.sh" \
  | sed -n "/-----BEGIN PUBLIC KEY-----/,/-----END PUBLIC KEY-----/p" | sed "s/^ *PUBLIC_KEY='//; s/'$//" > "$work/installer-key.pem"
openssl dgst -sha256 -verify "$work/installer-key.pem" -signature "$work/SHA256SUMS.sig" "$work/SHA256SUMS" >/dev/null \
  || { echo "This key does not match the public key in the installers. Nothing was uploaded." >&2; exit 1; }

gh release upload "$tag" "$work/SHA256SUMS.sig" --repo "$repo" --clobber
echo "Signed $tag. Publish the draft release when ready: gh release edit $tag --repo $repo --draft=false"
