using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

namespace MacGlassBridge
{
    // 启动 / 退出时 Windows 任务栏「滑下去 / 滑上来」（和 MacGlass 自己的菜单栏、程序坞进出一样）。
    // 资源管理器不许别的程序挪任务栏窗口（SetWindowPos 被它拦回原位），所以用画面来演：
    //   taskbar-snap <目录> [shot|bg]
    //     shot：把每条任务栏（主屏 + 副屏）现在的样子截下来（任务栏要是显示着的）
    //     bg  ：截每条任务栏位置上「屏幕现在的样子」（任务栏藏着时，那里露出来的桌面）
    //   输出 [{"path":..,"l":..,"t":..,"r":..,"b":..,"ok":true}]（物理像素），MacGlass 拿去放一个一模一样的图再滑走 / 滑进来
    partial class Program
    {
        static readonly bool _tbSlideReg = AddCommandHandler(TbSlideCommand);
        static readonly bool _tbGuardReg = AddCommandHandler(TbCoverGuardCommand);

        // topmost-guard <毫秒> <hwnd...>：这段时间里任务栏一出现 / 一换叠放次序，马上把这些窗口（盖板）提回最上面。
        // 资源管理器显示任务栏时会把它提到所有置顶窗口上面，盖板被顶穿一帧就是「闪一下真任务栏」；
        // 钩子在同一帧里把盖板压回去
        delegate void TsWinEventFn(IntPtr hook, uint ev, IntPtr hwnd, int idObject, int idChild, uint thread, uint time);
        [DllImport("user32.dll", EntryPoint = "SetWinEventHook")] static extern IntPtr TsSetHook(uint min, uint max, IntPtr mod, TsWinEventFn fn, uint pid, uint tid, uint flags);
        [DllImport("user32.dll", EntryPoint = "UnhookWinEvent")] static extern bool TsUnhook(IntPtr h);
        [DllImport("user32.dll", EntryPoint = "SetWindowPos")] static extern bool TsSetPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
        [DllImport("user32.dll", EntryPoint = "GetWindowThreadProcessId")] static extern uint TsPid(IntPtr h, out uint pid);
        [DllImport("user32.dll", EntryPoint = "PeekMessageW")] static extern bool TsPeek(out TsMsg m, IntPtr h, uint min, uint max, uint remove);
        [DllImport("user32.dll", EntryPoint = "DispatchMessageW")] static extern IntPtr TsDispatch(ref TsMsg m);
        [DllImport("user32.dll", EntryPoint = "MsgWaitForMultipleObjects")] static extern uint TsWait(uint n, IntPtr[] h, bool all, uint ms, uint mask);
        [StructLayout(LayoutKind.Sequential)] struct TsMsg { public IntPtr hwnd; public uint message; public IntPtr wParam; public IntPtr lParam; public uint time; public int x, y; }
        static TsWinEventFn tsGuardFn;

        static bool TbCoverGuardCommand(string[] args)
        {
            if (args.Length < 3 || args[0] != "topmost-guard") return false;
            int ms; if (!int.TryParse(args[1], out ms)) ms = 2000;
            ms = Math.Max(100, Math.Min(10000, ms));
            var covers = new List<IntPtr>();
            for (int k = 2; k < args.Length; k++) { long v; if (long.TryParse(args[k], out v) && v != 0) covers.Add(new IntPtr(v)); }
            if (covers.Count == 0) { Console.WriteLine("{\"ok\":false}"); return true; }
            Action raise = () =>
            {
                foreach (var c in covers) TsSetPos(c, new IntPtr(-1) /* HWND_TOPMOST */, 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010 | 0x0200 /* NOSIZE|NOMOVE|NOACTIVATE|NOOWNERZORDER */);
            };
            uint explorerPid = 0;
            IntPtr tray = FindExplorerTrayWnd();
            if (tray != IntPtr.Zero) TsPid(tray, out explorerPid);
            tsGuardFn = (h, ev, w, idObject, idChild, th, time) =>
            {
                if (idObject != 0 || w == IntPtr.Zero || covers.Contains(w)) return;
                raise();
            };
            // 只看资源管理器的窗口：显示（0x8002）、叠放次序变了（0x8004）、到前台（0x0003）
            IntPtr h1 = TsSetHook(0x8002, 0x8002, IntPtr.Zero, tsGuardFn, explorerPid, 0, 0);
            IntPtr h2 = TsSetHook(0x8004, 0x8004, IntPtr.Zero, tsGuardFn, explorerPid, 0, 0);
            IntPtr h3 = TsSetHook(0x0003, 0x0003, IntPtr.Zero, tsGuardFn, explorerPid, 0, 0);
            raise();
            Console.WriteLine("{\"ok\":true}");
            Console.Out.Flush();
            var until = DateTime.UtcNow.AddMilliseconds(ms);
            while (DateTime.UtcNow < until)
            {
                TsWait(0, null, false, 20, 0x04FF /* QS_ALLINPUT */);
                TsMsg m;
                while (TsPeek(out m, IntPtr.Zero, 0, 0, 1)) TsDispatch(ref m);
            }
            if (h1 != IntPtr.Zero) TsUnhook(h1);
            if (h2 != IntPtr.Zero) TsUnhook(h2);
            if (h3 != IntPtr.Zero) TsUnhook(h3);
            return true;
        }

