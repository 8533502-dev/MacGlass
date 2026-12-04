using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace MacGlassBridge
{
    partial class Program
    {
        // macOS Sonoma「点按墙纸以显示桌面」：所有窗口从屏幕中心往外推，各自滑到所在方向的屏幕边缘（左右上下都有），只在边上露出一条；
        // 再点墙纸（或点露出的那条）就滑回原位。原位置记在临时文件里：MacGlass 退出、崩溃后下次启动也能还回去
        // macOS 全屏时碰顶：菜单栏滑下来，窗口的标题栏也跟着往下让一格（不被菜单栏盖住）；菜单栏收回时窗口一起回去
        static class WindowShift
        {
            [StructLayout(LayoutKind.Sequential)] struct R { public int L, T, Rt, B; }
            [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
            [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
            [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out R r);
            [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint f);
            [DllImport("winmm.dll")] static extern uint timeBeginPeriod(uint p);
            [DllImport("winmm.dll")] static extern uint timeEndPeriod(uint p);

            // 把窗口竖直平移 dy（减速停下，和菜单栏的滑动曲线一样）。只动最大化的窗口
            public static string Run(IntPtr h, int dy, int ms)
            {
                if (!IsWindow(h)) return "gone";
                if (!IsZoomed(h)) return "not-max";
                if (dy == 0) return "same";
                // 按这个窗口自己的坐标模式来挪（不然跨在缩放不同的两块屏上的老程序会往旁边跳），平移量也换成它的单位
                double ppu = DpiCtx.PhysPerUnit(h); // 先在我们自己的（真实 DPI）模式下算比例：切到老程序的模式后系统给的 DPI 也是假的
                IntPtr oldCtx = DpiCtx.Enter(h);
                try
                {
                R r; if (!GetWindowRect(h, out r)) return "rect";
                dy = (int)Math.Round(dy / ppu);
                int fromY = r.T, toY = r.T + dy;
                timeBeginPeriod(1);
                try
                {
                    var sw = Stopwatch.StartNew();
                    while (true)
                    {
                        double t = ms <= 0 ? 1 : Math.Min(1.0, sw.Elapsed.TotalMilliseconds / ms);
                        double e = 1 - Math.Pow(1 - t, 3);
                        int y = (int)Math.Round(fromY + (toY - fromY) * e);
                        SetWindowPos(h, IntPtr.Zero, r.L, y, 0, 0, 0x1 | 0x4 | 0x10 | 0x200 | 0x4000);
                        if (t >= 1.0) break;
                        Thread.Sleep(7);
                    }
                }
                finally { timeEndPeriod(1); }
                return "ok";
                }
                finally { DpiCtx.Leave(oldCtx); }
            }
        }

        static class RevealDesktop
        {
            [StructLayout(LayoutKind.Sequential)] struct R { public int L, T, Rt, B; }
            [StructLayout(LayoutKind.Sequential)] struct MI { public int cbSize; public R rcMonitor; public R rcWork; public uint dwFlags; }
            delegate bool EnumProc(IntPtr h, IntPtr l);

            [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, IntPtr l);
            [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
            [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
            [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
            [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
            [DllImport("user32.dll")] static extern int GetWindowLongW(IntPtr h, int idx);
            [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out R r);
            [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
            [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr h, StringBuilder s, int n);
            [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h, uint flags);
            [DllImport("user32.dll")] static extern bool GetMonitorInfoW(IntPtr m, ref MI mi);
            [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint f);
            [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr h);
            [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int v, int size);
            [StructLayout(LayoutKind.Sequential)] struct PT { public int X, Y; }
            [StructLayout(LayoutKind.Sequential)] struct WP { public int length, flags, showCmd; public PT min, max; public R normal; }
            [DllImport("user32.dll")] static extern bool GetWindowPlacement(IntPtr h, ref WP wp);
            [DllImport("user32.dll")] static extern bool SetWindowPlacement(IntPtr h, ref WP wp);
            [DllImport("winmm.dll")] static extern uint timeBeginPeriod(uint p);
            [DllImport("winmm.dll")] static extern uint timeEndPeriod(uint p);

            const uint SWP_NOSIZE = 0x1, SWP_NOZORDER = 0x4, SWP_NOACTIVATE = 0x10, SWP_ASYNC = 0x4000, SWP_NOOWNERZORDER = 0x200;

            class Item { public IntPtr H; public int X, Y, ToX, ToY; public int UX, UY, UToX, UToY; }

            static string StateFile() { return Path.Combine(Path.GetTempPath(), "macglass-reveal.txt"); }

            public static bool IsOn() { return File.Exists(StateFile()); }

            static bool Eligible(IntPtr h, HashSet<uint> skipPids)
            {
                if (!IsWindowVisible(h) || IsIconic(h)) return false;
                if (GetWindow(h, 4 /* GW_OWNER */) != IntPtr.Zero) return false;
                int ex = GetWindowLongW(h, -20), st = GetWindowLongW(h, -16);
                if ((ex & 0x80 /* WS_EX_TOOLWINDOW */) != 0 && (ex & 0x40000 /* WS_EX_APPWINDOW */) == 0) return false;
                if ((st & 0x00C00000 /* WS_CAPTION */) == 0 && (ex & 0x40000) == 0) return false;
                int cloaked;
                if (DwmGetWindowAttribute(h, 14 /* DWMWA_CLOAKED */, out cloaked, 4) == 0 && cloaked != 0) return false;
                uint pid; GetWindowThreadProcessId(h, out pid);
                if (skipPids.Contains(pid)) return false;
                var sb = new StringBuilder(64); GetClassNameW(h, sb, 64);
                string c = sb.ToString();
                if (c == "Progman" || c == "WorkerW" || c == "Shell_TrayWnd" || c == "Shell_SecondaryTrayWnd") return false;
                R r; if (!GetWindowRect(h, out r)) return false;
                return r.Rt - r.L > 40 && r.B - r.T > 40;
            }

            // MacGlass 自己的进程（菜单栏、程序坞……）不动
            static HashSet<uint> OwnPids()
            {
                var set = new HashSet<uint>();
                set.Add((uint)Process.GetCurrentProcess().Id);
                try { foreach (var p in Process.GetProcessesByName("MacGlass Shell")) set.Add((uint)p.Id); } catch { }
                return set;
            }

            delegate bool MonEnum(IntPtr m, IntPtr dc, ref R rc, IntPtr d);
            [DllImport("user32.dll")] static extern bool EnumDisplayMonitors(IntPtr dc, IntPtr clip, MonEnum f, IntPtr d);

            static List<R> AllMonitors()
            {
                var list = new List<R>();
                EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, delegate (IntPtr hm, IntPtr dc, ref R rc, IntPtr d)
                {
                    var mi = new MI(); mi.cbSize = Marshal.SizeOf(typeof(MI));
                    if (GetMonitorInfoW(hm, ref mi)) list.Add(mi.rcMonitor);
                    return true;
                }, IntPtr.Zero);
                return list;
            }

            // 这块屏的左 / 右 / 下边是不是紧挨着另一块屏（推过去窗口就跑到别的屏上了）
            static bool Blocked(List<R> mons, R m, int side)
            {
                foreach (var o in mons)
                {
                    if (o.L == m.L && o.T == m.T && o.Rt == m.Rt && o.B == m.B) continue;
                    bool vOverlap = o.T < m.B && o.B > m.T, hOverlap = o.L < m.Rt && o.Rt > m.L;
                    if (side == 0 && o.Rt == m.L && vOverlap) return true;
                    if (side == 1 && o.L == m.Rt && vOverlap) return true;
                    if (side == 2 && o.T == m.B && hOverlap) return true;
                    if (side == 3 && o.B == m.T && hOverlap) return true;
                }
                return false;
            }

            public static int On()
            {
                if (IsOn()) return 0;
                var skip = OwnPids();
                var mons = AllMonitors();
                var items = new List<Item>();
                // 每块屏上已经往左 / 往右推了几个：正好在中间的窗口（最大化、居中的）左右轮流分开，不会全挤到一边
                var balance = new Dictionary<string, int[]>();
                EnumWindows(delegate (IntPtr h, IntPtr l)
                {
                    if (!Eligible(h, skip)) return true;
                    R r; GetWindowRect(h, out r);
                    var mi = new MI(); mi.cbSize = Marshal.SizeOf(typeof(MI));
                    if (!GetMonitorInfoW(MonitorFromWindow(h, 2 /* NEAREST */), ref mi)) return true;
                    R m = mi.rcMonitor;
                    uint dpi = 96; try { dpi = GetDpiForWindow(h); } catch { }
                    if (dpi == 0) dpi = 96;
                    int peek = (int)Math.Round(40.0 * dpi / 96.0); // 边上露出的那一条
                    int bar = (int)Math.Round(25.0 * dpi / 96.0);  // 往上推时露出的那条要在菜单栏下面
                    int w = r.Rt - r.L, hh = r.B - r.T;
                    double nx = ((r.L + r.Rt) / 2.0 - (m.L + m.Rt) / 2.0) / Math.Max(1.0, (m.Rt - m.L) / 2.0);
                    double ny = ((r.T + r.B) / 2.0 - (m.T + m.B) / 2.0) / Math.Max(1.0, (m.B - m.T) / 2.0);
                    bool[] ok = { !Blocked(mons, m, 0), !Blocked(mons, m, 1), !Blocked(mons, m, 2), !Blocked(mons, m, 3) };
                    string key = m.L + "," + m.T;
                    int[] bal; if (!balance.TryGetValue(key, out bal)) { bal = new int[4]; balance[key] = bal; }
                    // 0 左 1 右 2 下 3 上：从屏幕中心往外，偏哪边多就往哪边
                    int side = -1;
                    if (Math.Abs(nx) < 0.12 && Math.Abs(ny) < 0.12)
                    {
                        // 正好在中间（最大化、居中）：在能去的方向里轮流分，左右能去就只分左右
                        var cands = new List<int>();
                        if (ok[0]) cands.Add(0);
                        if (ok[1]) cands.Add(1);
                        if (cands.Count < 2) { if (ok[3]) cands.Add(3); if (ok[2]) cands.Add(2); }
                        foreach (int c in cands) if (side < 0 || bal[c] < bal[side]) side = c;
                    }
                    else
                    {
                        int vert = Math.Abs(ny) < 0.05 ? (bal[3] <= bal[2] ? 3 : 2) : (ny < 0 ? 3 : 2);
                        int horz = Math.Abs(nx) < 0.05 ? (bal[0] <= bal[1] ? 0 : 1) : (nx < 0 ? 0 : 1);
                        // 那边挨着别的屏（推过去就跑到那块屏上了）：先改往上 / 下（或左 / 右），最后才推到对边
                        int[] order = Math.Abs(ny) > Math.Abs(nx) ? new[] { vert, horz, 5 - vert, 1 - horz } : new[] { horz, vert, 1 - horz, 5 - vert };
                        foreach (int sd in order) if (ok[sd]) { side = sd; break; }
                    }
                    if (side < 0) return true;
                    bal[side]++;
                    int toX = r.L, toY = r.T;
                    if (side == 0) toX = m.L - w + peek;
                    else if (side == 1) toX = m.Rt - peek;
                    else if (side == 2) toY = m.B - peek;
                    else toY = m.T - hh + peek + bar;
                    items.Add(new Item { H = h, X = r.L, Y = r.T, ToX = toX, ToY = toY });
                    return true;
                }, IntPtr.Zero);
                if (items.Count == 0) return 0;
                var lines = new List<string>();
                foreach (var it in items) lines.Add(it.H.ToInt64() + " " + it.X + " " + it.Y + " " + it.ToX + " " + it.ToY);
                try { File.WriteAllLines(StateFile(), lines.ToArray()); } catch { return 0; }
                Animate(items, true);
                return items.Count;
            }

            public static int Off()
            {
                string f = StateFile();
                if (!File.Exists(f)) return 0;
                var items = new List<Item>();
                try
                {
                    foreach (var line in File.ReadAllLines(f))
                    {
                        var p = line.Trim().Split(' ');
                        if (p.Length != 5) continue;
                        IntPtr h = (IntPtr)long.Parse(p[0]);
                        if (!IsWindow(h)) continue;
                        if (IsIconic(h))
                        {
                            // 推开期间被最小化了：把它「还原后的位置」挪回原处，不然从程序坞点开会在屏幕外
                            var wp = new WP(); wp.length = Marshal.SizeOf(typeof(WP));
                            if (GetWindowPlacement(h, ref wp))
                            {
                                int dx = int.Parse(p[1]) - int.Parse(p[3]), dy = int.Parse(p[2]) - int.Parse(p[4]);
                                wp.normal.L += dx; wp.normal.Rt += dx; wp.normal.T += dy; wp.normal.B += dy;
                                wp.showCmd = 2; // SW_SHOWMINIMIZED：保持最小化
                                SetWindowPlacement(h, ref wp);
                            }
                            continue;
                        }
                        R r; if (!GetWindowRect(h, out r)) continue;
                        // 从现在的位置滑回原位
                        items.Add(new Item { H = h, X = r.L, Y = r.T, ToX = int.Parse(p[1]), ToY = int.Parse(p[2]) });
                    }
                }
                catch { }
                try { File.Delete(f); } catch { }
                if (items.Count == 0) return 0;
                Animate(items, false);
                return items.Count;
            }

            // 去：缓入缓出；回：先快后慢（macOS 窗口滑回来时是减速停下的）。约 300ms，每 ~8ms 一帧
            [DllImport("dwmapi.dll")] static extern int DwmFlush();
            [DllImport("user32.dll")] static extern IntPtr BeginDeferWindowPos(int n);
            [DllImport("user32.dll")] static extern IntPtr DeferWindowPos(IntPtr hdwp, IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint f);
            [DllImport("user32.dll")] static extern bool EndDeferWindowPos(IntPtr hdwp);
            [DllImport("user32.dll")] static extern bool IsHungAppWindow(IntPtr h);
            [DllImport("user32.dll")] static extern IntPtr GetWindowDpiAwarenessContext(IntPtr h);
            [DllImport("user32.dll")] static extern int GetAwarenessFromDpiAwarenessContext(IntPtr c);

            public static string LastStats = "";

            // 逐帧挪窗口：
            // · 每一帧等系统合成完一帧（DwmFlush）再挪下一步，和屏幕刷新对齐（以前睡 8ms，和 60/144/240Hz 都对不上，步子忽大忽小）
            // · 同一种 DPI 模式的窗口一帧里一次性一起挪（DeferWindowPos），不是一个一个投递给各自的线程（各程序处理快慢不一，窗口到位参差不齐）
            // · 每个窗口按它自己的 DPI 坐标模式挪（老程序跨在缩放不同的屏上不会往旁边跳）
            // · 卡住（未响应）的窗口不参与动画，最后直接放到位，不拖累别的窗口
            static void Animate(List<Item> items, bool goingOut)
            {
                const int durMs = 300;
                // 换成每个窗口自己的坐标单位，按 DPI 模式分组
                var groups = new Dictionary<int, List<Item>>();
                var hung = new List<Item>();
                foreach (var it in items)
                {
                    if (IsHungAppWindow(it.H)) { hung.Add(it); continue; }
                    double ppu = DpiCtx.PhysPerUnit(it.H);
                    int aw = 2;
                    try { aw = GetAwarenessFromDpiAwarenessContext(GetWindowDpiAwarenessContext(it.H)); } catch { }
                    IntPtr old = DpiCtx.Enter(it.H);
                    try
                    {
                        R r;
                        if (GetWindowRect(it.H, out r))
                        {
                            int dx = (int)Math.Round((it.ToX - it.X) / ppu), dy = (int)Math.Round((it.ToY - it.Y) / ppu);
                            it.UX = r.L; it.UY = r.T; it.UToX = r.L + dx; it.UToY = r.T + dy;
                        }
                        else { it.UX = it.X; it.UY = it.Y; it.UToX = it.ToX; it.UToY = it.ToY; }
                    }
                    finally { DpiCtx.Leave(old); }
                    List<Item> g;
                    if (!groups.TryGetValue(aw, out g)) { g = new List<Item>(); groups[aw] = g; }
                    g.Add(it);
                }
                int frames = 0; double maxGap = 0, last = 0;
                timeBeginPeriod(1);
                try
                {
                    var sw = Stopwatch.StartNew();
                    while (true)
                    {
                        double now = sw.Elapsed.TotalMilliseconds;
                        if (frames > 0 && now - last > maxGap) maxGap = now - last;
                        last = now;
                        frames++;
                        double t = Math.Min(1.0, now / durMs);
                        double e = goingOut
                            ? (t < 0.5 ? 4 * t * t * t : 1 - Math.Pow(-2 * t + 2, 3) / 2)
                            : 1 - Math.Pow(1 - t, 3);
                        foreach (var kv in groups)
                        {
                            IntPtr old = DpiCtx.Enter(kv.Value[0].H);
                            try
                            {
                                IntPtr hdwp = BeginDeferWindowPos(kv.Value.Count);
                                foreach (var it in kv.Value)
                                {
                                    int x = (int)Math.Round(it.UX + (it.UToX - it.UX) * e);
                                    int y = (int)Math.Round(it.UY + (it.UToY - it.UY) * e);
                                    if (hdwp != IntPtr.Zero) hdwp = DeferWindowPos(hdwp, it.H, IntPtr.Zero, x, y, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOOWNERZORDER);
                                    if (hdwp == IntPtr.Zero) SetWindowPos(it.H, IntPtr.Zero, x, y, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_ASYNC | SWP_NOOWNERZORDER);
                                }
                                if (hdwp != IntPtr.Zero) EndDeferWindowPos(hdwp);
                            }
                            finally { DpiCtx.Leave(old); }
                        }
                        if (t >= 1.0) break;
                        if (DwmFlush() != 0) Thread.Sleep(7); // 合成没开（极少见）：退回定时
                    }
                }
                finally { timeEndPeriod(1); }
                // 卡住的窗口：直接放到位（异步，不等它）
                foreach (var it in hung) SetWindowPos(it.H, IntPtr.Zero, it.ToX, it.ToY, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_ASYNC | SWP_NOOWNERZORDER);
                LastStats = ",\"frames\":" + frames + ",\"maxGapMs\":" + Math.Round(maxGap, 1) + ",\"windows\":" + items.Count + ",\"hung\":" + hung.Count;
            }
        }
    }
}
