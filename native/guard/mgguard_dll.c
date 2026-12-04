// 在应用自己的线程里（WINEVENT_INCONTEXT）收到「窗口显示 / 位置变化」：
// MacGlass 正在接管这个应用的右键菜单时，把它刚弹出来的菜单窗口当场挪到屏幕外。
// 这时窗口还没画出第一帧，所以原菜单一帧都不会露出来（以前在 MacGlass 进程里收通知要晚 16ms，会闪一下）。
#include "mgguard.h"

static MgShared *sh;
static DWORD lastTry;

static MgShared *S(void) {
  if (sh) return sh;
  DWORD now = GetTickCount();
  if (lastTry && now - lastTry < 2000) return NULL;
  lastTry = now ? now : 1;
  HANDLE h = OpenFileMappingW(FILE_MAP_READ | FILE_MAP_WRITE, FALSE, MG_MAP_NAME);
  if (!h) return NULL;
  MgShared *p = (MgShared *)MapViewOfFile(h, FILE_MAP_READ | FILE_MAP_WRITE, 0, 0, sizeof(MgShared));
  CloseHandle(h);
  if (p && p->magic != MG_MAGIC) { UnmapViewOfFile(p); return NULL; }
  sh = p;
  return sh;
}

static int StartsWith(const wchar_t *s, const wchar_t *p) {
  while (*p) { if (*s++ != *p++) return 0; }
  return 1;
}

static int IsWinUI(const wchar_t *c) {
  return StartsWith(c, L"WinUI") || StartsWith(c, L"Microsoft.UI") || StartsWith(c, L"Windows.UI");
}

static int FindSlot(MgShared *s, LONG hw, LONG gen) {
  for (int i = 0; i < MG_SLOTS; i++)
    if (s->slot[i].hwnd == hw && s->slot[i].gen == gen) return i;
  return -1;
}

__declspec(dllexport) void CALLBACK MgWinEvent(HWINEVENTHOOK hook, DWORD ev, HWND w, LONG obj, LONG child, DWORD tid, DWORD t) {
  (void)hook; (void)tid; (void)t;
  if (obj != OBJID_WINDOW || child != CHILDID_SELF || !w) return;
  if (ev != EVENT_OBJECT_SHOW && ev != EVENT_OBJECT_LOCATIONCHANGE) return;
  MgShared *s = S();
  if (!s) return;
  LONG pid = s->armPid;
  if (!pid) return;
  if ((LONG)(GetTickCount() - (DWORD)s->armDeadline) > 0) return;
  DWORD wp = 0;
  GetWindowThreadProcessId(w, &wp);
  if ((LONG)wp != pid) return;
  if (GetAncestor(w, GA_ROOT) != w || !IsWindowVisible(w)) return;
  RECT r;
  if (!GetWindowRect(w, &r) || r.left <= -20000) return;
  LONG gen = s->armGen;
  LONG hw = (LONG)(LONG_PTR)w;
  int slot = FindSlot(s, hw, gen);
  wchar_t cls[64];
  cls[0] = 0;
  GetClassNameW(w, cls, 64);
  if (ev == EVENT_OBJECT_LOCATIONCHANGE && slot >= 0) {
    // 我们这次藏过的：应用自己又把它挪回屏幕上了（罗技会挪两次），记下新位置再挪走
  } else {
    // 显示出来时还停在屏幕外（上次被藏过、应用复用同一个菜单窗口，比如抖音），显示后才自己挪进屏幕：
    // 挪进来的这一下也按「新出现的菜单」处理，下面同样只认像菜单的弹出窗口
    // 只拦像菜单的弹出窗口：不带标题栏、不是子窗口、不太大；提示框、输入法、Chromium 的隐藏窗口不碰
    LONG st = GetWindowLongW(w, GWL_STYLE);
    if (st & WS_CHILD) return;
    if ((st & WS_CAPTION) == WS_CAPTION) return;
    if (!(st & WS_POPUP) && !IsWinUI(cls)) return;
    if (r.right - r.left > 1200 || r.bottom - r.top > 1800) return;
    if (StartsWith(cls, L"tooltips") || StartsWith(cls, L"IME") || StartsWith(cls, L"MSCTFIME")) return;
    // Electron/Chromium 的菜单是置顶的小弹窗；它们右键时冒出来的别的隐藏窗口不置顶，不碰（万一藏错，会话结束时 MacGlass 会放回原位）
    if (StartsWith(cls, L"Chrome_WidgetWin")) {
      if (!(GetWindowLongW(w, GWL_EXSTYLE) & WS_EX_TOPMOST)) return;
      if (r.right - r.left > 800 || r.bottom - r.top > 1400) return;
    }
    if (slot < 0) {
      slot = (int)((DWORD)InterlockedIncrement(&s->nextSlot) % MG_SLOTS);
      s->slot[slot].gen = 0;
      s->slot[slot].hwnd = hw;
    }
  }
  s->slot[slot].x = r.left;
  s->slot[slot].y = r.top;
  s->slot[slot].gen = gen;
  InterlockedIncrement(&s->hidCount);
  SetWindowPos(w, NULL, -32000, -32000, 0, 0,
               SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | (IsWinUI(cls) ? SWP_NOSENDCHANGING : 0));
}

BOOL WINAPI DllMain(HINSTANCE h, DWORD reason, LPVOID r) {
  (void)r;
  if (reason == DLL_PROCESS_ATTACH) DisableThreadLibraryCalls(h);
  return TRUE;
}
