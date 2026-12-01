#!/bin/zsh

set -u

export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

HOST="127.0.0.1"
PORT="${PROMPT_KEEPER_PORT:-5179}"
URL="http://${HOST}:${PORT}/"
API_URL="${URL}api/health"

APP_CONTENTS="$(cd "$(dirname "$0")/.." && pwd)"
APP_DIR="${APP_CONTENTS}/Resources/prompt-keeper"
DATA_DIR="${HOME}/Library/Application Support/Prompt Keeper/data"
LOG_DIR="${HOME}/Library/Logs/Prompt Keeper"
LOG_FILE="${LOG_DIR}/server.log"
SERVER_PID=""

NODE_BIN="$HOME/.local/bin/node"
if [ ! -x "$NODE_BIN" ]; then
  for candidate in "$HOME/.local/bin/node" /opt/homebrew/bin/node /usr/local/bin/node /usr/bin/node node; do
    if command -v "$candidate" >/dev/null 2>&1; then
      NODE_BIN="$(command -v "$candidate")"
      break
    elif [ -x "$candidate" ]; then
      NODE_BIN="$candidate"
      break
    fi
  done
fi

mkdir -p "$DATA_DIR" "$LOG_DIR"

is_prompt_keeper_running() {
  curl -fsS "$API_URL" 2>/dev/null | grep -q '"private-desktop"'
}

if ! is_prompt_keeper_running; then
  if [ ! -d "$APP_DIR" ] || [ ! -f "$APP_DIR/server.mjs" ]; then
    osascript -e 'display alert "Prompt Keeper is missing its app files." message "Recreate the Desktop app from Codex." as critical' >/dev/null 2>&1
    exit 1
  fi

  if [ ! -x "$NODE_BIN" ]; then
    osascript -e 'display alert "Node.js was not found." message "Prompt Keeper needs Node.js to run the local server." as critical' >/dev/null 2>&1
    exit 1
  fi

  cd "$APP_DIR" || exit 1
  PROMPT_KEEPER_HOST="$HOST" \
    PORT="$PORT" \
    PROMPT_KEEPER_PORT="$PORT" \
    PROMPT_KEEPER_DATA_DIR="$DATA_DIR" \
    PROMPT_KEEPER_WORKDIR="$HOME" \
    nohup "$NODE_BIN" "$APP_DIR/server.mjs" >> "$LOG_FILE" 2>&1 &
  SERVER_PID="$!"

  for _ in {1..50}; do
    if is_prompt_keeper_running; then
      break
    fi
    sleep 0.1
  done
fi

if is_prompt_keeper_running; then
  open "$URL"
  if [ -n "$SERVER_PID" ]; then
    wait "$SERVER_PID"
  fi
else
  osascript -e 'display alert "Prompt Keeper did not start." message "Check ~/Library/Logs/Prompt Keeper/server.log for details." as critical' >/dev/null 2>&1
  exit 1
fi
