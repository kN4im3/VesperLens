#!/usr/bin/env bash
# Build release archives of vesperlens-mcp for every supported platform.
#
#   mcp/scripts/package.sh <version> <output-dir>
#
# <version> is a bare semver such as 1.2.3 or 1.2.3-rc.1 (no leading "v"). It is embedded in the binary
# (`vesperlens-mcp --version`) and used in the archive names. A SHA256SUMS file is written next to them.
set -euo pipefail

version="${1:-}"
outdir="${2:-}"
if [[ -z "$version" || -z "$outdir" ]]; then
  echo "usage: $0 <version> <output-dir>" >&2
  exit 2
fi
# The version ends up in linker flags and file names, so only accept a strict semver.
if [[ ! "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$ ]]; then
  echo "invalid version: '$version' (expected e.g. 1.2.3 or 1.2.3-rc.1)" >&2
  exit 2
fi

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
mkdir -p "$outdir"
outdir="$(cd "$outdir" && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

targets=(linux/amd64 linux/arm64 darwin/arm64 darwin/amd64 windows/amd64)

for target in "${targets[@]}"; do
  goos="${target%/*}"
  goarch="${target#*/}"
  name="vesperlens-mcp_${version}_${goos}_${goarch}"
  stage="$work/$name"
  mkdir -p "$stage"

  bin="vesperlens-mcp"
  [[ "$goos" == "windows" ]] && bin="vesperlens-mcp.exe"

  echo "building $name"
  (cd "$root/mcp" && CGO_ENABLED=0 GOOS="$goos" GOARCH="$goarch" \
    go build -trimpath -ldflags "-s -w -X main.version=${version}" -o "$stage/$bin" .)
  cp "$root/mcp/README.md" "$stage/README.md"
  cp "$root/LICENSE" "$stage/LICENSE"

  if [[ "$goos" == "windows" ]]; then
    (cd "$work" && zip -q -r "$outdir/$name.zip" "$name")
  else
    tar -C "$work" -czf "$outdir/$name.tar.gz" "$name"
  fi
done

(cd "$outdir" && sha256sum vesperlens-mcp_"${version}"_* > SHA256SUMS)
echo "wrote:"
ls -1 "$outdir"