        [DllImport("user32.dll", EntryPoint = "FindWindowExW", CharSet = CharSet.Unicode)] static extern IntPtr TsFindEx(IntPtr p, IntPtr after, string cls, string title);
        [DllImport("user32.dll", EntryPoint = "GetWindowRect")] static extern bool TsRect(IntPtr h, out TsR r);
        [DllImport("user32.dll", EntryPoint = "IsWindowVisible")] static extern bool TsVisible(IntPtr h);
        [DllImport("user32.dll", EntryPoint = "PrintWindow")] static extern bool TsPrint(IntPtr h, IntPtr hdc, uint flags);
        [StructLayout(LayoutKind.Sequential)] struct TsR { public int L, T, R, B; }

        static bool TbSlideCommand(string[] args)
        {
            if (args.Length < 2 || args[0] != "taskbar-snap") return false;
            string dir = args[1];
            string mode = args.Length > 2 ? args[2] : "shot";
            var sb = new StringBuilder("[");
            try
            {
                Directory.CreateDirectory(dir);
                var trays = new List<IntPtr>();
                IntPtr main = FindExplorerTrayWnd();
                if (main != IntPtr.Zero) trays.Add(main);
                IntPtr sec = IntPtr.Zero;
                int guard = 0;
                while ((sec = TsFindEx(IntPtr.Zero, sec, "Shell_SecondaryTrayWnd", null)) != IntPtr.Zero && guard++ < 16) trays.Add(sec);
                int i = 0;
                foreach (var h in trays)
                {
                    TsR r;
                    if (!TsRect(h, out r)) continue;
                    int w = r.R - r.L, hh = r.B - r.T;
                    if (w < 50 || hh < 8 || hh > 400) continue;
                    bool ok = false;
                    string path = Path.Combine(dir, "tb-" + mode + "-" + i + "-" + DateTime.Now.Ticks + ".png");
                    using (var bmp = new Bitmap(w, hh, PixelFormat.Format32bppArgb))
                    {
                        using (var g = Graphics.FromImage(bmp))
                        {
                            if (mode == "bg")
                            {
                                g.CopyFromScreen(r.L, r.T, 0, 0, new Size(w, hh));
                                ok = true;
                            }
                            else if (TsVisible(h))
                            {
                                // 先从窗口本身取（被别的东西挡着也对）；取到的是空白就从屏幕上取
                                IntPtr dc = g.GetHdc();
                                try { ok = TsPrint(h, dc, 2 /* PW_RENDERFULLCONTENT */); } finally { g.ReleaseHdc(dc); }
                                if (!ok || TsLooksEmpty(bmp)) { g.CopyFromScreen(r.L, r.T, 0, 0, new Size(w, hh)); ok = true; }
                            }
                        }
                        if (ok)
                        {
                            // 任务栏图是不透明的：去掉截出来可能带的透明通道
                            if (mode != "bg") TsForceOpaque(bmp);
                            bmp.Save(path, ImageFormat.Png);
                        }
                    }
                    if (!ok) continue;
                    if (i > 0) sb.Append(',');
                    sb.Append("{\"ok\":true,\"path\":").Append(Json.Serialize(path))
                      .Append(",\"l\":").Append(r.L).Append(",\"t\":").Append(r.T)
                      .Append(",\"r\":").Append(r.R).Append(",\"b\":").Append(r.B)
                      .Append(",\"main\":").Append(h == main ? "true" : "false").Append('}');
                    i++;
                }
            }
            catch { }
            sb.Append(']');
            Console.WriteLine(sb.ToString());
            return true;
        }

        static bool TsLooksEmpty(Bitmap bmp)
        {
            int seen = 0, blank = 0;
            for (int x = 3; x < bmp.Width; x += Math.Max(1, bmp.Width / 40))
                for (int y = 2; y < bmp.Height; y += Math.Max(1, bmp.Height / 6))
                {
                    var c = bmp.GetPixel(x, y);
                    seen++;
                    if (c.A == 0 || (c.R + c.G + c.B) == 0) blank++;
                }
            return seen == 0 || blank * 10 >= seen * 9;
        }

        static void TsForceOpaque(Bitmap bmp)
        {
            var rect = new Rectangle(0, 0, bmp.Width, bmp.Height);
            var data = bmp.LockBits(rect, ImageLockMode.ReadWrite, PixelFormat.Format32bppArgb);
            try
            {
                int n = Math.Abs(data.Stride) * bmp.Height;
                var buf = new byte[n];
                Marshal.Copy(data.Scan0, buf, 0, n);
                for (int k = 3; k < n; k += 4) buf[k] = 255;
                Marshal.Copy(buf, 0, data.Scan0, n);
            }
            finally { bmp.UnlockBits(data); }
        }
    }
}
