using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Management;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;
using System.Windows.Forms;

namespace MacGlassBridge
{
    partial class Program
    {
        private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
        private delegate IntPtr LowLevelKeyboardProc(int nCode, IntPtr wParam, IntPtr lParam);

        // Per-Monitor V2 DPI Awareness (critical on Windows 11 125%/150%/200% displays)
        [DllImport("user32.dll")]
        private static extern bool SetProcessDpiAwarenessContext(IntPtr dpiFlag);

        [DllImport("user32.dll")]
        private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool EnumChildWindows(IntPtr hWndParent, EnumWindowsProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool IsHungAppWindow(IntPtr hWnd);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);

        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern bool QueryFullProcessImageName(IntPtr hProcess, int flags, StringBuilder exeName, ref int size);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool CloseHandle(IntPtr h);

        [DllImport("user32.dll")]
        private static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool IsIconic(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool IsZoomed(IntPtr hWnd);
        [DllImport("dwmapi.dll", EntryPoint = "DwmFlush")]
        private static extern int BridgeDwmFlush();

        [DllImport("user32.dll")]
        private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

        [DllImport("user32.dll")]
        private static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint dwFlags);

        [DllImport("user32.dll", CharSet = CharSet.Auto)]
        private static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFO lpmi);

        [DllImport("shell32.dll")]
        private static extern uint SHAppBarMessage(uint dwMessage, ref APPBARDATA pData);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern uint RegisterWindowMessageW(string name);

        [StructLayout(LayoutKind.Sequential)]
        private struct APPBARDATA
        {
            public int cbSize;
            public IntPtr hWnd;
            public uint uCallbackMessage;
            public uint uEdge;
            public RECT rc;
            public int lParam;
        }

        [DllImport("shell32.dll")]
        private static extern int SHQueryUserNotificationState(out int pquns);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

        [DllImport("user32.dll")]
        private static extern int GetWindowTextLength(IntPtr hWnd);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

        [DllImport("user32.dll")]
        private static extern int GetWindowLong(IntPtr hWnd, int nIndex);

        [DllImport("user32.dll")]
        private static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern bool MoveWindow(IntPtr hWnd, int X, int Y, int nWidth, int nHeight, bool bRepaint);

        [DllImport("user32.dll")]
        private static extern bool PrintWindow(IntPtr hwnd, IntPtr hdcBlt, uint nFlags);

        [DllImport("dwmapi.dll")]
        private static extern int DwmSetWindowAttribute(IntPtr hwnd, int dwAttribute, ref int pvAttribute, int cbAttribute);

