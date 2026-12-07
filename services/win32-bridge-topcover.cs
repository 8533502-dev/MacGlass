using System;
using System.Runtime.InteropServices;
using System.Text;

namespace MacGlassBridge
{
    // 菜单栏底下实际盖着的是不是一个最大化 / 全屏的窗口。
    // 只看「前台窗口」不可靠：前台可能是透明浮层（剪贴板同步、截图工具这类一闪而过的全屏透明窗口）、桌面、MacGlass 自己，
    // 这时 Chrome 明明最大化着铺满屏幕，菜单栏却以为没有最大化窗口，照常显示、和 Chrome 的标签栏叠在一起。
    // 规则：按叠放顺序从上往下，找第一个碰到这块屏顶部那一条（菜单栏的位置）的「真正的应用窗口」，看它是不是最大化 / 全屏。
    partial class Program
    {
        [DllImport("user32.dll", EntryPoint = "GetLayeredWindowAttributes")] static extern bool TcLayered(IntPtr h, out uint key, out byte alpha, out uint flags);
        [DllImport("user32.dll", EntryPoint = "GetClassNameW", CharSet = CharSet.Unicode)] static extern int TcClass(IntPtr h, StringBuilder sb, int n);
        [DllImport("user32.dll", EntryPoint = "MonitorFromPoint")] static extern IntPtr TcMonFromPoint(POINT pt, uint flags);
        [DllImport("shcore.dll", EntryPoint = "GetDpiForMonitor")] static extern int TcDpi(IntPtr m, int type, out uint x, out uint y);

        // mon：哪块屏（MonitorFromWindow / MonitorFromPoint 的结果）。返回找到的窗口，没有返回 IntPtr.Zero
        static IntPtr TopWindowUnderBar(IntPtr mon, int excludePid)
        {
            var mi = new MONITORINFO { cbSize = Marshal.SizeOf(typeof(MONITORINFO)) };
            if (mon == IntPtr.Zero || !GetMonitorInfo(mon, ref mi)) return IntPtr.Zero;
            int top = mi.rcMonitor.Top, left = mi.rcMonitor.Left, right = mi.rcMonitor.Right;
            // 菜单栏那一条（物理像素）：菜单栏 24 DIP × 这块屏的缩放 + 余量（以前写死 40，缩放 ≥ 200% 时最大化窗口顶在 40 以下被漏掉）
            double scale = 1;
            try { uint dx, dy; if (TcDpi(mon, 0, out dx, out dy) == 0 && dx >= 48) scale = dx / 96.0; } catch { }
            int strip = top + Math.Max(40, (int)Math.Ceiling(24 * scale) + 16);
            IntPtr found = IntPtr.Zero;
            IntPtr fgNow = GetForegroundWindow();
            EnumWindows((h, l) =>
            {
                try
                {
                    if (!IsWindowVisible(h) || IsIconic(h)) return true;
                    int cl = 0;
                    DwmGetWindowAttribute(h, DWMWA_CLOAKED, out cl, 4);
                    if (cl != 0) return true;
                    uint pid;
                    GetWindowThreadProcessId(h, out pid);
                    if (excludePid > 0 && pid == (uint)excludePid) return true;
                    var sb = new StringBuilder(64);
                    TcClass(h, sb, 64);
                    string c = sb.ToString();
                    if (c == "Progman" || c == "WorkerW" || c == "Shell_TrayWnd" || c == "Shell_SecondaryTrayWnd" || c == "#32768" ||
                        c == "tooltips_class32" || c == "NotifyIconOverflowWindow" || c == "TopLevelWindowForOverflowXamlIsland" ||
                        c == "Xaml_WindowedPopupClass" || c == "SysShadow") return true;
                    int ex = GetWindowLong(h, GWL_EXSTYLE);
                    int st = GetWindowLong(h, GWL_STYLE);
                    if ((ex & 0x00000020 /* WS_EX_TRANSPARENT */) != 0) return true; // 点得穿的浮层
                    if ((ex & 0x08000000 /* WS_EX_NOACTIVATE */) != 0 && (st & WS_CAPTION) != WS_CAPTION) return true; // 提示、浮条
                    uint key; byte alpha; uint flags;
                    if ((ex & 0x00080000 /* WS_EX_LAYERED */) != 0 && TcLayered(h, out key, out alpha, out flags) && (flags & 2) != 0 && alpha < 16) return true; // 全透明
                    bool zoomed = IsZoomed(h);
                    if ((ex & WS_EX_TOOLWINDOW) != 0 && !zoomed) return true; // 工具小窗
                    RECT r;
                    if (!GetWindowRect(h, out r)) return true;
                    if (r.Right - r.Left < 160 || r.Bottom - r.Top < 120) return true;
                    if (r.Right <= left || r.Left >= right || r.Top >= strip || r.Bottom <= top) return true; // 没碰到这块屏的菜单栏那一条
                    // 没有标题栏、没最大化、也不是盖满整屏的弹窗（下拉菜单、气泡）：不算
                    bool covers = r.Left <= left + 2 && r.Right >= right - 2 && r.Top <= top + 2 && r.Bottom >= mi.rcMonitor.Bottom - 2;
                    if (!zoomed && (st & WS_CAPTION) != WS_CAPTION && !covers) return true;
                    // 盖满整屏、没标题栏、没最大化、又不是全屏程序：透明浮层，往下接着找
                    if (covers && !zoomed && (st & WS_CAPTION) != WS_CAPTION && !IsForegroundFullscreen(h, excludePid)) return true;
                    // 盖满整屏、置顶、却不是正在用的那个窗口（也不属于它）：剪贴板同步 / 拖放 / 截图这类透明浮层
                    // （Chromium / Electron 的透明窗口不带 WS_EX_LAYERED，样式上和真窗口一样，只能这样认）。
                    // 真正在玩的全屏游戏、看的全屏视频一定是前台窗口，不受影响
                    if (covers && !zoomed && (ex & 0x00000008 /* WS_EX_TOPMOST */) != 0 && fgNow != IntPtr.Zero && h != fgNow && GetAncestor(h, 3 /* GA_ROOTOWNER */) != fgNow) return true;
                    found = h;
                    return false;
                }
                catch { return true; }
            }, IntPtr.Zero);
            return found;
        }
    }
}
