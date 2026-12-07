using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

namespace MacGlassBridge
{
    // 程序坞右边的最小化窗口要显示窗口画面（和 macOS 一样），不是应用图标。
    // MacGlass 启动前就最小化了的窗口没有截图，系统的实时缩略图（DWM）对这种窗口也只给一个图标占位。
    // 办法：把它在所有屏幕外面「不激活地」还原一下（关掉它的动画，谁也看不见），截一张，马上再最小化，位置原样放回。
    //   snap-min <hwnd>   → 存成 genie-fg-<hwnd>.jpg（最小化窗口找缩略图时会用它），输出 {"ok":true,"path":..}
    // 截的这一下打上 MG_SNAP 标记：Genie 的最小化钩子看到它就不播动画。全屏程序（游戏）、未响应的窗口不碰。
    partial class Program
    {
        static readonly bool _minSnapReg = AddCommandHandler(MinSnapCommand);
        [DllImport("user32.dll", EntryPoint = "GetPropW", CharSet = CharSet.Unicode)] static extern IntPtr MinSnapGetProp(IntPtr h, string name);
        // 这个窗口正在被 snap-min 截图（在屏幕外还原又最小化）：最小化钩子不当成用户操作
        static bool IsMinSnapping(IntPtr h) { try { return MinSnapGetProp(h, "MG_SNAP") != IntPtr.Zero; } catch { return false; } }

        static bool MinSnapCommand(string[] args)
        {
            if (args.Length < 2 || args[0] != "snap-min") return false;
            long id;
            if (!long.TryParse(args[1], out id)) { Console.WriteLine("{\"ok\":false,\"reason\":\"bad hwnd\"}"); return true; }
            Console.WriteLine(Json.Serialize(MinSnap.Run(new IntPtr(id), Path.Combine(ThumbCacheDir, "genie-fg-" + id + ".jpg"))));
            return true;
        }

        static class MinSnap
        {
            [StructLayout(LayoutKind.Sequential)] struct R { public int L, T, Rr, B; }
            [StructLayout(LayoutKind.Sequential)] struct P { public int X, Y; }
            [StructLayout(LayoutKind.Sequential)]
            struct WP { public int length, flags, showCmd; public P ptMin, ptMax; public R rcNormal; }
            [DllImport("user32.dll", EntryPoint = "IsWindow")] static extern bool MsIsWindow(IntPtr h);
            [DllImport("user32.dll", EntryPoint = "IsIconic")] static extern bool MsIsIconic(IntPtr h);
            [DllImport("user32.dll", EntryPoint = "IsHungAppWindow")] static extern bool MsIsHung(IntPtr h);
            [DllImport("user32.dll", EntryPoint = "GetWindowPlacement")] static extern bool MsGetWP(IntPtr h, ref WP wp);
            [DllImport("user32.dll", EntryPoint = "SetWindowPlacement")] static extern bool MsSetWP(IntPtr h, ref WP wp);
            [DllImport("user32.dll", EntryPoint = "ShowWindow")] static extern bool MsShow(IntPtr h, int cmd);
            [DllImport("user32.dll", EntryPoint = "GetWindowRect")] static extern bool MsRect(IntPtr h, out R r);
            [DllImport("user32.dll", EntryPoint = "GetWindowLongW")] static extern int MsLong(IntPtr h, int i);
            [DllImport("user32.dll", EntryPoint = "PrintWindow")] static extern bool MsPrint(IntPtr h, IntPtr hdc, uint flags);
            [DllImport("user32.dll", EntryPoint = "SetPropW", CharSet = CharSet.Unicode)] static extern bool MsSetProp(IntPtr h, string name, IntPtr v);
            [DllImport("user32.dll", EntryPoint = "RemovePropW", CharSet = CharSet.Unicode)] static extern IntPtr MsRemoveProp(IntPtr h, string name);
            [DllImport("user32.dll", EntryPoint = "GetSystemMetrics")] static extern int MsMetric(int i);
            [DllImport("user32.dll", EntryPoint = "MonitorFromWindow")] static extern IntPtr MsMonFromWin(IntPtr h, uint f);
            [DllImport("user32.dll", EntryPoint = "GetMonitorInfoW")] static extern bool MsMonInfo(IntPtr m, ref MI mi);
            [StructLayout(LayoutKind.Sequential)] struct MI { public int cb; public R rcMon, rcWork; public uint flags; }
            [DllImport("dwmapi.dll", EntryPoint = "DwmSetWindowAttribute")] static extern int MsDwmSet(IntPtr h, int attr, ref int v, int size);
            [DllImport("dwmapi.dll", EntryPoint = "DwmGetWindowAttribute")] static extern int MsDwmGet(IntPtr h, int attr, out R v, int size);
            [DllImport("user32.dll", EntryPoint = "SystemParametersInfoW")] static extern bool MsSpi(uint a, uint p, ref ANIM v, uint w);
            [StructLayout(LayoutKind.Sequential)] struct ANIM { public uint cb; public int minAnimate; }

