#!/bin/zsh
# 在 Mac 上用 zig 交叉编译四个文件到 services/：mgguard32/64.dll（钩子）和 mgguard32/64.exe（助手）
set -e
cd "${0:A:h}"
ZIG="${0:A:h}/../../../工具/zig/zig"
OUT=../../services
export ZIG_GLOBAL_CACHE_DIR="${0:A:h}/../../../工具/zig-cache" ZIG_LOCAL_CACHE_DIR="${0:A:h}/../../../工具/zig-cache"
for a in x86_64:64 x86:32; do
  t=${a%%:*}; b=${a##*:}
  "$ZIG" cc -target $t-windows-gnu -O2 -s -shared -o $OUT/mgguard$b.dll mgguard_dll.c -luser32 -lkernel32
  "$ZIG" cc -target $t-windows-gnu -O2 -s -municode -Wl,--subsystem,windows -o $OUT/mgguard$b.exe mgguard_host.c -luser32 -lkernel32
done
rm -f $OUT/mgguard*.lib(N) $OUT/mgguard*.pdb(N)
ls -la $OUT/mgguard*
