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
                        // 宽高照实填（只挪位置也一样）：Photoshop 不认「不改大小」，见到 0×0 会把自己缩成最小
                        SetWindowPos(h, IntPtr.Zero, r.L, y, r.Rt - r.L, r.B - r.T, 0x1 | 0x4 | 0x10 | 0x200 | 0x4000);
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
            [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
            [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
            [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
            [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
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

            class Item { public IntPtr H; public int X, Y, ToX, ToY; public int UX, UY, UToX, UToY; public bool Zoomed; public R Normal; public int W, Hh; public int LastX, LastY; public bool Sent; public int UW, UH; }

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
            // 推到 side 那边以后，窗口还压在别的屏上吗（横跨两块屏的窗口往上 / 下推，另一块屏上那截还在）
            static bool OntoOther(List<R> mons, R m, R r, int side, int peek, int bar)
            {
                int w = r.Rt - r.L, hh = r.B - r.T;
                int L = r.L, T = r.T;
                if (side == 0) L = m.L - w + peek; else if (side == 1) L = m.Rt - peek; else if (side == 2) T = m.B - peek; else T = m.T - hh + peek + bar;
                foreach (var o in mons)
                {
                    if (o.L == m.L && o.T == m.T && o.Rt == m.Rt && o.B == m.B) continue;
                    int iw = Math.Min(L + w, o.Rt) - Math.Max(L, o.L), ih = Math.Min(T + hh, o.B) - Math.Max(T, o.T);
                    if (iw > 0 && ih > 0) return true;
                }
                return false;
            }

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
                        if (ok[0] && !OntoOther(mons, m, r, 0, peek, bar)) cands.Add(0);
                        if (ok[1] && !OntoOther(mons, m, r, 1, peek, bar)) cands.Add(1);
                        if (cands.Count < 2 && ok[2] && !OntoOther(mons, m, r, 2, peek, bar)) cands.Add(2);
                        foreach (int c in cands) if (side < 0 || bal[c] < bal[side]) side = c;
                    }
                    else
                    {
                        // 不往上推：标题栏推到屏幕上边外面，很多软件（Photoshop 等）会自己把窗口拽回来、甚至改大小；
                        // 往下推标题栏还露在屏幕里。上半边的窗口先往左右推
                        int horz = Math.Abs(nx) < 0.05 ? (bal[0] <= bal[1] ? 0 : 1) : (nx < 0 ? 0 : 1);
                        int[] order = ny > 0 && Math.Abs(ny) > Math.Abs(nx) ? new[] { 2, horz, 1 - horz } : new[] { horz, 2, 1 - horz };
                        // 那边挨着别的屏、或者推过去会压到别的屏上（两块屏缩放不同时窗口会被系统改大小）：换下一个方向
                        foreach (int sd in order) if (ok[sd] && !OntoOther(mons, m, r, sd, peek, bar)) { side = sd; break; }
                    }
                    // 左右下都去不了（被别的屏围着）：最后才往上推
                    if (side < 0 && ok[3] && !OntoOther(mons, m, r, 3, peek, bar)) side = 3;
                    if (side < 0) return true;
                    bal[side]++;
                    int toX = r.L, toY = r.T;
                    if (side == 0) toX = m.L - w + peek;
                    else if (side == 1) toX = m.Rt - peek;
                    else if (side == 2) toY = m.B - peek;
                    else toY = m.T - hh + peek + bar;
                    var item = new Item { H = h, X = r.L, Y = r.T, ToX = toX, ToY = toY, W = w, Hh = hh };
                    // 最大化的窗口（Photoshop 这类自己画边框的）被挪动后可能自己退出最大化，缩回它很小的「还原」尺寸：
                    // 记下最大化状态和还原尺寸，滑回来以后照原样放回去
                    if (IsZoomed(h))
                    {
                        var wp0 = new WP(); wp0.length = Marshal.SizeOf(typeof(WP));
                        if (GetWindowPlacement(h, ref wp0)) { item.Zoomed = true; item.Normal = wp0.normal; }
                    }
                    items.Add(item);
                    return true;
                }, IntPtr.Zero);
                if (items.Count == 0) return 0;
                var lines = new List<string>();
                foreach (var it in items) lines.Add(it.H.ToInt64() + " " + it.X + " " + it.Y + " " + it.ToX + " " + it.ToY + (it.Zoomed ? " 1 " + it.Normal.L + " " + it.Normal.T + " " + it.Normal.Rt + " " + it.Normal.B : "") + " s " + it.W + " " + it.Hh);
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
                        // 尾巴「s 宽 高」：推开前的窗口大小
                        int sw = 0, sh = 0;
                        if (p.Length >= 8 && p[p.Length - 3] == "s")
                        {
                            int.TryParse(p[p.Length - 2], out sw); int.TryParse(p[p.Length - 1], out sh);
                            Array.Resize(ref p, p.Length - 3);
                        }
                        if (p.Length != 5 && p.Length != 10) continue;
                        IntPtr h = (IntPtr)long.Parse(p[0]);
                        if (!IsWindow(h)) continue;
                        bool zoomed = p.Length == 10 && p[5] == "1";
                        R normal = new R();
                        if (zoomed) { normal.L = int.Parse(p[6]); normal.T = int.Parse(p[7]); normal.Rt = int.Parse(p[8]); normal.B = int.Parse(p[9]); }
                        if (IsIconic(h) && zoomed)
                        {
                            // 原来是最大化的：还原尺寸照旧，从程序坞点开时仍是最大化
                            var wpz = new WP(); wpz.length = Marshal.SizeOf(typeof(WP));
                            if (GetWindowPlacement(h, ref wpz)) { wpz.normal = normal; wpz.flags |= 2 /* WPF_RESTORETOMAXIMIZED */; wpz.showCmd = 2; SetWindowPlacement(h, ref wpz); }
                            continue;
                        }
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
                        items.Add(new Item { H = h, X = r.L, Y = r.T, ToX = int.Parse(p[1]), ToY = int.Parse(p[2]), Zoomed = zoomed, Normal = normal, W = sw, Hh = sh });
                    }
                }
                catch { }
                try { File.Delete(f); } catch { }
                if (items.Count == 0) return 0;
                Animate(items, false);
                RestoreZoomed(items);
                RestoreSizes(items);
                return items.Count;
            }

            // 两块屏缩放不一样（比如主屏 100%、副屏 125%）时，横跨两块屏的窗口在滑动途中会被系统判定「换了屏」，
            // 按缩放比例改大小（Photoshop 这类自己处理缩放变化的会照做）；滑回来时又换一次，但不一定换得回原样，
            // 来回几次窗口越变越小。滑回原位以后，把每个窗口的位置和大小摆回推开前的样子。
            // 慢的程序（Photoshop）处理缩放变化要一会儿，隔一下再看一遍
            static void RestoreSizes(List<Item> items)
            {
                for (int pass = 0; pass < 3; pass++)
                {
                    if (pass > 0) Thread.Sleep(pass == 1 ? 150 : 350);
                    foreach (var it in items)
                    {
                        if (it.W <= 0 || it.Hh <= 0 || it.Zoomed || !IsWindow(it.H) || IsIconic(it.H) || IsZoomed(it.H)) continue;
                        R r; if (!GetWindowRect(it.H, out r)) continue;
                        if (r.L == it.ToX && r.T == it.ToY && r.Rt - r.L == it.W && r.B - r.T == it.Hh) continue;
                        SetWindowPos(it.H, IntPtr.Zero, it.ToX, it.ToY, it.W, it.Hh, SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_ASYNC);
                    }
                }
            }

            // 滑回原位后：原来最大化、现在不是了（或者还原尺寸被改小了）的窗口，按原来的还原尺寸重新最大化
            static void RestoreZoomed(List<Item> items)
            {
                IntPtr fg = GetForegroundWindow();
                bool touched = false;
                foreach (var it in items)
                {
                    if (!it.Zoomed || !IsWindow(it.H) || IsIconic(it.H)) continue;
                    var wp = new WP(); wp.length = Marshal.SizeOf(typeof(WP));
                    if (!GetWindowPlacement(it.H, ref wp)) continue;
                    bool sameNormal = wp.normal.L == it.Normal.L && wp.normal.T == it.Normal.T && wp.normal.Rt == it.Normal.Rt && wp.normal.B == it.Normal.B;
                    if (IsZoomed(it.H) && sameNormal) continue;
                    wp.normal = it.Normal;
                    wp.showCmd = 3; // SW_SHOWMAXIMIZED
                    SetWindowPlacement(it.H, ref wp);
                    touched = true;
                }
                // SW_SHOWMAXIMIZED 会把窗口提到前台：还给原来的前台窗口
                if (touched && fg != IntPtr.Zero && GetForegroundWindow() != fg) SetForegroundWindow(fg);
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
                            it.UX = r.L; it.UY = r.T; it.UToX = r.L + dx; it.UToY = r.T + dy; it.UW = r.Rt - r.L; it.UH = r.B - r.T;
                        }
                        else { it.UX = it.X; it.UY = it.Y; it.UToX = it.ToX; it.UToY = it.ToY; it.UW = it.W; it.UH = it.Hh; }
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
                                // 每个窗口各自异步挪（投递给它自己的线程，不等它处理完）：Photoshop 这类反应慢的软件跟不上就自己慢一点，
                                // 不会像以前一起挪那样每一帧都等它、把别的窗口（微信…）也拖成一卡一卡的。
                                // 上一步还没到位的窗口这一帧先不发，免得给它攒一长串没处理的移动；最后一帧一定发
                                foreach (var it in kv.Value)
                                {
                                    int x = (int)Math.Round(it.UX + (it.UToX - it.UX) * e);
                                    int y = (int)Math.Round(it.UY + (it.UToY - it.UY) * e);
                                    if (it.Sent && t < 1.0)
                                    {
                                        R cr;
                                        if (GetWindowRect(it.H, out cr) && (cr.L != it.LastX || cr.T != it.LastY)) continue;
                                    }
                                    // 宽高照实填：Photoshop 不认 SWP_NOSIZE，见到 0×0 就把自己缩成最小（窗口化的 PS 点一下桌面就变成小窗口）
                                    SetWindowPos(it.H, IntPtr.Zero, x, y, it.UW, it.UH, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_ASYNC | SWP_NOOWNERZORDER);
                                    it.Sent = true; it.LastX = x; it.LastY = y;
                                }
                            }
                            finally { DpiCtx.Leave(old); }
                        }
                        if (t >= 1.0) break;
                        if (DwmFlush() != 0) Thread.Sleep(7); // 合成没开（极少见）：退回定时
                    }
                }
                finally { timeEndPeriod(1); }
                // 卡住的窗口：直接放到位（异步，不等它）
                foreach (var it in hung) { R hr; GetWindowRect(it.H, out hr); SetWindowPos(it.H, IntPtr.Zero, it.ToX, it.ToY, hr.Rt - hr.L, hr.B - hr.T, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_ASYNC | SWP_NOOWNERZORDER); }
                LastStats = ",\"frames\":" + frames + ",\"maxGapMs\":" + Math.Round(maxGap, 1) + ",\"windows\":" + items.Count + ",\"hung\":" + hung.Count;
            }
        }
    }
}
