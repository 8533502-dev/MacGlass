using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;

namespace MacGlassBridge
{
    partial class Program
    {
        // screen-rect <左> <上> <宽> <高> <缩小倍数> <输出文件>：截屏幕上一块（物理像素），缩小后存 JPEG。
        // 控制中心这类面板打开前截它背后的那一块，页面里模糊、提饱和度后当背景（macOS 的材质效果；系统亚克力只能 8px 圆角、是方框）
        static readonly bool _screenRectReg = AddCommandHandler(ScreenRectCommand);

        static bool ScreenRectCommand(string[] args)
        {
            if (args.Length < 1 || args[0] != "screen-rect") return false;
            try
            {
                int x = int.Parse(args[1]), y = int.Parse(args[2]), w = int.Parse(args[3]), h = int.Parse(args[4]);
                int div = Math.Max(1, Math.Min(16, int.Parse(args[5])));
                string outPath = args[6];
                if (w < 8 || h < 8 || w > 8000 || h > 8000) { Console.WriteLine("{\"ok\":false}"); return true; }
                using (var full = new Bitmap(w, h, PixelFormat.Format32bppArgb))
                {
                    using (var g = Graphics.FromImage(full))
                        if (!ScreenCopy(g, x, y, w, h)) { Console.WriteLine("{\"ok\":false}"); return true; }
                    int tw = Math.Max(1, w / div), th = Math.Max(1, h / div);
                    using (var small = new Bitmap(tw, th, PixelFormat.Format24bppRgb))
                    {
                        using (var g2 = Graphics.FromImage(small))
                        {
                            g2.InterpolationMode = InterpolationMode.HighQualityBilinear;
                            g2.PixelOffsetMode = PixelOffsetMode.Half;
                            g2.DrawImage(full, new Rectangle(0, 0, tw, th), new Rectangle(0, 0, w, h), GraphicsUnit.Pixel);
                        }
                        Directory.CreateDirectory(Path.GetDirectoryName(outPath));
                        string tmp = outPath + ".tmp";
                        SaveJpeg(small, tmp, 80);
                        if (File.Exists(outPath)) File.Delete(outPath);
                        File.Move(tmp, outPath);
                    }
                }
                Console.WriteLine(Json.Serialize(new System.Collections.Generic.Dictionary<string, object> { { "ok", true }, { "path", outPath } }));
            }
            catch { Console.WriteLine("{\"ok\":false}"); }
            return true;
        }
    }
}
