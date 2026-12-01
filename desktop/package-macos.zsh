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
cp -X "$root"/{index.html,styles.css,app.js,appearance.js,template.js,mcp.mjs,vault.js,vault-crypto.js,vault-format.js,icon.svg,server.mjs,storage.mjs,vault-store.mjs,package.json} "$web/"
cp -X "$root/data/suggestions.json" "$web/data/"
cp -X "$root"/vendor/{lucide.min.js,lucide.LICENSE,diff-9.0.0.min.js,diff-LICENSE} "$web/vendor/"
mkdir -p "$contents/Resources/Browser Extension"
cp -X "$root"/extension/* "$contents/Resources/Browser Extension/"
codesign --force --sign - "$bundle"
codesign --verify --strict "$bundle"
"$contents/MacOS/Prompt Keeper" --self-test
