using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

namespace MacGlassBridge
{
    // 「保留 Windows 桌面图标布局」时让图标避开菜单栏和桌面小组件。
    // 只把图标往下挪不够：「自动排列」开着时会被系统吸回第一排；最大化窗口盖住菜单栏的模式下系统工作区顶边是 0，
    // Windows 自己排图标也从 0 开始。所以直接改桌面图标列表自己的「排列区域」（LVM_SETWORKAREAS）：
    // 每块屏一块，顶边让开菜单栏，主屏上有小组件的那一侧让开小组件。系统排列、对齐网格、自动排列都在这块里进行。
    // 没开自动排列时，已经压在菜单栏或小组件下面的图标再挪到区域里最近的空格子（只动这几个）。
    //   desktop-workareas                         -> 只读：现在的排列区域（屏幕坐标）
    //   desktop-win-fix <区域 l,t,r,b;...> <小组件 l,t,r,b;...|->   都是物理像素屏幕坐标
    partial class Program
    {
        static readonly bool _deskWaReg = AddCommandHandler(DeskWaCommand);

        const uint LVM_GETITEMCOUNT = 0x1004, LVM_GETITEMPOSITION = 0x1010, LVM_SETITEMPOSITION = 0x100F, LVM_ARRANGE = 0x1016,
            LVM_GETORIGIN = 0x1029, LVM_GETITEMSPACING = 0x1033, LVM_SETWORKAREAS = 0x1041, LVM_GETWORKAREAS = 0x1046, LVM_GETNUMBEROFWORKAREAS = 0x1049;

        static bool DeskWaCommand(string[] args)
        {
            if (args.Length < 1 || (args[0] != "desktop-win-fix" && args[0] != "desktop-workareas" && args[0] != "desktop-workareas-set")) return false;
            var res = new Dictionary<string, object>();
            try { DesktopWinFix(args, res); }
            catch (Exception ex) { res["error"] = ex.Message; }
            res["ok"] = !res.ContainsKey("error");
            Console.WriteLine(Json.Serialize(res));
            return true;
        }

        static List<int[]> ParseRectList(string s)
        {
            var list = new List<int[]>();
            if (string.IsNullOrEmpty(s) || s == "-") return list;
            foreach (var part in s.Split(';'))
            {
                var v = part.Split(',');
                if (v.Length != 4) continue;
                int l, t, r, b;
                if (int.TryParse(v[0], out l) && int.TryParse(v[1], out t) && int.TryParse(v[2], out r) && int.TryParse(v[3], out b) && r > l && b > t)
                    list.Add(new[] { l, t, r, b });
            }
            return list;
        }

        static string RectsText(List<int[]> rs)
        {
            var parts = new List<string>();
            foreach (var r in rs) parts.Add(r[0] + "," + r[1] + "," + r[2] + "," + r[3]);
            return string.Join(";", parts.ToArray());
        }

        static bool Hits(int[] a, int l, int t, int r, int b)
        {
            return a[0] < r && l < a[2] && a[1] < b && t < a[3];
        }

        static int MinItemTop(IntPtr lv, IntPtr hProc, IntPtr remote, RECT lvRect)
        {
            int count = (int)SendMessage(lv, LVM_GETITEMCOUNT, IntPtr.Zero, IntPtr.Zero);
            var pb = new byte[8];
            IntPtr io;
            int ox = 0, oy = 0, min = int.MaxValue;
            SendMessage(lv, LVM_GETORIGIN, IntPtr.Zero, remote);
            if (ReadProcessMemory(hProc, remote, pb, 8, out io)) { ox = BitConverter.ToInt32(pb, 0); oy = BitConverter.ToInt32(pb, 4); }
            for (int i = 0; i < count; i++)
            {
                SendMessage(lv, LVM_GETITEMPOSITION, new IntPtr(i), remote);
                ReadProcessMemory(hProc, remote, pb, 8, out io);
                min = Math.Min(min, BitConverter.ToInt32(pb, 4) - oy + lvRect.Top);
            }
            return min == int.MaxValue ? -1 : min;
        }

