using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

namespace MacGlassBridge
{
    partial class Program
    {
        static partial class TrayHost
        {
            // 应用菜单里的内容窗口被「甩」到桌面上时自动装回去。
            // 有的应用（抖音的 Lynx/Flutter 菜单）在拼菜单或关菜单时被打断，会把菜单里的内容子窗口改挂到桌面上，
            // 结果屏幕左上角多出一块菜单，之后每次打开菜单都是一圈空白框，只能重启应用。
            // 规则对所有应用一样：看到应用菜单时记下它的直接子窗口；之后谁带着 WS_CHILD 却挂到了桌面上，就挂回原来的菜单。
            [DllImport("kernel32.dll", EntryPoint = "OpenProcess", SetLastError = true)] static extern IntPtr PaOpen(uint access, bool inherit, uint pid);
            [DllImport("kernel32.dll", EntryPoint = "GetExitCodeProcess")] static extern bool PaExitCode(IntPtr h, out uint code);
            [DllImport("kernel32.dll", EntryPoint = "CloseHandle")] static extern bool PaClose(IntPtr h);

            // 进程还在不在（打不开当作还在，免得误删别人的图标）
            static bool PidAlive(uint pid)
            {
                IntPtr h = PaOpen(0x1000 /* QUERY_LIMITED_INFORMATION */, false, pid);
                if (h == IntPtr.Zero) return System.Runtime.InteropServices.Marshal.GetLastWin32Error() != 87; // 87 = 参数错误：没有这个进程
                try { uint code; return !PaExitCode(h, out code) || code == 259 /* STILL_ACTIVE */; }
                finally { PaClose(h); }
            }

            static class ChildKeeper
            {
                delegate bool EnumProc(IntPtr h, IntPtr l);
                [DllImport("user32.dll", EntryPoint = "EnumChildWindows")] static extern bool CkEnumChildren(IntPtr parent, EnumProc cb, IntPtr l);
                [DllImport("user32.dll", EntryPoint = "GetAncestor")] static extern IntPtr CkAncestor(IntPtr h, uint flags);
                [DllImport("user32.dll", EntryPoint = "GetDesktopWindow")] static extern IntPtr CkDesktop();
                [DllImport("user32.dll", EntryPoint = "IsWindow")] static extern bool CkIsWindow(IntPtr h);
                [DllImport("user32.dll", EntryPoint = "GetWindowLongW")] static extern int CkLong(IntPtr h, int i);
                [DllImport("user32.dll", EntryPoint = "SetParent")] static extern IntPtr CkSetParent(IntPtr child, IntPtr parent);
                [DllImport("user32.dll", EntryPoint = "SetWindowPos")] static extern bool CkSetPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
                [DllImport("user32.dll", EntryPoint = "GetClassNameW", CharSet = CharSet.Unicode)] static extern int CkClass(IntPtr h, System.Text.StringBuilder sb, int n);

                static readonly object gate = new object();
                // 子窗口 → 它原来的菜单窗口
                static readonly Dictionary<IntPtr, IntPtr> home = new Dictionary<IntPtr, IntPtr>();
                // 装回去过的子窗口：它的绘制表面断了（只剩一圈白边），下次菜单显示时要再改一次大小让它重建
                static readonly HashSet<IntPtr> repaired = new HashSet<IntPtr>();
                [DllImport("user32.dll", EntryPoint = "GetClientRect")] static extern bool CkClient(IntPtr h, out CkRect r);
                struct CkRect { public int L, T, R, B; }
                static System.Threading.Timer followUp;
                static int followStep;

                // 看到应用菜单时调用：记下它现在的直接子窗口
                public static void Remember(IntPtr popup)
                {
                    try
                    {
                        if (popup == IntPtr.Zero || !CkIsWindow(popup)) return;
                        var found = new List<IntPtr>();
                        CkEnumChildren(popup, (h, l) =>
                        {
                            if (CkAncestor(h, 1 /* GA_PARENT */) == popup) found.Add(h);
                            return found.Count < 16;
                        }, IntPtr.Zero);
                        if (found.Count == 0) return;
                        lock (gate)
                        {
                            Prune();
                            foreach (var c in found) home[c] = popup;
                        }
                    }
                    catch { }
                }

                static void Prune()
                {
                    if (home.Count < 64) return;
                    var dead = new List<IntPtr>();
                    foreach (var kv in home) if (!CkIsWindow(kv.Key) || !CkIsWindow(kv.Value)) dead.Add(kv.Key);
                    foreach (var k in dead) home.Remove(k);
                }

