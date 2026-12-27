#!/usr/bin/env bash
set -euo pipefail

case "$(uname -m)" in
  arm64) arch=arm64 ;;
  x86_64) arch=x64 ;;
  *) printf '%s\n' 'Unsupported macOS architecture.' >&2; exit 1 ;;
esac
[[ $(uname -s) == Darwin ]] || { printf '%s\n' 'This installer requires macOS.' >&2; exit 1; }
asset="bang-viec-macos-$arch.tar.gz"
base='https://github.com/ho-doan/bang-viec/releases'
if [[ -n ${BANGVIEC_VERSION:-} ]]; then
  [[ $BANGVIEC_VERSION =~ ^v[0-9]+\.[0-9]+\.[0-9]+([.-][a-zA-Z0-9.-]+)?$ ]] || exit 2
  base="$base/download/$BANGVIEC_VERSION"
else
  base="$base/latest/download"
fi
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
source_dir="${BANGVIEC_ASSET_DIR:-$(cd -- "$(dirname -- "$0")" && pwd)}"
if [[ -f "$source_dir/$asset" && -f "$source_dir/$asset.sha256" ]]; then
  cp -- "$source_dir/$asset" "$source_dir/$asset.sha256" "$scratch/"
elif command -v gh >/dev/null && gh auth status >/dev/null 2>&1; then
  if [[ -n ${BANGVIEC_VERSION:-} ]]; then
    gh release download "$BANGVIEC_VERSION" --repo ho-doan/bang-viec --pattern "$asset" --pattern "$asset.sha256" --dir "$scratch"
  else
    gh release download --repo ho-doan/bang-viec --pattern "$asset" --pattern "$asset.sha256" --dir "$scratch"
  fi
else
  curl -fLSs "$base/$asset" -o "$scratch/$asset"
  curl -fLSs "$base/$asset.sha256" -o "$scratch/$asset.sha256"
fi
expected=$(tr -d '\r\n' < "$scratch/$asset.sha256")
actual=$(shasum -a 256 "$scratch/$asset" | awk '{print $1}')
[[ $expected == "$actual" ]] || { printf '%s\n' 'Release checksum does not match.' >&2; exit 1; }
mkdir -p "$scratch/extract"
tar -xzf "$scratch/$asset" -C "$scratch/extract"
install_dir="${BANGVIEC_INSTALL_DIR:-$HOME/Library/Application Support/BangViec}"
link_dir="$HOME/.local/bin"
mkdir -p "$install_dir" "$link_dir"
cp -R "$scratch/extract/." "$install_dir/"
chmod +x "$install_dir/bang-viec-cli" "$install_dir/bangviec-mcp"
for executable in bang-viec-cli bangviec-mcp; do
  if [[ -L "$link_dir/$executable" && $(readlink "$link_dir/$executable") == "$install_dir/$executable" ]]; then continue; fi
  if [[ -e "$link_dir/$executable" || -L "$link_dir/$executable" ]]; then
    printf 'Existing command kept: %s\n' "$link_dir/$executable" >&2
  else
    ln -s "$install_dir/$executable" "$link_dir/$executable"
  fi
done
printf 'Installed %s\nAdd %s to PATH if needed. Run bang-viec-cli run from your project.\n' "$install_dir" "$link_dir"
