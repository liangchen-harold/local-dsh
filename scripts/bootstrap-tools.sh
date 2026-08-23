#!/usr/bin/env bash
set -euo pipefail

target="${1:?target is required}"
build_dir="${2:?build directory is required}"
repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
runtime_dir="$repo_dir/apps/desktop/packaging/runtime"
runtime_package="$runtime_dir/package.json"
checksums="$runtime_dir/node-checksums.json"
tools_dir="$build_dir/tools/$target"
download_dir="$build_dir/downloads"

json_string() {
  local file="$1"
  local key="$2"
  sed -nE "s/^[[:space:]]*\"$key\"[[:space:]]*:[[:space:]]*\"([^\"]+)\".*/\1/p" "$file" | head -n 1
}

sha256_file() {
  local file="$1"
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$file" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$file" | awk '{print $1}'
  else
    echo "sha256sum or shasum is required" >&2
    return 1
  fi
}

node_version="$(json_string "$runtime_package" node)"
pnpm_spec="$(json_string "$runtime_package" packageManager)"
pnpm_version="${pnpm_spec#pnpm@}"

case "$target" in
  darwin-arm64|darwin-x64|linux-arm64|linux-x64|win32-arm64|win32-x64) ;;
  *) echo "unsupported target: $target" >&2; exit 1 ;;
esac

target_block="$(sed -nE "/\"$target\"[[:space:]]*:/,/^[[:space:]]*}/p" "$checksums")"
filename="$(printf '%s\n' "$target_block" | sed -nE 's/^[[:space:]]*"filename"[[:space:]]*:[[:space:]]*"([^"]+)".*/\1/p')"
expected_sha="$(printf '%s\n' "$target_block" | sed -nE 's/^[[:space:]]*"sha256"[[:space:]]*:[[:space:]]*"([^"]+)".*/\1/p')"

if [[ -z "$node_version" || -z "$pnpm_version" || -z "$filename" || -z "$expected_sha" ]]; then
  echo "failed to read pinned tool versions for $target" >&2
  exit 1
fi

node_dir="$tools_dir/node"
if [[ "$target" == win32-* ]]; then
  node_bin="$node_dir/node.exe"
else
  node_bin="$node_dir/bin/node"
fi

if [[ -x "$node_bin" ]] && [[ "$($node_bin --version)" == "v$node_version" ]]; then
  :
else
  mkdir -p "$download_dir" "$tools_dir"
  archive="$download_dir/$filename"
  if [[ ! -f "$archive" ]]; then
    echo "Downloading Node.js v$node_version for $target"
    curl -fL --retry 3 --output "$archive.part" "https://nodejs.org/dist/v$node_version/$filename"
    mv "$archive.part" "$archive"
  fi
  actual_sha="$(sha256_file "$archive")"
  if [[ "$actual_sha" != "$expected_sha" ]]; then
    echo "Node archive checksum mismatch: expected $expected_sha, got $actual_sha" >&2
    exit 1
  fi
  partial="$tools_dir/.node-partial-$$"
  rm -rf "$partial"
  mkdir -p "$partial"
  case "$filename" in
    *.zip)
      if ! command -v unzip >/dev/null 2>&1; then
        echo "unzip is required to extract $filename" >&2
        exit 1
      fi
      (cd "$download_dir" && unzip -q "$filename" -d "$partial")
      ;;
    *.tar.gz) (cd "$download_dir" && tar -xzf "$filename" -C "$partial") ;;
    *.tar.xz) (cd "$download_dir" && tar -xJf "$filename" -C "$partial") ;;
    *) echo "unsupported Node archive: $filename" >&2; exit 1 ;;
  esac
  extracted="$(find "$partial" -mindepth 1 -maxdepth 1 -type d | head -n 1)"
  rm -rf "$node_dir"
  mv "$extracted" "$node_dir"
  rm -rf "$partial"
fi

pnpm_dir="$tools_dir/pnpm"
pnpm_cli="$pnpm_dir/node_modules/pnpm/bin/pnpm.cjs"
if [[ -f "$pnpm_cli" ]] && [[ "$($node_bin "$pnpm_cli" --version)" == "$pnpm_version" ]]; then
  :
else
  echo "Installing repository-private pnpm $pnpm_version"
  rm -rf "$pnpm_dir"
  npm_cli="$node_dir/lib/node_modules/npm/bin/npm-cli.js"
  if [[ "$target" == win32-* ]]; then
    npm_cli="$node_dir/node_modules/npm/bin/npm-cli.js"
  fi
  "$node_bin" "$npm_cli" install --ignore-scripts --no-audit --no-fund --prefix "$pnpm_dir" "pnpm@$pnpm_version"
fi

mkdir -p "$tools_dir"
printf '{\n  "node": "%s",\n  "pnpm": "%s",\n  "target": "%s"\n}\n' "$node_version" "$pnpm_version" "$target" > "$tools_dir/.installed.json"
echo "Tools ready: Node v$node_version, pnpm $pnpm_version ($target)"