        // Windows Core Audio COM interfaces for real Master Volume control
        [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
        private class MMDeviceEnumeratorComObject { }

        [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IMMDeviceEnumerator
        {
            int NotImpl1();
            [PreserveSig]
            int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppDevice);
        }

        [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IMMDevice
        {
            [PreserveSig]
            int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
        }

        [Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IAudioEndpointVolume
        {
            int RegisterControlChangeNotify(IntPtr pNotify);
            int UnregisterControlChangeNotify(IntPtr pNotify);
            int GetChannelCount(out uint pnChannelCount);
            int SetMasterVolumeLevel(float fLevelDB, ref Guid pguidEventContext);
            int SetMasterVolumeLevelScalar(float fLevel, ref Guid pguidEventContext);
            int GetMasterVolumeLevel(out float pfLevelDB);
            int GetMasterVolumeLevelScalar(out float pfLevel);
            int SetChannelVolumeLevel(uint nChannel, float fLevelDB, ref Guid pguidEventContext);
            int SetChannelVolumeLevelScalar(uint nChannel, float fLevel, ref Guid pguidEventContext);
            int GetChannelVolumeLevel(uint nChannel, out float pfLevelDB);
            int GetChannelVolumeLevelScalar(uint nChannel, out float pfLevel);
            int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, ref Guid pguidEventContext);
            int GetMute([MarshalAs(UnmanagedType.Bool)] out bool pbMute);
        }

        [DllImport("user32.dll")]
        private static extern IntPtr GetWindow(IntPtr hWnd, uint uCmd);

        [DllImport("user32.dll")]
        private static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        private static extern bool GetCursorPos(out POINT lpPoint);

        [DllImport("user32.dll")]
        private static extern bool ClipCursor(ref RECT lpRect);

        [DllImport("user32.dll", EntryPoint = "ClipCursor")]
        private static extern bool ReleaseClipCursor(IntPtr lpRect);

        private delegate void WinEventDelegate(IntPtr hWinEventHook, uint eventType, IntPtr hwnd, int idObject, int idChild, uint dwEventThread, uint dwmsEventTime);

        [DllImport("user32.dll")]
        private static extern IntPtr SetWinEventHook(uint eventMin, uint eventMax, IntPtr hmodWinEventProc, WinEventDelegate lpfnWinEventProc, uint idProcess, uint idThread, uint dwFlags);

        [DllImport("user32.dll")]
        private static extern bool UnhookWinEvent(IntPtr hWinEventHook);

        [StructLayout(LayoutKind.Sequential)]
        private struct POINT
        {
            public int X;
            public int Y;
        }

        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
        [DllImport("user32.dll", EntryPoint = "ShowWindowAsync")]
        private static extern bool MgShowWindowAsync(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        private static extern IntPtr SendMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool InvalidateRect(IntPtr hWnd, IntPtr lpRect, bool bErase);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern IntPtr FindWindow(string lpClassName, string lpWindowName);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern IntPtr FindWindowEx(IntPtr hwndParent, IntPtr hwndChildAfter, string lpszClass, string lpszWindow);

        [DllImport("user32.dll")]
        private static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);

        [DllImport("user32.dll")]
        private static extern bool LockWorkStation();

        [DllImport("user32.dll", SetLastError = true)]
        private static extern bool SystemParametersInfo(uint uiAction, uint uiParam, ref RECT pvParam, uint fWinIni);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern IntPtr SetWindowsHookEx(int idHook, LowLevelKeyboardProc lpfn, IntPtr hMod, uint dwThreadId);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern bool UnhookWindowsHookEx(IntPtr hhk);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
        private static extern IntPtr GetModuleHandle(string lpModuleName);

        [DllImport("user32.dll")]
        private static extern bool GetGUIThreadInfo(uint idThread, ref GUITHREADINFO lpgui);

        [DllImport("user32.dll")]
        private static extern short GetAsyncKeyState(int vKey);

        [DllImport("dwmapi.dll")]
        private static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out int pvAttribute, int cbAttribute);

        [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
        private static extern int SHQueryRecycleBin(string pszRootPath, ref SHQUERYRBINFO pSHQueryRBInfo);
        [DllImport("shell32.dll", CharSet = CharSet.Unicode, EntryPoint = "SHQueryRecycleBinW")]
        private static extern int SHQueryRecycleBin64(string pszRootPath, ref SHQUERYRBINFO64 pSHQueryRBInfo);

        [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
        private static extern uint SHEmptyRecycleBin(IntPtr hwnd, string pszRootPath, uint dwFlags);

        [StructLayout(LayoutKind.Sequential)]
        private struct RECT
        {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;
        }

        // 窗口真正看得见的区域（Win10/11 的 GetWindowRect 含 7px 左右看不见的缩放边框）
        [DllImport("dwmapi.dll", EntryPoint = "DwmGetWindowAttribute")]
        private static extern int DwmGetWindowAttributeRect(IntPtr hwnd, int dwAttribute, out RECT pvAttribute, int cbAttribute);
        private const int DWMWA_EXTENDED_FRAME_BOUNDS = 9;

        // 「最小化和最大化时显示窗口动画」开关：神奇效果期间关掉 Windows 自己的最小化动画
        [StructLayout(LayoutKind.Sequential)]
        private struct ANIMATIONINFO
        {
            public uint cbSize;
            public int iMinAnimate;
        }
        [DllImport("user32.dll", EntryPoint = "SystemParametersInfo")]
        private static extern bool SystemParametersInfoAnim(uint uiAction, uint uiParam, ref ANIMATIONINFO pvParam, uint fWinIni);
        private const uint SPI_GETANIMATION = 0x0048;
        private const uint SPI_SETANIMATION = 0x0049;

        [StructLayout(LayoutKind.Sequential)]
        private struct MONITORINFO
        {
            public int cbSize;
            public RECT rcMonitor;
            public RECT rcWork;
            public uint dwFlags;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct GUITHREADINFO
        {
            public int cbSize;
            public int flags;
            public IntPtr hwndActive;
            public IntPtr hwndFocus;
            public IntPtr hwndCapture;
            public IntPtr hwndMenuOwner;
            public IntPtr hwndMoveSize;
            public IntPtr hwndCaret;
            public RECT rcCaret;
        }

        [StructLayout(LayoutKind.Sequential, Pack = 4)]
        private struct SHQUERYRBINFO
        {
            public int cbSize;
            public long i64Size;
            public long i64NumItems;
        }
        // 64 位进程里这个结构按 8 字节对齐（24 字节）：按 4 字节对齐传 20 字节进去，系统直接拒绝，废纸篓永远是 0 个
        [StructLayout(LayoutKind.Sequential, Pack = 8)]
        private struct SHQUERYRBINFO64
        {
            public int cbSize;
            public long i64Size;
            public long i64NumItems;
        }
        static long recycleCountCache = -1;
        static DateTime recycleCountAt = DateTime.MinValue;
        // 按盘分开查：系统盘 3 秒一次（和以前一样跟手），其它本地硬盘 15 秒一次，U 盘、网络盘不碰。
        // 以前一次查所有盘：休眠的机械硬盘每 3 秒被叫醒一次（醒的那几秒系统信息整个卡住），网络盘断开时更慢
        static readonly Dictionary<string, long> rbDriveCount = new Dictionary<string, long>(StringComparer.OrdinalIgnoreCase);
        static readonly Dictionary<string, DateTime> rbDriveAt = new Dictionary<string, DateTime>(StringComparer.OrdinalIgnoreCase);
        static long RecycleBinCount()
        {
            try
            {
                string sysRoot = Path.GetPathRoot(Environment.SystemDirectory) ?? "C:\\";
                long total = 0;
                bool ok = false;
                foreach (var d in DriveInfo.GetDrives())
                {
                    if (d.DriveType != DriveType.Fixed) continue;
                    string root = d.Name;
                    double every = string.Equals(root, sysRoot, StringComparison.OrdinalIgnoreCase) ? 2.5 : 15;
                    long n; DateTime at;
                    if (rbDriveCount.TryGetValue(root, out n) && rbDriveAt.TryGetValue(root, out at) && (DateTime.UtcNow - at).TotalSeconds < every) { total += n; ok = true; continue; }
                    long got = RecycleBinCountAt(root);
                    rbDriveAt[root] = DateTime.UtcNow;
                    if (got < 0) { rbDriveCount[root] = 0; continue; }
                    rbDriveCount[root] = got;
                    total += got;
                    ok = true;
                }
                if (ok) return total;
            }
            catch { }
            return RecycleBinCountAll();
        }
        static long RecycleBinCountAt(string root)
        {
            try
            {
                if (IntPtr.Size == 8)
                {
                    var r = new SHQUERYRBINFO64();
                    r.cbSize = Marshal.SizeOf(typeof(SHQUERYRBINFO64));
                    if (SHQueryRecycleBin64(root, ref r) == 0) return r.i64NumItems;
                }
                else
                {
                    var r = new SHQUERYRBINFO();
                    r.cbSize = Marshal.SizeOf(typeof(SHQUERYRBINFO));
                    if (SHQueryRecycleBin(root, ref r) == 0) return r.i64NumItems;
                }
            }
            catch { }
            return -1;
        }
        static long RecycleBinCountAll()
        {
            try
            {
                if (IntPtr.Size == 8)
                {
                    var r = new SHQUERYRBINFO64();
                    r.cbSize = Marshal.SizeOf(typeof(SHQUERYRBINFO64));
                    if (SHQueryRecycleBin64(null, ref r) == 0) return r.i64NumItems;
                }
                else
                {
                    var r = new SHQUERYRBINFO();
                    r.cbSize = Marshal.SizeOf(typeof(SHQUERYRBINFO));
                    if (SHQueryRecycleBin(null, ref r) == 0) return r.i64NumItems;
                }
            }
            catch { }
            // 系统接口不行：数回收站文件夹（慢一点，10 秒数一次）
            if ((DateTime.UtcNow - recycleCountAt).TotalSeconds < 10 && recycleCountCache >= 0) return recycleCountCache;
            try
            {
                dynamic sh = Activator.CreateInstance(Type.GetTypeFromProgID("Shell.Application"));
                recycleCountCache = (long)(int)sh.NameSpace(10).Items().Count;
            }
            catch { recycleCountCache = 0; }
            recycleCountAt = DateTime.UtcNow;
            return recycleCountCache;
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Auto)]
        private class MEMORYSTATUSEX
        {
            public uint dwLength;
            public uint dwMemoryLoad;
            public ulong ullTotalPhys;
            public ulong ullAvailPhys;
            public ulong ullTotalPageFile;
            public ulong ullAvailPageFile;
            public ulong ullTotalVirtual;
            public ulong ullAvailVirtual;
            public ulong ullAvailExtendedVirtual;
            public MEMORYSTATUSEX() { this.dwLength = (uint)Marshal.SizeOf(typeof(MEMORYSTATUSEX)); }
        }

        [DllImport("kernel32.dll", CharSet = CharSet.Auto, SetLastError = true)]
        private static extern bool GlobalMemoryStatusEx([In, Out] MEMORYSTATUSEX lpBuffer);

        private const int GWL_STYLE = -16;
        private const int GWL_EXSTYLE = -20;
        private const int WS_CAPTION = 0x00C00000;
        private const int WS_THICKFRAME = 0x00040000;
        private const int WS_BORDER = 0x00800000;
        private const int WS_DLGFRAME = 0x00400000;
        private const int WS_SYSMENU = 0x00080000;
        private const int WS_EX_TOOLWINDOW = 0x00000080;
        private const int WS_EX_APPWINDOW = 0x00040000;
        private const int WS_EX_NOACTIVATE = 0x08000000;
        private const uint SWP_NOSIZE = 0x0001;
        private const uint SWP_NOMOVE = 0x0002;
        private const uint SWP_NOZORDER = 0x0004;
        private const uint SWP_NOACTIVATE = 0x0010;
        private const uint SWP_FRAMECHANGED = 0x0020;
        private const uint SWP_NOSENDCHANGING = 0x0400;
        private const int DWMWA_WINDOW_CORNER_PREFERENCE = 33;
        private const int DWMWCP_DONOTROUND = 1;
        private const uint GW_OWNER = 4;
        private const int DWMWA_CLOAKED = 14;
        private const int SW_HIDE = 0;
        private const int SW_SHOW = 5;
        private const int SW_MINIMIZE = 6;
        private const int SW_RESTORE = 9;
        private const uint WM_CLOSE = 0x0010;
        private const uint KEYEVENTF_KEYUP = 0x0002;
        private const uint SPI_SETWORKAREA = 0x002F;
        private const uint SPIF_SENDCHANGE = 0x0002;
        private const uint MONITOR_DEFAULTTONEAREST = 2;
        private const int WH_KEYBOARD_LL = 13;
        private const int WM_KEYDOWN = 0x0100;
        private const int VK_SPACE = 0x20;
        private const int VK_CONTROL = 0x11;
        private const int VK_MENU = 0x12;
        private const int VK_SHIFT = 0x10;
        private const int VK_LWIN = 0x5B;
        private const int VK_RWIN = 0x5C;

        private static readonly string IconCacheDir = Path.Combine(Path.GetTempPath(), "mac-glass-icons");
        private static readonly string ThumbCacheDir = Path.Combine(Path.GetTempPath(), "mac-glass-thumbs");
        private static readonly JavaScriptSerializer Json = new JavaScriptSerializer() { MaxJsonLength = 50 * 1024 * 1024 };

        private static IntPtr _kbHookId = IntPtr.Zero;
        private static LowLevelKeyboardProc _kbProc = null;
        private const long QL_REINJECT_MARK = 0x4D474C51; // 'MGLQ'：我们补发的空格
        private static DateTime _lastQuickLookTrigger = DateTime.MinValue;

        // 常驻模式：MacGlass 每 0.5 秒要一次系统信息，每次都启动一个新进程太费 CPU。
        // serve 从 stdin 每行读一条命令（JSON 字符串数组），执行完把输出原样写回，再写一行 \u0001END 作为结束标记。
        // 只给一问一答的命令用（system-info、windows），常驻类命令（watchdog 等）不能走这里。
        static bool serving = false;
        static void RunServe()
        {
            serving = true;
            var realOut = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false));
            realOut.AutoFlush = true;
            var input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
            string line;
            while ((line = input.ReadLine()) != null)
            {
                string result = "";
                try
                {
                    var argList = Json.Deserialize<List<string>>(line);
                    string c = argList.Count > 0 ? argList[0] : "";
                    if (c == "system-info" || c == "windows" || c == "wallpaper" || c == "desktop-clear-top" || c == "window-shift" || c == "desktop-win-fix" || c == "desktop-workareas-set" || c == "bar-luma" ||
                        c == "focus" || c == "minimize" || c == "maximize-toggle" || c == "capture-window" || c == "close" || c == "window-normal-rect" ||
                        c == "window-rects" || c == "capture-many" || c == "wake-app" || c == "has-visible-window" || c == "reveal-desktop" ||
                        c == "media" || c == "volume-get" || c == "volume-set" || c == "volume-mute-toggle" || c == "brightness-get" ||
                        c == "brightness-set" || c == "tile-window" || c == "kill-pid" || c == "show-desktop" || c == "space-left" ||
                        c == "space-right" || c == "z-bottom" || c == "lock" || c == "desktop-mac-layout" ||
                        c == "hub-perf" || c == "hub-bt" || c == "hub-clipseq" || c == "hub-privacy" || c == "screen-rect" || (c == "taskbar" && argList.Count > 1 && argList[1] == "hide"))
                    {
                        var buf = new StringWriter();
                        Console.SetOut(buf);
                        try { Main(argList.ToArray()); }
                        finally { Console.SetOut(realOut); }
                        result = buf.ToString().Trim();
                    }
                    else result = "{\"error\":\"not allowed in serve\"}";
                }
                catch (Exception ex)
                {
                    result = Json.Serialize(new Dictionary<string, object> { { "error", ex.Message } });
                }
                realOut.WriteLine(result.Replace("\r", "").Replace("\n", " "));
                realOut.WriteLine("\u0001END");
            }
        }

        [STAThread]
        static void Main(string[] args)
        {
            // Enable Per-Monitor V2 DPI Awareness before ANY screen/window metric query
            try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { }
            // Safe when spawned detached with stdio: 'ignore' (no console handle!)
            if (!serving)
            {
                try { Console.OutputEncoding = Encoding.UTF8; } catch { }
            }
            if (args.Length == 1 && args[0] == "serve")
            {
                RunServe();
                return;
            }
            if (args.Length == 0)
            {
                Console.WriteLine("{\"error\":\"no command\"}");
                return;
            }

            try
            {
                Directory.CreateDirectory(IconCacheDir);
                string cmd = args[0].ToLowerInvariant();
                switch (cmd)
                {
                    case "windows":
                        ListWindows(args.Length > 1 ? int.Parse(args[1]) : 0);
                        break;
                    case "focus":
                        {
                            // "shell"：桌面窗口（关掉桌面右键菜单后把前台还给桌面，和点了桌面一样）
                            IntPtr fh = args[1] == "shell" ? GetShellWindow() : new IntPtr(long.Parse(args[1]));
                            if (IsWindow(fh) && !IsWindowVisible(fh) && !IsIconic(fh) && WinFix.ExternalShowUnsafe(fh))
                            {
                                // 软件自己藏起来的窗口：不硬显示，告诉调用方是哪个进程，让它用托盘图标等正常办法打开
                                uint fpid; GetWindowThreadProcessId(fh, out fpid);
                                var fpi = GetProcInfo(fpid);
                                Console.WriteLine(Json.Serialize(new Dictionary<string, object> { { "ok", false }, { "hidden", true }, { "pid", (long)fpid }, { "exePath", fpi.Path ?? "" }, { "name", fpi.AppName ?? "" } }));
                                break;
                            }
                            FocusWindow(fh);
                            if (args[1] != "shell" && IsWindow(fh) && (!IsWindowVisible(fh) || IsIconic(fh)))
                            {
                                uint fpid; GetWindowThreadProcessId(fh, out fpid);
                                var fpi = GetProcInfo(fpid);
                                Console.WriteLine(Json.Serialize(new Dictionary<string, object> { { "ok", false }, { "hidden", true }, { "pid", (long)fpid }, { "exePath", fpi.Path ?? "" }, { "name", fpi.AppName ?? "" } }));
                                break;
                            }
                            Console.WriteLine("{\"ok\":true}");
                        }
                        break;
                    case "minimize":
                        {
                            IntPtr minH = new IntPtr(long.Parse(args[1]));
                            // 不等对方回应（软件卡住也不会把 bridge 拖住），然后核对真的最小化了：
                            // 有的软件（自己画标题栏的 Electron、游戏）不理这一下，60ms 还没最小化就改发系统菜单的「最小化」命令再等一会儿
                            MgShowWindowAsync(minH, 6 /* SW_MINIMIZE */);
                            bool iconic = false;
                            var swWait = Stopwatch.StartNew();
                            while (swWait.ElapsedMilliseconds < 60) { if (IsIconic(minH)) { iconic = true; break; } Thread.Sleep(2); }
                            if (!iconic && IsWindow(minH))
                            {
                                PostMessage(minH, 0x0112 /* WM_SYSCOMMAND */, new IntPtr(0xF020 /* SC_MINIMIZE */), IntPtr.Zero);
                                while (swWait.ElapsedMilliseconds < 220) { if (IsIconic(minH)) { iconic = true; break; } Thread.Sleep(4); }
                            }
                            // 最小化时直接缩回托盘的（窗口没了）也算成功
                            if (!iconic && (!IsWindow(minH) || !IsWindowVisible(minH))) iconic = true;
                            // Qt6(微信) / Chromium(抖音/Chrome) 的 DirectComposition 硬件图层在 ShowWindow 返回后需 10~18ms 才彻底撤出 DWM；
                            // 此时神奇效果首帧已 100% 盖住原窗，按 16ms / VSync 冲刷 DWM 后再起手收缩，彻底杜绝双影闪一下
                            try
                            {
                                var swMin = Stopwatch.StartNew();
                                int flushes = 0;
                                while (flushes < 4 && swMin.ElapsedMilliseconds < 20)
                                {
                                    if (BridgeDwmFlush() != 0) { Thread.Sleep(8); break; }
                                    flushes++;
                                    if (swMin.ElapsedMilliseconds >= 14 && IsIconic(minH)) break;
                                }
                            }
                            catch { }
                            Console.WriteLine(iconic ? "{\"ok\":true}" : "{\"ok\":true,\"iconic\":false}");
                            break;
                        }
                    case "maximize-toggle":
                        ToggleMaximizeWindow(new IntPtr(long.Parse(args[1])));
                        Console.WriteLine("{\"ok\":true}");
                        break;
                    case "tile-window":
                        TileWindow(new IntPtr(long.Parse(args[1])), args.Length > 2 ? args[2] : "fill");
                        Console.WriteLine("{\"ok\":true}");
                        break;
                    case "capture-window":
                        CaptureWindowForGenie(new IntPtr(long.Parse(args[1])));
                        break;
                    case "topguard-check":
                        Console.WriteLine(WinFix.Diagnose(new IntPtr(long.Parse(args[1])), int.Parse(args[2])));
                        break;
                    case "window-normal-rect":
                        WindowNormalRect(new IntPtr(long.Parse(args[1])));
                        break;
                    case "screenshot":
                        SendThreeKeyCombo(0x5B, 0x10, 0x53); // Win+Shift+S
                        Console.WriteLine("{\"ok\":true}");
                        break;
                    case "about-info":
                        GetAboutInfo();
                        break;
                    case "close":
                        PostMessage(new IntPtr(long.Parse(args[1])), WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
                        Console.WriteLine("{\"ok\":true}");
                        break;
                    case "strip-frame":
                        StripOverlayFrame(new IntPtr(long.Parse(args[1])), args.Length > 2 && args[2] == "noactivate");
                        Console.WriteLine("{\"ok\":true}");
                        break;
                    case "pin-bounds":
                        PinTopmostBounds(
                            new IntPtr(long.Parse(args[1])),
                            int.Parse(args[2]), int.Parse(args[3]),
                            int.Parse(args[4]), int.Parse(args[5])
                        );
                        Console.WriteLine("{\"ok\":true}");
                        break;
                    case "taskbar":
                        SetTaskbarVisible(args.Length > 1 && args[1].ToLowerInvariant() == "show");
                        Console.WriteLine("{\"ok\":true}");
                        break;
                    case "taskbar-recover":
                        {
                            // 独立任务栏急救工具（对标 TaskbarRecovery）：即使主程序异常退出或蓝屏重启后也能一键恢复原生任务栏、自动隐藏与全屏工作区
                            try { EventWaitHandle ev; if (EventWaitHandle.TryOpenExisting(WatchdogStopEventName, out ev)) { using (ev) ev.Set(); } } catch { }
                            try
                            {
                                IntPtr bar = FindWindow(null, "MacGlassTopAppBar");
                                if (bar != IntPtr.Zero) PostMessage(bar, 0x0010 /* WM_CLOSE */, IntPtr.Zero, IntPtr.Zero);
                            }
                            catch { }
                            try { AutoHideEdge.Restore(); } catch { }
                            try { SetTaskbarAutoHide(false); } catch { }
                            try { SetTaskbarVisible(true); } catch { }
                            try { RestoreDefaultWorkArea(); } catch { }
                            try { OffsetDesktopIcons(0); } catch { }
                            bool showUi = args.Length > 1 && args[1].Equals("--ui", StringComparison.OrdinalIgnoreCase);
                            if (showUi)
                            {
                                try { System.Windows.Forms.MessageBox.Show("Windows 原生任务栏与桌面工作区已恢复正常。", "MacGlass 任务栏急救", System.Windows.Forms.MessageBoxButtons.OK, System.Windows.Forms.MessageBoxIcon.Information); } catch { }
                            }
                            Console.WriteLine("{\"ok\":true}");
                        }
                        break;
                    case "taskbar-autohide":
                        {
                            // on / off / get：返回原来的状态（1 = 原来就是自动隐藏）
                            int prev = GetTaskbarAutoHide();
                            string a = args.Length > 1 ? args[1].ToLowerInvariant() : "get";
                            if (a == "on") SetTaskbarAutoHide(true);
                            else if (a == "off") { AutoHideEdge.Restore(); SetTaskbarAutoHide(false); }
                            else if (a == "restore-edges") AutoHideEdge.Restore();
                            else if (a == "release-edges") AutoHideEdge.Release();
                            Console.WriteLine("{\"ok\":true,\"prev\":" + prev + ",\"now\":" + GetTaskbarAutoHide() + "}");
                        }
                        break;
                    case "watchdog-stop":
                        {
                            // 让守护进程自己收尾（注销顶部 appbar、恢复任务栏），不要直接杀
                            // 不登记顶部应用栏的模式（默认）没有窗口可关：用一个有名字的事件叫它退出（以前叫不动，只能等 1.5 秒后被强杀，
                            // 强杀就走不到收尾，任务栏一直被它藏着，退出 MacGlass 后要好几秒才冒出来）
                            try { EventWaitHandle ev; if (EventWaitHandle.TryOpenExisting(WatchdogStopEventName, out ev)) { using (ev) ev.Set(); } } catch { }
                            IntPtr bar = FindWindow(null, "MacGlassTopAppBar");
                            if (bar != IntPtr.Zero) PostMessage(bar, 0x0010 /* WM_CLOSE */, IntPtr.Zero, IntPtr.Zero);
                            for (int i = 0; i < 30 && bar != IntPtr.Zero && FindWindow(null, "MacGlassTopAppBar") != IntPtr.Zero; i++) Thread.Sleep(50);
                            Console.WriteLine("{\"ok\":true}");
                        }
                        break;
                    case "workarea":
                        int topPx = args.Length > 1 ? int.Parse(args[1]) : 0;
                        int botPx = args.Length > 2 ? int.Parse(args[2]) : 0;
                        SetPrimaryWorkArea(topPx, botPx);
                        OffsetDesktopIcons(topPx);
                        Console.WriteLine("{\"ok\":true}");
                        break;
                    case "workarea-at":
                        SetWorkAreaAt(int.Parse(args[1]), int.Parse(args[2]), int.Parse(args[3]), int.Parse(args[4]));
                        Console.WriteLine("{\"ok\":true}");
                        break;
                    case "volume-get":
                        GetMasterVolumeJson();
                        break;
                    case "volume-set":
                        SetMasterVolume(int.Parse(args[1]));
                        GetMasterVolumeJson();
                        break;
                    case "volume-mute-toggle":
                        ToggleMasterMute();
                        GetMasterVolumeJson();
                        break;
                    case "brightness-get":
                        GetBrightnessJson();
                        break;
                    case "brightness-set":
                        SetBrightness(int.Parse(args[1]));
                        GetBrightnessJson();
                        break;
                    case "tray-apps":
                        ListTrayApps(args.Length > 1 ? int.Parse(args[1]) : 0);
                        break;
                    case "wake-app":
                        {
                            string wr = WakeApp(
                                args.Length > 1 ? int.Parse(args[1]) : 0,
                                args.Length > 2 ? args[2] : "",
                                args.Length > 3 ? args[3] : "",
                                args.Length > 4 ? long.Parse(args[4]) : 0,
                                args.Length > 5 && args[5] == "tray-first"
                            );
                            Console.WriteLine("{\"ok\":true,\"how\":\"" + wr + "\"}");
                        }
                        break;
                    case "has-visible-window":
                        {
                            int hpid = args.Length > 1 ? int.Parse(args[1]) : 0;
                            string hexe = args.Length > 2 ? args[2] : "";
                            IntPtr hw = FindVisibleMainWindowOf(hexe, hpid);
                            if (hw != IntPtr.Zero) WinFix.ForceForeground(hw);
                            Console.WriteLine("{\"ok\":true,\"visible\":" + (hw != IntPtr.Zero ? "true" : "false") + ",\"hwnd\":" + hw.ToInt64() + "}");
                        }
                        break;
                    case "extract-icon":
                        string exPath = args.Length > 1 ? args[1] : "";
                        // 开始菜单里商店应用的快捷方式（ChatGPT、Claude、Outlook…）指向 explorer.exe shell:AppsFolder\应用ID：
                        // 按 explorer.exe 取图标就成了黄色文件夹，改成按商店应用取
                        exPath = ResolveAppsFolderShortcut(exPath);
                        string exKey = exPath.StartsWith("shell:", StringComparison.OrdinalIgnoreCase)
                            ? "app-" + exPath.Substring(exPath.LastIndexOf('\\') + 1).Replace('!', '_')
                            : Path.GetFileNameWithoutExtension(exPath) + "-" + ((uint)exPath.ToLowerInvariant().GetHashCode()).ToString("x");
                        string exIconPath = GetCachedIconPath(exPath, exKey);
                        Console.WriteLine(Json.Serialize(new Dictionary<string, object>
                        {
                            { "iconPath", exIconPath },
                            { "iconDataUrl", FileToDataUrl(exIconPath) }
                        }));
                        break;
                    case "kill-pid":
                        KillProcessById(int.Parse(args[1]));
                        Console.WriteLine("{\"ok\":true}");
                        break;
                    case "arrange-desktop":
                        string mode = args.Length > 1 ? args[1].ToLowerInvariant() : "mac";
                        int arranged = ArrangeDesktopIcons(mode);
                        Console.WriteLine(Json.Serialize(new Dictionary<string, object> { { "ok", true }, { "count", arranged }, { "mode", mode } }));
                        break;
                    case "anim-guard":
                        RunAnimGuard(args.Length > 1 ? int.Parse(args[1]) : 0, args.Length > 2 ? int.Parse(args[2]) : -1);
                        break;
                    case "watchdog":
                        RunWatchdog(int.Parse(args[1]), args.Length > 2 ? int.Parse(args[2]) : 0, args.Length > 3 ? int.Parse(args[3]) : -1);
                        break;
                    case "quicklook-daemon":
                        RunQuickLookDaemon(args.Length > 1 ? int.Parse(args[1]) : 0);
                        break;
                    case "selected-file":
                        string sf = GetSelectedExplorerOrDesktopFile();
                        Console.WriteLine(Json.Serialize(new Dictionary<string, object> { { "path", sf ?? "" } }));
                        break;
                    case "wallpaper":
                        PrintWallpaper();
                        break;
                    case "desktop-clear-top":
                        int movedIcons = DesktopClearTop(args.Length > 1 ? int.Parse(args[1]) : 40);
                        Console.WriteLine("{\"ok\":true,\"moved\":" + movedIcons + "}");
                        break;
                    case "apps2":
                        ListInstalledAppsV2();
                        break;
                    case "sleep":
                        Console.WriteLine("{\"ok\":true}");
                        Console.Out.Flush();
                        SetSuspendState(false, false, false);
                        break;
                    case "system-info":
                        GetSystemInfo(args.Length > 1 ? int.Parse(args[1]) : 0);
                        break;
                    case "media":
                        SendMediaKey(args.Length > 1 ? args[1].ToLowerInvariant() : "playpause");
                        Console.WriteLine("{\"ok\":true}");
                        break;
                    case "lock":
                        LockWorkStation();
                        Console.WriteLine("{\"ok\":true}");
                        break;
                    case "window-shift":
                        {
                            // window-shift <hwnd> <竖直平移量（物理像素，向下为正）> <毫秒>
                            string r = WindowShift.Run((IntPtr)long.Parse(args[1]), int.Parse(args[2]), args.Length > 3 ? int.Parse(args[3]) : 280);
                            Console.WriteLine("{\"ok\":true,\"result\":\"" + r + "\"}");
                        }
                        break;
                    case "reveal-desktop":
                        {
                            string m = args.Length > 1 ? args[1].ToLowerInvariant() : "toggle";
                            int n;
                            if (m == "dry") { Console.WriteLine(RevealDesktop.DryRun()); break; }
                            if (m == "on") n = RevealDesktop.On();
                            else if (m == "off") n = RevealDesktop.Off();
                            else n = RevealDesktop.IsOn() ? -RevealDesktop.Off() : RevealDesktop.On();
                            Console.WriteLine("{\"ok\":true,\"moved\":" + n + ",\"on\":" + (RevealDesktop.IsOn() ? "true" : "false") + RevealDesktop.LastStats + "}");
                        }
                        break;
                    case "show-desktop":
                        SendKeyCombo(0x5B, 0x44); // Win+D
                        Console.WriteLine("{\"ok\":true}");
                        break;
                    case "mission-control":
                        SendKeyCombo(0x5B, 0x09); // Win+Tab (Windows Task View = macOS Mission Control)
                        Console.WriteLine("{\"ok\":true}");
                        break;
                    case "space-left":
                        SendThreeKeyCombo(0x11, 0x5B, 0x25); // Ctrl+Win+Left
                        Console.WriteLine("{\"ok\":true}");
                        break;
                    case "space-right":
                        SendThreeKeyCombo(0x11, 0x5B, 0x27); // Ctrl+Win+Right
                        Console.WriteLine("{\"ok\":true}");
                        break;
                    case "apps":
                        ListInstalledApps();
                        break;
                    case "recycle-empty":
                        SHEmptyRecycleBin(IntPtr.Zero, null, 0x00000001 | 0x00000002 | 0x00000004);
                        Console.WriteLine("{\"ok\":true}");
                        break;
                    default:
                        // 拆到 win32-bridge-*.cs 里的功能各自登记命令（AddCommandHandler）
                        if (!DispatchExtraCommand(args)) Console.WriteLine("{\"error\":\"unknown command\"}");
                        break;
                }
            }
            catch (Exception ex)
            {
                Console.WriteLine(Json.Serialize(new Dictionary<string, object> { { "error", ex.Message } }));
            }
        }

        static void StripOverlayFrame(IntPtr hWnd, bool noActivate)
        {
            if (hWnd == IntPtr.Zero) return;
            int style = GetWindowLong(hWnd, GWL_STYLE);
            style &= ~(WS_CAPTION | WS_THICKFRAME | WS_BORDER | WS_DLGFRAME | WS_SYSMENU);
            SetWindowLong(hWnd, GWL_STYLE, style);

            int ex = GetWindowLong(hWnd, GWL_EXSTYLE);
            ex |= WS_EX_TOOLWINDOW;
            ex &= ~WS_EX_APPWINDOW;
            if (noActivate) ex |= WS_EX_NOACTIVATE;
            SetWindowLong(hWnd, GWL_EXSTYLE, ex);

            try
            {
                int pref = DWMWCP_DONOTROUND;
                DwmSetWindowAttribute(hWnd, DWMWA_WINDOW_CORNER_PREFERENCE, ref pref, Marshal.SizeOf(typeof(int)));
            }
            catch { }

            SetWindowPos(hWnd, IntPtr.Zero, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
        }

        static void PinTopmostBounds(IntPtr hWnd, int x, int y, int w, int h)
        {
            if (hWnd == IntPtr.Zero) return;
            SetWindowPos(hWnd, new IntPtr(-1), x, y, w, h, SWP_NOACTIVATE | SWP_NOSENDCHANGING);
        }

        static void SetPrimaryWorkArea(int topPhysicalPx, int bottomPhysicalPx)
        {
            var bounds = Screen.PrimaryScreen.Bounds;
            var rect = new RECT
            {
                Left = bounds.Left,
                Top = bounds.Top + Math.Max(0, topPhysicalPx),
                Right = bounds.Right,
                Bottom = bounds.Bottom - Math.Max(0, bottomPhysicalPx)
            };
            SystemParametersInfo(SPI_SETWORKAREA, 0, ref rect, SPIF_SENDCHANGE);
        }

        // 任意一块屏的工作区（物理像素）：(x, y) 是那块屏上的一个点。程序坞挪到副屏、副屏菜单栏要占位时用
        static void SetWorkAreaAt(int x, int y, int topPhysicalPx, int bottomPhysicalPx)
        {
            var bounds = Screen.FromPoint(new Point(x, y)).Bounds;
            var rect = new RECT
            {
                Left = bounds.Left,
                Top = bounds.Top + Math.Max(0, topPhysicalPx),
                Right = bounds.Right,
                Bottom = bounds.Bottom - Math.Max(0, bottomPhysicalPx)
            };
            SystemParametersInfo(SPI_SETWORKAREA, 0, ref rect, SPIF_SENDCHANGE);
        }

        // Push Windows Desktop icon canvas (SHELLDLL_DefView) cleanly below the top Menu Bar!
        static IntPtr FindDesktopDefView()
        {
            IntPtr progman = FindWindow("Progman", null);
            IntPtr defView = FindWindowEx(progman, IntPtr.Zero, "SHELLDLL_DefView", null);
            if (defView != IntPtr.Zero) return defView;

            IntPtr worker = IntPtr.Zero;
            while ((worker = FindWindowEx(IntPtr.Zero, worker, "WorkerW", null)) != IntPtr.Zero)
            {
                defView = FindWindowEx(worker, IntPtr.Zero, "SHELLDLL_DefView", null);
                if (defView != IntPtr.Zero) return defView;
            }
            return IntPtr.Zero;
        }

        static void OffsetDesktopIcons(int topPhysicalPx)
        {
            // Never resize/move SHELLDLL_DefView directly — on Windows 11 it can blank out the wallpaper layer!
            // Desktop icons stay cleanly below the top Menu Bar via ArrangeDesktopIcons (padTop = 44px).
        }

        static IAudioEndpointVolume GetAudioEndpoint()
        {
            var enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumeratorComObject());
            IMMDevice device;
            enumerator.GetDefaultAudioEndpoint(0, 1, out device); // eRender=0, eMultimedia=1
            Guid iid = typeof(IAudioEndpointVolume).GUID;
            object obj;
            device.Activate(ref iid, 23, IntPtr.Zero, out obj); // CLSCTX_ALL=23
            return (IAudioEndpointVolume)obj;
        }

        static void GetMasterVolumeJson()
        {
            try
            {
                var ep = GetAudioEndpoint();
                float level;
                bool muted;
                ep.GetMasterVolumeLevelScalar(out level);
                ep.GetMute(out muted);
                Console.WriteLine(Json.Serialize(new Dictionary<string, object>
                {
                    { "ok", true },
                    { "volume", (int)Math.Round(level * 100) },
                    { "muted", muted }
                }));
            }
            catch (Exception ex)
            {
                Console.WriteLine(Json.Serialize(new Dictionary<string, object> { { "ok", false }, { "volume", 50 }, { "muted", false }, { "error", ex.Message } }));
            }
        }

        static void SetMasterVolume(int pct)
        {
            try
            {
                var ep = GetAudioEndpoint();
                float clamped = Math.Max(0f, Math.Min(1f, pct / 100f));
                Guid ctx = Guid.Empty;
                ep.SetMasterVolumeLevelScalar(clamped, ref ctx);
                if (clamped > 0f) ep.SetMute(false, ref ctx);
            }
            catch { }
        }

        static void ToggleMasterMute()
        {
            try
            {
                var ep = GetAudioEndpoint();
                bool muted;
                ep.GetMute(out muted);
                Guid ctx = Guid.Empty;
                ep.SetMute(!muted, ref ctx);
            }
            catch { }
        }

        static void GetBrightnessJson()
        {
            try
            {
                using (var searcher = new ManagementObjectSearcher("root\\WMI", "SELECT CurrentBrightness FROM WmiMonitorBrightness"))
                {
                    foreach (ManagementObject obj in searcher.Get())
                    {
                        int val = Convert.ToInt32(obj["CurrentBrightness"]);
                        Console.WriteLine(Json.Serialize(new Dictionary<string, object> { { "ok", true }, { "supported", true }, { "brightness", val } }));
                        return;
                    }
                }
            }
            catch { }
            Console.WriteLine("{\"ok\":true,\"supported\":false,\"brightness\":80}");
        }

        static void SetBrightness(int pct)
        {
            try
            {
                byte val = (byte)Math.Max(5, Math.Min(100, pct));
                using (var searcher = new ManagementObjectSearcher("root\\WMI", "SELECT * FROM WmiMonitorBrightnessMethods"))
                {
                    foreach (ManagementObject obj in searcher.Get())
                    {
                        obj.InvokeMethod("WmiSetBrightness", new object[] { (uint)1, val });
                        return;
                    }
                }
            }
            catch { }
        }

        // 从一张大截图生成 Dock 用的缩略图（保持比例，最宽 240）
        static bool MakeThumbFromFile(string src, string dst, int maxW)
        {
            try
            {
                using (var img = Image.FromFile(src))
                {
                    double scale = img.Width > maxW ? (double)maxW / img.Width : 1.0;
                    int tw = Math.Max(1, (int)Math.Round(img.Width * scale)), th = Math.Max(1, (int)Math.Round(img.Height * scale));
                    using (var bmp = new Bitmap(tw, th, PixelFormat.Format24bppRgb))
                    {
                        using (var g = Graphics.FromImage(bmp))
                        {
                            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                            g.PixelOffsetMode = PixelOffsetMode.Half;
                            g.DrawImage(img, 0, 0, tw, th);
                        }
                        string tmp = dst + ".tmp";
                        SaveJpeg(bmp, tmp, 88);
                        if (File.Exists(dst)) File.Delete(dst);
                        File.Move(tmp, dst);
                    }
                }
                return true;
            }
            catch
            {
                return false;
            }
        }

        // Dock 缩略图：窗口看得见的部分、保持比例。最小化的窗口用最小化前那一刻的截图（神奇效果用的同一张），动画落地时不会跳图
        static readonly Queue<IntPtr> thumbQ = new Queue<IntPtr>();
        static readonly HashSet<long> thumbQueued = new HashSet<long>();
        static readonly Dictionary<long, uint> thumbInput = new Dictionary<long, uint>();
        static bool thumbWorker;
        static void ThumbWork()
        {
            // 后台补截图不急：进入 Windows 的后台模式（CPU、磁盘都排在最后），不和前台的软件、游戏抢
            bool bg = false;
            try { bg = SetThreadPriority(GetCurrentThread(), 0x00010000 /* THREAD_MODE_BACKGROUND_BEGIN */); } catch { }
            try { ThumbWorkLoop(); }
            finally { if (bg) { try { SetThreadPriority(GetCurrentThread(), 0x00020000 /* THREAD_MODE_BACKGROUND_END */); } catch { } } }
        }
        [DllImport("kernel32.dll")] static extern bool SetThreadPriority(IntPtr hThread, int nPriority);
        [DllImport("kernel32.dll")] static extern IntPtr GetCurrentThread();
        static void ThumbWorkLoop()
        {
            while (true)
            {
                IntPtr h;
                lock (thumbQ)
                {
                    if (thumbQ.Count == 0) { thumbWorker = false; return; }
                    h = thumbQ.Dequeue();
                    thumbQueued.Remove(h.ToInt64());
                }
                try
                {
                    if (!IsWindow(h) || IsIconic(h) || IsHungAppWindow(h)) continue;
                    // 前台是全屏游戏 / 全屏视频：先不截（截图要从显卡读回整窗画面，游戏会周期性掉一帧）。
                    // 下次列表刷新时再排队，退出全屏后自然补上
                    if (IsForegroundFullscreen(GetForegroundWindow(), 0))
                    {
                        lock (thumbQ) thumbInput.Remove(h.ToInt64());
                        continue;
                    }
                    string outFile = Path.Combine(ThumbCacheDir, "win-" + h.ToInt64().ToString() + ".jpg");
                    string tmp = outFile + ".tmp";
                    RECT vis;
                    if (CaptureVisibleToFile(h, tmp, 240, out vis))
                    {
                        try { if (File.Exists(outFile)) File.Delete(outFile); File.Move(tmp, outFile); } catch { }
                    }
                }
                catch { }
            }
        }

        static string CaptureWindowThumb(IntPtr hWnd, bool isMinimized)
        {
            try
            {
                Directory.CreateDirectory(ThumbCacheDir);
                string id = hWnd.ToInt64().ToString();
                string outFile = Path.Combine(ThumbCacheDir, "win-" + id + ".jpg");
                DateTime outTime = File.Exists(outFile) ? File.GetLastWriteTimeUtc(outFile) : DateTime.MinValue;
                if (isMinimized)
                {
                    // 用最新的那张（按下「—」时截的 / 点右上角时补截的 / 轮询截的）
                    string newest = null;
                    DateTime newestAt = outTime;
                    foreach (var name in new[] { "genie-" + id + ".jpg", "genie-pre-" + id + ".jpg", "genie-fg-" + id + ".jpg" })
                    {
                        string src = Path.Combine(ThumbCacheDir, name);
                        if (!File.Exists(src)) continue;
                        DateTime t = File.GetLastWriteTimeUtc(src);
                        if (t > newestAt) { newestAt = t; newest = src; }
                    }
                    if (newest != null) MakeThumbFromFile(newest, outFile, 240);
                    return File.Exists(outFile) ? outFile : "";
                }
                // 每个窗口最多 15 秒截一次；截完以后没碰过键盘鼠标就 60 秒内不重截（画面多半没变）。
                // 截图放到后台一个个截，列表直接用上次那张：PrintWindow 要等软件配合，窗口多、有软件忙的时候不拖慢整个列表（程序坞跟着慢）
                double ageS = outTime == DateTime.MinValue ? 1e9 : (DateTime.UtcNow - outTime).TotalSeconds;
                uint inputAt = SiLastInput();
                long key = hWnd.ToInt64();
                uint seenInput;
                bool idle;
                lock (thumbQ) idle = thumbInput.TryGetValue(key, out seenInput) && seenInput == inputAt;
                if (ageS < 15 || (idle && ageS < 60)) return outFile;
                lock (thumbQ)
                {
                    thumbInput[key] = inputAt;
                    if (thumbQueued.Add(key)) thumbQ.Enqueue(hWnd);
                    if (!thumbWorker) { thumbWorker = true; System.Threading.ThreadPool.QueueUserWorkItem(delegate { ThumbWork(); }); }
                }
                return File.Exists(outFile) ? outFile : "";
            }
            catch
            {
                return "";
            }
        }

        // 任务栏「自动隐藏」：打开后资源管理器就不再给任务栏留底部那一条，最大化/全屏窗口能用满整个屏幕
        static int GetTaskbarAutoHide()
        {
            var abd = new APPBARDATA();
            abd.cbSize = Marshal.SizeOf(typeof(APPBARDATA));
            abd.hWnd = FindExplorerTrayWnd();
            return ((int)SHAppBarMessage(4 /* ABM_GETSTATE */, ref abd) & 1) != 0 ? 1 : 0;
        }

        static void SetTaskbarAutoHide(bool on)
        {
            var abd = new APPBARDATA();
            abd.cbSize = Marshal.SizeOf(typeof(APPBARDATA));
            abd.hWnd = FindExplorerTrayWnd();
            int cur = (int)SHAppBarMessage(4 /* ABM_GETSTATE */, ref abd);
            abd.lParam = (cur & 2) | (on ? 1 : 0); // 保留 ABS_ALWAYSONTOP
            SHAppBarMessage(10 /* ABM_SETSTATE */, ref abd);
        }

        static void RestoreDefaultWorkArea()
        {
            // 按任务栏实际所在的边让出位置：以前一律当它在底下（高度量不到就按 48），
            // 任务栏在左边 / 右边 / 上面的电脑，MacGlass 崩了以后最大化的窗口会盖住任务栏
            var bounds = Screen.PrimaryScreen.Bounds;
            var rect = new RECT { Left = bounds.Left, Top = bounds.Top, Right = bounds.Right, Bottom = bounds.Bottom };
            bool placed = false;
            try
            {
                IntPtr tray = FindExplorerTrayWnd();
                RECT r;
                if (tray != IntPtr.Zero && GetWindowRect(tray, out r) && r.Right - r.Left > 20 && r.Bottom - r.Top > 20)
                {
                    int w = r.Right - r.Left, h = r.Bottom - r.Top;
                    if (w >= h)
                    {
                        if (h < bounds.Height / 3)
                        {
                            if (r.Top <= bounds.Top + 2) rect.Top = Math.Min(bounds.Bottom, r.Bottom); else rect.Bottom = Math.Max(bounds.Top, r.Top);
                            placed = true;
                        }
                    }
                    else if (w < bounds.Width / 3)
                    {
                        if (r.Left <= bounds.Left + 2) rect.Left = Math.Min(bounds.Right, r.Right); else rect.Right = Math.Max(bounds.Left, r.Left);
                        placed = true;
                    }
                }
            }
            catch { }
            if (!placed) rect.Bottom = bounds.Bottom - 48;
            SystemParametersInfo(SPI_SETWORKAREA, 0, ref rect, SPIF_SENDCHANGE);
        }

        static void SendKeyCombo(byte modVk, byte keyVk)
        {
            keybd_event(modVk, 0, 0, MG_KEY_MARK);
            keybd_event(keyVk, 0, 0, MG_KEY_MARK);
            keybd_event(keyVk, 0, KEYEVENTF_KEYUP, MG_KEY_MARK);
            keybd_event(modVk, 0, KEYEVENTF_KEYUP, MG_KEY_MARK);
        }

        static void SendThreeKeyCombo(byte mod1, byte mod2, byte keyVk)
        {
            keybd_event(mod1, 0, 0, MG_KEY_MARK);
            keybd_event(mod2, 0, 0, MG_KEY_MARK);
            keybd_event(keyVk, 0, 0, MG_KEY_MARK);
            keybd_event(keyVk, 0, KEYEVENTF_KEYUP, MG_KEY_MARK);
            keybd_event(mod2, 0, KEYEVENTF_KEYUP, MG_KEY_MARK);
            keybd_event(mod1, 0, KEYEVENTF_KEYUP, MG_KEY_MARK);
        }

        static string GetWindowClassName(IntPtr hWnd)
        {
            if (hWnd == IntPtr.Zero) return "";
            var sb = new StringBuilder(256);
            GetClassName(hWnd, sb, sb.Capacity);
            return sb.ToString();
        }

        static bool IsTypingInEditControl(IntPtr fg)
        {
            try
            {
                uint pid;
                uint tid = GetWindowThreadProcessId(fg, out pid);
                var gti = new GUITHREADINFO();
                gti.cbSize = Marshal.SizeOf(typeof(GUITHREADINFO));
                if (GetGUIThreadInfo(tid, ref gti))
                {
                    if (gti.hwndCaret != IntPtr.Zero) return true;
                    string focusCls = GetWindowClassName(gti.hwndFocus);
                    if (focusCls.IndexOf("Edit", StringComparison.OrdinalIgnoreCase) >= 0 ||
                        focusCls.IndexOf("RichEdit", StringComparison.OrdinalIgnoreCase) >= 0 ||
                        focusCls.IndexOf("TextBox", StringComparison.OrdinalIgnoreCase) >= 0 ||
                        focusCls.IndexOf("Search", StringComparison.OrdinalIgnoreCase) >= 0)
                    {
                        return true;
                    }
                }
            }
            catch { }
            return false;
        }

        static string GetSelectedExplorerOrDesktopFile()
        {
            IntPtr fg = GetForegroundWindow();
            if (fg == IntPtr.Zero) return null;
            string cls = GetWindowClassName(fg);
            bool isExplorer = cls == "CabinetWClass" || cls == "ExploreWClass";
            bool isDesktop = cls == "Progman" || cls == "WorkerW";
            if (!isExplorer && !isDesktop) return null;

            try
            {
                Type shellType = Type.GetTypeFromProgID("Shell.Application");
                if (shellType == null) return null;
                dynamic shell = Activator.CreateInstance(shellType);
                dynamic windows = shell.Windows();
                int count = (int)windows.Count;

                if (isExplorer)
                {
                    long fgVal = fg.ToInt64();
                    for (int i = 0; i < count; i++)
                    {
                        try
                        {
                            dynamic win = windows.Item(i);
                            if (win == null) continue;
                            long hwnd = Convert.ToInt64(win.HWND);
                            if (hwnd == fgVal)
                            {
                                dynamic selected = win.Document.SelectedItems();
                                if (selected != null && (int)selected.Count > 0)
                                {
                                    dynamic item = selected.Item(0);
                                    return (string)item.Path;
                                }
                            }
                        }
                        catch { }
                    }
                }
                else if (isDesktop)
                {
                    try
                    {
                        object empty = Type.Missing;
                        int desktopHwnd = 0;
                        dynamic deskWin = windows.FindWindowSW(ref empty, ref empty, 8, out desktopHwnd, 1);
                        if (deskWin != null)
                        {
                            dynamic selected = deskWin.Document.SelectedItems();
                            if (selected != null && (int)selected.Count > 0)
                            {
                                dynamic item = selected.Item(0);
                                return (string)item.Path;
                            }
                        }
                    }
                    catch { }
                }
            }
            catch { }
            return null;
        }

        // 快速查看从哪里「长」出来：桌面上 = 选中图标的位置；资源管理器窗口里 = 鼠标在窗口里就从鼠标处，否则从窗口中间
        static List<object> GetQuickLookOrigin()
        {
            IntPtr fg = GetForegroundWindow();
            string cls = GetWindowClassName(fg);
            if (cls == "Progman" || cls == "WorkerW")
            {
                IntPtr defView = FindDesktopDefView();
                IntPtr lv = defView == IntPtr.Zero ? IntPtr.Zero : FindWindowEx(defView, IntPtr.Zero, "SysListView32", null);
                if (lv == IntPtr.Zero) return null;
                int sel = (int)SendMessage(lv, 0x100C /* LVM_GETNEXTITEM */, new IntPtr(-1), new IntPtr(2 /* LVNI_SELECTED */));
                if (sel < 0) return null;
                uint pid;
                GetWindowThreadProcessId(lv, out pid);
                IntPtr hProc = OpenProcess(0x0008 | 0x0010 | 0x0020, false, pid);
                if (hProc == IntPtr.Zero) return null;
                IntPtr remote = VirtualAllocEx(hProc, IntPtr.Zero, (UIntPtr)16, 0x1000 | 0x2000, 0x04);
                try
                {
                    if (remote == IntPtr.Zero) return null;
                    byte[] buf = new byte[16];
                    BitConverter.GetBytes(1 /* LVIR_ICON */).CopyTo(buf, 0);
                    IntPtr io;
                    WriteProcessMemory(hProc, remote, buf, 16, out io);
                    if (SendMessage(lv, 0x100E /* LVM_GETITEMRECT */, new IntPtr(sel), remote) == IntPtr.Zero) return null;
                    ReadProcessMemory(hProc, remote, buf, 16, out io);
                    RECT lr;
                    GetWindowRect(lv, out lr);
                    int l = BitConverter.ToInt32(buf, 0) + lr.Left, t = BitConverter.ToInt32(buf, 4) + lr.Top;
                    int r = BitConverter.ToInt32(buf, 8) + lr.Left, b = BitConverter.ToInt32(buf, 12) + lr.Top;
                    return new List<object> { l, t, r, b };
                }
                finally
                {
                    if (remote != IntPtr.Zero) VirtualFreeEx(hProc, remote, UIntPtr.Zero, 0x8000);
                    CloseHandle(hProc);
                }
            }
            RECT wr;
            if (!GetWindowRect(fg, out wr)) return null;
            POINT pt;
            int cx = (wr.Left + wr.Right) / 2, cy = (wr.Top + wr.Bottom) / 2;
            if (GetCursorPos(out pt) && pt.X >= wr.Left && pt.X < wr.Right && pt.Y >= wr.Top && pt.Y < wr.Bottom) { cx = pt.X; cy = pt.Y; }
            return new List<object> { cx - 32, cy - 32, cx + 32, cy + 32 };
        }

        [DllImport("user32.dll")] static extern short GetKeyState(int vk);
        [DllImport("imm32.dll")] static extern IntPtr ImmGetDefaultIMEWnd(IntPtr h);
        [DllImport("user32.dll")] static extern IntPtr GetKeyboardLayout(uint thread);
        [DllImport("user32.dll", EntryPoint = "SendMessageTimeoutW")] static extern IntPtr SendMessageTimeoutImm(IntPtr h, uint msg, IntPtr w, IntPtr l, uint flags, uint ms, out IntPtr result);

        static void EmitLine(Dictionary<string, object> evt)
        {
            lock (Console.Out)
            {
                Console.WriteLine(Json.Serialize(evt));
                Console.Out.Flush();
            }
        }

        // 前台窗口的输入法状态："zh"（中文输入法、中文模式）/ "en"（中文输入法的英文模式）/ "kbd:0409"（别的键盘布局）
        static string ReadImeState()
        {
            IntPtr fg = GetForegroundWindow();
            if (fg == IntPtr.Zero) return "";
            uint pid;
            uint tid = GetWindowThreadProcessId(fg, out pid);
            int lang = GetKeyboardLayout(tid).ToInt32() & 0xFFFF;
            if (lang != 0x0804 && lang != 0x0404 && lang != 0x0C04)
                return "kbd:" + lang.ToString("x4");
            IntPtr ime = ImmGetDefaultIMEWnd(fg);
            if (ime == IntPtr.Zero) return "zh";
            IntPtr open, conv;
            // WM_IME_CONTROL：IMC_GETOPENSTATUS = 5，IMC_GETCONVERSIONMODE = 1（IME_CMODE_NATIVE = 1 是中文）
            if (SendMessageTimeoutImm(ime, 0x0283, (IntPtr)5, IntPtr.Zero, 0x0002, 120, out open) == IntPtr.Zero) return "";
            if (open == IntPtr.Zero) return "en";
            if (SendMessageTimeoutImm(ime, 0x0283, (IntPtr)1, IntPtr.Zero, 0x0002, 120, out conv) == IntPtr.Zero) return "";
            return (conv.ToInt64() & 1) != 0 ? "zh" : "en";
        }

        static volatile bool qlFollow = false;
        static volatile string qlFollowLast = "";
        static readonly Dictionary<long, string> qlBase = new Dictionary<long, string>();
        static void RunQuickLookDaemon(int parentPid)
        {
            if (parentPid > 0)
            {
                var watcher = new Thread(() =>
                {
                    try { Process.GetProcessById(parentPid).WaitForExit(); } catch { }
                    Application.Exit();
                }) { IsBackground = true };
                watcher.Start();
            }

            // 键盘钩子里只做判断、不调 COM：资源管理器卡顿时同步调 COM 会让全局打字卡住，超时后 Windows 还会悄悄卸掉钩子。
            // 空格先吞掉，交给后台 STA 线程去查选中的文件；没选中文件就把空格原样补发回去（带标记，钩子放行）。
            var qlQueue = new System.Collections.Concurrent.BlockingCollection<bool>();
            var qlWorker = new Thread(() =>
            {
                foreach (var _ in qlQueue.GetConsumingEnumerable())
                {
                    string filePath = "";
                    IntPtr trigFg = GetForegroundWindow();
                    try { filePath = GetSelectedExplorerOrDesktopFile(); } catch { }
                    if (!string.IsNullOrEmpty(filePath) && (File.Exists(filePath) || Directory.Exists(filePath)))
                    {
                        lock (qlBase) { qlBase.Clear(); qlBase[trigFg.ToInt64()] = filePath; }
                        lock (Console.Out)
                        {
                            var evt = new Dictionary<string, object> { { "event", "quicklook" }, { "path", filePath } };
                            try { var o = GetQuickLookOrigin(); if (o != null) evt["origin"] = o; } catch { }
                            Console.WriteLine(Json.Serialize(evt));
                            Console.Out.Flush();
                        }
                    }
                    else
                    {
                        keybd_event((byte)VK_SPACE, 0, 0, (UIntPtr)(ulong)QL_REINJECT_MARK);
                        keybd_event((byte)VK_SPACE, 0, KEYEVENTF_KEYUP, (UIntPtr)(ulong)QL_REINJECT_MARK);
                    }
                }
            }) { IsBackground = true };
            qlWorker.SetApartmentState(ApartmentState.STA);
            qlWorker.Start();

            // 快速查看开着时跟着选中走（和 macOS 一样：预览开着，在资源管理器 / 桌面上点别的文件，预览直接换过去）
            // 主进程从标准输入发「follow 1 <当前文件>」/「follow 0」
            new Thread(() =>
            {
                try
                {
                    string line;
                    while ((line = Console.In.ReadLine()) != null)
                    {
                        if (line.StartsWith("follow 1"))
                        {
                            qlFollowLast = line.Length > 9 ? line.Substring(9) : "";
                            qlFollow = true;
                        }
                        else if (line.StartsWith("follow 0")) { qlFollow = false; lock (qlBase) qlBase.Clear(); }
                    }
                }
                catch { }
            }) { IsBackground = true }.Start();
            var qlFollowThread = new Thread(() =>
            {
                while (true)
                {
                    Thread.Sleep(180);
                    if (!qlFollow) continue;
                    string p = null;
                    long fgKey = GetForegroundWindow().ToInt64();
                    try { p = GetSelectedExplorerOrDesktopFile(); } catch { }
                    if (string.IsNullOrEmpty(p) || !qlFollow) continue;
                    // 只认「同一个窗口里选中变了」：窗口刚到前台（比如关掉资源管理器后落到桌面）只记下它现在选的，不换预览。
                    // 第一次见到的资源管理器窗口选的和预览不一样，算用户在里面点了别的文件
                    bool isDesk = false;
                    try { string fc = GetWindowClassName(new IntPtr(fgKey)); isDesk = fc == "Progman" || fc == "WorkerW"; } catch { }
                    string prev;
                    bool seen;
                    lock (qlBase) { seen = qlBase.TryGetValue(fgKey, out prev); qlBase[fgKey] = p; }
                    if (!seen && isDesk) continue;
                    if (seen && string.Equals(p, prev, StringComparison.OrdinalIgnoreCase)) continue;
                    if (string.Equals(p, qlFollowLast, StringComparison.OrdinalIgnoreCase)) continue;
                    qlFollowLast = p;
                    if (!File.Exists(p) && !Directory.Exists(p)) continue;
                    lock (Console.Out)
                    {
                        var evt = new Dictionary<string, object> { { "event", "ql-select" }, { "path", p } };
                        try { var o = GetQuickLookOrigin(); if (o != null) evt["origin"] = o; } catch { }
                        Console.WriteLine(Json.Serialize(evt));
                        Console.Out.Flush();
                    }
                }
            }) { IsBackground = true };
            qlFollowThread.SetApartmentState(ApartmentState.STA);
            qlFollowThread.Start();

            // 大写锁定 / 输入法中英文切换：按键松开后过一会儿读状态，变了才报给灵动岛
            var keyStateTimer = new System.Windows.Forms.Timer { Interval = 90 };
            int lastCaps = GetKeyState(0x14) & 1;
            string lastIme = "";
            bool checkIme = false;
            int soloShift = 0; // 只按了 Shift（中间没按别的键）= 微软拼音等切中英文
            keyStateTimer.Tick += (s2, e2) =>
            {
                keyStateTimer.Stop();
                try
                {
                    int caps = GetKeyState(0x14) & 1;
                    if (caps != lastCaps)
                    {
                        lastCaps = caps;
                        EmitLine(new Dictionary<string, object> { { "event", "caps" }, { "on", caps == 1 } });
                    }
                    if (checkIme)
                    {
                        checkIme = false;
                        string ime = ReadImeState();
                        if (ime != "" && ime != lastIme)
                        {
                            lastIme = ime;
                            EmitLine(new Dictionary<string, object> { { "event", "ime" }, { "mode", ime } });
                        }
                    }
                }
                catch { }
            };
            _kbProc = (nCode, wParam, lParam) =>
            {
                if (nCode >= 0)
                {
                    try
                    {
                        int vk = Marshal.ReadInt32(lParam);
                        int m = wParam.ToInt32();
                        bool down = m == WM_KEYDOWN || m == 0x0104;
                        bool up = m == 0x0101 || m == 0x0105;
                        if (down)
                        {
                            if (vk == 0xA0 || vk == 0xA1 || vk == VK_SHIFT) { if (soloShift == 0) soloShift = 1; }
                            else soloShift = 2;
                        }
                        if (up)
                        {
                            if (vk == 0x14) { keyStateTimer.Stop(); keyStateTimer.Interval = 90; keyStateTimer.Start(); }
                            else if (vk == 0xA0 || vk == 0xA1 || vk == VK_SHIFT)
                            {
                                if (soloShift == 1) { checkIme = true; keyStateTimer.Stop(); keyStateTimer.Interval = 140; keyStateTimer.Start(); }
                                soloShift = 0;
                            }
                            // Ctrl+Space / Win+Space / Ctrl+Shift 也会切输入法
                            else if (vk == VK_SPACE && ((GetAsyncKeyState(VK_CONTROL) & 0x8000) != 0 || (GetAsyncKeyState(VK_LWIN) & 0x8000) != 0)) { checkIme = true; keyStateTimer.Stop(); keyStateTimer.Interval = 200; keyStateTimer.Start(); }
                        }
                    }
                    catch { }
                }
                if (nCode >= 0 && wParam == (IntPtr)WM_KEYDOWN)
                {
                    int vkCode = Marshal.ReadInt32(lParam);
                    long extra = Marshal.ReadIntPtr(lParam, 16).ToInt64(); // KBDLLHOOKSTRUCT.dwExtraInfo
                    if (vkCode == VK_SPACE && extra != QL_REINJECT_MARK)
                    {
                        bool modHeld = (GetAsyncKeyState(VK_CONTROL) & 0x8000) != 0 ||
                                       (GetAsyncKeyState(VK_MENU) & 0x8000) != 0 ||
                                       (GetAsyncKeyState(VK_SHIFT) & 0x8000) != 0 ||
                                       (GetAsyncKeyState(VK_LWIN) & 0x8000) != 0 ||
                                       (GetAsyncKeyState(VK_RWIN) & 0x8000) != 0;

                        if (!modHeld && (DateTime.UtcNow - _lastQuickLookTrigger).TotalMilliseconds > 220)
                        {
                            IntPtr fg = GetForegroundWindow();
                            string cls = GetWindowClassName(fg);
                            if ((cls == "CabinetWClass" || cls == "ExploreWClass" || cls == "Progman" || cls == "WorkerW") && !IsTypingInEditControl(fg))
                            {
                                _lastQuickLookTrigger = DateTime.UtcNow;
                                qlQueue.Add(true);
                                return (IntPtr)1;
                            }
                        }
                    }
                }
                return CallNextHookEx(_kbHookId, nCode, wParam, lParam);
            };

            using (var curProc = Process.GetCurrentProcess())
            using (var curMod = curProc.MainModule)
            {
                _kbHookId = SetWindowsHookEx(WH_KEYBOARD_LL, _kbProc, GetModuleHandle(curMod.ModuleName), 0);
            }

            // Also listen for ANY native window minimize (EVENT_SYSTEM_MINIMIZESTART = 0x0016) so Genie Effect plays even on native Windows '—' button!
            WinEventDelegate minProc = (hHook, evType, hwnd, idObj, idChild, thread, time) =>
            {
                try
                {
                    if (hwnd == IntPtr.Zero || idObj != 0) return;
                    if (IsMinSnapping(hwnd)) return; // 程序坞在给它补截图（屏幕外还原又最小化），不是用户点的
                    uint pid;
                    GetWindowThreadProcessId(hwnd, out pid);
                    if (parentPid > 0 && pid == (uint)parentPid) return;
                    lock (Console.Out)
                    {
                        Console.WriteLine(Json.Serialize(new Dictionary<string, object>
                        {
                            { "event", "minimize-start" },
                            { "hwnd", hwnd.ToInt64().ToString() }
                        }));
                        Console.Out.Flush();
                    }
                }
                catch { }
            };
            IntPtr minHook = SetWinEventHook(0x0016, 0x0016, IntPtr.Zero, minProc, 0, 0, 0x0002);

            WinEventDelegate fgProc = (hHook, evType, hwnd, idObj, idChild, thread, time) =>
            {
                try
                {
                    if (hwnd == IntPtr.Zero || idObj != 0) return;
                    bool overlay = IsScreenshotOverlay(hwnd, parentPid);
                    bool fs = !overlay && IsForegroundFullscreen(hwnd, parentPid);
                    lock (Console.Out)
                    {
                        Console.WriteLine(Json.Serialize(new Dictionary<string, object>
                        {
                            { "event", "foreground" },
                            { "hwnd", hwnd.ToInt64().ToString() },
                            { "overlay", overlay },
                            { "fs", fs }
                        }));
                        Console.Out.Flush();
                    }
                }
                catch { }
            };
            IntPtr fgHook = SetWinEventHook(0x0003 /* EVENT_SYSTEM_FOREGROUND */, 0x0003, IntPtr.Zero, fgProc, 0, 0, 0x0002);

            // 窗口开始 / 结束拖动（台前调度：拖进侧栏就收进去）。带上松手时光标位置（物理像素）
            WinEventDelegate moveProc = (hHook, evType, hwnd, idObj, idChild, thread, time) =>
            {
                try
                {
                    if (hwnd == IntPtr.Zero || idObj != 0) return;
                    uint pid;
                    GetWindowThreadProcessId(hwnd, out pid);
                    if (parentPid > 0 && pid == (uint)parentPid) return;
                    POINT mpt;
                    GetCursorPos(out mpt);
                    RECT mr;
                    if (!GetWindowRect(hwnd, out mr)) mr = new RECT();
                    lock (Console.Out)
                    {
                        Console.WriteLine(Json.Serialize(new Dictionary<string, object>
                        {
                            { "event", "win-move" },
                            { "phase", evType == 0x000A ? "start" : "end" },
                            { "hwnd", hwnd.ToInt64().ToString() },
                            { "x", mpt.X },
                            { "y", mpt.Y },
                            { "w", mr.Right - mr.Left },
                            { "h", mr.Bottom - mr.Top }
                        }));
                        Console.Out.Flush();
                    }
                }
                catch { }
            };
            IntPtr moveHook = SetWinEventHook(0x000A /* EVENT_SYSTEM_MOVESIZESTART */, 0x000B /* EVENT_SYSTEM_MOVESIZEEND */, IntPtr.Zero, moveProc, 0, 0, 0x0002);

            Application.Run();
            if (minHook != IntPtr.Zero) UnhookWinEvent(minHook);
            if (fgHook != IntPtr.Zero) UnhookWinEvent(fgHook);
            if (moveHook != IntPtr.Zero) UnhookWinEvent(moveHook);
            GC.KeepAlive(moveProc);
            GC.KeepAlive(minProc);
            GC.KeepAlive(fgProc);
            if (_kbHookId != IntPtr.Zero) UnhookWindowsHookEx(_kbHookId);
        }

        static bool IsForegroundFullscreen(IntPtr fg, int excludePid)
        {
            if (fg == IntPtr.Zero) return false;
            try
            {
                string cls = GetWindowClassName(fg);
                if (cls == "Progman" || cls == "WorkerW" || cls == "Shell_TrayWnd" || cls == "Shell_SecondaryTrayWnd")
                    return false;

                uint pid;
                GetWindowThreadProcessId(fg, out pid);
                if (excludePid > 0 && pid == (uint)excludePid) return false;
                if (GetProcInfo(pid).Name.Equals("electron", StringComparison.OrdinalIgnoreCase)) return false;

                // 截图工具的遮罩不算全屏应用（由 IsScreenshotOverlay 单独处理：只把 MacGlass 变透明，截完马上回来）
                if (IsScreenshotOverlay(fg, excludePid)) return false;
                if (!IsWindowVisible(fg) || IsIconic(fg)) return false;
                // 被系统藏起来的（别的虚拟桌面、UWP 后台挂起）：看不见就不是全屏
                int fsCloaked = 0;
                if (DwmGetWindowAttribute(fg, DWMWA_CLOAKED, out fsCloaked, Marshal.SizeOf(typeof(int))) == 0 && fsCloaked != 0) return false;

                // 前台程序把鼠标锁在自己窗口里（游戏都这样，窗口化、最大化着玩的也是）：当成全屏，碰边缘什么都不弹
                if (PointerClippedTo(fg)) return true;

                // A standard maximized desktop app (with WS_THICKFRAME + WS_MAXIMIZE) is NOT a fullscreen video/game!
                int style = GetWindowLong(fg, GWL_STYLE);
                bool hasThickFrame = (style & WS_THICKFRAME) != 0;
                bool hasCaption = (style & WS_CAPTION) == WS_CAPTION;
                if (IsZoomed(fg) && (hasThickFrame || hasCaption))
                {
                    return false;
                }

                // 2. Borderless fullscreen check (e.g. F11 browser video, borderless game)
                //    普通最大化桌面软件上面 IsZoomed(fg) 已排除；到这里一定是非最大化窗口，允许 2px 边框容差，
                //    且即使游戏保留了 WS_CAPTION 位（Unity/Unreal/WeGame 等无边框全屏常见），只要客户区铺满整屏也认作全屏！
                RECT winRect, visRect;
                if (!GetVisibleRect(fg, out visRect, out winRect)) return false;
                // 带边框的窗口：比「看得见的边」（去掉看不见的拖拽边和阴影），不然一个刚好拉到屏幕大小的普通窗口会被算成全屏
                if (hasThickFrame || hasCaption) winRect = visRect;
                IntPtr hMon = MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST);
                var mi = new MONITORINFO { cbSize = Marshal.SizeOf(typeof(MONITORINFO)) };
                if (!GetMonitorInfo(hMon, ref mi)) return false;

                const int fsTol = 2;
                bool exactMonitorCover =
                    winRect.Left <= mi.rcMonitor.Left + fsTol &&
                    winRect.Top <= mi.rcMonitor.Top + fsTol &&
                    winRect.Right >= mi.rcMonitor.Right - fsTol &&
                    winRect.Bottom >= mi.rcMonitor.Bottom - fsTol;
                if (exactMonitorCover) return true;

                // 3. 客户区铺满整块屏（无边框游戏常带看不见的边框、或者窗口矩形略大于/略小于屏幕）
                if (ClientCoversMonitor(fg, mi.rcMonitor.Left, mi.rcMonitor.Top, mi.rcMonitor.Right, mi.rcMonitor.Bottom)) return true;
                // 4. 系统说正在跑独占全屏 D3D / 演示模式（QUNS 3 / 4）：只在前台不是一个普通的、带边框没最大化的窗口时才信
                //    （以前放在最前面无条件信：系统这个状态有时滞后，切回普通窗口后还被当成全屏，菜单栏、热键都让开）
                int quns = 0;
                if (!(hasThickFrame && hasCaption) && SHQueryUserNotificationState(out quns) == 0 && (quns == 3 || quns == 4)) return true;
                return false;
            }
            catch { return false; }
        }



        // ================= 2026-12-02：截图遮罩识别、壁纸、睡眠、桌面图标让开菜单栏、应用清单 =================

        // 截图工具的全屏遮罩（PixPin、Snipaste、微信/QQ 截图、Win+Shift+S…）：前台是置顶窗口且盖住整个主屏，或是已知截图进程
        // 其他文件里的命令：static readonly bool _reg = AddCommandHandler(Handler); Handler 认得命令就处理并返回 true
        static System.Collections.Generic.List<Func<string[], bool>> extraCommandHandlers;
        static bool AddCommandHandler(Func<string[], bool> h)
        {
            if (extraCommandHandlers == null) extraCommandHandlers = new System.Collections.Generic.List<Func<string[], bool>>();
            extraCommandHandlers.Add(h);
            return true;
        }
        static bool DispatchExtraCommand(string[] args)
        {
            if (extraCommandHandlers == null) return false;
            foreach (var h in extraCommandHandlers) if (h(args)) return true;
            return false;
        }

        static readonly HashSet<string> GameWindowClasses = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "RiotWindowClass", "UnrealWindow", "UnityWndClass", "Valve001", "SDL_app", "GLFW30",
            "CryENGINE", "Direct3DWindowClass", "LaunchUnrealUWindowsClient", "Respawn001", "grcWindow", "LWJGL"
        };

