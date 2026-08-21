#!/usr/bin/env bash
set -euo pipefail

platform="$(uname -s | tr '[:upper:]' '[:lower:]')"
arch="$(uname -m | tr '[:upper:]' '[:lower:]')"

case "$platform" in
  darwin) platform=darwin ;;
  linux) platform=linux ;;
  mingw*|msys*|cygwin*) platform=win32 ;;
  *) echo "unsupported host platform: $platform" >&2; exit 1 ;;
esac

case "$arch" in
  x86_64|amd64) arch=x64 ;;
  aarch64|arm64) arch=arm64 ;;
  *) echo "unsupported host architecture: $arch" >&2; exit 1 ;;
esac

printf '%s-%s\n' "$platform" "$arch"
