#!/bin/zsh
# 在 Mac 上编译 services/win32-bridge.exe。
# .NET SDK 的位置：环境变量 MACGLASS_DOTNET（目录里有 sdk/dotnet），或写在 scripts/.local-env.sh 里（不进 git）
set -e
cd "$(dirname "$0")/.."
[ -f scripts/.local-env.sh ] && source scripts/.local-env.sh
DN="${MACGLASS_DOTNET:-$HOME/.dotnet-macglass}"
export DOTNET_ROOT="$DN/sdk" DOTNET_CLI_HOME="$DN/home" NUGET_PACKAGES="$DN/nuget" DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1
LOG=$(mktemp)
# 编译失败要停下：以前错误被 grep || true 吞掉，bin 里旧的 exe 照样被拷过去，还显示「已更新」
set +e
"$DN/sdk/dotnet" build native/bridge/win32-bridge.csproj -c Release -nologo -v quiet > "$LOG" 2>&1
RC=$?
set -e
grep -E "error|warn|Warn|Error|->" "$LOG" || true
rm -f "$LOG"
if [ $RC -ne 0 ]; then echo "编译失败，services/win32-bridge.exe 没有更新"; exit 1; fi
test -f native/bridge/bin/win32-bridge.exe
cp native/bridge/bin/win32-bridge.exe services/win32-bridge.exe
node scripts/bridge-src-hash.js --write
echo "已更新 services/win32-bridge.exe"
