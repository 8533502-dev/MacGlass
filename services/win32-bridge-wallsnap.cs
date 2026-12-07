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

        // 壁纸缩略图：主进程以前自己解码整张壁纸（4K 图同步解码、缩放要几百毫秒，换壁纸、动态壁纸每次更新都卡一下）
        //   wall-thumb <源图> <输出 jpg> <宽> <屏宽> <屏高>
        //   -> { ok, width, height, topLuma, luma }  亮度按屏幕比例从中间裁（壁纸是「填充」铺的），顶部 4% 是菜单栏那一条
        static readonly bool _wallThumbReg = AddCommandHandler(WallThumbCommand);
        static bool WallThumbCommand(string[] args)
        {
            if (args.Length < 1 || args[0] != "wall-thumb") return false;
            var res = new Dictionary<string, object>();
            try
            {
                string src = args.Length > 1 ? args[1] : "", outPath = args.Length > 2 ? args[2] : "";
                int maxW = Math.Max(64, Math.Min(4096, SafeInt(args.Length > 3 ? args[3] : "", 720)));
                int sw = SafeInt(args.Length > 4 ? args[4] : "", 16), sh = SafeInt(args.Length > 5 ? args[5] : "", 9);
                if (src.Length == 0 || outPath.Length == 0 || sw <= 0 || sh <= 0) res["error"] = "bad args";
                else
                {
                    using (var fsIn = File.OpenRead(src))
                    using (var img = Image.FromStream(fsIn, false, false))
                    {
                        int w = img.Width, h = img.Height;
                        int ow = Math.Min(maxW, w), oh = Math.Max(1, (int)Math.Round(h * (double)ow / w));
                        using (var outB = new Bitmap(ow, oh, PixelFormat.Format24bppRgb))
                        {
                            ThumbDraw(outB, img, ow, oh);
                            // 亮度：从原图缩到 96 宽再按像素算（和以前主进程里算法一样）
                            int tw = 96, th = Math.Max(1, (int)Math.Round(h * 96.0 / w));
                            using (var tiny = new Bitmap(tw, th, PixelFormat.Format24bppRgb))
                            {
                                ThumbDraw(tiny, img, tw, th);
                                int visH = Math.Min(th, (int)Math.Round(tw * (double)sh / sw));
                                int y0 = Math.Max(0, (int)Math.Round((th - visH) / 2.0));
                                int topRows = Math.Max(1, (int)Math.Round(visH * 0.04));
                                res["topLuma"] = ThumbLuma(tiny, y0, y0 + topRows);
                                res["luma"] = ThumbLuma(tiny, y0, y0 + visH);
                            }
                            ImageCodecInfo jpg = null;
                            foreach (var ci in ImageCodecInfo.GetImageEncoders()) if (ci.FormatID == ImageFormat.Jpeg.Guid) jpg = ci;
                            string tmp = outPath + ".tmp";
                            using (var ep = new EncoderParameters(1))
                            {
                                ep.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 82L);
                                if (jpg != null) outB.Save(tmp, jpg, ep); else outB.Save(tmp, ImageFormat.Jpeg);
                            }
                            if (File.Exists(outPath)) File.Delete(outPath);
                            File.Move(tmp, outPath);
                        }
                        res["ok"] = true;
                        res["width"] = w;
                        res["height"] = h;
                    }
                }
            }
            catch (Exception ex) { res["error"] = ex.Message; }
            Console.WriteLine(Json.Serialize(res));
            return true;
        }

        // 缩图：边缘按镜像取样。GDI+ 默认会把图外当成透明 / 黑色混进最外一圈，顶部那条（菜单栏的明暗）就偏暗
        static void ThumbDraw(Bitmap dst, Image src, int w, int h)
        {
            using (var g = Graphics.FromImage(dst))
            using (var ia = new ImageAttributes())
            {
                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                g.CompositingMode = CompositingMode.SourceCopy;
                ia.SetWrapMode(WrapMode.TileFlipXY);
                g.DrawImage(src, new Rectangle(0, 0, w, h), 0, 0, src.Width, src.Height, GraphicsUnit.Pixel, ia);
            }
        }

        static double ThumbLuma(Bitmap b, int y0, int y1)
        {
            double sum = 0; int n = 0;
            y1 = Math.Min(y1, b.Height);
            for (int y = Math.Max(0, y0); y < y1; y++)
                for (int x = 0; x < b.Width; x++)
                {
                    Color c = b.GetPixel(x, y);
                    sum += (0.2126 * c.R + 0.7152 * c.G + 0.0722 * c.B) / 255.0;
                    n++;
                }
            return n > 0 ? sum / n : 0.3;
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
