# 生成 1:1 macOS 风格高分多 DPI（32/48/64/96）超采样鼠标指针套件（含 s / m / l / xl 四档大小）
# 全部 100% 原创矢量路径，4× 超采样抗锯齿 + 32-bit ARGB 多尺寸 .cur 容器，在 100%~200% DPI 下皆锐利无锯齿。
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$outBase = Join-Path $root 'services\cursors\macos'

$csharp = @'
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;

public static class MacCursorGen
{
    static readonly int[] Sizes = new[] { 32, 48, 64, 96 };

    public static void BuildAll(string baseDir, string previewPng)
    {
        var presets = new Tuple<string, float>[]
        {
            Tuple.Create("s", 0.80f),
            Tuple.Create("m", 1.00f),
            Tuple.Create("l", 1.24f),
            Tuple.Create("xl", 1.48f),
        };
        string[] roles = new[]
        {
            "Arrow", "Help", "AppStarting", "Wait", "Crosshair", "IBeam",
            "NWPen", "No", "SizeNS", "SizeWE", "SizeNWSE", "SizeNESW",
            "SizeAll", "UpArrow", "Hand"
        };

        foreach (var pr in presets)
        {
            string dir = Path.Combine(baseDir, pr.Item1);
            Directory.CreateDirectory(dir);
            foreach (string role in roles)
            {
                WriteMultiCur(Path.Combine(dir, role + ".cur"), role, pr.Item2);
            }
        }

        // 同时保留根目录一份标准(m)尺寸兜底兼容旧路径
        foreach (string role in roles)
        {
            File.Copy(Path.Combine(baseDir, "m", role + ".cur"), Path.Combine(baseDir, role + ".cur"), true);
        }

        if (!string.IsNullOrEmpty(previewPng))
        {
            WritePreviewSheet(previewPng, roles, presets);
        }
    }

    static void WritePreviewSheet(string path, string[] roles, Tuple<string, float>[] presets)
    {
        int cell = 64;
        int w = roles.Length * cell;
        int h = presets.Length * cell;
        using (var sheet = new Bitmap(w, h, PixelFormat.Format32bppArgb))
        using (var g = Graphics.FromImage(sheet))
        {
            g.Clear(Color.FromArgb(255, 225, 232, 242));
            for (int r = 0; r < presets.Length; r++)
            {
                for (int c = 0; c < roles.Length; c++)
                {
                    if ((r + c) % 2 == 1)
                    {
                        using (var br = new SolidBrush(Color.FromArgb(255, 42, 48, 58)))
                            g.FillRectangle(br, c * cell, r * cell, cell, cell);
                    }
                    int hx, hy;
                    using (var bmp = RenderCursor(roles[c], 48, presets[r].Item2, out hx, out hy))
                    {
                        g.DrawImage(bmp, c * cell + 8, r * cell + 8, 48, 48);
                    }
                }
            }
            string d = Path.GetDirectoryName(path);
            if (!string.IsNullOrEmpty(d)) Directory.CreateDirectory(d);
            sheet.Save(path, ImageFormat.Png);
        }
    }

    static void WriteMultiCur(string outPath, string role, float scale)
    {
        var entries = new List<Tuple<int, int, int, byte[]>>();
        foreach (int sz in Sizes)
        {
            int hx, hy;
            using (var bmp = RenderCursor(role, sz, scale, out hx, out hy))
            {
                byte[] dib = BuildCurDib(bmp);
                entries.Add(Tuple.Create(sz, hx, hy, dib));
            }
        }

        using (var ms = new MemoryStream())
        using (var bw = new BinaryWriter(ms))
        {
            // ICONDIR header (type = 2 for CUR)
            bw.Write((ushort)0);
            bw.Write((ushort)2);
            bw.Write((ushort)entries.Count);

            int offset = 6 + entries.Count * 16;
            foreach (var e in entries)
            {
                int sz = e.Item1;
                bw.Write((byte)(sz >= 256 ? 0 : sz));
                bw.Write((byte)(sz >= 256 ? 0 : sz));
                bw.Write((byte)0);
                bw.Write((byte)0);
                bw.Write((ushort)Math.Max(0, Math.Min(sz - 1, e.Item2)));
                bw.Write((ushort)Math.Max(0, Math.Min(sz - 1, e.Item3)));
                bw.Write((uint)e.Item4.Length);
                bw.Write((uint)offset);
                offset += e.Item4.Length;
            }
            foreach (var e in entries)
            {
                bw.Write(e.Item4);
            }
            File.WriteAllBytes(outPath, ms.ToArray());
        }
    }

