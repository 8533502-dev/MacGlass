using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;

namespace MacGlassBridge
{
    // 动态壁纸（Wallpaper Engine 之类）的静态截图：以前在 Electron 主进程里用 desktopCapturer 截全屏、压 JPEG，
    // 每次卡主进程 300 多毫秒（点什么都慢一下）。挪到 bridge 自己的进程里做，主进程只读结果文件。
    //   wall-snap <x> <y> <w> <h> <最大宽度> <输出路径>   物理像素屏幕坐标
    //   -> { ok:true } 写好了 / { flat:true } 截到的是全黑全白（被拦了）没写 / { error }
    // 截图不带 CAPTUREBLT：分层窗口（MacGlass 透明的菜单栏、程序坞、小组件）不会被截进来
    partial class Program
    {
        static readonly bool _wallSnapReg = AddCommandHandler(WallSnapCommand);

        static bool WallSnapCommand(string[] args)
        {
            if (args.Length < 1 || args[0] != "wall-snap") return false;
            var res = new Dictionary<string, object>();
            try
            {
                int x = SafeInt(args.Length > 1 ? args[1] : "", 0), y = SafeInt(args.Length > 2 ? args[2] : "", 0);
                int w = SafeInt(args.Length > 3 ? args[3] : "", 0), h = SafeInt(args.Length > 4 ? args[4] : "", 0);
                int maxW = SafeInt(args.Length > 5 ? args[5] : "", 1600);
                string outPath = args.Length > 6 ? args[6] : "";
                if (w < 64 || h < 64 || w > 16000 || h > 16000 || outPath.Length == 0) { res["error"] = "bad args"; }
                else WallSnap(x, y, w, h, Math.Max(320, Math.Min(4096, maxW)), outPath, res);
            }
            catch (Exception ex) { res["error"] = ex.Message; }
            Console.WriteLine(Json.Serialize(res));
            return true;
        }

        static void WallSnap(int x, int y, int w, int h, int maxW, string outPath, Dictionary<string, object> res)
        {
            using (var full = new Bitmap(w, h, PixelFormat.Format32bppArgb))
            {
                using (var g = Graphics.FromImage(full))
                {
                    IntPtr src = GetDC(IntPtr.Zero);
                    IntPtr dst = g.GetHdc();
                    try { BitBlt(dst, 0, 0, w, h, src, x, y, 0x00CC0020 /* SRCCOPY */); }
                    finally { g.ReleaseHdc(dst); ReleaseDC(IntPtr.Zero, src); }
                }
                int ow = Math.Min(maxW, w), oh = Math.Max(1, (int)Math.Round(h * (double)ow / w));
                using (var outB = new Bitmap(ow, oh, PixelFormat.Format24bppRgb))
                {
                    using (var g2 = Graphics.FromImage(outB))
                    {
                        g2.InterpolationMode = InterpolationMode.HighQualityBilinear;
                        g2.PixelOffsetMode = PixelOffsetMode.HighQuality;
                        g2.DrawImage(full, 0, 0, ow, oh);
                    }
                    // 全黑 / 全白：截图被拦了（受保护的内容、锁屏），不用
                    int lo = 255, hi = 0;
                    for (int sy = 0; sy < 18; sy++)
                        for (int sx = 0; sx < 32; sx++)
                        {
                            Color c = outB.GetPixel(Math.Min(ow - 1, sx * ow / 32 + ow / 64), Math.Min(oh - 1, sy * oh / 18 + oh / 36));
                            int v = (c.R + c.G + c.B) / 3;
                            if (v < lo) lo = v;
                            if (v > hi) hi = v;
                        }
                    if (hi - lo < 6) { res["flat"] = true; return; }
                    ImageCodecInfo jpg = null;
                    foreach (var ci in ImageCodecInfo.GetImageEncoders()) if (ci.FormatID == ImageFormat.Jpeg.Guid) jpg = ci;
                    string tmp = outPath + ".tmp";
                    if (jpg != null)
                    {
                        using (var ep = new EncoderParameters(1))
                        {
                            ep.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 85L);
                            outB.Save(tmp, jpg, ep);
                        }
                    }
                    else outB.Save(tmp, ImageFormat.Jpeg);
                    if (File.Exists(outPath)) File.Delete(outPath);
                    File.Move(tmp, outPath);
                    res["ok"] = true;
                    res["width"] = ow;
                    res["height"] = oh;
                }
            }
        }
    }
}
