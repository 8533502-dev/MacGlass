using System;
using System.Runtime.InteropServices;

namespace MacGlassBridge
{
    // 全屏 / 游戏识别的补充（IsForegroundFullscreen 用）：
    //   1. 客户区盖满整块屏：无边框游戏的窗口常带几像素看不见的缩放边框、或者比屏幕大一点，窗口矩形和屏幕对不上，但能画东西的那块是整块屏
    //   2. 鼠标被前台程序锁在一块区域里（ClipCursor）：游戏（全屏、无边框、窗口化都一样）都会这么做，这时碰屏幕边缘不该弹出任何东西
    partial class Program
    {
        [StructLayout(LayoutKind.Sequential)] struct GfRect { public int L, T, R, B; }
        [StructLayout(LayoutKind.Sequential)] struct GfPt { public int X, Y; }
        [DllImport("user32.dll", EntryPoint = "GetClientRect")] static extern bool GfClientRect(IntPtr h, out GfRect r);
        [DllImport("user32.dll", EntryPoint = "ClientToScreen")] static extern bool GfClientToScreen(IntPtr h, ref GfPt p);
        [DllImport("user32.dll", EntryPoint = "GetClipCursor")] static extern bool GfGetClip(out GfRect r);
        [DllImport("user32.dll", EntryPoint = "GetSystemMetrics")] static extern int GfMetric(int i);

        static bool ClientCoversMonitor(IntPtr h, int monL, int monT, int monR, int monB)
        {
            GfRect c;
            if (!GfClientRect(h, out c)) return false;
            var p = new GfPt();
            if (!GfClientToScreen(h, ref p)) return false;
            const int tol = 1;
            return p.X <= monL + tol && p.Y <= monT + tol && p.X + c.R >= monR - tol && p.Y + c.B >= monB - tol;
        }

        [DllImport("user32.dll", EntryPoint = "GetWindowRect")] static extern bool GfWinRect(IntPtr h, out GfRect r);
        // 鼠标被锁在比整个桌面小的一块里，而且这块在前台窗口里面（GetClipCursor 没锁的时候返回整个虚拟屏幕）
        static bool PointerClippedTo(IntPtr fg)
        {
            GfRect r, w;
            if (!GfGetClip(out r) || !GfWinRect(fg, out w)) return false;
            const int pad = 16;
            if (r.L < w.L - pad || r.T < w.T - pad || r.R > w.R + pad || r.B > w.B + pad) return false;
            int vx = GfMetric(76), vy = GfMetric(77), vw = GfMetric(78), vh = GfMetric(79); // SM_X/Y/CX/CYVIRTUALSCREEN
            if (vw <= 0 || vh <= 0) return false;
            bool full = r.L <= vx && r.T <= vy && r.R >= vx + vw && r.B >= vy + vh;
            return !full && (r.R - r.L) > 50 && (r.B - r.T) > 50;
        }
    }
}