        static void DesktopWinFix(string[] args, Dictionary<string, object> res)
        {
            IntPtr lv = IntPtr.Zero;
            long testLv;
            // 第 4 个参数（测试用）：指定一个别的图标列表控件，不碰真桌面
            if (args.Length > 3 && long.TryParse(args[3], out testLv) && testLv != 0) lv = new IntPtr(testLv);
            else
            {
                IntPtr defView = FindDesktopDefView();
                if (defView == IntPtr.Zero) { res["error"] = "no desktop"; return; }
                lv = FindWindowEx(defView, IntPtr.Zero, "SysListView32", "FolderView");
                if (lv == IntPtr.Zero) lv = FindWindowEx(defView, IntPtr.Zero, "SysListView32", null);
            }
            if (lv == IntPtr.Zero) { res["error"] = "no listview"; return; }
            RECT lvRect;
            GetWindowRect(lv, out lvRect);
            uint pid;
            GetWindowThreadProcessId(lv, out pid);
            IntPtr hProc = OpenProcess(0x0008 | 0x0010 | 0x0020, false, pid);
            if (hProc == IntPtr.Zero) { res["error"] = "open explorer"; return; }
            const int MAXWA = 16;
            IntPtr remote = VirtualAllocEx(hProc, IntPtr.Zero, (UIntPtr)(MAXWA * 16 + 16), 0x1000 | 0x2000, 0x04);
            try
            {
                if (remote == IntPtr.Zero) { res["error"] = "alloc"; return; }
                IntPtr io;
                Func<List<int[]>> readAreas = () =>
                {
                    var outList = new List<int[]>();
                    var nb = new byte[4];
                    WriteProcessMemory(hProc, remote, nb, 4, out io);
                    SendMessage(lv, LVM_GETNUMBEROFWORKAREAS, IntPtr.Zero, remote);
                    ReadProcessMemory(hProc, remote, nb, 4, out io);
                    int cnt = Math.Max(0, Math.Min(MAXWA, BitConverter.ToInt32(nb, 0)));
                    if (cnt == 0) return outList;
                    var buf = new byte[cnt * 16];
                    SendMessage(lv, LVM_GETWORKAREAS, new IntPtr(cnt), remote);
                    ReadProcessMemory(hProc, remote, buf, buf.Length, out io);
                    for (int i = 0; i < cnt; i++)
                        outList.Add(new[] {
                            BitConverter.ToInt32(buf, i * 16) + lvRect.Left, BitConverter.ToInt32(buf, i * 16 + 4) + lvRect.Top,
                            BitConverter.ToInt32(buf, i * 16 + 8) + lvRect.Left, BitConverter.ToInt32(buf, i * 16 + 12) + lvRect.Top });
                    return outList;
                };
                var before = readAreas();
                res["before"] = RectsText(before);
                int style = GetWindowLong(lv, -16);
                bool autoArrange = (style & 0x0100) != 0; // LVS_AUTOARRANGE
                res["auto"] = autoArrange;
                if (args[0] == "desktop-workareas") return;

                var want = ParseRectList(args.Length > 1 ? args[1] : "");
                var avoid = ParseRectList(args.Length > 2 ? args[2] : "");
                if (want.Count == 0 || want.Count > MAXWA) { res["error"] = "bad rects"; return; }

                // 1. 排列区域不一样才改（资源管理器在分辨率、任务栏变化时会改回去，定时检查再改过来）
                bool same = before.Count == want.Count;
                if (same)
                {
                    foreach (var w in want)
                    {
                        bool found = false;
                        foreach (var b in before)
                            if (Math.Abs(b[0] - w[0]) <= 1 && Math.Abs(b[1] - w[1]) <= 1 && Math.Abs(b[2] - w[2]) <= 1 && Math.Abs(b[3] - w[3]) <= 1) { found = true; break; }
                        if (!found) { same = false; break; }
                    }
                }
                bool changed = false;
                if (!same)
                {
                    var buf = new byte[want.Count * 16];
                    for (int i = 0; i < want.Count; i++)
                    {
                        Array.Copy(BitConverter.GetBytes(want[i][0] - lvRect.Left), 0, buf, i * 16, 4);
                        Array.Copy(BitConverter.GetBytes(want[i][1] - lvRect.Top), 0, buf, i * 16 + 4, 4);
                        Array.Copy(BitConverter.GetBytes(want[i][2] - lvRect.Left), 0, buf, i * 16 + 8, 4);
                        Array.Copy(BitConverter.GetBytes(want[i][3] - lvRect.Top), 0, buf, i * 16 + 12, 4);
                    }
                    WriteProcessMemory(hProc, remote, buf, buf.Length, out io);
                    SendMessage(lv, LVM_SETWORKAREAS, new IntPtr(want.Count), remote);
                    changed = true;
                    res["after"] = RectsText(readAreas());
                    if (autoArrange && args[0] != "desktop-workareas-set") SendMessage(lv, LVM_ARRANGE, IntPtr.Zero, IntPtr.Zero); // LVA_DEFAULT
                }
                res["changed"] = changed;
                // Mac 式排列用：只设排列区域（资源管理器自己重排时不会再排到菜单栏下面），图标位置由 desktop-mac-layout 管
                if (args[0] == "desktop-workareas-set") return;
                if (autoArrange) { res["minY"] = MinItemTop(lv, hProc, remote, lvRect); return; } // 自动排列：系统已经按新区域排好

                // 2. 没开自动排列：压在区域外（菜单栏下面）或小组件下面的图标挪到区域里的空格子
                int count = (int)SendMessage(lv, LVM_GETITEMCOUNT, IntPtr.Zero, IntPtr.Zero);
                if (count <= 0) return;
                var pb = new byte[8];
                int ox = 0, oy = 0;
                SendMessage(lv, LVM_GETORIGIN, IntPtr.Zero, remote);
                if (ReadProcessMemory(hProc, remote, pb, 8, out io)) { ox = BitConverter.ToInt32(pb, 0); oy = BitConverter.ToInt32(pb, 4); }
                var sx = new int[count];
                var sy = new int[count];
                for (int i = 0; i < count; i++)
                {
                    SendMessage(lv, LVM_GETITEMPOSITION, new IntPtr(i), remote);
                    ReadProcessMemory(hProc, remote, pb, 8, out io);
                    sx[i] = BitConverter.ToInt32(pb, 0) - ox + lvRect.Left;
                    sy[i] = BitConverter.ToInt32(pb, 4) - oy + lvRect.Top;
                }
                int spacing = (int)SendMessage(lv, LVM_GETITEMSPACING, IntPtr.Zero, IntPtr.Zero);
                int cellW = Math.Max(60, spacing & 0xFFFF), cellH = Math.Max(60, (spacing >> 16) & 0xFFFF);
                int padX = cellW / 6, padY = cellH / 10;
                int moved = 0;
                for (int i = 0; i < count; i++)
                {
                    int cx = sx[i] + cellW / 2, cy = sy[i] + cellH / 2;
                    int[] wa = null;
                    foreach (var w in want)
                        if (cx >= w[0] && cx < w[2] && cy >= w[1] - cellH * 3 && cy < w[3]) { wa = w; break; }
                    if (wa == null) continue; // 不在任何一块屏的范围里（或在屏幕外），不管
                    int il = sx[i] + padX, it = sy[i] + padY, ir = sx[i] + cellW - padX, ib = sy[i] + cellH * 2 / 3;
                    bool bad = it < wa[1] - 2;
                    if (!bad) foreach (var a in avoid) if (Hits(a, il, it, ir, ib)) { bad = true; break; }
                    if (!bad) continue;
                    // 和 Windows 一样从左上角开始一列一列找空格子
                    bool placed = false;
                    for (int col = 0; !placed; col++)
                    {
                        int x = wa[0] + col * cellW;
                        if (x + cellW > wa[2]) break;
                        for (int row = 0; ; row++)
                        {
                            int y = wa[1] + row * cellH;
                            if (y + cellH > wa[3]) break;
                            bool busy = false;
                            foreach (var a in avoid) if (Hits(a, x + padX, y + padY, x + cellW - padX, y + cellH * 2 / 3)) { busy = true; break; }
                            if (!busy)
                                for (int j = 0; j < count; j++)
                                    if (j != i && Math.Abs(sx[j] - x) < cellW * 2 / 3 && Math.Abs(sy[j] - y) < cellH * 2 / 3) { busy = true; break; }
                            if (busy) continue;
                            int vx = x - lvRect.Left + ox, vy = y - lvRect.Top + oy;
                            SendMessage(lv, LVM_SETITEMPOSITION, new IntPtr(i), new IntPtr(((vy & 0xFFFF) << 16) | (vx & 0xFFFF)));
                            sx[i] = x; sy[i] = y;
                            moved++;
                            placed = true;
                            break;
                        }
                    }
                }
                res["moved"] = moved;
                res["minY"] = MinItemTop(lv, hProc, remote, lvRect);
            }
            finally
            {
                if (remote != IntPtr.Zero) VirtualFreeEx(hProc, remote, UIntPtr.Zero, 0x8000);
                CloseHandle(hProc);
            }
        }
    }
}
