#!/bin/zsh
set -eu
umask 077
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
contents="${0:A:h:h}"
app_dir="$contents/Resources/prompt-keeper"
node_bin="$contents/Resources/runtime/node"
[[ -x "$node_bin" ]] || node_bin="$(command -v node)"
export PROMPT_KEEPER_HOST=127.0.0.1
export PROMPT_KEEPER_DATA_DIR="${PROMPT_KEEPER_DATA_DIR:-$HOME/Library/Application Support/Prompt Keeper/data}"
export PROMPT_KEEPER_WORKDIR="${PROMPT_KEEPER_WORKDIR:-$HOME}"
exec "$node_bin" "$app_dir/server.mjs" --open
