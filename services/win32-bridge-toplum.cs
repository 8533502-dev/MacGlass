using System;
using System.Collections.Generic;
using System.Drawing;
using System.Runtime.InteropServices;

namespace MacGlassBridge
{
    // 菜单栏白字还是黑字：直接看屏幕最上面那一条实际显示的是什么（和 macOS 一样跟着桌面走）。
    // 只读壁纸文件不可靠：纯色背景、幻灯片、Windows 聚焦、动态壁纸（Wallpaper Engine 之类）、「适应 / 居中」留的边，文件和屏幕上看到的都不一样。
    // 截图不带 CAPTUREBLT：分层窗口（MacGlass 自己的菜单栏、灵动岛、小组件都是透明分层窗口）不会被截进来，看到的就是它们下面的桌面。
    // 被普通窗口挡住的那几段不算（挡住超过八成就不给结果，菜单栏保持上一次的颜色）。
    //   bar-luma <x> <y> <w> <h> [MacGlass 的 pid]   物理像素屏幕坐标  -> { ok, luma (0~1), frac (没被挡住的比例) }
    //   给了 pid：这一条上有 MacGlass 自己的「非分层」窗口（有的显卡 / 设置下 Electron 透明窗口不是分层的，会把菜单栏自己的字截进来）就不给 luma
    partial class Program
    {
        static readonly bool _topLumaReg = AddCommandHandler(BarLumaCommand);

        delegate bool TlEnumProc(IntPtr h, IntPtr l);
        [DllImport("user32.dll", EntryPoint = "EnumWindows")] static extern bool TlEnumWindows(TlEnumProc cb, IntPtr l);
        [DllImport("user32.dll", EntryPoint = "IsWindowVisible")] static extern bool TlIsVisible(IntPtr h);
        [DllImport("user32.dll", EntryPoint = "IsIconic")] static extern bool TlIsIconic(IntPtr h);
        [DllImport("user32.dll", EntryPoint = "GetWindowRect")] static extern bool TlGetRect(IntPtr h, out TlRect r);
        [DllImport("user32.dll", EntryPoint = "GetWindowLongW")] static extern int TlGetLong(IntPtr h, int i);
        [DllImport("user32.dll", EntryPoint = "GetClassNameW", CharSet = CharSet.Unicode)] static extern int TlClass(IntPtr h, System.Text.StringBuilder s, int n);
        [DllImport("user32.dll", EntryPoint = "GetWindowThreadProcessId")] static extern uint TlPid(IntPtr h, out uint pid);
        [DllImport("dwmapi.dll", EntryPoint = "DwmGetWindowAttribute")] static extern int TlDwmAttr(IntPtr h, int a, out int v, int size);
        struct TlRect { public int L, T, R, B; }

        static bool BarLumaCommand(string[] args)
        {
            if (args.Length < 1 || args[0] != "bar-luma") return false;
            var res = new Dictionary<string, object>();
            try
            {
                int x = SafeInt(args.Length > 1 ? args[1] : "", 0), y = SafeInt(args.Length > 2 ? args[2] : "", 0);
                int w = SafeInt(args.Length > 3 ? args[3] : "", 0), h = SafeInt(args.Length > 4 ? args[4] : "", 0);
                if (w < 16 || h < 2 || w > 20000 || h > 400) { res["error"] = "bad rect"; }
                else BarLuma(x, y, w, h, args.Length > 5 ? SafeInt(args[5], 0) : 0, res);
            }
            catch (Exception ex) { res["error"] = ex.Message; }
            res["ok"] = !res.ContainsKey("error");
            Console.WriteLine(Json.Serialize(res));
            return true;
        }

        static void BarLuma(int x, int y, int w, int h, int selfPid, Dictionary<string, object> res)
        {
            bool selfOpaque = false;
            // 1. 哪几列被普通（非分层）窗口挡住了
            var covered = new bool[w];
            TlEnumWindows((hw, l) =>
            {
                if (!TlIsVisible(hw) || TlIsIconic(hw)) return true;
                int ex = TlGetLong(hw, -20);
                if ((ex & 0x00080000) != 0) return true; // WS_EX_LAYERED：截不进来，不算挡
                int cloaked;
                if (TlDwmAttr(hw, 14 /* DWMWA_CLOAKED */, out cloaked, 4) == 0 && cloaked != 0) return true;
                var cn = new System.Text.StringBuilder(64);
                TlClass(hw, cn, 64);
                string c = cn.ToString();
                if (c == "Progman" || c == "WorkerW") return true; // 桌面本身
                TlRect r;
                if (!TlGetRect(hw, out r) || r.R - r.L < 2 || r.B - r.T < 2) return true;
                if (r.B <= y || r.T >= y + h || r.R <= x || r.L >= x + w) return true;
                uint pid;
                TlPid(hw, out pid);
                if (selfPid > 0 && pid == (uint)selfPid) { selfOpaque = true; return true; }
                int a = Math.Max(0, r.L - x), b = Math.Min(w, r.R - x);
                for (int i = a; i < b; i++) covered[i] = true;
                return true;
            }, IntPtr.Zero);
            int free = 0;
            for (int i = 0; i < w; i++) if (!covered[i]) free++;
            double frac = free / (double)w;
            res["frac"] = Math.Round(frac, 3);
            if (selfOpaque) { res["self"] = true; return; }
            if (frac < 0.2) return; // 几乎全挡住了：没法判断

            // 2. 截这一条（不带 CAPTUREBLT），只算没被挡住的列
            using (var bmp = new Bitmap(w, h, System.Drawing.Imaging.PixelFormat.Format32bppArgb))
            {
                using (var g = Graphics.FromImage(bmp)) g.CopyFromScreen(x, y, 0, 0, new Size(w, h), CopyPixelOperation.SourceCopy);
                var data = bmp.LockBits(new Rectangle(0, 0, w, h), System.Drawing.Imaging.ImageLockMode.ReadOnly, System.Drawing.Imaging.PixelFormat.Format32bppArgb);
                try
                {
                    var row = new byte[data.Stride];
                    double sum = 0; long n = 0;
                    int stepY = Math.Max(1, h / 8), stepX = Math.Max(1, w / 400);
                    for (int yy = 0; yy < h; yy += stepY)
                    {
                        Marshal.Copy(IntPtr.Add(data.Scan0, yy * data.Stride), row, 0, data.Stride);
                        for (int xx = 0; xx < w; xx += stepX)
                        {
                            if (covered[xx]) continue;
                            int i = xx * 4;
                            sum += (0.2126 * row[i + 2] + 0.7152 * row[i + 1] + 0.0722 * row[i]) / 255.0;
                            n++;
                        }
                    }
                    if (n > 0) res["luma"] = Math.Round(sum / n, 3);
                }
                finally { bmp.UnlockBits(data); }
            }
        }
    }
}
