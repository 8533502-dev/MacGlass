using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace MacGlassBridge
{
    // 窗口相关的几件通用小事（所有软件一样处理，不针对某一个软件）：
    //  · ForceForeground：把窗口真正拿到前台。从后台进程直接 SetForegroundWindow 常被系统拦下（任务栏只闪一下，看起来就是「点了打不开」）
    //  · IsMainLike：这个窗口像不像一个软件的主窗口（有标题栏/最小化按钮、够大、不是工具窗口）
    //  · LooksBlank：截出来的图是不是一片黑（微信这类软件用 PrintWindow 截出来是黑的）
    //  · TopGuard：和 macOS 一样，任何窗口都不能跑到顶部菜单栏下面去：
    //      拖动窗口时把鼠标限制在「窗口顶边碰到菜单栏」为止；松手后、窗口刚出现时，还在菜单栏下面的就挪下来
    partial class Program
    {
        internal static class WinFix
        {
            [StructLayout(LayoutKind.Sequential)] public struct RC { public int L, T, R, B; }
            [StructLayout(LayoutKind.Sequential)] public struct PT { public int X, Y; }
            [StructLayout(LayoutKind.Sequential)] struct MI { public int cbSize; public RC rcMonitor; public RC rcWork; public uint dwFlags; }
            delegate void WinEventProc(IntPtr hook, uint ev, IntPtr hwnd, int idObject, int idChild, uint thread, uint time);
            delegate bool MonProc(IntPtr hMon, IntPtr hdc, ref RC rc, IntPtr data);

            [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
            [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
            [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
            [DllImport("user32.dll")] static extern void SwitchToThisWindow(IntPtr h, bool altTab);
            [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool attach);
            [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
            [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
            [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
            [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr h, int cmd);
            [DllImport("user32.dll")] static extern bool IsHungAppWindow(IntPtr h);
            [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
            [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
            [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
            [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
            [DllImport("user32.dll")] static extern int GetWindowLongW(IntPtr h, int i);
            [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint f);
            [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RC r);
            [DllImport("user32.dll")] static extern int GetWindowTextLengthW(IntPtr h);
            [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr h, StringBuilder sb, int n);
            [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
            [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(PT p, uint flags);
            [DllImport("user32.dll")] static extern IntPtr MonitorFromRect(ref RC r, uint flags);
            [DllImport("user32.dll")] static extern bool GetMonitorInfoW(IntPtr hMon, ref MI mi);
            [DllImport("user32.dll")] static extern bool EnumDisplayMonitors(IntPtr hdc, IntPtr clip, MonProc proc, IntPtr data);
            [DllImport("shcore.dll")] static extern int GetDpiForMonitor(IntPtr hMon, int type, out uint dx, out uint dy);
            [DllImport("user32.dll")] static extern bool GetCursorPos(out PT p);
            [DllImport("user32.dll")] static extern bool ClipCursor(ref RC r);
            [DllImport("user32.dll", EntryPoint = "ClipCursor")] static extern bool ClipCursorNull(IntPtr r);
            [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);
            [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
            [DllImport("user32.dll")] static extern IntPtr SetWinEventHook(uint min, uint max, IntPtr mod, WinEventProc proc, uint pid, uint tid, uint flags);
            [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out RC r, int size);
            [DllImport("dwmapi.dll", EntryPoint = "DwmGetWindowAttribute")] static extern int DwmGetWindowAttributeInt(IntPtr h, int attr, out int v, int size);
            [DllImport("user32.dll")] static extern bool PhysicalToLogicalPointForPerMonitorDPI(IntPtr h, ref PT p);
            [DllImport("user32.dll")] static extern IntPtr SendMessageTimeoutW(IntPtr h, uint msg, IntPtr w, IntPtr l, uint flags, uint timeout, out IntPtr result);

            const int GWL_STYLE = -16, GWL_EXSTYLE = -20;
            const int WS_CHILD = 0x40000000, WS_CAPTION = 0x00C00000, WS_MINIMIZEBOX = 0x00020000, WS_MAXIMIZEBOX = 0x00010000;
            const int WS_EX_TOOLWINDOW = 0x80, WS_EX_NOACTIVATE = 0x08000000, WS_EX_TRANSPARENT = 0x20;

            // Qt（微信、QQ 新版…）、Chromium / Electron、WPF、WinForms 这类界面框架自己记着窗口是不是隐藏的。
            // 软件自己藏到托盘的窗口，从外面用 ShowWindow 硬显示出来，看得见，但框架仍当它是隐藏的：
            // 点什么都没反应、拖也拖不动（从灵动岛 / 程序坞打开微信卡死就是这么来的）。这种窗口只能让软件自己显示
            public static bool ExternalShowUnsafe(IntPtr h)
            {
                string c = ClassOf(h);
                if (c.Length == 0) return true;
                foreach (var p in new[] { "Qt", "Chrome_WidgetWin", "HwndWrapper", "WindowsForms", "GLFW", "SDL_app", "FLUTTER", "TXGuiFoundation", "Electron", "Tauri", "WinUIDesktopWin32WindowClass", "Windows.UI.Core" })
                    if (c.StartsWith(p, StringComparison.OrdinalIgnoreCase)) return true;
                return false;
            }

            static readonly HashSet<string> FastGameClasses = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
            {
                "RiotWindowClass", "UnrealWindow", "UnityWndClass", "Valve001", "SDL_app", "GLFW30",
                "CryENGINE", "Direct3DWindowClass", "LaunchUnrealUWindowsClient", "Respawn001", "grcWindow", "LWJGL"
            };

            // ---------- 前台 ----------
            public static bool ForceForeground(IntPtr h)
            {
                if (h == IntPtr.Zero || !IsWindow(h)) return false;
                bool targetHung = IsHungAppWindow(h);
                bool isGame = FastGameClasses.Contains(ClassOf(h));
                if (IsIconic(h))
                {
                    // 非阻塞还原：游戏窗口跳过同步等待与 AttachThreadInput，避免拖慢 DirectX SwapChain 恢复造成切回卡顿
                    ShowWindowAsync(h, 9 /* SW_RESTORE */);
                    if (!targetHung && !isGame)
                    {
                        for (int i = 0; i < 8 && IsIconic(h); i++) Thread.Sleep(10);
                    }
                }
                else if (!IsWindowVisible(h))
                {
                    if (ExternalShowUnsafe(h)) return false; // 交给调用方用软件自己的办法打开（点托盘图标等）
                    ShowWindowAsync(h, 5 /* SW_SHOW */);
                }
                if (SetForegroundWindow(h) && GetForegroundWindow() == h) return true;

                // 优先使用无锁切前台（零位移鼠标事件 + AllowSetForegroundWindow），避免 AttachThreadInput 锁死忙/卡顿/DirectX 游戏线程
                try
                {
                    mouse_event(0x0001, 0, 0, 0, new UIntPtr(0x4D474D47));
                    AllowSetForegroundWindow(0xFFFFFFFF);
                    BringWindowToTop(h);
                    SetForegroundWindow(h);
                }
                catch { }
                if (GetForegroundWindow() == h) return true;
                if (isGame)
                {
                    if (!targetHung) SwitchToThisWindow(h, true);
                    return GetForegroundWindow() == h;
                }

                // 无锁失败时才降级 AttachThreadInput，且严格跳过已无响应（IsHungAppWindow）的窗口，绝不互相锁死输入队列
                if (!targetHung)
                {
                    uint pid;
                    IntPtr fg = GetForegroundWindow();
                    bool fgHung = fg != IntPtr.Zero && IsHungAppWindow(fg);
                    uint me = GetCurrentThreadId();
                    uint fgT = (!fgHung && fg != IntPtr.Zero) ? GetWindowThreadProcessId(fg, out pid) : 0;
                    uint tgT = GetWindowThreadProcessId(h, out pid);
                    bool a1 = fgT != 0 && fgT != me && AttachThreadInput(me, fgT, true);
                    bool a2 = tgT != 0 && tgT != me && tgT != fgT && AttachThreadInput(me, tgT, true);
                    try
                    {
                        BringWindowToTop(h);
                        SetForegroundWindow(h);
                    }
                    finally
                    {
                        if (a1) AttachThreadInput(me, fgT, false);
                        if (a2) AttachThreadInput(me, tgT, false);
                    }
                    if (GetForegroundWindow() == h) return true;
                }
                if (!targetHung) SwitchToThisWindow(h, true);
                return GetForegroundWindow() == h;
            }
            [DllImport("user32.dll")] static extern void mouse_event(uint flags, int dx, int dy, uint data, UIntPtr extra);
            [DllImport("user32.dll")] static extern bool AllowSetForegroundWindow(uint pid);

            public static string ClassOf(IntPtr h)
            {
                var sb = new StringBuilder(128);
                GetClassNameW(h, sb, sb.Capacity);
                return sb.ToString();
            }

            static readonly HashSet<string> ShellClasses = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
            {
                "Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd", "#32768", "tooltips_class32",
                "Windows.UI.Core.CoreWindow", "XamlExplorerHostIslandWindow", "ForegroundStaging", "MultitaskingViewFrame",
                "TaskSwitcherWnd", "NotifyIconOverflowWindow", "TopLevelWindowForOverflowXamlIsland", "SysShadow",
                "Windows.UI.Input.InputSite.WindowClass", "IME", "MSCTFIME UI", "Shell_InputSwitchTopLevelWindow",
                "ThumbnailDeviceHelperWnd", "TaskListThumbnailWnd", "DesktopWindowXamlSource", "Ghost"
            };

            // 像不像一个软件的主窗口 / 对话框（菜单、下拉框、提示、浮层都不算）。requireVisible=false 时也看隐藏的窗口（托盘软件藏起来的主窗口）
            public static bool IsMainLike(IntPtr h, bool requireVisible)
            {
                if (h == IntPtr.Zero || !IsWindow(h)) return false;
                if (requireVisible && !IsWindowVisible(h)) return false;
                int st = GetWindowLongW(h, GWL_STYLE), ex = GetWindowLongW(h, GWL_EXSTYLE);
                if ((st & WS_CHILD) != 0) return false;
                if ((ex & WS_EX_TOOLWINDOW) != 0 || (ex & WS_EX_NOACTIVATE) != 0) return false;
                if ((st & WS_CAPTION) != WS_CAPTION && (st & (WS_MINIMIZEBOX | WS_MAXIMIZEBOX)) == 0) return false;
                if (ShellClasses.Contains(ClassOf(h))) return false;
                if (GetWindowTextLengthW(h) == 0 && (st & WS_CAPTION) != WS_CAPTION) return false;
                RC r;
                if (!GetWindowRect(h, out r)) return false;
                if (IsIconic(h)) return true; // 最小化的窗口矩形是 160x28，不按大小算
                return (r.R - r.L) >= 160 && (r.B - r.T) >= 100;
            }

            // ---------- 最小化窗口原来在哪（神奇效果没有截图时用） ----------
            [StructLayout(LayoutKind.Sequential)] struct WP { public int length, flags, showCmd; public PT ptMin, ptMax; public RC rcNormal; }
            [DllImport("user32.dll")] static extern bool GetWindowPlacement(IntPtr h, ref WP wp);
            [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h, uint flags);
            public static bool NormalRect(IntPtr h, out RC r)
            {
                r = new RC();
                var wp = new WP();
                wp.length = Marshal.SizeOf(typeof(WP));
                if (!GetWindowPlacement(h, ref wp)) return false;
                r = wp.rcNormal;
                // 普通窗口的这个位置是相对工作区的，换成屏幕坐标
                if ((GetWindowLongW(h, GWL_EXSTYLE) & WS_EX_TOOLWINDOW) == 0)
                {
                    var mi = new MI();
                    mi.cbSize = Marshal.SizeOf(typeof(MI));
                    if (GetMonitorInfoW(MonitorFromRect(ref r, 2), ref mi))
                    {
                        int dx = mi.rcWork.L - mi.rcMonitor.L, dy = mi.rcWork.T - mi.rcMonitor.T;
                        r.L += dx; r.R += dx; r.T += dy; r.B += dy;
                    }
                }
                // 最大化前最小化的：用最大化时的样子（整块工作区）
                if ((wp.flags & 2 /* WPF_RESTORETOMAXIMIZED */) != 0)
                {
                    var mi = new MI();
                    mi.cbSize = Marshal.SizeOf(typeof(MI));
                    if (GetMonitorInfoW(MonitorFromRect(ref r, 2), ref mi)) r = mi.rcWork;
                }
                return r.R - r.L > 40 && r.B - r.T > 40;
            }

            // ---------- 截图的缩放 ----------
            // 没适配高分屏（或只认主屏缩放）的软件放在 125%/150% 的屏上时，系统把它按 96dpi 画好再整体放大显示。
            // PrintWindow 拿到的是放大前那张：只占左上角一块，剩下全黑（别人电脑上微信缩略图「截错」就是这个）。
            // 返回 屏幕缩放 / 窗口自己的缩放，不是 1 就要把左上角那块放大回窗口大小
            [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr h);
            public static double VirtualScale(IntPtr h)
            {
                try
                {
                    uint wd = GetDpiForWindow(h);
                    uint md, dy;
                    if (wd < 48 || GetDpiForMonitor(MonitorFromWindow(h, 2), 0, out md, out dy) != 0 || md < 48) return 1.0;
                    double k = (double)md / wd;
                    return Math.Abs(k - 1.0) < 0.02 ? 1.0 : k;
                }
                catch { return 1.0; }
            }

            // ---------- 截图是不是一片黑 ----------
            public static bool LooksBlank(Bitmap bmp)
            {
                try
                {
                    int w = bmp.Width, h = bmp.Height;
                    if (w < 8 || h < 8) return true;
                    var data = bmp.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
                    try
                    {
                        int dark = 0, total = 0, first = -1;
                        bool allSame = true;
                        for (int gy = 1; gy < 24; gy++)
                        {
                            int y = (int)((long)h * gy / 24);
                            for (int gx = 1; gx < 24; gx++)
                            {
                                int x = (int)((long)w * gx / 24);
                                int px = Marshal.ReadInt32(data.Scan0, y * data.Stride + x * 4);
                                int r = (px >> 16) & 0xFF, g = (px >> 8) & 0xFF, b = px & 0xFF;
                                int rgb = px & 0xFFFFFF;
                                if (first < 0) first = rgb; else if (rgb != first) allSame = false;
                                if (r < 10 && g < 10 && b < 10) dark++;
                                total++;
                            }
                        }
                        // 九成七以上纯黑，或者整张同一个颜色（截不到内容时常见），都算没截到
                        return dark * 100 >= total * 97 || allSame;
                    }
                    finally { bmp.UnlockBits(data); }
                }
                catch { return false; }
            }

            // ---------- 菜单栏保护 ----------
            static int barDip = 0; // 0 = 不管
            static uint ownPid = (uint)Process.GetCurrentProcess().Id, shellPid;
            static WinEventProc evProc;
            static System.Windows.Forms.Timer clipTimer;
            static IntPtr movingHwnd = IntPtr.Zero;
            static int grabFromTop = -1; // 拖动开始时鼠标离窗口可见顶边多远；-1 = 这次不限制鼠标
            static bool clipped;
            static readonly Dictionary<IntPtr, List<DateTime>> nudges = new Dictionary<IntPtr, List<DateTime>>();

            public static void StartTopGuard(int dip, uint macGlassPid)
            {
                if (dip <= 0) return;
                barDip = dip;
                shellPid = macGlassPid;
                evProc = OnEvent;
                // 0x000A/0x000B 拖动/改大小开始、结束；0x0003 前台换了；0x8002 窗口出现
                SetWinEventHook(0x0003, 0x0003, IntPtr.Zero, evProc, 0, 0, 0x0002);
                SetWinEventHook(0x000A, 0x000B, IntPtr.Zero, evProc, 0, 0, 0x0002);
                SetWinEventHook(0x8002, 0x8002, IntPtr.Zero, evProc, 0, 0, 0x0002);
                clipTimer = new System.Windows.Forms.Timer();
                clipTimer.Interval = 15;
                clipTimer.Tick += delegate { UpdateClip(); };
                // 启动时把已经在菜单栏下面的窗口挪下来
                var t = new System.Windows.Forms.Timer();
                t.Interval = 1500;
                t.Tick += delegate { t.Stop(); try { CheckWindow(GetForegroundWindow(), false); } catch { } };
                t.Start();
            }

            // 窗口被藏起来（最小化后又缩回托盘的软件：QQ音乐、网易云、微信…）：马上告诉主程序，
            // Dock 上那个最小化格子立刻撤掉，不在那儿停一下
            static WinEventProc hideProc;
            public static void StartHideWatch(Action<string> emit)
            {
                hideProc = delegate (IntPtr hook, uint ev, IntPtr hwnd, int idObject, int idChild, uint thread, uint time)
                {
                    try
                    {
                        if (hwnd == IntPtr.Zero || idObject != 0) return;
                        if (GetAncestor(hwnd, 2) != hwnd || IsWindowVisible(hwnd)) return;
                        if (!IsMainLike(hwnd, false)) return;
                        emit("{\"event\":\"window-hide\",\"hwnd\":\"" + hwnd.ToInt64() + "\"}");
                    }
                    catch { }
                };
                SetWinEventHook(0x8003, 0x8003, IntPtr.Zero, hideProc, 0, 0, 0x0002);
            }

            // 排查用：win32-bridge.exe topguard-check <hwnd> <dip>
            public static string Diagnose(IntPtr h, int dip)
            {
                barDip = dip;
                var sb = new StringBuilder();
                sb.Append("root=" + (GetAncestor(h, 2) == h) + " vis=" + IsWindowVisible(h) + " icon=" + IsIconic(h) + " zoom=" + IsZoomed(h));
                uint pid; GetWindowThreadProcessId(h, out pid);
                sb.Append(" pid=" + pid + " own=" + ownPid);
                int ex = GetWindowLongW(h, GWL_EXSTYLE), st = GetWindowLongW(h, GWL_STYLE);
                sb.Append(" st=" + st.ToString("X8") + " ex=" + ex.ToString("X8") + " cls=" + ClassOf(h));
                int cloaked = -1; DwmGetWindowAttributeInt(h, 14, out cloaked, 4);
                sb.Append(" cloaked=" + cloaked + " mainLike=" + IsMainLike(h, true) + " eligible=" + Eligible(h));
                RC v = Visible(h);
                IntPtr hMon = MonitorFromRect(ref v, 2);
                RC mon; MonitorOf(hMon, out mon);
                sb.Append(" vis=" + v.L + "," + v.T + "," + v.R + "," + v.B + " mon=" + mon.L + "," + mon.T + "," + mon.R + "," + mon.B + " bar=" + BarPx(hMon) + " above=" + HasMonitorAbove(mon, (v.L + v.R) / 2));
                return sb.ToString();
            }

            // ── 程序坞边缘阻力（1:1 macOS）：拖着窗口往下，窗口底边碰到程序坞上沿先顿住；继续往下用力推够一段才滑到程序坞下面 ──
            // 主程序从 stdin 给程序坞玻璃底板的屏幕位置（物理像素）："dock L T R B 推过去要的距离"；程序坞藏起来时 "dock 0"。
            // 做法：拖动中低级鼠标钩子里把「会让窗口底边越过程序坞上沿」的移动吞掉、光标停在刚好贴边的位置，
            // 吞掉的往下的量攒起来，攒够就放行。窗口和光标一直贴在一起，不和系统的拖动循环抢窗口位置，任何软件都一样
            static volatile bool dockOn;
            public static volatile bool ResistInjected;
            static int dockL, dockT, dockR, dockB, dockPushPx = 40;
            static int dkGrabX, dkGrabBottom = -1, dkWinW; // 按下点离窗口左边、离窗口底边多远；窗口宽
            static bool dkHeld, dkPassed;
            static int dkHoldY, dkPush, dkLastBottom;
            static uint dkLastPushAt, dkHeldAt;

            public static void SetDock(string line)
            {
                var v = line.Split(' ');
                int l, t, r, b, push;
                if (v.Length >= 5 && int.TryParse(v[1], out l) && int.TryParse(v[2], out t) && int.TryParse(v[3], out r) && int.TryParse(v[4], out b) && r - l > 20 && b > t)
                {
                    dockL = l; dockT = t; dockR = r; dockB = b;
                    if (v.Length >= 6 && int.TryParse(v[5], out push) && push > 4) dockPushPx = push;
                    dockOn = true;
                }
                else { dockOn = false; dkHeld = false; }
            }

            static void DockGrab(int x, int y, RC v)
            {
                dkGrabX = x - v.L;
                dkGrabBottom = v.B - y;
                dkWinW = v.R - v.L;
                dkHeld = false; dkPush = 0;
                dkLastBottom = v.B;
                // 一开始就贴着程序坞上沿（上次拖下来顿住的地方）或已经压在程序坞上：这次往下拖直接放行
                dkPassed = v.B > dockT - dockPushPx;
            }
            static void DockUngrab() { dkGrabBottom = -1; dkHeld = false; dkPush = 0; dkPassed = false; }

            // 低级鼠标钩子里每次鼠标移动调用（只在拖窗口时干活）。返回 true = 这次移动吞掉
            public static bool DockResist(int x, int y, uint time)
            {
                if (!dockOn || dkGrabBottom < 0 || movingHwnd == IntPtr.Zero) return false;
                if (IsZoomed(movingHwnd)) return false;
                if (!dkHeld)
                {
                    // 鼠标和窗口底边差多少按「现在」量（拖动开始那一下窗口可能已经跟着挪了几像素，按当时记的会顿在程序坞下面一点）
                    PT cp;
                    if (GetCursorPos(out cp))
                    {
                        RC v = Visible(movingHwnd);
                        if (v.B > v.T) { dkGrabBottom = v.B - cp.Y; dkGrabX = cp.X - v.L; dkWinW = v.R - v.L; }
                    }
                }
                int bottom = y + dkGrabBottom;
                int left = x - dkGrabX, right = left + dkWinW;
                bool overDock = right > dockL && left < dockR;
                if (!overDock || bottom <= dockT)
                {
                    // 横着离开程序坞那一段、或者又回到上面：重新可以顿住
                    // 离开上沿一小段才重新算「从上面碰过来」，在边上抖一下不算
                    if (bottom <= dockT - dockPushPx) dkPassed = false;
                    dkHeld = false; dkPush = 0;
                    dkLastBottom = bottom;
                    return false;
                }
                if (dkPassed) { dkLastBottom = bottom; return false; }
                if (!dkHeld)
                {
                    // 只在从上面碰过来的那一下顿住（上一刻底边还在程序坞上沿以上）
                    if (dkLastBottom > dockT) { dkPassed = true; dkLastBottom = bottom; return false; }
                    dkHeld = true;
                    dkHoldY = dockT - dkGrabBottom;
                    dkPush = bottom - dockT;
                    dkLastPushAt = time;
                    dkHeldAt = time;
                    SetCursorPos(x, dkHoldY);
                    return true;
                }
                int over = y - dkHoldY;
                if (over <= 0) { dkHeld = false; dkPush = 0; dkLastBottom = bottom; return false; } // 往回拖：放开
                // 这次拖动就停在程序坞上沿，再怎么推也不过去（用户要的手感：第一下贴边，松手再往下拖一下才下去。
                // 以前推够一段 / 推 0.25 秒就放行，推着推着突然掉下去，很难受）
                dkLastPushAt = time;
                SetCursorPos(x, dkHoldY);
                return true;
            }
            [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);

            // 退出时一定把鼠标限制解掉
            public static void ReleaseClip()
            {
                if (clipped) { ClipCursorNull(IntPtr.Zero); clipped = false; }
            }

            static void OnEvent(IntPtr hook, uint ev, IntPtr hwnd, int idObject, int idChild, uint thread, uint time)
            {
                try
                {
                    if (hwnd == IntPtr.Zero || idObject != 0) return;
                    if (ev == 0x000A) BeginMove(hwnd);
                    else if (ev == 0x000B) EndMove(hwnd);
                    else if (ev == 0x8002 || ev == 0x0003)
                    {
                        if (hwnd == movingHwnd) return;
                        // 过滤子控件（WS_CHILD），避免每个提示框/子控件显示都分配一个 WinForms Timer
                        if ((GetWindowLongW(hwnd, GWL_STYLE) & WS_CHILD) != 0) return;
                        // 窗口刚出现时有的软件会马上再挪一次自己，稍后再看一眼
                        IntPtr h = hwnd;
                        var t = new System.Windows.Forms.Timer();
                        t.Interval = ev == 0x8002 ? 120 : 40;
                        t.Tick += delegate { t.Stop(); t.Dispose(); try { CheckWindow(h, false); } catch { } };
                        t.Start();
                    }
                }
                catch { }
            }

            // 自己挪窗口的软件（不走系统的拖动，按住标题栏时自己跟着鼠标 SetWindowPos）：系统不发「拖动开始」，
            // 所以在窗口顶上那一条按下时先记下来，只盯这个进程的「窗口位置变了」，一动就和系统拖动一样限制鼠标
            static IntPtr armedHwnd = IntPtr.Zero, locHook = IntPtr.Zero;
            static int armedGrab;
            static bool customMoving;
            static WinEventProc locProc;
            [DllImport("user32.dll")] static extern bool UnhookWinEvent(IntPtr h);
            [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(PT p);
            public static void OnLeftDown(int x, int y)
            {
                if (barDip <= 0) return;
                Disarm();
                try
                {
                    var p = new PT { X = x, Y = y };
                    IntPtr w = WindowFromPoint(p);
                    if (w == IntPtr.Zero) return;
                    IntPtr h = GetAncestor(w, 2);
                    if (!Eligible(h)) return;
                    RC v = Visible(h);
                    IntPtr hMon = MonitorFromRect(ref v, 2);
                    int band = BarPx(hMon) * 4; // 标题栏一带（菜单栏高度的 4 倍，约 96 逻辑像素）
                    if (y < v.T || y - v.T > band) return;
                    uint pid;
                    GetWindowThreadProcessId(h, out pid);
                    if (locProc == null) locProc = OnLocation;
                    locHook = SetWinEventHook(0x800B, 0x800B, IntPtr.Zero, locProc, pid, 0, 0x0000);
                    armedHwnd = h;
                    armedGrab = y - v.T;
                }
                catch { }
            }
            static void Disarm()
            {
                if (locHook != IntPtr.Zero) { try { UnhookWinEvent(locHook); } catch { } locHook = IntPtr.Zero; }
                armedHwnd = IntPtr.Zero;
            }
            static void OnLocation(IntPtr hook, uint ev, IntPtr hwnd, int idObject, int idChild, uint thread, uint time)
            {
                if (hwnd != armedHwnd || idObject != 0 || armedHwnd == IntPtr.Zero) return;
                if (movingHwnd != IntPtr.Zero || IsZoomed(hwnd)) return; // 系统拖动或双击最大化时不锁鼠标
                if ((GetAsyncKeyState(0x01) & 0x8000) == 0) { Disarm(); return; }
                movingHwnd = armedHwnd;
                grabFromTop = armedGrab;
                customMoving = true;
                PT cp;
                if (GetCursorPos(out cp)) DockGrab(cp.X, cp.Y, Visible(hwnd));
                clipTimer.Start();
                UpdateClip();
            }

            // 鼠标松开（低级钩子里调）：自己画标题栏、自己挪窗口的软件不会发「拖动开始/结束」，松手后看一眼前台窗口
            public static void OnMouseUp()
            {
                if (barDip <= 0) return;
                IntPtr armed = armedHwnd;
                Disarm();
                if (customMoving)
                {
                    DockUngrab();
                    customMoving = false;
                    movingHwnd = IntPtr.Zero;
                    grabFromTop = -1;
                    if (clipTimer != null) clipTimer.Stop();
                    ReleaseClip();
                    if (armed != IntPtr.Zero) { IntPtr a = armed; var t2 = new System.Windows.Forms.Timer(); t2.Interval = 60; t2.Tick += delegate { t2.Stop(); t2.Dispose(); try { CheckWindow(a, true); } catch { } }; t2.Start(); }
                }
                var t = new System.Windows.Forms.Timer();
                t.Interval = 60;
                t.Tick += delegate { t.Stop(); t.Dispose(); try { CheckWindow(GetForegroundWindow(), false); } catch { } };
                t.Start();
            }

            static bool Eligible(IntPtr h)
            {
                if (barDip <= 0 || h == IntPtr.Zero) return false;
                if (GetAncestor(h, 2 /* GA_ROOT */) != h) return false;
                if (!IsWindowVisible(h) || IsIconic(h) || IsZoomed(h)) return false;
                uint pid;
                GetWindowThreadProcessId(h, out pid);
                if (pid == 0 || pid == ownPid || (shellPid != 0 && pid == shellPid)) return false;
                int ex = GetWindowLongW(h, GWL_EXSTYLE);
                if ((ex & WS_EX_TRANSPARENT) != 0) return false;
                int cloaked;
                if (DwmGetWindowAttributeInt(h, 14 /* DWMWA_CLOAKED */, out cloaked, 4) == 0 && cloaked != 0) return false;
                return IsMainLike(h, true);
            }

            static RC Visible(IntPtr h)
            {
                RC r;
                if (DwmGetWindowAttribute(h, 9 /* DWMWA_EXTENDED_FRAME_BOUNDS */, out r, Marshal.SizeOf(typeof(RC))) == 0 && r.R > r.L && r.B > r.T) return r;
                GetWindowRect(h, out r);
                return r;
            }

            static bool MonitorOf(IntPtr hMon, out RC mon)
            {
                var mi = new MI();
                mi.cbSize = Marshal.SizeOf(typeof(MI));
                mon = new RC();
                if (hMon == IntPtr.Zero || !GetMonitorInfoW(hMon, ref mi)) return false;
                mon = mi.rcMonitor;
                return true;
            }

            static int BarPx(IntPtr hMon)
            {
                uint dx = 96, dy = 96;
                try { if (GetDpiForMonitor(hMon, 0, out dx, out dy) != 0) dx = 96; } catch { dx = 96; }
                return (int)Math.Round(barDip * dx / 96.0);
            }

            // 这块屏正上方还有别的屏：窗口往上拖是要去那块屏，不拦
            static bool HasMonitorAbove(RC mon, int x)
            {
                bool found = false;
                EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, delegate (IntPtr hm, IntPtr hdc, ref RC rc, IntPtr d)
                {
                    RC m;
                    if (MonitorOf(hm, out m) && Math.Abs(m.B - mon.T) <= 2 && x >= m.L && x < m.R) found = true;
                    return true;
                }, IntPtr.Zero);
                return found;
            }

            static void BeginMove(IntPtr h)
            {
                DockUngrab();
                ReleaseClip();
                movingHwnd = IntPtr.Zero;
                grabFromTop = -1;
                if (!Eligible(h)) return;
                PT p;
                if (!GetCursorPos(out p)) return;
                RC v = Visible(h);
                // 问窗口鼠标按在哪：标题栏 / 窗口里（自己画标题栏的软件）= 拖动；上边框 = 往上拉大小。其余方向改大小不管
                int ht = 2;
                try
                {
                    PT q = p;
                    IntPtr res;
                    long lp = (long)((((uint)q.Y & 0xFFFFu) << 16) | ((uint)q.X & 0xFFFFu));
                    if (SendMessageTimeoutW(h, 0x0084, IntPtr.Zero, new IntPtr(lp), 0x0002, 30, out res) != IntPtr.Zero) ht = (int)res.ToInt64();
                }
                catch { }
                bool move = ht == 2 /* HTCAPTION */ || ht == 1 /* HTCLIENT */ || ht == 3 /* HTSYSMENU */;
                bool topSize = ht == 12 || ht == 13 || ht == 14;
                if (!move && !topSize) return;
                movingHwnd = h;
                grabFromTop = Math.Max(0, p.Y - v.T);
                if (move) DockGrab(p.X, p.Y, v);
                clipTimer.Start();
                UpdateClip();
            }

            static void UpdateClip()
            {
                if (movingHwnd == IntPtr.Zero || grabFromTop < 0) { clipTimer.Stop(); ReleaseClip(); return; }
                // 左键已经松开（拖动结束的事件丢了）：马上解除
                if ((GetAsyncKeyState(0x01) & 0x8000) == 0 && (GetAsyncKeyState(0x02) & 0x8000) == 0)
                {
                    movingHwnd = IntPtr.Zero;
                    clipTimer.Stop();
                    ReleaseClip();
                    return;
                }
                PT p;
                if (!GetCursorPos(out p)) return;
                IntPtr hMon = MonitorFromPoint(p, 2 /* NEAREST */);
                RC mon;
                if (!MonitorOf(hMon, out mon)) return;
                if (HasMonitorAbove(mon, p.X)) { ReleaseClip(); return; }
                int minY = mon.T + BarPx(hMon) + grabFromTop;
                var r = new RC();
                r.L = GetSystemMetrics(76); r.T = GetSystemMetrics(77);
                r.R = r.L + GetSystemMetrics(78); r.B = r.T + GetSystemMetrics(79);
                if (minY <= r.T) { ReleaseClip(); return; }
                r.T = Math.Min(minY, r.B - 1);
                ClipCursor(ref r);
                clipped = true;
            }

            static void EndMove(IntPtr h)
            {
                DockUngrab();
                movingHwnd = IntPtr.Zero;
                grabFromTop = -1;
                if (clipTimer != null) clipTimer.Stop();
                ReleaseClip();
                CheckWindow(h, true);
            }

            // 窗口顶边在菜单栏下面（或者跑到屏幕上面去了）：挪到菜单栏正下方。全屏、最大化、不像主窗口的都不动
            static void CheckWindow(IntPtr h, bool afterMove)
            {
                if (!Eligible(h)) return;
                RC v = Visible(h);
                IntPtr hMon = MonitorFromRect(ref v, 2);
                RC mon;
                if (!MonitorOf(hMon, out mon)) return;
                // 铺满整块屏的（全屏视频、无边框游戏、演示，允许 ±2px 容差）不管
                if (v.L <= mon.L + 2 && v.T <= mon.T + 2 && v.R >= mon.R - 2 && v.B >= mon.B - 2) return;
                int bar = mon.T + BarPx(hMon);
                if (v.T >= bar) return;
                if (v.B <= mon.T) return; // 整个在这块屏上面（在另一块屏上）
                if (HasMonitorAbove(mon, (v.L + v.R) / 2) && v.T < mon.T) return;
                // 同一个窗口 10 秒内最多挪 3 次：有的软件会一直把自己挪回去，不跟它抢
                List<DateTime> list;
                if (!nudges.TryGetValue(h, out list)) { list = new List<DateTime>(); nudges[h] = list; }
                list.RemoveAll(d => (DateTime.UtcNow - d).TotalSeconds > 10);
                if (list.Count >= 3) return;
                list.Add(DateTime.UtcNow);
                if (nudges.Count > 200) nudges.Clear();
                RC w;
                GetWindowRect(h, out w);
                int dy = bar - v.T;
                int height = w.B - w.T;
                int maxH = mon.B - bar + (v.T - w.T) + (w.B - v.B);
                uint flags = 0x0004 /* NOZORDER */ | 0x0010 /* NOACTIVATE */ | 0x0200 /* NOOWNERZORDER */ | 0x4000 /* ASYNCWINDOWPOS */;
                // 按这个窗口自己的 DPI 坐标模式挪（老程序跨在缩放不同的两块屏上时，用我们的物理坐标挪会往旁边跳）
                double ppu = DpiCtx.PhysPerUnit(h);
                IntPtr oldCtx = DpiCtx.Enter(h);
                try
                {
                    RC u;
                    if (!GetWindowRect(h, out u)) u = w;
                    int udy = (int)Math.Round(dy / ppu), umaxH = (int)Math.Round(maxH / ppu);
                    if (height > maxH && maxH > 100)
                        SetWindowPos(h, IntPtr.Zero, u.L, u.T + udy, u.R - u.L, umaxH, flags);
                    else
                        SetWindowPos(h, IntPtr.Zero, u.L, u.T + udy, u.R - u.L, u.B - u.T, flags | 0x0001 /* NOSIZE；宽高照实填，Photoshop 见到 0×0 会缩成最小 */);
                }
                finally { DpiCtx.Leave(oldCtx); }
            }
        }
    }
}
