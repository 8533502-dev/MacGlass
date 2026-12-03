#!/bin/zsh
# 在 Mac 上打 Windows 安装包：dist/MacGlass-Setup-<版本>.exe
# electron-builder 自带的 makensis 是 Intel 版，M 芯片跑不了，换成 Homebrew 的原生 makensis（brew install makensis）。
# win32-bridge.exe 用仓库里现成的（Mac 编译不了 C#）。
set -e
cd "$(dirname "$0")/.."
NSIS_SHARE="$(brew --prefix makensis 2>/dev/null)/share/nsis"
[ -d "$NSIS_SHARE" ] || { echo "请先安装：brew install makensis" >&2; exit 1; }
CACHE=$(ls -d ~/Library/Caches/electron-builder/nsis-3.*/*/ 2>/dev/null | head -1)
DIR="$PWD/build/.nsis"
rm -rf "$DIR"; mkdir -p "$DIR/mac"
for f in "$NSIS_SHARE"/*; do ln -s "$f" "$DIR/$(basename "$f")"; done
ln -s "$(brew --prefix)/bin/makensis" "$DIR/mac/makensis"
[ -n "$CACHE" ] && [ -f "$CACHE/elevate.exe" ] && ln -s "$CACHE/elevate.exe" "$DIR/elevate.exe"
export ELECTRON_BUILDER_NSIS_DIR="$DIR"
npx electron-builder --win nsis --x64 --publish never
ls -la dist/*.exe
