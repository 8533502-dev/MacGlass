using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace MacGlassBridge
{
    // 桌面鼠标（和 macOS 一样的桌面交互）：
    //   desktop-mouse <父进程 pid>    常驻：低级鼠标钩子，只管「点在桌面空白处」的情况
    //     · 左键单击空白处（没拖动）    → {"event":"desktop-click","x":..,"y":..}   主程序用它做「单击墙纸显示桌面」
    //     · 右键按下空白处              → 吞掉这次右键，{"event":"desktop-menu","x":..,"y":..}  主程序弹 Mac 样式的桌面菜单
    //       （按住 Shift 右键 / 点在图标上 / 注入的点击 → 一律放行，还是 Windows 原来的菜单）
    //   desktop-native-menu <x> <y>    在 (x,y) 模拟一次右键，打开 Windows 原来的桌面菜单（「更多选项…」用）
    // 坐标都是物理像素。
    partial class Program
    {
        static readonly bool _desktopMouseReg = AddCommandHandler(DesktopMouse.Command);

        static class DesktopMouse
        {
            delegate IntPtr HookFn(int code, IntPtr wParam, IntPtr lParam);
            [StructLayout(LayoutKind.Sequential)] struct PT { public int X, Y; }
            [StructLayout(LayoutKind.Sequential)] struct MSLL { public PT pt; public uint mouseData, flags, time; public IntPtr extra; }

            [DllImport("user32.dll")] static extern IntPtr SetWindowsHookExW(int id, HookFn fn, IntPtr hmod, uint tid);
            [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(IntPtr h);
            [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr hook, int code, IntPtr wParam, IntPtr lParam);
            [DllImport("kernel32.dll")] static extern IntPtr GetModuleHandleW(IntPtr name);
            [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(PT p);
            [DllImport("user32.dll")] static extern bool ScreenToClient(IntPtr h, ref PT p);
            [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr h, StringBuilder sb, int max);
            [DllImport("user32.dll")] static extern IntPtr GetParent(IntPtr h);
            [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);
            [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
            [DllImport("user32.dll")] static extern IntPtr SendMessageTimeoutW(IntPtr h, uint msg, IntPtr w, IntPtr l, uint flags, uint timeout, out IntPtr result);
            [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
            [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowExW(IntPtr parent, IntPtr after, string cls, string title);
            [DllImport("user32.dll")] static extern bool PostMessageW(IntPtr h, uint msg, IntPtr w, IntPtr l);
            [DllImport("shell32.dll")] static extern void SHChangeNotify(int ev, uint flags, IntPtr a, IntPtr b);
            [DllImport("user32.dll")] static extern void mouse_event(uint flags, int dx, int dy, uint data, UIntPtr extra);
            [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
            [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
            [DllImport("kernel32.dll")] static extern IntPtr VirtualAllocEx(IntPtr p, IntPtr addr, UIntPtr size, uint type, uint protect);
            [DllImport("kernel32.dll")] static extern bool WriteProcessMemory(IntPtr p, IntPtr addr, byte[] buf, int size, out IntPtr written);
            [DllImport("kernel32.dll")] static extern bool ReadProcessMemory(IntPtr p, IntPtr addr, byte[] buf, int size, out IntPtr read);

            const int WH_MOUSE_LL = 14;
            const int WM_LBUTTONDOWN = 0x201, WM_LBUTTONUP = 0x202, WM_RBUTTONDOWN = 0x204, WM_RBUTTONUP = 0x205;
            const uint LLMHF_INJECTED = 0x1;
            // 我们自己补发的原生右键带这个标记；别的模拟点击（Link Duo 从 Mac 控制、远程桌面工具）照常当用户操作
            static readonly UIntPtr MG_MARK = new UIntPtr(0x4D474D47);

            static HookFn hookFn;
            static IntPtr hook;
            static bool rSwallowing;
            static bool lArmed;
            // 标题栏「—」：按下时问窗口这里是不是最小化按钮（HTMINBUTTON），是就把这次点击接过来，交给 MacGlass 播神奇效果再最小化
            static bool minIntercept = true;
            // 菜单栏的菜单开着时：每次按下鼠标都报告（点在菜单外面就收起，和 macOS 一样）。stdin 收 "tap 1" / "tap 0"
            static volatile bool tapAll;
            static IntPtr minHwnd = IntPtr.Zero, minTarget = IntPtr.Zero;
            [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flags);
            [DllImport("user32.dll")] static extern IntPtr GetShellWindow();
            [DllImport("user32.dll", EntryPoint = "SetWindowPos")] static extern bool SetWindowPosDM(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint f);

            // 点了桌面（墙纸 / 图标）以后，系统会把桌面窗口（Progman）提到桌面小组件上面（用 Wallpaper Engine 这类动态墙纸时必现），
            // 小组件就整个看不见了。点完把桌面窗口放回最底下（它本来就该在最底下）
            static int shellFixPending;
            static void ShellToBottomSoon()
            {
                if (Interlocked.Exchange(ref shellFixPending, 1) == 1) return;
                ThreadPool.QueueUserWorkItem(delegate
                {
                    try
                    {
                        foreach (int ms in new[] { 120, 350 })
                        {
                            Thread.Sleep(ms);
                            IntPtr sh = GetShellWindow();
                            if (sh != IntPtr.Zero) SetWindowPosDM(sh, new IntPtr(1) /* HWND_BOTTOM */, 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010 /* NOSIZE NOMOVE NOACTIVATE */);
                        }
                    }
                    catch { }
                    finally { Interlocked.Exchange(ref shellFixPending, 0); }
                });
            }
            static bool OnDesktop(PT p)
            {
                IntPtr h = WindowFromPoint(p);
                if (h == IntPtr.Zero) return false;
                string c = ClassOf(GetAncestor(h, 2));
                return c == "Progman" || c == "WorkerW";
            }
            [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
            [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
            [DllImport("user32.dll")] static extern int GetWindowLongW(IntPtr h, int i);
            static readonly uint ownPid = (uint)Process.GetCurrentProcess().Id;
            static uint shellPid;

            [DllImport("user32.dll")] static extern bool PhysicalToLogicalPointForPerMonitorDPI(IntPtr h, ref PT p);
            [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr h);
            [StructLayout(LayoutKind.Sequential)] struct RC { public int L, T, R, B; }
            [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RC r);
            [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();

            [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h, uint flags);
            [DllImport("shcore.dll")] static extern int GetDpiForMonitor(IntPtr hMon, int type, out uint dx, out uint dy);
            // 按钮在屏幕上实际多大由窗口所在那块屏的缩放决定（没适配高分屏的软件也被系统放大了），所以按屏幕算，不按软件自己报的
            static double ScaleOf(IntPtr h)
            {
                try { uint dx, dy; if (GetDpiForMonitor(MonitorFromWindow(h, 2), 0, out dx, out dy) == 0 && dx >= 48) return dx / 96.0; } catch { }
                try { uint d = GetDpiForWindow(h); if (d >= 48) return d / 96.0; } catch { }
                return 1.0;
            }

            // 光标下是不是某个窗口的最小化按钮；是就返回那个按钮所在的窗口（hit）和它的顶层窗口（top）
            // 三个按钮一定不能认错（1.0.5）：
            //  · 只问窗口顶上那一条（标题栏高度以内），点在内容区不去打扰软件
            //  · 坐标直接给物理像素（系统会替没适配高分屏的软件换算）
            //  · 再按位置核对一次：最右边一格永远是关闭，有最大化按钮时右数第二格是最大化，落在这里就算软件答「最小化」也不接管
            static bool OnMinButton(PT p, out IntPtr hit, out IntPtr top)
            {
                hit = WindowFromPoint(p);
                top = IntPtr.Zero;
                if (hit == IntPtr.Zero) return false;
                top = GetAncestor(hit, 2 /* GA_ROOT */);
                if (top == IntPtr.Zero || IsIconic(top)) return false;
                int style = GetWindowLongW(top, -16);
                if ((style & 0x00020000 /* WS_MINIMIZEBOX */) == 0) return false;
                uint pid;
                GetWindowThreadProcessId(top, out pid);
                if (pid == ownPid || (shellPid != 0 && pid == shellPid)) return false;
                RC wr;
                if (!GetWindowRect(top, out wr)) return false;
                double sc = ScaleOf(top);
                if (p.Y - wr.T > (int)(72 * sc)) return false;
                bool hasMax = (style & 0x00010000 /* WS_MAXIMIZEBOX */) != 0;
                if (p.X > wr.R - (int)((hasMax ? 78 : 38) * sc)) return false;
                // 直接给物理坐标：系统会替没适配高分屏的软件换算（125% 屏上实测过；自己再换一次反而全认不出，1.0.5 的错）
                PT q = p;
                IntPtr res;
                long lp = (long)((((uint)q.Y & 0xFFFFu) << 16) | ((uint)q.X & 0xFFFFu));
                // 最多等 40ms：应用卡住就不管，照常把点击交给它
                if (SendMessageTimeoutW(hit, 0x0084 /* WM_NCHITTEST */, IntPtr.Zero, new IntPtr(lp), 0x0002 /* SMTO_ABORTIFHUNG */, 40, out res) == IntPtr.Zero) return false;
                return res.ToInt64() == 8 /* HTMINBUTTON */;
            }

            // 按下「—」的那一刻就开始截窗口（松手前截好），松手时神奇效果直接用这张图，不用再等
            static ManualResetEvent minSnapDone = new ManualResetEvent(true);
            static string minSnapPath = "";
            static RECT minSnapRect;
            static void StartMinSnap(IntPtr top)
            {
                minSnapDone.Reset();
                minSnapPath = "";
                ThreadPool.QueueUserWorkItem(delegate
                {
                    try
                    {
                        string outPath = System.IO.Path.Combine(ThumbCacheDir, "genie-" + top.ToInt64().ToString() + ".jpg");
                        RECT vis;
                        if (CaptureVisibleToFile(top, outPath, 3840, out vis)) { minSnapRect = vis; minSnapPath = outPath; }
                    }
                    catch { }
                    finally { minSnapDone.Set(); }
                });
            }
            static void EmitMinClick(IntPtr t)
            {
                ThreadPool.QueueUserWorkItem(delegate
                {
                    minSnapDone.WaitOne(160);
                    string path = minSnapPath;
                    if (string.IsNullOrEmpty(path))
                        Emit("{\"event\":\"min-click\",\"hwnd\":\"" + t.ToInt64() + "\"}");
                    else
                        Emit("{\"event\":\"min-click\",\"hwnd\":\"" + t.ToInt64() + "\",\"path\":" + Json.Serialize(path) +
                            ",\"rect\":{\"left\":" + minSnapRect.Left + ",\"top\":" + minSnapRect.Top + ",\"right\":" + minSnapRect.Right + ",\"bottom\":" + minSnapRect.Bottom + "}}");
                });
            }

            // 自己画标题栏按钮的软件（微信、QQ、各种播放器）点「—」时系统不告诉我们是哪个按钮，只能等窗口已经最小化了才知道。
            // 所以点在窗口右上角按钮那一块时先截一张图备着（同一个窗口 0.4 秒最多一次），神奇效果就从这张最新的图开始
            static IntPtr preSnapHwnd = IntPtr.Zero;
            static DateTime preSnapAt = DateTime.MinValue;
            static int preSnapBusy;
            static void MaybePreSnap(PT p)
            {
                try
                {
                    IntPtr w = WindowFromPoint(p);
                    if (w == IntPtr.Zero) return;
                    IntPtr top = GetAncestor(w, 2);
                    if (top == IntPtr.Zero || IsIconic(top)) return;
                    uint pid;
                    GetWindowThreadProcessId(top, out pid);
                    if (pid == ownPid || (shellPid != 0 && pid == shellPid)) return;
                    RC wr;
                    if (!GetWindowRect(top, out wr)) return;
                    double sc = ScaleOf(top);
                    if (p.Y - wr.T > (int)(60 * sc) || wr.R - p.X > (int)(240 * sc)) return;
                    if (top == preSnapHwnd && (DateTime.UtcNow - preSnapAt).TotalMilliseconds < 400) return;
                    if (Interlocked.CompareExchange(ref preSnapBusy, 1, 0) != 0) return;
                    preSnapHwnd = top; preSnapAt = DateTime.UtcNow;
                    ThreadPool.QueueUserWorkItem(delegate
                    {
                        try
                        {
                            string outPath = System.IO.Path.Combine(ThumbCacheDir, "genie-pre-" + top.ToInt64().ToString() + ".jpg");
                            RECT vis;
                            if (CaptureVisibleToFile(top, outPath, 1920, out vis))
                                Emit("{\"event\":\"fg-snap\",\"hwnd\":\"" + top.ToInt64() + "\",\"path\":" + Json.Serialize(outPath) +
                                    ",\"rect\":{\"left\":" + vis.Left + ",\"top\":" + vis.Top + ",\"right\":" + vis.Right + ",\"bottom\":" + vis.Bottom + "}}");
                        }
                        catch { }
                        finally { Interlocked.Exchange(ref preSnapBusy, 0); }
                    });
                }
                catch { }
            }
            static PT? deskDragFrom;
            static PT lDownPt;
            static uint lDownTime;
            static uint lastClickTime;

            // 资源管理器里放 LVHITTESTINFO 的一小块内存（资源管理器重启后重新申请）
            static uint remotePid;
            static IntPtr remoteProc = IntPtr.Zero, remoteBuf = IntPtr.Zero;

            public static bool Command(string[] args)
            {
                if (args.Length < 1) return false;
                if (args[0] == "desktop-native-menu")
                {
                    int x = args.Length > 1 ? SafeInt(args[1], 0) : 0;
                    int y = args.Length > 2 ? SafeInt(args[2], 0) : 0;
                    // 鼠标现在（点「更多选项…」的地方）底下就是桌面空白处：就地右键，鼠标完全不动，Windows 菜单出现在鼠标下面。
                    // 底下是图标 / 别的窗口：回到当初右键的地方点，点完马上把鼠标放回来（以前鼠标会被拽到 Windows 菜单的左上角停着）
                    Thread.Sleep(40); // 等我们自己的菜单收起来
                    POINT cp;
                    bool haveCur = GetCursorPos(out cp);
                    PT cur = new PT { X = cp.X, Y = cp.Y };
                    IntPtr lvHere = haveCur ? DesktopListAt(cur) : IntPtr.Zero;
                    bool inPlace = lvHere != IntPtr.Zero && IsEmptySpot(lvHere, cur);
                    if (!inPlace) { SetCursorPos(x, y); Thread.Sleep(15); }
                    mouse_event(0x0008 /* RIGHTDOWN */, 0, 0, 0, MG_MARK);
                    Thread.Sleep(15);
                    mouse_event(0x0010 /* RIGHTUP */, 0, 0, 0, MG_MARK);
                    if (!inPlace && haveCur) { Thread.Sleep(10); SetCursorPos(cur.X, cur.Y); }
                    Console.WriteLine("{\"ok\":true,\"inPlace\":" + (inPlace ? "true" : "false") + "}");
                    return true;
                }
                if (args[0] == "desktop-refresh")
                {
                    // 和在桌面按 F5 一样：发给桌面的图标列表
                    IntPtr lv = IntPtr.Zero;
                    IntPtr dv = FindDesktopDefView();
                    if (dv != IntPtr.Zero) lv = FindWindowExW(dv, IntPtr.Zero, "SysListView32", null);
                    if (lv != IntPtr.Zero)
                    {
                        PostMessageW(lv, 0x0100 /* WM_KEYDOWN */, new IntPtr(0x74 /* VK_F5 */), new IntPtr(0x003F0001));
                        PostMessageW(lv, 0x0101 /* WM_KEYUP */, new IntPtr(0x74), new IntPtr(unchecked((int)0xC03F0001)));
                    }
                    SHChangeNotify(0x08000000 /* SHCNE_ASSOCCHANGED */, 0, IntPtr.Zero, IntPtr.Zero);
                    Console.WriteLine("{\"ok\":" + (lv != IntPtr.Zero ? "true" : "false") + "}");
                    return true;
                }
                if (args[0] != "desktop-mouse") return false;
                int parentPid = args.Length > 1 ? SafeInt(args[1], 0) : 0;
                shellPid = (uint)Math.Max(0, parentPid); // MacGlass 自己的窗口不接管
                minIntercept = true;
                int barDip = 0;
                for (int i = 2; i < args.Length; i++)
                {
                    if (args[i] == "nomin") minIntercept = false;
                    else if (args[i].StartsWith("bar=")) barDip = SafeInt(args[i].Substring(4), 0);
                }
                if (parentPid > 0)
                {
                    new Thread(() =>
                    {
                        try { Process.GetProcessById(parentPid).WaitForExit(); } catch { }
                        try { WinFix.ReleaseClip(); } catch { }
                        Environment.Exit(0);
                    }) { IsBackground = true }.Start();
                }
                new Thread(() =>
                {
                    try
                    {
                        string line;
                        while ((line = Console.In.ReadLine()) != null)
                        {
                            line = line.Trim();
                            if (line == "tap 1") tapAll = true;
                            else if (line == "tap 0") tapAll = false;
                        }
                    }
                    catch { }
                    try { WinFix.ReleaseClip(); } catch { }
                    Environment.Exit(0);
                }) { IsBackground = true }.Start();

                hookFn = Proc;
                hook = SetWindowsHookExW(WH_MOUSE_LL, hookFn, GetModuleHandleW(IntPtr.Zero), 0);
                Emit("{\"ok\":" + (hook != IntPtr.Zero ? "true" : "false") + "}");
                try { WinFix.StartTopGuard(barDip, shellPid); } catch { }
                try { WinFix.StartHideWatch(Emit); } catch { }
                try { Application.Run(); } finally { try { WinFix.ReleaseClip(); } catch { } }
                return true;
            }

            static void Emit(string line)
            {
                // 输出放到别的线程去，钩子里不能被管道卡住
                ThreadPool.QueueUserWorkItem(_ =>
                {
                    lock (Console.Out) { Console.WriteLine(line); Console.Out.Flush(); }
                });
            }

            static string ClassOf(IntPtr h)
            {
                var sb = new StringBuilder(64);
                GetClassNameW(h, sb, 64);
                return sb.ToString();
            }

            // 点在桌面上吗？返回桌面的图标列表窗口（SysListView32，父窗口是 SHELLDLL_DefView，再上面是 Progman/WorkerW）
            static IntPtr DesktopListAt(PT p)
            {
                IntPtr h = WindowFromPoint(p);
                if (h == IntPtr.Zero) return IntPtr.Zero;
                if (ClassOf(h) != "SysListView32") return IntPtr.Zero;
                IntPtr dv = GetParent(h);
                if (dv == IntPtr.Zero || ClassOf(dv) != "SHELLDLL_DefView") return IntPtr.Zero;
                IntPtr top = GetParent(dv);
                string tc = top == IntPtr.Zero ? "" : ClassOf(top);
                return (tc == "Progman" || tc == "WorkerW") ? h : IntPtr.Zero;
            }

            // 点到的是不是空白处（没点在任何图标上）。问不到（资源管理器忙）就当成点在图标上，不拦
            static bool IsEmptySpot(IntPtr lv, PT screenPt)
            {
                try
                {
                    uint pid;
                    GetWindowThreadProcessId(lv, out pid);
                    if (pid == 0) return false;
                    if (pid != remotePid || remoteBuf == IntPtr.Zero)
                    {
                        if (remoteProc != IntPtr.Zero) CloseHandle(remoteProc);
                        remoteProc = OpenProcess(0x0008 | 0x0010 | 0x0020, false, pid);
                        remoteBuf = remoteProc == IntPtr.Zero ? IntPtr.Zero : VirtualAllocEx(remoteProc, IntPtr.Zero, (UIntPtr)64, 0x1000 | 0x2000, 0x04);
                        remotePid = pid;
                        if (remoteBuf == IntPtr.Zero) { remotePid = 0; return false; }
                    }
                    PT c = screenPt;
                    ScreenToClient(lv, ref c);
                    var info = new byte[24];
                    BitConverter.GetBytes(c.X).CopyTo(info, 0);
                    BitConverter.GetBytes(c.Y).CopyTo(info, 4);
                    BitConverter.GetBytes(-1).CopyTo(info, 12);
                    IntPtr io;
                    if (!WriteProcessMemory(remoteProc, remoteBuf, info, info.Length, out io)) { remotePid = 0; return false; }
                    IntPtr res;
                    IntPtr ok = SendMessageTimeoutW(lv, 0x1012 /* LVM_HITTEST */, IntPtr.Zero, remoteBuf, 0x0002 /* SMTO_ABORTIFHUNG */, 120, out res);
                    if (ok == IntPtr.Zero) return false;
                    return res.ToInt64() < 0;
                }
                catch { return false; }
            }

            // ── 妙控鼠标 / 触控板左右轻扫（和 macOS 在全屏应用之间滑动一样）──
            // 一阵连续的滚动（间隔 < 160ms 算同一阵）里：水平累计够 360、用时不到 0.5 秒、上下动得少、而且是平滑滚动（不是一格 120 的侧倾滚轮）
            // → 马上发一次 hswipe（不等惯性滚完），这一阵剩下的不再算
            static readonly object swLock = new object();
            static int swX, swY, swN; static long swStart, swLast; static bool swFired, swFine;
            static void OnWheel(int msg, MSLL m)
            {
                int d = (short)((m.mouseData >> 16) & 0xFFFF);
                long now = Environment.TickCount;
                string fire = null;
                lock (swLock)
                {
                    if (swN == 0 || now - swLast > 160) { swX = 0; swY = 0; swN = 0; swStart = now; swFired = false; swFine = false; }
                    swN++; swLast = now;
                    if (msg == 0x020E) swX += d; else swY += d;
                    if (d % 120 != 0) swFine = true;
                    if (!swFired && swFine && swN >= 3 && Math.Abs(swX) >= 360 && now - swStart <= 500 && Math.Abs(swY) * 2 < Math.Abs(swX))
                    {
                        swFired = true;
                        fire = "{\"event\":\"hswipe\",\"dx\":" + swX + ",\"dy\":" + swY + ",\"n\":" + swN + ",\"ms\":" + (now - swStart) + ",\"x\":" + m.pt.X + ",\"y\":" + m.pt.Y + "}";
                    }
                }
                if (fire != null) ThreadPool.QueueUserWorkItem((_) => Emit(fire));
            }

            static IntPtr Proc(int code, IntPtr wParam, IntPtr lParam)
            {
                if (code < 0) return CallNextHookEx(hook, code, wParam, lParam);
                try
                {
                    int msg = wParam.ToInt32();
                    if (msg == 0x020E /* WM_MOUSEHWHEEL */ || msg == 0x020A /* WM_MOUSEWHEEL */)
                    {
                        // 只记账，不拦：滚动照样交给应用
                        try { OnWheel(msg, (MSLL)Marshal.PtrToStructure(lParam, typeof(MSLL))); } catch { }
                        return CallNextHookEx(hook, code, wParam, lParam);
                    }
                    if (msg != WM_LBUTTONDOWN && msg != WM_LBUTTONUP && msg != WM_RBUTTONDOWN && msg != WM_RBUTTONUP)
                        return CallNextHookEx(hook, code, wParam, lParam);
                    var m = (MSLL)Marshal.PtrToStructure(lParam, typeof(MSLL));
                    if (tapAll && (msg == WM_LBUTTONDOWN || msg == WM_RBUTTONDOWN))
                    {
                        string tap = "{\"event\":\"any-down\",\"x\":" + m.pt.X + ",\"y\":" + m.pt.Y + ",\"b\":\"" + (msg == WM_LBUTTONDOWN ? "left" : "right") + "\"}";
                        ThreadPool.QueueUserWorkItem((_) => Emit(tap));
                    }

                    if (msg == WM_RBUTTONUP && rSwallowing)
                    {
                        rSwallowing = false;
                        return new IntPtr(1);
                    }
                    if (msg == WM_LBUTTONUP && minTarget != IntPtr.Zero)
                    {
                        // 和 macOS 一样：在按钮上松开才算，按下后拖出按钮再松开就是取消
                        IntPtr hit, top;
                        bool still = OnMinButton(m.pt, out hit, out top) && top == minTarget;
                        IntPtr t = minTarget;
                        minTarget = IntPtr.Zero; minHwnd = IntPtr.Zero;
                        if (still) EmitMinClick(t);
                        return new IntPtr(1);
                    }
                    if ((m.flags & LLMHF_INJECTED) != 0 && m.extra.ToInt64() == (long)MG_MARK.ToUInt64()) return CallNextHookEx(hook, code, wParam, lParam);

                    if (msg == WM_RBUTTONDOWN)
                    {
                        bool shift = (GetAsyncKeyState(0x10) & 0x8000) != 0;
                        if (!shift)
                        {
                            IntPtr lv = DesktopListAt(m.pt);
                            if (lv != IntPtr.Zero && IsEmptySpot(lv, m.pt))
                            {
                                rSwallowing = true;
                                Emit("{\"event\":\"desktop-menu\",\"x\":" + m.pt.X + ",\"y\":" + m.pt.Y + "}");
                                return new IntPtr(1);
                            }
                        }
                    }
                    else if (msg == WM_LBUTTONDOWN)
                    {
                        lArmed = false;
                        if (minIntercept)
                        {
                            IntPtr hit, top;
                            if (OnMinButton(m.pt, out hit, out top))
                            {
                                minHwnd = hit; minTarget = top;
                                StartMinSnap(top);
                                return new IntPtr(1);
                            }
                            MaybePreSnap(m.pt);
                        }
                        WinFix.OnLeftDown(m.pt.X, m.pt.Y);
                        deskDragFrom = DesktopListAt(m.pt) != IntPtr.Zero ? (PT?)m.pt : null;
                        IntPtr lv = DesktopListAt(m.pt);
                        if (lv != IntPtr.Zero && IsEmptySpot(lv, m.pt))
                        {
                            lArmed = true;
                            lDownPt = m.pt;
                            lDownTime = m.time;
                        }
                    }
                    if ((msg == WM_LBUTTONUP || msg == WM_RBUTTONUP) && OnDesktop(m.pt)) ShellToBottomSoon();
                    if (msg == WM_LBUTTONUP)
                    {
                        WinFix.OnMouseUp();
                        // 在桌面上拖了图标（或框选）：松手后马上检查有没有图标被放到菜单栏下面
                        if (deskDragFrom.HasValue)
                        {
                            int ddx = m.pt.X - deskDragFrom.Value.X, ddy = m.pt.Y - deskDragFrom.Value.Y;
                            deskDragFrom = null;
                            if (ddx * ddx + ddy * ddy > 36) Emit("{\"event\":\"desktop-drop\"}");
                        }
                    }
                    if (msg == WM_LBUTTONUP && lArmed)
                    {
                        lArmed = false;
                        int dx = m.pt.X - lDownPt.X, dy = m.pt.Y - lDownPt.Y;
                        // 只算干脆的单击：没拖（拖了是框选）、按得不久、离上一次单击够远（双击不算两次）
                        if (dx * dx + dy * dy <= 25 && m.time - lDownTime < 500 && m.time - lastClickTime > 450)
                        {
                            lastClickTime = m.time;
                            Emit("{\"event\":\"desktop-click\",\"x\":" + m.pt.X + ",\"y\":" + m.pt.Y + "}");
                        }
                    }
                }
                catch { }
                return CallNextHookEx(hook, code, wParam, lParam);
            }
        }
    }
}
