using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;

namespace MacGlassBridge
{
    // 诊断：icon-debug <路径列表文件（每行一个）>
    // 对每个应用分别试三种取图标的方法，记下取到的尺寸、不透明范围、平均颜色和 32px 小图，方便看到底哪一步出了错
    partial class Program
    {
        static readonly bool _diagReg = AddCommandHandler(DiagCommand);

        static bool DiagCommand(string[] args)
        {
            if (args.Length < 2 || args[0] != "icon-debug") return false;
            var list = new List<Dictionary<string, object>>();
            string[] paths;
            try { paths = File.ReadAllLines(args[1]); } catch { paths = new string[0]; }
            foreach (var raw in paths)
            {
                string p = raw.Trim();
                if (p.Length == 0) continue;
                var row = new Dictionary<string, object> { { "path", p } };
                bool isShell = p.StartsWith("shell:", StringComparison.OrdinalIgnoreCase);
                try
                {
                    if (isShell)
                    {
                        string aumid = p.Substring(p.LastIndexOf('\\') + 1);
                        int bang = aumid.IndexOf('!');
                        row["pkgRoot"] = bang > 0 ? FindPackageRoot(aumid.Substring(0, bang)) : "";
                        string logo = GetPackagedAppLogo(aumid);
                        row["logoFile"] = logo;
                        if (logo.Length > 0)
                        {
                            try { using (var b = new Bitmap(logo)) row["logo"] = DescribeBitmap(b); } catch (Exception ex) { row["logo"] = ex.Message; }
                        }
                        using (var b = GetShellItemImage(p, 256)) row["shellImage"] = b == null ? null : DescribeBitmap(b);
                    }
                    else
                    {
                        row["exists"] = File.Exists(p);
                    }
                    using (var b = GetSystemIcon(p, 4)) row["sysJumbo"] = b == null ? null : DescribeBitmap(b);
                    using (var b = GetSystemIcon(p, 2)) row["sysXL"] = b == null ? null : DescribeBitmap(b);
                }
                catch (Exception ex) { row["error"] = ex.Message; }
                list.Add(row);
            }
            Console.WriteLine(Json.Serialize(list));
            return true;
        }

        static Dictionary<string, object> DescribeBitmap(Bitmap b)
        {
            var r = OpaqueBounds(b);
            long sr = 0, sg = 0, sb = 0, n = 0;
            var data = b.Width <= 512 && b.Height <= 512 ? b : null;
            if (data != null)
            {
                for (int y = 0; y < b.Height; y += 4)
                    for (int x = 0; x < b.Width; x += 4)
                    {
                        Color c = b.GetPixel(x, y);
                        if (c.A < 128) continue;
                        sr += c.R; sg += c.G; sb += c.B; n++;
                    }
            }
            string thumb = "";
            try
            {
                using (var t = new Bitmap(32, 32, PixelFormat.Format32bppArgb))
                {
                    using (var g = Graphics.FromImage(t))
                    {
                        g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                        g.DrawImage(b, 0, 0, 32, 32);
                    }
                    using (var ms = new MemoryStream())
                    {
                        t.Save(ms, ImageFormat.Png);
                        thumb = "data:image/png;base64," + Convert.ToBase64String(ms.ToArray());
                    }
                }
            }
            catch { }
            return new Dictionary<string, object>
            {
                { "w", b.Width }, { "h", b.Height },
                { "opaque", r.IsEmpty ? "" : (r.X + "," + r.Y + "," + r.Width + "x" + r.Height) },
                { "mean", n == 0 ? "" : ((sr / n) + "," + (sg / n) + "," + (sb / n)) },
                { "png32", thumb }
            };
        }
    }
}