    static byte[] BuildCurDib(Bitmap bmp)
    {
        int w = bmp.Width;
        int h = bmp.Height;
        int andRowBytes = ((w + 31) / 32) * 4;
        int xorBytes = w * h * 4;
        int andBytes = andRowBytes * h;

        var rect = new Rectangle(0, 0, w, h);
        var bd = bmp.LockBits(rect, ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
        byte[] src = new byte[Math.Abs(bd.Stride) * h];
        Marshal.Copy(bd.Scan0, src, 0, src.Length);
        int stride = bd.Stride;
        bmp.UnlockBits(bd);

        using (var ms = new MemoryStream(40 + xorBytes + andBytes))
        using (var bw = new BinaryWriter(ms))
        {
            // BITMAPINFOHEADER (40 bytes)
            bw.Write((uint)40);
            bw.Write((int)w);
            bw.Write((int)(h * 2)); // XOR + AND height
            bw.Write((ushort)1);
            bw.Write((ushort)32);
            bw.Write((uint)0); // BI_RGB
            bw.Write((uint)(xorBytes + andBytes));
            bw.Write((int)0);
            bw.Write((int)0);
            bw.Write((uint)0);
            bw.Write((uint)0);

            // XOR bitmap (bottom-up BGRA)
            for (int y = h - 1; y >= 0; y--)
            {
                int row = y * stride;
                for (int x = 0; x < w; x++)
                {
                    int i = row + x * 4;
                    bw.Write(src[i]);     // B
                    bw.Write(src[i + 1]); // G
                    bw.Write(src[i + 2]); // R
                    bw.Write(src[i + 3]); // A
                }
            }

            // AND mask (bottom-up 1bpp: 1 = transparent)
            byte[] andRow = new byte[andRowBytes];
            for (int y = h - 1; y >= 0; y--)
            {
                Array.Clear(andRow, 0, andRowBytes);
                int row = y * stride;
                for (int x = 0; x < w; x++)
                {
                    byte a = src[row + x * 4 + 3];
                    if (a < 16) andRow[x >> 3] |= (byte)(0x80 >> (x & 7));
                }
                bw.Write(andRow);
            }
            return ms.ToArray();
        }
    }

    static Bitmap RenderCursor(string role, int size, float sizeScale, out int hotX, out int hotY)
    {
        // 4× 超采样渲染到高分画布再高质量 Bicubic 下采样，线条边缘极度顺滑且锐利
        const int SS = 4;
        int hi = size * SS;
        float u = (hi / 32f); // 逻辑坐标系 0..32（按 32×32 标准光标画布设计）
        // 视觉缩放：标准(m=1.0) 下箭头高约 18.8px / 32px，1:1 对齐真实 macOS 尺寸
        float s = sizeScale;
        // 确保最大档(xl)不裁切出 32×32 画布
        float k = u;

        hotX = 0; hotY = 0;
        using (var hiBmp = new Bitmap(hi, hi, PixelFormat.Format32bppArgb))
        {
            using (var g = Graphics.FromImage(hiBmp))
            {
                g.SmoothingMode = SmoothingMode.AntiAlias;
                g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                g.CompositingQuality = CompositingQuality.HighQuality;
                g.Clear(Color.Transparent);

                // 每个图形在逻辑坐标系中绘出
                switch (role)
                {
                    case "Arrow":
                    {
                        float ox = 3.0f, oy = 2.0f;
                        DrawMacArrow(g, ox * k, oy * k, k * s);
                        hotX = (int)Math.Round(ox * size / 32f);
                        hotY = (int)Math.Round(oy * size / 32f);
                        break;
                    }
                    case "Help":
                    {
                        float ox = 2.5f, oy = 1.8f;
                        DrawMacArrow(g, ox * k, oy * k, k * Math.Min(s, 1.28f));
                        DrawHelpBadge(g, (ox + 11.2f * Math.Min(s, 1.28f)) * k, (oy + 12.8f * Math.Min(s, 1.28f)) * k, k * Math.Min(s, 1.25f));
                        hotX = (int)Math.Round(ox * size / 32f);
                        hotY = (int)Math.Round(oy * size / 32f);
                        break;
                    }
                    case "AppStarting":
                    {
                        float ox = 2.2f, oy = 1.8f;
                        float ms = Math.Min(s, 1.24f);
                        DrawMacArrow(g, ox * k, oy * k, k * ms);
                        DrawBeachball(g, (ox + 13.5f * ms) * k, (oy + 15.2f * ms) * k, 5.2f * ms * k);
                        hotX = (int)Math.Round(ox * size / 32f);
                        hotY = (int)Math.Round(oy * size / 32f);
                        break;
                    }
                    case "Wait":
                    {
                        float cx = 16f, cy = 16f;
                        DrawBeachball(g, cx * k, cy * k, 8.6f * Math.Min(s, 1.38f) * k);
                        hotX = size / 2; hotY = size / 2;
                        break;
                    }
                    case "No":
                    {
                        float ox = 2.2f, oy = 1.8f;
                        float ms = Math.Min(s, 1.24f);
                        DrawMacArrow(g, ox * k, oy * k, k * ms);
                        DrawNoBadge(g, (ox + 13.2f * ms) * k, (oy + 15.0f * ms) * k, 4.8f * ms * k);
                        hotX = (int)Math.Round(ox * size / 32f);
                        hotY = (int)Math.Round(oy * size / 32f);
                        break;
                    }
                    case "Hand":
                    {
                        float ms = Math.Min(s, 1.32f);
                        float hxLog, hyLog;
                        DrawMacHand(g, 16f * k, 16f * k, k * ms, out hxLog, out hyLog);
                        hotX = (int)Math.Round(hxLog * size / 32f);
                        hotY = (int)Math.Round(hyLog * size / 32f);
                        break;
                    }
                    case "IBeam":
                    {
                        DrawMacIBeam(g, 16f * k, 16f * k, k * Math.Min(s, 1.35f));
                        hotX = size / 2; hotY = size / 2;
                        break;
                    }
                    case "Crosshair":
                    {
                        DrawMacCrosshair(g, 16f * k, 16f * k, k * Math.Min(s, 1.35f));
                        hotX = size / 2; hotY = size / 2;
                        break;
                    }
                    case "SizeNS":
                    {
                        DrawMacResize(g, 16f * k, 16f * k, k * Math.Min(s, 1.32f), 0f);
                        hotX = size / 2; hotY = size / 2;
                        break;
                    }
                    case "SizeWE":
                    {
                        DrawMacResize(g, 16f * k, 16f * k, k * Math.Min(s, 1.32f), 90f);
                        hotX = size / 2; hotY = size / 2;
                        break;
                    }
                    case "SizeNWSE":
                    {
                        DrawMacResize(g, 16f * k, 16f * k, k * Math.Min(s, 1.32f), -45f);
                        hotX = size / 2; hotY = size / 2;
                        break;
                    }
                    case "SizeNESW":
                    {
                        DrawMacResize(g, 16f * k, 16f * k, k * Math.Min(s, 1.32f), 45f);
                        hotX = size / 2; hotY = size / 2;
                        break;
                    }
                    case "SizeAll":
                    {
                        DrawMacMoveAll(g, 16f * k, 16f * k, k * Math.Min(s, 1.30f));
                        hotX = size / 2; hotY = size / 2;
                        break;
                    }
                    case "UpArrow":
                    {
                        DrawMacUpArrow(g, 16f * k, 16f * k, k * Math.Min(s, 1.32f));
                        hotX = size / 2;
                        hotY = (int)Math.Round((16f - 8.5f * Math.Min(s, 1.32f)) * size / 32f);
                        break;
                    }
                    case "NWPen":
                    {
                        float ox = 4.0f, oy = 4.0f;
                        DrawMacPen(g, ox * k, oy * k, k * Math.Min(s, 1.28f));
                        hotX = (int)Math.Round(ox * size / 32f);
                        hotY = (int)Math.Round(oy * size / 32f);
                        break;
                    }
                }
            }

            var dst = new Bitmap(size, size, PixelFormat.Format32bppArgb);
            using (var gd = Graphics.FromImage(dst))
            {
                gd.SmoothingMode = SmoothingMode.HighQuality;
                gd.InterpolationMode = InterpolationMode.HighQualityBicubic;
                gd.PixelOffsetMode = PixelOffsetMode.HighQuality;
                gd.CompositingQuality = CompositingQuality.HighQuality;
                gd.Clear(Color.Transparent);
                gd.DrawImage(hiBmp, new Rectangle(0, 0, size, size), new Rectangle(0, 0, hi, hi), GraphicsUnit.Pixel);
            }
            return dst;
        }
    }

    // 1:1 macOS 经典细长黑色指针（含精确凹口箭尾 + 1.3px 纯白描边 + 柔和阴影）
    static void DrawMacArrow(Graphics g, float ox, float oy, float u)
    {
        PointF[] pts = new[]
        {
            new PointF(ox + 0.0f * u, oy + 0.0f * u),
            new PointF(ox + 0.0f * u, oy + 15.8f * u),
            new PointF(ox + 3.65f * u, oy + 12.25f * u),
            new PointF(ox + 6.55f * u, oy + 18.2f * u),
            new PointF(ox + 8.95f * u, oy + 17.05f * u),
            new PointF(ox + 6.10f * u, oy + 11.20f * u),
            new PointF(ox + 11.25f * u, oy + 11.20f * u),
        };
        DrawShadowedPath(g, pts, Color.Black, Color.White, 1.32f * u, 0.35f * u, 1.05f * u);
    }

    static void DrawShadowedPath(Graphics g, PointF[] pts, Color fill, Color stroke, float strokeW, float shX, float shY)
    {
        using (var path = new GraphicsPath())
        {
            path.AddPolygon(pts);
            // 柔和多层 macOS 投影
            using (var sh = (GraphicsPath)path.Clone())
            using (var m = new Matrix())
            {
                m.Translate(shX, shY);
                sh.Transform(m);
                using (var pSh1 = new Pen(Color.FromArgb(46, 0, 0, 0), strokeW + 1.8f * (strokeW / 1.32f)) { LineJoin = LineJoin.Round })
                using (var pSh2 = new Pen(Color.FromArgb(26, 0, 0, 0), strokeW + 3.2f * (strokeW / 1.32f)) { LineJoin = LineJoin.Round })
                using (var brSh = new SolidBrush(Color.FromArgb(44, 0, 0, 0)))
                {
                    g.DrawPath(pSh2, sh);
                    g.DrawPath(pSh1, sh);
                    g.FillPath(brSh, sh);
                }
            }
            // 纯白外描边 + 实心黑填充
            using (var pen = new Pen(stroke, strokeW * 2f) { LineJoin = LineJoin.Round, StartCap = LineCap.Round, EndCap = LineCap.Round })
            using (var br = new SolidBrush(fill))
            {
                g.DrawPath(pen, path);
                g.FillPath(br, path);
            }
        }
    }

    // 1:1 macOS 经典白色指向手套（Hand）
    static void DrawMacHand(Graphics g, float cx, float cy, float u, out float hotXLog, out float hotYLog)
    {
        // 手指尖位于相对中心 (-2.2, -9.2)
        float ox = cx - 9.5f * u;
        float oy = cy - 9.5f * u;
        hotXLog = 16f - 2.2f * (u / (g.DpiX > 0 ? 1 : 1)); // overwritten below with exact log coord
        // 用精确的逻辑坐标构造平滑手套路径
        using (var p = new GraphicsPath())
        {
            float x0 = cx - 2.5f * u;
            float y0 = cy - 9.0f * u;
            // 食指 + 中指/无名指/小指指节 + 掌部 + 拇指
            p.AddLines(new[]
            {
                new PointF(x0 - 1.15f * u, y0 + 0.6f * u),
                new PointF(x0 - 0.55f * u, y0 - 0.1f * u),
                new PointF(x0 + 0.55f * u, y0 - 0.1f * u),
                new PointF(x0 + 1.20f * u, y0 + 0.65f * u),
                new PointF(x0 + 1.25f * u, y0 + 6.4f * u),
                // 中指拱
                new PointF(x0 + 2.3f * u, y0 + 5.7f * u),
                new PointF(x0 + 3.55f * u, y0 + 6.0f * u),
                new PointF(x0 + 4.05f * u, y0 + 7.1f * u),
                // 无名指拱
                new PointF(x0 + 5.2f * u, y0 + 6.5f * u),
                new PointF(x0 + 6.4f * u, y0 + 7.0f * u),
                new PointF(x0 + 6.8f * u, y0 + 8.1f * u),
                // 小指拱
                new PointF(x0 + 7.9f * u, y0 + 7.8f * u),
                new PointF(x0 + 8.9f * u, y0 + 8.6f * u),
                new PointF(x0 + 8.9f * u, y0 + 12.8f * u),
                // 手腕底边
                new PointF(x0 + 7.4f * u, y0 + 16.4f * u),
                new PointF(x0 + 6.4f * u, y0 + 17.5f * u),
                new PointF(x0 - 0.4f * u, y0 + 17.5f * u),
                new PointF(x0 - 1.7f * u, y0 + 15.6f * u),
                // 左侧大拇指
                new PointF(x0 - 4.5f * u, y0 + 11.4f * u),
                new PointF(x0 - 5.2f * u, y0 + 9.8f * u),
                new PointF(x0 - 4.4f * u, y0 + 8.6f * u),
                new PointF(x0 - 3.0f * u, y0 + 8.9f * u),
                new PointF(x0 - 1.2f * u, y0 + 10.6f * u),
                new PointF(x0 - 1.2f * u, y0 + 0.6f * u),
            });
            p.CloseFigure();

            // 投影
            using (var sh = (GraphicsPath)p.Clone())
            using (var m = new Matrix())
            {
                m.Translate(0.35f * u, 1.0f * u);
                sh.Transform(m);
                using (var pSh = new Pen(Color.FromArgb(46, 0, 0, 0), 2.4f * u) { LineJoin = LineJoin.Round })
                using (var brSh = new SolidBrush(Color.FromArgb(42, 0, 0, 0)))
                {
                    g.DrawPath(pSh, sh);
                    g.FillPath(brSh, sh);
                }
            }
            // 纯白填充 + 锐利黑边（macOS 经典手套）
            using (var br = new LinearGradientBrush(new PointF(x0, y0), new PointF(x0, y0 + 18f * u), Color.White, Color.FromArgb(255, 240, 242, 246)))
            using (var pen = new Pen(Color.Black, 1.22f * u) { LineJoin = LineJoin.Round })
            {
                g.FillPath(br, p);
                g.DrawPath(pen, p);
            }
            // 掌背三条细腻指缝线条
            using (var fp = new Pen(Color.FromArgb(210, 0, 0, 0), 0.85f * u) { StartCap = LineCap.Round, EndCap = LineCap.Round })
            {
                g.DrawLine(fp, x0 + 1.5f * u, y0 + 9.2f * u, x0 + 1.5f * u, y0 + 13.6f * u);
                g.DrawLine(fp, x0 + 3.85f * u, y0 + 9.4f * u, x0 + 3.85f * u, y0 + 13.6f * u);
                g.DrawLine(fp, x0 + 6.15f * u, y0 + 9.8f * u, x0 + 6.15f * u, y0 + 13.6f * u);
            }
        }
        // 食指尖精确热点
        float scaleFactor = u / (g.ClipBounds.Width > 0 ? 1 : 1);
        hotXLog = 16f - 2.5f * (u / (128f / 32f));
        hotYLog = 16f - 9.0f * (u / (128f / 32f));
        // 上面两行按实际 u 推算：u = (hi/32)*ms，直接按相对中心算逻辑坐标
        float hiRatio = cx / 16f;
        float ms = u / hiRatio;
        hotXLog = 16f - 2.5f * ms;
        hotYLog = 16f - 8.8f * ms;
    }

    // 1:1 macOS 经典彩色风火轮（Wait / AppStarting）
    static void DrawBeachball(Graphics g, float cx, float cy, float r)
    {
        Color[] colors = new[]
        {
            Color.FromArgb(255, 255, 59, 48),   // Apple Red
            Color.FromArgb(255, 255, 149, 0),   // Apple Orange
            Color.FromArgb(255, 255, 204, 0),   // Apple Yellow
            Color.FromArgb(255, 52, 199, 89),   // Apple Green
            Color.FromArgb(255, 0, 122, 255),   // Apple Blue
            Color.FromArgb(255, 175, 82, 222),  // Apple Purple
        };
        var rect = new RectangleF(cx - r, cy - r, r * 2f, r * 2f);
        // 投影
        using (var brSh = new SolidBrush(Color.FromArgb(52, 0, 0, 0)))
            g.FillEllipse(brSh, cx - r * 1.03f, cy - r * 0.90f, r * 2.06f, r * 2.06f);

        using (var clip = new GraphicsPath())
        {
            clip.AddEllipse(rect);
            var st = g.Save();
            g.SetClip(clip);
            for (int i = 0; i < 6; i++)
            {
                using (var br = new SolidBrush(colors[i]))
                    g.FillPie(br, rect.X - 1, rect.Y - 1, rect.Width + 2, rect.Height + 2, -90 + i * 60, 60.8f);
            }
            // macOS 球面顶部玻璃高光
            using (var hi = new LinearGradientBrush(new PointF(cx, cy - r), new PointF(cx, cy + r * 0.15f),
                Color.FromArgb(145, 255, 255, 255), Color.FromArgb(0, 255, 255, 255)))
            {
                g.FillEllipse(hi, cx - r * 0.82f, cy - r * 0.92f, r * 1.64f, r * 1.15f);
            }
            g.Restore(st);
        }
        using (var rim = new Pen(Color.FromArgb(245, 255, 255, 255), Math.Max(1.0f, r * 0.13f)))
            g.DrawEllipse(rim, rect);
        using (var darkRim = new Pen(Color.FromArgb(70, 0, 0, 0), Math.Max(0.6f, r * 0.06f)))
            g.DrawEllipse(darkRim, cx - r * 1.04f, cy - r * 1.04f, r * 2.08f, r * 2.08f);
    }

    static void DrawHelpBadge(Graphics g, float cx, float cy, float u)
    {
        float r = 4.4f * u;
        using (var brSh = new SolidBrush(Color.FromArgb(48, 0, 0, 0)))
            g.FillEllipse(brSh, cx - r, cy - r + 0.7f * u, r * 2f, r * 2f);
        using (var br = new SolidBrush(Color.FromArgb(255, 24, 24, 28)))
        using (var rim = new Pen(Color.White, 1.15f * u))
        {
            g.FillEllipse(br, cx - r, cy - r, r * 2f, r * 2f);
            g.DrawEllipse(rim, cx - r, cy - r, r * 2f, r * 2f);
        }
        using (var sf = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
        using (var f = new Font("Segoe UI", 6.2f * u, FontStyle.Bold, GraphicsUnit.Pixel))
        using (var br = new SolidBrush(Color.White))
            g.DrawString("?", f, br, new RectangleF(cx - r, cy - r + 0.25f * u, r * 2f, r * 2f), sf);
    }

    static void DrawNoBadge(Graphics g, float cx, float cy, float r)
    {
        using (var brSh = new SolidBrush(Color.FromArgb(48, 0, 0, 0)))
            g.FillEllipse(brSh, cx - r, cy - r + r * 0.18f, r * 2f, r * 2f);
        using (var br = new SolidBrush(Color.FromArgb(255, 235, 52, 46)))
        using (var rim = new Pen(Color.White, r * 0.24f))
        {
            g.FillEllipse(br, cx - r, cy - r, r * 2f, r * 2f);
            g.DrawEllipse(rim, cx - r, cy - r, r * 2f, r * 2f);
        }
        using (var slash = new Pen(Color.White, r * 0.30f) { StartCap = LineCap.Round, EndCap = LineCap.Round })
            g.DrawLine(slash, cx - r * 0.48f, cy - r * 0.48f, cx + r * 0.48f, cy + r * 0.48f);
    }

    // 1:1 macOS 精致 I-Beam 文字光标
    static void DrawMacIBeam(Graphics g, float cx, float cy, float u)
    {
        float h = 8.4f * u;
        float w = 3.2f * u;
        using (var pWhite = new Pen(Color.White, 3.0f * u) { StartCap = LineCap.Round, EndCap = LineCap.Round })
        using (var pBlack = new Pen(Color.Black, 1.25f * u) { StartCap = LineCap.Round, EndCap = LineCap.Round })
        {
            // 白边护光
            g.DrawLine(pWhite, cx, cy - h, cx, cy + h);
            g.DrawArc(pWhite, cx - w * 2f, cy - h - 1.5f * u, w * 2f, 3.0f * u, 0, 90);
            g.DrawArc(pWhite, cx, cy - h - 1.5f * u, w * 2f, 3.0f * u, 90, 90);
            g.DrawArc(pWhite, cx - w * 2f, cy + h - 1.5f * u, w * 2f, 3.0f * u, 270, 90);
            g.DrawArc(pWhite, cx, cy + h - 1.5f * u, w * 2f, 3.0f * u, 180, 90);
            // 锐利黑体
            g.DrawLine(pBlack, cx, cy - h, cx, cy + h);
            g.DrawArc(pBlack, cx - w * 2f, cy - h - 1.5f * u, w * 2f, 3.0f * u, 0, 90);
            g.DrawArc(pBlack, cx, cy - h - 1.5f * u, w * 2f, 3.0f * u, 90, 90);
            g.DrawArc(pBlack, cx - w * 2f, cy + h - 1.5f * u, w * 2f, 3.0f * u, 270, 90);
            g.DrawArc(pBlack, cx, cy + h - 1.5f * u, w * 2f, 3.0f * u, 180, 90);
        }
    }

    static void DrawMacCrosshair(Graphics g, float cx, float cy, float u)
    {
        float arm = 7.8f * u;
        using (var pw = new Pen(Color.White, 3.1f * u) { StartCap = LineCap.Flat, EndCap = LineCap.Flat })
        using (var pb = new Pen(Color.Black, 1.3f * u) { StartCap = LineCap.Flat, EndCap = LineCap.Flat })
        {
            g.DrawLine(pw, cx - arm, cy, cx + arm, cy);
            g.DrawLine(pw, cx, cy - arm, cx, cy + arm);
            g.DrawLine(pb, cx - arm, cy, cx + arm, cy);
            g.DrawLine(pb, cx, cy - arm, cx, cy + arm);
        }
    }

    static void DrawMacResize(Graphics g, float cx, float cy, float u, float angleDeg)
    {
        var st = g.Save();
        g.TranslateTransform(cx, cy);
        g.RotateTransform(angleDeg);
        PointF[] pts = new[]
        {
            new PointF(0f, -8.8f * u),
            new PointF(3.6f * u, -4.5f * u),
            new PointF(1.35f * u, -4.5f * u),
            new PointF(1.35f * u, 4.5f * u),
            new PointF(3.6f * u, 4.5f * u),
            new PointF(0f, 8.8f * u),
            new PointF(-3.6f * u, 4.5f * u),
            new PointF(-1.35f * u, 4.5f * u),
            new PointF(-1.35f * u, -4.5f * u),
            new PointF(-3.6f * u, -4.5f * u),
        };
        DrawShadowedPath(g, pts, Color.Black, Color.White, 1.15f * u, 0.25f * u, 0.75f * u);
        g.Restore(st);
    }

    static void DrawMacMoveAll(Graphics g, float cx, float cy, float u)
    {
        var st = g.Save();
        g.TranslateTransform(cx, cy);
        float a = 8.4f * u, b = 4.6f * u, t = 1.25f * u, w = 3.2f * u;
        PointF[] pts = new[]
        {
            new PointF(0, -a), new PointF(w, -b), new PointF(t, -b), new PointF(t, -t),
            new PointF(b, -t), new PointF(b, -w), new PointF(a, 0), new PointF(b, w),
            new PointF(b, t), new PointF(t, t), new PointF(t, b), new PointF(w, b),
            new PointF(0, a), new PointF(-w, b), new PointF(-t, b), new PointF(-t, t),
            new PointF(-b, t), new PointF(-b, w), new PointF(-a, 0), new PointF(-b, -w),
            new PointF(-b, -t), new PointF(-t, -t), new PointF(-t, -b), new PointF(-w, -b),
        };
        DrawShadowedPath(g, pts, Color.Black, Color.White, 1.10f * u, 0.25f * u, 0.75f * u);
        g.Restore(st);
    }

    static void DrawMacUpArrow(Graphics g, float cx, float cy, float u)
    {
        var st = g.Save();
        g.TranslateTransform(cx, cy);
        PointF[] pts = new[]
        {
            new PointF(0, -8.5f * u),
            new PointF(4.4f * u, -2.5f * u),
            new PointF(1.7f * u, -2.5f * u),
            new PointF(1.7f * u, 7.8f * u),
            new PointF(-1.7f * u, 7.8f * u),
            new PointF(-1.7f * u, -2.5f * u),
            new PointF(-4.4f * u, -2.5f * u),
        };
        DrawShadowedPath(g, pts, Color.Black, Color.White, 1.15f * u, 0.25f * u, 0.75f * u);
        g.Restore(st);
    }

    static void DrawMacPen(Graphics g, float ox, float oy, float u)
    {
        PointF[] pts = new[]
        {
            new PointF(ox + 0.0f * u, oy + 0.0f * u),
            new PointF(ox + 4.4f * u, oy + 1.6f * u),
            new PointF(ox + 15.2f * u, oy + 12.4f * u),
            new PointF(ox + 12.4f * u, oy + 15.2f * u),
            new PointF(ox + 1.6f * u, oy + 4.4f * u),
        };
        DrawShadowedPath(g, pts, Color.Black, Color.White, 1.20f * u, 0.30f * u, 0.85f * u);
    }
}
'@

Add-Type -TypeDefinition $csharp -ReferencedAssemblies System.Drawing
$preview = Join-Path $env:TEMP 'macglass-cursors-preview.png'
[MacCursorGen]::BuildAll($outBase, $preview)
Write-Host "Generated 4-size multi-DPI macOS cursors in $outBase (preview: $preview)"
