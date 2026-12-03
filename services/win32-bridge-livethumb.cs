using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

namespace MacGlassBridge
{
    // 调度中心里截不到画面的窗口（微信等：PrintWindow 是黑的，窗口又被挡着没法从屏幕取）：
    // 用系统的实时缩略图（DWM thumbnail，任务栏预览用的就是它），由系统直接合成，软件让不让截、窗口挡没挡住都能显示。
    // 缩略图只能画进本进程自己的窗口，所以在调度中心卡片的位置盖一个鼠标点得穿、不抢焦点的小窗口来显示。
    //   live-thumb-host <MacGlass pid>   常驻；标准输入一行一条：
    //     show <src>,<l>,<t>,<r>,<b>,<圆角px>;...   （物理像素屏幕坐标）
    //     hide
    //     snap   把现在显示着的每块从屏幕取下来存成 mc-<src>.jpg，输出 {"event":"live-snap","hwnd":..,"path":..}
    partial class Program
    {
        static readonly bool _liveThumbReg = AddCommandHandler(LiveThumbCommand);

        static bool LiveThumbCommand(string[] args)
        {
            if (args.Length < 1 || args[0] != "live-thumb-host") return false;
            int parent = args.Length > 1 ? SafeInt(args[1], 0) : 0;
            LiveThumbHost.Run(parent);
            return true;
        }

