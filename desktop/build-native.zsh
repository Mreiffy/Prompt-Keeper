#!/bin/zsh
set -eu

if [[ $# -ne 1 ]]; then
  print -u2 "Usage: $0 OUTPUT_DIRECTORY"
  exit 2
fi
script_dir=${0:A:h}
mkdir -p "$1"
compile() {
  xcrun swiftc -O -target "$1-apple-macos12.0" -framework AppKit -framework WebKit -framework Carbon \
    "$script_dir/Launcher.swift" -o "$2"
}
if [[ ${PROMPT_KEEPER_UNIVERSAL:-0} == 1 ]]; then
  scratch=$(mktemp -d)
  trap 'rm -rf "$scratch"' EXIT
  compile arm64 "$scratch/arm64"
  compile x86_64 "$scratch/x86_64"
  xcrun lipo -create "$scratch/arm64" "$scratch/x86_64" -output "$1/Prompt Keeper"
else
  compile "$(uname -m)" "$1/Prompt Keeper"
fi
