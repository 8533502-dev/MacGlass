using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Automation;

namespace MacGlassBridge
{
    // 托盘图标点击之后的菜单，做成和 macOS 菜单栏一样（菜单栏用和苹果菜单同一个组件画）：
    //  1. 转发点击前装 WinEvent 钩子（这个进程的 EVENT_SYSTEM_MENUPOPUPSTART / EVENT_OBJECT_SHOW），应用弹出的东西一出现就设成全透明并挪到屏幕外。
    //     右键：任何新弹出的顶层窗口（#32768、WinForms/WPF/Qt 菜单）；左键：只管 #32768（左键本来是打开应用）。
    //  2. 后台线程读菜单项：#32768 用 MN_GETHMENU + GetMenuItemInfo（自绘项没字时用 UI Automation 的名字补）；其他弹窗用 UI Automation 的 MenuItem。
    //  3. 读到了：发 menu 事件给菜单栏画；装 WH_MOUSE_LL 钩子——鼠标移动发 menu-mouse（菜单栏据此高亮），在我们菜单里的按下/抬起吞掉
    //     （不让应用的菜单循环当成「点了外面」关掉），抬起时发 menu-click，菜单栏算出点的是哪一项再发 menu-select 回来。
    //     选择：#32768 用 MN_SELECTITEM + MN_DBLCLK（不行再补回车）；UIA 用 Invoke / Toggle；子菜单 Expand 后再读。
    //     点了菜单和图标以外的地方：关掉应用的菜单。键盘照常交给应用的菜单，高亮同步回来。
    //  4. 读不出来：把应用自己的弹窗恢复显示、挪到图标下面。
    //  5. 右键 350ms 内什么都没弹：发 menu-none，菜单栏显示 MacGlass 自己的菜单（打开 / 在菜单栏中隐藏 / 退出）。
    //  每次会话结束发一条 diag 事件（主进程写进诊断日志）。
    partial class Program
    {
        static partial class TrayHost
        {
            delegate bool EnumWndFn(IntPtr hWnd, IntPtr lParam);
            delegate void WinEventFn(IntPtr hook, uint ev, IntPtr hwnd, int idObject, int idChild, uint thread, uint time);
            delegate IntPtr HookFn(int code, IntPtr wParam, IntPtr lParam);

            [StructLayout(LayoutKind.Sequential)]
            struct RECTI { public int Left, Top, Right, Bottom; }
            [StructLayout(LayoutKind.Sequential)]
            struct POINTI { public int X, Y; }
            [DllImport("user32.dll")] static extern bool ScreenToClient(IntPtr h, ref POINTI p);
            [DllImport("user32.dll")] static extern bool GetLayeredWindowAttributes(IntPtr h, out uint key, out byte alpha, out uint flags);
            [StructLayout(LayoutKind.Sequential)]
            struct MENUITEMINFOW
            {
                public int cbSize; public uint fMask; public uint fType; public uint fState; public uint wID;
                public IntPtr hSubMenu; public IntPtr hbmpChecked; public IntPtr hbmpUnchecked; public IntPtr dwItemData;
                public IntPtr dwTypeData; public uint cch; public IntPtr hbmpItem;
            }

