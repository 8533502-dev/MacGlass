// MacGlass 托盘菜单防闪：和 win32-bridge（C#）共用的一块共享内存。字段全是 32 位，32/64 位进程看到的布局一样
#pragma once
#include <windows.h>

#define MG_MAGIC 0x4D474744
#define MG_SLOTS 32
#define MG_MAP_NAME L"Local\\MacGlassPopupGuard"

typedef struct {
  volatile LONG hwnd; // HWND 低 32 位（32/64 位进程通用）
  volatile LONG x, y; // 应用原本要放的位置（物理像素）
  volatile LONG gen;  // 哪一次右键（armGen）
} MgSlot;

typedef struct {
  volatile LONG magic;
  volatile LONG armPid;      // 正在右键的应用；0 = 不拦
  volatile LONG armDeadline; // GetTickCount 到这个时刻为止
  volatile LONG armGen;
  volatile LONG hookReqPid;  // 请助手给这个进程挂钩子
  volatile LONG hookReqSeq;
  volatile LONG ackSeq32, ackOk32; // 32 位助手的回执
  volatile LONG ackSeq64, ackOk64; // 64 位助手的回执
  volatile LONG nextSlot;
  volatile LONG hidCount;    // 诊断：一共藏过几次
  MgSlot slot[MG_SLOTS];
} MgShared;
