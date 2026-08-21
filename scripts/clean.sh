#!/usr/bin/env bash
set -euo pipefail

repo="$(cd "${1:?repository path is required}" && pwd)"
target="${2:?target is required}"
scope="${3:?clean scope is required}"

case "$target" in
  darwin-arm64|darwin-x64|linux-arm64|linux-x64|win32-arm64|win32-x64) ;;
  *) echo "refusing to clean unknown target: $target" >&2; exit 1 ;;
esac

remove_generated() {
  local path="$1"
  case "$path" in
    "$repo/.build"|"$repo/.build/"*|"$repo/dist"|"$repo/src-tauri/target") ;;
    *) echo "refusing to clean path outside generated project directories: $path" >&2; exit 1 ;;
  esac
  rm -rf -- "$path"
}

case "$scope" in
  runtime)
    remove_generated "$repo/.build/runtime/$target"
    remove_generated "$repo/.build/llama/$target"
    ;;
  tools)
    remove_generated "$repo/.build/tools/$target"
    ;;
  all)
    remove_generated "$repo/.build"
    remove_generated "$repo/dist"
    remove_generated "$repo/src-tauri/target"
    ;;
  *) echo "unknown clean scope: $scope" >&2; exit 1 ;;
esac
