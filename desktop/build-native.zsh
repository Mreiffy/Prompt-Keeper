#!/bin/zsh
set -eu

if [[ $# -ne 1 ]]; then
  print -u2 "Usage: $0 OUTPUT_DIRECTORY"
  exit 2
fi
script_dir=${0:A:h}
mkdir -p "$1"
xcrun swiftc -O -target "$(uname -m)-apple-macos12.0" \
  -framework AppKit -framework WebKit -framework Carbon \
  "$script_dir/Launcher.swift" -o "$1/Prompt Keeper"