        static bool IsScreenshotOverlay(IntPtr fg, int excludePid)
        {
            if (fg == IntPtr.Zero) return false;
            try
            {
                string cls = GetWindowClassName(fg);
                if (cls == "Progman" || cls == "WorkerW" || cls == "Shell_TrayWnd" || cls == "Shell_SecondaryTrayWnd") return false;
                // 截完以后截图工具的窗口常常还是「前台」但已经藏起来了，这时不能再算遮罩
                if (!IsWindowVisible(fg) || IsIconic(fg)) return false;
                uint pid;
                GetWindowThreadProcessId(fg, out pid);
                if (excludePid > 0 && pid == (uint)excludePid) return false;

                // 独占全屏游戏 / 锁鼠标的游戏 / 已知游戏引擎窗口绝不是截图遮罩（修复英雄联盟等置顶无边框全屏游戏被误判成 overlay 1，导致触发角/切换器打断游戏）
                if (GameWindowClasses.Contains(cls)) return false;
                if (PointerClippedTo(fg)) return false;
                int quns = 0;
                if (SHQueryUserNotificationState(out quns) == 0 && quns == 3 /* QUNS_RUNNING_D3D_FULL_SCREEN */) return false;

                string pn = GetProcInfo(pid).Name.ToLowerInvariant();
                if (pn == "screenclippinghost" || pn == "snippingtool" || pn == "snipaste" || pn == "pixpin" ||
                    pn == "sharex" || pn == "fscapture" || pn == "qqscreenshot" || pn == "screencapture" ||
                    pn == "feishu_screenshot" || pn == "flameshot" || pn == "greenshot" || pn == "lightshot" || pn == "picpick")
                {
                    // 截图工具平时也有普通窗口（设置窗口等），要盖住屏幕才算
                    RECT rr;
                    IntPtr hm = MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST);
                    var mi0 = new MONITORINFO { cbSize = Marshal.SizeOf(typeof(MONITORINFO)) };
                    if (GetWindowRect(fg, out rr) && GetMonitorInfo(hm, ref mi0) &&
                        (rr.Right - rr.Left) >= (mi0.rcMonitor.Right - mi0.rcMonitor.Left) * 9 / 10 &&
                        (rr.Bottom - rr.Top) >= (mi0.rcMonitor.Bottom - mi0.rcMonitor.Top) * 9 / 10) return true;
                }
                int ex = GetWindowLong(fg, GWL_EXSTYLE);
                if ((ex & 0x00000008 /* WS_EX_TOPMOST */) == 0) return false;
                int st = GetWindowLong(fg, GWL_STYLE);
                if ((st & WS_CAPTION) == WS_CAPTION) return false;
                // 微信 / QQ / 飞书 / 钉钉自带截图遮罩：置顶无标题栏铺满屏
                bool imShot = pn == "weixin" || pn == "wechat" || pn == "qq" || pn == "tim" || pn == "wxwork" || pn == "dingtalk" || pn == "feishu" || pn == "lark";
                // 其他未知进程：必须是工具窗口（WS_EX_TOOLWINDOW）或非任务栏分层遮罩（WS_EX_LAYERED && !WS_EX_APPWINDOW），
                // 绝不把普通置顶无边框全屏游戏/播放器误判成截图遮罩！
                bool toolOverlay = (ex & 0x00000080 /* WS_EX_TOOLWINDOW */) != 0 ||
                    ((ex & 0x00080000 /* WS_EX_LAYERED */) != 0 && (ex & 0x00040000 /* WS_EX_APPWINDOW */) == 0);
                if (!imShot && !toolOverlay) return false;

                RECT r;
                if (!GetWindowRect(fg, out r)) return false;
                IntPtr hMon = MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST);
                var mi = new MONITORINFO { cbSize = Marshal.SizeOf(typeof(MONITORINFO)) };
                if (!GetMonitorInfo(hMon, ref mi)) return false;
                return r.Left <= mi.rcMonitor.Left && r.Top <= mi.rcMonitor.Top && r.Right >= mi.rcMonitor.Right && r.Bottom >= mi.rcMonitor.Bottom;
            }
            catch { return false; }
        }

        // 当前壁纸文件（幻灯片 / Windows 聚焦时用系统转码后的那张）
        [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "SystemParametersInfoW")]
        private static extern bool SystemParametersInfoStr(uint action, uint param, StringBuilder buf, uint winIni);

        [DllImport("user32.dll", EntryPoint = "GetSysColor")]
        private static extern uint GetSysColorWp(int index);

        [DllImport("user32.dll")] private static extern IntPtr GetShellWindow();

        static void PrintWallpaper()
        {
            string p = "";
            try
            {
                var sb = new StringBuilder(1024);
                if (SystemParametersInfoStr(0x0073 /* SPI_GETDESKWALLPAPER */, (uint)sb.Capacity, sb, 0)) p = sb.ToString();
            }
            catch { }
            // 背景类型（设置 → 个性化 → 背景）：0 图片 / 1 纯色 / 2 幻灯片 / 3 Windows 聚焦。
            // 纯色时 Windows 给的路径是空的，而 TranscodedWallpaper 还是上一张图片：不能用它（以前拿旧的亮壁纸算，纯黑背景上菜单栏变成黑字）
            int bgType = -1;
            try
            {
                using (var k = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Explorer\Wallpapers"))
                {
                    object v = k == null ? null : k.GetValue("BackgroundType");
                    if (v is int) bgType = (int)v;
                }
            }
            catch { }
            bool solid = bgType == 1 || (string.IsNullOrEmpty(p) && bgType != 2 && bgType != 3);
            // 动态壁纸先认：Wallpaper Engine 之类运行时常把系统壁纸清空 / 设成纯色，只看系统设置会当成纯黑
            //（小组件玻璃、菜单栏黑白字、启动台背景全按黑的算）
            string live = LiveWallpaperId();
            if (solid)
            {
                uint c = GetSysColorWp(1 /* COLOR_DESKTOP */);
                int r = (int)(c & 0xFF), g = (int)((c >> 8) & 0xFF), b = (int)((c >> 16) & 0xFF);
                Console.WriteLine(Json.Serialize(new Dictionary<string, object> { { "path", "" }, { "solid", r + "," + g + "," + b }, { "mtime", "0" }, { "live", live } }));
                return;
            }
            if (string.IsNullOrEmpty(p) || !File.Exists(p))
            {
                string t = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), @"Microsoft\Windows\Themes\TranscodedWallpaper");
                if (File.Exists(t)) p = t;
            }
            long mtime = 0;
            try { if (File.Exists(p)) mtime = File.GetLastWriteTimeUtc(p).Ticks; } catch { }
            Console.WriteLine(Json.Serialize(new Dictionary<string, object> { { "path", p ?? "" }, { "mtime", mtime.ToString() }, { "live", live } }));
        }

        // 动态壁纸（Wallpaper Engine、Lively…）：它们把自己的窗口塞到桌面层（Progman / WorkerW 下面），
        // Windows 设置里的壁纸文件还是以前那张。认出来以后返回一个标识（程序 + 当前选的壁纸），没有就返回空。
        [DllImport("user32.dll", EntryPoint = "FindWindowExW", CharSet = CharSet.Unicode)] static extern IntPtr LwFindEx(IntPtr parent, IntPtr after, string cls, string title);
        [DllImport("user32.dll", EntryPoint = "GetWindow")] static extern IntPtr LwGetWindow(IntPtr h, uint cmd);
        [DllImport("user32.dll", EntryPoint = "IsWindowVisible")] static extern bool LwVisible(IntPtr h);
        [DllImport("user32.dll", EntryPoint = "GetWindowThreadProcessId")] static extern uint LwPid(IntPtr h, out uint pid);
        [DllImport("user32.dll", EntryPoint = "GetWindowRect")] static extern bool LwRect(IntPtr h, out RECT r);
        [DllImport("user32.dll", EntryPoint = "GetShellWindow")] static extern IntPtr LwShell();

        static string LiveWallpaperId()
        {
            try
            {
                IntPtr shell = LwShell();
                uint shellPid = 0;
                if (shell != IntPtr.Zero) LwPid(shell, out shellPid);
                var parents = new List<IntPtr>();
                if (shell != IntPtr.Zero) parents.Add(shell);
                IntPtr w = IntPtr.Zero;
                while ((w = LwFindEx(IntPtr.Zero, w, "WorkerW", null)) != IntPtr.Zero) parents.Add(w);
                // Windows 11 24H2 起：Progman 下面还套一层 WorkerW，动态壁纸窗口在那里面
                if (shell != IntPtr.Zero)
                {
                    IntPtr ww = IntPtr.Zero;
                    while ((ww = LwFindEx(shell, ww, "WorkerW", null)) != IntPtr.Zero) parents.Add(ww);
                }
                for (int pi = 0; pi < parents.Count; pi++)
                {
                    IntPtr par = parents[pi];
                    IntPtr c = LwGetWindow(par, 5 /* GW_CHILD */);
                    int guard = 0;
                    while (c != IntPtr.Zero && guard++ < 200)
                    {
                        uint pid;
                        LwPid(c, out pid);
                        RECT r;
                        if (pid != 0 && pid != shellPid && LwVisible(c) && LwRect(c, out r) && r.Right - r.Left >= 400 && r.Bottom - r.Top >= 300)
                        {
                            string exe = GetProcInfo(pid).Path ?? "";
                            return exe + "|" + WallpaperEngineSelection(exe);
                        }
                        c = LwGetWindow(c, 2 /* GW_HWNDNEXT */);
                    }
                }
            }
            catch { }
            return "";
        }

        // Wallpaper Engine：config.json 里记着每块屏选的是哪张壁纸（换壁纸时这串会变）
        static string WallpaperEngineSelection(string exe)
        {
            try
            {
                if (exe.Length == 0) return "";
                string cfg = Path.Combine(Path.GetDirectoryName(exe), "config.json");
                if (!File.Exists(cfg)) return "";
                string txt;
                using (var fs = new FileStream(cfg, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
                using (var sr = new StreamReader(fs)) txt = sr.ReadToEnd();
                int i = txt.IndexOf("\"selectedwallpapers\"", StringComparison.Ordinal);
                if (i < 0) return "";
                var sb = new StringBuilder();
                foreach (System.Text.RegularExpressions.Match m in System.Text.RegularExpressions.Regex.Matches(txt.Substring(i, Math.Min(4000, txt.Length - i)), "\"file\"\\s*:\\s*\"([^\"]+)\""))
                    sb.Append(m.Groups[1].Value).Append(';');
                return sb.ToString();
            }
            catch { return ""; }
        }

        [DllImport("powrprof.dll", SetLastError = true)]
        private static extern bool SetSuspendState(bool hibernate, bool forceCritical, bool disableWakeEvent);

        // ---------- 桌面图标：被菜单栏挡住的挪到下面空格子里（只动挡住的那几个） ----------
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr VirtualAllocEx(IntPtr hProcess, IntPtr addr, UIntPtr size, uint allocType, uint protect);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool VirtualFreeEx(IntPtr hProcess, IntPtr addr, UIntPtr size, uint freeType);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool ReadProcessMemory(IntPtr hProcess, IntPtr baseAddr, byte[] buffer, int size, out IntPtr read);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool WriteProcessMemory(IntPtr hProcess, IntPtr baseAddr, byte[] buffer, int size, out IntPtr written);

        // 被菜单栏挡住的桌面图标挪到同一列下面的空位。只看主屏范围内的图标（多屏时别的屏上的不动）。
        // 坐标：LVM_GETITEMPOSITION 给的是「视图坐标」，减去 LVM_GETORIGIN 才是列表控件里的坐标，再加控件左上角才是屏幕坐标
        static int DesktopClearTop(int topPx)
        {
            IntPtr defView = FindDesktopDefView();
            if (defView == IntPtr.Zero) return 0;
            IntPtr lv = FindWindowEx(defView, IntPtr.Zero, "SysListView32", "FolderView");
            if (lv == IntPtr.Zero) lv = FindWindowEx(defView, IntPtr.Zero, "SysListView32", null);
            if (lv == IntPtr.Zero) return 0;
            int count = (int)SendMessage(lv, 0x1004 /* LVM_GETITEMCOUNT */, IntPtr.Zero, IntPtr.Zero);
            if (count <= 0) return 0;
            RECT lvRect;
            GetWindowRect(lv, out lvRect);
            var pb = System.Windows.Forms.Screen.PrimaryScreen.Bounds;
            int bandScreen = pb.Top + topPx;

            uint pid;
            GetWindowThreadProcessId(lv, out pid);
            IntPtr hProc = OpenProcess(0x0008 | 0x0010 | 0x0020 /* VM_OPERATION|VM_READ|VM_WRITE */, false, pid);
            if (hProc == IntPtr.Zero) return 0;
            IntPtr remote = VirtualAllocEx(hProc, IntPtr.Zero, (UIntPtr)16, 0x1000 | 0x2000, 0x04);
            int moved = 0;
            try
            {
                if (remote == IntPtr.Zero) return 0;
                byte[] buf = new byte[8];
                IntPtr read;
                int ox = 0, oy = 0;
                if (SendMessage(lv, 0x1029 /* LVM_GETORIGIN */, IntPtr.Zero, remote) != IntPtr.Zero || true)
                {
                    if (ReadProcessMemory(hProc, remote, buf, 8, out read))
                    {
                        ox = BitConverter.ToInt32(buf, 0);
                        oy = BitConverter.ToInt32(buf, 4);
                    }
                }
                // 视图坐标 → 屏幕坐标：sx = vx - ox + lvRect.Left
                var sxs = new int[count];
                var sys = new int[count];
                var vxs = new int[count];
                var vys = new int[count];
                for (int i = 0; i < count; i++)
                {
                    SendMessage(lv, 0x1010 /* LVM_GETITEMPOSITION */, new IntPtr(i), remote);
                    ReadProcessMemory(hProc, remote, buf, 8, out read);
                    vxs[i] = BitConverter.ToInt32(buf, 0);
                    vys[i] = BitConverter.ToInt32(buf, 4);
                    sxs[i] = vxs[i] - ox + lvRect.Left;
                    sys[i] = vys[i] - oy + lvRect.Top;
                }
                int spacing = (int)SendMessage(lv, 0x1033 /* LVM_GETITEMSPACING */, IntPtr.Zero, IntPtr.Zero);
                int cellW = Math.Max(60, spacing & 0xFFFF);
                int cellH = Math.Max(60, (spacing >> 16) & 0xFFFF);
                for (int i = 0; i < count; i++)
                {
                    // 只管主屏上、图标顶边在菜单栏里的
                    if (sxs[i] < pb.Left - cellW / 2 || sxs[i] >= pb.Right) continue;
                    if (sys[i] < pb.Top - cellH / 2 || sys[i] >= bandScreen) continue;
                    // 「将图标与网格对齐」默认开着：只往下挪几十像素会被吸回第一行，所以至少往下挪一整格
                    int ny = Math.Max(bandScreen + 2, sys[i] + cellH);
                    bool placed = false;
                    while (ny + cellH < pb.Bottom)
                    {
                        bool busy = false;
                        for (int j = 0; j < count; j++)
                        {
                            if (j == i) continue;
                            if (Math.Abs(sxs[j] - sxs[i]) < cellW / 2 && Math.Abs(sys[j] - ny) < cellH * 3 / 4) { busy = true; break; }
                        }
                        if (!busy) { placed = true; break; }
                        ny += cellH;
                    }
                    if (!placed) continue;
                    int nvy = ny - lvRect.Top + oy;
                    SendMessage(lv, 0x100F /* LVM_SETITEMPOSITION */, new IntPtr(i), new IntPtr(((nvy & 0xFFFF) << 16) | (vxs[i] & 0xFFFF)));
                    sys[i] = ny;
                    moved++;
                }
            }
            finally
            {
                if (remote != IntPtr.Zero) VirtualFreeEx(hProc, remote, UIntPtr.Zero, 0x8000);
                CloseHandle(hProc);
            }
            return moved;
        }

        // ---------- 应用清单：开始菜单快捷方式（带目标路径、所在文件夹）+ 商店应用（shell:AppsFolder 里的 AUMID） ----------
        static void ListInstalledAppsV2()
        {
            var results = new List<Dictionary<string, object>>();
            var seenLnk = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            string[] roots = new[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), @"Microsoft\Windows\Start Menu\Programs"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), @"Microsoft\Windows\Start Menu\Programs")
            };
            dynamic wsh = null;
            try { wsh = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell")); } catch { }
            foreach (var root in roots)
            {
                if (!Directory.Exists(root)) continue;
                var files = new List<string>();
                CollectLnkFiles(root, files);
                foreach (var file in files)
                {
                    if (!seenLnk.Add(file)) continue;
                    string target = "", args = "";
                    if (wsh != null && file.EndsWith(".lnk", StringComparison.OrdinalIgnoreCase))
                    {
                        try
                        {
                            dynamic sc = wsh.CreateShortcut(file);
                            target = (string)sc.TargetPath ?? "";
                            args = (string)sc.Arguments ?? "";
                        }
                        catch { }
                    }
                    string rel = file.Substring(root.Length).TrimStart('\\');
                    string folder = Path.GetDirectoryName(rel) ?? "";
                    results.Add(new Dictionary<string, object>
                    {
                        { "name", Path.GetFileNameWithoutExtension(file) },
                        { "path", file },
                        { "target", target },
                        { "args", args },
                        { "folder", folder },
                        { "source", "startmenu" }
                    });
                }
            }
            // 商店应用（计算器、照片、设置、Spotify…）开始菜单里没有 .lnk
            try
            {
                dynamic shellApp = Activator.CreateInstance(Type.GetTypeFromProgID("Shell.Application"));
                dynamic apps = shellApp.NameSpace("shell:AppsFolder");
                if (apps != null)
                {
                    foreach (dynamic item in apps.Items())
                    {
                        string p = "", n = "";
                        try { p = (string)item.Path; n = (string)item.Name; } catch { continue; }
                        if (string.IsNullOrEmpty(p) || p.IndexOf('!') < 0) continue;
                        results.Add(new Dictionary<string, object>
                        {
                            { "name", n },
                            { "path", "shell:AppsFolder\\" + p },
                            { "target", "" },
                            { "args", "" },
                            { "folder", "" },
                            { "aumid", p },
                            { "source", "store" }
                        });
                    }
                }
            }
            catch { }
            AppendExtraApps(results); // .url 快捷方式、桌面快捷方式、Steam 库、已安装的应用（见 win32-bridge-appsextra.cs）
            // 程序的「产品名」：同一个软件的附带功能入口（腾讯电脑管家的「软件市场」）产品名和主程序一样，启动台据此收起来
            var prodCache = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            foreach (var r in results)
            {
                try
                {
                    string t = r.ContainsKey("target") ? (r["target"] as string) : null;
                    if (string.IsNullOrEmpty(t) || !t.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) continue;
                    string prod;
                    if (!prodCache.TryGetValue(t, out prod))
                    {
                        prod = "";
                        try { if (File.Exists(t)) prod = (FileVersionInfo.GetVersionInfo(t).ProductName ?? "").Trim(); } catch { }
                        prodCache[t] = prod;
                    }
                    if (prod.Length > 0) r["product"] = prod;
                }
                catch { }
            }
            Console.WriteLine(Json.Serialize(results));
        }

        // ---------- 进程信息：不枚举全部进程（Process.GetProcessById 每次都会），直接按 pid 查路径；结果缓存 20 秒 ----------
        class ProcInfo
        {
            public string Name = "";
            public string Path = "";
            public string AppName = "";
            public DateTime At;
        }
        static readonly Dictionary<uint, ProcInfo> procCache = new Dictionary<uint, ProcInfo>();
        static readonly Dictionary<string, string> appNameCache = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);

        static ProcInfo GetProcInfo(uint pid)
        {
            ProcInfo hit;
            lock (procCache)
            {
                if (procCache.TryGetValue(pid, out hit) && (DateTime.UtcNow - hit.At).TotalSeconds < 20) return hit;
            }
            var info = new ProcInfo { At = DateTime.UtcNow };
            IntPtr h = OpenProcess(0x1000 /* PROCESS_QUERY_LIMITED_INFORMATION */, false, pid);
            if (h != IntPtr.Zero)
            {
                try
                {
                    var sb = new StringBuilder(1024);
                    int size = sb.Capacity;
                    if (QueryFullProcessImageName(h, 0, sb, ref size)) info.Path = sb.ToString();
                }
                finally { CloseHandle(h); }
            }
            if (info.Path.Length > 0) info.Name = System.IO.Path.GetFileNameWithoutExtension(info.Path);
            else
            {
                try { using (var p = Process.GetProcessById((int)pid)) info.Name = p.ProcessName; } catch { }
            }
            info.AppName = GetAppDisplayName(info.Path, info.Name);
            lock (procCache)
            {
                if (procCache.Count > 400) procCache.Clear();
                procCache[pid] = info;
            }
            return info;
        }

        // 菜单栏 / Dock 上显示的应用名：用 exe 的「文件说明」（Microsoft Edge、微信），没有就用进程名
        static string GetAppDisplayName(string exePath, string procName)
        {
            if (string.Equals(procName, "explorer", StringComparison.OrdinalIgnoreCase)) return "访达";
            if (string.IsNullOrEmpty(exePath)) return procName;
            string cached;
            lock (appNameCache) { if (appNameCache.TryGetValue(exePath, out cached)) return cached; }
            string name = procName;
            // 打包安装的程序（WindowsApps 里）：用安装包里写的名字（ChatGPT 的 exe 说明写的是 Codex）
            string[] pkg = null;
            try { pkg = PackagedExeInfo(exePath); } catch { }
            if (pkg != null && pkg[1].Length > 0 && pkg[1].Length <= 32)
            {
                lock (appNameCache) { appNameCache[exePath] = pkg[1]; }
                return pkg[1];
            }
            try
            {
                var vi = FileVersionInfo.GetVersionInfo(exePath);
                string d = (vi.FileDescription ?? "").Trim();
                string p = (vi.ProductName ?? "").Trim();
                if (d.Length > 0 && d.Length <= 32 && !d.ToLowerInvariant().EndsWith(".exe")) name = d;
                else if (p.Length > 0 && p.Length <= 32) name = p;
            }
            catch { }
            lock (appNameCache) { appNameCache[exePath] = name; }
            return name;
        }

        // UWP 应用（计算器、设置、照片…）的顶层窗口属于 ApplicationFrameHost，真正的应用在子窗口 Windows.UI.Core.CoreWindow 里
        static uint ResolveAppPid(IntPtr hWnd, uint pid, ref ProcInfo info)
        {
            if (!string.Equals(info.Name, "ApplicationFrameHost", StringComparison.OrdinalIgnoreCase)) return pid;
            uint found = 0;
            EnumChildWindows(hWnd, (child, lp) =>
            {
                uint cpid;
                GetWindowThreadProcessId(child, out cpid);
                if (cpid != 0 && cpid != pid) { found = cpid; return false; }
                return true;
            }, IntPtr.Zero);
            if (found == 0)
            {
                // 最小化 / 挂起的商店应用：外框里没有 CoreWindow，按 AppUserModelID 找（win32-bridge-uwpframe.cs）
                uint upid; ProcInfo uinfo;
                if (ResolveUwpFrameByAumid(hWnd, out upid, out uinfo)) { info = uinfo; return upid != 0 ? upid : pid; }
                return pid;
            }
            info = GetProcInfo(found);
            RememberUwpFrame(hWnd, info);
            return found;
        }

        // UWP 应用的彩色图标：从 AppxManifest.xml 找 Square44x44Logo，取最大的 targetsize 版本
        static string GetUwpIconPath(string exePath, string procName)
        {
            try
            {
                string dir = System.IO.Path.GetDirectoryName(exePath);
                string manifest = System.IO.Path.Combine(dir ?? "", "AppxManifest.xml");
                if (!File.Exists(manifest)) return "";
                string safeName = string.Join("_", procName.Split(System.IO.Path.GetInvalidFileNameChars()));
                string outFile = System.IO.Path.Combine(IconCacheDir, "uwp-" + safeName + ".png");
                if (File.Exists(outFile)) return outFile;
                string xml = File.ReadAllText(manifest);
                var m = System.Text.RegularExpressions.Regex.Match(xml, "Square44x44Logo=\"([^\"]+)\"");
                if (!m.Success) m = System.Text.RegularExpressions.Regex.Match(xml, "<Logo>([^<]+)</Logo>");
                if (!m.Success) return "";
                string rel = m.Groups[1].Value.Replace('/', '\\');
                string logoDir = System.IO.Path.Combine(dir, System.IO.Path.GetDirectoryName(rel) ?? "");
                string baseName = System.IO.Path.GetFileNameWithoutExtension(rel);
                if (!Directory.Exists(logoDir)) return "";
                string best = "";
                int bestScore = -1;
                foreach (var file in Directory.GetFiles(logoDir, baseName + "*.png"))
                {
                    string fn = System.IO.Path.GetFileName(file).ToLowerInvariant();
                    int score = 0;
                    var t = System.Text.RegularExpressions.Regex.Match(fn, "targetsize-(\\d+)");
                    var sc = System.Text.RegularExpressions.Regex.Match(fn, "scale-(\\d+)");
                    if (t.Success) score = Math.Min(int.Parse(t.Groups[1].Value), 256) * 10;
                    else if (sc.Success) score = int.Parse(sc.Groups[1].Value) * 44 / 100 * 10;
                    if (fn.Contains("altform-unplated")) score += 5; // 不带底板的版本，和 Dock 上别的图标一致
                    if (fn.Contains("contrast-")) score -= 10000;
                    if (fn.Contains("altform-lightunplated")) score -= 3;
                    if (score > bestScore) { bestScore = score; best = file; }
                }
                if (best.Length == 0) return "";
                Directory.CreateDirectory(IconCacheDir);
                File.Copy(best, outFile, true);
                return outFile;
            }
            catch { return ""; }
        }

        static string GetWindowTitleText(IntPtr h)
        {
            int len = GetWindowTextLength(h);
            if (len <= 0) return "";
            var sb = new StringBuilder(len + 1);
            GetWindowText(h, sb, sb.Capacity);
            return sb.ToString();
        }

        static void ListWindows(int excludePid)
        {
            IntPtr fg = GetForegroundWindow();
            var list = new List<Dictionary<string, object>>();

            EnumWindows((hWnd, lParam) =>
            {
                if (!IsWindowVisible(hWnd)) return true;
                int len = GetWindowTextLength(hWnd);
                if (len == 0) return true;

                int exStyle = GetWindowLong(hWnd, GWL_EXSTYLE);
                if ((exStyle & WS_EX_TOOLWINDOW) != 0) return true;
                if (GetWindow(hWnd, GW_OWNER) != IntPtr.Zero && (exStyle & WS_EX_APPWINDOW) == 0 && !OwnedButMain(hWnd)) return true;

                int cloaked = 0;
                DwmGetWindowAttribute(hWnd, DWMWA_CLOAKED, out cloaked, Marshal.SizeOf(typeof(int)));
                if (cloaked != 0) return true;

                uint pid;
                GetWindowThreadProcessId(hWnd, out pid);
                if (excludePid > 0 && pid == (uint)excludePid) return true;

                var sb = new StringBuilder(len + 1);
                GetWindowText(hWnd, sb, sb.Capacity);
                string title = sb.ToString();
                if (string.IsNullOrWhiteSpace(title)) return true;

                ProcInfo info = GetProcInfo(pid);
                if (info.Name.Length == 0) return true;
                if (info.Name.Equals("TextInputHost", StringComparison.OrdinalIgnoreCase)) return true;
                if (title == "Program Manager" || title == "Windows Input Experience") return true;
                bool isUwp = info.Name.Equals("ApplicationFrameHost", StringComparison.OrdinalIgnoreCase);
                pid = ResolveAppPid(hWnd, pid, ref info);
                string procName = info.Name;
                string exePath = info.Path;
                string appName = isUwp ? title : info.AppName;

                string iconPath = isUwp ? GetUwpIconPath(exePath, procName) : "";
                if (iconPath.Length == 0) iconPath = GetCachedIconPath(exePath, procName);
                string clsName = GetWindowClassName(hWnd);
                bool minimized = IsIconic(hWnd);
                // 「未响应」的程序截图会卡住整个列表，跳过，用上次的缩略图
                string thumbPath;
                if (IsHungAppWindow(hWnd))
                {
                    string cached = Path.Combine(ThumbCacheDir, "win-" + hWnd.ToInt64().ToString() + ".jpg");
                    thumbPath = File.Exists(cached) ? cached : "";
                }
                else thumbPath = CaptureWindowThumb(hWnd, minimized);
                list.Add(new Dictionary<string, object>
                {
                    { "hwnd", hWnd.ToInt64().ToString() },
                    { "pid", pid },
                    { "title", title },
                    { "processName", procName },
                    { "appName", appName },
                    { "isUwp", isUwp },
                    { "isHung", IsHungAppWindow(hWnd) },
                    { "className", clsName },
                    { "exePath", exePath },
                    { "isMinimized", minimized },
                    { "isMaximized", IsZoomed(hWnd) },
                    { "isForeground", hWnd == fg },
                    { "iconPath", iconPath },
                    { "iconDataUrl", "" },
                    { "thumbPath", thumbPath }
                });
                return true;
            }, IntPtr.Zero);

            Console.WriteLine(Json.Serialize(list));
        }

        static string FileToDataUrl(string filePath)
        {
            if (string.IsNullOrEmpty(filePath) || !File.Exists(filePath)) return "";
            try
            {
                byte[] bytes = File.ReadAllBytes(filePath);
                return "data:image/png;base64," + Convert.ToBase64String(bytes);
            }
            catch { return ""; }
        }

        // ---------- 大图标：系统图标列表的 256px（SHIL_JUMBO），程序没带大图标时退回 48px；Dock 放大后也清晰 ----------
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        struct SHFILEINFOW
        {
            public IntPtr hIcon;
            public int iIcon;
            public uint dwAttributes;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string szDisplayName;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 80)] public string szTypeName;
        }
        [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
        private static extern IntPtr SHGetFileInfo(string path, uint attrs, ref SHFILEINFOW info, uint size, uint flags);
        [DllImport("shell32.dll", EntryPoint = "#727")]
        private static extern int SHGetImageList(int iImageList, ref Guid riid, out IImageList ppv);
        [DllImport("user32.dll")]
        private static extern bool DestroyIcon(IntPtr hIcon);

        [ComImport, Guid("46EB5926-582E-4017-9FDF-E8998DAA0950"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IImageList
        {
            [PreserveSig] int Add(IntPtr hbmImage, IntPtr hbmMask, ref int pi);
            [PreserveSig] int ReplaceIcon(int i, IntPtr hicon, ref int pi);
            [PreserveSig] int SetOverlayImage(int iImage, int iOverlay);
            [PreserveSig] int Replace(int i, IntPtr hbmImage, IntPtr hbmMask);
            [PreserveSig] int AddMasked(IntPtr hbmImage, int crMask, ref int pi);
            [PreserveSig] int Draw(IntPtr pimldp);
            [PreserveSig] int Remove(int i);
            [PreserveSig] int GetIcon(int i, int flags, ref IntPtr picon);
        }


        [StructLayout(LayoutKind.Sequential)]
        struct ICONINFO { public bool fIcon; public int xHotspot; public int yHotspot; public IntPtr hbmMask; public IntPtr hbmColor; }
        [StructLayout(LayoutKind.Sequential)]
        struct BITMAPINFOHEADER
        {
            public int biSize; public int biWidth; public int biHeight; public short biPlanes; public short biBitCount;
            public int biCompression; public int biSizeImage; public int biXPelsPerMeter; public int biYPelsPerMeter; public int biClrUsed; public int biClrImportant;
        }
        [StructLayout(LayoutKind.Sequential)]
        struct BITMAPSIMPLE { public int bmType; public int bmWidth; public int bmHeight; public int bmWidthBytes; public short bmPlanes; public short bmBitsPixel; public IntPtr bmBits; }
        [DllImport("user32.dll")] private static extern bool GetIconInfo(IntPtr hIcon, out ICONINFO info);
        [DllImport("gdi32.dll")] private static extern int GetObject(IntPtr h, int size, out BITMAPSIMPLE bmp);
        [DllImport("gdi32.dll")] private static extern int GetDIBits(IntPtr hdc, IntPtr hbm, uint start, uint lines, byte[] bits, ref BITMAPINFOHEADER bmi, uint usage);
        [DllImport("gdi32.dll")] private static extern bool DeleteObject(IntPtr h);
        [DllImport("user32.dll")] private static extern IntPtr GetDC(IntPtr hWnd);
        [DllImport("user32.dll")] private static extern int ReleaseDC(IntPtr hWnd, IntPtr hdc);

        // HICON → 带透明通道的 Bitmap（Icon.ToBitmap 在部分系统上会丢透明，背景变黑）
        static Bitmap IconToArgbBitmap(IntPtr hIcon)
        {
            ICONINFO ii;
            if (!GetIconInfo(hIcon, out ii)) return null;
            try
            {
                if (ii.hbmColor == IntPtr.Zero) return Icon.FromHandle(hIcon).ToBitmap();
                BITMAPSIMPLE bm;
                GetObject(ii.hbmColor, Marshal.SizeOf(typeof(BITMAPSIMPLE)), out bm);
                int w = bm.bmWidth, h = bm.bmHeight;
                if (w <= 0 || h <= 0) return null;
                var bmi = new BITMAPINFOHEADER { biSize = Marshal.SizeOf(typeof(BITMAPINFOHEADER)), biWidth = w, biHeight = -h, biPlanes = 1, biBitCount = 32 };
                byte[] px = new byte[w * h * 4];
                IntPtr dc = GetDC(IntPtr.Zero);
                try { GetDIBits(dc, ii.hbmColor, 0, (uint)h, px, ref bmi, 0); }
                finally { ReleaseDC(IntPtr.Zero, dc); }
                bool hasAlpha = false;
                for (int i = 3; i < px.Length; i += 4) if (px[i] != 0) { hasAlpha = true; break; }
                if (!hasAlpha) return Icon.FromHandle(hIcon).ToBitmap(); // 老式无透明通道图标，用遮罩
                var bmp = new Bitmap(w, h, PixelFormat.Format32bppArgb);
                var data = bmp.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.WriteOnly, PixelFormat.Format32bppArgb);
                for (int y = 0; y < h; y++) Marshal.Copy(px, y * w * 4, new IntPtr(data.Scan0.ToInt64() + y * data.Stride), w * 4);
                bmp.UnlockBits(data);
                return bmp;
            }
            finally
            {
                if (ii.hbmColor != IntPtr.Zero) DeleteObject(ii.hbmColor);
                if (ii.hbmMask != IntPtr.Zero) DeleteObject(ii.hbmMask);
            }
        }

        [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
        private static extern int SHParseDisplayName(string name, IntPtr bindCtx, out IntPtr pidl, uint sfgaoIn, out uint sfgaoOut);
        [DllImport("shell32.dll", EntryPoint = "SHGetFileInfoW")]
        private static extern IntPtr SHGetFileInfoPidl(IntPtr pidl, uint attrs, ref SHFILEINFOW info, uint size, uint flags);
        [DllImport("ole32.dll")]
        private static extern void CoTaskMemFree(IntPtr p);

        static Bitmap GetSystemIcon(string path, int listId)
        {
            var info = new SHFILEINFOW();
            // SHGFI_SYSICONINDEX = 0x4000；shell: 开头（商店应用）先解析成 PIDL，再加 SHGFI_PIDL = 0x8
            if (path.StartsWith("shell:", StringComparison.OrdinalIgnoreCase))
            {
                IntPtr pidl; uint outAttr;
                if (SHParseDisplayName(path, IntPtr.Zero, out pidl, 0, out outAttr) != 0 || pidl == IntPtr.Zero) return null;
                try
                {
                    if (SHGetFileInfoPidl(pidl, 0, ref info, (uint)Marshal.SizeOf(typeof(SHFILEINFOW)), 0x4000 | 0x8) == IntPtr.Zero) return null;
                }
                finally { CoTaskMemFree(pidl); }
            }
            else if (SHGetFileInfo(path, 0, ref info, (uint)Marshal.SizeOf(typeof(SHFILEINFOW)), 0x4000) == IntPtr.Zero) return null;
            Guid iid = new Guid("46EB5926-582E-4017-9FDF-E8998DAA0950");
            IImageList list;
            if (SHGetImageList(listId, ref iid, out list) != 0 || list == null) return null;
            IntPtr hIcon = IntPtr.Zero;
            try
            {
                if (list.GetIcon(info.iIcon, 1 /* ILD_TRANSPARENT */, ref hIcon) != 0 || hIcon == IntPtr.Zero) return null;
                return IconToArgbBitmap(hIcon);
            }
            finally
            {
                if (hIcon != IntPtr.Zero) DestroyIcon(hIcon);
                Marshal.ReleaseComObject(list);
            }
        }

        // 不透明像素的范围（判断 256 的图里是不是只有左上角一个小图标）
        static Rectangle OpaqueBounds(Bitmap bmp)
        {
            int minX = bmp.Width, minY = bmp.Height, maxX = -1, maxY = -1;
            var data = bmp.LockBits(new Rectangle(0, 0, bmp.Width, bmp.Height), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
            try
            {
                byte[] px = new byte[data.Stride * bmp.Height];
                Marshal.Copy(data.Scan0, px, 0, px.Length);
                for (int y = 0; y < bmp.Height; y++)
                    for (int x = 0; x < bmp.Width; x++)
                        if (px[y * data.Stride + x * 4 + 3] > 16)
                        {
                            if (x < minX) minX = x;
                            if (y < minY) minY = y;
                            if (x > maxX) maxX = x;
                            if (y > maxY) maxY = y;
                        }
            }
            finally { bmp.UnlockBits(data); }
            return maxX < 0 ? Rectangle.Empty : Rectangle.FromLTRB(minX, minY, maxX + 1, maxY + 1);
        }

        // ---------- 老程序（老游戏）只带 32 / 48 像素的小图标：做成 macOS 样式的 256 图标 ----------
        // 本身是一整块方图（大多数游戏图标）：放大填满圆角方块；形状不规则的：垫在浅色圆角方块上、放大到 62%。
        // 每个图标文件本进程只看一次；做好的就是 256 的大图，下次看到不再是小图，不会重复处理
        static readonly HashSet<string> macIconSeen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        static void EnsureMacIcon(string file)
        {
            lock (macIconSeen) { if (!macIconSeen.Add(file)) return; }
            try
            {
                Bitmap adapted = null;
                using (var fs = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
                using (var raw = new Bitmap(fs))
                using (var src = new Bitmap(raw.Width, raw.Height, PixelFormat.Format32bppArgb))
                {
                    using (var g = Graphics.FromImage(src)) g.DrawImage(raw, 0, 0, raw.Width, raw.Height);
                    var r = OpaqueBounds(src);
                    if (!r.IsEmpty && r.Width <= 64 && r.Height <= 64 && r.Width >= 12 && r.Height >= 12) adapted = MakeMacIcon(src, r);
                }
                if (adapted == null) return;
                string tmp = file + ".tmp";
                using (adapted) adapted.Save(tmp, ImageFormat.Png);
                File.Copy(tmp, file, true);
                File.Delete(tmp);
            }
            catch { }
        }

        static GraphicsPath RoundRectPath(RectangleF rc, float rad)
        {
            var gp = new GraphicsPath();
            float d = rad * 2;
            gp.AddArc(rc.X, rc.Y, d, d, 180, 90);
            gp.AddArc(rc.Right - d, rc.Y, d, d, 270, 90);
            gp.AddArc(rc.Right - d, rc.Bottom - d, d, d, 0, 90);
            gp.AddArc(rc.X, rc.Bottom - d, d, d, 90, 90);
            gp.CloseFigure();
            return gp;
        }

        static Bitmap MakeMacIcon(Bitmap src, Rectangle r)
        {
            // 不透明像素占外框的比例：九成左右就是一整块方图
            int solid = 0;
            for (int y = r.Top; y < r.Bottom; y++)
                for (int x = r.Left; x < r.Right; x++)
                    if (src.GetPixel(x, y).A > 200) solid++;
            double fill = solid / (double)(r.Width * r.Height);
            double aspect = r.Width / (double)r.Height;
            bool fullBleed = fill >= 0.86 && aspect > 0.8 && aspect < 1.25;

            const int N = 256;
            // macOS 图标格：圆角方块占画布 824/1024，圆角约为边长的 22.5%
            float body = N * 824f / 1024f, inset = (N - body) / 2f, rad = body * 0.225f;
            var rc = new RectangleF(inset, inset - 2, body, body);
            var outBmp = new Bitmap(N, N, PixelFormat.Format32bppArgb);
            using (var g = Graphics.FromImage(outBmp))
            {
                g.SmoothingMode = SmoothingMode.AntiAlias;
                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                g.CompositingQuality = CompositingQuality.HighQuality;
                // 柔和的投影（叠几层越来越大的淡色圆角方块）
                for (int i = 6; i >= 1; i--)
                {
                    var sr = new RectangleF(rc.X - i * 0.5f, rc.Y + 2 + i * 0.4f, rc.Width + i * 1f, rc.Height + i * 1f);
                    using (var sp = RoundRectPath(sr, rad + i * 0.5f))
                    using (var sb = new SolidBrush(Color.FromArgb(5, 0, 0, 0))) g.FillPath(sb, sp);
                }
                using (var path = RoundRectPath(rc, rad))
                {
                    if (fullBleed)
                    {
                        g.SetClip(path);
                        // 原图边上常有一圈半透明的边：往外多放一点，让边缘落在圆角外面；平滑放大（不放大像素块）
                        float grow = body * 0.04f;
                        using (var ia = new ImageAttributes())
                        {
                            ia.SetWrapMode(WrapMode.TileFlipXY); // 边缘不混进透明
                            var dst = new RectangleF(rc.X - grow, rc.Y - grow, rc.Width + grow * 2, rc.Height + grow * 2);
                            g.DrawImage(src, new[] { new PointF(dst.Left, dst.Top), new PointF(dst.Right, dst.Top), new PointF(dst.Left, dst.Bottom) }, r, GraphicsUnit.Pixel, ia);
                        }
                        g.ResetClip();
                    }
                    else
                    {
                        using (var bg = new LinearGradientBrush(rc, Color.FromArgb(255, 255, 255, 255), Color.FromArgb(255, 236, 236, 240), LinearGradientMode.Vertical))
                            g.FillPath(bg, path);
                        float side = body * 0.6f;
                        float sc = side / Math.Max(r.Width, r.Height);
                        float w = r.Width * sc, h = r.Height * sc;
                        using (var ia = new ImageAttributes())
                        {
                            ia.SetWrapMode(WrapMode.TileFlipXY);
                            float x0 = rc.X + (body - w) / 2f, y0 = rc.Y + (body - h) / 2f;
                            g.DrawImage(src, new[] { new PointF(x0, y0), new PointF(x0 + w, y0), new PointF(x0, y0 + h) }, r, GraphicsUnit.Pixel, ia);
                        }
                    }
                    using (var pen = new Pen(Color.FromArgb(28, 0, 0, 0), 1f)) g.DrawPath(pen, path);
                }
            }
            return outBmp;
        }

        static string ResolveAppsFolderShortcut(string path)
        {
            if (string.IsNullOrEmpty(path) || !path.EndsWith(".lnk", StringComparison.OrdinalIgnoreCase) || !File.Exists(path)) return path;
            try
            {
                dynamic wsh = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
                dynamic sc = wsh.CreateShortcut(path);
                string target = (string)sc.TargetPath ?? "";
                string a = ((string)sc.Arguments ?? "").Trim().Trim('"');
                if (Path.GetFileName(target).Equals("explorer.exe", StringComparison.OrdinalIgnoreCase) &&
                    a.StartsWith("shell:AppsFolder\\", StringComparison.OrdinalIgnoreCase) && a.IndexOf(' ') < 0)
                    return a;
            }
            catch { }
            return path;
        }

        static string GetCachedIconPath(string exePath, string procName)
        {
            bool isShell = exePath != null && exePath.StartsWith("shell:", StringComparison.OrdinalIgnoreCase);
            if (string.IsNullOrEmpty(exePath) || (!isShell && !File.Exists(exePath))) return "";
            try
            {
                string safeName = string.Join("_", procName.Split(Path.GetInvalidFileNameChars()));
                // 商店应用换了取法，用新文件名，旧缓存里的黄色文件夹图标不再用
                string[] pkg = isShell ? null : PackagedExeInfo(exePath);
                bool fromPkg = pkg != null && pkg[0].Length > 0;
                // 打包安装的程序（WindowsApps 里）换了取法，用新文件名，旧缓存里错拿的资源管理器图标不再用
                // 文件名里带上程序文件的修改时间：软件更新换了图标，名字就变了，重新取一次；
                // 路径变了，程序坞页面、固定应用存的图也都跟着换（同一路径浏览器会一直用缓存的旧图）。旧文件由 7 天清理删掉
                string stamp = "";
                if (!isShell)
                {
                    try { stamp = "-" + (File.GetLastWriteTimeUtc(exePath).Ticks / TimeSpan.TicksPerSecond).ToString("x"); } catch { stamp = ""; }
                }
                string outFile = Path.Combine(IconCacheDir, safeName + stamp + (isShell ? "-v3.png" : fromPkg ? "-pkg2.png" : "-xl.png"));
                if (File.Exists(outFile)) { if (!isShell && !fromPkg) EnsureMacIcon(outFile); return outFile; }
                Bitmap best = null;
                try
                {
                    if (fromPkg)
                    {
                        try { using (var src = new Bitmap(pkg[0])) best = new Bitmap(src); } catch { best = null; }
                    }
                    // 商店应用：先直接拿安装包里的 Logo 文件（最可靠），再试资源管理器画的图标
                    if (isShell)
                    {
                        string logo = GetPackagedAppLogo(exePath.Substring(exePath.LastIndexOf('\\') + 1));
                        if (logo.Length > 0)
                        {
                            try { using (var src = new Bitmap(logo)) best = new Bitmap(src); } catch { best = null; }
                        }
                    }
                    if (isShell && best == null) best = GetShellItemImage(exePath, 256);
                    bool gotPkg = best != null && fromPkg;
                    if (best == null) best = GetSystemIcon(exePath, 4 /* SHIL_JUMBO 256 */);
                    if (best != null && !gotPkg)
                    {
                        var r = OpaqueBounds(best);
                        if (r.Width <= 64 && r.Height <= 64) { best.Dispose(); best = null; } // 程序只带小图标
                    }
                    if (best == null) best = GetSystemIcon(exePath, 2 /* SHIL_EXTRALARGE 48 */);
                }
                catch { best = null; }
                if (best == null && !isShell)
                {
                    using (Icon ico = Icon.ExtractAssociatedIcon(exePath))
                    {
                        if (ico != null) best = ico.ToBitmap();
                    }
                }
                if (best != null)
                {
                    using (best) best.Save(outFile, ImageFormat.Png);
                    if (!isShell && !fromPkg) EnsureMacIcon(outFile);
                }
                return File.Exists(outFile) ? outFile : "";
            }
            catch { return ""; }
        }

        static void FocusWindow(IntPtr hWnd)
        {
            WinFix.ForceForeground(hWnd);
        }

        static string GetFriendlyAppName(string procName, string exePath)
        {
            var map = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
            {
                { "Weixin", "微信" },
                { "WeChat", "微信" },
                { "clash-verge", "Clash Verge" },
                { "Clash for Windows", "Clash" },
                { "v2rayN", "v2rayN" },
                { "QQ", "QQ" },
                { "Feishu", "飞书" },
                { "DingTalk", "钉钉" },
                { "Snipaste", "Snipaste" },
                { "PixPin", "PixPin" },
                { "cloudmusic", "网易云音乐" },
                { "QQMusic", "QQ音乐" },
                { "Spotify", "Spotify" },
                { "steam", "Steam" },
                { "obs64", "OBS Studio" },
                { "Everything", "Everything" },
                { "OneDrive", "OneDrive" },
                { "utools", "uTools" },
                { "PowerToys", "PowerToys" }
            };
            if (map.ContainsKey(procName)) return map[procName];
            // 打包安装的程序：用安装包里写的名字（ChatGPT 的 exe 说明写的是 Codex）
            try
            {
                string[] pkg = PackagedExeInfo(exePath);
                if (pkg != null && pkg[1].Length > 0 && pkg[1].Length <= 28) return pkg[1];
            }
            catch { }
            try
            {
                if (!string.IsNullOrEmpty(exePath) && File.Exists(exePath))
                {
                    var vi = FileVersionInfo.GetVersionInfo(exePath);
                    if (!string.IsNullOrWhiteSpace(vi.FileDescription) && vi.FileDescription.Length <= 28)
                        return vi.FileDescription.Trim();
                }
            }
            catch { }
            return procName;
        }

        static void ListTrayApps(int excludePid)
        {
            // Collect any existing top-level window handle per PID (including hidden tray-minimized windows)
            var pidToHwnd = new Dictionary<uint, IntPtr>();
            var pidHasVisible = new HashSet<uint>();
            EnumWindows((hWnd, lParam) =>
            {
                uint pid;
                GetWindowThreadProcessId(hWnd, out pid);
                if (pid == 0 || (excludePid > 0 && pid == (uint)excludePid)) return true;
                int len = GetWindowTextLength(hWnd);
                if (len > 0)
                {
                    if (IsWindowVisible(hWnd))
                    {
                        pidHasVisible.Add(pid);
                        pidToHwnd[pid] = hWnd;
                    }
                    else if (!pidToHwnd.ContainsKey(pid) && WinFix.IsMainLike(hWnd, false))
                    {
                        // 只记「像主窗口」的隐藏窗口：Edge/Chrome 关掉窗口后后台常驻的进程只有内部窗口，不能当成「在运行、点一下就出来」的软件
                        pidToHwnd[pid] = hWnd;
                    }
                }
                return true;
            }, IntPtr.Zero);

            var knownTrayNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
            {
                "Weixin", "WeChat", "clash-verge", "Clash", "v2rayN", "mihomo", "QQ", "TIM",
                "Feishu", "Lark", "DingTalk", "Snipaste", "PixPin", "ShareX", "steam", "Discord",
                "Telegram", "obs64", "Everything", "OneDrive", "cloudmusic", "QQMusic", "Spotify",
                "utools", "PowerToys", "Listary", "Ditto", "Flameshot", "Raycast", "SunloginClient",
                "ToDesk", "BaiduNetdisk", "AliyunDrive"
            };

            string winDir = Environment.GetFolderPath(Environment.SpecialFolder.Windows).ToLowerInvariant();
            var results = new List<Dictionary<string, object>>();
            var seenNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            foreach (var p in Process.GetProcesses())
            {
                try
                {
                    if (excludePid > 0 && p.Id == excludePid) continue;
                    string pname = p.ProcessName;
                    string plower = pname.ToLowerInvariant();
                    if (plower == "electron" || plower == "win32-bridge" || plower == "explorer" ||
                        plower.Contains("service") || plower.Contains("helper") || plower.Contains("updater") ||
                        plower.Contains("crash") || plower.Contains("watcher") || plower == "wechatappex" ||
                        plower == "conhost" || plower == "svchost" || plower == "runtimebroker")
                        continue;

                    string exePath = "";
                    try { exePath = p.MainModule.FileName; } catch { continue; }
                    if (string.IsNullOrEmpty(exePath)) continue;
                    if (exePath.ToLowerInvariant().StartsWith(winDir)) continue;

                    uint upid = (uint)p.Id;
                    bool isKnown = knownTrayNames.Contains(pname);
                    bool hasHiddenWin = pidToHwnd.ContainsKey(upid) && !pidHasVisible.Contains(upid);
                    if (!isKnown && !hasHiddenWin) continue;

                    if (!seenNames.Add(pname)) continue;

                    IntPtr hwnd = pidToHwnd.ContainsKey(upid) ? pidToHwnd[upid] : IntPtr.Zero;
                    string iconPath = GetCachedIconPath(exePath, pname);
                    results.Add(new Dictionary<string, object>
                    {
                        { "pid", p.Id },
                        { "processName", pname },
                        { "name", GetFriendlyAppName(pname, exePath) },
                        { "exePath", exePath },
                        { "hwnd", hwnd.ToInt64().ToString() },
                        { "iconPath", iconPath },
                        { "iconDataUrl", FileToDataUrl(iconPath) },
                        { "isKnown", isKnown }
                    });
                }
                catch { }
            }

            // Sort known tray apps (WeChat, Clash, etc.) first
            results.Sort((a, b) =>
            {
                int ka = (bool)a["isKnown"] ? 0 : 1;
                int kb = (bool)b["isKnown"] ? 0 : 1;
                if (ka != kb) return ka - kb;
                return string.Compare((string)a["name"], (string)b["name"], StringComparison.OrdinalIgnoreCase);
            });

            Console.WriteLine(Json.Serialize(results));
        }

        // 有「主人」窗口、但主人是隐藏的（新版抖音的主窗口挂在 douyin_widget 的隐藏窗口下面；Delphi 程序的主窗口挂在隐藏的 TApplication 下）：
        // 这其实就是应用的主窗口（Alt+Tab 里也有它），不是对话框。要求带最小化 / 最大化按钮，免得把隐藏主人下面的小弹窗也算进来。
        static bool OwnedButMain(IntPtr h)
        {
            IntPtr o = GetWindow(h, GW_OWNER);
            if (o == IntPtr.Zero || IsWindowVisible(o)) return false;
            int st = GetWindowLong(h, -16 /* GWL_STYLE */);
            return (st & 0x00030000 /* WS_MINIMIZEBOX | WS_MAXIMIZEBOX */) != 0;
        }

        static IntPtr FindBestMainWindowForPid(int targetPid)
        {
            if (targetPid <= 0) return IntPtr.Zero;
            IntPtr best = IntPtr.Zero;
            long bestScore = -1;

            EnumWindows((hWnd, lParam) =>
            {
                uint pid;
                GetWindowThreadProcessId(hWnd, out pid);
                if (pid != (uint)targetPid) return true;

                string cls = GetWindowClassName(hWnd);
                if (cls == "IME" || cls == "MSCTFIME UI" || cls == "Default IME" ||
                    cls.IndexOf("OleMainThread", StringComparison.OrdinalIgnoreCase) >= 0 ||
                    cls.IndexOf("GDI+", StringComparison.OrdinalIgnoreCase) >= 0 ||
                    cls.IndexOf("Tooltip", StringComparison.OrdinalIgnoreCase) >= 0 ||
                    cls.IndexOf("Shadow", StringComparison.OrdinalIgnoreCase) >= 0)
                    return true;

                if (GetWindow(hWnd, GW_OWNER) != IntPtr.Zero && !OwnedButMain(hWnd)) return true;

                RECT r;
                long area = 0;
                if (GetWindowRect(hWnd, out r))
                {
                    long w = Math.Max(0, r.Right - r.Left);
                    long h = Math.Max(0, r.Bottom - r.Top);
                    area = w * h;
                }
                int titleLen = GetWindowTextLength(hWnd);
                if (area < 40000 && titleLen == 0) return true;

                long score = area + (titleLen > 0 ? 500000 : 0) + (IsWindowVisible(hWnd) ? 1000000 : 0);
                if (score > bestScore)
                {
                    bestScore = score;
                    best = hWnd;
                }
                return true;
            }, IntPtr.Zero);

            return best;
        }

        static bool TryInvokeTrayIconByUia(string appName, string procName)
        {
            try
            {
                var targets = new[]
                {
                    FindExplorerTrayWnd(),
                    FindWindow("NotifyIconOverflowWindow", null),
                    FindWindow("TopLevelWindowForOverflowXamlIsland", null)
                };
                foreach (var rootHwnd in targets)
                {
                    if (rootHwnd == IntPtr.Zero) continue;
                    var root = AutomationElement.FromHandle(rootHwnd);
                    if (root == null) continue;
                    var buttons = root.FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button));
                    foreach (AutomationElement btn in buttons)
                    {
                        string bn = btn.Current.Name ?? "";
                        if (string.IsNullOrEmpty(bn)) continue;
                        bool match = (!string.IsNullOrEmpty(appName) && bn.IndexOf(appName, StringComparison.OrdinalIgnoreCase) >= 0) ||
                                     (!string.IsNullOrEmpty(procName) && bn.IndexOf(procName, StringComparison.OrdinalIgnoreCase) >= 0);
                        if (match)
                        {
                            object patObj;
                            if (btn.TryGetCurrentPattern(InvokePattern.Pattern, out patObj))
                            {
                                ((InvokePattern)patObj).Invoke();
                                return true;
                            }
                        }
                    }
                }
            }
            catch { }
            return false;
        }

        static bool GetVisibleRect(IntPtr hWnd, out RECT vis, out RECT win)
        {
            vis = new RECT();
            if (!GetWindowRect(hWnd, out win)) return false;
            RECT ext;
            if (DwmGetWindowAttributeRect(hWnd, DWMWA_EXTENDED_FRAME_BOUNDS, out ext, Marshal.SizeOf(typeof(RECT))) == 0 &&
                ext.Right - ext.Left > 0 && ext.Bottom - ext.Top > 0)
                vis = ext;
            else
                vis = win;
            return true;
        }

        static void SaveJpeg(Bitmap bmp, string path, long quality)
        {
            ImageCodecInfo codec = null;
            foreach (var c in ImageCodecInfo.GetImageEncoders())
            {
                if (c.FormatID == ImageFormat.Jpeg.Guid) { codec = c; break; }
            }
            if (codec == null) { bmp.Save(path, ImageFormat.Jpeg); return; }
            using (var ep = new EncoderParameters(1))
            {
                ep.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, quality);
                bmp.Save(path, codec, ep);
            }
        }

        // 截取窗口看得见的部分（裁掉看不见的缩放边框），按原始分辨率（最宽 maxW）存成 JPEG，返回可见区域
        static bool CaptureVisibleToFile(IntPtr hWnd, string outPath, int maxW, out RECT vis)
        {
            Bitmap unused;
            return CaptureVisibleToFileCore(hWnd, outPath, maxW, false, out vis, out unused);
        }

        // 同时返回 32 位预乘 ARGB 内存位图，供原生 UpdateLayeredWindow 1ms 零跨进程瞬间盖住原窗
        static bool CaptureVisibleToFileWithBitmap(IntPtr hWnd, string outPath, int maxW, out RECT vis, out Bitmap coverBmp)
        {
            return CaptureVisibleToFileCore(hWnd, outPath, maxW, true, out vis, out coverBmp);
        }

        static bool CaptureVisibleToFileCore(IntPtr hWnd, string outPath, int maxW, bool wantCover, out RECT vis, out Bitmap coverBmp)
        {
            RECT win;
            vis = new RECT();
            coverBmp = null;
            if (hWnd == IntPtr.Zero || IsIconic(hWnd) || !GetVisibleRect(hWnd, out vis, out win)) return false;
            int ww = win.Right - win.Left, wh = win.Bottom - win.Top;
            int vw = vis.Right - vis.Left, vh = vis.Bottom - vis.Top;
            if (ww < 60 || wh < 60 || ww > 8000 || wh > 6000 || vw < 40 || vh < 40) return false;
            try
            {
                Directory.CreateDirectory(ThumbCacheDir);
                using (var full = new Bitmap(ww, wh, PixelFormat.Format32bppArgb))
                {
                    bool ok = false;
                    // 前台完全无遮挡且全在屏幕内的窗口（如抖音视频、微信 Qt6 硬件加速窗）：直接走 3ms DWM 屏幕直采 ScreenCopy，
                    // 彻底避免 PrintWindow(PW_RENDERFULLCONTENT) 触发 Qt6/硬件视频层瞬间闪烁或截出黑框
                    bool fastScreenTried = false;
                    bool usedScreenCopy = false;
                    try
                    {
                        var vs = System.Windows.Forms.SystemInformation.VirtualScreen;
                        bool inBounds = vis.Left >= vs.Left && vis.Top >= vs.Top && vis.Right <= vs.Right && vis.Bottom <= vs.Bottom;
                        if (inBounds && hWnd == GetForegroundWindow() && !IsIconic(hWnd) && WindowShowsAtStrict(hWnd, vis))
                        {
                            fastScreenTried = true;
                            using (var gFast = Graphics.FromImage(full))
                            {
                                if (ScreenCopy(gFast, win.Left, win.Top, ww, wh))
                                {
                                    RECT visCheck, winCheck;
                                    ok = !IsIconic(hWnd) && IsWindowVisible(hWnd) && GetVisibleRect(hWnd, out visCheck, out winCheck)
                                        && visCheck.Left == vis.Left && visCheck.Top == vis.Top && visCheck.Right == vis.Right && visCheck.Bottom == vis.Bottom
                                        && WindowShowsAtStrict(hWnd, vis) && !WinFix.LooksBlank(full);
                                    if (ok) usedScreenCopy = true;
                                }
                            }
                        }
                    }
                    catch { ok = false; }
                    if (!ok)
                    {
                        using (var g = Graphics.FromImage(full))
                        {
                            IntPtr hdc = g.GetHdc();
                            try { ok = PrintWindow(hWnd, hdc, 2); } // PW_RENDERFULLCONTENT
                            finally { g.ReleaseHdc(hdc); }
                            if (!ok && !fastScreenTried)
                            {
                                try
                                {
                                    if (IsIconic(hWnd) || !WindowShowsAt(hWnd, vis)) return false;
                                    if (!ScreenCopy(g, win.Left, win.Top, ww, wh)) return false;
                                    ok = !IsIconic(hWnd) && WindowShowsAt(hWnd, vis);
                                    if (ok) usedScreenCopy = true;
                                }
                                catch { }
                            }
                        }
                    }
                    if (!ok) return false;
                    // 被系统放大显示的窗口：PrintWindow 只画在左上角，放大回整个窗口（ScreenCopy 已经是屏幕真实尺寸，不再二次缩放）
                    double vk = usedScreenCopy ? 1.0 : WinFix.VirtualScale(hWnd);
                    if (vk != 1.0)
                    {
                        int lw = Math.Max(1, Math.Min(ww, (int)Math.Round(ww / vk))), lh = Math.Max(1, Math.Min(wh, (int)Math.Round(wh / vk)));
                        using (var small = full.Clone(new Rectangle(0, 0, lw, lh), full.PixelFormat))
                        using (var g4 = Graphics.FromImage(full))
                        {
                            g4.Clear(Color.Transparent);
                            g4.InterpolationMode = InterpolationMode.HighQualityBicubic;
                            g4.PixelOffsetMode = PixelOffsetMode.Half;
                            g4.DrawImage(small, new Rectangle(0, 0, ww, wh), new Rectangle(0, 0, lw, lh), GraphicsUnit.Pixel);
                        }
                    }
                    // 有的软件 PrintWindow 截出来是一片黑或一片底色（分层窗口：微信 3.x、网易云音乐、QQ、钉钉这类自己画界面的；
                    // 部分 Qt/Chromium/游戏引擎用显卡直接出画面的）。窗口在屏幕上整块露着时，直接从屏幕上取这块；
                    // 取完再核对一遍窗口还在原地、没被最小化、没被挡住（点「—」那一下窗口正在缩下去，取到的会是后面的窗口），
                    // 对不上就当没截到：不存黑图、不存别的窗口，界面继续用上一张好的，没有就用应用图标卡片
                    // MACGLASS_TEST_BLANK=1：测试用，把 PrintWindow 的结果当成黑图，走下面的从屏幕取 / 作废流程
                    if (WinFix.LooksBlank(full) || Environment.GetEnvironmentVariable("MACGLASS_TEST_BLANK") == "1")
                    {
                        bool good = false;
                        if (!IsIconic(hWnd) && WindowShowsAt(hWnd, vis))
                        {
                            try
                            {
                                using (var g2 = Graphics.FromImage(full))
                                    if (!ScreenCopy(g2, win.Left, win.Top, ww, wh)) throw new Exception("blt");
                                RECT vis2, win2;
                                good = !IsIconic(hWnd) && IsWindowVisible(hWnd) && GetVisibleRect(hWnd, out vis2, out win2)
                                    && vis2.Left == vis.Left && vis2.Top == vis.Top && vis2.Right == vis.Right && vis2.Bottom == vis.Bottom
                                    && WindowShowsAt(hWnd, vis) && !WinFix.LooksBlank(full);
                            }
                            catch { good = false; }
                        }
                        // 截不到就当这次没截：之前存下的好图留着（窗口只是被挡住，比如调度中心刚盖上来，那张图还是对的）
                        if (!good) return false;
                    }
                    int ox = Math.Max(0, vis.Left - win.Left), oy = Math.Max(0, vis.Top - win.Top);
                    int cw = Math.Min(vw, ww - ox), ch = Math.Min(vh, wh - oy);
                    if (cw < 20 || ch < 20) return false;
                    double scale = cw > maxW ? (double)maxW / cw : 1.0;
                    int tw = Math.Max(1, (int)Math.Round(cw * scale)), th = Math.Max(1, (int)Math.Round(ch * scale));
                    using (var outBmp = new Bitmap(tw, th, PixelFormat.Format24bppRgb))
                    {
                        using (var og = Graphics.FromImage(outBmp))
                        {
                            og.InterpolationMode = scale < 1 ? InterpolationMode.HighQualityBicubic : InterpolationMode.NearestNeighbor;
                            og.PixelOffsetMode = PixelOffsetMode.Half;
                            og.DrawImage(full, new Rectangle(0, 0, tw, th), new Rectangle(ox, oy, cw, ch), GraphicsUnit.Pixel);
                        }
                        if (wantCover)
                        {
                            var cb = new Bitmap(cw, ch, PixelFormat.Format32bppPArgb);
                            using (var cg = Graphics.FromImage(cb))
                            {
                                cg.CompositingMode = CompositingMode.SourceCopy;
                                cg.InterpolationMode = InterpolationMode.NearestNeighbor;
                                cg.DrawImage(outBmp, new Rectangle(0, 0, cw, ch), new Rectangle(0, 0, tw, th), GraphicsUnit.Pixel);
                            }
                            coverBmp = cb;
                        }
                        string tmp = outPath + ".tmp";
                        SaveJpeg(outBmp, tmp, 90);
                        if (File.Exists(outPath)) File.Delete(outPath);
                        File.Move(tmp, outPath);
                    }
                }
                return true;
            }
            catch
            {
                return false;
            }
        }

        [DllImport("user32.dll")] private static extern IntPtr WindowFromPoint(POINT p);
        [DllImport("gdi32.dll")] private static extern bool BitBlt(IntPtr dst, int x, int y, int w, int h, IntPtr src, int sx, int sy, uint rop);

        // 从屏幕上取一块（SRCCOPY | CAPTUREBLT：分层窗口也取进来）。.NET 的 CopyFromScreen 不认组合的取法参数，会直接报错
        static bool ScreenCopy(Graphics g, int x, int y, int w, int h)
        {
            IntPtr src = GetDC(IntPtr.Zero);
            if (src == IntPtr.Zero) return false;
            IntPtr dst = g.GetHdc();
            try { return BitBlt(dst, 0, 0, w, h, src, x, y, 0x00CC0020 | 0x40000000); }
            finally { g.ReleaseHdc(dst); ReleaseDC(IntPtr.Zero, src); }
        }

        static void WindowNormalRect(IntPtr h)
        {
            WinFix.RC r;
            if (!WinFix.NormalRect(h, out r)) { Console.WriteLine("{\"ok\":false}"); return; }
            Console.WriteLine("{\"ok\":true,\"rect\":{\"left\":" + r.L + ",\"top\":" + r.T + ",\"right\":" + r.R + ",\"bottom\":" + r.B + "}}");
        }

        // 严格无遮挡校验（5/5 采样点均属于该窗口，用于前台 3ms 零闪烁 ScreenCopy 直采）
        static bool WindowShowsAtStrict(IntPtr hWnd, RECT vis)
        {
            try
            {
                int cx = (vis.Left + vis.Right) / 2, cy = (vis.Top + vis.Bottom) / 2;
                int dx = (vis.Right - vis.Left) / 4, dy = (vis.Bottom - vis.Top) / 4;
                int[][] pts = new int[][] { new[] { cx, cy }, new[] { cx - dx, cy - dy }, new[] { cx + dx, cy - dy }, new[] { cx - dx, cy + dy }, new[] { cx + dx, cy + dy } };
                foreach (var q in pts)
                {
                    IntPtr w = WindowFromPoint(new POINT { X = q[0], Y = q[1] });
                    if (w == IntPtr.Zero || GetAncestor(w, 2) != hWnd) return false;
                }
                return true;
            }
            catch { return false; }
        }

        // 窗口这块在屏幕上是不是露着（中间和四个角附近的点都落在它自己身上）
        static bool WindowShowsAt(IntPtr hWnd, RECT vis)
        {
            try
            {
                int cx = (vis.Left + vis.Right) / 2, cy = (vis.Top + vis.Bottom) / 2;
                int dx = (vis.Right - vis.Left) / 4, dy = (vis.Bottom - vis.Top) / 4;
                int[][] pts = new int[][] { new[] { cx, cy }, new[] { cx - dx, cy - dy }, new[] { cx + dx, cy - dy }, new[] { cx - dx, cy + dy }, new[] { cx + dx, cy + dy } };
                int hits = 0;
                foreach (var q in pts)
                {
                    IntPtr w = WindowFromPoint(new POINT { X = q[0], Y = q[1] });
                    if (w != IntPtr.Zero && GetAncestor(w, 2) == hWnd) hits++;
                }
                return hits >= 4;
            }
            catch { return false; }
        }

        static Dictionary<string, int> RectJson(RECT r)
        {
            return new Dictionary<string, int> { { "left", r.Left }, { "top", r.Top }, { "right", r.Right }, { "bottom", r.Bottom } };
        }

        static void CaptureWindowForGenie(IntPtr hWnd)
        {
            RECT vis;
            string outPath = Path.Combine(ThumbCacheDir, "genie-" + hWnd.ToInt64().ToString() + ".jpg");
            // 4K 屏截 3840 宽太慢（截图 + 压缩 + 页面解码都翻几倍，慢电脑上最小化会顿一下），2560 看不出差别
            if (!CaptureVisibleToFile(hWnd, outPath, 2560, out vis))
            {
                Console.WriteLine("{\"ok\":false}");
                return;
            }
            Console.WriteLine(Json.Serialize(new Dictionary<string, object>
            {
                { "ok", true },
                { "path", outPath },
                { "rect", RectJson(vis) }
            }));
        }

        // 关掉 Windows 自带的最小化/还原动画（只改本次登录，不写注册表），MacGlass 退出或崩溃都会恢复
        static int GetMinAnimate()
        {
            var ai = new ANIMATIONINFO();
            ai.cbSize = (uint)Marshal.SizeOf(typeof(ANIMATIONINFO));
            SystemParametersInfoAnim(SPI_GETANIMATION, ai.cbSize, ref ai, 0);
            return ai.iMinAnimate;
        }

        static void SetMinAnimate(int on)
        {
            var ai = new ANIMATIONINFO();
            ai.cbSize = (uint)Marshal.SizeOf(typeof(ANIMATIONINFO));
            ai.iMinAnimate = on;
            SystemParametersInfoAnim(SPI_SETANIMATION, ai.cbSize, ref ai, SPIF_SENDCHANGE);
        }

        // restoreTo：MacGlass 记下的用户原设置（-1 = 没记过，用现在的值）。上一个守护进程被强杀时（比如更新覆盖文件），
        // 现在读到的 0 可能是它没来得及恢复，所以以记下的值为准
        static void RunAnimGuard(int parentPid, int restoreTo)
        {
            // 平时保持用户原来的系统动画（应用打开/关闭的缩放淡入也靠这个开关，一直关着打开软件会很生硬）；
            // 只在 MacGlass 自己播神奇效果的那几百毫秒里收到 pause 才临时关，resume 恢复
            int cur = GetMinAnimate();
            int orig = restoreTo >= 0 ? restoreTo : cur;
            if (cur != orig) SetMinAnimate(orig);
            Console.WriteLine("{\"ok\":true,\"orig\":" + orig + "}");
            Console.Out.Flush();
            var done = new ManualResetEvent(false);
            if (parentPid > 0)
            {
                new Thread(() =>
                {
                    try { Process.GetProcessById(parentPid).WaitForExit(); } catch { }
                    done.Set();
                }) { IsBackground = true }.Start();
            }
            new Thread(() =>
            {
                // 一行一条：pause = 临时关系统动画，resume = 恢复；其他内容或关掉标准输入 = 恢复并退出
                try
                {
                    string line;
                    while ((line = Console.In.ReadLine()) != null)
                    {
                        line = line.Trim();
                        if (line == "pause") { if (orig != 0 && GetMinAnimate() != 0) SetMinAnimate(0); }
                        else if (line == "resume") { if (orig != 0 && GetMinAnimate() == 0) SetMinAnimate(orig); }
                        else break;
                    }
                }
                catch { }
                done.Set();
            }) { IsBackground = true }.Start();
            done.WaitOne();
            if (orig != 0 && GetMinAnimate() != orig) SetMinAnimate(orig);
        }

        static void TileWindow(IntPtr hWnd, string mode)
        {
            if (hWnd == IntPtr.Zero) return;
            IntPtr hMon = MonitorFromWindow(hWnd, MONITOR_DEFAULTTONEAREST);
            MONITORINFO mi = new MONITORINFO();
            mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
            if (!GetMonitorInfo(hMon, ref mi)) return;

            int pad = 8;
            int wx = mi.rcWork.Left + pad;
            int wy = Math.Max(mi.rcWork.Top, mi.rcMonitor.Top + 34) + pad;
            int ww = (mi.rcWork.Right - mi.rcWork.Left) - pad * 2;
            int wh = (mi.rcWork.Bottom - wy) - pad;
            if (ww < 320 || wh < 240) return;

            // 不等对方回应（软件卡住也不拖住 bridge），最多等 150ms 让它还原好再摆位置
            MgShowWindowAsync(hWnd, SW_RESTORE);
            for (int ti = 0; ti < 15 && IsIconic(hWnd); ti++) Thread.Sleep(10);
            string m = (mode ?? "fill").ToLowerInvariant();
            int x = wx, y = wy, w = ww, h = wh;
            if (m == "left")
            {
                w = (ww - pad) / 2;
            }
            else if (m == "right")
            {
                w = (ww - pad) / 2;
                x = wx + w + pad;
            }
            else if (m == "top")
            {
                h = (wh - pad) / 2;
            }
            else if (m == "bottom")
            {
                h = (wh - pad) / 2;
                y = wy + h + pad;
            }
            else if (m == "center")
            {
                w = (int)(ww * 0.74);
                h = (int)(wh * 0.78);
                x = wx + (ww - w) / 2;
                y = wy + (wh - h) / 2;
            }

            SetWindowPos(hWnd, IntPtr.Zero, x, y, w, h, SWP_NOZORDER | 0x4000 /* ASYNC：软件卡住也不等它 */);
            SetForegroundWindow(hWnd);
        }

        // 返回用了哪种办法：shown / need-tray（窗口只能让软件自己打开，调用方去点它的托盘图标）/ hotkey / tray-uia / relaunch / none
        static string WakeApp(int pid, string appName, string exePath, long hwndVal, bool trayFirst)
        {
            string procName = !string.IsNullOrEmpty(exePath) ? Path.GetFileNameWithoutExtension(exePath) : "";
            bool isWeChat = procName.Equals("Weixin", StringComparison.OrdinalIgnoreCase) ||
                            procName.Equals("WeChat", StringComparison.OrdinalIgnoreCase) ||
                            (appName != null && appName.Contains("微信"));

            // Tier 1: 这个进程有像样的主窗口（藏起来的 / 最小化的）就把它拿出来
            // 只认「像主窗口」的：浏览器、Edge 后台常驻时那些隐藏的内部窗口拿出来是空白的，等于点了没反应
            IntPtr hWnd = hwndVal != 0 ? new IntPtr(hwndVal) : IntPtr.Zero;
            if (!WinFix.IsMainLike(hWnd, false)) hWnd = IntPtr.Zero;
            if (hWnd == IntPtr.Zero && pid > 0)
            {
                IntPtr best = FindBestMainWindowForPid(pid);
                if (WinFix.IsMainLike(best, false)) hWnd = best;
            }
            if (hWnd != IntPtr.Zero)
            {
                if (IsWindowVisible(hWnd) && !IsIconic(hWnd))
                {
                    if (MonitorFromWindow(hWnd, 0 /* MONITOR_DEFAULTTONULL */) != IntPtr.Zero)
                    {
                        WinFix.ForceForeground(hWnd);
                        return "shown";
                    }
                }
                else if (IsIconic(hWnd))
                {
                    MgShowWindowAsync(hWnd, SW_RESTORE);
                    for (int wi = 0; wi < 20 && IsIconic(hWnd); wi++) Thread.Sleep(10);
                    WinFix.ForceForeground(hWnd);
                    if (IsWindowVisible(hWnd) && !IsIconic(hWnd)) return "shown";
                }
                else if (!IsWindowVisible(hWnd))
                {
                    // 有托盘图标且主窗口被应用自己隐藏：一律先交给托盘图标唤醒，避免 SW_SHOW 硬显示出空白/假窗口（WeGame/GameViewer/QQ/微信等）
                    if (trayFirst) return "need-tray";
                    if (!WinFix.ExternalShowUnsafe(hWnd) && !IsHiddenShowUnsafeApp(procName))
                    {
                        MgShowWindowAsync(hWnd, SW_SHOW);
                        for (int wi = 0; wi < 20 && !IsWindowVisible(hWnd); wi++) Thread.Sleep(10);
                        WinFix.ForceForeground(hWnd);
                        if (IsWindowVisible(hWnd) && !IsIconic(hWnd)) return "shown";
                    }
                }
            }
            // 应用把主窗口销毁了或使用无边框自绘窗口（hWnd == 0）但托盘里有图标：同样先走托盘唤醒（单击 → 补双击）
            if (trayFirst) return "need-tray";

            // Tier 2: For WeChat / Weixin (already logged in, hidden to tray), trigger native global hotkey Ctrl+Alt+W
            // NEVER launch Weixin.exe again (which opens a duplicate login / shortcut window!)
            if (isWeChat && pid > 0)
            {
                SendThreeKeyCombo(0x11, 0x12, 0x57); // Ctrl + Alt + W
                return "hotkey";
            }

            // Tier 3: 点它在任务栏通知区的图标（和用户自己点一样）
            if (TryInvokeTrayIconByUia(appName, procName))
            {
                if (WaitMainWindow(exePath, pid, 900)) return "tray-uia";
            }

            // Tier 4: 还是没有窗口：再启动一次。正在运行的软件大多只会把自己的窗口拿出来（浏览器会开一个新窗口），和 macOS 点 Dock 图标一样
            if (!string.IsNullOrEmpty(exePath) && File.Exists(exePath) && !IsDuplicateLoginApp(procName))
            {
                try
                {
                    Process.Start(new ProcessStartInfo(exePath) { UseShellExecute = true, WorkingDirectory = Path.GetDirectoryName(exePath) });
                }
                catch { }
                if (WaitMainWindow(exePath, pid, 2500))
                {
                    IntPtr w = FindVisibleMainWindowOf(exePath, pid);
                    if (w != IntPtr.Zero) WinFix.ForceForeground(w);
                }
                return "relaunch";
            }
            return "none";
        }

        // 这些托盘软件把主窗口藏进后台后，外部强行 ShowWindow(SW_SHOW) 只会拉出残缺/空白的内部窗，必须由托盘或重激活打开
        static bool IsHiddenShowUnsafeApp(string procName)
        {
            string p = (procName ?? "").ToLowerInvariant();
            return p == "wegame" || p == "tgp_daemon" || p == "gameviewer" || p == "steam" || p == "qq" || p == "tim" ||
                   p == "weixin" || p == "wechat" || p == "cloudmusic" || p == "qqmusic" || p == "douyin" ||
                   p == "feishu" || p == "dingtalk" || p == "huya" || p == "leigod" || p == "todesk" || p == "clash-verge";
        }

        // QQ / TIM / 微信再启动一次会弹出新的登录窗口，不能这么做
        static bool IsDuplicateLoginApp(string procName)
        {
            string p = (procName ?? "").ToLowerInvariant();
            return p == "qq" || p == "tim" || p == "weixin" || p == "wechat" || p == "wxwork" || p == "dingtalk";
        }

        [DllImport("user32.dll", EntryPoint = "GetLayeredWindowAttributes")]
        static extern bool WakeGetLayeredAttr(IntPtr hwnd, out uint crKey, out byte bAlpha, out uint dwFlags);

        static IntPtr FindVisibleMainWindowOf(string exePath, int pid)
        {
            string exe = string.IsNullOrEmpty(exePath) ? "" : Path.GetFileNameWithoutExtension(exePath);
            var pids = new HashSet<uint>();
            if (pid > 0) pids.Add((uint)pid);
            if (exe.Length > 0)
            {
                foreach (var p in Process.GetProcessesByName(exe)) { try { pids.Add((uint)p.Id); } catch { } finally { p.Dispose(); } }
            }
            IntPtr found = IntPtr.Zero;
            IntPtr fallback = IntPtr.Zero;
            EnumWindows((h, l) =>
            {
                uint wp;
                GetWindowThreadProcessId(h, out wp);
                if (!pids.Contains(wp) || !IsWindowVisible(h) || IsIconic(h)) return true;
                int cloaked = 0;
                if (DwmGetWindowAttribute(h, DWMWA_CLOAKED, out cloaked, Marshal.SizeOf(typeof(int))) == 0 && cloaked != 0) return true;
                // 跳过停靠在屏幕外（如 -25600/-32000）或全透明（WS_EX_LAYERED alpha=0）的后台辅助窗口，避免误判已打开而跳过双击托盘
                if (MonitorFromWindow(h, 0 /* MONITOR_DEFAULTTONULL */) == IntPtr.Zero) return true;
                int ex = GetWindowLong(h, GWL_EXSTYLE);
                if ((ex & 0x80000 /* WS_EX_LAYERED */) != 0)
                {
                    uint ck, fl; byte alpha;
                    if (WakeGetLayeredAttr(h, out ck, out alpha, out fl) && (fl & 2 /* LWA_ALPHA */) != 0 && alpha < 16) return true;
                }
                if (WinFix.IsMainLike(h, true)) { found = h; return false; }
                // 无边框自绘主窗口（如部分 CEF/Qt/游戏平台窗口不带 WS_CAPTION）：可见、非工具栏且尺寸够大也算已打开
                if (fallback == IntPtr.Zero)
                {
                    int st = GetWindowLong(h, GWL_STYLE);
                    if ((st & 0x40000000 /* WS_CHILD */) == 0 && (ex & 0x80 /* WS_EX_TOOLWINDOW */) == 0 && (ex & 0x08000000 /* WS_EX_NOACTIVATE */) == 0)
                    {
                        RECT rc;
                        if (GetWindowRect(h, out rc) && (rc.Right - rc.Left) >= 240 && (rc.Bottom - rc.Top) >= 160)
                            fallback = h;
                    }
                }
                return true;
            }, IntPtr.Zero);
            return found != IntPtr.Zero ? found : fallback;
        }

        static bool WaitMainWindow(string exePath, int pid, int ms)
        {
            var sw = Stopwatch.StartNew();
            while (sw.ElapsedMilliseconds < ms)
            {
                if (FindVisibleMainWindowOf(exePath, pid) != IntPtr.Zero) return true;
                Thread.Sleep(80);
            }
            return false;
        }

        static void KillProcessById(int pid)
        {
            try
            {
                using (var p = Process.GetProcessById(pid))
                {
                    p.Kill();
                }
            }
            catch { }
        }

        // Arrange Windows Desktop SysListView32 icons in macOS style (top-right, vertical columns going left)
        // Never deletes, hides, or modifies any user file!
        static int ArrangeDesktopIcons(string mode)
        {
            try
            {
                IntPtr defView = FindDesktopDefView();
                if (defView == IntPtr.Zero) return 0;
                IntPtr listView = FindWindowEx(defView, IntPtr.Zero, "SysListView32", "FolderView");
                if (listView == IntPtr.Zero) listView = FindWindowEx(defView, IntPtr.Zero, "SysListView32", null);
                if (listView == IntPtr.Zero) return 0;

                const uint LVM_GETITEMCOUNT = 0x1004;
                const uint LVM_SETITEMPOSITION = 0x100F;
                const uint LVM_GETITEMSPACING = 0x1033;
                const int LVS_AUTOARRANGE = 0x0100;

                int count = (int)SendMessage(listView, LVM_GETITEMCOUNT, IntPtr.Zero, IntPtr.Zero);
                if (count <= 0) return 0;

                // 左上角（Windows 排法）：交给系统在每块屏的排列区域里排（区域已经让开菜单栏和小组件）。
                // 以前自己按桌面列表的坐标从 x=24 摆：多屏时列表的原点在最左边那块屏，图标全跑到副屏上去了，主屏上看着「没变」
                if (mode == "win")
                {
                    SendMessage(listView, 0x1016 /* LVM_ARRANGE */, IntPtr.Zero /* LVA_DEFAULT */, IntPtr.Zero);
                    InvalidateRect(listView, IntPtr.Zero, true);
                    return count;
                }

                // Ensure auto-arrange does not block manual macOS right-aligned positioning
                int style = GetWindowLong(listView, GWL_STYLE);
                if ((style & LVS_AUTOARRANGE) != 0)
                {
                    SetWindowLong(listView, GWL_STYLE, style & ~LVS_AUTOARRANGE);
                }

                RECT lvRect;
                GetWindowRect(listView, out lvRect);
                int lvW = Math.Max(800, lvRect.Right - lvRect.Left);
                int lvH = Math.Max(500, lvRect.Bottom - lvRect.Top);

                int spacing = (int)SendMessage(listView, LVM_GETITEMSPACING, IntPtr.Zero, IntPtr.Zero);
                int cellW = Math.Max(88, Math.Min(140, spacing & 0xFFFF));
                int cellH = Math.Max(92, Math.Min(140, (spacing >> 16) & 0xFFFF));

                int padTop = 44; // cleanly below the 30px top Menu Bar
                int padBottom = 104; // leave clean breathing room above bottom Dock
                int padSide = 24;
                int usableH = Math.Max(cellH, lvH - padTop - padBottom);
                int maxRows = Math.Max(1, usableH / cellH);

                // Build index order (for mac-grouped: keep clean column separation by grouping desktop items)
                var indices = new List<int>();
                for (int i = 0; i < count; i++) indices.Add(i);

                if (mode == "mac-grouped")
                {
                    // Place every 6 items in tidy macOS right-aligned columns with generous breathing room
                    int groupRows = Math.Min(maxRows, Math.Max(4, maxRows - 1));
                    for (int k = 0; k < indices.Count; k++)
                    {
                        int col = k / groupRows;
                        int row = k % groupRows;
                        int x = Math.Max(padSide, lvW - padSide - cellW - col * (cellW + 8));
                        int y = padTop + row * (cellH + 4);
                        IntPtr lParam = new IntPtr(((y & 0xFFFF) << 16) | (x & 0xFFFF));
                        SendMessage(listView, LVM_SETITEMPOSITION, new IntPtr(indices[k]), lParam);
                    }
                }
                else
                {
                    for (int i = 0; i < count; i++)
                    {
                        int col = i / maxRows;
                        int row = i % maxRows;
                        int x = (mode == "win")
                            ? padSide + col * cellW
                            : Math.Max(padSide, lvW - padSide - cellW - col * cellW);
                        int y = padTop + row * cellH;
                        IntPtr lParam = new IntPtr(((y & 0xFFFF) << 16) | (x & 0xFFFF));
                        SendMessage(listView, LVM_SETITEMPOSITION, new IntPtr(i), lParam);
                    }
                }

                InvalidateRect(listView, IntPtr.Zero, true);
                return count;
            }
            catch
            {
                return 0;
            }
        }

        static void ToggleMaximizeWindow(IntPtr hWnd)
        {
            if (hWnd == IntPtr.Zero) return;
            ShowWindow(hWnd, IsZoomed(hWnd) ? SW_RESTORE : 3); // SW_MAXIMIZE = 3
        }

        static void GetAboutInfo()
        {
            var mem = new MEMORYSTATUSEX();
            GlobalMemoryStatusEx(mem);
            double totalGb = Math.Round(mem.ullTotalPhys / (1024.0 * 1024.0 * 1024.0), 1);
            var bounds = Screen.PrimaryScreen.Bounds;
            var info = new Dictionary<string, object>
            {
                { "osVersion", Environment.OSVersion.VersionString },
                { "machineName", Environment.MachineName },
                { "cpuCount", Environment.ProcessorCount },
                { "totalRamGb", totalGb },
                { "resolution", bounds.Width + " × " + bounds.Height },
                { "macGlassVersion", "v2.0 (macOS 26 Tahoe 风格)" }
            };
            Console.WriteLine(Json.Serialize(info));
        }

        static void SetTaskbarVisible(bool visible)
        {
            // 显示用 SW_SHOWNA：不激活、不改叠放次序（退出时盖在它上面演「滑上来」的图不会被它顶穿）
            int cmd = visible ? 8 /* SW_SHOWNA */ : SW_HIDE;
            IntPtr tray = FindExplorerTrayWnd();
            if (tray != IntPtr.Zero) ShowWindow(tray, cmd);

            IntPtr sec = IntPtr.Zero;
            while ((sec = FindWindowEx(IntPtr.Zero, sec, "Shell_SecondaryTrayWnd", null)) != IntPtr.Zero)
            {
                ShowWindow(sec, cmd);
            }
        }

        // Native macOS windowing ceiling:
        // 1. Floating (non-maximized) windows can NEVER be dragged above the fixed top Menu Bar (y >= topPx).
        // 2. Maximized / Fullscreen windows are allowed to cover 100% of the screen (Menu Bar & Dock auto-hide like macOS Fullscreen!).
        static void EnforceTopCeilingForWindows(int topPx, int excludePid)
        {
            if (topPx <= 0) return;
            EnumWindows((hWnd, lParam) => { ClampWindowBelowBar(hWnd, topPx, excludePid); return true; }, IntPtr.Zero);
        }

        // 一个窗口的顶边压在菜单栏里就挪到菜单栏下面（新窗口一出现就调，不用等定时检查，免得先出现在顶上再跳下来）
        static void ClampWindowBelowBar(IntPtr hWnd, int topPx, int excludePid)
        {
            var bounds = Screen.PrimaryScreen.Bounds;
            if (!IsWindowVisible(hWnd) || IsIconic(hWnd)) return;
            // Maximized or true fullscreen windows enter macOS Fullscreen (full screen coverage)
            if (IsZoomed(hWnd)) return;

            int exStyle = GetWindowLong(hWnd, GWL_EXSTYLE);
            if ((exStyle & WS_EX_TOOLWINDOW) != 0) return;

            string cls = GetWindowClassName(hWnd);
            if (cls == "Progman" || cls == "WorkerW" || cls == "Shell_TrayWnd" || cls == "Shell_SecondaryTrayWnd")
                return;

            uint pid;
            GetWindowThreadProcessId(hWnd, out pid);
            if (pid == 0 || (excludePid > 0 && pid == (uint)excludePid)) return;
            {
                string pn = GetProcInfo(pid).Name;
                if (pn.Length == 0 || pn.Equals("electron", StringComparison.OrdinalIgnoreCase) ||
                    pn.Equals("win32-bridge", StringComparison.OrdinalIgnoreCase))
                    return;
            }

            if (IsForegroundFullscreen(hWnd, excludePid)) return;

            RECT r;
            if (!GetWindowRect(hWnd, out r)) return;
            if (r.Left >= bounds.Right || r.Right <= bounds.Left) return;

            int workTop = bounds.Top + topPx;
            if (r.Top < workTop && r.Top >= bounds.Top - 200)
            {
                int w = r.Right - r.Left;
                int h = r.Bottom - r.Top;
                int maxH = Math.Max(200, bounds.Bottom - workTop);
                SetWindowPos(hWnd, IntPtr.Zero, r.Left, workTop, w, Math.Min(h, maxH), SWP_NOZORDER | SWP_NOACTIVATE | 0x4000 /* ASYNC */);
            }
        }

        private class TopAppBarForm : Form
        {
            private readonly int _topPx;
            private readonly int _parentPid;
            private APPBARDATA _abd;
            private bool _registered = false;
            private System.Windows.Forms.Timer _safetyTimer;
            private IntPtr _moveHook = IntPtr.Zero;
            private IntPtr _showHook = IntPtr.Zero;
            private WinEventDelegate _showHookProc;
            private WinEventDelegate _moveHookProc;
            private bool _isDraggingWindow = false;
            private bool _cursorClipped = false;

            private const uint EVENT_SYSTEM_MOVESIZESTART = 0x000A;
            private const uint EVENT_SYSTEM_MOVESIZEEND = 0x000B;
            private const uint WINEVENT_OUTOFCONTEXT = 0x0000;
            private const int VK_LBUTTON = 0x01;

            public TopAppBarForm(int topPx, int parentPid)
            {
                _topPx = topPx;
                _parentPid = parentPid;
                FormBorderStyle = FormBorderStyle.None;
                ShowInTaskbar = false;
                Opacity = 0.0;
                StartPosition = FormStartPosition.Manual;
                var b = Screen.PrimaryScreen.Bounds;
                Location = new Point(b.Left, b.Top);
                Size = new Size(b.Width, Math.Max(1, topPx));
                Text = "MacGlassTopAppBar";
            }

            private uint _abMsg;

            // 和 Dock/其他工具栏一样向系统登记「顶部这一条是我的」：最大化窗口停在菜单栏下面，资源管理器也不会再把工作区改回去
            private void RegisterTopAppBar()
            {
                try
                {
                    _abMsg = RegisterWindowMessageW("MacGlassAppBarMsg");
                    _abd = new APPBARDATA();
                    _abd.cbSize = Marshal.SizeOf(typeof(APPBARDATA));
                    _abd.hWnd = Handle;
                    _abd.uCallbackMessage = _abMsg;
                    if (SHAppBarMessage(0 /* ABM_NEW */, ref _abd) != 0) _registered = true;
                    PositionTopAppBar();
                }
                catch { }
            }

            private void PositionTopAppBar()
            {
                if (!_registered) return;
                var b = Screen.PrimaryScreen.Bounds;
                _abd.uEdge = 1; // ABE_TOP
                _abd.rc.Left = b.Left;
                _abd.rc.Right = b.Right;
                _abd.rc.Top = b.Top;
                _abd.rc.Bottom = b.Top + _topPx;
                SHAppBarMessage(2 /* ABM_QUERYPOS */, ref _abd);
                _abd.rc.Bottom = _abd.rc.Top + _topPx;
                SHAppBarMessage(3 /* ABM_SETPOS */, ref _abd);
                try { SetBounds(_abd.rc.Left, _abd.rc.Top, _abd.rc.Right - _abd.rc.Left, _topPx); } catch { }
            }

            protected override void WndProc(ref Message m)
            {
                if (_abMsg != 0 && m.Msg == (int)_abMsg)
                {
                    if (m.WParam.ToInt32() == 1 /* ABN_POSCHANGED */) PositionTopAppBar();
                    return;
                }
                if (m.Msg == 0x007E /* WM_DISPLAYCHANGE */) { base.WndProc(ref m); PositionTopAppBar(); return; }
                base.WndProc(ref m);
            }

            protected override CreateParams CreateParams
            {
                get
                {
                    var cp = base.CreateParams;
                    cp.ExStyle |= WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | 0x00000020 | 0x00080000;
                    return cp;
                }
            }

            protected override void OnLoad(EventArgs e)
            {
                base.OnLoad(e);
                RegisterTopAppBar();
                OffsetDesktopIcons(_topPx);
                EnforceTopCeilingForWindows(_topPx, _parentPid);

                // Hook window drag start/end for a 100% solid, zero-bounce macOS top Menu Bar wall!
                _moveHookProc = new WinEventDelegate(OnMoveSizeEvent);
                _moveHook = SetWinEventHook(EVENT_SYSTEM_MOVESIZESTART, EVENT_SYSTEM_MOVESIZEEND, IntPtr.Zero, _moveHookProc, 0, 0, WINEVENT_OUTOFCONTEXT);

                // Safety timer: release ClipCursor immediately if mouse button was released, and clamp newly opened windows (never while dragging!)
                // 新窗口出现（EVENT_OBJECT_SHOW）马上检查一次；定时检查只做兜底
                _showHookProc = new WinEventDelegate((hh, ev, h, idObj, idChild, th, tm) =>
                {
                    if (idObj != 0 || h == IntPtr.Zero || _isDraggingWindow) return;
                    // 只管顶层窗口（子控件也会发 SHOW，绝不能挪）
                    if ((GetWindowLong(h, -16 /* GWL_STYLE */) & 0x40000000 /* WS_CHILD */) != 0) return;
                    try { ClampWindowBelowBar(h, _topPx, _parentPid); } catch { }
                });
                _showHook = SetWinEventHook(0x8002, 0x8002, IntPtr.Zero, _showHookProc, 0, 0, WINEVENT_OUTOFCONTEXT | 0x0002 /* SKIPOWNPROCESS */);
                _safetyTimer = new System.Windows.Forms.Timer { Interval = 1000 };
                _safetyTimer.Tick += (s, ev) =>
                {
                    bool lbtnDown = (GetAsyncKeyState(VK_LBUTTON) & 0x8000) != 0;
                    if (_cursorClipped && !lbtnDown)
                    {
                        UnlockCursor();
                        _isDraggingWindow = false;
                    }
                    if (!_isDraggingWindow && !lbtnDown)
                    {
                        EnforceTopCeilingForWindows(_topPx, _parentPid);
                    }
                };
                _safetyTimer.Start();
            }

            private void UnlockCursor()
            {
                if (_cursorClipped)
                {
                    ReleaseClipCursor(IntPtr.Zero);
                    _cursorClipped = false;
                }
            }

            private void OnMoveSizeEvent(IntPtr hWinEventHook, uint eventType, IntPtr hwnd, int idObject, int idChild, uint dwEventThread, uint dwmsEventTime)
            {
                try
                {
                    if (eventType == EVENT_SYSTEM_MOVESIZESTART)
                    {
                        if (hwnd == IntPtr.Zero || IsZoomed(hwnd)) return;
                        RECT r;
                        POINT pt;
                        if (!GetWindowRect(hwnd, out r) || !GetCursorPos(out pt)) return;

                        var b = Screen.PrimaryScreen.Bounds;
                        // Only clip if user is grabbing the title bar / top region of a floating window on primary monitor
                        int grabOffsetY = pt.Y - r.Top;
                        if (grabOffsetY >= 0 && grabOffsetY <= 72 && pt.X >= b.Left && pt.X <= b.Right)
                        {
                            _isDraggingWindow = true;
                            int minCursorY = b.Top + _topPx + grabOffsetY;
                            // Allow dragging across all monitors horizontally, but hard-stop at the top Menu Bar ceiling!
                            var vs = SystemInformation.VirtualScreen;
                            var clip = new RECT
                            {
                                Left = vs.Left,
                                Top = Math.Min(pt.Y, minCursorY),
                                Right = vs.Right,
                                Bottom = vs.Bottom
                            };
                            // If already below ceiling, lock top ceiling cleanly at minCursorY
                            if (pt.Y >= minCursorY) clip.Top = minCursorY;
                            ClipCursor(ref clip);
                            _cursorClipped = true;
                        }
                    }
                    else if (eventType == EVENT_SYSTEM_MOVESIZEEND)
                    {
                        _isDraggingWindow = false;
                        UnlockCursor();
                        // Single clean final clamp if needed
                        if (hwnd != IntPtr.Zero && !IsZoomed(hwnd))
                        {
                            RECT r;
                            var b = Screen.PrimaryScreen.Bounds;
                            if (GetWindowRect(hwnd, out r) && r.Top < b.Top + _topPx && r.Top >= b.Top - 200)
                            {
                                int w = r.Right - r.Left;
                                int h = r.Bottom - r.Top;
                                SetWindowPos(hwnd, IntPtr.Zero, r.Left, b.Top + _topPx, w, h, SWP_NOZORDER | SWP_NOACTIVATE | 0x4000 /* ASYNC */);
                            }
                        }
                    }
                }
                catch
                {
                    UnlockCursor();
                    _isDraggingWindow = false;
                }
            }

            public void Cleanup()
            {
                UnlockCursor();
                if (_showHook != IntPtr.Zero)
                {
                    try { UnhookWinEvent(_showHook); } catch { }
                    _showHook = IntPtr.Zero;
                }
                if (_moveHook != IntPtr.Zero)
                {
                    try { UnhookWinEvent(_moveHook); } catch { }
                    _moveHook = IntPtr.Zero;
                }
                if (_safetyTimer != null)
                {
                    try { _safetyTimer.Stop(); _safetyTimer.Dispose(); } catch { }
                }
                if (_registered)
                {
                    try { SHAppBarMessage(1 /* ABM_REMOVE */, ref _abd); } catch { }
                    _registered = false;
                }
            }
        }

        const string WatchdogStopEventName = "MacGlassWatchdogStop";

        static void RunWatchdog(int parentPid, int topBarPhysicalPx, int origAutoHide = -1)
        {
            TopAppBarForm barForm = null;
            EventWaitHandle stopEv = null;
            try { stopEv = new EventWaitHandle(false, EventResetMode.ManualReset, WatchdogStopEventName); stopEv.Reset(); } catch { stopEv = null; }
            // 任务栏藏起来期间，每 3 秒撤一次「自动隐藏栏」登记（资源管理器重启、换显示器后会重新登记）
            var edgeLoop = new Thread(() =>
            {
                while (true)
                {
                    try { AutoHideEdge.Release(); } catch { }
                    Thread.Sleep(3000);
                }
            }) { IsBackground = true };
            edgeLoop.Start();
            TaskbarGuard.Start();
            StartWatchdogHeartbeat();
            try
            {
                if (topBarPhysicalPx > 0)
                {
                    barForm = new TopAppBarForm(topBarPhysicalPx, parentPid);
                    var watcher = new Thread(() =>
                    {
                        WaitParentOrStop(parentPid, stopEv);
                        try
                        {
                            if (barForm != null && !barForm.IsDisposed && barForm.IsHandleCreated)
                                barForm.BeginInvoke(new Action(() => { barForm.Cleanup(); barForm.Close(); Application.Exit(); }));
                            else
                                Application.Exit();
                        }
                        catch { Application.Exit(); }
                    }) { IsBackground = true };
                    watcher.Start();

                    Application.Run(barForm);
                }
                else
                {
                    WaitParentOrStop(parentPid, stopEv);
                }
            }
            catch { }
            finally
            {
                TaskbarGuard.Stop();
                if (barForm != null) barForm.Cleanup();
                // 任务栏原来不是自动隐藏的，就关掉自动隐藏（必须在显示任务栏之前，不然会先缩到底下）
                try { AutoHideEdge.Restore(); } catch { }
                if (origAutoHide == 0) { try { SetTaskbarAutoHide(false); } catch { } }
                SetTaskbarVisible(true);
                if (origAutoHide != 1) RestoreDefaultWorkArea();
                OffsetDesktopIcons(0);
                if (stopEv != null) { try { stopEv.Dispose(); } catch { } }
            }
        }

        // 心跳：MacGlass 每秒往标准输入写一行。MacGlass 没退出、却卡住了（主进程或程序坞界面不动）超过 8 秒，
        // 先把任务栏还给用户（不然整个桌面点什么都没反应、任务栏也叫不出来）；恢复后连续 3 次准时心跳（约 2.5 秒）再接着藏。
        // 计时用不含睡眠的时钟：电脑睡一觉醒来，不会被当成卡住。老版本 MacGlass 不发心跳：一次都没收到就什么都不做
        [DllImport("kernel32.dll")] static extern bool QueryUnbiasedInterruptTime(out ulong t);
        static long WdNowMs() { ulong t; return QueryUnbiasedInterruptTime(out t) ? (long)(t / 10000UL) : Environment.TickCount; }
        static void StartWatchdogHeartbeat()
        {
            long last = 0, prev = 0; int steady = 0; bool released = false;
            object gate = new object();
            new Thread(() =>
            {
                try
                {
                    string line;
                    while ((line = Console.In.ReadLine()) != null)
                    {
                        lock (gate)
                        {
                            long now = WdNowMs();
                            prev = last; last = now;
                            if (!released) continue;
                            steady = (prev > 0 && now - prev <= 1500) ? steady + 1 : 0;
                            if (steady >= 3)
                            {
                                released = false; steady = 0;
                                TaskbarGuard.Paused = false; // 下一次钩子 / 每秒兜底就会把任务栏藏回去
                            }
                        }
                    }
                }
                catch { }
            }) { IsBackground = true, Name = "wd-heartbeat-in" }.Start();
            new Thread(() =>
            {
                while (true)
                {
                    Thread.Sleep(250);
                    try
                    {
                        lock (gate)
                        {
                            if (last == 0 || released) continue;
                            if (WdNowMs() - last < 8000) continue;
                            released = true; steady = 0;
                            TaskbarGuard.Paused = true;
                        }
                        SetTaskbarVisible(true);
                    }
                    catch { }
                }
            }) { IsBackground = true, Name = "wd-heartbeat-check" }.Start();
        }

        // 等 MacGlass 退出，或者它叫我们停（watchdog-stop）
        static void WaitParentOrStop(int parentPid, EventWaitHandle stopEv)
        {
            Process parent = null;
            try { parent = Process.GetProcessById(parentPid); } catch { return; }
            while (true)
            {
                try { if (parent.WaitForExit(40)) return; } catch { return; }
                if (stopEv != null) { try { if (stopEv.WaitOne(0)) return; } catch { } }
            }
        }


        // ---------- Wi-Fi / 蓝牙状态（控制中心显示用），5 秒查一次 ----------
        [DllImport("wlanapi.dll")]
        private static extern int WlanOpenHandle(uint clientVersion, IntPtr reserved, out uint negotiatedVersion, out IntPtr clientHandle);
        [DllImport("wlanapi.dll")]
        private static extern int WlanCloseHandle(IntPtr clientHandle, IntPtr reserved);
        [DllImport("wlanapi.dll")]
        private static extern int WlanEnumInterfaces(IntPtr clientHandle, IntPtr reserved, out IntPtr interfaceList);
        [DllImport("wlanapi.dll")]
        private static extern int WlanQueryInterface(IntPtr clientHandle, ref Guid interfaceGuid, int opCode, IntPtr reserved, out int dataSize, out IntPtr data, IntPtr opcodeValueType);
        [DllImport("wlanapi.dll")]
        private static extern void WlanFreeMemory(IntPtr memory);

        [StructLayout(LayoutKind.Sequential)]
        struct BLUETOOTH_FIND_RADIO_PARAMS { public uint dwSize; }
        [DllImport("bthprops.cpl", SetLastError = true)]
        private static extern IntPtr BluetoothFindFirstRadio(ref BLUETOOTH_FIND_RADIO_PARAMS p, out IntPtr radio);
        [DllImport("bthprops.cpl")]
        private static extern bool BluetoothFindRadioClose(IntPtr find);
        [DllImport("bthprops.cpl")]
        private static extern bool BluetoothIsConnectable(IntPtr radio);

        static DateTime netCheckedAt = DateTime.MinValue;
        static bool netHasWifi = false, netWifiOn = false, netHasBt = false, netBtOn = false;
        static string netSsid = "";

        static void RefreshNetState()
        {
            if ((DateTime.UtcNow - netCheckedAt).TotalSeconds < 5) return;
            netCheckedAt = DateTime.UtcNow;
            // Wi-Fi：有无线网卡 → 是否连接 → SSID
            bool hasWifi = false, wifiOn = false;
            string ssid = "";
            IntPtr client = IntPtr.Zero, list = IntPtr.Zero;
            try
            {
                uint ver;
                if (WlanOpenHandle(2, IntPtr.Zero, out ver, out client) == 0 && WlanEnumInterfaces(client, IntPtr.Zero, out list) == 0)
                {
                    int count = Marshal.ReadInt32(list, 0);
                    // WLAN_INTERFACE_INFO_LIST: dwNumberOfItems, dwIndex, then items of 532 bytes (GUID 16 + desc 512 + state 4)
                    for (int i = 0; i < count; i++)
                    {
                        hasWifi = true;
                        IntPtr item = new IntPtr(list.ToInt64() + 8 + i * 532);
                        byte[] g = new byte[16];
                        Marshal.Copy(item, g, 0, 16);
                        var guid = new Guid(g);
                        int state = Marshal.ReadInt32(item, 16 + 512);
                        if (state != 1) { if (state != 0) wifiOn = true; continue; } // 1 = connected, 0 = not ready（关着）
                        wifiOn = true;
                        int size; IntPtr data;
                        // wlan_intf_opcode_current_connection = 7
                        if (WlanQueryInterface(client, ref guid, 7, IntPtr.Zero, out size, out data, IntPtr.Zero) == 0)
                        {
                            // WLAN_CONNECTION_ATTRIBUTES: isState 4, wlanConnectionMode 4, strProfileName 512, then WLAN_ASSOCIATION_ATTRIBUTES: DOT11_SSID { uLen 4, ucSSID 32 }
                            int off = 4 + 4 + 512;
                            int len = Marshal.ReadInt32(data, off);
                            if (len > 0 && len <= 32)
                            {
                                byte[] b = new byte[len];
                                Marshal.Copy(new IntPtr(data.ToInt64() + off + 4), b, 0, len);
                                ssid = Encoding.UTF8.GetString(b);
                            }
                            WlanFreeMemory(data);
                        }
                    }
                }
            }
            catch { }
            finally
            {
                if (list != IntPtr.Zero) WlanFreeMemory(list);
                if (client != IntPtr.Zero) WlanCloseHandle(client, IntPtr.Zero);
            }
            netHasWifi = hasWifi; netWifiOn = wifiOn; netSsid = ssid;

            // 蓝牙：找得到无线电 = 有；可连接 = 开着
            bool hasBt = false, btOn = false;
            try
            {
                var p = new BLUETOOTH_FIND_RADIO_PARAMS { dwSize = (uint)Marshal.SizeOf(typeof(BLUETOOTH_FIND_RADIO_PARAMS)) };
                IntPtr radio;
                IntPtr find = BluetoothFindFirstRadio(ref p, out radio);
                if (find != IntPtr.Zero)
                {
                    hasBt = true;
                    btOn = BluetoothIsConnectable(radio);
                    CloseHandle(radio);
                    BluetoothFindRadioClose(find);
                }
            }
            catch { }
            netHasBt = hasBt; netBtOn = btOn;
        }

        [StructLayout(LayoutKind.Sequential)] struct SiLii { public uint cbSize; public uint dwTime; }
        [DllImport("user32.dll", EntryPoint = "GetLastInputInfo")] static extern bool SiGetLastInputInfo(ref SiLii p);
        static long siSnapHwnd;
        static long siRecycle = -1;
        static DateTime siRecycleAt = DateTime.MinValue;
        static uint siSnapInput;
        static uint SiLastInput()
        {
            var l = new SiLii(); l.cbSize = 8;
            return SiGetLastInputInfo(ref l) ? l.dwTime : 0;
        }

        static int siSnapBusy;
        static volatile int siSnapW, siSnapH;
        static long siSnapSizeHwnd;
        static void SiSnapAsync(IntPtr h, string path)
        {
            if (System.Threading.Interlocked.CompareExchange(ref siSnapBusy, 1, 0) != 0) return;
            System.Threading.ThreadPool.QueueUserWorkItem(delegate
            {
                try
                {
                    // 先截到临时文件再换上去：主进程不会读到写了一半的图
                    string tmp = path + ".tmp";
                    RECT r;
                    if (CaptureVisibleToFile(h, tmp, 1280, out r))
                    {
                        try { if (File.Exists(path)) File.Delete(path); File.Move(tmp, path); } catch { }
                        siSnapW = r.Right - r.Left; siSnapH = r.Bottom - r.Top; siSnapSizeHwnd = h.ToInt64();
                    }
                }
                catch { }
                finally { System.Threading.Interlocked.Exchange(ref siSnapBusy, 0); }
            });
        }

        static void GetSystemInfo(int excludePid)
        {
            var power = SystemInformation.PowerStatus;
            int batteryPct = (int)Math.Round(power.BatteryLifePercent * 100);
            if (batteryPct > 100 || batteryPct < 0) batteryPct = 100;
            bool isCharging = power.PowerLineStatus == PowerLineStatus.Online;
            bool hasBattery = (power.BatteryChargeStatus & BatteryChargeStatus.NoSystemBattery) == 0;

            var mem = new MEMORYSTATUSEX();
            GlobalMemoryStatusEx(mem);

            // 回收站要把每个盘的回收站都翻一遍（盘多、有移动硬盘 / 网络盘的电脑上很慢），只用来决定废纸篓空 / 满：3 秒查一次
            if ((DateTime.UtcNow - siRecycleAt).TotalSeconds >= 3 || siRecycle < 0) { siRecycle = RecycleBinCount(); siRecycleAt = DateTime.UtcNow; }
            long recycleItems = siRecycle;

            try { RefreshNetState(); } catch { }
            string fgApp = "访达";
            string fgProcess = "explorer";
            string fgPath = "";
            string fgTitle = "";
            string fgHwnd = "";
            string fgSnap = "";
            string fgClass = "";
            bool isFullscreen = false;
            bool isOverlay = false;
            bool fgMaximized = false;
            bool fgSelf = false; // 前台是 MacGlass 自己的窗口（菜单栏、灵动岛、Dock…）
            int fgLeft = 0, fgTop = 0, fgRight = 0, fgBottom = 0;

            try
            {
                IntPtr fg = GetForegroundWindow();
                if (fg != IntPtr.Zero)
                {
                    isFullscreen = IsForegroundFullscreen(fg, excludePid);
                    isOverlay = IsScreenshotOverlay(fg, excludePid);
                    uint pid;
                    GetWindowThreadProcessId(fg, out pid);
                    ProcInfo fgInfo = GetProcInfo(pid);
                    bool fgUwp = fgInfo.Name.Equals("ApplicationFrameHost", StringComparison.OrdinalIgnoreCase);
                    pid = ResolveAppPid(fg, pid, ref fgInfo);
                    fgSelf = excludePid > 0 && pid == (uint)excludePid;
                    {
                        // "Minimize all" leaves the foreground on a minimized window: treat that as the desktop (Finder), like macOS
                        if (!fgInfo.Name.Equals("electron", StringComparison.OrdinalIgnoreCase) && (excludePid <= 0 || pid != (uint)excludePid) && !IsIconic(fg))
                        {
                            fgApp = fgUwp ? GetWindowTitleText(fg) : fgInfo.AppName;
                            fgProcess = fgInfo.Name;
                            fgPath = fgInfo.Path ?? "";
                            fgHwnd = fg.ToInt64().ToString();
                            fgMaximized = IsZoomed(fg);
                            // 前台是对话框 / 弹出窗口（「打开文件」、设置小窗、右键菜单…）：看它属于的那个主窗口。
                            // 主窗口铺满屏幕时照样算最大化 / 全屏，菜单栏和程序坞不会因为弹了个对话框就冒出来
                            if (!fgMaximized && !isFullscreen)
                            {
                                IntPtr owner = fg;
                                for (int k = 0; k < 6; k++)
                                {
                                    IntPtr o = GetWindow(owner, 4 /* GW_OWNER */);
                                    if (o == IntPtr.Zero) break;
                                    owner = o;
                                }
                                if (owner != IntPtr.Zero && owner != fg && IsWindowVisible(owner) && !IsIconic(owner))
                                {
                                    if (IsZoomed(owner)) fgMaximized = true;
                                    else if (IsForegroundFullscreen(owner, excludePid)) isFullscreen = true;
                                }
                            }
                            RECT fgR, fgWin;
                            if (GetVisibleRect(fg, out fgR, out fgWin))
                            {
                                fgLeft = fgR.Left;
                                fgTop = fgR.Top;
                                fgRight = fgR.Right;
                                fgBottom = fgR.Bottom;
                            }
                            int len = GetWindowTextLength(fg);
                            if (len > 0)
                            {
                                var sb = new StringBuilder(len + 1);
                                GetWindowText(fg, sb, sb.Capacity);
                                fgTitle = sb.ToString();
                            }
                            fgClass = GetWindowClassName(fg);
                            // 最大化的窗口也截（铺满整屏的「最大化」以前被当成全屏不截，最小化时就没有神奇效果）；真全屏的视频、游戏不截
                            if ((!isFullscreen || IsZoomed(fg)) && !IsIconic(fg))
                            {
                                string snap = Path.Combine(ThumbCacheDir, "genie-fg-" + fg.ToInt64().ToString() + ".jpg");
                                // 前台窗口最多 5 秒截一次：点标题栏右上角时鼠标钩子还会马上补截一张最新的
                                double age = File.Exists(snap) ? (DateTime.UtcNow - File.GetLastWriteTimeUtc(snap)).TotalMilliseconds : 1e9;
                                // 上次截完以后没碰过键盘鼠标：画面多半没变，15 秒内不重截（每 2.5 秒截一张整窗 + 压 JPEG，配置低的电脑、4K 屏上一直占着 CPU）
                                uint inputAt = SiLastInput();
                                long fgKey = fg.ToInt64();
                                bool idleSame = fgKey == siSnapHwnd && inputAt == siSnapInput && age < 25000;
                                // 截完以后窗口改过大小：那张图对不上了（神奇效果会拉伸），不用它，马上重截
                                RECT nowVis, nowWin;
                                bool sizeOk = GetVisibleRect(fg, out nowVis, out nowWin) && siSnapSizeHwnd == fgKey
                                    && Math.Abs((nowVis.Right - nowVis.Left) - siSnapW) <= 4 && Math.Abs((nowVis.Bottom - nowVis.Top) - siSnapH) <= 4;
                                bool fresh = sizeOk && (age < 12000 || idleSame); // 12 秒兜底一张，减少对重负载/GPU 软件的 PrintWindow 干扰
                                // 截图放到后台线程：PrintWindow 要等那个软件配合画一帧，软件一忙 / 卡住，这次查询就被拖住，
                                // 菜单栏、程序坞跟着顿（和是哪个软件无关）。这里只用已经截好的那张（30 秒内、大小对得上的）
                                if (!fresh && !IsHungAppWindow(fg)) { siSnapHwnd = fgKey; siSnapInput = inputAt; SiSnapAsync(fg, snap); }
                                if (age < 30000 && sizeOk) fgSnap = snap;
                            }
                        }
                    }
                }
            }
            catch { }

            POINT pt;
            GetCursorPos(out pt);

            // 菜单栏底下实际盖着的窗口（见 win32-bridge-topcover.cs）：前台是浮层 / 桌面 / MacGlass 自己时，靠它判断要不要收起菜单栏和程序坞
            bool barCoverMax = false, barCoverFs = false;
            string barCoverHwnd = "";
            int bcL = 0, bcT = 0, bcR = 0, bcB = 0;
            try
            {
                IntPtr fgw = GetForegroundWindow();
                string fc = fgw == IntPtr.Zero ? "" : GetWindowClassName(fgw);
                IntPtr mon = fgw != IntPtr.Zero && fc != "Progman" && fc != "WorkerW" && !fgSelf ? MonitorFromWindow(fgw, MONITOR_DEFAULTTONEAREST) : TcMonFromPoint(pt, MONITOR_DEFAULTTONEAREST);
                IntPtr cov = TopWindowUnderBar(mon, excludePid);
                if (cov != IntPtr.Zero)
                {
                    barCoverMax = IsZoomed(cov);
                    barCoverFs = !barCoverMax && IsForegroundFullscreen(cov, excludePid);
                    barCoverHwnd = cov.ToInt64().ToString();
                    RECT cvis, cwin;
                    if (GetVisibleRect(cov, out cvis, out cwin)) { bcL = cvis.Left; bcT = cvis.Top; bcR = cvis.Right; bcB = cvis.Bottom; }
                }
            }
            catch { }

            var info = new Dictionary<string, object>
            {
                { "barCoverMax", barCoverMax },
                { "barCoverHwnd", barCoverHwnd },
                { "barCoverRect", new Dictionary<string, object> { { "left", bcL }, { "top", bcT }, { "right", bcR }, { "bottom", bcB } } },
                { "barCoverFs", barCoverFs },
                { "batteryPercent", batteryPct },
                { "isCharging", isCharging },
                { "hasBattery", hasBattery },
                { "memoryLoad", mem.dwMemoryLoad },
                { "memTotalMb", (long)(mem.ullTotalPhys / (1024UL * 1024UL)) },
                { "memAvailMb", (long)(mem.ullAvailPhys / (1024UL * 1024UL)) },
                { "recycleCount", recycleItems },
                { "foregroundApp", fgApp },
                { "foregroundProcess", fgProcess },
                { "foregroundPath", fgPath },
                { "isOverlay", isOverlay },
                { "hasWifi", netHasWifi },
                { "wifi", netWifiOn },
                { "wifiName", netSsid },
                { "hasBluetooth", netHasBt },
                { "bluetooth", netBtOn },
                { "foregroundTitle", fgTitle },
                { "foregroundHwnd", fgHwnd },
                { "fgRect", new Dictionary<string, int> { { "left", fgLeft }, { "top", fgTop }, { "right", fgRight }, { "bottom", fgBottom } } },
                { "isFullscreen", isFullscreen },
                { "fgMaximized", fgMaximized },
                { "fgSelf", fgSelf },
                { "fgSnap", fgSnap },
                { "fgClass", fgClass },
                { "cursorX", pt.X },
                { "cursorY", pt.Y }
            };
            Console.WriteLine(Json.Serialize(info));
        }

        static void SendMediaKey(string action)
        {
            byte vk = 0xB3;
            switch (action)
            {
                case "playpause": vk = 0xB3; break;
                case "next": vk = 0xB0; break;
                case "prev": vk = 0xB1; break;
                case "volup": vk = 0xAF; break;
                case "voldown": vk = 0xAE; break;
                case "mute": vk = 0xAD; break;
            }
            keybd_event(vk, 0, 0, MG_KEY_MARK);
            keybd_event(vk, 0, KEYEVENTF_KEYUP, MG_KEY_MARK);
        }

        static void CollectLnkFiles(string dir, List<string> acc)
        {
            try { acc.AddRange(Directory.GetFiles(dir, "*.lnk")); } catch { }
            try
            {
                foreach (var sub in Directory.GetDirectories(dir)) CollectLnkFiles(sub, acc);
            }
            catch { }
        }

        static void ListInstalledApps()
        {
            var results = new List<Dictionary<string, object>>();
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            string[] dirs = new[]
            {
                Environment.GetFolderPath(Environment.SpecialFolder.CommonStartMenu),
                Environment.GetFolderPath(Environment.SpecialFolder.StartMenu),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), @"Microsoft\Windows\Start Menu\Programs"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), @"Microsoft\Windows\Start Menu\Programs")
            };

            foreach (var dir in dirs)
            {
                if (string.IsNullOrEmpty(dir) || !Directory.Exists(dir)) continue;
                var files = new List<string>();
                CollectLnkFiles(dir, files);
                foreach (var file in files)
                {
                    string name = Path.GetFileNameWithoutExtension(file);
                    if (name.IndexOf("Uninstall", StringComparison.OrdinalIgnoreCase) >= 0 ||
                        name.IndexOf("卸载", StringComparison.OrdinalIgnoreCase) >= 0 ||
                        name.IndexOf("Help", StringComparison.OrdinalIgnoreCase) >= 0 ||
                        name.IndexOf("README", StringComparison.OrdinalIgnoreCase) >= 0)
                        continue;
                    if (seen.Add(name))
                    {
                        results.Add(new Dictionary<string, object>
                        {
                            { "name", name },
                            { "path", file }
                        });
                    }
                }
            }
            Console.WriteLine(Json.Serialize(results));
        }
    }
}
