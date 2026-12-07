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

            // 新启动或启动前已在运行但漏报图标的程序：按 3s / 10s / 20s 温和补发「任务栏重建了」（覆盖顶层窗口 + HWND_MESSAGE 消息窗口），
            // 只要该进程已经登记了托盘图标就立刻跳过。根治微信 4.x / Clash Verge / WeGame / 抖音 / Electron / Steam 等启动或重连后右上角不显示的问题
            static class NewProcNudge
            {
                static readonly IntPtr HWND_MESSAGE = new IntPtr(-3);
                delegate bool EnumProc(IntPtr h, IntPtr l);
                [DllImport("user32.dll", EntryPoint = "EnumWindows")] static extern bool NpEnum(EnumProc cb, IntPtr l);
                [DllImport("user32.dll", EntryPoint = "FindWindowExW", CharSet = CharSet.Unicode)] static extern IntPtr NpFindEx(IntPtr parent, IntPtr after, string cls, string name);
                [DllImport("user32.dll", EntryPoint = "GetWindowThreadProcessId")] static extern uint NpPid(IntPtr h, out uint pid);
                [DllImport("user32.dll", EntryPoint = "PostMessageW")] static extern bool NpPost(IntPtr h, uint m, IntPtr w, IntPtr l);

                static readonly Dictionary<uint, DateTime> firstSeen = new Dictionary<uint, DateTime>();
                static readonly Dictionary<uint, int> nudged = new Dictionary<uint, int>();
                static readonly uint selfPid = (uint)System.Diagnostics.Process.GetCurrentProcess().Id;

                static void Collect(Dictionary<uint, List<IntPtr>> wins, IntPtr h, uint macPid)
                {
                    uint p;
                    NpPid(h, out p);
                    if (p == 0 || p == selfPid || (macPid != 0 && p == macPid)) return;
                    List<IntPtr> list;
                    if (!wins.TryGetValue(p, out list)) { list = new List<IntPtr>(); wins[p] = list; }
                    if (list.Count < 96) list.Add(h);
                }

                public static void Tick(HashSet<uint> withIcon, uint msg, uint macPid = 0)
                {
                    if (msg == 0) return;
                    var wins = new Dictionary<uint, List<IntPtr>>();
                    // 先收 HWND_MESSAGE（大量现代托盘软件的回调窗在这里，避免被同一进程几十个顶层窗挤出上限）
                    IntPtr cur = IntPtr.Zero;
                    int guard = 0;
                    while ((cur = NpFindEx(HWND_MESSAGE, cur, null, null)) != IntPtr.Zero && guard++ < 8192)
                        Collect(wins, cur, macPid);
                    NpEnum((h, l) => { Collect(wins, h, macPid); return true; }, IntPtr.Zero);
                    var now = DateTime.UtcNow;
                    // 已经退出的进程忘掉
                    var gone = new List<uint>();
                    foreach (var p in firstSeen.Keys) if (!wins.ContainsKey(p)) gone.Add(p);
                    foreach (var p in gone) { firstSeen.Remove(p); nudged.Remove(p); }
                    foreach (var kv in wins)
                    {
                        if (!firstSeen.ContainsKey(kv.Key))
                        {
                            firstSeen[kv.Key] = now;
                            continue;
                        }
                        if (withIcon.Contains(kv.Key)) continue;
                        int n;
                        nudged.TryGetValue(kv.Key, out n);
                        double age = (now - firstSeen[kv.Key]).TotalSeconds;
                        if ((n == 0 && age >= 3) || (n == 1 && age >= 10) || (n == 2 && age >= 20))
                        {
                            nudged[kv.Key] = n + 1;
                            foreach (var h in kv.Value) NpPost(h, msg, IntPtr.Zero, IntPtr.Zero);
                        }
                    }
                }
            }
        }
    }
}
