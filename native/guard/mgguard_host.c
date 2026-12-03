// 助手：按 MacGlass 的请求，给托盘应用（和自己同位数的）挂上「在应用线程里运行」的显示/位置钩子。
// 用法：mgguard32.exe / mgguard64.exe <MacGlass bridge 的 pid>；bridge 退出就跟着退出
#include "mgguard.h"
#include <stdlib.h>

#ifdef _WIN64
#define BITS L"64"
#else
#define BITS L"32"
#endif

typedef struct { DWORD pid; HANDLE proc; HWINEVENTHOOK h; } Hooked;
static Hooked hooked[64];
static int nHooked;

static void Prune(void) {
  for (int i = nHooked - 1; i >= 0; i--) {
    if (WaitForSingleObject(hooked[i].proc, 0) == WAIT_OBJECT_0) {
      UnhookWinEvent(hooked[i].h);
      CloseHandle(hooked[i].proc);
      hooked[i] = hooked[--nHooked];
    }
  }
}

int WINAPI wWinMain(HINSTANCE inst, HINSTANCE prev, PWSTR cmd, int show) {
  (void)inst; (void)prev; (void)show;
  DWORD ppid = (DWORD)wcstoul(cmd, NULL, 10);
  HANDLE parent = ppid ? OpenProcess(SYNCHRONIZE, FALSE, ppid) : NULL;
  if (!parent) return 1;
  wchar_t path[MAX_PATH];
  DWORD n = GetModuleFileNameW(NULL, path, MAX_PATH);
  while (n > 0 && path[n - 1] != L'\\') n--;
  path[n] = 0;
  lstrcatW(path, L"mgguard" BITS L".dll");
  HMODULE dll = LoadLibraryW(path);
  if (!dll) return 2;
  WINEVENTPROC proc = (WINEVENTPROC)(void *)GetProcAddress(dll, "MgWinEvent");
  if (!proc) proc = (WINEVENTPROC)(void *)GetProcAddress(dll, "MgWinEvent@28"); // 32 位 stdcall 的导出名
  if (!proc) proc = (WINEVENTPROC)(void *)GetProcAddress(dll, "_MgWinEvent@28");
  if (!proc) return 3;
  HANDLE map = CreateFileMappingW(INVALID_HANDLE_VALUE, NULL, PAGE_READWRITE, 0, 4096, MG_MAP_NAME);
  if (!map) return 4;
  MgShared *s = (MgShared *)MapViewOfFile(map, FILE_MAP_READ | FILE_MAP_WRITE, 0, 0, sizeof(MgShared));
  if (!s) return 5;
  HANDLE ev = CreateEventW(NULL, FALSE, FALSE, L"Local\\MacGlassGuardReq" BITS);
  if (!ev) return 6;
  HANDLE waits[2] = { parent, ev };
  for (;;) {
    DWORD r = MsgWaitForMultipleObjects(2, waits, FALSE, 10000, QS_ALLINPUT);
    if (r == WAIT_OBJECT_0) break;
    if (r == WAIT_OBJECT_0 + 1) {
      LONG seq = s->hookReqSeq;
      DWORD pid = (DWORD)s->hookReqPid;
      int ok = 0;
      for (int i = 0; i < nHooked; i++) if (hooked[i].pid == pid) ok = 1;
      if (!ok && pid && nHooked < 64) {
        HANDLE ph = OpenProcess(SYNCHRONIZE, FALSE, pid);
        if (ph) {
          HWINEVENTHOOK h = SetWinEventHook(EVENT_OBJECT_SHOW, EVENT_OBJECT_LOCATIONCHANGE, dll, proc, pid, 0,
                                            WINEVENT_INCONTEXT | WINEVENT_SKIPOWNPROCESS);
          if (h) { hooked[nHooked].pid = pid; hooked[nHooked].proc = ph; hooked[nHooked].h = h; nHooked++; ok = 1; }
          else CloseHandle(ph);
        }
      }
#ifdef _WIN64
      s->ackOk64 = ok;
      InterlockedExchange(&s->ackSeq64, seq);
#else
      s->ackOk32 = ok;
      InterlockedExchange(&s->ackSeq32, seq);
#endif
    }
    if (r == WAIT_TIMEOUT) Prune();
    MSG m;
    while (PeekMessageW(&m, NULL, 0, 0, PM_REMOVE)) { TranslateMessage(&m); DispatchMessageW(&m); }
  }
  for (int i = 0; i < nHooked; i++) UnhookWinEvent(hooked[i].h);
  return 0;
}
