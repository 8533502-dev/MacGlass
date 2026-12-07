using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace MacGlassBridge
{
    // 菜单栏右侧的真托盘图标（和 RetroBar / ManagedShell 一样的做法）：
    // 自己注册一个 Shell_TrayWnd 窗口并保持在最上层，应用调 Shell_NotifyIcon 时 shell32 用 FindWindow("Shell_TrayWnd") 找到的就是我们，
    // 收到的 WM_COPYDATA 记下图标后原样转给资源管理器自己的任务栏（任务栏藏着也照样工作，appbar 等查询也不受影响）。
    //   win32-bridge.exe tray-host <MacGlass pid>
    // 标准输出每行一个 JSON：{"event":"ready"} / {"event":"icons","icons":[...]}
    // 标准输入每行一个 JSON：{"cmd":"click","id":..,"button":"left|right|double","x":..,"y":..}（物理像素）
    //                        {"cmd":"rects","rects":{id:[l,t,r,b]}} / {"cmd":"bounds","l":..,"t":..,"r":..,"b":..}
    partial class Program
    {
        static readonly bool _trayReg = AddCommandHandler(TrayCommand);

        static bool TrayCommand(string[] args)
        {
            if (args.Length == 0 || !string.Equals(args[0], "tray-host", StringComparison.OrdinalIgnoreCase)) return false;
            int parentPid = 0;
            if (args.Length > 1) int.TryParse(args[1], out parentPid);
            TrayHost.Run(parentPid);
            return true;
        }

        // 资源管理器自己的任务栏窗口。tray-host 运行时 FindWindow("Shell_TrayWnd") 先找到的是我们的隐藏窗口，
        // 隐藏/显示任务栏、读任务栏高度要用这个
        static IntPtr FindExplorerTrayWnd()
        {
            return TrayHost.FindExplorerTray(IntPtr.Zero);
        }

        static partial class TrayHost
        {
            delegate IntPtr WndProcFn(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

            [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
            struct WNDCLASSEXW
            {
                public int cbSize; public uint style; public IntPtr lpfnWndProc; public int cbClsExtra; public int cbWndExtra;
                public IntPtr hInstance; public IntPtr hIcon; public IntPtr hCursor; public IntPtr hbrBackground;
                public string lpszMenuName; public string lpszClassName; public IntPtr hIconSm;
            }
            [StructLayout(LayoutKind.Sequential)]
            struct MSG { public IntPtr hwnd; public uint message; public IntPtr wParam; public IntPtr lParam; public uint time; public int ptX; public int ptY; }
            [StructLayout(LayoutKind.Sequential)]
            struct COPYDATASTRUCT { public IntPtr dwData; public int cbData; public IntPtr lpData; }
            [StructLayout(LayoutKind.Sequential)]
            struct WINDOWPOS { public IntPtr hwnd; public IntPtr hwndInsertAfter; public int x; public int y; public int cx; public int cy; public uint flags; }

            [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern ushort RegisterClassExW(ref WNDCLASSEXW wc);
            [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
            static extern IntPtr CreateWindowExW(uint exStyle, string cls, string name, uint style, int x, int y, int w, int h, IntPtr parent, IntPtr menu, IntPtr inst, IntPtr param);
            [DllImport("user32.dll")] static extern IntPtr DefWindowProcW(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
            [DllImport("user32.dll")] static extern int GetMessageW(out MSG msg, IntPtr hWnd, uint min, uint max);
            [DllImport("user32.dll")] static extern bool TranslateMessage(ref MSG msg);
            [DllImport("user32.dll")] static extern IntPtr DispatchMessageW(ref MSG msg);
            [DllImport("user32.dll")] static extern void PostQuitMessage(int code);
            [DllImport("user32.dll")] static extern bool PeekMessageW(out MSG m, IntPtr h, uint min, uint max, uint remove);
            [DllImport("user32.dll")] static extern uint MsgWaitForMultipleObjectsEx(uint n, IntPtr[] handles, uint ms, uint wake, uint flags);
            [DllImport("user32.dll")] static extern bool DestroyWindow(IntPtr hWnd);
            [DllImport("user32.dll")] static extern bool PostMessageW(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
            [DllImport("user32.dll")] static extern bool SendNotifyMessageW(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
            [DllImport("user32.dll")] static extern IntPtr SendMessageTimeoutW(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam, uint flags, uint timeout, out IntPtr result);
            [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowExW(IntPtr parent, IntPtr after, string cls, string name);
            [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowW(string cls, string name);
            [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern uint RegisterWindowMessageW(string name);
            [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int w, int h, uint flags);
            [DllImport("user32.dll")] static extern IntPtr SetTimer(IntPtr hWnd, IntPtr id, uint ms, IntPtr fn);
            [DllImport("user32.dll")] static extern bool KillTimer(IntPtr hWnd, IntPtr id);
            [DllImport("user32.dll")] static extern bool IsWindow(IntPtr hWnd);
            [DllImport("user32.dll", EntryPoint = "SetCursorPos")] static extern bool TraySetCursorPos(int x, int y);
            [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
            [DllImport("user32.dll")] static extern bool AllowSetForegroundWindow(uint pid);
            [DllImport("user32.dll")] static extern bool ChangeWindowMessageFilterEx(IntPtr hWnd, uint msg, uint action, IntPtr info);
            [DllImport("user32.dll")] static extern bool SetLayeredWindowAttributes(IntPtr hWnd, uint key, byte alpha, uint flags);
            [DllImport("user32.dll")] static extern void mouse_event(uint flags, int dx, int dy, uint data, UIntPtr extra);
            [DllImport("kernel32.dll")] static extern IntPtr GetModuleHandleW(IntPtr name);

            const uint WM_DESTROY = 0x0002, WM_CLOSE = 0x0010, WM_WINDOWPOSCHANGING = 0x0046, WM_COPYDATA = 0x004A;
            const uint WM_COMMAND = 0x0111, WM_TIMER = 0x0113, WM_CONTEXTMENU = 0x007B, WM_APP_INBOX = 0x8000 + 41, WM_APP_MENU = 0x8000 + 42;
            const uint WM_MOUSEMOVE = 0x0200, WM_LBUTTONDOWN = 0x0201, WM_LBUTTONUP = 0x0202, WM_LBUTTONDBLCLK = 0x0203, WM_RBUTTONDOWN = 0x0204, WM_RBUTTONUP = 0x0205;
            const uint NIN_SELECT = 0x0400;
            const uint NIM_ADD = 0, NIM_MODIFY = 1, NIM_DELETE = 2, NIM_SETFOCUS = 3, NIM_SETVERSION = 4;
            const uint NIF_MESSAGE = 0x1, NIF_ICON = 0x2, NIF_TIP = 0x4, NIF_STATE = 0x8, NIF_GUID = 0x20;
            const uint NIS_HIDDEN = 0x1;
            const int TRAY_SIG = 0x34753423;
            const uint SWP_NOSIZE = 0x1, SWP_NOMOVE = 0x2, SWP_NOACTIVATE = 0x10, SWP_SHOWWINDOW = 0x40;
            const uint WS_POPUP = 0x80000000;
            const uint WS_EX_TOPMOST = 0x8, WS_EX_TRANSPARENT = 0x20, WS_EX_TOOLWINDOW = 0x80, WS_EX_LAYERED = 0x80000, WS_EX_NOACTIVATE = 0x08000000;
            static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
            static readonly IntPtr HWND_MESSAGE = new IntPtr(-3);
            static readonly IntPtr HWND_BROADCAST = new IntPtr(0xffff);
            const int TIMER_TOPMOST = 1, TIMER_FLUSH = 2, TIMER_HOUSEKEEP = 3, TIMER_REBROADCAST = 4, TIMER_SESSION = 5, TIMER_PARKED = 6, TIMER_NATIVEWATCH = 7;

            class TIcon
            {
                public string Id; public uint HWnd; public uint Uid; public uint Callback; public int Version;
                public string Tip = ""; public string Png = ""; public uint Pid; public bool Hidden; public Guid Guid; public long Seq;
            }

            static IntPtr hwnd = IntPtr.Zero;
            static WndProcFn wndProc; // 留住委托，防止被回收
            static uint msgTaskbarCreated;
            // 外壳钩子：程序调 FlashWindowEx（微信 / QQ / 飞书来新消息时闪任务栏按钮）会收到 HSHELL_FLASH
            static uint msgShellHook;
            static int shellCodes;
            [DllImport("user32.dll", SetLastError = true)] static extern bool RegisterShellHookWindow(IntPtr h);
            [DllImport("user32.dll")] static extern bool DeregisterShellHookWindow(IntPtr h);
            static int macGlassPid;
            static int selfPid;
            static long seqCounter;
            static readonly Dictionary<string, TIcon> icons = new Dictionary<string, TIcon>();
            static readonly Dictionary<string, int[]> rects = new Dictionary<string, int[]>();
            static readonly HashSet<string> modifyNudged = new HashSet<string>();
            static readonly System.Collections.Concurrent.ConcurrentQueue<string> inbox = new System.Collections.Concurrent.ConcurrentQueue<string>();
            static bool flushPending;
            static string lastOutput = "";
            static IntPtr lastExplorerTray = IntPtr.Zero;
            static DateTime lastBroadcast = DateTime.MinValue;

            public static void Run(int parentPid)
            {
                macGlassPid = parentPid;
                selfPid = Process.GetCurrentProcess().Id;
                try { Guard.Init(); } catch { }
                msgTaskbarCreated = RegisterWindowMessageW("TaskbarCreated");

                IntPtr inst = GetModuleHandleW(IntPtr.Zero);
                wndProc = WndProc;
                var wc = new WNDCLASSEXW
                {
                    cbSize = Marshal.SizeOf(typeof(WNDCLASSEXW)),
                    lpfnWndProc = Marshal.GetFunctionPointerForDelegate(wndProc),
                    hInstance = inst,
                    lpszClassName = "Shell_TrayWnd",
                };
                if (RegisterClassExW(ref wc) == 0)
                {
                    Emit("{\"event\":\"error\",\"error\":\"RegisterClassEx failed " + Marshal.GetLastWin32Error() + "\"}");
                    return;
                }
                hwnd = CreateWindowExW(WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE,
                    "Shell_TrayWnd", "", WS_POPUP, 0, 0, 0, 0, IntPtr.Zero, IntPtr.Zero, inst, IntPtr.Zero);
                if (hwnd == IntPtr.Zero)
                {
                    Emit("{\"event\":\"error\",\"error\":\"CreateWindowEx failed " + Marshal.GetLastWin32Error() + "\"}");
                    return;
                }
                // 万一被谁 ShowWindow 出来也是全透明、点得穿
                SetLayeredWindowAttributes(hwnd, 0, 0, 0x2 /* LWA_ALPHA */);
                // MacGlass 以管理员运行时，普通权限的应用也要能发进来
                try
                {
                    ChangeWindowMessageFilterEx(hwnd, WM_COPYDATA, 1, IntPtr.Zero);
                    ChangeWindowMessageFilterEx(hwnd, msgTaskbarCreated, 1, IntPtr.Zero);
                }
                catch { }
                lastExplorerTray = FindExplorerTray(hwnd);
                try
                {
                    msgShellHook = RegisterWindowMessageW("SHELLHOOK");
                    bool ok = RegisterShellHookWindow(hwnd);
                    Emit("{\"event\":\"shellhook\",\"ok\":" + (ok ? "true" : "false") + ",\"err\":" + Marshal.GetLastWin32Error() + ",\"msg\":" + msgShellHook + "}");
                }
                catch (Exception ex) { msgShellHook = 0; Emit("{\"event\":\"shellhook\",\"ok\":false,\"ex\":\"" + ex.GetType().Name + "\"}"); }
                MakeTopmost();
                SetTimer(hwnd, new IntPtr(TIMER_TOPMOST), 500, IntPtr.Zero);
                SetTimer(hwnd, new IntPtr(TIMER_HOUSEKEEP), 3000, IntPtr.Zero);

                StartWatchers(parentPid);
                RecoverMenuAnim();
                Emit("{\"event\":\"ready\"}");
                // 让已经在运行的应用把图标重新加一遍（这次会加到我们这里）；2 秒后再补扫一次，防止启动瞬间 Z 序竞争或慢启应用漏报
                BroadcastTaskbarCreated();
                SetTimer(hwnd, new IntPtr(TIMER_REBROADCAST), 2000, IntPtr.Zero);
                ScheduleFlush();

                MSG m;
                while (GetMessageW(out m, IntPtr.Zero, 0, 0) > 0)
                {
                    TranslateMessage(ref m);
                    DispatchMessageW(ref m);
                }
                CleanupOnExit();
            }

            // 退出前：结束菜单会话（还原菜单动画）、把藏起来/挪到屏幕外的应用窗口放回去，不留看不见的窗口
            static void CleanupOnExit()
            {
                try { if (session != null) EndSession(false, true); } catch { }
                try
                {
                    foreach (var p in new List<Parked>(parked)) { try { UnhideWnd(p.S, p.W, 0, 0, false); } catch { } }
                    parked.Clear();
                }
                catch { }
                try { Cover.Drop(); } catch { }
            }

            static void StartWatchers(int parentPid)
            {
                if (parentPid > 0)
                {
                    new Thread(() =>
                    {
                        try { Process.GetProcessById(parentPid).WaitForExit(); } catch { }
                        PostMessageW(hwnd, WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
                    }) { IsBackground = true }.Start();
                }
                new Thread(() =>
                {
                    try
                    {
                        var stdin = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
                        string line;
                        while ((line = stdin.ReadLine()) != null)
                        {
                            line = line.Trim();
                            if (line.Length == 0) continue;
                            inbox.Enqueue(line);
                            PostMessageW(hwnd, WM_APP_INBOX, IntPtr.Zero, IntPtr.Zero);
                        }
                    }
                    catch { }
                    PostMessageW(hwnd, WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
                }) { IsBackground = true }.Start();
            }

            // 同一个窗口闪动时会连着来很多次 HSHELL_FLASH：1.5 秒内只报一次
            static readonly Dictionary<long, DateTime> lastFlash = new Dictionary<long, DateTime>();
            static void EmitFlash(IntPtr w)
            {
                if (w == IntPtr.Zero) return;
                long key = w.ToInt64();
                DateTime now = DateTime.UtcNow, prev;
                if (lastFlash.TryGetValue(key, out prev) && (now - prev).TotalMilliseconds < 1500) return;
                lastFlash[key] = now;
                if (lastFlash.Count > 200) lastFlash.Clear();
                uint pid;
                GetWindowThreadProcessId(w, out pid);
                if (pid == (uint)selfPid || (macGlassPid > 0 && pid == (uint)macGlassPid)) return;
                string name = "";
                try { name = GetProcInfo(pid).Name ?? ""; } catch { }
                Emit(Json.Serialize(new Dictionary<string, object> { { "event", "flash" }, { "hwnd", ((long)(int)w).ToString() }, { "pid", (long)pid }, { "processName", name } }));
            }

            static void Emit(string line)
            {
                lock (Console.Out)
                {
                    try { Console.Out.WriteLine(line); Console.Out.Flush(); } catch { }
                }
            }

            // 资源管理器的 Shell_TrayWnd（跳过我们自己；有多个时优先 explorer.exe 的）
            public static IntPtr FindExplorerTray(IntPtr self)
            {
                IntPtr found = IntPtr.Zero, after = IntPtr.Zero;
                int guard = 0;
                while ((after = FindWindowExW(IntPtr.Zero, after, "Shell_TrayWnd", null)) != IntPtr.Zero && guard++ < 32)
                {
                    if (after == self) continue;
                    uint pid;
                    GetWindowThreadProcessId(after, out pid);
                    if (pid == (uint)Process.GetCurrentProcess().Id) continue;
                    string name = "";
                    try { name = GetProcInfo(pid).Name; } catch { }
                    if (string.Equals(name, "explorer", StringComparison.OrdinalIgnoreCase)) return after;
                    if (string.Equals(name, "win32-bridge", StringComparison.OrdinalIgnoreCase)) continue;
                    if (found == IntPtr.Zero) found = after;
                }
                return found;
            }

            static void MakeTopmost()
            {
                SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
            }

            static void BroadcastTaskbarCreated()
            {
                lastBroadcast = DateTime.UtcNow;
                PostMessageW(HWND_BROADCAST, msgTaskbarCreated, IntPtr.Zero, IntPtr.Zero);
                // Win32 的 HWND_BROADCAST 只投递给顶层窗口，不会投递给 HWND_MESSAGE（消息专用窗口）；
                // Electron / Chromium / Tauri（Clash Verge）/ Qt6（微信 4.x）/ 抖音托盘等常把托盘回调挂在 HWND_MESSAGE 窗口上，必须逐个补发
                try
                {
                    IntPtr cur = IntPtr.Zero;
                    int guard = 0;
                    while ((cur = FindWindowExW(HWND_MESSAGE, cur, null, null)) != IntPtr.Zero && guard++ < 8192)
                    {
                        uint pid;
                        GetWindowThreadProcessId(cur, out pid);
                        if (pid == 0 || pid == (uint)selfPid || (macGlassPid > 0 && pid == (uint)macGlassPid)) continue;
                        PostMessageW(cur, msgTaskbarCreated, IntPtr.Zero, IntPtr.Zero);
                    }
                }
                catch { }
            }

            static void ScheduleFlush()
            {
                if (flushPending) return;
                flushPending = true;
                SetTimer(hwnd, new IntPtr(TIMER_FLUSH), 100, IntPtr.Zero);
            }

            static IntPtr WndProc(IntPtr h, uint msg, IntPtr wParam, IntPtr lParam)
            {
                try
                {
                    switch (msg)
                    {
                        case WM_COPYDATA:
                            return OnCopyData(wParam, lParam);
                        case WM_WINDOWPOSCHANGING:
                            {
                                // 资源管理器的任务栏被 ShowWindow 时我们不能跟着出现
                                var wp = (WINDOWPOS)Marshal.PtrToStructure(lParam, typeof(WINDOWPOS));
                                if ((wp.flags & SWP_SHOWWINDOW) != 0)
                                {
                                    wp.flags &= ~SWP_SHOWWINDOW;
                                    Marshal.StructureToPtr(wp, lParam, false);
                                }
                                return IntPtr.Zero;
                            }
                        case WM_COMMAND:
                            {
                                // 有些程序给 Shell_TrayWnd 发 WM_COMMAND（比如 419 最小化全部），转给真任务栏
                                IntPtr ex = FindExplorerTray(hwnd);
                                if (ex != IntPtr.Zero) PostMessageW(ex, msg, wParam, lParam);
                                return IntPtr.Zero;
                            }
                        case WM_TIMER:
                            OnTimer(wParam.ToInt32());
                            return IntPtr.Zero;
                        case WM_APP_INBOX:
                            {
                                string line;
                                while (inbox.TryDequeue(out line)) HandleCommand(line);
                                return IntPtr.Zero;
                            }
                        case WM_APP_MENU:
                            OnMenuMessage(wParam.ToInt32());
                            return IntPtr.Zero;
                        case WM_CLOSE:
                            DestroyWindow(h);
                            return IntPtr.Zero;
                        case WM_DESTROY:
                            PostQuitMessage(0);
                            return IntPtr.Zero;
                    }
                    if (msg == msgShellHook && msgShellHook != 0)
                    {
                        int code = wParam.ToInt32();
                        shellCodes++;
                        if (code == 0x8006 /* HSHELL_FLASH */) EmitFlash(lParam);
                        return IntPtr.Zero;
                    }
                    if (msg == msgTaskbarCreated && msgTaskbarCreated != 0)
                    {
                        // 资源管理器重启了（它自己会广播）：重新抢到最上层，稍后再广播一次让应用加到我们这里
                        if ((DateTime.UtcNow - lastBroadcast).TotalSeconds > 5)
                        {
                            MakeTopmost();
                            SetTimer(hwnd, new IntPtr(TIMER_REBROADCAST), 1500, IntPtr.Zero);
                        }
                        return IntPtr.Zero;
                    }
                }
                catch { }
                return DefWindowProcW(h, msg, wParam, lParam);
            }

            static void OnTimer(int id)
            {
                if (id == TIMER_SESSION)
                {
                    SessionTick();
                    return;
                }
                if (id == TIMER_NATIVEWATCH)
                {
                    NativeWatchTick();
                    return;
                }
                if (id == TIMER_PARKED)
                {
                    ParkedTick();
                    return;
                }
                if (id == TIMER_FLUSH)
                {
                    KillTimer(hwnd, new IntPtr(TIMER_FLUSH));
                    flushPending = false;
                    Flush();
                }
                else if (id == TIMER_TOPMOST)
                {
                    // 资源管理器的任务栏跑到了我们上面：这段时间里新加的托盘图标会登记到它那里（菜单栏上看不见）。
                    // 抢回最上层；被抢过就让所有程序重新登记一次图标（最多 20 秒一次，已有的图标重复登记不会多出来）
                    if (FindWindowW("Shell_TrayWnd", null) != hwnd)
                    {
                        MakeTopmost();
                        if ((DateTime.UtcNow - lastBroadcast).TotalSeconds > 20) SetTimer(hwnd, new IntPtr(TIMER_REBROADCAST), 800, IntPtr.Zero);
                    }
                }
                else if (id == TIMER_REBROADCAST)
                {
                    KillTimer(hwnd, new IntPtr(TIMER_REBROADCAST));
                    MakeTopmost();
                    BroadcastTaskbarCreated();
                }
                else if (id == TIMER_HOUSEKEEP)
                {
                    // 应用崩溃没来得及删图标：窗口没了就去掉
                    var dead = new List<string>();
                    foreach (var kv in icons) if (!IsWindow(new IntPtr((int)kv.Value.HWnd))) dead.Add(kv.Key);
                    foreach (var k in dead) icons.Remove(k);
                    if (dead.Count > 0) ScheduleFlush();
                    try
                    {
                        var withIcon = new HashSet<uint>();
                        foreach (var kv in icons) withIcon.Add(kv.Value.Pid);
                        NewProcNudge.Tick(withIcon, msgTaskbarCreated, (uint)Math.Max(0, macGlassPid));
                    }
                    catch { }
                    try { ChildKeeper.Check(); } catch { }
                    // 资源管理器重启后任务栏窗口换了：重新抢最上层并广播
                    IntPtr ex = FindExplorerTray(hwnd);
                    if (ex != IntPtr.Zero && ex != lastExplorerTray)
                    {
                        bool hadOld = lastExplorerTray != IntPtr.Zero;
                        lastExplorerTray = ex;
                        if (hadOld)
                        {
                            MakeTopmost();
                            SetTimer(hwnd, new IntPtr(TIMER_REBROADCAST), 1500, IntPtr.Zero);
                        }
                    }
                }
            }

            static IntPtr OnCopyData(IntPtr wParam, IntPtr lParam)
            {
                var cds = (COPYDATASTRUCT)Marshal.PtrToStructure(lParam, typeof(COPYDATASTRUCT));
                long kind = cds.dwData.ToInt64();
                bool ours = false;
                IntPtr ourResult = IntPtr.Zero;
                if (kind == 1)
                {
                    try { ours = HandleTrayData(cds.lpData, cds.cbData); } catch { ours = false; }
                }
                else if (kind == 3)
                {
                    try { ours = HandleIconRect(cds.lpData, cds.cbData, out ourResult); } catch { ours = false; }
                }

                // 每条都原样转给资源管理器（appbar、它自己的托盘都要照常工作）
                IntPtr exResult = IntPtr.Zero;
                bool forwarded = false;
                IntPtr ex = FindExplorerTray(hwnd);
                if (ex != IntPtr.Zero)
                {
                    IntPtr r;
                    if (SendMessageTimeoutW(ex, WM_COPYDATA, wParam, lParam, 0x0002 /* SMTO_ABORTIFHUNG */, 3000, out r) != IntPtr.Zero)
                    {
                        exResult = r;
                        forwarded = true;
                    }
                }
                if (kind == 1) return (ours || (forwarded && exResult != IntPtr.Zero)) ? new IntPtr(1) : IntPtr.Zero;
                if (kind == 3 && ours) return ourResult;
                return exResult;
            }

            static string ReadStr(IntPtr p, int off, int maxChars, int cb)
            {
                int avail = Math.Min(maxChars, (cb - off) / 2);
                if (avail <= 0) return "";
                string s = Marshal.PtrToStringUni(new IntPtr(p.ToInt64() + off), avail);
                int z = s.IndexOf('\0');
                return z >= 0 ? s.Substring(0, z) : s;
            }

            static bool HandleTrayData(IntPtr p, int cb)
            {
                const int B = 8; // SHELLTRAYDATA: int 签名, int dwMessage, 然后是 NOTIFYICONDATA（句柄一律 32 位）
                if (cb < B + 24) return false;
                if (Marshal.ReadInt32(p, 0) != TRAY_SIG) return false;
                uint nim = (uint)Marshal.ReadInt32(p, 4);
                uint wnd = (uint)Marshal.ReadInt32(p, B + 4);
                uint uid = (uint)Marshal.ReadInt32(p, B + 8);
                uint flags = (uint)Marshal.ReadInt32(p, B + 12);
                uint callback = (uint)Marshal.ReadInt32(p, B + 16);
                int hIcon = Marshal.ReadInt32(p, B + 20);
                Guid guid = Guid.Empty;
                if ((flags & NIF_GUID) != 0 && cb >= B + 952)
                {
                    byte[] g = new byte[16];
                    Marshal.Copy(new IntPtr(p.ToInt64() + B + 936), g, 0, 16);
                    guid = new Guid(g);
                }
                string id = guid != Guid.Empty ? "g" + guid.ToString("N") : "w" + wnd + "_" + uid;

                TIcon ic;
                icons.TryGetValue(id, out ic);
                if (nim == NIM_DELETE)
                {
                    if (ic == null) return false;
                    icons.Remove(id);
                    rects.Remove(id);
                    modifyNudged.Remove(id);
                    ScheduleFlush();
                    return true;
                }
                if (nim == NIM_SETFOCUS) return ic != null;
                if (nim == NIM_SETVERSION)
                {
                    if (ic == null) return false;
                    ic.Version = cb >= B + 804 ? Marshal.ReadInt32(p, B + 800) : 0;
                    ScheduleFlush();
                    return true;
                }
                if (nim != NIM_ADD && nim != NIM_MODIFY) return false;
                if (ic == null)
                {
                    // 修改一个我们没见过的图标（我们启动前加的、或漏收了初始 NIM_ADD）：只要窗口有效就立刻纳管，
                    // 并主动向该窗口补发一次 TaskbarCreated 让它把完整图标和回调重报上来（即使不响应也会用主程序图标兜底显示）
                    if (nim == NIM_MODIFY && (wnd == 0 || !IsWindow(new IntPtr(unchecked((int)wnd))))) return false;
                    ic = new TIcon { Id = id, Guid = guid, Seq = ++seqCounter };
                    icons[id] = ic;
                    if (nim == NIM_MODIFY && wnd != 0 && msgTaskbarCreated != 0 && modifyNudged.Add(id))
                        PostMessageW(new IntPtr(unchecked((int)wnd)), msgTaskbarCreated, IntPtr.Zero, IntPtr.Zero);
                }
                // 重复 NIM_ADD（资源管理器重启或应用重新注册）：按 Win32 语义默认恢复可见，再以本条 NIF_STATE 为准
                if (nim == NIM_ADD) ic.Hidden = false;
                if (wnd != 0) ic.HWnd = wnd;
                ic.Uid = uid;
                uint pid;
                GetWindowThreadProcessId(new IntPtr(unchecked((int)ic.HWnd)), out pid);
                ic.Pid = pid;
                if ((flags & NIF_MESSAGE) != 0) ic.Callback = callback;
                if ((flags & NIF_TIP) != 0) ic.Tip = ReadStr(p, B + 24, 128, cb);
                if ((flags & NIF_STATE) != 0 && cb >= B + 288)
                {
                    int st = Marshal.ReadInt32(p, B + 280), mask = Marshal.ReadInt32(p, B + 284);
                    if ((mask & NIS_HIDDEN) != 0) ic.Hidden = (st & NIS_HIDDEN) != 0;
                }
                if ((flags & NIF_ICON) != 0 && hIcon != 0)
                {
                    // 应用发完常常马上 DestroyIcon，必须现在就画成 PNG
                    string png = IconToPng(new IntPtr(hIcon), pid);
                    if (png.Length > 0) ic.Png = png;
                }
                if (string.IsNullOrEmpty(ic.Png) && pid != 0)
                {
                    string exePng = HiResIcon.FromExePng(pid);
                    if (exePng.Length > 0) ic.Png = exePng;
                }
                ScheduleFlush();
                return true;
            }

            // Shell_NotifyIconGetRect：用菜单栏里图标的真实位置回答（Electron 等应用靠它把弹窗摆到图标旁边）
            static bool HandleIconRect(IntPtr p, int cb, out IntPtr result)
            {
                result = IntPtr.Zero;
                // { int dwMagic; int dwMessage; int cbSize; int dwPadding; HWND hWnd; UINT uID; GUID guidItem; }
                // 64 位调用方 hWnd 占 8 字节（共 44 字节），32 位调用方占 4 字节（共 40 字节）
                int hOff = 16, uOff = cb >= 44 ? 24 : 20, gOff = uOff + 4;
                if (cb < uOff + 4) return false;
                if (Marshal.ReadInt32(p, 0) != TRAY_SIG) return false;
                int which = Marshal.ReadInt32(p, 4);
                uint wnd = (uint)Marshal.ReadInt32(p, hOff);
                uint uid = (uint)Marshal.ReadInt32(p, uOff);
                Guid guid = Guid.Empty;
                if (cb >= gOff + 16)
                {
                    byte[] g = new byte[16];
                    Marshal.Copy(new IntPtr(p.ToInt64() + gOff), g, 0, 16);
                    guid = new Guid(g);
                }
                string id = guid != Guid.Empty ? "g" + guid.ToString("N") : "w" + wnd + "_" + uid;
                int[] r;
                if (!rects.TryGetValue(id, out r))
                {
                    // 有 GUID 的图标也可能按 hWnd+uID 来问
                    r = null;
                    foreach (var kv in icons)
                        if (kv.Value.HWnd == wnd && kv.Value.Uid == uid && rects.ContainsKey(kv.Key)) { r = rects[kv.Key]; break; }
                    if (r == null && guid != Guid.Empty)
                        foreach (var kv in icons)
                            if (kv.Value.Guid == guid && rects.ContainsKey(kv.Key)) { r = rects[kv.Key]; break; }
                    if (r == null)
                        foreach (var kv in icons)
                            if (kv.Value.HWnd == wnd && rects.ContainsKey(kv.Key)) { r = rects[kv.Key]; break; }
                    if (r == null) return false;
                }
                if (which == 1) result = MakeLParam(r[0], r[1]);
                else if (which == 2) result = MakeLParam(r[2], r[3]);
                else return false;
                return true;
            }

            static IntPtr MakeLParam(int lo, int hi)
            {
                return new IntPtr((int)(((uint)lo & 0xFFFF) | (((uint)hi & 0xFFFF) << 16)));
            }

            static string IconToPng(IntPtr hIcon, uint pid)
            {
                try
                {
                    using (Bitmap small = IconToArgbBitmap(hIcon))
                    {
                        if (small == null) return "";
                        Bitmap big = null;
                        try { big = HiResIcon.Get(hIcon, pid, small); } catch { big = null; }
                        Bitmap bmp = big ?? small;
                        using (var ms = new MemoryStream())
                        {
                            bmp.Save(ms, ImageFormat.Png);
                            if (big != null) big.Dispose();
                            return "data:image/png;base64," + Convert.ToBase64String(ms.ToArray());
                        }
                    }
                }
                catch { return ""; }
            }

            static void Flush()
            {
                var list = new List<TIcon>(icons.Values);
                list.Sort((a, b) => a.Seq.CompareTo(b.Seq));
                var outList = new List<Dictionary<string, object>>();
                foreach (var ic in list)
                {
                    if (ic.Pid == (uint)selfPid || (macGlassPid > 0 && ic.Pid == (uint)macGlassPid)) continue;
                    string procName = "", exePath = "", appName = "";
                    try
                    {
                        var pi = GetProcInfo(ic.Pid);
                        procName = pi.Name ?? ""; exePath = pi.Path ?? ""; appName = pi.AppName ?? "";
                    }
                    catch { }
                    outList.Add(new Dictionary<string, object>
                    {
                        { "id", ic.Id },
                        { "hwnd", ((long)(int)ic.HWnd).ToString() },
                        { "uid", (long)ic.Uid },
                        { "pid", (long)ic.Pid },
                        { "processName", procName },
                        { "appName", appName },
                        { "exePath", exePath },
                        { "tip", ic.Tip ?? "" },
                        { "png", ic.Png ?? "" },
                        { "version", ic.Version },
                        { "hidden", ic.Hidden },
                        { "hasCallback", ic.Callback != 0 },
                        { "guid", ic.Guid == Guid.Empty ? "" : ic.Guid.ToString() },
                    });
                }
                string line = Json.Serialize(new Dictionary<string, object> { { "event", "icons" }, { "icons", outList } });
                if (line == lastOutput) return;
                lastOutput = line;
                try { var pids = new HashSet<uint>(); foreach (var ic2 in icons.Values) if (ic2.Pid != 0 && ic2.Pid != (uint)macGlassPid) pids.Add(ic2.Pid); Guard.Prehook(pids); } catch { }
                Emit(line);
            }

            static int ToInt(object v)
            {
                try { return (int)Math.Round(Convert.ToDouble(v, System.Globalization.CultureInfo.InvariantCulture)); } catch { return 0; }
            }

            static void HandleCommand(string line)
            {
                Dictionary<string, object> cmd;
                try { cmd = Json.DeserializeObject(line) as Dictionary<string, object>; } catch { return; }
                if (cmd == null || !cmd.ContainsKey("cmd")) return;
                string c = Convert.ToString(cmd["cmd"]);
                if (c == "click")
                {
                    string id = cmd.ContainsKey("id") ? Convert.ToString(cmd["id"]) : "";
                    string button = cmd.ContainsKey("button") ? Convert.ToString(cmd["button"]) : "left";
                    int x = cmd.ContainsKey("x") ? ToInt(cmd["x"]) : 0;
                    int y = cmd.ContainsKey("y") ? ToInt(cmd["y"]) : 0;
                    int ax = cmd.ContainsKey("ax") ? ToInt(cmd["ax"]) : x;
                    bool wake = cmd.ContainsKey("wake") && Convert.ToBoolean(cmd["wake"]);
                    TIcon ic;
                    if (icons.TryGetValue(id, out ic)) Click(ic, button, x, y, ax, wake);
                }
                else if (c == "prune")
                {
                    // 应用刚被退出：马上去掉它留下的图标（不等 3 秒一次的例行检查），和 macOS 一样退出即消失
                    var dead = new List<string>();
                    foreach (var kv in icons)
                        if (!IsWindow(new IntPtr((int)kv.Value.HWnd)) || (kv.Value.Pid != 0 && !PidAlive(kv.Value.Pid))) dead.Add(kv.Key);
                    foreach (var k in dead) icons.Remove(k);
                    if (dead.Count > 0) ScheduleFlush();
                }
                else if (c == "native-next")
                {
                    // 下一次右键显示应用自己的菜单（MacGlass 菜单里点了「完整菜单…」）
                    forceNativeAt = DateTime.UtcNow;
                }
                else if (c == "menu-cancel")
                {
                    CancelSession();
                }
                else if (c == "quit-app")
                {
                    string id = cmd.ContainsKey("id") ? Convert.ToString(cmd["id"]) : "";
                    TIcon ic;
                    if (icons.TryGetValue(id, out ic)) QuitApp(ic.Pid);
                }
                else if (c == "rects")
                {
                    rects.Clear();
                    var map = cmd.ContainsKey("rects") ? cmd["rects"] as Dictionary<string, object> : null;
                    if (map == null) return;
                    foreach (var kv in map)
                    {
                        var arr = kv.Value as System.Collections.IList;
                        if (arr == null || arr.Count < 4) continue;
                        rects[kv.Key] = new[] { ToInt(arr[0]), ToInt(arr[1]), ToInt(arr[2]), ToInt(arr[3]) };
                    }
                }
                else if (c == "bounds")
                {
                    // 有的程序用 GetWindowRect(FindWindow("Shell_TrayWnd")) 判断任务栏在哪、弹窗往哪摆：告诉它在顶部（菜单栏）
                    int l = ToInt(cmd["l"]), t = ToInt(cmd["t"]), r = ToInt(cmd["r"]), b = ToInt(cmd["b"]);
                    if (r > l && b > t) SetWindowPos(hwnd, HWND_TOPMOST, l, t, r - l, b - t, SWP_NOACTIVATE);
                }
                else if (HandleMenuCommand(c, cmd))
                {
                }
                else if (c == "menu-skin")
                {
                    menuSkinEnabled = cmd.ContainsKey("on") && Convert.ToBoolean(cmd["on"]);
                }
                else if (c == "rebroadcast")
                {
                    MakeTopmost();
                    BroadcastTaskbarCreated();
                }
            }

            // 和资源管理器点托盘图标时发的消息一样（参照 ManagedShell NotifyIcon）
            static bool menuSkinEnabled = false;
            static DateTime forceNativeAt = DateTime.MinValue;

            // 切换菜单时旧应用的菜单还没真正关掉：先等它关掉（最多 150ms）再点新图标。
            // 旧菜单还在收的时候就去点，新应用（QQ 音乐）的白色原菜单会在原位露一帧（8 次里 6 次），直接点从来不会
            class PendingClick { public TIcon Ic; public string Button; public int X, Y, AnchorLeft; public DateTime At; }
            static PendingClick pendingClick;

            static bool OldMenuStillOpen()
            {
                foreach (var p in parked) if (IsWindow(p.W) && IsWindowVisible(p.W)) return true;
                return false;
            }

            static void FlushPendingClick(bool force)
            {
                var pc = pendingClick;
                if (pc == null) return;
                if (!force && OldMenuStillOpen() && (DateTime.UtcNow - pc.At).TotalMilliseconds < 150) return;
                pendingClick = null;
                ClickNow(pc.Ic, pc.Button, pc.X, pc.Y, pc.AnchorLeft);
            }

            static void Click(TIcon ic, string button, int x, int y, int anchorLeft, bool wake = false)
            {
                if (pendingClick != null) FlushPendingClick(true);
                if (!wake && menuSkinEnabled && button == "right" && OldMenuStillOpen())
                {
                    pendingClick = new PendingClick { Ic = ic, Button = button, X = x, Y = y, AnchorLeft = anchorLeft, At = DateTime.UtcNow };
                    SetTimer(hwnd, new IntPtr(TIMER_PARKED), 10, IntPtr.Zero);
                    return;
                }
                ClickNow(ic, button, x, y, anchorLeft, wake);
            }

            static long clickTick;
            static void ClickNow(TIcon ic, string button, int x, int y, int anchorLeft, bool wake = false)
            {
                clickTick = hideClock.ElapsedTicks;
                IntPtr target = new IntPtr(unchecked((int)ic.HWnd));
                if (!IsWindow(target) || ic.Callback == 0)
                {
                    if (!wake) Emit(Json.Serialize(new Dictionary<string, object> { { "event", "menu-none" }, { "id", ic.Id }, { "button", button } }));
                    return;
                }
                // Dock / 唤醒路径（wake=true）：纯净触发应用自己显示主窗口，不启动 700ms 菜单换皮钩子、不抢回前台焦点；
                // 使用与 Windows 资源管理器一致的 PostMessageW 投递到目标消息队列（WeGame / GameViewer / DirectUI / Qt 等在 GetMessage 循环里处理）
                if (wake)
                {
                    GrantForeground(ic, target);
                    x = anchorLeft;
                    SendPost(ic, WM_MOUSEMOVE, x, y);
                    if (button == "double")
                    {
                        SendPost(ic, WM_LBUTTONDOWN, x, y);
                        SendPost(ic, WM_LBUTTONUP, x, y);
                        Thread.Sleep(40);
                        SendPost(ic, WM_LBUTTONDBLCLK, x, y);
                        SendPost(ic, WM_LBUTTONUP, x, y);
                    }
                    else
                    {
                        SendPost(ic, WM_LBUTTONDOWN, x, y);
                        SendPost(ic, WM_LBUTTONUP, x, y);
                        if (ic.Version >= 3) SendPost(ic, NIN_SELECT, x, y);
                    }
                    return;
                }
                if (menuSkinEnabled && AdoptOpenNativeMenu(ic, button, anchorLeft, y)) return;
                if (menuSkinEnabled && UnifiedWithoutForwarding(ic, button)) return;
                // 「完整菜单…」：像没有 MacGlass 时一样原样转发右键，什么都不接管（不挂钩子、不盖遮罩、不读、不抢焦点）。
                // 抖音第一次拼菜单要 1 秒多，接管流程里任何一点打扰都会让它半途放弃、把内容丢在屏幕左上角；
                // 原样转发时它能拼好。菜单出来以后再挪到图标下面（应用以为任务栏在底下，会把菜单摆到屏幕上边外面）
                if (menuSkinEnabled && button == "right" && (DateTime.UtcNow - forceNativeAt).TotalMilliseconds < 3000)
                {
                    forceNativeAt = DateTime.MinValue;
                    ChildKeeper.Check(); // 以前被甩出去的菜单内容先装回去，应用才会拼出完整的菜单
                    StartNativeWatch(ic, anchorLeft, y);
                    GrantForeground(ic, target);
                    x = anchorLeft;
                    Send(ic, WM_RBUTTONDOWN, x, y);
                    Send(ic, WM_RBUTTONUP, x, y);
                    if (ic.Version >= 3) Send(ic, WM_CONTEXTMENU, x, y);
                    return;
                }
                // 菜单换皮只在新版菜单栏发过 menu-skin 之后才开（旧界面不会画我们的菜单，开了反而看不见原生菜单）
                if (menuSkinEnabled) BeginSession(ic, button, anchorLeft, y);
                // 钩子已经布防（应用的菜单会在显示的同一刻被挪走）：不用再先截屏做遮罩，省下 10~20ms
                if (menuSkinEnabled && button == "right" && session != null && Guard.Armed) session.HideTiming = "guard ";
                else if (menuSkinEnabled && button == "right" && session != null)
                {
                    Cover.Capture(anchorLeft);
                    session.HideTiming = string.Format("cap{0:0.0} ", Cover.LastCaptureMs);
                }
                // 让应用能把自己的菜单/弹窗放到最前面（资源管理器点托盘图标时也是先给应用前台权限）
                GrantForeground(ic, target);
                // NOTIFYICON_VERSION_4 的应用按 wParam 里的坐标摆菜单：给图标左下角，菜单就出现在图标正下方、左对齐
                x = anchorLeft;
                if (button == "right")
                {
                    Send(ic, WM_RBUTTONDOWN, x, y);
                    Send(ic, WM_RBUTTONUP, x, y);
                    if (ic.Version >= 3) Send(ic, WM_CONTEXTMENU, x, y);
                }
                else if (button == "double")
                {
                    SendPost(ic, WM_MOUSEMOVE, x, y);
                    SendPost(ic, WM_LBUTTONDBLCLK, x, y);
                    SendPost(ic, WM_LBUTTONUP, x, y);
                }
                else
                {
                    Send(ic, WM_LBUTTONDOWN, x, y);
                    Send(ic, WM_LBUTTONUP, x, y);
                    if (ic.Version >= 3) Send(ic, NIN_SELECT, x, y);
                }
                if (menuSkinEnabled && button == "right" && session != null) GuardUntilHidden();
            }

            // 右键转发出去以后：先用点击前的截图把图标附近整块盖住，接下来最多 220ms 里一边处理消息（应用菜单出现的通知），
            // 一边不停把遮挡提到最上面——应用的菜单不管什么时候冒出来、通知晚到多少，都压在遮挡下面。
            // 菜单被挪走 25ms 后（够屏幕刷新一次）撤掉；应用没弹菜单（直接开窗口）的，220ms 到了也撤
            static bool guarding;
            static void GuardUntilHidden()
            {
                if (guarding || !Cover.PreShow()) return;
                guarding = true;
                var sw = Stopwatch.StartNew();
                long hiddenAt = -1;
                var s0 = session;
                try
                {
                    while (sw.ElapsedMilliseconds < 220)
                    {
                        MSG m;
                        bool quit = false;
                        while (PeekMessageW(out m, IntPtr.Zero, 0, 0, 1 /* PM_REMOVE */))
                        {
                            if (m.message == 0x0012 /* WM_QUIT */) { PostQuitMessage(0); quit = true; break; }
                            TranslateMessage(ref m);
                            DispatchMessageW(ref m);
                        }
                        if (quit) break;
                        var s = session;
                        if (s == null) break;
                        if (s != s0)
                        {
                            // 这 220ms 里又右键了别的图标（处理消息时嵌套进来的）：新会话已经重新截图，接着替它盖
                            s0 = s;
                            if (!Cover.PreShow()) break;
                            sw.Restart();
                            hiddenAt = -1;
                        }
                        Cover.Raise();
                        // 应用的菜单要原样用（微信这类自己画的菜单）：已经摆到图标下面了，马上撤，不能让它晚出现
                        if (s.Method != null && s.Method.StartsWith("native")) break;
                        if (hiddenAt < 0 && s.Hidden.Count > 0) hiddenAt = sw.ElapsedMilliseconds;
                        // 挪走以后再盖 40ms（应用可能再显示一个阴影窗口、或把菜单挪回来，都会被再挪走），总共至少 100ms
                        if (hiddenAt >= 0 && sw.ElapsedMilliseconds - hiddenAt > 40 && sw.ElapsedMilliseconds > 100) break;
                        // 等新消息或 1ms（不空转占满一个核）
                        MsgWaitForMultipleObjectsEx(0, null, 1, 0x04FF /* QS_ALLINPUT */, 0x0004 /* MWMO_INPUTAVAILABLE */);
                    }
                }
                finally
                {
                    guarding = false;
                    Cover.PreEnd();
                    if (session != null) session.HideTiming += "guard" + sw.ElapsedMilliseconds + " ";
                }
            }

            static void SendPost(TIcon ic, uint mouseMsg, int x, int y)
            {
                IntPtr target = new IntPtr(ic.HWnd);
                if (ic.Version >= 4)
                    PostMessageW(target, ic.Callback, MakeLParam(x, y), MakeLParam((int)mouseMsg, (int)ic.Uid));
                else
                    PostMessageW(target, ic.Callback, new IntPtr((int)ic.Uid), new IntPtr((int)mouseMsg));
            }

            static void Send(TIcon ic, uint mouseMsg, int x, int y)
            {
                IntPtr target = new IntPtr(ic.HWnd);
                if (ic.Version >= 4)
                    SendNotifyMessageW(target, ic.Callback, MakeLParam(x, y), MakeLParam((int)mouseMsg, (int)ic.Uid));
                else
                    SendNotifyMessageW(target, ic.Callback, new IntPtr((int)ic.Uid), new IntPtr((int)mouseMsg));
            }
        }
    }
}