            [DllImport("user32.dll", EntryPoint = "ShowWindowAsync")] static extern bool MsShowAsync(IntPtr h, int cmd);
            // 干活的线程卡住时（目标程序中途不响应），应急收尾要用的：原来的位置、系统动画原来开没开
            static WP emWp; static bool emHaveWp, emAnimWas; static ANIM emAnim;

            // 总时限 9 秒（比 JS 那边的超时短）：超时就在这里收尾——窗口放回原位、最小化，系统动画开回来。
            // 以前进程被 JS 超时直接杀掉，finally 不执行：窗口留在屏幕外找不回来、系统最小化动画一直关着
            public static Dictionary<string, object> Run(IntPtr h, string outPath)
            {
                Dictionary<string, object> r = null;
                var t = new Thread(() =>
                {
                    try { r = RunInner(h, outPath); }
                    catch (Exception ex) { r = new Dictionary<string, object>(); r["ok"] = false; r["reason"] = ex.Message; }
                });
                t.IsBackground = true;
                t.Start();
                if (t.Join(9000)) return r;
                if (emAnimWas) { var a1 = emAnim; a1.minAnimate = 1; MsSpi(0x0049, a1.cb, ref a1, 0); }
                MsShowAsync(h, 7);
                if (emHaveWp)
                {
                    var back = emWp; back.showCmd = 7;
                    var t2 = new Thread(() => { try { MsSetWP(h, ref back); } catch { } });
                    t2.IsBackground = true;
                    t2.Start();
                    t2.Join(2500);
                }
                try { int off0 = 0; MsDwmSet(h, 3, ref off0, 4); MsRemoveProp(h, "MG_SNAP"); } catch { }
                var res = new Dictionary<string, object>();
                res["ok"] = false;
                res["reason"] = "timeout";
                return res;
            }

            static Dictionary<string, object> RunInner(IntPtr h, string outPath)
            {
                var res = new Dictionary<string, object>();
                res["ok"] = false;
                if (!MsIsWindow(h)) { res["reason"] = "gone"; return res; }
                if (!MsIsIconic(h)) { res["reason"] = "not minimized"; return res; }
                if (MsIsHung(h)) { res["reason"] = "hung"; return res; }
                // Qt/微信/QQ/Chromium/Electron/WPF/游戏等自管状态的框架窗口：离屏强行 ShowWindow 还原再最小化容易导致目标软件假死或点不动，直接跳过
                if (WinFix.ExternalShowUnsafe(h)) { res["reason"] = "unsafe-framework"; return res; }
                var wp = new WP();
                wp.length = Marshal.SizeOf(typeof(WP));
                if (!MsGetWP(h, ref wp)) { res["reason"] = "placement"; return res; }
                int style = MsLong(h, -16);
                int nw = wp.rcNormal.Rr - wp.rcNormal.L, nh = wp.rcNormal.B - wp.rcNormal.T;
                bool restoreMax = (wp.flags & 2) != 0; // WPF_RESTORETOMAXIMIZED：用户还原时是最大化的
                // 全屏程序（游戏、播放器全屏）：没有标题栏、正好盖满一块屏。还原它可能切分辨率，不碰
                var mi = new MI(); mi.cb = Marshal.SizeOf(typeof(MI));
                MsMonInfo(MsMonFromWin(h, 2), ref mi);
                int mw = mi.rcMon.Rr - mi.rcMon.L, mh = mi.rcMon.B - mi.rcMon.T;
                if ((style & 0x00C00000) == 0 && nw >= mw && nh >= mh) { res["reason"] = "fullscreen"; return res; }
                if (restoreMax) { nw = mi.rcWork.Rr - mi.rcWork.L; nh = mi.rcWork.B - mi.rcWork.T; } // 截它最大化时的样子
                if (nw < 60 || nh < 40 || nw > 8000 || nh > 8000) { res["reason"] = "size"; return res; }

                MsSetProp(h, "MG_SNAP", new IntPtr(1)); // Genie 的最小化钩子看到就跳过
                int on = 1, off = 0;
                MsDwmSet(h, 3 /* DWMWA_TRANSITIONS_FORCEDISABLED */, ref on, 4);
                // 系统「最小化 / 还原动画」也临时关掉（有的窗口不认上面那个属性）
                var anim = new ANIM(); anim.cb = (uint)Marshal.SizeOf(typeof(ANIM));
                bool gotAnim = MsSpi(0x0048 /* SPI_GETANIMATION */, anim.cb, ref anim, 0);
                bool animWas = gotAnim && anim.minAnimate != 0;
                emWp = wp; emHaveWp = true; emAnim = anim; emAnimWas = animWas;
                if (animWas) { var a0 = anim; a0.minAnimate = 0; MsSpi(0x0049, a0.cb, ref a0, 0); }
                try
                {
                    // 放到所有屏幕的右边外面，还原成普通窗口（不最大化、不激活）
                    int vx = MsMetric(76), vw = MsMetric(78), vy = MsMetric(77);
                    var off1 = wp;
                    off1.flags &= ~2;
                    off1.rcNormal = new R { L = vx + vw + 400, T = vy + 40, Rr = vx + vw + 400 + nw, B = vy + 40 + nh };
                    off1.showCmd = 7; // SW_SHOWMINNOACTIVE：只改位置，还是最小化着
                    MsSetWP(h, ref off1);
                    MsShow(h, 4); // SW_SHOWNOACTIVATE：还原但不抢焦点
                    Bitmap shot = null;
                    for (int i = 0; i < 4 && shot == null; i++)
                    {
                        Thread.Sleep(i == 0 ? 160 : 120); // 等它画好
                        shot = Grab(h);
                    }
                    MsShow(h, 7); // 再最小化（不激活）
                    if (shot != null)
                    {
                        using (shot)
                        {
                            Directory.CreateDirectory(Path.GetDirectoryName(outPath));
                            int tw = Math.Min(560, shot.Width), th = Math.Max(1, (int)Math.Round(shot.Height * (tw / (double)shot.Width)));
                            using (var small = new Bitmap(tw, th))
                            {
                                using (var g = Graphics.FromImage(small))
                                {
                                    g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                                    g.DrawImage(shot, 0, 0, tw, th);
                                }
                                SaveJpeg(small, outPath, 86);
                            }
                            res["ok"] = true;
                            res["path"] = outPath;
                            res["w"] = shot.Width;
                            res["h"] = shot.Height;
                        }
                    }
                    else res["reason"] = "blank";
                }
                finally
                {
                    // 位置、「还原时最大化」原样放回，还是最小化着
                    var back = wp;
                    back.showCmd = 7;
                    MsSetWP(h, ref back);
                    if (animWas) { anim.minAnimate = 1; MsSpi(0x0049, anim.cb, ref anim, 0); }
                    emAnimWas = false; // 已经开回来了，应急收尾别再动
                    MsDwmSet(h, 3, ref off, 4);
                    Thread.Sleep(700); // 最小化事件是异步送到钩子的，标记多留一会儿
                    MsRemoveProp(h, "MG_SNAP");
                }
                return res;
            }

