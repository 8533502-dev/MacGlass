using System;
using System.Runtime.InteropServices;

namespace MacGlassBridge
{
    partial class Program
    {
        // 挪别的程序的窗口前，先切到「和那个窗口一样的 DPI 坐标模式」，挪完再切回来。
        // 不这样做的话：老程序（不感知 DPI 的，比如很多 WinForms 软件）的窗口跨在缩放不同的两块屏上时，
        // 我们按物理像素给的坐标会被系统按另一块屏的缩放换算一遍，窗口一挪就往旁边跳几百像素（实测主屏 100%、副屏 125%：往左跳 510）
        static class DpiCtx
        {
            [DllImport("user32.dll")] static extern IntPtr GetWindowDpiAwarenessContext(IntPtr h);
            [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
            [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr h);
            [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h, uint f);
            [DllImport("shcore.dll")] static extern int GetDpiForMonitor(IntPtr m, int type, out uint x, out uint y);

            // 返回切换前的模式（之后交给 Leave）；系统太老没有这些接口就什么都不做
            public static IntPtr Enter(IntPtr h)
            {
                try
                {
                    IntPtr ctx = GetWindowDpiAwarenessContext(h);
                    if (ctx == IntPtr.Zero) return IntPtr.Zero;
                    return SetThreadDpiAwarenessContext(ctx);
                }
                catch { return IntPtr.Zero; }
            }

            public static void Leave(IntPtr old)
            {
                if (old == IntPtr.Zero) return;
                try { SetThreadDpiAwarenessContext(old); } catch { }
            }

            // 这个窗口的「1 个自己的坐标单位」= 多少物理像素（感知 DPI 的程序是 1；不感知的在 125% 屏上是 1.25）。要在 Enter 之前调用
            public static double PhysPerUnit(IntPtr h)
            {
                try
                {
                    uint wd = GetDpiForWindow(h);
                    uint mx, my;
                    if (wd == 0 || GetDpiForMonitor(MonitorFromWindow(h, 2), 0, out mx, out my) != 0 || mx == 0) return 1;
                    return (double)mx / wd;
                }
                catch { return 1; }
            }
        }
    }
}
