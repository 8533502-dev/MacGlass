using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

namespace MacGlassBridge
{
    partial class Program
    {
        static partial class TrayHost
        {
            // 菜单的一组窗口：真正的菜单（有内容、能点）+ 它拥有的阴影 / 装饰窗口
            static class MenuGroup
            {
                delegate bool EnumProc(IntPtr h, IntPtr l);
                [DllImport("user32.dll", EntryPoint = "EnumWindows")] static extern bool MgEnum(EnumProc cb, IntPtr l);
                [DllImport("user32.dll", EntryPoint = "GetWindow")] static extern IntPtr MgGetWindow(IntPtr h, uint cmd);
                [DllImport("user32.dll", EntryPoint = "IsWindowVisible")] static extern bool MgVisible(IntPtr h);
                [DllImport("user32.dll", EntryPoint = "GetWindowLongW")] static extern int MgLong(IntPtr h, int i);
                [DllImport("user32.dll", EntryPoint = "GetWindowThreadProcessId")] static extern uint MgPid(IntPtr h, out uint pid);

                static uint PidOf(IntPtr h) { uint p; MgPid(h, out p); return p; }

                // 点不到的（WS_EX_TRANSPARENT）阴影窗口换成拥有它的真菜单
                public static IntPtr Main(IntPtr w)
                {
                    for (int i = 0; i < 3; i++)
                    {
                        if ((MgLong(w, -20) & 0x20) == 0) return w;
                        IntPtr o = MgGetWindow(w, 4 /* GW_OWNER */);
                        if (o == IntPtr.Zero || !MgVisible(o) || PidOf(o) != PidOf(w)) return w;
                        w = o;
                    }
                    return w;
                }

                // 点不到、比菜单大的附属窗口：阴影 / 外发光
                public static bool IsShadow(IntPtr h) { return (MgLong(h, -20) & 0x20) != 0; }

                // 真菜单自己 + 它拥有的、同一进程的可见窗口
                public static List<IntPtr> Members(IntPtr main)
                {
                    var list = new List<IntPtr> { main };
                    uint pid = PidOf(main);
                    MgEnum((h, l) =>
                    {
                        if (h != main && MgVisible(h) && MgGetWindow(h, 4) == main && PidOf(h) == pid) list.Add(h);
                        return true;
                    }, IntPtr.Zero);
                    return list;
                }
            }

            // 新启动的程序：启动后 3 秒、10 秒各提醒一次「任务栏重建了」（只发给它自己的窗口），它就会把托盘图标重新登记到我们这里。
            // 抖音、Wallpaper Engine 这类程序启动时登记图标的那一下有时落到了资源管理器的任务栏上，之后再也不会自己来登记，右上角就一直没有它
            static class NewProcNudge
            {
                delegate bool EnumProc(IntPtr h, IntPtr l);
                [DllImport("user32.dll", EntryPoint = "EnumWindows")] static extern bool NpEnum(EnumProc cb, IntPtr l);
                [DllImport("user32.dll", EntryPoint = "GetWindowThreadProcessId")] static extern uint NpPid(IntPtr h, out uint pid);
                [DllImport("user32.dll", EntryPoint = "PostMessageW")] static extern bool NpPost(IntPtr h, uint m, IntPtr w, IntPtr l);

                static readonly Dictionary<uint, DateTime> firstSeen = new Dictionary<uint, DateTime>();
                static readonly Dictionary<uint, int> nudged = new Dictionary<uint, int>();
                static bool primed;
                static readonly uint selfPid = (uint)System.Diagnostics.Process.GetCurrentProcess().Id;

                public static void Tick(HashSet<uint> withIcon, uint msg)
                {
                    if (msg == 0) return;
                    var wins = new Dictionary<uint, List<IntPtr>>();
                    NpEnum((h, l) =>
                    {
                        uint p;
                        NpPid(h, out p);
                        if (p == 0 || p == selfPid) return true;
                        List<IntPtr> list;
                        if (!wins.TryGetValue(p, out list)) { list = new List<IntPtr>(); wins[p] = list; }
                        if (list.Count < 64) list.Add(h);
                        return true;
                    }, IntPtr.Zero);
                    var now = DateTime.UtcNow;
                    // 已经退出的进程忘掉
                    var gone = new List<uint>();
                    foreach (var p in firstSeen.Keys) if (!wins.ContainsKey(p)) gone.Add(p);
                    foreach (var p in gone) { firstSeen.Remove(p); nudged.Remove(p); }
                    foreach (var kv in wins)
                    {
                        if (!firstSeen.ContainsKey(kv.Key))
                        {
                            // 第一次扫到的（我们启动前就在的）：启动时已经整体广播过，不再单独提醒
                            firstSeen[kv.Key] = primed ? now : DateTime.MinValue;
                            continue;
                        }
                        DateTime t0 = firstSeen[kv.Key];
                        if (t0 == DateTime.MinValue || withIcon.Contains(kv.Key)) continue;
                        int n;
                        nudged.TryGetValue(kv.Key, out n);
                        double age = (now - t0).TotalSeconds;
                        if ((n == 0 && age >= 3) || (n == 1 && age >= 10))
                        {
                            nudged[kv.Key] = n + 1;
                            foreach (var h in kv.Value) NpPost(h, msg, IntPtr.Zero, IntPtr.Zero);
                        }
                    }
                    primed = true;
                }
            }
        }
    }
}
