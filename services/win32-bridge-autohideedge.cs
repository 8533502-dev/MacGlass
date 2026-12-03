using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

namespace MacGlassBridge
{
    partial class Program
    {
        // 最大化窗口底下那条 2 像素的壁纸缝：
        // 任务栏设成「自动隐藏」后，资源管理器会在屏幕那条边登记一个「自动隐藏栏」。
        // Chrome、Edge、VS Code、Windows Terminal 这类自己画边框的软件一查到这条登记，最大化时就故意空出 2 像素，留给任务栏弹出来用，
        // 结果底下透出一条壁纸。任务栏已经被我们藏起来了，这个登记没用，所以把它撤掉，并记下来，恢复任务栏时再登记回去。
        static class AutoHideEdge
        {
            [StructLayout(LayoutKind.Sequential)]
            struct R { public int L, T, Rt, B; }

            [StructLayout(LayoutKind.Sequential)]
            struct ABD { public int cbSize; public IntPtr hWnd; public uint cb; public uint uEdge; public R rc; public IntPtr lParam; }

            [StructLayout(LayoutKind.Sequential)]
            struct MI { public int cbSize; public R rcMonitor; public R rcWork; public uint dwFlags; }

            delegate bool MonProc(IntPtr hMon, IntPtr hdc, ref R rc, IntPtr data);
            delegate bool WndProc2(IntPtr h, IntPtr l);

            [DllImport("shell32.dll")] static extern IntPtr SHAppBarMessage(uint msg, ref ABD d);
            [DllImport("user32.dll")] static extern bool EnumDisplayMonitors(IntPtr hdc, IntPtr clip, MonProc proc, IntPtr data);
            [DllImport("user32.dll")] static extern bool GetMonitorInfoW(IntPtr hMon, ref MI mi);
            [DllImport("user32.dll")] static extern bool EnumWindows(WndProc2 proc, IntPtr l);
            [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
            [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
            [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
            [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr h, StringBuilder s, int n);
            [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);

            const uint ABM_GETAUTOHIDEBAREX = 0x0B, ABM_SETAUTOHIDEBAREX = 0x0C;

            static string StateFile()
            {
                return Path.Combine(Path.GetTempPath(), "macglass-autohide-edges.txt");
            }

            static List<R> Monitors()
            {
                var list = new List<R>();
                EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, delegate (IntPtr hMon, IntPtr hdc, ref R rc, IntPtr data)
                {
                    var mi = new MI(); mi.cbSize = Marshal.SizeOf(typeof(MI));
                    if (GetMonitorInfoW(hMon, ref mi)) list.Add(mi.rcMonitor);
                    return true;
                }, IntPtr.Zero);
                return list;
            }

            static ABD Make(IntPtr h, uint edge, R mon, bool on)
            {
                var d = new ABD();
                d.cbSize = Marshal.SizeOf(typeof(ABD));
                d.hWnd = h; d.uEdge = edge; d.rc = mon; d.lParam = (IntPtr)(on ? 1 : 0);
                return d;
            }

            static bool IsTaskbar(IntPtr h)
            {
                var sb = new StringBuilder(64);
                GetClassNameW(h, sb, 64);
                string c = sb.ToString();
                return c == "Shell_TrayWnd" || c == "Shell_SecondaryTrayWnd";
            }

            // 撤掉所有屏幕上任务栏的「自动隐藏栏」登记。返回撤掉了几个；撤掉了就让最大化窗口重新算一次边框，立刻铺满
            public static int Release()
            {
                int n = 0;
                var lines = new List<string>();
                foreach (var mon in Monitors())
                {
                    for (uint edge = 0; edge < 4; edge++)
                    {
                        var q = Make(IntPtr.Zero, edge, mon, false);
                        IntPtr h = SHAppBarMessage(ABM_GETAUTOHIDEBAREX, ref q);
                        if (h == IntPtr.Zero || !IsTaskbar(h)) continue;
                        var d = Make(h, edge, mon, false);
                        if (SHAppBarMessage(ABM_SETAUTOHIDEBAREX, ref d) != IntPtr.Zero)
                        {
                            n++;
                            lines.Add(h.ToInt64() + " " + edge + " " + mon.L + " " + mon.T + " " + mon.Rt + " " + mon.B);
                        }
                    }
                }
                if (n > 0)
                {
                    try
                    {
                        // 追加：资源管理器重启后登记的新窗口也要记下，恢复时逐个登记回去
                        File.AppendAllText(StateFile(), string.Join("\n", lines.ToArray()) + "\n");
                    }
                    catch { }
                    NudgeMaximized();
                }
                return n;
            }

            // 按记录把登记还回去（任务栏原来就是自动隐藏时，别的软件才能照旧在底边给它留位置）
            public static int Restore()
            {
                int n = 0;
                string f = StateFile();
                string[] lines;
                try { lines = File.Exists(f) ? File.ReadAllLines(f) : new string[0]; } catch { return 0; }
                var done = new HashSet<string>();
                for (int i = lines.Length - 1; i >= 0; i--)
                {
                    var p = lines[i].Trim().Split(' ');
                    if (p.Length != 6) continue;
                    string key = p[1] + " " + p[2] + " " + p[3] + " " + p[4] + " " + p[5];
                    if (done.Contains(key)) continue; // 同一屏同一条边只认最新的那个窗口
                    done.Add(key);
                    try
                    {
                        IntPtr h = (IntPtr)long.Parse(p[0]);
                        if (!IsWindow(h) || !IsTaskbar(h)) continue;
                        var mon = new R { L = int.Parse(p[2]), T = int.Parse(p[3]), Rt = int.Parse(p[4]), B = int.Parse(p[5]) };
                        var d = Make(h, uint.Parse(p[1]), mon, true);
                        if (SHAppBarMessage(ABM_SETAUTOHIDEBAREX, ref d) != IntPtr.Zero) n++;
                    }
                    catch { }
                }
                try { File.Delete(f); } catch { }
                if (n > 0) NudgeMaximized();
                return n;
            }

            static void NudgeMaximized()
            {
                var wins = new List<IntPtr>();
                EnumWindows(delegate (IntPtr h, IntPtr l)
                {
                    if (IsWindowVisible(h) && IsZoomed(h)) wins.Add(h);
                    return true;
                }, IntPtr.Zero);
                // SWP_FRAMECHANGED | NOSIZE | NOMOVE | NOZORDER | NOACTIVATE | ASYNCWINDOWPOS：不改位置，只让窗口重新算一次非客户区
                foreach (var h in wins) SetWindowPos(h, IntPtr.Zero, 0, 0, 0, 0, 0x0037 | 0x4000);
            }
        }
    }
}
