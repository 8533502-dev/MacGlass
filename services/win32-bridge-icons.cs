using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.IO;
using System.Text.RegularExpressions;
using Microsoft.Win32;

namespace MacGlassBridge
{
    // 商店应用（shell:AppsFolder\AUMID）的图标：系统图标列表对新式打包应用常常只给一个黄色文件夹占位图，
    // 改用资源管理器自己画图标的接口 IShellItemImageFactory，拿到的和开始菜单里看到的一样
    partial class Program
    {
        [ComImport, Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IShellItemImageFactory
        {
            [PreserveSig]
            int GetImage(SIZE_I size, int flags, out IntPtr phbm);
        }

        [StructLayout(LayoutKind.Sequential)]
        struct SIZE_I { public int cx; public int cy; }

        [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
        private static extern int SHCreateItemFromParsingName(string path, IntPtr pbc, ref Guid riid, [MarshalAs(UnmanagedType.Interface)] out object ppv);

        static Bitmap GetShellItemImage(string path, int size)
        {
            object obj = null;
            IntPtr hbm = IntPtr.Zero;
            try
            {
                Guid iid = new Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b");
                if (SHCreateItemFromParsingName(path, IntPtr.Zero, ref iid, out obj) != 0 || obj == null) return null;
                var fac = (IShellItemImageFactory)obj;
                // SIIGBF_ICONONLY = 0x4, SIIGBF_BIGGERSIZEOK = 0x1
                if (fac.GetImage(new SIZE_I { cx = size, cy = size }, 0x4 | 0x1, out hbm) != 0 || hbm == IntPtr.Zero) return null;
                BITMAPSIMPLE bm;
                GetObject(hbm, Marshal.SizeOf(typeof(BITMAPSIMPLE)), out bm);
                int w = bm.bmWidth, h = Math.Abs(bm.bmHeight);
                if (w <= 0 || h <= 0) return null;
                var bmi = new BITMAPINFOHEADER { biSize = Marshal.SizeOf(typeof(BITMAPINFOHEADER)), biWidth = w, biHeight = -h, biPlanes = 1, biBitCount = 32 };
                byte[] px = new byte[w * h * 4];
                IntPtr dc = GetDC(IntPtr.Zero);
                try { GetDIBits(dc, hbm, 0, (uint)h, px, ref bmi, 0); }
                finally { ReleaseDC(IntPtr.Zero, dc); }
                bool hasAlpha = false, premultiplied = true;
                for (int i = 0; i < px.Length; i += 4)
                {
                    byte a = px[i + 3];
                    if (a != 0) hasAlpha = true;
                    if (px[i] > a || px[i + 1] > a || px[i + 2] > a) premultiplied = false;
                }
                if (!hasAlpha) return null;
                if (premultiplied)
                {
                    for (int i = 0; i < px.Length; i += 4)
                    {
                        int a = px[i + 3];
                        if (a == 0 || a == 255) continue;
                        px[i] = (byte)Math.Min(255, px[i] * 255 / a);
                        px[i + 1] = (byte)Math.Min(255, px[i + 1] * 255 / a);
                        px[i + 2] = (byte)Math.Min(255, px[i + 2] * 255 / a);
                    }
                }
                var bmp = new Bitmap(w, h, PixelFormat.Format32bppArgb);
                var data = bmp.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.WriteOnly, PixelFormat.Format32bppArgb);
                for (int y = 0; y < h; y++) Marshal.Copy(px, y * w * 4, new IntPtr(data.Scan0.ToInt64() + y * data.Stride), w * 4);
                bmp.UnlockBits(data);
                return bmp;
            }
            catch { return null; }
            finally
            {
                if (hbm != IntPtr.Zero) DeleteObject(hbm);
                if (obj != null) { try { Marshal.ReleaseComObject(obj); } catch { } }
            }
        }

        // 商店应用（AUMID = 包家族名!应用ID）→ 安装目录 → AppxManifest.xml 里这个应用的 Square44x44Logo → 挑最大的不带底板的 png
        static string FindPackageRoot(string familyName)
        {
            int us = familyName.LastIndexOf('_');
            if (us <= 0) return "";
            string name = familyName.Substring(0, us);
            string publisherId = familyName.Substring(us + 1);
            string best = "";
            Version bestVer = null;
            string[] roots = new[]
            {
                @"Software\Classes\Local Settings\Software\Microsoft\Windows\CurrentVersion\AppModel\Repository\Packages"
            };
            foreach (var root in roots)
            {
                try
                {
                    using (var k = Registry.CurrentUser.OpenSubKey(root))
                    {
                        if (k == null) continue;
                        foreach (var full in k.GetSubKeyNames())
                        {
                            // 完整名：Name_Version_Arch_ResourceId_PublisherId
                            if (!full.StartsWith(name + "_", StringComparison.OrdinalIgnoreCase) || !full.EndsWith("_" + publisherId, StringComparison.OrdinalIgnoreCase)) continue;
                            string[] parts = full.Split('_');
                            if (parts.Length < 5) continue;
                            // 名字本身不带 _，所以 parts[0] 必须正好是名字
                            if (!parts[0].Equals(name, StringComparison.OrdinalIgnoreCase)) continue;
                            using (var pk = k.OpenSubKey(full))
                            {
                                string dir = pk == null ? null : pk.GetValue("PackageRootFolder") as string;
                                if (string.IsNullOrEmpty(dir) || !File.Exists(Path.Combine(dir, "AppxManifest.xml"))) continue;
                                Version v;
                                if (!Version.TryParse(parts[1], out v)) v = new Version(0, 0);
                                if (bestVer == null || v > bestVer) { bestVer = v; best = dir; }
                            }
                        }
                    }
                }
                catch { }
            }
            return best;
        }

        static string PickLogoFile(string pkgDir, string rel)
        {
            rel = rel.Replace('/', '\\');
            string logoDir = Path.Combine(pkgDir, Path.GetDirectoryName(rel) ?? "");
            string baseName = Path.GetFileNameWithoutExtension(rel);
            if (!Directory.Exists(logoDir)) return "";
            string best = "";
            int bestScore = int.MinValue;
            foreach (var file in Directory.GetFiles(logoDir, baseName + "*.png"))
            {
                string fn = Path.GetFileName(file).ToLowerInvariant();
                int score = 0;
                var t = Regex.Match(fn, "targetsize-(\\d+)");
                var sc = Regex.Match(fn, "scale-(\\d+)");
                if (t.Success) score = Math.Min(int.Parse(t.Groups[1].Value), 256) * 10;
                else if (sc.Success) score = int.Parse(sc.Groups[1].Value) * 44 / 100 * 10;
                else score = 440;
                if (fn.Contains("altform-unplated")) score += 5;
                if (fn.Contains("contrast-")) score -= 100000;
                if (fn.Contains("altform-lightunplated")) score -= 3;
                if (score > bestScore) { bestScore = score; best = file; }
            }
            return best;
        }

        // 打包安装的普通程序（ChatGPT、Codex…装在 C:\Program Files\WindowsApps 里）：exe 所在目录读不到图标，
        // 系统给的是资源管理器的图标。按 exe 找到它的安装包，读 AppxManifest 里这个程序的 Logo 和名字
        static readonly Dictionary<string, string[]> pkgExeInfoCache = new Dictionary<string, string[]>(StringComparer.OrdinalIgnoreCase);
        static string[] PackagedExeInfo(string exePath)
        {
            if (string.IsNullOrEmpty(exePath)) return null;
            lock (pkgExeInfoCache)
            {
                string[] hit;
                if (pkgExeInfoCache.TryGetValue(exePath, out hit)) return hit;
            }
            string[] res = null;
            try
            {
                int i = exePath.IndexOf("\\WindowsApps\\", StringComparison.OrdinalIgnoreCase);
                if (i >= 0)
                {
                    int start = i + "\\WindowsApps\\".Length;
                    int end = exePath.IndexOf('\\', start);
                    if (end > start)
                    {
                        string dir = exePath.Substring(0, end);
                        string rel = exePath.Substring(end + 1).Replace('/', '\\');
                        string mf = Path.Combine(dir, "AppxManifest.xml");
                        if (File.Exists(mf))
                        {
                            string xml = File.ReadAllText(mf);
                            string seg = null;
                            foreach (Match am in Regex.Matches(xml, "<Application\\b[\\s\\S]*?</Application>", RegexOptions.IgnoreCase))
                            {
                                var em = Regex.Match(am.Value, "Executable=\"([^\"]+)\"");
                                if (em.Success && string.Equals(em.Groups[1].Value.Replace('/', '\\'), rel, StringComparison.OrdinalIgnoreCase)) { seg = am.Value; break; }
                            }
                            if (seg != null)
                            {
                                string logo = "";
                                foreach (var attr in new[] { "Square44x44Logo", "Square150x150Logo" })
                                {
                                    var m = Regex.Match(seg, attr + "=\"([^\"]+)\"");
                                    if (!m.Success) continue;
                                    logo = PickLogoFile(dir, m.Groups[1].Value);
                                    if (logo.Length > 0) { logo = PreferDarkGlyph(logo); break; }
                                }
                                var dn = Regex.Match(seg, "VisualElements[^>]*\\sDisplayName=\"([^\"]+)\"");
                                string name = dn.Success && !dn.Groups[1].Value.StartsWith("ms-resource:", StringComparison.OrdinalIgnoreCase) ? dn.Groups[1].Value.Trim() : "";
                                res = new[] { logo, name };
                            }
                        }
                    }
                }
            }
            catch { res = null; }
            lock (pkgExeInfoCache) { pkgExeInfoCache[exePath] = res; }
            return res;
        }

        // 安装包里的图标是「白色图形 + 透明底」（给深色任务栏用的）：程序坞会把不是方块的图标放在白底上，白图形就看不见了。
        // 换成同一个图标给浅色背景用的那张（altform-lightunplated，深色图形）
        static string PreferDarkGlyph(string file)
        {
            try
            {
                if (string.IsNullOrEmpty(file) || !File.Exists(file)) return file;
                int opaque = 0, white = 0;
                using (var bmp = new Bitmap(file))
                {
                    int step = Math.Max(1, Math.Min(bmp.Width, bmp.Height) / 64);
                    for (int y = 0; y < bmp.Height; y += step)
                        for (int x = 0; x < bmp.Width; x += step)
                        {
                            var c = bmp.GetPixel(x, y);
                            if (c.A < 128) continue;
                            opaque++;
                            if (c.R > 215 && c.G > 215 && c.B > 215) white++;
                        }
                }
                if (opaque == 0 || white < opaque * 0.85) return file;
                string dir = Path.GetDirectoryName(file), fn = Path.GetFileName(file);
                string alt = fn.IndexOf("altform-unplated", StringComparison.OrdinalIgnoreCase) >= 0
                    ? Regex.Replace(fn, "altform-unplated", "altform-lightunplated", RegexOptions.IgnoreCase) : "";
                if (alt.Length > 0 && File.Exists(Path.Combine(dir, alt))) return Path.Combine(dir, alt);
                string baseName = fn.Split('.')[0];
                string best = ""; long bestLen = -1;
                foreach (var f in Directory.GetFiles(dir, baseName + "*lightunplated*.png"))
                {
                    long len = new FileInfo(f).Length;
                    if (len > bestLen) { bestLen = len; best = f; }
                }
                return best.Length > 0 ? best : file;
            }
            catch { return file; }
        }

        static string GetPackagedAppLogo(string aumid)
        {
            try
            {
                int bang = aumid.IndexOf('!');
                if (bang <= 0) return "";
                string family = aumid.Substring(0, bang);
                string appId = aumid.Substring(bang + 1);
                string dir = FindPackageRoot(family);
                if (dir.Length == 0) return "";
                string xml = File.ReadAllText(Path.Combine(dir, "AppxManifest.xml"));
                // 只看这个应用自己的 <Application Id="..."> 段落
                string seg = xml;
                var am = Regex.Match(xml, "<Application[^>]*\\sId=\"" + Regex.Escape(appId) + "\"[\\s\\S]*?</Application>", RegexOptions.IgnoreCase);
                if (am.Success) seg = am.Value;
                foreach (var attr in new[] { "Square44x44Logo", "Square150x150Logo" })
                {
                    var m = Regex.Match(seg, attr + "=\"([^\"]+)\"");
                    if (!m.Success) continue;
                    string f = PickLogoFile(dir, m.Groups[1].Value);
                    if (f.Length > 0) return f;
                }
                var lm = Regex.Match(xml, "<Logo>([^<]+)</Logo>");
                if (lm.Success) return PickLogoFile(dir, lm.Groups[1].Value);
            }
            catch { }
            return "";
        }
    }
}