            [DllImport("user32.dll")] static extern bool EnumWindows(EnumWndFn fn, IntPtr lParam);
            [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr hWnd, StringBuilder sb, int max);
            [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hWnd);
            [DllImport("user32.dll", EntryPoint = "GetWindowRect")] static extern bool GetWindowRectRaw(IntPtr hWnd, out RECTI r);
            // 钩子已经替应用把菜单挪到屏幕外、MacGlass 还没接手时：按应用原本要放的位置算（判断像不像菜单、记原位都用这个）
            static bool GetWindowRect(IntPtr w, out RECTI r)
            {
                if (!GetWindowRectRaw(w, out r)) return false;
                if (r.Left <= -20000)
                {
                    var s = session;
                    int x, y;
                    if (s != null && !s.Info.ContainsKey(w) && Guard.TryOrig(w, out x, out y))
                    {
                        int wd = r.Right - r.Left, ht = r.Bottom - r.Top;
                        r.Left = x; r.Top = y; r.Right = x + wd; r.Bottom = y + ht;
                    }
                }
                return true;
            }
            [DllImport("user32.dll")] static extern int GetWindowLongW(IntPtr hWnd, int index);
            [DllImport("user32.dll")] static extern int SetWindowLongW(IntPtr hWnd, int index, int value);
            [DllImport("user32.dll")] static extern int GetMenuItemCount(IntPtr hMenu);
            [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool GetMenuItemInfoW(IntPtr hMenu, uint item, bool byPos, ref MENUITEMINFOW mii);
            [DllImport("user32.dll")] static extern bool GetCursorPos(out POINTI p);
            [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
            [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hWnd);
            [DllImport("user32.dll")] static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool attach);
            [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
            [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);
            [DllImport("user32.dll", EntryPoint = "SystemParametersInfoW")] static extern bool SpiGetBool(uint action, uint param, out int value, uint winIni);
            [DllImport("user32.dll", EntryPoint = "SystemParametersInfoW")] static extern bool SpiSetBool(uint action, uint param, IntPtr value, uint winIni);
            [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hWnd, int cmd);
            [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hWnd, uint cmd);
            [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr hWnd, uint flags);
            [DllImport("user32.dll")] static extern IntPtr SetWinEventHook(uint evMin, uint evMax, IntPtr hmod, WinEventFn fn, uint pid, uint tid, uint flags);
            [DllImport("user32.dll")] static extern bool UnhookWinEvent(IntPtr hook);
            [DllImport("user32.dll")] static extern IntPtr SetWindowsHookExW(int id, HookFn fn, IntPtr hmod, uint tid);
            [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(IntPtr hook);
            [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr hook, int code, IntPtr wParam, IntPtr lParam);
            [DllImport("user32.dll")] static extern bool RedrawWindow(IntPtr hWnd, IntPtr rect, IntPtr rgn, uint flags);
            [DllImport("oleacc.dll")] static extern int AccessibleObjectFromWindow(IntPtr hwnd, uint id, ref Guid iid, [MarshalAs(UnmanagedType.Interface)] out object obj);
            [DllImport("oleacc.dll")] static extern int AccessibleChildren(IAcc container, int start, int count, [Out, MarshalAs(UnmanagedType.LPArray, SizeParamIndex = 2)] object[] children, out int obtained);

            // MSAA 的 IAccessible（按 vtable 顺序声明；Qt 5 只实现了 MSAA）
            [ComImport, Guid("618736E0-3C3D-11CF-810C-00AA00389B71"), InterfaceType(ComInterfaceType.InterfaceIsDual)]
            interface IAcc
            {
                [return: MarshalAs(UnmanagedType.IDispatch)] object get_accParent();
                int get_accChildCount();
                [return: MarshalAs(UnmanagedType.IDispatch)] object get_accChild(object child);
                string get_accName(object child);
                string get_accValue(object child);
                string get_accDescription(object child);
                object get_accRole(object child);
                object get_accState(object child);
                string get_accHelp(object child);
                int get_accHelpTopic(out string file, object child);
                string get_accKeyboardShortcut(object child);
                object get_accFocus();
                object get_accSelection();
                string get_accDefaultAction(object child);
                void accSelect(int flags, object child);
                void accLocation(out int l, out int t, out int w, out int h, object child);
                object accNavigate(int dir, object start);
                object accHitTest(int x, int y);
                void accDoDefaultAction(object child);
                void put_accName(object child, string name);
                void put_accValue(object child, string value);
            }
            class MsaaRef { public IAcc Acc; public int Child; }
            class HiddenInfo { public int ExStyle; public RECTI Rect; public bool AddedLayered; public bool AlphaSet; }
            static readonly Guid IID_IAccessible = new Guid("618736E0-3C3D-11CF-810C-00AA00389B71");
            const uint OBJID_CLIENT = 0xFFFFFFFC;
            const uint SWP_FRAMECHANGED = 0x20;
            const uint RDW_INVALIDATE = 0x1, RDW_ERASE = 0x4, RDW_ALLCHILDREN = 0x80, RDW_UPDATENOW = 0x100, RDW_FRAME = 0x400;

            const uint MN_GETHMENU = 0x01E1, MN_SELECTITEM = 0x01E5, MN_DBLCLK = 0x01F1;
            const uint WM_KEYDOWN = 0x0100, WM_KEYUP = 0x0101, WM_CANCELMODE = 0x001F, WM_CLOSE_MSG = 0x0010;
            const int VK_ESCAPE = 0x1B, VK_RETURN = 0x0D, VK_RIGHT = 0x27;
            const int GWL_STYLE = -16, GWL_EXSTYLE = -20;
            const int WS_CAPTION = 0x00C00000, WS_EX_LAYERED_I = 0x80000;
            const uint MIIM_STATE = 0x1, MIIM_ID = 0x2, MIIM_SUBMENU = 0x4, MIIM_STRING = 0x40, MIIM_FTYPE = 0x100;
            const uint MFT_RADIOCHECK = 0x200, MFT_SEPARATOR = 0x800;
            const uint MFS_GRAYED = 0x3, MFS_CHECKED = 0x8, MFS_HILITE = 0x80, MFS_DEFAULT = 0x1000;
            const uint SPI_GETMENUANIMATION = 0x1002, SPI_SETMENUANIMATION = 0x1003;
            const uint SWP_NOZORDER = 0x4;
            const uint EVENT_SYSTEM_MENUPOPUPSTART = 0x0006, EVENT_OBJECT_SHOW = 0x8002, EVENT_OBJECT_LOCATIONCHANGE = 0x800B;
            const int WH_MOUSE_LL = 14;
            const int MSG_READ_DONE = 1, MSG_OUTSIDE = 2, MSG_ICON_CLICK = 3, MSG_UIA_DONE = 4, MSG_SELECT_STEP = 5;

            class Session
            {
                public int ReadMs, ReadAt, ShownAt;
                public TIcon Icon; public string Button; public DateTime Start; public HashSet<IntPtr> PreVisible;
                public HashSet<uint> AppPids = new HashSet<uint>(); // 图标进程和它的子进程（菜单可能由子进程画）
                public int Phase; // 0 等待, 5 正在读, 1 我们的菜单开着, 2 显示应用原来的菜单, 4 正在执行选择
                public IntPtr Popup; public string PopupClass = ""; public string Method = "none"; public int ItemCount;
                public List<IntPtr> Hidden = new List<IntPtr>();
                public bool NativeSettle;
                public bool ForceNative; // 用户要看应用自己的完整菜单
                public bool DismissEscalating; // 应用自己的菜单正摆在图标下面：它自己再挪（抖音挪到鼠标上方）就马上摆回来
                public IntPtr HMenu;
                // 读到的每一项（UIA 的 AutomationElement 或 MSAA 的 MsaaRef），键是路径 "0" / "2,1"（序号含分隔线，和发出去的 items 一致）
                public Dictionary<string, object> ItemMap = new Dictionary<string, object>();
                public HashSet<string> Expanded = new HashSet<string>();
                public Dictionary<IntPtr, HiddenInfo> Info = new Dictionary<IntPtr, HiddenInfo>();
                public int ReadGen, ReadBudget, Tries; public DateTime ReadStart;
                public List<string> Names = new List<string>(); public string Restore = ""; public string Skipped = ""; public List<IntPtr> SkippedWnds = new List<IntPtr>();
                public DateTime SelectStart = DateTime.MinValue;
                public bool FallbackSent; public int AnchorX, AnchorY;
                public object Keep; // 延时重摆菜单的计时器，留个引用别被回收
                public List<int[]> MenuRects = new List<int[]>();
                public bool DownInside, SwallowUp;
                public string Select = ""; public string Fail = "";
                public int Hilite = -1;
                public DateTime CancelAt = DateTime.MinValue, SelectAt = DateTime.MinValue;
                public List<int> PendingPath; public int PendingStep; public IntPtr SubWnd;
                public DateTime LastMouseEmit = DateTime.MinValue; public int Replaced; public IntPtr PrevFg; public int ShowLag; public string HideTiming = ""; public int Rehid;
            }

            class ReadResult { public Session S; public int Gen; public string Method = "none"; public List<Dictionary<string, object>> Items; public IntPtr HMenu; public Dictionary<string, object> Map; public string Error = ""; public int Level; public string ParentKey = ""; public int Tries; public int Nodes = -1; public int ReadMs; }

            static Session session;
            static int savedMenuAnim = -1;
            static IntPtr winHookMenu = IntPtr.Zero, winHookShow = IntPtr.Zero, winHookLoc = IntPtr.Zero, mouseHook = IntPtr.Zero;
            static readonly List<IntPtr> familyHooks = new List<IntPtr>();
            static WinEventFn winEventFn;
            static HookFn mouseFn;
            static readonly System.Collections.Concurrent.ConcurrentQueue<ReadResult> readQueue = new System.Collections.Concurrent.ConcurrentQueue<ReadResult>();
            static int pendingOutsideX, pendingOutsideY; static string pendingOutsideButton = "left";

            static string ClassOf(IntPtr h)
            {
                var sb = new StringBuilder(64);
                GetClassNameW(h, sb, 64);
                return sb.ToString();
            }

            static uint PidOf(IntPtr h)
            {
                uint pid;
                GetWindowThreadProcessId(h, out pid);
                return pid;
            }

            static List<IntPtr> VisibleTopWindows(uint pid)
            {
                var list = new List<IntPtr>();
                EnumWindows((h, l) =>
                {
                    if (IsWindowVisible(h) && PidOf(h) == pid) list.Add(h);
                    return true;
                }, IntPtr.Zero);
                return list;
            }

            // 右键菜单收起、没选任何一项：应用的菜单弹出时抢走了前台，收起后前台落在它自己或桌面上。
            // 还给点之前的窗口（macOS 点状态栏图标不会换前台应用，左上角应用名也就不会跳）
            static void ScheduleFgRestore(Session s)
            {
                if (s.Button != "right" || s.Select.Length > 0 || s.PrevFg == IntPtr.Zero) return;
                IntPtr prev = s.PrevFg;
                if (!IsWindow(prev) || !IsWindowVisible(prev) || s.AppPids.Contains(PidOf(prev))) return;
                var ic = s.Icon;
                System.Threading.Timer t = null;
                t = new System.Threading.Timer((o) =>
                {
                    try
                    {
                        if (session != null && session != s) return; // 已经开始了新的一次右键（比如点了「完整菜单…」）：别把前台抢走
                        IntPtr fg = GetForegroundWindow();
                        if (fg == prev || !IsWindow(prev) || !IsWindowVisible(prev)) return;
                        string c = fg == IntPtr.Zero ? "" : ClassOf(fg);
                        bool lost = fg == IntPtr.Zero || PidOf(fg) == ic.Pid || c == "Progman" || c == "WorkerW" || c == "Shell_TrayWnd";
                        if (lost) GrantForeground(ic, prev);
                    }
                    catch { }
                    finally { if (t != null) t.Dispose(); }
                }, null, 150, System.Threading.Timeout.Infinite);
            }

            [DllImport("user32.dll")] static extern bool IsHungAppWindow(IntPtr h);

            static void GrantForeground(TIcon ic, IntPtr target)
            {
                try
                {
                    // 先无锁切前台：避免当前前台窗口卡死时 AttachThreadInput 把整个 tray-host 拖死
                    mouse_event(0x0001, 0, 0, 0, new UIntPtr(0x4D474D47));
                    AllowSetForegroundWindow(0xFFFFFFFF);
                    if (ic != null && ic.Pid != 0) AllowSetForegroundWindow(ic.Pid);
                    if (SetForegroundWindow(target) && GetForegroundWindow() == target) return;

                    IntPtr fg = GetForegroundWindow();
                    if ((fg != IntPtr.Zero && IsHungAppWindow(fg)) || (target != IntPtr.Zero && IsHungAppWindow(target))) return;
                    uint fgPid;
                    uint fgThread = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, out fgPid) : 0;
                    uint me = GetCurrentThreadId();
                    bool attached = fgThread != 0 && fgThread != me && AttachThreadInput(me, fgThread, true);
                    try
                    {
                        if (ic != null && ic.Pid != 0) AllowSetForegroundWindow(ic.Pid);
                        SetForegroundWindow(target);
                    }
                    finally
                    {
                        if (attached) AttachThreadInput(me, fgThread, false);
                    }
                }
                catch { }
            }

            static void EmitEvent(Dictionary<string, object> d)
            {
                Emit(Json.Serialize(d));
            }

            // ───────── 会话开始 / 结束 ─────────
            static void BeginSession(TIcon ic, string button, int anchorX, int anchorY)
            {
                if (session != null) EndSession(false, true);
                var s = new Session { Icon = ic, Button = button, Start = DateTime.UtcNow, AnchorX = anchorX, AnchorY = anchorY, PrevFg = GetForegroundWindow() };
                s.ForceNative = (DateTime.UtcNow - forceNativeAt).TotalMilliseconds < 3000;
                forceNativeAt = DateTime.MinValue;
                s.AppPids = AppFamilyPids(ic.Pid);
                s.PreVisible = new HashSet<IntPtr>();
                foreach (var fp in s.AppPids) foreach (var h in VisibleTopWindows(fp)) s.PreVisible.Add(h);
                session = s;
                try
                {
                    int on;
                    if (savedMenuAnim < 0 && SpiGetBool(SPI_GETMENUANIMATION, 0, out on, 0))
                    {
                        savedMenuAnim = on;
                        if (on != 0)
                        {
                            // 先记到文件里：万一中途被结束/崩溃，下次启动时还原（RecoverMenuAnim）
                            try { System.IO.File.WriteAllText(MenuAnimFile(), "1"); } catch { }
                            SpiSetBool(SPI_SETMENUANIMATION, 0, IntPtr.Zero, 0);
                        }
                    }
                }
                catch { }
                if (winEventFn == null) winEventFn = OnWinEvent;
                if (button == "right" && ic.Pid != 0) { try { Guard.Arm(ic.Pid, 3000); } catch { } }
                if (ic.Pid != 0)
                {
                    winHookMenu = SetWinEventHook(EVENT_SYSTEM_MENUPOPUPSTART, EVENT_SYSTEM_MENUPOPUPSTART, IntPtr.Zero, winEventFn, ic.Pid, 0, 0);
                    winHookShow = SetWinEventHook(EVENT_OBJECT_SHOW, EVENT_OBJECT_SHOW, IntPtr.Zero, winEventFn, ic.Pid, 0, 0);
                    winHookLoc = SetWinEventHook(EVENT_OBJECT_LOCATIONCHANGE, EVENT_OBJECT_LOCATIONCHANGE, IntPtr.Zero, winEventFn, ic.Pid, 0, 0);
                    // 子进程也听（WinEvent 只能按单个进程过滤；全局听「位置变化」太频繁）。最多 12 个
                    int extra = 0;
                    foreach (var fp in s.AppPids)
                    {
                        if (fp == ic.Pid || extra >= 12) continue;
                        extra++;
                        familyHooks.Add(SetWinEventHook(EVENT_SYSTEM_MENUPOPUPSTART, EVENT_SYSTEM_MENUPOPUPSTART, IntPtr.Zero, winEventFn, fp, 0, 0));
                        familyHooks.Add(SetWinEventHook(EVENT_OBJECT_SHOW, EVENT_OBJECT_SHOW, IntPtr.Zero, winEventFn, fp, 0, 0));
                        familyHooks.Add(SetWinEventHook(EVENT_OBJECT_LOCATIONCHANGE, EVENT_OBJECT_LOCATIONCHANGE, IntPtr.Zero, winEventFn, fp, 0, 0));
                    }
                }
                SetTimer(hwnd, new IntPtr(TIMER_SESSION), 30, IntPtr.Zero);
            }

            static void RemoveHooks()
            {
                if (winHookMenu != IntPtr.Zero) { UnhookWinEvent(winHookMenu); winHookMenu = IntPtr.Zero; }
                if (winHookShow != IntPtr.Zero) { UnhookWinEvent(winHookShow); winHookShow = IntPtr.Zero; }
                if (winHookLoc != IntPtr.Zero) { UnhookWinEvent(winHookLoc); winHookLoc = IntPtr.Zero; }
                foreach (var h in familyHooks) if (h != IntPtr.Zero) UnhookWinEvent(h);
                familyHooks.Clear();
                RemoveMouseHook();
            }

            static void RemoveMouseHook()
            {
                if (mouseHook != IntPtr.Zero) { UnhookWindowsHookEx(mouseHook); mouseHook = IntPtr.Zero; }
            }

            static void RestoreMenuAnim()
            {
                try { if (savedMenuAnim > 0) SpiSetBool(SPI_SETMENUANIMATION, 0, new IntPtr(1), 0); } catch { }
                if (savedMenuAnim > 0) { try { System.IO.File.Delete(MenuAnimFile()); } catch { } }
                savedMenuAnim = -1;
            }
            static string MenuAnimFile() { return System.IO.Path.Combine(System.IO.Path.GetTempPath(), "macglass-menuanim-restore.txt"); }
            // 上次没来得及还原（被结束、崩溃、更新时被关掉）：启动时补上
            static void RecoverMenuAnim()
            {
                try
                {
                    if (!System.IO.File.Exists(MenuAnimFile())) return;
                    SpiSetBool(SPI_SETMENUANIMATION, 0, new IntPtr(1), 0x2 /* SPIF_SENDCHANGE */);
                    System.IO.File.Delete(MenuAnimFile());
                }
                catch { }
            }

            static string IdUnderPoint(int x, int y)
            {
                foreach (var kv in rects)
                {
                    var r = kv.Value;
                    if (x >= r[0] && x < r[2] && y >= r[1] && y < r[3]) return kv.Key;
                }
                return "";
            }

            static void EndSession(bool emitClosed, bool silent)
            {
                var s = session;
                session = null;
                KillTimer(hwnd, new IntPtr(TIMER_SESSION));
                Guard.Disarm();
                if (s != null) { try { var adopted = new HashSet<IntPtr>(s.Hidden); var keep = s.Info.Keys; foreach (var k in keep) adopted.Add(k); if (s.Popup != IntPtr.Zero) adopted.Add(s.Popup); Guard.RestoreStray(adopted); } catch { } }
                RemoveHooks();
                RestoreMenuAnim();
                Cover.Drop();
                if (s == null) return;
                if (!(s.ForceNative && s.Phase == 0)) ScheduleFgRestore(s); // 「完整菜单…」没等到菜单：别去抢前台（应用可能还在拼）
                // 结束时还藏着、还活着的窗口：关掉并原样放回，绝不留一个看不见的窗口
                if (s.Hidden.Count > 0)
                {
                    try
                    {
                        bool any = false;
                        foreach (var w in s.Hidden) if (IsWindow(w) && IsWindowVisible(w)) any = true;
                        if (any) { DismissPopup(s); if (s.Restore.Length == 0) s.Restore = "end-parked"; }
                        // 还开着的先留在屏幕外，等应用真把它关了再放回原位。
                        // 以前关闭消息一发出去就马上放回，应用还没来得及处理，白色的原菜单就在原位闪一下（QQ 音乐、Realtek、Link Duo 都会）
                        foreach (var w in new List<IntPtr>(s.Hidden))
                        {
                            if (IsWindow(w) && IsWindowVisible(w)) parked.Add(new Parked { S = s, W = w, Since = DateTime.UtcNow });
                            else UnhideWnd(s, w, 0, 0, false);
                        }
                        if (parked.Count > 0) SetTimer(hwnd, new IntPtr(TIMER_PARKED), 10, IntPtr.Zero);
                    }
                    catch { }
                }
                try
                {
                    EmitEvent(new Dictionary<string, object>
                    {
                        { "event", "diag" }, { "type", "tray-session" }, { "process", s.Icon != null ? SafeProcName(s.Icon.Pid) : "" },
                        { "button", s.Button }, { "popupClass", s.PopupClass }, { "method", s.Method }, { "items", s.ItemCount },
                        { "select", s.Select }, { "fail", s.Fail }, { "phase", s.Phase }, { "ms", (int)(DateTime.UtcNow - s.Start).TotalMilliseconds },
                        { "names", s.Names }, { "tries", s.Tries }, { "restore", s.Restore }, { "skipped", s.Skipped }, { "layout", s.Method.StartsWith("uia-layout") ? LastLayout : "" },
                        { "showLag", s.ShowLag }, { "hideTiming", s.HideTiming }, { "rehid", s.Rehid }, { "selectMs", s.SelectStart == DateTime.MinValue ? -1 : (int)(DateTime.UtcNow - s.SelectStart).TotalMilliseconds },
                        { "readAt", s.ReadAt }, { "readMs", s.ReadMs }, { "shownAt", s.ShownAt },
                    });
                }
                catch { }
                if (silent || !emitClosed) return;
                EmitEvent(new Dictionary<string, object>
                {
                    { "event", "menu-closed" }, { "id", s.Icon.Id }, { "overId", "" },
                });
            }

            static string SafeProcName(uint pid)
            {
                try { return GetProcInfo(pid).Name ?? ""; } catch { return ""; }
            }

            // 菜单栏要关掉（Esc、点了别处）：关掉应用的菜单；关不掉就把它显示出来，免得留一个看不见的菜单抓着鼠标
            static void CancelSession()
            {
                var s = session;
                if (s == null) return;
                RemoveMouseHook();
                if (s.Popup != IntPtr.Zero && IsWindow(s.Popup) && IsWindowVisible(s.Popup))
                {
                    DismissPopup(s);
                    s.CancelAt = DateTime.UtcNow;
                    if (s.Phase == 1 || s.Phase == 5) s.Phase = 6; // 6 = 正在关
                    return;
                }
                EndSession(false, false);
            }

            // 关掉应用的菜单。像真人一样：把前台还给原来的窗口，菜单「失去激活」自己收起来——这是所有软件本来就会处理的关法。
            // 以前给所有菜单都发模拟的 Esc / 失去激活消息：抖音（Lynx/Flutter）收到这些会把菜单内容拆出来挂在屏幕左上角。
            // 只有系统标准菜单（#32768）和 Qt 菜单（微信要 Esc 才收）先发 Esc；别的应用 0.35 秒后还开着才补发失去激活，1 秒后还开着才发 Esc
            static void DismissPopup(Session s)
            {
                var targets = new List<IntPtr>(s.Hidden);
                if (s.Popup != IntPtr.Zero && !targets.Contains(s.Popup)) targets.Add(s.Popup);
                bool std = s.PopupClass == "#32768";
                bool qt = s.PopupClass.StartsWith("Qt");
                // 模拟消息（失去激活 / Esc）只发给「读出过菜单项」的自绘菜单（罗技 WinUI、QQ 音乐 TXGui 只认这个）。
                // 读不出、或第一次见的应用一律只用真实的前台切换：抖音这类菜单收到模拟消息会把内容甩到屏幕左上角
                bool fakeOk = std || qt || s.ItemCount > 0 || Learned(s) == "layout";
                foreach (var w in targets) ChildKeeper.Remember(w);
                if (std || qt) PostEsc(targets);
                if (std) PostMessageW(new IntPtr((int)s.Icon.HWnd), WM_CANCELMODE, IntPtr.Zero, IntPtr.Zero);
                if (fakeOk) RealDeactivate(s); else RealCycle(s);
                ChildKeeper.CheckSoon();
                if (std || s.DismissEscalating) return;
                s.DismissEscalating = true;
                var popup = s.Popup;
                int step = 0;
                System.Threading.Timer t = null;
                t = new System.Threading.Timer((o) =>
                {
                    try
                    {
                        step++;
                        if (session != null && session != s && session.Icon != null && session.Icon.Pid == s.Icon.Pid) { t.Dispose(); return; } // 同一个应用又开了新菜单（它会复用同一个菜单窗口）
                        var nw = nwIcon;
                        if (nw != null && nw.Pid == s.Icon.Pid) { t.Dispose(); return; } // 用户点了「完整菜单…」，应用的菜单正要摆出来：别再关它
                        var live = new List<IntPtr>();
                        foreach (var w in targets) if (IsWindow(w) && IsWindowVisible(w)) live.Add(w);
                        if (live.Count == 0) { t.Dispose(); return; }
                        if (!fakeOk)
                        {
                            // 真实切换再试一次；还关不掉就让它留在屏幕外（看不见、不挡鼠标），绝不发模拟消息
                            RealCycle(s);
                            ChildKeeper.CheckSoon();
                            if (step == 1) t.Change(650, System.Threading.Timeout.Infinite); else t.Dispose();
                            return;
                        }
                        if (step == 1)
                        {
                            if (popup != IntPtr.Zero)
                            {
                                PostMessageW(popup, WM_CANCELMODE, IntPtr.Zero, IntPtr.Zero);
                                PostMessageW(popup, 0x0006 /* WM_ACTIVATE */, IntPtr.Zero /* WA_INACTIVE */, IntPtr.Zero);
                            }
                            t.Change(650, System.Threading.Timeout.Infinite);
                        }
                        else { if (!qt) PostEsc(live); t.Dispose(); }
                    }
                    catch { }
                }, null, 350, System.Threading.Timeout.Infinite);
            }

            static void PostEsc(List<IntPtr> targets)
            {
                // lParam 要带重复次数和扫描码：Qt（微信、UU）收到 lParam=0 的按键会忽略
                foreach (var w in targets)
                {
                    if (!IsWindow(w) || !IsWindowVisible(w)) continue;
                    PostMessageW(w, WM_KEYDOWN, new IntPtr(VK_ESCAPE), new IntPtr(0x00010001));
                    PostMessageW(w, WM_KEYUP, new IntPtr(VK_ESCAPE), new IntPtr(unchecked((int)0xC0010001)));
                }
            }

            // 应用不在前台时，菜单收不到「失去激活」：先真的把前台给它的菜单（菜单在屏幕外，看不见），再真的拿回来。
            // 和用户点一下菜单、再点别处完全一样，所有应用都会正常收起菜单
            static void RealCycle(Session s)
            {
                try
                {
                    IntPtr fg = GetForegroundWindow();
                    IntPtr popup = s.Popup;
                    if ((fg == IntPtr.Zero || !s.AppPids.Contains(PidOf(fg))) && popup != IntPtr.Zero && IsWindow(popup) && IsWindowVisible(popup))
                    {
                        GrantForeground(s.Icon, popup);
                        System.Threading.Thread.Sleep(30);
                    }
                }
                catch { }
                RealDeactivate(s);
            }

            // 让应用真的失去前台：还给右键前的窗口；没有就给桌面
            static void RealDeactivate(Session s)
            {
                try
                {
                    IntPtr fg = GetForegroundWindow();
                    if (fg != IntPtr.Zero && !s.AppPids.Contains(PidOf(fg))) return; // 应用已经不在前台了
                    IntPtr target = s.PrevFg;
                    if (target == IntPtr.Zero || !IsWindow(target) || !IsWindowVisible(target) || s.AppPids.Contains(PidOf(target)))
                        target = FindWindowW("Progman", null);
                    if (target != IntPtr.Zero) GrantForeground(s.Icon, target);
                    IntPtr after = GetForegroundWindow();
                    EmitEvent(new Dictionary<string, object> { { "event", "diag" }, { "type", "tray-deactivate" }, { "fgBefore", ClassOf(fg) }, { "target", ClassOf(target) }, { "fgAfter", ClassOf(after) }, { "ok", after == target } });
                }
                catch { }
            }

            // 「退出」：给这个进程的顶层窗口发 WM_CLOSE（不强制结束）
            static void QuitApp(uint pid)
            {
                if (pid == 0) return;
                EnumWindows((h, l) =>
                {
                    if (PidOf(h) != pid) return true;
                    string cls = ClassOf(h);
                    if (cls == "#32768" || cls == "IME" || cls == "MSCTFIME UI" || cls.StartsWith("tooltips")) return true;
                    if (GetWindow(h, 4 /* GW_OWNER */) != IntPtr.Zero) return true;
                    PostMessageW(h, WM_CLOSE_MSG, IntPtr.Zero, IntPtr.Zero);
                    return true;
                }, IntPtr.Zero);
            }

            // ───────── 弹窗一出现就藏起来 ─────────
            static readonly System.Diagnostics.Stopwatch hideClock = System.Diagnostics.Stopwatch.StartNew();
            static long lastEventTick;

            // 只挪到屏幕外，不改透明度 / 分层样式：抖音（Lynx/Flutter）的菜单一改样式，内容窗口就会脱出来挂到桌面左上角
            static void HideMoveOnly(Session s, IntPtr w)
            {
                HiddenInfo info;
                if (!s.Info.TryGetValue(w, out info))
                {
                    info = new HiddenInfo();
                    info.ExStyle = GetWindowLongW(w, GWL_EXSTYLE);
                    GetWindowRect(w, out info.Rect);
                    // 已被移到屏幕外 (-32000) 时不要把屏幕外坐标当原位记下
                    if (info.Rect.Left <= -20000 || info.Rect.Top <= -20000)
                    {
                        int rw = Math.Max(0, info.Rect.Right - info.Rect.Left);
                        int rh = Math.Max(0, info.Rect.Bottom - info.Rect.Top);
                        info.Rect.Left = s.AnchorX; info.Rect.Top = s.AnchorY + 1;
                        info.Rect.Right = info.Rect.Left + rw; info.Rect.Bottom = info.Rect.Top + rh;
                    }
                    s.Info[w] = info;
                }
                SetWindowPos(w, IntPtr.Zero, -32000, -32000, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | (IsWinUI(ClassOf(w)) ? 0x0400u : 0u));
                if (!s.Hidden.Contains(w)) s.Hidden.Add(w);
            }

            static void HideWnd(Session s, IntPtr w)
            {
                long t0 = hideClock.ElapsedTicks;
                HiddenInfo info;
                if (!s.Info.TryGetValue(w, out info))
                {
                    info = new HiddenInfo();
                    info.ExStyle = GetWindowLongW(w, GWL_EXSTYLE);
                    GetWindowRect(w, out info.Rect);
                    // 已被移到屏幕外 (-32000) 时不要把屏幕外坐标当原位记下
                    if (info.Rect.Left <= -20000 || info.Rect.Top <= -20000)
                    {
                        int rw = Math.Max(0, info.Rect.Right - info.Rect.Left);
                        int rh = Math.Max(0, info.Rect.Bottom - info.Rect.Top);
                        info.Rect.Left = s.AnchorX; info.Rect.Top = s.AnchorY + 1;
                        info.Rect.Right = info.Rect.Left + rw; info.Rect.Bottom = info.Rect.Top + rh;
                    }
                    s.Info[w] = info;
                }
                if ((info.ExStyle & WS_EX_LAYERED_I) == 0)
                {
                    SetWindowLongW(w, GWL_EXSTYLE, info.ExStyle | WS_EX_LAYERED_I);
                    info.AddedLayered = true;
                }
                // 用 UpdateLayeredWindow 自己合成的窗口（系统阴影、Qt 带阴影的弹窗）不能设透明度：一设就切成另一种分层模式，
                // 应用之后画的内容再也显示不出来（微信的菜单放回来是空的）。这种只挪到屏幕外
                bool ulw = false;
                if ((info.ExStyle & WS_EX_LAYERED_I) != 0)
                {
                    uint ck, fl; byte al;
                    ulw = !GetLayeredWindowAttributes(w, out ck, out al, out fl);
                }
                if (!ulw && SetLayeredWindowAttributes(w, 0, 0, 0x2)) info.AlphaSet = true;
                long t1 = hideClock.ElapsedTicks;
                SetWindowPos(w, IntPtr.Zero, -32000, -32000, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | (IsWinUI(ClassOf(w)) ? 0x0400u : 0u));
                long t2 = hideClock.ElapsedTicks;
                int gx, gy;
                if (!s.Hidden.Contains(w))
                {
                    s.Hidden.Add(w);
                    double f = 1000.0 / System.Diagnostics.Stopwatch.Frequency;
                    s.HideTiming += (Guard.TryOrig(w, out gx, out gy) ? "G:" : "") + string.Format("{0}:ev@{4:0}/done@{5:0}/move{3:0} ", ClassOf(w), (t0 - lastEventTick) * f, (t1 - t0) * f, (t2 - t1) * f, (lastEventTick - clickTick) * f, (t2 - clickTick) * f);
                }
            }

            // 把藏起来的窗口原样还回去：透明度、扩展样式（去掉我们加的 WS_EX_LAYERED，阴影和 DWM 效果才回来）、位置（dx/dy 平移）
            class Parked { public Session S; public IntPtr W; public DateTime Since; public bool Nudged; }
            static readonly List<Parked> parked = new List<Parked>();

            static void ParkedTick()
            {
                for (int i = parked.Count - 1; i >= 0; i--)
                {
                    var p = parked[i];
                    double ms = (DateTime.UtcNow - p.Since).TotalMilliseconds;
                    bool drop = false;
                    if (!IsWindow(p.W)) drop = true;
                    // 新的菜单会话又用上了这个窗口（Qt 会复用同一个弹出窗口）：归新会话管
                    else if (session != null && session.Hidden.Contains(p.W)) drop = true;
                    else if (!IsWindowVisible(p.W) || ms > 1500) { UnhideWnd(p.S, p.W, 0, 0, false); drop = true; }
                    else if (!p.Nudged && ms > 400) { p.Nudged = true; try { DismissPopup(p.S); } catch { } }
                    if (drop) parked.RemoveAt(i);
                }
                FlushPendingClick(false);
                if (parked.Count == 0 && pendingClick == null) KillTimer(hwnd, new IntPtr(TIMER_PARKED));
            }

            static void UnhideWnd(Session s, IntPtr w, int dx, int dy, bool topmost)
            {
                Guard.Disarm();
                HiddenInfo info;
                s.Hidden.Remove(w);
                if (!s.Info.TryGetValue(w, out info)) return;
                s.Info.Remove(w);
                if (!IsWindow(w)) return;
                if (info.AlphaSet) SetLayeredWindowAttributes(w, 0, 255, 0x2);
                if (info.AddedLayered) SetWindowLongW(w, GWL_EXSTYLE, info.ExStyle);
                uint nsc = IsWinUI(ClassOf(w)) ? 0x0400u /* SWP_NOSENDCHANGING：WinUI 会把横坐标改回去 */ : 0u;
                uint asyncFlag = IsHungAppWindow(w) ? 0x4000u /* SWP_ASYNCWINDOWPOS */ : 0u;
                int tx = info.Rect.Left + dx, ty = info.Rect.Top + dy;
                if (tx <= -20000 || ty <= -20000) { tx = s.AnchorX; ty = s.AnchorY + 1; }
                SetWindowPos(w, topmost ? HWND_TOPMOST : IntPtr.Zero, tx, ty, 0, 0,
                    SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED | (topmost ? 0u : SWP_NOZORDER) | nsc | asyncFlag);
                // 去掉 RDW_UPDATENOW 避免跨进程同步 WM_PAINT 拖死 tray-host 主线程
                if (asyncFlag == 0) RedrawWindow(w, IntPtr.Zero, IntPtr.Zero, RDW_INVALIDATE | RDW_ERASE | RDW_FRAME | RDW_ALLCHILDREN);
            }

            static void ShowNative(Session s)
            {
                // 读不出来（或读太久）：应用自己的菜单马上原样显示出来（不透明、阴影回来），放到图标正下方
                int dx = 0, dy = 0;
                HiddenInfo pi;
                if (s.Popup != IntPtr.Zero && IsWindow(s.Popup) && s.Info.TryGetValue(s.Popup, out pi))
                {
                    var r = pi.Rect;
                    int width = Math.Max(0, r.Right - r.Left);
                    int screenRight = GetSystemMetrics(76) + GetSystemMetrics(78);
                    // Chromium/Electron 的窗口不一定是菜单：放回原处；真正的菜单放到图标下面
                    if (s.PopupClass.StartsWith("Chrome_WidgetWin")) { s.Restore = "original"; }
                    else
                    {
                        int x = Math.Max(GetSystemMetrics(76), Math.Min(s.AnchorX, screenRight - width - 4));
                        dx = x - r.Left;
                        dy = s.AnchorY + 1 - r.Top;
                        s.Restore = "under-icon";
                    }
                }
                else s.Restore = "no-popup";
                foreach (var w in new List<IntPtr>(s.Hidden)) UnhideWnd(s, w, dx, dy, w == s.Popup);
                s.Phase = 2;
            }

            // 统一风格：读不出菜单项的应用（抖音、WPS 这类自己画的菜单），不显示它自己的菜单，
            // 让菜单栏弹 MacGlass 的菜单（打开 / 完整菜单… / 在菜单栏中隐藏 / 退出）。应用的菜单一直停在屏幕外，会话结束时关掉
            // ───────── 「完整菜单…」：应用自己的菜单出来后摆到图标下面（不建会话、不接管） ─────────
            static TIcon nwIcon; static int nwX, nwY, nwMoves; static DateTime nwStart; static IntPtr nwWnd;
            static HashSet<uint> nwPids = new HashSet<uint>();
            static HashSet<IntPtr> nwPre = new HashSet<IntPtr>();

            // 同一个程序的所有进程（微信、Chrome 这类多进程应用：托盘图标属于一个进程，菜单可能由另一个进程画）
            static HashSet<uint> SameAppPids(uint pid)
            {
                var set = new HashSet<uint> { pid };
                try
                {
                    string path = GetProcInfo(pid).Path ?? "";
                    string name = GetProcInfo(pid).Name ?? "";
                    if (path.Length == 0 || name.Length == 0) return set;
                    foreach (var p in System.Diagnostics.Process.GetProcessesByName(name))
                    {
                        try { if (string.Equals(GetProcInfo((uint)p.Id).Path, path, StringComparison.OrdinalIgnoreCase)) set.Add((uint)p.Id); }
                        catch { }
                        finally { p.Dispose(); }
                    }
                }
                catch { }
                return set;
            }
            // 一个应用的「全家」：同一个程序的进程 + 它开出来的子进程、孙进程。
            // 新版 Steam 的托盘图标属于 steam.exe，右键菜单却是子进程 steamwebhelper.exe 画的：以前只认图标那个进程，
            // 等不到菜单就弹出 MacGlass 的兜底菜单，Steam 自己的菜单随后也出来，屏幕上两个菜单
            [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
            struct FamPE32 { public uint dwSize, cntUsage, th32ProcessID; public IntPtr th32DefaultHeapID; public uint th32ModuleID, cntThreads, th32ParentProcessID; public int pcPriClassBase; public uint dwFlags; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string szExeFile; }
            [DllImport("kernel32.dll", EntryPoint = "CreateToolhelp32Snapshot")] static extern IntPtr FamSnap(uint flags, uint pid);
            [DllImport("kernel32.dll", EntryPoint = "Process32FirstW", CharSet = CharSet.Unicode)] static extern bool FamFirst(IntPtr snap, ref FamPE32 pe);
            [DllImport("kernel32.dll", EntryPoint = "Process32NextW", CharSet = CharSet.Unicode)] static extern bool FamNext(IntPtr snap, ref FamPE32 pe);
            [DllImport("kernel32.dll", EntryPoint = "CloseHandle")] static extern bool FamClose(IntPtr h);
            static HashSet<uint> AppFamilyPids(uint pid)
            {
                var set = SameAppPids(pid);
                if (pid == 0) return set;
                try
                {
                    // 资源管理器的子进程是用户开的所有程序，不算
                    if ((GetProcInfo(pid).Name ?? "").Equals("explorer", StringComparison.OrdinalIgnoreCase)) return set;
                    var parentOf = new Dictionary<uint, uint>();
                    IntPtr snap = FamSnap(0x2 /* TH32CS_SNAPPROCESS */, 0);
                    if (snap == IntPtr.Zero || snap == new IntPtr(-1)) return set;
                    try
                    {
                        var pe = new FamPE32 { dwSize = (uint)Marshal.SizeOf(typeof(FamPE32)) };
                        if (FamFirst(snap, ref pe))
                            do { parentOf[pe.th32ProcessID] = pe.th32ParentProcessID; } while (FamNext(snap, ref pe));
                    }
                    finally { FamClose(snap); }
                    // 一层层往下找（最多 4 层，防止 pid 复用形成环）
                    for (int depth = 0; depth < 4; depth++)
                    {
                        bool added = false;
                        foreach (var kv in parentOf)
                            if (!set.Contains(kv.Key) && kv.Key != kv.Value && set.Contains(kv.Value)) { set.Add(kv.Key); added = true; }
                        if (!added) break;
                    }
                }
                catch { }
                return set;
            }

            delegate bool NwEnumProc(IntPtr h, IntPtr l);
            [DllImport("user32.dll", EntryPoint = "EnumWindows")] static extern bool NwEnum(NwEnumProc cb, IntPtr l);

            static void StartNativeWatch(TIcon ic, int anchorX, int anchorY)
            {
                nwIcon = ic; nwX = anchorX; nwY = anchorY; nwStart = DateTime.UtcNow; nwWnd = IntPtr.Zero; nwMoves = 0;
                nwPids = AppFamilyPids(ic.Pid);
                // 右键前就开着的窗口（应用的悬浮窗、通知小窗…）不是这次的菜单，别去挪它
                var pre = new HashSet<IntPtr>();
                NwEnum((h, l) => { if (IsWindowVisible(h) && nwPids.Contains(PidOf(h))) pre.Add(h); return true; }, IntPtr.Zero);
                nwPre = pre;
                SetTimer(hwnd, new IntPtr(TIMER_NATIVEWATCH), 15, IntPtr.Zero);
            }

            static void NativeWatchTick()
            {
                var ic = nwIcon;
                double ms = (DateTime.UtcNow - nwStart).TotalMilliseconds;
                if (ic == null || ms > 8000 || (nwWnd != IntPtr.Zero && (!IsWindow(nwWnd) || !IsWindowVisible(nwWnd))) || nwMoves > 40)
                {
                    KillTimer(hwnd, new IntPtr(TIMER_NATIVEWATCH));
                    if (ic != null)
                        EmitEvent(new Dictionary<string, object> { { "event", "diag" }, { "type", "tray-nativewatch" }, { "process", SafeProcName(ic.Pid) },
                            { "pids", nwPids.Count }, { "pre", nwPre.Count }, { "found", nwWnd != IntPtr.Zero ? ClassOf(nwWnd) : "" }, { "moves", nwMoves }, { "ms", (int)ms } });
                    nwIcon = null;
                    return;
                }
                IntPtr w = nwWnd;
                if (w == IntPtr.Zero)
                {
                    NwEnum((h, l) =>
                    {
                        if (!nwPids.Contains(PidOf(h)) || !IsWindowVisible(h) || nwPre.Contains(h)) return true;
                        int st = GetWindowLongW(h, GWL_STYLE);
                        if ((st & 0x40000000) != 0 || (st & WS_CAPTION) == WS_CAPTION) return true;
                        string c = ClassOf(h);
                        int ex = GetWindowLongW(h, -20);
                        // 菜单的共同特征：弹出窗口、置顶或工具窗口（微信的 Qt 菜单没有 WS_POPUP，只有 置顶 + 工具窗口）
                        if ((st & unchecked((int)WS_POPUP)) == 0 && !IsWinUI(c) && (ex & 0x88 /* TOPMOST | TOOLWINDOW */) == 0) return true;
                        if ((ex & 0x20) != 0) return true; // 阴影跟着菜单走
                        RECTI r;
                        if (!GetWindowRectRaw(h, out r)) return true;
                        int wd = r.Right - r.Left, ht = r.Bottom - r.Top;
                        if (wd < 40 || ht < 30 || wd > 1200 || ht > 1800) return true;
                        w = h;
                        return false;
                    }, IntPtr.Zero);
                    if (w == IntPtr.Zero) return;
                    nwWnd = w;
                    ChildKeeper.Check();
                    ChildKeeper.Remember(w);
                    ChildKeeper.RefreshRepaired(w);
                }
                RECTI cur;
                if (!GetWindowRectRaw(w, out cur)) return;
                int mw = cur.Right - cur.Left;
                int left = GetSystemMetrics(76), right = left + GetSystemMetrics(78);
                int x = Math.Max(left, Math.Min(nwX, right - mw - 4));
                int y = nwY + 1;
                if (cur.Left == x && cur.Top == y) return;
                nwMoves++;
                int dx = x - cur.Left, dy = y - cur.Top;
                foreach (var g in MenuGroup.Members(w))
                {
                    RECTI gr;
                    if (!GetWindowRectRaw(g, out gr)) continue;
                    SetWindowPos(g, IntPtr.Zero, gr.Left + dx, gr.Top + dy, gr.Right - gr.Left, gr.Bottom - gr.Top, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
                }
            }

            static IntPtr lastUnifiedPopup;
            static uint lastUnifiedPid;

            // 点了「完整菜单…」，而应用的菜单还开着（停在屏幕外）：不再转发右键（应用看到菜单已经开着就什么都不做），直接把它摆到图标下面
            static bool AdoptOpenNativeMenu(TIcon ic, string button, int anchorX, int anchorY)
            {
                if (button != "right" || (DateTime.UtcNow - forceNativeAt).TotalMilliseconds >= 3000) return false;
                IntPtr w = lastUnifiedPopup;
                if (lastUnifiedPid != ic.Pid || w == IntPtr.Zero || !IsWindow(w) || !IsWindowVisible(w)) return false;
                if ((GetWindowLongW(w, GWL_STYLE) & 0x40000000 /* WS_CHILD */) != 0) return false;
                // 上一次（统一菜单）的会话还管着这个菜单：交给新会话，别让旧会话结束时把它关掉
                var old = session;
                List<IntPtr> hOld = null; Dictionary<IntPtr, HiddenInfo> iOld = null;
                if (old != null && old.Icon != null && old.Icon.Pid == ic.Pid)
                {
                    hOld = new List<IntPtr>(old.Hidden); iOld = new Dictionary<IntPtr, HiddenInfo>(old.Info);
                    old.Hidden.Clear(); old.Info.Clear();
                }
                BeginSession(ic, button, anchorX, anchorY);
                var s = session;
                if (s == null) return false;
                if (hOld != null)
                {
                    foreach (var h in hOld) if (!s.Hidden.Contains(h)) s.Hidden.Add(h);
                    foreach (var kv in iOld) s.Info[kv.Key] = kv.Value;
                }
                lastUnifiedPopup = IntPtr.Zero;
                UseNativeSettled(s, w, ClassOf(w), "native-full");
                return true;
            }

            static bool Unify(Session s, IntPtr w, string cls, string method)
            {
                if (s.ForceNative || s.Button != "right") return false;
                if (w != IntPtr.Zero && IsWindow(w))
                {
                    w = MenuGroup.Main(w);
                    int gx, gy;
                    bool parked = Guard.TryOrig(w, out gx, out gy);
                    RECTI cur;
                    bool offscreen = GetWindowRectRaw(w, out cur) && (cur.Left <= -20000 || cur.Top <= -20000);
                    if (!s.Hidden.Contains(w) && !(parked && offscreen)) HideMoveOnly(s, w);
                    ChildKeeper.Remember(w);
                    s.Popup = w;
                    s.PopupClass = ClassOf(w);
                }
                s.Method = method + ">unified";
                lastUnifiedPopup = s.Popup;
                lastUnifiedPid = s.Icon.Pid;
                s.Restore = "unified";
                s.Phase = 2;
                s.FallbackSent = true;
                EmitEvent(new Dictionary<string, object> { { "event", "menu-none" }, { "id", s.Icon.Id }, { "button", s.Button } });
                return true;
            }

            // 应用自己的菜单原样留着：把之前顺手藏起的阴影放回来，告诉菜单栏「显示的是应用自己的菜单」（图标保持高亮，不出兜底菜单）
            static void UseNativeAsIs(Session s, IntPtr w, string cls, string method)
            {
                ChildKeeper.Remember(w);
                Guard.Disarm();
                foreach (var h in new List<IntPtr>(s.Hidden)) UnhideWnd(s, h, 0, 0, false);
                s.Popup = w;
                s.PopupClass = cls;
                s.Method = method;
                s.Restore = PlaceUnderIcon(s, w) ? "under-icon" : "untouched";
                s.Phase = 2;
                s.FallbackSent = true;
                EmitEvent(new Dictionary<string, object> { { "event", "menu" }, { "id", s.Icon.Id }, { "skinned", false }, { "popupClass", cls } });
                // 有的应用（Qt）弹出后还会自己再挪一次：过一会儿再摆一次
                var again = new System.Threading.Timer((o) => { try { if (IsWindow(w) && IsWindowVisible(w)) PlaceUnderIcon(s, w); } catch { } }, null, 150, System.Threading.Timeout.Infinite);
                s.Keep = again;
            }

            // 应用自己的菜单原样用，但先让钩子把它停在屏幕外 140ms：抖音（Lynx）这类菜单弹出后自己还会再挪一次（挪到鼠标上方），
            // 马上摆到图标下面的话，它挪回去的那一下会在菜单栏里露出一截没画好的黑条。等它挪完了再一次摆到图标下面
            static void UseNativeSettled(Session s, IntPtr w, string cls, string method)
            {
                ChildKeeper.Remember(w);
                w = MenuGroup.Main(w);
                cls = ClassOf(w);
                s.Popup = w;
                s.PopupClass = cls;
                s.Method = method;
                s.Phase = 2;
                s.FallbackSent = true;
                s.NativeSettle = true;
                EmitEvent(new Dictionary<string, object> { { "event", "menu" }, { "id", s.Icon.Id }, { "skinned", false }, { "popupClass", cls } });
                // 钩子已经把它停在屏幕外了：什么都不改（改透明 / 分层样式会让抖音这种 Flutter/Lynx 菜单把内容拆出来留在左上角）。
                // 钩子没挂上（微信这类）：自己先挪到屏幕外藏着
                int gx0, gy0;
                bool parkedByGuard = Guard.TryOrig(w, out gx0, out gy0);
                if (!parkedByGuard) HideMoveOnly(s, w);
                int step = 0;
                System.Threading.Timer t = null;
                t = new System.Threading.Timer((o) =>
                {
                    try
                    {
                        step++;
                        if (!IsWindow(w) || !IsWindowVisible(w)) return;
                        if (step == 1)
                        {
                            var grp = MenuGroup.Members(w);
                            foreach (var h in new List<IntPtr>(s.Hidden)) if (!grp.Contains(h)) UnhideWnd(s, h, 0, 0, false);
                            s.Restore = PlaceUnderIcon(s, w) ? "under-icon" : "untouched";
                            t.Change(160, System.Threading.Timeout.Infinite);
                        }
                        else PlaceUnderIcon(s, w); // 万一它又挪了一次
                    }
                    catch { }
                }, null, 140, System.Threading.Timeout.Infinite);
                s.Keep = t;
            }

            // 应用自己的菜单（微信、网易 UU 的 Qt 菜单，罗技的 WinUI 菜单）以为任务栏在底下，会往上弹，半截跑到屏幕外。
            // 和 macOS 一样摆到图标正下方，左边对齐图标，右边不出屏幕
            // 应用自己的菜单摆到图标下面。菜单常常是一组窗口：WPS 的 Qt 菜单 = 真正的菜单 + 它拥有的一个点不到的阴影窗口（WS_EX_TRANSPARENT）。
            // 以真正的菜单为准算位置，同组的窗口按原来的相对位置一起挪（以前只挪了阴影，真菜单还在屏幕外，看着像没弹出来）
            static bool PlaceUnderIcon(Session s, IntPtr w)
            {
                Guard.Disarm();
                IntPtr main = MenuGroup.Main(w);
                int mx, my, mw, mh;
                if (!OrigRect(s, main, out mx, out my, out mw, out mh))
                {
                    // 应用还没把菜单放到屏幕上（一直停在它自己的屏幕外位置）：按菜单现在的大小直接摆到图标下面
                    RECTI cr;
                    if (!GetWindowRectRaw(main, out cr) || cr.Right - cr.Left < 24 || cr.Bottom - cr.Top < 16) return false;
                    mx = cr.Left; my = cr.Top; mw = cr.Right - cr.Left; mh = cr.Bottom - cr.Top;
                }
                int left = GetSystemMetrics(76), right = left + GetSystemMetrics(78);
                int x = Math.Max(left, Math.Min(s.AnchorX, right - mw - 4));
                int y = s.AnchorY + 1;
                int dx = x - mx, dy = y - my;
                var group = MenuGroup.Members(main);
                if (!group.Contains(w)) group.Add(w);
                // 先把每个窗口原来的位置都记下来再挪：Qt 挪菜单时会自己把阴影跟过去，挪完再读阴影的位置就成了「已经挪过的」，会被再挪一遍
                var orig = new Dictionary<IntPtr, int[]>();
                foreach (var g in group)
                {
                    int gx, gy, gw, gh;
                    RECTI gr;
                    if (g == main) orig[g] = new[] { mx, my };
                    else if (OrigRect(s, g, out gx, out gy, out gw, out gh)) orig[g] = new[] { gx, gy };
                    else if (GetWindowRectRaw(g, out gr)) orig[g] = new[] { gr.Left, gr.Top }; // 阴影包不住菜单时下面会按常见画法重摆
                }
                bool ok = true;
                foreach (var g in group)
                {
                    int[] o;
                    if (!orig.TryGetValue(g, out o)) continue;
                    int gx = o[0], gy = o[1];
                    if (g != main && MenuGroup.IsShadow(g))
                    {
                        // 阴影：必须把菜单包在里面。按记下的相对位置算出来包不住（应用复用窗口、位置是上一次的），
                        // 就按阴影的常见画法摆：左右居中，多出来的高度上面占三分之一、下面占三分之二
                        RECTI sr;
                        if (GetWindowRectRaw(g, out sr))
                        {
                            int sw = sr.Right - sr.Left, sh = sr.Bottom - sr.Top;
                            int nx = gx + dx, ny = gy + dy;
                            if (!(nx <= x && ny <= y && nx + sw >= x + mw && ny + sh >= y + mh))
                            {
                                nx = x - (sw - mw) / 2; ny = y - (sh - mh) / 3;
                                gx = nx - dx; gy = ny - dy;
                            }
                        }
                    }
                    if (s.Hidden.Contains(g) && s.Info.ContainsKey(g)) { UnhideWnd(s, g, gx + dx - s.Info[g].Rect.Left, gy + dy - s.Info[g].Rect.Top, false); continue; }
                    RECTI cur;
                    if (GetWindowRectRaw(g, out cur) && cur.Left == gx + dx && cur.Top == gy + dy) continue;
                    // WinUI 3 的窗口（罗技）会在 WM_WINDOWPOSCHANGING 里把横坐标改回贴屏幕右边：跳过这条消息直接挪
                    uint extra = IsWinUI(ClassOf(g)) ? 0x0400u /* SWP_NOSENDCHANGING */ : 0u;
                    bool r1 = SetWindowPos(g, IntPtr.Zero, gx + dx, gy + dy, 0, 0, SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOZORDER | extra);
                    if (g == main) ok = r1;
                }
                return ok;
            }

            // 窗口「本来」在哪：在屏幕上就是现在的位置；被我们藏了看藏之前的；被钩子停到屏幕外的看钩子记下的
            static bool OrigRect(Session s, IntPtr w, out int x, out int y, out int wd, out int ht)
            {
                x = y = wd = ht = 0;
                RECTI cur;
                if (!GetWindowRectRaw(w, out cur)) return false;
                wd = cur.Right - cur.Left; ht = cur.Bottom - cur.Top;
                // 应用这次自己摆的位置优先（钩子 / 我们藏之前记下的）；现在的位置可能还是上一次留下的（WPS 复用阴影窗口）
                HiddenInfo hi;
                if (s.Info.TryGetValue(w, out hi) && hi.Rect.Left > -20000 && hi.Rect.Top > -20000) { x = hi.Rect.Left; y = hi.Rect.Top; return true; }
                int gx, gy;
                if (Guard.TryOrig(w, out gx, out gy) && gx > -20000 && gy > -20000) { x = gx; y = gy; return true; }
                if (cur.Left > -20000 && cur.Top > -20000) { x = cur.Left; y = cur.Top; return true; }
                return false;
            }

            static bool NearPoint(RECTI r, int x, int y, int pad)
            {
                return x >= r.Left - pad && x <= r.Right + pad && y >= r.Top - pad && y <= r.Bottom + pad;
            }

            // 右键后新出现的非 #32768 窗口像不像菜单：弹出式、没标题栏、不太大、在图标/鼠标附近
            // （Electron 应用点托盘时会冒出隐藏的 Chrome_WidgetWin 窗口，以前被当成菜单读，读到的是别的东西）
            static bool IsWinUI(string cls)
            {
                return cls.StartsWith("WinUI") || cls.StartsWith("Microsoft.UI") || cls.StartsWith("Windows.UI");
            }

            static bool LooksLikeMenu(Session s, IntPtr w, string cls, bool checkNear)
            {
                int st = GetWindowLongW(w, GWL_STYLE);
                // 带标题栏样式的一般是普通窗口；但「置顶 + 工具窗口 + WS_POPUP」的是自绘菜单（Steam 新版的 SDL 菜单带着 WS_CAPTION，
                // 画的时候自己去掉边框）。以前按普通窗口放过去，等它挪位置才认出来，原菜单先闪一下
                if ((st & WS_CAPTION) == WS_CAPTION)
                {
                    int ex0 = GetWindowLongW(w, -20 /* GWL_EXSTYLE */);
                    bool selfDrawnMenu = (st & unchecked((int)WS_POPUP)) != 0 && (ex0 & 0x80 /* TOOLWINDOW */) != 0 && (ex0 & 0x8 /* TOPMOST */) != 0;
                    if (!selfDrawnMenu) return false;
                }
                // WinUI 3 的托盘弹窗（罗技 G HUB）是不带 WS_POPUP 的无边框窗口
                if ((st & unchecked((int)WS_POPUP)) == 0 && !IsWinUI(cls)) return false;
                RECTI r;
                if (!GetWindowRect(w, out r)) return false;
                int wd = r.Right - r.Left, ht = r.Bottom - r.Top;
                bool chrome = cls.StartsWith("Chrome_WidgetWin");
                if (wd < 24 || ht < 16) return false;
                if (chrome ? (wd > 800 || ht > 1400) : (wd > 1200 || ht > 1800)) return false;
                if (!checkNear) return true;
                int pad = chrome ? 400 : 700;
                POINTI c;
                GetCursorPos(out c);
                return NearPoint(r, s.AnchorX, s.AnchorY, pad) || NearPoint(r, c.X, c.Y, pad);
            }

            // 每个应用上次读菜单的结果：empty = 什么都读不到（微信），直接显示它自己的菜单；layout = 按位置读成功（QQ 音乐、UU），下次直接这么读
            static readonly Dictionary<string, string> learned = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            static bool learnedLoaded;
            static string LearnedFile() { return System.IO.Path.Combine(System.IO.Path.GetTempPath(), "macglass-tray-learned.txt"); }
            static void LoadLearned()
            {
                if (learnedLoaded) return;
                learnedLoaded = true;
                try
                {
                    if (!System.IO.File.Exists(LearnedFile())) return;
                    foreach (var line in System.IO.File.ReadAllLines(LearnedFile()))
                    {
                        int i = line.IndexOf('=');
                        if (i > 0) learned[line.Substring(0, i)] = line.Substring(i + 1);
                    }
                }
                catch { }
            }
            static string LearnedPid(uint pid)
            {
                string p = SafeProcName(pid);
                lock (learned) { LoadLearned(); string v; return learned.TryGetValue(p, out v) ? v : ""; }
            }

            // 已经知道读不出菜单的应用（抖音、WPS、微信…）：右键直接显示 MacGlass 的统一菜单，根本不把右键转给应用。
            // 以前照样转发、再把应用的菜单藏起来：抖音拼一个菜单要将近 1 秒，中途失去焦点就半途而废，
            // 菜单内容被丢在屏幕左上角（左上角的白色菜单），之后每次打开都是一圈空白框，直到重启抖音。
            // 「完整菜单…」才真的转发（ForceNative），等应用自己拼好再摆到图标下面
            static bool UnifiedWithoutForwarding(TIcon ic, string button)
            {
                if (button != "right" || (DateTime.UtcNow - forceNativeAt).TotalMilliseconds < 3000) return false;
                if (LearnedPid(ic.Pid) != "empty") return false;
                lastUnifiedPopup = IntPtr.Zero;
                lastUnifiedPid = ic.Pid;
                EmitEvent(new Dictionary<string, object> { { "event", "menu-none" }, { "id", ic.Id }, { "button", button }, { "unified", true } });
                return true;
            }

            static string Learned(Session s)
            {
                string p = s.Icon != null ? SafeProcName(s.Icon.Pid) : "";
                lock (learned) { LoadLearned(); string v; return learned.TryGetValue(p, out v) ? v : ""; }
            }
            // 记到临时文件里：重启 MacGlass 后第一次右键也是快的（以前重启后 QQ 音乐第一次要 0.6 秒）
            static void Learn(Session s, string v)
            {
                string p = s.Icon != null ? SafeProcName(s.Icon.Pid) : "";
                if (p.Length == 0) return;
                lock (learned)
                {
                    LoadLearned();
                    string old;
                    if (learned.TryGetValue(p, out old) && old == v) return;
                    learned[p] = v;
                    try
                    {
                        var lines = new List<string>();
                        foreach (var kv in learned) lines.Add(kv.Key + "=" + kv.Value);
                        System.IO.File.WriteAllLines(LearnedFile(), lines.ToArray());
                    }
                    catch { }
                }
            }

            static void TakePopup(Session s, IntPtr w, string cls)
            {
                ChildKeeper.Remember(w);
                HideWnd(s, w);
                s.Popup = w;
                s.PopupClass = cls;
                s.Phase = 5;
                StartRead(s, w, cls, 0, "");
            }

            [DllImport("kernel32.dll")] static extern uint GetTickCount();

            static void OnWinEvent(IntPtr hook, uint ev, IntPtr w, int idObject, int idChild, uint thread, uint time)
            {
                // 应用的窗口刚出现（或刚从「不像菜单」变成可能是菜单）：先用截图盖住，处理完（挪走了）再撤
                bool covered = false;
                try
                {
                    var s0 = session;
                    if (s0 != null && w != IntPtr.Zero && idObject == 0 && s0.Button == "right" && IsWindowVisible(w)
                        && (DateTime.UtcNow - s0.Start).TotalMilliseconds < 250
                        && (ev == EVENT_OBJECT_SHOW || (ev == EVENT_OBJECT_LOCATIONCHANGE && ((s0.Phase == 0 && s0.SkippedWnds.Contains(w)) || s0.Hidden.Contains(w)))))
                    {
                        Cover.Enter(w);
                        covered = true;
                    }
                }
                catch { }
                try { OnWinEventCore(hook, ev, w, idObject, idChild, thread, time); }
                finally { if (covered) Cover.Leave(); }
            }

            static void OnWinEventCore(IntPtr hook, uint ev, IntPtr w, int idObject, int idChild, uint thread, uint time)
            {
                try
                {
                    lastEventTick = hideClock.ElapsedTicks;
                    var s = session;
                    if (s == null || w == IntPtr.Zero) return;
                    if (ev == EVENT_OBJECT_SHOW && idObject == 0)
                    {
                        // 记下「应用的窗口出现」到「我们收到」隔了多久（诊断原菜单为什么会露一帧）
                        int lag = unchecked((int)(GetTickCount() - time));
                        if (lag > s.ShowLag) s.ShowLag = lag;
                    }
                    if (ev == EVENT_OBJECT_LOCATIONCHANGE && idObject == 0 && idChild == 0 && s.NativeSettle && w == s.Popup && IsWindowVisible(w))
                    {
                        RECTI nr;
                        if (GetWindowRectRaw(w, out nr) && nr.Left > -20000 && nr.Top != s.AnchorY + 1 && s.Rehid < 30)
                        {
                            s.Rehid++;
                            PlaceUnderIcon(s, w);
                        }
                        return;
                    }
                    if (ev == EVENT_OBJECT_LOCATIONCHANGE && idObject == 0 && idChild == 0 && s.Hidden.Contains(w)
                        && s.SelectStart == DateTime.MinValue && s.Select.Length == 0 && IsWindowVisible(w))
                    {
                        // 藏到屏幕外的菜单被应用自己挪回来了（Qt 的菜单内容加载完、尺寸一变就按它记的位置重新摆，UU 的白色原菜单就一直挂着）：
                        // 记下新位置，再挪走。选菜单项时我们自己会把它放回原位去点，那时不管
                        RECTI now;
                        if (GetWindowRect(w, out now) && now.Left > -20000 && s.Rehid < 30)
                        {
                            s.Rehid++;
                            HiddenInfo hi;
                            if (s.Info.TryGetValue(w, out hi)) hi.Rect = now;
                            HideWnd(s, w);
                        }
                        return;
                    }
                    if (ev == EVENT_OBJECT_LOCATIONCHANGE)
                    {
                        // 应用自己的菜单摆到图标下面后，应用又把它挪走（罗技会再挪到贴着屏幕右边）：跟着摆回来，最多 6 次免得来回抢
                        if (idObject != 0 || idChild != 0) return;
                        if (s.Phase == 0 && s.Button == "right" && s.SkippedWnds.Contains(w) && IsWindowVisible(w))
                        {
                            // 刚显示时尺寸/位置还不对被跳过了（罗技先 0 尺寸显示，再挪到右下角）：现在像菜单了就当场接过来摆到图标下
                            string c2 = ClassOf(w);
                            if (!c2.StartsWith("Chrome_WidgetWin") && LooksLikeMenu(s, w, c2, false))
                            {
                                s.SkippedWnds.Remove(w);
                                // WinUI 的菜单（罗技）读得出来：和弹在图标旁边时一样，藏起来读成 Mac 样式；别的应用的就原样摆到图标下
                                if (IsWinUI(c2)) TakePopup(s, w, c2); else if (!Unify(s, w, c2, "native-far")) UseNativeAsIs(s, w, c2, "native-far");
                            }
                            return;
                        }
                        if (s.Phase != 2 || w != s.Popup || s.Restore != "under-icon" || s.Replaced >= 6) return;
                        if (!IsWindowVisible(w)) return;
                        s.Replaced++;
                        PlaceUnderIcon(s, w);
                        return;
                    }
                    if (ev == EVENT_OBJECT_SHOW && (idObject != 0 || idChild != 0)) return;
                    if (GetAncestor(w, 2 /* GA_ROOT */) != w) return;
                    // 带 WS_CHILD 的「顶层」窗口是过渡状态：应用先单独显示菜单的内容层，马上再装进菜单外框（抖音的 FLUTTERVIEW → LynxContextMenu）。
                    // 以前把它当成菜单挪到屏幕外，装进外框后内容停在外面，菜单就成了一圈白边。不碰它，等外框出现
                    if ((GetWindowLongW(w, GWL_STYLE) & 0x40000000 /* WS_CHILD */) != 0) return;
                    if (!s.AppPids.Contains(PidOf(w)) || s.PreVisible.Contains(w) || s.Hidden.Contains(w)) return;
                    string cls = ClassOf(w);
                    if (cls.StartsWith("tooltips") || cls == "IME" || cls == "MSCTFIME UI") return;
                    if (s.Phase == 2) return; // 已经在显示应用自己的菜单了
                    if (cls == "SysShadow")
                    {
                        if (s.Phase != 0 || s.Button == "right") HideWnd(s, w);
                        return;
                    }
                    bool isMenu = cls == "#32768";
                    if (!isMenu && s.Button != "right") return; // 左键：只接管 Win32 菜单，别的（主窗口、应用自己的面板）照常显示
                    if (!isMenu && s.Phase == 0 && s.Button == "right" && cls.StartsWith("Qt") && cls.IndexOf("Popup", StringComparison.Ordinal) >= 0)
                    {
                        // Qt 的菜单（UU 等）：先藏起来读（自绘控件也能按位置读出来）；读不出（微信什么都不提供）就马上原样显示应用自己的菜单，
                        // 不会再冒出我们的兜底菜单（以前两层菜单叠在一起）
                        if (Learned(s) == "empty") { if (!Unify(s, w, cls, "native-learned")) UseNativeSettled(s, w, cls, "native-learned"); return; }
                        TakePopup(s, w, cls);
                        return;
                    }
                    if (!isMenu && s.Phase == 0 && s.Button == "right" && !cls.StartsWith("Chrome_WidgetWin")
                        && LooksLikeMenu(s, w, cls, false) && !LooksLikeMenu(s, w, cls, true))
                    {
                        // 像菜单、只是离图标很远：应用以为任务栏还在底下，把菜单弹到了右下角（罗技 G HUB 的 WinUI 菜单）。
                        // 以前要等 0.7~1.2 秒确认没有别的菜单才挪，这段时间它一直停在右下角。现在当场挪到图标下面
                        if (IsWinUI(cls)) TakePopup(s, w, cls); else if (!Unify(s, w, cls, "native-far")) UseNativeAsIs(s, w, cls, "native-far");
                        return;
                    }
                    if (!isMenu && !LooksLikeMenu(s, w, cls, s.Phase == 0 || s.Phase == 5))
                    {
                        if (s.Skipped.Length < 160)
                        {
                            RECTI sr; GetWindowRect(w, out sr);
                            s.Skipped += (s.Skipped.Length > 0 ? "," : "") + cls + "@" + sr.Left + "," + sr.Top + "," + (sr.Right - sr.Left) + "x" + (sr.Bottom - sr.Top);
                        }
                        s.SkippedWnds.Add(w);
                        return;
                    }

                    if (s.Phase == 0)
                    {
                        // 以前读过、读不出菜单项的应用（抖音的 Lynx 菜单、WPS 云服务的 Qt 窗口…）：别再藏起来读 2 秒多，
                        // 直接把它自己的菜单摆到图标下面（和微信一样）。Chromium 窗口不一定是菜单，不走这条
                        if (s.Button == "right" && !isMenu && !cls.StartsWith("Chrome_WidgetWin") && Learned(s) == "empty")
                        {
                            if (!Unify(s, w, cls, "native-learned")) UseNativeSettled(s, w, cls, "native-learned");
                            return;
                        }
                        TakePopup(s, w, cls);
                        return;
                    }
                    if (isMenu && s.Phase == 5 && s.PopupClass != "#32768")
                    {
                        // 先抓到的不是 Win32 菜单（比如 Electron 冒出来的窗口），真正的 #32768 来了：先抓的原样放回，改读这个
                        if (s.Popup != IntPtr.Zero) { s.PreVisible.Add(s.Popup); UnhideWnd(s, s.Popup, 0, 0, false); }
                        s.Skipped += (s.Skipped.Length > 0 ? "," : "") + "replaced:" + s.PopupClass;
                        TakePopup(s, w, cls);
                        return;
                    }
                    // 之后出现的（子菜单 / 选择过程中的下一层）也藏起来
                    HideWnd(s, w);
                    if (s.Phase == 4 && isMenu)
                    {
                        s.SubWnd = w;
                        PostMessageW(hwnd, WM_APP_MENU, new IntPtr(MSG_SELECT_STEP), IntPtr.Zero);
                    }
                }
                catch { }
            }

            // ───────── 读菜单项（后台线程，UIA 跨进程可能慢，不能卡住钩子所在的线程） ─────────
            static void StartRead(Session s, IntPtr w, string cls, int level, string parentKey)
            {
                s.ReadGen++;
                int gen = s.ReadGen;
                s.ReadStart = DateTime.UtcNow;
                // 总预算：Win32 菜单读得很快；Qt / Chromium 读不到就 600ms 内放弃，WinUI（XAML 岛里的 MenuFlyout）给长一点
                s.ReadBudget = cls == "#32768" ? 1500 : (cls.StartsWith("WinUI") || cls.StartsWith("Microsoft.UI") || cls.StartsWith("Windows.UI")) ? 900
                    : (cls.StartsWith("Qt") || cls.StartsWith("TXGui")) ? 1200 : 600;
                int budget = s.ReadBudget;
                bool strict = cls.StartsWith("Chrome_WidgetWin"); // Chromium 窗口只有真的有 MenuItem 才算菜单
                bool selfDrawn = cls.StartsWith("Qt") || cls.StartsWith("TXGui"); // 自绘菜单：第一轮就用通用读法
                string hint = Learned(s);
                var t = new Thread(() =>
                {
                    var res = new ReadResult { S = s, Gen = gen, Level = level, ParentKey = parentKey };
                    var tRead = DateTime.UtcNow;
                    try
                    {
                        if (cls == "#32768")
                        {
                            ReadHMenuPopup(w, res);
                            if (res.Items == null)
                            {
                                string err = res.Error;
                                var r2 = new ReadResult { S = s, Gen = gen };
                                try { ReadMsaa(w, r2); } catch (Exception ex) { r2.Error = "msaa " + ex.GetType().Name; }
                                if (r2.Items != null) { res.Items = r2.Items; res.Map = r2.Map; res.Method = "hmenu>msaa"; res.HMenu = IntPtr.Zero; }
                                else res.Error = err + "; " + r2.Error;
                            }
                        }
                        else
                        {
                            // Chromium / Electron 的菜单：先用它原生支持的 MSAA 读（UIA 要它现搭一层，约 0.4 秒），读不到再走老路
                            if (strict)
                            {
                                var rm = new ReadResult { S = s, Gen = gen };
                                try { ReadMsaa(w, rm); } catch (Exception ex) { rm.Error = "msaa " + ex.GetType().Name; }
                                if (rm.Items != null) { res.Items = rm.Items; res.Map = rm.Map; res.Method = "msaa-first"; }
                            }
                            if (res.Items == null) ReadWithRetries(w, res, budget, strict, selfDrawn, hint);
                        }
                    }
                    catch (Exception ex) { res.Error = ex.GetType().Name + ": " + ex.Message; res.Items = null; }
                    res.ReadMs = (int)(DateTime.UtcNow - tRead).TotalMilliseconds;
                    readQueue.Enqueue(res);
                    PostMessageW(hwnd, WM_APP_MENU, new IntPtr(MSG_READ_DONE), IntPtr.Zero);
                }) { IsBackground = true };
                t.Start();
            }

            // Qt 收到第一个 WM_GETOBJECT 才建无障碍树，WinUI 的菜单也要等一下：UIA（结构化遍历）→ MSAA，每 120ms 重试，直到预算用完
            static void ReadWithRetries(IntPtr w, ReadResult res, int budget, bool strict, bool selfDrawn, string hint)
            {
                var start = DateTime.UtcNow;
                string err = "";
                while (true)
                {
                    res.Tries++;
                    bool last = (DateTime.UtcNow - start).TotalMilliseconds + 160 > budget;
                    try
                    {
                        if (hint == "layout" && res.Tries <= 3)
                        {
                            // 上次就是按位置读出来的：直接按位置读，不再先走两遍结构遍历
                            var root = AutomationElement.FromHandle(w);
                            var li = new List<Dictionary<string, object>>(); var mp = new Dictionary<string, object>();
                            CollectByPosition(root, li, mp, "");
                            TrimSeparators(li);
                            if (CountNamed(li) > 0) { res.Items = li; res.Map = mp; res.Method = "uia-layout*" + (res.Tries > 1 ? "#" + res.Tries : ""); return; }
                        }
                        ReadUiaTree(AutomationElement.FromHandle(w), res, "", !strict && (selfDrawn || res.Tries >= 2 || last));
                        if (res.Items != null) { if (res.Tries > 1) res.Method += "#" + res.Tries; return; }
                        err = res.Error;
                        // 连着几次一个节点都没有（微信的托盘菜单就是这样）：别等满预算，马上让应用自己的菜单出来
                        if (res.Nodes == 0 && res.Tries >= 3) { res.Method = "uia-empty"; res.Items = null; res.Error = err; return; }
                    }
                    catch (Exception ex) { err = "uia " + ex.GetType().Name; }
                    try
                    {
                        var r2 = new ReadResult();
                        ReadMsaa(w, r2);
                        if (r2.Items != null) { res.Items = r2.Items; res.Map = r2.Map; res.Method = "msaa" + (res.Tries > 1 ? "#" + res.Tries : ""); return; }
                        err += "; " + r2.Error;
                    }
                    catch (Exception ex) { err += "; msaa " + ex.GetType().Name; }
                    if (last || (DateTime.UtcNow - start).TotalMilliseconds + 120 > budget) break;
                    Thread.Sleep(120);
                }
                res.Method = "uia+msaa";
                res.Items = null;
                res.Error = err;
            }

            static string StripMnemonic(string s)
            {
                var sb = new StringBuilder(s.Length);
                for (int i = 0; i < s.Length; i++)
                {
                    if (s[i] == '&')
                    {
                        if (i + 1 < s.Length && s[i + 1] == '&') { sb.Append('&'); i++; }
                        continue;
                    }
                    sb.Append(s[i]);
                }
                string t = sb.ToString();
                var m = System.Text.RegularExpressions.Regex.Match(t, @"^(.*?)\s*\([A-Za-z0-9]\)(\.\.\.|…)?$");
                if (m.Success) t = m.Groups[1].Value + m.Groups[2].Value;
                return t.Trim();
            }

            static List<Dictionary<string, object>> ReadHMenu(IntPtr hm, int depth, ref bool readable)
            {
                var items = new List<Dictionary<string, object>>();
                int count = GetMenuItemCount(hm);
                if (count <= 0) { readable = false; return items; }
                IntPtr buf = Marshal.AllocHGlobal(1024 * 2);
                try
                {
                    for (int i = 0; i < count; i++)
                    {
                        var mii = new MENUITEMINFOW
                        {
                            cbSize = Marshal.SizeOf(typeof(MENUITEMINFOW)),
                            fMask = MIIM_FTYPE | MIIM_STATE | MIIM_SUBMENU | MIIM_STRING | MIIM_ID,
                            dwTypeData = buf, cch = 1023,
                        };
                        Marshal.WriteInt16(buf, 0, 0);
                        if (!GetMenuItemInfoW(hm, (uint)i, true, ref mii)) { readable = false; break; }
                        bool sep = (mii.fType & MFT_SEPARATOR) != 0;
                        string text = "";
                        if (!sep && mii.cch > 0) text = Marshal.PtrToStringUni(buf, (int)Math.Min(mii.cch, 1023));
                        string label = text, shortcut = "";
                        int tab = text.IndexOf('\t');
                        if (tab >= 0) { label = text.Substring(0, tab); shortcut = text.Substring(tab + 1).Trim(); }
                        var d = new Dictionary<string, object>
                        {
                            { "label", sep ? "" : StripMnemonic(label) },
                            { "shortcut", shortcut },
                            { "separator", sep },
                            { "disabled", (mii.fState & MFS_GRAYED) != 0 },
                            { "checked", (mii.fState & MFS_CHECKED) != 0 },
                            { "radio", (mii.fType & MFT_RADIOCHECK) != 0 },
                            { "isDefault", (mii.fState & MFS_DEFAULT) != 0 },
                        };
                        if (mii.hSubMenu != IntPtr.Zero)
                        {
                            if (depth < 3) d["submenu"] = ReadHMenu(mii.hSubMenu, depth + 1, ref readable);
                            else d["submenu"] = new List<Dictionary<string, object>>();
                        }
                        items.Add(d);
                    }
                }
                finally { Marshal.FreeHGlobal(buf); }
                return items;
            }

            static bool HasEmptyLabels(List<Dictionary<string, object>> items)
            {
                foreach (var d in items)
                {
                    if ((bool)d["separator"]) continue;
                    if (((string)d["label"]).Length == 0) return true;
                    object sub;
                    if (d.TryGetValue("submenu", out sub) && HasEmptyLabels((List<Dictionary<string, object>>)sub)) return true;
                }
                return false;
            }

            static void ReadHMenuPopup(IntPtr w, ReadResult res)
            {
                IntPtr hm;
                if (SendMessageTimeoutW(w, MN_GETHMENU, IntPtr.Zero, IntPtr.Zero, 0x0002, 500, out hm) == IntPtr.Zero || hm == IntPtr.Zero)
                {
                    res.Error = "MN_GETHMENU failed";
                    return;
                }
                res.HMenu = hm;
                bool readable = true;
                var items = ReadHMenu(hm, 0, ref readable);
                res.Method = "hmenu";
                if (readable && HasEmptyLabels(items))
                {
                    // 自绘菜单没有文字：用 UI Automation（MSAA 代理）的名字补第一层
                    try
                    {
                        var root = AutomationElement.FromHandle(w);
                        var kids = root.FindAll(TreeScope.Descendants, new OrCondition(
                            new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.MenuItem),
                            new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Separator)));
                        if (kids.Count == items.Count)
                        {
                            for (int i = 0; i < items.Count; i++)
                            {
                                if ((bool)items[i]["separator"] || ((string)items[i]["label"]).Length > 0) continue;
                                string n = "";
                                try { n = kids[i].Current.Name ?? ""; } catch { }
                                items[i]["label"] = StripMnemonic(n);
                            }
                            res.Method = "hmenu+uia";
                        }
                    }
                    catch { }
                }
                if (!readable || HasEmptyLabels(items)) { res.Error = "unreadable items"; return; }
                res.Items = items;
            }

            static int CountNamed(List<Dictionary<string, object>> items)
            {
                int n = 0;
                foreach (var d in items) if (!(bool)d["separator"] && ((string)d["label"]).Length > 0) n++;
                return n;
            }

            static Dictionary<string, object> MakeItem(string name, string shortcut, bool sep, bool enabled, bool isChecked)
            {
                string label = name, sc = shortcut ?? "";
                int tab = name.IndexOf('\t');
                if (tab >= 0) { label = name.Substring(0, tab); if (sc.Length == 0) sc = name.Substring(tab + 1).Trim(); }
                return new Dictionary<string, object>
                {
                    { "label", sep ? "" : StripMnemonic(label) }, { "shortcut", sc }, { "separator", sep },
                    { "disabled", !enabled }, { "checked", isChecked }, { "radio", false }, { "isDefault", false },
                };
            }

            static void TrimSeparators(List<Dictionary<string, object>> list)
            {
                while (list.Count > 0 && (bool)list[list.Count - 1]["separator"]) list.RemoveAt(list.Count - 1);
            }

            // UI Automation：从弹窗根节点往下走（Raw 视图，WinUI 的 XAML 岛、Qt、Chromium 的菜单项都可能套在几层容器里）。
            // 菜单项下面再找到的菜单项算它的子菜单；容器里的项算在当前这一层。generic = 没有 MenuItem 时也收列表项/按钮（Qt 自绘的弹窗）
            static void ReadUiaTree(AutomationElement root, ReadResult res, string prefix, bool generic)
            {
                res.Method = "uia";
                res.Items = null;
                if (root == null) { res.Error = "no element"; return; }
                var map = new Dictionary<string, object>();
                var items = new List<Dictionary<string, object>>();
                int count = 0;
                // 先一次把整棵树连同要用的属性取回来（跨进程只问一次）；Chromium / Electron 的菜单这样从约 0.5 秒降到几十毫秒
                AutomationElement croot = CacheTree(root);
                if (croot != null)
                {
                    try { WalkUiaCached(croot, items, map, prefix, 0, ref count, false); res.Method = "uia-c"; }
                    catch { items.Clear(); map.Clear(); count = 0; croot = null; }
                }
                if (croot == null) WalkUia(root, items, map, prefix, 0, ref count, false);
                res.Nodes = count;
                if (CountNamed(items) == 0 && generic)
                {
                    items.Clear(); map.Clear(); count = 0;
                    WalkUia(root, items, map, prefix, 0, ref count, true);
                    res.Method = "uia-generic";
                    if (CountNamed(items) == 0 || prefix.Length == 0)
                    {
                        // 自绘的弹窗（Qt 的 ui_kit 菜单、QQ 音乐的 TXGui）：菜单项是按钮 / 文字，按屏幕位置排成行
                        var li = new List<Dictionary<string, object>>(); var mp = new Dictionary<string, object>();
                        CollectByPosition(root, li, mp, prefix);
                        if (CountNamed(li) > 0) { items = li; map = mp; res.Method = "uia-layout"; }
                    }
                }
                TrimSeparators(items);
                if (CountNamed(items) == 0) { res.Error = "no menu items (" + count + " nodes)"; return; }
                res.Items = items;
                res.Map = map;
            }

            class Box { public double X, Y, Width, Height; }
            static string LastLayout = "";

            // 元素在屏幕上的范围（物理像素）。Rect 类型在 WindowsBase 里，这里不引用它，用反射读四个数
            static Box BoundsOf(AutomationElement e)
            {
                try
                {
                    object o = e.GetCurrentPropertyValue(AutomationElement.BoundingRectangleProperty);
                    if (o == null) return null;
                    var t = o.GetType();
                    double x = (double)t.GetProperty("X").GetValue(o, null), y = (double)t.GetProperty("Y").GetValue(o, null);
                    double w = (double)t.GetProperty("Width").GetValue(o, null), h = (double)t.GetProperty("Height").GetValue(o, null);
                    if (double.IsInfinity(x) || double.IsNaN(x) || w <= 0 || h <= 0) return null;
                    return new Box { X = x, Y = y, Width = w, Height = h };
                }
                catch { return null; }
            }
            class Cand { public string Name; public Box R; public AutomationElement El; public bool Enabled; public bool Invokable; }

            // 自绘弹窗：把带名字的按钮 / 文字 / 列表项都找出来，按屏幕位置排：同一行（中线相差 < 行高一半）从左到右，行与行从上到下；
            // 同名的（按钮里套着一个同名文字）只留一个；单个字的名字多半是图标字体，不要；行距明显变大处加分隔线
            static void CollectByPosition(AutomationElement root, List<Dictionary<string, object>> list, Dictionary<string, object> map, string prefix)
            {
                var all = new List<Cand>();
                var sepYs = new List<double>(); // 菜单自己带的分隔线（WinUI 的 MenuFlyoutSeparator）
                AutomationElementCollection found;
                try { found = root.FindAll(TreeScope.Descendants, Condition.TrueCondition); } catch { return; }
                int n = 0;
                foreach (AutomationElement e in found)
                {
                    if (++n > 400) break;
                    try
                    {
                        var c = e.Current;
                        var ct = c.ControlType;
                        if (ct == ControlType.Separator)
                        {
                            var sr = BoundsOf(e);
                            if (sr != null) sepYs.Add(sr.Y + sr.Height / 2);
                            continue;
                        }
                        string name = (c.Name ?? "").Trim();
                        if (name.Length < 2) continue;
                        if (!(ct == ControlType.Button || ct == ControlType.Text || ct == ControlType.ListItem || ct == ControlType.MenuItem ||
                              ct == ControlType.CheckBox || ct == ControlType.RadioButton || ct == ControlType.Hyperlink)) continue;
                        var r = BoundsOf(e);
                        if (r == null || r.Width < 4 || r.Height < 4) continue;
                        object pat;
                        bool inv = e.TryGetCurrentPattern(InvokePattern.Pattern, out pat) || e.TryGetCurrentPattern(TogglePattern.Pattern, out pat);
                        all.Add(new Cand { Name = name, R = r, El = e, Enabled = c.IsEnabled, Invokable = inv });
                    }
                    catch { }
                }
                // 同名去重：优先留能直接调用的（按钮），其次留面积大的
                var byName = new Dictionary<string, Cand>();
                foreach (var c in all)
                {
                    Cand old;
                    if (!byName.TryGetValue(c.Name, out old)) { byName[c.Name] = c; continue; }
                    bool better = (c.Invokable && !old.Invokable) || (c.Invokable == old.Invokable && c.R.Width * c.R.Height > old.R.Width * old.R.Height);
                    if (better) byName[c.Name] = c;
                }
                var cands = new List<Cand>(byName.Values);
                if (cands.Count == 0) return;
                cands.Sort((a, b) => (a.R.Y + a.R.Height / 2).CompareTo(b.R.Y + b.R.Height / 2));
                // 分行
                var rows = new List<List<Cand>>();
                foreach (var c in cands)
                {
                    double cy = c.R.Y + c.R.Height / 2;
                    var last = rows.Count > 0 ? rows[rows.Count - 1] : null;
                    if (last != null)
                    {
                        var f = last[0];
                        double fy = f.R.Y + f.R.Height / 2;
                        if (Math.Abs(cy - fy) < Math.Max(8, Math.Min(f.R.Height, c.R.Height) / 2)) { last.Add(c); continue; }
                    }
                    rows.Add(new List<Cand> { c });
                }
                var centers = new List<double>();
                foreach (var row in rows) { row.Sort((a, b) => a.R.X.CompareTo(b.R.X)); centers.Add(row[0].R.Y + row[0].R.Height / 2); }
                try
                {
                    var lb = new StringBuilder();
                    double oy = rows[0][0].R.Y;
                    foreach (var row in rows) foreach (var c in row)
                        lb.Append(c.Name.Length > 6 ? c.Name.Substring(0, 6) : c.Name).Append('@').Append((int)(c.R.Y - oy)).Append('+').Append((int)c.R.Height)
                          .Append(':').Append((int)c.R.X).Append(c.Invokable ? "i" : "").Append(c.El.Current.ControlType == ControlType.Text ? "t" : "").Append(' ');
                    LastLayout = lb.ToString();
                }
                catch { }
                var gaps = new List<double>();
                for (int i = 1; i < centers.Count; i++) gaps.Add(centers[i] - centers[i - 1]);
                // 分隔线：比普通行距明显大的地方。普通行距取下四分位（QQ 音乐 32，分隔处 45~50；中位数会被分隔处拉高，以前一条都认不出）
                double sepAt = 0;
                if (gaps.Count >= 2)
                {
                    var g2 = new List<double>(gaps); g2.Sort();
                    double q1 = g2[(g2.Count - 1) / 4];
                    sepAt = Math.Max(q1 * 1.3, q1 + 6);
                }
                for (int i = 0; i < rows.Count; i++)
                {
                    bool sepBetween = false;
                    if (i > 0) foreach (double sy in sepYs) if (sy > centers[i - 1] && sy < centers[i]) { sepBetween = true; break; }
                    if (i > 0 && (sepBetween || (sepAt > 0 && gaps[i - 1] > sepAt)) && list.Count > 0 && !(bool)list[list.Count - 1]["separator"])
                        list.Add(MakeItem("", "", true, true, false));
                    foreach (var c in rows[i])
                    {
                        string key = prefix.Length == 0 ? list.Count.ToString() : prefix + "," + list.Count;
                        list.Add(MakeItem(c.Name, "", false, c.Enabled, false));
                        map[key] = c.El;
                    }
                }
            }

            static AutomationElement CacheTree(AutomationElement root)
            {
                try
                {
                    var cr = new CacheRequest();
                    cr.TreeScope = TreeScope.Subtree;
                    cr.TreeFilter = Automation.RawViewCondition;
                    cr.AutomationElementMode = AutomationElementMode.Full;
                    cr.Add(AutomationElement.ControlTypeProperty);
                    cr.Add(AutomationElement.NameProperty);
                    cr.Add(AutomationElement.AcceleratorKeyProperty);
                    cr.Add(AutomationElement.IsEnabledProperty);
                    cr.Add(AutomationElement.IsTogglePatternAvailableProperty);
                    cr.Add(AutomationElement.IsSelectionItemPatternAvailableProperty);
                    cr.Add(AutomationElement.IsExpandCollapsePatternAvailableProperty);
                    cr.Add(TogglePattern.ToggleStateProperty);
                    cr.Add(SelectionItemPattern.IsSelectedProperty);
                    cr.Add(ExpandCollapsePattern.ExpandCollapseStateProperty);
                    return root.GetUpdatedCache(cr);
                }
                catch { return null; }
            }

            static object CachedProp(AutomationElement e, AutomationProperty p)
            {
                try
                {
                    object v = e.GetCachedPropertyValue(p, true);
                    return v == AutomationElement.NotSupported ? null : v;
                }
                catch { return null; }
            }

            // 和 WalkUia 一样的规则，只是全部读缓存（不再一项一项跨进程问）
            static void WalkUiaCached(AutomationElement parent, List<Dictionary<string, object>> list, Dictionary<string, object> map, string prefix, int depth, ref int count, bool generic)
            {
                if (depth > 12 || count > 300) return;
                AutomationElementCollection kids;
                try { kids = parent.CachedChildren; } catch { return; }
                if (kids == null) return;
                foreach (AutomationElement child in kids)
                {
                    if (count > 300) break;
                    count++;
                    var ct = CachedProp(child, AutomationElement.ControlTypeProperty) as ControlType;
                    if (ct == null) continue;
                    string name = (CachedProp(child, AutomationElement.NameProperty) as string) ?? "";
                    string acc = (CachedProp(child, AutomationElement.AcceleratorKeyProperty) as string) ?? "";
                    object en = CachedProp(child, AutomationElement.IsEnabledProperty);
                    bool enabled = !(en is bool) || (bool)en;
                    bool isItem = ct == ControlType.MenuItem || (generic && (ct == ControlType.ListItem || ct == ControlType.Button ||
                        ct == ControlType.CheckBox || ct == ControlType.RadioButton || ct == ControlType.Hyperlink || ct == ControlType.DataItem));
                    if (ct == ControlType.Separator)
                    {
                        if (list.Count > 0 && !(bool)list[list.Count - 1]["separator"]) list.Add(MakeItem("", "", true, true, false));
                    }
                    else if (isItem)
                    {
                        if (name.Trim().Length > 0)
                        {
                            string key = prefix.Length == 0 ? list.Count.ToString() : prefix + "," + list.Count;
                            bool isChecked = false, expandable = false;
                            object ts = CachedProp(child, TogglePattern.ToggleStateProperty);
                            if (ts is ToggleState) isChecked = (ToggleState)ts == ToggleState.On;
                            if (!isChecked && ct == ControlType.MenuItem)
                            {
                                object sel = CachedProp(child, SelectionItemPattern.IsSelectedProperty);
                                if (sel is bool) isChecked = (bool)sel;
                            }
                            object ec = CachedProp(child, ExpandCollapsePattern.ExpandCollapseStateProperty);
                            if (ec is ExpandCollapseState) expandable = (ExpandCollapseState)ec != ExpandCollapseState.LeafNode;
                            var d = MakeItem(name, acc, false, enabled, isChecked);
                            var subs = new List<Dictionary<string, object>>();
                            WalkUiaCached(child, subs, map, key, depth + 1, ref count, generic);
                            TrimSeparators(subs);
                            if (CountNamed(subs) > 0) d["submenu"] = subs;
                            else if (expandable) d["lazySubmenu"] = true;
                            map[key] = child;
                            list.Add(d);
                        }
                    }
                    else WalkUiaCached(child, list, map, prefix, depth + 1, ref count, generic);
                }
            }

            static void WalkUia(AutomationElement parent, List<Dictionary<string, object>> list, Dictionary<string, object> map, string prefix, int depth, ref int count, bool generic)
            {
                if (depth > 12 || count > 300) return;
                var walker = TreeWalker.RawViewWalker;
                AutomationElement child = null;
                try { child = walker.GetFirstChild(parent); } catch { return; }
                while (child != null && count <= 300)
                {
                    count++;
                    ControlType ct = null;
                    string name = "", acc = "";
                    bool enabled = true;
                    try
                    {
                        var cur = child.Current;
                        ct = cur.ControlType;
                        name = cur.Name ?? "";
                        acc = cur.AcceleratorKey ?? "";
                        enabled = cur.IsEnabled;
                    }
                    catch { ct = null; }
                    if (ct != null)
                    {
                        bool isItem = ct == ControlType.MenuItem || (generic && (ct == ControlType.ListItem || ct == ControlType.Button ||
                            ct == ControlType.CheckBox || ct == ControlType.RadioButton || ct == ControlType.Hyperlink || ct == ControlType.DataItem));
                        if (ct == ControlType.Separator)
                        {
                            if (list.Count > 0 && !(bool)list[list.Count - 1]["separator"]) list.Add(MakeItem("", "", true, true, false));
                        }
                        else if (isItem)
                        {
                            if (name.Trim().Length > 0)
                            {
                                string key = prefix.Length == 0 ? list.Count.ToString() : prefix + "," + list.Count;
                                bool isChecked = false, expandable = false;
                                object pat;
                                try { if (child.TryGetCurrentPattern(TogglePattern.Pattern, out pat)) isChecked = ((TogglePattern)pat).Current.ToggleState == ToggleState.On; } catch { }
                                try { if (!isChecked && child.TryGetCurrentPattern(SelectionItemPattern.Pattern, out pat) && ct == ControlType.MenuItem) isChecked = ((SelectionItemPattern)pat).Current.IsSelected; } catch { }
                                try
                                {
                                    if (child.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out pat))
                                        expandable = ((ExpandCollapsePattern)pat).Current.ExpandCollapseState != ExpandCollapseState.LeafNode;
                                }
                                catch { }
                                var d = MakeItem(name, acc, false, enabled, isChecked);
                                var subs = new List<Dictionary<string, object>>();
                                WalkUia(child, subs, map, key, depth + 1, ref count, generic);
                                TrimSeparators(subs);
                                if (CountNamed(subs) > 0) d["submenu"] = subs;
                                else if (expandable) d["lazySubmenu"] = true;
                                map[key] = child;
                                list.Add(d);
                            }
                        }
                        else WalkUia(child, list, map, prefix, depth + 1, ref count, generic);
                    }
                    try { child = walker.GetNextSibling(child); } catch { child = null; }
                }
            }

            // MSAA：AccessibleObjectFromWindow(OBJID_CLIENT)，往下找 ROLE_SYSTEM_MENUITEM（Qt 5 的菜单只有 MSAA）
            static void ReadMsaa(IntPtr w, ReadResult res)
            {
                res.Method = "msaa";
                res.Items = null;
                object o;
                Guid iid = IID_IAccessible;
                int hr = AccessibleObjectFromWindow(w, OBJID_CLIENT, ref iid, out o);
                var acc = o as IAcc;
                if (hr != 0 || acc == null) { res.Error = "msaa: no object (" + hr + ")"; return; }
                var map = new Dictionary<string, object>();
                var items = new List<Dictionary<string, object>>();
                int count = 0;
                WalkMsaa(acc, items, map, "", 0, ref count);
                TrimSeparators(items);
                if (CountNamed(items) == 0) { res.Error = "msaa: no menu items (" + count + " nodes)"; return; }
                res.Items = items;
                res.Map = map;
            }

            static void WalkMsaa(IAcc parent, List<Dictionary<string, object>> list, Dictionary<string, object> map, string prefix, int depth, ref int count)
            {
                if (depth > 10 || count > 300) return;
                int n = 0;
                try { n = parent.get_accChildCount(); } catch { return; }
                if (n <= 0 || n > 200) return;
                var kids = new object[n];
                int got;
                try { if (AccessibleChildren(parent, 0, n, kids, out got) < 0) return; } catch { return; }
                for (int i = 0; i < got && count <= 300; i++)
                {
                    count++;
                    var ka = kids[i] as IAcc;
                    IAcc holder = ka;
                    int childId = 0;
                    if (ka == null)
                    {
                        if (!(kids[i] is int)) continue;
                        childId = (int)kids[i];
                        holder = parent;
                    }
                    int role = 0, state = 0;
                    string name = "";
                    try { object r = holder.get_accRole(childId); if (r is int) role = (int)r; } catch { }
                    try { object st = holder.get_accState(childId); if (st is int) state = (int)st; } catch { }
                    if ((state & 0x8000) != 0) continue; // STATE_SYSTEM_INVISIBLE
                    if (role == 21) // ROLE_SYSTEM_SEPARATOR
                    {
                        if (list.Count > 0 && !(bool)list[list.Count - 1]["separator"]) list.Add(MakeItem("", "", true, true, false));
                        continue;
                    }
                    if (role == 12) // ROLE_SYSTEM_MENUITEM
                    {
                        try { name = holder.get_accName(childId) ?? ""; } catch { }
                        if (name.Trim().Length == 0) continue;
                        string key = prefix.Length == 0 ? list.Count.ToString() : prefix + "," + list.Count;
                        var d = MakeItem(name, "", false, (state & 0x1) == 0, (state & 0x10) != 0);
                        if (ka != null)
                        {
                            var subs = new List<Dictionary<string, object>>();
                            WalkMsaa(ka, subs, map, key, depth + 1, ref count);
                            TrimSeparators(subs);
                            if (CountNamed(subs) > 0) d["submenu"] = subs;
                        }
                        if (!d.ContainsKey("submenu") && (state & 0x40000000) != 0) d["disabled"] = true; // 有子菜单但读不到：不让点（点了会在看不见的菜单里展开）
                        map[key] = new MsaaRef { Acc = holder, Child = childId };
                        list.Add(d);
                        continue;
                    }
                    if (ka != null) WalkMsaa(ka, list, map, prefix, depth + 1, ref count);
                }
            }

            // ───────── 主线程上的后续处理 ─────────
            static void OnMenuMessage(int what)
            {
                var s = session;
                if (what == MSG_READ_DONE)
                {
                    ReadResult res;
                    while (readQueue.TryDequeue(out res))
                    {
                        if (res.S != session || session == null) continue;
                        OnReadDone(res);
                    }
                    return;
                }
                if (s == null) return;
                if (what == MSG_OUTSIDE)
                {
                    string over = IdUnderPoint(pendingOutsideX, pendingOutsideY);
                    string id = s.Icon.Id;
                    CancelSession();
                    EmitEvent(new Dictionary<string, object>
                    {
                        { "event", "menu-closed" }, { "id", id }, { "overId", over != id ? over : "" }, { "button", pendingOutsideButton },
                    });
                    // 会话等应用的菜单真正消失后在 SessionTick 里结束
                }
                else if (what == MSG_ICON_CLICK)
                {
                    string id = s.Icon.Id;
                    CancelSession();
                    EmitEvent(new Dictionary<string, object> { { "event", "menu-closed" }, { "id", id }, { "overId", "" } });
                }
                else if (what == MSG_SELECT_STEP)
                {
                    ContinueHMenuSelect(s);
                }
            }

            // 每种读法的失败原因都是「读到了窗口、没有菜单项」（不是超时、没找到之类偶然的失败）
            static bool AllNoItems(string err)
            {
                if (string.IsNullOrEmpty(err)) return false;
                foreach (var part in err.Split(';'))
                    if (part.Trim().Length > 0 && part.IndexOf("no menu items", StringComparison.Ordinal) < 0) return false;
                return true;
            }

            static void OnReadDone(ReadResult res)
            {
                var s = res.S;
                if (res.Level > 0)
                {
                    // UIA 子菜单展开后的内容
                    if (res.Items == null) { s.Fail = "submenu read: " + res.Error; return; }
                    if (res.Map != null) foreach (var kv in res.Map) s.ItemMap[kv.Key] = kv.Value;
                    EmitEvent(new Dictionary<string, object>
                    {
                        { "event", "menu-sub" }, { "id", s.Icon.Id }, { "path", res.ParentKey }, { "items", res.Items },
                    });
                    return;
                }
                if (res.Gen != s.ReadGen || s.Phase != 5) return; // 已经超时显示原菜单了，或者换成读别的窗口了
                if (res.Method == "uia-empty") Learn(s, "empty");
                else if (res.Items == null && AllNoItems(res.Error)) Learn(s, "empty"); // 几种读法都读到了菜单、但里面没有菜单项（自己画的菜单）
                else if (res.Items != null && res.Method.StartsWith("uia-layout")) Learn(s, "layout");
                s.Method = res.Method;
                s.Tries = res.Tries;
                s.ReadMs = res.ReadMs;
                s.ReadAt = (int)(s.ReadStart - s.Start).TotalMilliseconds;
                s.ShownAt = (int)(DateTime.UtcNow - s.Start).TotalMilliseconds;
                if (res.Items == null)
                {
                    s.Fail = res.Error;
                    if (Unify(s, s.Popup, s.PopupClass, res.Method)) return;
                    ShowNative(s);
                    EmitEvent(new Dictionary<string, object>
                    {
                        { "event", "menu" }, { "id", s.Icon.Id }, { "skinned", false }, { "method", res.Method }, { "popupClass", s.PopupClass },
                    });
                    return;
                }
                s.ItemCount = res.Items.Count;
                s.HMenu = res.HMenu;
                s.ItemMap = res.Map ?? new Dictionary<string, object>();
                s.Names.Clear();
                foreach (var d in res.Items)
                {
                    if ((bool)d["separator"]) continue;
                    string l = (string)d["label"];
                    s.Names.Add(l.Length > 16 ? l.Substring(0, 16) + "…" : l);
                    if (s.Names.Count >= 5) break;
                }
                s.Phase = 1;
                EmitEvent(new Dictionary<string, object>
                {
                    { "event", "menu" }, { "id", s.Icon.Id }, { "skinned", true }, { "method", res.Method }, { "popupClass", s.PopupClass },
                    { "items", res.Items },
                });
                if (mouseFn == null) mouseFn = MouseProc;
                if (mouseHook == IntPtr.Zero) mouseHook = SetWindowsHookExW(WH_MOUSE_LL, mouseFn, GetModuleHandleW(IntPtr.Zero), 0);
                if (mouseHook == IntPtr.Zero) s.Fail = "mouse hook failed " + Marshal.GetLastWin32Error();
            }

            static bool InMenuRects(Session s, int x, int y)
            {
                lock (s.MenuRects)
                {
                    foreach (var r in s.MenuRects)
                        if (x >= r[0] && x < r[2] && y >= r[1] && y < r[3]) return true;
                }
                return false;
            }

            // 低级鼠标钩子：只在我们的菜单开着时装。这里只做判断和转发，不能耽搁
            static IntPtr MouseProc(int code, IntPtr wParam, IntPtr lParam)
            {
                try
                {
                    var s = session;
                    if (code >= 0 && s != null && s.Phase == 1)
                    {
                        int msg = wParam.ToInt32();
                        int x = Marshal.ReadInt32(lParam, 0), y = Marshal.ReadInt32(lParam, 4);
                        int flags = Marshal.ReadInt32(lParam, 12);
                        // 以前注入的输入一律不管：远程控制（ToDesk、向日葵）发来的点击全是「注入的」，远程操作时托盘菜单点不了。
                        // 我们自己只注入零位移的移动（GrantForeground），按键照常处理
                        if ((flags & 0x1) == 0 || wParam.ToInt32() != 0x0200)
                        {
                            bool inMenu = InMenuRects(s, x, y);
                            if (msg == 0x0200)
                            {
                                if ((DateTime.UtcNow - s.LastMouseEmit).TotalMilliseconds >= 15)
                                {
                                    s.LastMouseEmit = DateTime.UtcNow;
                                    Emit("{\"event\":\"menu-mouse\",\"id\":" + Json.Serialize(s.Icon.Id) + ",\"x\":" + x + ",\"y\":" + y + ",\"inside\":" + (inMenu ? "true" : "false") + "}");
                                }
                            }
                            else if (msg == 0x0201 || msg == 0x0204 || msg == 0x0207)
                            {
                                if (inMenu) { s.DownInside = true; return new IntPtr(1); }
                                string over = IdUnderPoint(x, y);
                                if (over == s.Icon.Id)
                                {
                                    s.SwallowUp = true;
                                    PostMessageW(hwnd, WM_APP_MENU, new IntPtr(MSG_ICON_CLICK), IntPtr.Zero);
                                    return new IntPtr(1);
                                }
                                pendingOutsideX = x; pendingOutsideY = y;
                                pendingOutsideButton = msg == 0x0204 ? "right" : "left";
                                PostMessageW(hwnd, WM_APP_MENU, new IntPtr(MSG_OUTSIDE), IntPtr.Zero);
                                if (over.Length > 0) { s.SwallowUp = true; return new IntPtr(1); } // 点在别的菜单栏图标上：交给菜单栏处理，别让它点两次
                            }
                            else if (msg == 0x0202 || msg == 0x0205 || msg == 0x0208)
                            {
                                if (s.DownInside)
                                {
                                    s.DownInside = false;
                                    Emit("{\"event\":\"menu-click\",\"id\":" + Json.Serialize(s.Icon.Id) + ",\"x\":" + x + ",\"y\":" + y + "}");
                                    return new IntPtr(1);
                                }
                                if (s.SwallowUp) { s.SwallowUp = false; return new IntPtr(1); }
                            }
                        }
                    }
                    else if (code >= 0 && s != null && s.SwallowUp)
                    {
                        int msg = wParam.ToInt32();
                        if (msg == 0x0202 || msg == 0x0205 || msg == 0x0208) { s.SwallowUp = false; return new IntPtr(1); }
                    }
                }
                catch { }
                return CallNextHookEx(mouseHook, code, wParam, lParam);
            }

            // ───────── 菜单栏发来的命令 ─────────
            static bool HandleMenuCommand(string c, Dictionary<string, object> cmd)
            {
                var s = session;
                if (c == "menu-rects")
                {
                    if (s == null) return true;
                    var list = new List<int[]>();
                    var arr = cmd.ContainsKey("rects") ? cmd["rects"] as System.Collections.IList : null;
                    if (arr != null)
                        foreach (var o in arr)
                        {
                            var r = o as System.Collections.IList;
                            if (r != null && r.Count >= 4) list.Add(new[] { ToInt(r[0]), ToInt(r[1]), ToInt(r[2]), ToInt(r[3]) });
                        }
                    lock (s.MenuRects) { s.MenuRects.Clear(); s.MenuRects.AddRange(list); }
                    return true;
                }
                if (c == "menu-select" || c == "menu-expand")
                {
                    if (s == null) return true;
                    var path = new List<int>();
                    var arr = cmd.ContainsKey("path") ? cmd["path"] as System.Collections.IList : null;
                    if (arr != null) foreach (var o in arr) path.Add(ToInt(o));
                    if (path.Count == 0) return true;
                    if (c == "menu-expand") ExpandUia(s, path);
                    else SelectPath(s, path);
                    return true;
                }
                return false;
            }

            static void SelectPath(Session s, List<int> path)
            {
                RemoveMouseHook();
                s.Phase = 4;
                s.SelectAt = DateTime.UtcNow;
                s.SelectStart = DateTime.UtcNow;
                if (s.PopupClass == "#32768" && s.HMenu != IntPtr.Zero)
                {
                    s.PendingPath = path;
                    s.PendingStep = 0;
                    s.SubWnd = s.Popup;
                    s.Select = "mn_dblclk";
                    ContinueHMenuSelect(s);
                    return;
                }
                // UI Automation / MSAA：在后台线程 Invoke / Toggle / 默认动作
                var parts = new List<string>();
                foreach (var n in path) parts.Add(n.ToString());
                object target;
                if (!s.ItemMap.TryGetValue(string.Join(",", parts), out target)) { s.Fail = "item path not found"; CancelSession(); return; }
                new Thread(() =>
                {
                    string how = "", fail = "";
                    try
                    {
                        var el = target as AutomationElement;
                        var mr = target as MsaaRef;
                        object pat;
                        if (el != null)
                        {
                            bool isText = false;
                            try { isText = el.Current.ControlType == ControlType.Text; } catch { }
                            // 自绘菜单里只是一段文字的项（UU）：「调用」不报错但什么也不做，按位置点它
                            if (isText && PostClickAt(s, s.Popup, el)) how = "post-click";
                            else if (el.TryGetCurrentPattern(InvokePattern.Pattern, out pat)) { ((InvokePattern)pat).Invoke(); how = "uia-invoke"; }
                            else if (el.TryGetCurrentPattern(TogglePattern.Pattern, out pat)) { ((TogglePattern)pat).Toggle(); how = "uia-toggle"; }
                            else if (el.TryGetCurrentPattern(SelectionItemPattern.Pattern, out pat)) { ((SelectionItemPattern)pat).Select(); how = "uia-select"; }
                            else if (PostClickAt(s, s.Popup, el)) how = "post-click";
                            else fail = "no invoke pattern";
                        }
                        else if (mr != null) { mr.Acc.accDoDefaultAction(mr.Child); how = "msaa-default"; }
                        else fail = "bad target";
                    }
                    catch (Exception ex) { fail = ex.GetType().Name + ": " + ex.Message; }
                    s.Select = how;
                    if (fail.Length > 0) s.Fail = fail;
                }) { IsBackground = true }.Start();
            }

            // 自绘菜单里只是一段文字的项（UU 的菜单）：按它在原生菜单里的位置，往菜单窗口投递一次移动+按下+松开（菜单藏在屏幕外也收得到，不动用户的鼠标）
            static bool PostClickAt(Session s, IntPtr popup, AutomationElement el)
            {
                if (popup == IntPtr.Zero || !IsWindow(popup)) return false;
                var r = BoundsOf(el);
                if (r == null) return false;
                var p = new POINTI { X = (int)(r.X + r.Width / 2), Y = (int)(r.Y + r.Height / 2) };
                ScreenToClient(popup, ref p); // 先算好在菜单里的相对位置
                // 菜单藏在屏幕外时 Qt 会把点击当成「点在菜单外」直接关掉：先放回原位再点（点完菜单就关了，最多闪一两帧）
                HiddenInfo info;
                Guard.Disarm();
                if (s != null && s.Info.TryGetValue(popup, out info))
                    SetWindowPos(popup, IntPtr.Zero, info.Rect.Left, info.Rect.Top, info.Rect.Right - info.Rect.Left, info.Rect.Bottom - info.Rect.Top, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
                Thread.Sleep(16);
                var lp = new IntPtr(((p.Y & 0xFFFF) << 16) | (p.X & 0xFFFF));
                PostMessageW(popup, 0x0200 /* WM_MOUSEMOVE */, IntPtr.Zero, lp);
                Thread.Sleep(30);
                PostMessageW(popup, 0x0201 /* WM_LBUTTONDOWN */, new IntPtr(1), lp);
                Thread.Sleep(30);
                PostMessageW(popup, 0x0202 /* WM_LBUTTONUP */, IntPtr.Zero, lp);
                return true;
            }

            // Win32 菜单：一层层选下去。当前层用 MN_SELECTITEM 选中；最后一层 MN_DBLCLK（不行再补回车）；中间层按 → 打开子菜单，等 WinEvent 报子菜单窗口
            static void ContinueHMenuSelect(Session s)
            {
                if (s.PendingPath == null || s.PendingStep >= s.PendingPath.Count) return;
                IntPtr w = s.SubWnd;
                if (w == IntPtr.Zero || !IsWindow(w)) { s.Fail = "menu window gone at step " + s.PendingStep; return; }
                int idx = s.PendingPath[s.PendingStep];
                IntPtr r;
                SendMessageTimeoutW(w, MN_SELECTITEM, new IntPtr(idx), IntPtr.Zero, 0x0002, 300, out r);
                bool last = s.PendingStep == s.PendingPath.Count - 1;
                s.PendingStep++;
                if (last)
                {
                    PostMessageW(w, MN_DBLCLK, new IntPtr(idx), IntPtr.Zero);
                    s.SelectAt = DateTime.UtcNow;
                }
                else
                {
                    s.Select = "mn_dblclk+submenu";
                    PostMessageW(w, WM_KEYDOWN, new IntPtr(VK_RIGHT), IntPtr.Zero);
                    PostMessageW(w, WM_KEYUP, new IntPtr(VK_RIGHT), IntPtr.Zero);
                    s.SubWnd = IntPtr.Zero; // 等子菜单窗口出现（OnWinEvent）
                    s.SelectAt = DateTime.UtcNow;
                }
            }

            static void ExpandUia(Session s, List<int> path)
            {
                if (s.PopupClass == "#32768" && s.HMenu != IntPtr.Zero) return;
                var parts = new List<string>();
                foreach (var n in path) parts.Add(n.ToString());
                string key = string.Join(",", parts);
                object target;
                if (s.Expanded.Contains(key) || !s.ItemMap.TryGetValue(key, out target)) return;
                var el = target as AutomationElement;
                if (el == null) return;
                s.Expanded.Add(key);
                new Thread(() =>
                {
                    var res = new ReadResult { S = s, Level = 1, ParentKey = key };
                    try
                    {
                        object pat;
                        if (el.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out pat)) ((ExpandCollapsePattern)pat).Expand();
                        for (int i = 0; i < 4; i++)
                        {
                            Thread.Sleep(i == 0 ? 180 : 120);
                            ReadUiaTree(el, res, key, false);
                            if (res.Items != null) break;
                        }
                    }
                    catch (Exception ex) { res.Error = ex.GetType().Name + ": " + ex.Message; res.Items = null; }
                    readQueue.Enqueue(res);
                    PostMessageW(hwnd, WM_APP_MENU, new IntPtr(MSG_READ_DONE), IntPtr.Zero);
                }) { IsBackground = true }.Start();
            }

            static int FindHilite(IntPtr hm)
            {
                int n = GetMenuItemCount(hm);
                for (int i = 0; i < n; i++)
                {
                    var mii = new MENUITEMINFOW { cbSize = Marshal.SizeOf(typeof(MENUITEMINFOW)), fMask = MIIM_STATE };
                    if (GetMenuItemInfoW(hm, (uint)i, true, ref mii) && (mii.fState & MFS_HILITE) != 0) return i;
                }
                return -1;
            }

            // ───────── 每 30ms 看一眼 ─────────
            static void SessionTick()
            {
                var s = session;
                if (s == null) { KillTimer(hwnd, new IntPtr(TIMER_SESSION)); return; }
                double ms = (DateTime.UtcNow - s.Start).TotalMilliseconds;
                // 兜底：一个菜单开了两分钟还没结束（多半是哪一步卡住了），收掉鼠标钩子和隐藏的菜单，别让点击一直被吞
                if (ms > 120000) { s.Fail = "session timeout"; EndSession(true, false); return; }
                bool popupAlive = s.Popup != IntPtr.Zero && IsWindow(s.Popup) && IsWindowVisible(s.Popup);

                if (s.Phase == 0)
                {
                    // 「完整菜单…」：应用自己拼菜单可能要 1~2 秒（抖音刚启动后第一次更慢）。这段时间什么都不做：
                    // 不弹我们的菜单、不抢焦点（应用一失去焦点就半途放弃，菜单内容被丢在屏幕左上角）；6 秒还没出来就安静地结束
                    if (s.ForceNative)
                    {
                        if (ms > 6000) EndSession(false, false);
                        return;
                    }
                    if (s.Button == "right" && !s.FallbackSent && ms > 350)
                    {
                        // 应用其实弹了东西（只是不像标准菜单）：那就是它自己的菜单，别再叠一层我们的
                        foreach (var sw0 in s.SkippedWnds)
                        {
                            if (!IsWindow(sw0)) continue;
                            // 已经被装进别的窗口里了：用它所在的顶层窗口
                            IntPtr sw = GetAncestor(sw0, 2 /* GA_ROOT */);
                            if (sw == IntPtr.Zero || (GetWindowLongW(sw, GWL_STYLE) & 0x40000000) != 0 || !s.AppPids.Contains(PidOf(sw))) continue;
                            if (IsWindowVisible(sw)) { if (!Unify(s, sw, ClassOf(sw), "native-skipped")) UseNativeAsIs(s, sw, ClassOf(sw), "native-skipped"); return; }
                        }
                        s.FallbackSent = true;
                        EmitEvent(new Dictionary<string, object> { { "event", "menu-none" }, { "id", s.Icon.Id }, { "button", s.Button } });
                    }
                    if (s.Button != "right" && ms > 700) { EndSession(true, false); return; }
                    if (ms > 1500) { EndSession(!s.FallbackSent, false); return; }
                    return;
                }
                if (s.Phase == 5)
                {
                    if (!popupAlive) { s.Fail = "popup closed while reading"; EndSession(true, false); return; }
                    if ((DateTime.UtcNow - s.ReadStart).TotalMilliseconds > s.ReadBudget + 250)
                    {
                        s.Fail = "read timeout";
                        if (Unify(s, s.Popup, s.PopupClass, "read-timeout")) return;
                        ShowNative(s);
                        EmitEvent(new Dictionary<string, object> { { "event", "menu" }, { "id", s.Icon.Id }, { "skinned", false }, { "popupClass", s.PopupClass } });
                    }
                    return;
                }
                if (!popupAlive)
                {
                    EndSession(true, false);
                    return;
                }
                if (s.Phase == 1 && s.PopupClass == "#32768" && s.HMenu != IntPtr.Zero)
                {
                    // 键盘在应用的菜单里移动：把高亮同步到菜单栏
                    int hi = FindHilite(s.HMenu);
                    if (hi != s.Hilite)
                    {
                        s.Hilite = hi;
                        Emit("{\"event\":\"menu-hilite\",\"id\":" + Json.Serialize(s.Icon.Id) + ",\"level\":0,\"index\":" + hi + "}");
                    }
                }
                else if (s.Phase == 4)
                {
                    double since = (DateTime.UtcNow - s.SelectAt).TotalMilliseconds;
                    if (s.PopupClass == "#32768" && s.PendingPath != null && s.PendingStep >= s.PendingPath.Count && since > 300 && s.Select == "mn_dblclk")
                    {
                        // MN_DBLCLK 没让菜单关掉：补一个回车
                        s.Select = "mn_dblclk+enter";
                        IntPtr w = s.SubWnd != IntPtr.Zero ? s.SubWnd : s.Popup;
                        PostMessageW(w, WM_KEYDOWN, new IntPtr(VK_RETURN), IntPtr.Zero);
                        PostMessageW(w, WM_KEYUP, new IntPtr(VK_RETURN), IntPtr.Zero);
                        s.SelectAt = DateTime.UtcNow;
                    }
                    else if (since > 1200)
                    {
                        if (s.Fail.Length == 0) s.Fail = "select timeout (" + s.Select + ")";
                        CancelSession();
                    }
                }
                else if (s.Phase == 6)
                {
                    // 关不掉：显示出来交给用户，别留一个看不见的菜单
                    if ((DateTime.UtcNow - s.CancelAt).TotalMilliseconds > 1500)
                    {
                        s.Fail = "dismiss failed";
                        ShowNative(s);
                    }
                }
                else if (s.Phase == 2 && ms > 60000)
                {
                    EndSession(true, false);
                }
            }
        }
    }
}
