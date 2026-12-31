#!/usr/bin/env bash
set -euo pipefail

SOPS_VERSION=v3.13.3

case "$(uname -m)" in
  x86_64) platform=linux.amd64 checksum=e5bec3346a873ae91d871550f3e698c1aad962aff462a080e40f25fde17fef6b ;;
  aarch64) platform=linux.arm64 checksum=53b0abacd38ef1b12a66d6c100956691b9cefce018d91f81e73ddf7438b94d77 ;;
  *) echo "No pinned sops binary for $(uname -m)" >&2 && exit 1 ;;
esac

sops="$(mktemp)"
trap 'rm -f "$sops"' EXIT

curl -fsSL --retry 3 -o "$sops" "https://github.com/getsops/sops/releases/download/$SOPS_VERSION/sops-$SOPS_VERSION.$platform"
echo "$checksum  $sops" | sha256sum --check --status || { echo "The sops download does not match its checksum" >&2; exit 1; }
chmod +x "$sops"

"$sops" decrypt --output-type json --output secrets/config.json secrets/config.production.enc.json

corepack yarn install --immutable
corepack yarn build
corepack yarn db:migrate