            // 截窗口内容（PW_RENDERFULLCONTENT：Chromium / 商店应用 / 终端也截得到），去掉看不见的阴影边；全黑全白当没截到
            static Bitmap Grab(IntPtr h)
            {
                R wr, fr;
                if (!MsRect(h, out wr)) return null;
                int w = wr.Rr - wr.L, hh = wr.B - wr.T;
                if (w < 20 || hh < 20) return null;
                var full = new Bitmap(w, hh, System.Drawing.Imaging.PixelFormat.Format32bppArgb);
                using (var g = Graphics.FromImage(full))
                {
                    IntPtr dc = g.GetHdc();
                    bool ok = MsPrint(h, dc, 2);
                    g.ReleaseHdc(dc);
                    if (!ok) { full.Dispose(); return null; }
                }
                Rectangle crop = new Rectangle(0, 0, w, hh);
                if (MsDwmGet(h, 9 /* DWMWA_EXTENDED_FRAME_BOUNDS */, out fr, Marshal.SizeOf(typeof(R))) == 0)
                {
                    int l = Math.Max(0, fr.L - wr.L), t = Math.Max(0, fr.T - wr.T);
                    int cw = Math.Min(w - l, fr.Rr - fr.L), ch = Math.Min(hh - t, fr.B - fr.T);
                    if (cw > 20 && ch > 20) crop = new Rectangle(l, t, cw, ch);
                }
                Bitmap outBmp = full.Clone(crop, System.Drawing.Imaging.PixelFormat.Format32bppArgb);
                full.Dispose();
                if (LooksBlank(outBmp)) { outBmp.Dispose(); return null; }
                return outBmp;
            }

            static bool LooksBlank(Bitmap b)
            {
                int lit = 0, dark = 0, n = 0;
                for (int y = 2; y < b.Height; y += Math.Max(1, b.Height / 24))
                    for (int x = 2; x < b.Width; x += Math.Max(1, b.Width / 24))
                    {
                        Color c = b.GetPixel(x, y);
                        n++;
                        if (c.R + c.G + c.B < 24) dark++;
                        else if (c.R + c.G + c.B > 750) lit++;
                    }
                return n == 0 || dark > n * 0.985 || lit > n * 0.995;
            }
        }
    }
}