        static class LiveThumbHost
        {
            [StructLayout(LayoutKind.Sequential)] struct RC { public int L, T, R, B; }
            [StructLayout(LayoutKind.Sequential)] struct SZ { public int W, H; }
            [StructLayout(LayoutKind.Sequential)]
            struct TP
            {
                public uint dwFlags;
                public RC rcDestination;
                public RC rcSource;
                public byte opacity;
                public int fVisible;
                public int fSourceClientAreaOnly;
            }
            [DllImport("dwmapi.dll")] static extern int DwmRegisterThumbnail(IntPtr dest, IntPtr src, out IntPtr thumb);
            [DllImport("dwmapi.dll")] static extern int DwmUnregisterThumbnail(IntPtr thumb);
            [DllImport("dwmapi.dll")] static extern int DwmUpdateThumbnailProperties(IntPtr thumb, ref TP p);
            [DllImport("dwmapi.dll")] static extern int DwmQueryThumbnailSourceSize(IntPtr thumb, out SZ size);
            [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr h, int attr, ref int v, int size);
            [DllImport("user32.dll")] static extern bool SetLayeredWindowAttributes(IntPtr h, uint key, byte alpha, uint flags);
            [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint f);
            [DllImport("user32.dll")] static extern int SetWindowRgn(IntPtr h, IntPtr rgn, bool redraw);
            [DllImport("gdi32.dll")] static extern IntPtr CreateRoundRectRgn(int l, int t, int r, int b, int w, int h);
            [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
            [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RC r);
            [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out RC r, int size);

            const uint TNP_RECTDEST = 1, TNP_RECTSRC = 2, TNP_OPACITY = 4, TNP_VISIBLE = 8, TNP_CLIENTONLY = 0x10;

            class Overlay : Form
            {
                public IntPtr Src, Thumb;
                public int X, Y, W, H;
                protected override CreateParams CreateParams
                {
                    get
                    {
                        var cp = base.CreateParams;
                        cp.Style = unchecked((int)0x80000000); // WS_POPUP
                        // TOOLWINDOW | TOPMOST | NOACTIVATE | TRANSPARENT | LAYERED：不进任务栏、在最上面、不抢焦点、鼠标点得穿
                        cp.ExStyle |= 0x80 | 0x8 | 0x08000000 | 0x20 | 0x80000;
                        return cp;
                    }
                }
                protected override bool ShowWithoutActivation { get { return true; } }
                public Overlay()
                {
                    FormBorderStyle = FormBorderStyle.None;
                    ShowInTaskbar = false;
                    StartPosition = FormStartPosition.Manual;
                    BackColor = Color.FromArgb(40, 42, 48);
                    AutoScaleMode = AutoScaleMode.None;
                }
            }

            static Form host;
            static readonly List<Overlay> overlays = new List<Overlay>();
            static readonly object outLock = new object();
            static System.Windows.Forms.Timer fadeTimer;
            static int fadeStep;

            static void Emit(string json)
            {
                lock (outLock) { try { Console.Out.WriteLine(json); Console.Out.Flush(); } catch { } }
            }

            public static void Run(int parentPid)
            {
                host = new Form { ShowInTaskbar = false, FormBorderStyle = FormBorderStyle.None, Size = new Size(1, 1), StartPosition = FormStartPosition.Manual, Location = new Point(-32000, -32000), Opacity = 0 };
                var _h = host.Handle;
                var reader = new Thread(() =>
                {
                    string line;
                    try
                    {
                        while ((line = Console.In.ReadLine()) != null)
                        {
                            string l = line.Trim();
                            if (l.Length == 0) continue;
                            try { host.BeginInvoke(new Action(() => Handle(l))); } catch { }
                        }
                    }
                    catch { }
                    try { host.BeginInvoke(new Action(() => { HideAll(); Application.Exit(); })); } catch { Environment.Exit(0); }
                });
                reader.IsBackground = true;
                reader.Start();
                if (parentPid > 0)
                {
                    var watch = new System.Windows.Forms.Timer { Interval = 2000 };
                    watch.Tick += delegate
                    {
                        bool alive = false;
                        try { var p = Process.GetProcessById(parentPid); alive = !p.HasExited; } catch { }
                        if (!alive) { HideAll(); Application.Exit(); }
                    };
                    watch.Start();
                }
                Emit("{\"event\":\"live-ready\"}");
                Application.Run();
            }

            static void Handle(string line)
            {
                if (line == "hide") { HideAll(); return; }
                if (line == "snap") { Snap(); return; }
                if (line.StartsWith("show "))
                {
                    HideAll();
                    foreach (var part in line.Substring(5).Split(';'))
                    {
                        var v = part.Split(',');
                        if (v.Length < 5) continue;
                        long src;
                        int l, t, r, b, rad = 0;
                        if (!long.TryParse(v[0], out src) || !int.TryParse(v[1], out l) || !int.TryParse(v[2], out t) || !int.TryParse(v[3], out r) || !int.TryParse(v[4], out b)) continue;
                        if (v.Length > 5) int.TryParse(v[5], out rad);
                        if (r - l < 8 || b - t < 8 || !IsWindow(new IntPtr(src))) continue;
                        ShowOne(new IntPtr(src), l, t, r - l, b - t, rad);
                    }
                    StartFade();
                    Emit("{\"event\":\"live-shown\",\"n\":" + overlays.Count + "}");
                }
            }

            static void ShowOne(IntPtr src, int x, int y, int w, int h, int rad)
            {
                var o = new Overlay { Src = src, X = x, Y = y, W = w, H = h };
                IntPtr oh = o.Handle;
                SetLayeredWindowAttributes(oh, 0, 255, 2); // LWA_ALPHA
                if (rad > 0)
                {
                    SetWindowRgn(oh, CreateRoundRectRgn(0, 0, w + 1, h + 1, rad * 2, rad * 2), false);
                    int pref = 2; // Win11 圆角
                    try { DwmSetWindowAttribute(oh, 33, ref pref, 4); } catch { }
                }
                IntPtr thumb;
                if (DwmRegisterThumbnail(oh, src, out thumb) != 0 || thumb == IntPtr.Zero) { o.Dispose(); return; }
                o.Thumb = thumb;
                // 只取窗口看得见的部分（去掉阴影和透明边框）；缩略图的坐标按窗口外框算
                var p = new TP { dwFlags = TNP_RECTDEST | TNP_VISIBLE | TNP_OPACITY | TNP_CLIENTONLY, rcDestination = new RC { L = 0, T = 0, R = w, B = h }, opacity = 0, fVisible = 1, fSourceClientAreaOnly = 0 };
                RC win, vis;
                SZ ss;
                if (GetWindowRect(src, out win) && DwmGetWindowAttribute(src, 9 /* DWMWA_EXTENDED_FRAME_BOUNDS */, out vis, Marshal.SizeOf(typeof(RC))) == 0
                    && DwmQueryThumbnailSourceSize(thumb, out ss) == 0 && ss.W > 0 && ss.H > 0 && win.R > win.L && win.B > win.T)
                {
                    double kx = (double)ss.W / (win.R - win.L), ky = (double)ss.H / (win.B - win.T);
                    p.rcSource = new RC
                    {
                        L = (int)Math.Round(Math.Max(0, vis.L - win.L) * kx),
                        T = (int)Math.Round(Math.Max(0, vis.T - win.T) * ky),
                        R = (int)Math.Round(Math.Min(win.R - win.L, vis.R - win.L) * kx),
                        B = (int)Math.Round(Math.Min(win.B - win.T, vis.B - win.T) * ky),
                    };
                    if (p.rcSource.R - p.rcSource.L > 8 && p.rcSource.B - p.rcSource.T > 8) p.dwFlags |= TNP_RECTSRC;
                }
                DwmUpdateThumbnailProperties(thumb, ref p);
                o.Show();
                // HWND_TOPMOST，盖在调度中心上面；不激活
                SetWindowPos(oh, new IntPtr(-1), x, y, w, h, 0x0010 | 0x0040);
                overlays.Add(o);
            }

            // 淡入（约 120ms），和调度中心里别的卡片一起出现不突兀
            static void StartFade()
            {
                if (fadeTimer == null)
                {
                    fadeTimer = new System.Windows.Forms.Timer { Interval = 15 };
                    fadeTimer.Tick += delegate
                    {
                        fadeStep++;
                        byte a = (byte)Math.Min(255, fadeStep * 32);
                        foreach (var o in overlays) SetOpacity(o, a);
                        if (a >= 255) fadeTimer.Stop();
                    };
                }
                fadeStep = 0;
                fadeTimer.Start();
            }

            static void SetOpacity(Overlay o, byte a)
            {
                if (o.Thumb == IntPtr.Zero) return;
                var p = new TP { dwFlags = TNP_OPACITY, opacity = a };
                DwmUpdateThumbnailProperties(o.Thumb, ref p);
            }

            static void HideAll()
            {
                if (fadeTimer != null) fadeTimer.Stop();
                foreach (var o in overlays)
                {
                    try { if (o.Thumb != IntPtr.Zero) DwmUnregisterThumbnail(o.Thumb); } catch { }
                    try { o.Hide(); o.Dispose(); } catch { }
                }
                overlays.Clear();
            }

            // 实时画面取一张下来，调度中心卡片底下换上，下次打开也先有图
            static void Snap()
            {
                foreach (var o in overlays)
                {
                    try
                    {
                        if (o.W < 20 || o.H < 20) continue;
                        Directory.CreateDirectory(ThumbCacheDir);
                        string path = Path.Combine(ThumbCacheDir, "mc-" + o.Src.ToInt64() + ".jpg");
                        using (var bmp = new Bitmap(o.W, o.H, System.Drawing.Imaging.PixelFormat.Format32bppArgb))
                        {
                            using (var g = Graphics.FromImage(bmp))
                                if (!ScreenCopy(g, o.X, o.Y, o.W, o.H)) continue;
                            if (WinFix.LooksBlank(bmp)) continue;
                            using (var outBmp = new Bitmap(o.W, o.H, System.Drawing.Imaging.PixelFormat.Format24bppRgb))
                            {
                                using (var g2 = Graphics.FromImage(outBmp)) g2.DrawImage(bmp, 0, 0, o.W, o.H);
                                string tmp = path + ".tmp";
                                SaveJpeg(outBmp, tmp, 90);
                                if (File.Exists(path)) File.Delete(path);
                                File.Move(tmp, path);
                            }
                        }
                        Emit("{\"event\":\"live-snap\",\"hwnd\":\"" + o.Src.ToInt64() + "\",\"path\":" + Json.Serialize(path) + "}");
                    }
                    catch { }
                }
            }
        }
    }
}
