#!/bin/zsh
set -eu
root=${0:A:h:h}
out=${1:-build}
bundle="${out:A}/Prompt Keeper.app"
contents="$bundle/Contents"
web="$contents/Resources/prompt-keeper"
mkdir -p "$contents/MacOS" "$web/data" "$web/vendor"
zsh "$root/desktop/build-native.zsh" "$contents/MacOS"
cp -X "$root/desktop/Info.plist" "$contents/Info.plist"
cp -X "$root/PromptKeeper.icns" "$contents/Resources/PromptKeeper-Blue.icns"
while IFS= read -r asset; do
  cp -X "$root/$asset" "$web/$asset"
done < "$root/desktop/web-files.txt"
if [[ -n ${PROMPT_KEEPER_BUNDLED_NODE:-} ]]; then
  mkdir -p "$contents/Resources/runtime"
  cp -X "$PROMPT_KEEPER_BUNDLED_NODE" "$contents/Resources/runtime/node"
  cp -X "${PROMPT_KEEPER_BUNDLED_NODE:h}/LICENSE" "$contents/Resources/runtime/LICENSE"
  codesign --force --sign - "$contents/Resources/runtime/node"
fi
mkdir -p "$contents/Resources/Browser Extension"
cp -X "$root"/extension/* "$contents/Resources/Browser Extension/"
codesign --force --sign - "$bundle"
codesign --verify --deep --strict "$bundle"
"$contents/MacOS/Prompt Keeper" --self-test