                // 查一遍：有被挂到桌面上的就装回去。返回装回了几个
                public static int Check()
                {
                    var fix = new List<KeyValuePair<IntPtr, IntPtr>>();
                    lock (gate)
                    {
                        if (home.Count == 0) return 0;
                        IntPtr desk = CkDesktop();
                        var dead = new List<IntPtr>();
                        foreach (var kv in home)
                        {
                            IntPtr c = kv.Key, p = kv.Value;
                            if (!CkIsWindow(c) || !CkIsWindow(p)) { dead.Add(c); continue; }
                            if ((CkLong(c, -16) & 0x40000000 /* WS_CHILD */) == 0) continue; // 应用自己把它变成了独立窗口：不是被甩出来的
                            IntPtr cur = CkAncestor(c, 1 /* GA_PARENT */);
                            if (cur == p) continue;
                            if (cur == desk || cur == IntPtr.Zero) fix.Add(kv);
                        }
                        foreach (var k in dead) home.Remove(k);
                    }
                    int n = 0;
                    foreach (var kv in fix)
                    {
                        try
                        {
                            if (IsHungAppWindow(kv.Key) || IsHungAppWindow(kv.Value)) continue;
                            CkSetParent(kv.Key, kv.Value);
                            // 回到菜单左上角（相对菜单），大小不变，不抢焦点、不改层级
                            CkSetPos(kv.Key, IntPtr.Zero, 0, 0, 0, 0, 0x0001 /* NOSIZE */ | 0x0004 /* NOZORDER */ | 0x0010 /* NOACTIVATE */);
                            Nudge(kv.Key);
                            lock (gate) repaired.Add(kv.Key);
                            n++;
                            var sb = new System.Text.StringBuilder(64);
                            CkClass(kv.Key, sb, 64);
                            EmitEvent(new Dictionary<string, object> { { "event", "diag" }, { "type", "tray-child-reattached" }, { "cls", sb.ToString() } });
                        }
                        catch { }
                    }
                    return n;
                }

                // 大小改小 1 像素再改回来：应用收到尺寸变化会重建绘制表面（只重画没用，实测抖音的 Flutter 菜单这样才有内容）
                static void Nudge(IntPtr c)
                {
                    CkRect r;
                    if (!CkClient(c, out r) || r.R < 4 || r.B < 4) return;
                    const uint f = 0x0002 /* NOMOVE */ | 0x0004 /* NOZORDER */ | 0x0010 /* NOACTIVATE */;
                    CkSetPos(c, IntPtr.Zero, 0, 0, r.R - 1, r.B - 1, f);
                    System.Threading.Timer t = null;
                    t = new System.Threading.Timer((o) =>
                    {
                        try { if (!IsHungAppWindow(c)) CkSetPos(c, IntPtr.Zero, 0, 0, r.R, r.B, f); } catch { }
                        finally { try { if (t != null) t.Dispose(); } catch { } }
                    }, null, 60, System.Threading.Timeout.Infinite);
                    lock (gate)
                    {
                        keepTimers.Add(t);
                        if (keepTimers.Count > 8) { try { keepTimers[0].Dispose(); } catch { } keepTimers.RemoveAt(0); }
                    }
                }
                static readonly List<System.Threading.Timer> keepTimers = new List<System.Threading.Timer>();

                // 菜单要显示了：里面有装回去过的子窗口就再改一次大小（之后都正常，就不再管）
                public static void RefreshRepaired(IntPtr popup)
                {
                    var list = new List<IntPtr>();
                    lock (gate)
                    {
                        if (repaired.Count == 0) return;
                        foreach (var c in repaired) if (CkIsWindow(c) && CkAncestor(c, 1) == popup) list.Add(c);
                        foreach (var c in list) repaired.Remove(c);
                    }
                    foreach (var c in list) Nudge(c);
                }

                // 关菜单之后的几秒里多查几次（应用可能晚一点才把内容甩出去）
                public static void CheckSoon()
                {
                    lock (gate)
                    {
                        if (home.Count == 0) return;
                        followStep = 0;
                        if (followUp == null)
                            followUp = new System.Threading.Timer((o) =>
                            {
                                try { Check(); } catch { }
                                int step;
                                lock (gate) { step = ++followStep; }
                                int[] next = { 250, 600, 1200, 3000 };
                                if (step < next.Length) followUp.Change(next[step], System.Threading.Timeout.Infinite);
                            }, null, System.Threading.Timeout.Infinite, System.Threading.Timeout.Infinite);
                        followUp.Change(150, System.Threading.Timeout.Infinite);
                    }
                }
            }
        }
    }
}
