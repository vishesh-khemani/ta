#!/usr/bin/env bash
# Installs a pinned Litestream release to ~/.local/bin/litestream (macOS),
# checking the download against the release's published SHA-256.
# Does nothing when that version is already installed.
set -euo pipefail
OPS_DIR="$(cd "$(dirname "$0")" && pwd)"
source "$OPS_DIR/common.sh"

VERSION=0.5.19
case "$(uname -m)" in
  arm64)  ARCH=arm64;  SHA=83c521ee9d024e3edce9c96c53ec2c9bbda252e935638b1b61dfdd861635c227 ;;
  x86_64) ARCH=x86_64; SHA=7e5f1d1d98645d6d7c60570a99f9dd720e92f9818478d20e1954b2ba67190b66 ;;
  *) die "unsupported architecture $(uname -m)" ;;
esac
[[ $(uname -s) == Darwin ]] || die "this script installs the macOS build"

if [[ -x $LITESTREAM_BIN ]] && "$LITESTREAM_BIN" version 2>/dev/null | grep -q "$VERSION"; then
  echo "litestream $VERSION already installed at $LITESTREAM_BIN"
  exit 0
fi

tarball="litestream-$VERSION-darwin-$ARCH.tar.gz"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
curl -fsSL -o "$tmp/$tarball" \
  "https://github.com/benbjohnson/litestream/releases/download/v$VERSION/$tarball"
echo "$SHA  $tmp/$tarball" | shasum -a 256 -c - >/dev/null || die "checksum mismatch for $tarball"
tar -xzf "$tmp/$tarball" -C "$tmp" litestream
mkdir -p "$(dirname "$LITESTREAM_BIN")"
install -m 755 "$tmp/litestream" "$LITESTREAM_BIN"
echo "installed litestream $VERSION to $LITESTREAM_BIN"
