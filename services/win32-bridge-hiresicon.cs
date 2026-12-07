using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;

namespace MacGlassBridge
{
    partial class Program
    {
        // 托盘图标的高清版：Windows 在 100% 缩放下只给 16×16 的小图，去掉空白边后有的只剩 10 像素，菜单栏里放大就糊。
        // 1. 图标是从程序资源里加载的：按资源号从原文件里重新取 64×64 的那一张（和托盘里是同一个图标）
        // 2. 否则取程序自己的大图标，但要和托盘小图轮廓对得上才用（状态图标——比如音量、网络——不会被换错）
        static class HiResIcon
        {
            [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
            struct ICONINFOEX
            {
                public int cbSize; public bool fIcon; public int xHotspot; public int yHotspot;
                public IntPtr hbmMask; public IntPtr hbmColor; public ushort wResID;
                [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string szModName;
                [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string szResName;
            }

            [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool GetIconInfoExW(IntPtr hIcon, ref ICONINFOEX info);
            [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr h);
            [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr LoadLibraryExW(string path, IntPtr file, uint flags);
            [DllImport("kernel32.dll")] static extern bool FreeLibrary(IntPtr h);
            [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr LoadImageW(IntPtr hInst, IntPtr name, uint type, int cx, int cy, uint flags);
            [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "LoadImageW")] static extern IntPtr LoadImageByName(IntPtr hInst, string name, uint type, int cx, int cy, uint flags);
            [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern uint PrivateExtractIconsW(string file, int index, int cx, int cy, IntPtr[] icons, uint[] ids, uint n, uint flags);
            [DllImport("user32.dll")] static extern bool DestroyIcon(IntPtr h);
            [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
            [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
            [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageNameW(IntPtr h, int flags, StringBuilder name, ref int size);

            const int BIG = 64;
            static readonly Dictionary<string, Bitmap> exeCache = new Dictionary<string, Bitmap>(StringComparer.OrdinalIgnoreCase);
            static readonly Dictionary<string, Bitmap> resCache = new Dictionary<string, Bitmap>(StringComparer.OrdinalIgnoreCase);
            public static string LastSource = "";

            // small：托盘原图（已经转成 32 位 ARGB）。返回高清图（调用方负责释放），拿不到返回 null
            public static Bitmap Get(IntPtr hIcon, uint pid, Bitmap small)
            {
                LastSource = "";
                if (small == null) return null;
                Bitmap b = null;
                try { b = FromResource(hIcon); } catch { b = null; }
                if (b != null)
                {
                    if (Match(small, b) >= 0.6) { LastSource = "res"; return b; }
                    b.Dispose();
                }
                try { b = FromExe(pid); } catch { b = null; }
                if (b != null)
                {
                    if (Match(small, b) >= 0.8) { LastSource = "exe"; return b; }
                    b.Dispose();
                }
                return null;
            }

            // 兜底：当 NIM_MODIFY 未带 hIcon 或 hIcon 无法读取时，直接取进程主程序高清图标并转 PNG
            public static string FromExePng(uint pid)
            {
                if (pid == 0) return "";
                try
                {
                    using (Bitmap b = FromExe(pid))
                    {
                        if (b == null) return "";
                        using (var ms = new System.IO.MemoryStream())
                        {
                            b.Save(ms, ImageFormat.Png);
                            return "data:image/png;base64," + Convert.ToBase64String(ms.ToArray());
                        }
                    }
                }
                catch { return ""; }
            }

            static Bitmap FromResource(IntPtr hIcon)
            {
                var ii = new ICONINFOEX();
                ii.cbSize = Marshal.SizeOf(typeof(ICONINFOEX));
                if (!GetIconInfoExW(hIcon, ref ii)) return null;
                if (ii.hbmMask != IntPtr.Zero) DeleteObject(ii.hbmMask);
                if (ii.hbmColor != IntPtr.Zero) DeleteObject(ii.hbmColor);
                string mod = ii.szModName;
                if (string.IsNullOrEmpty(mod) || (ii.wResID == 0 && string.IsNullOrEmpty(ii.szResName))) return null;
                string key = mod + "|" + ii.wResID + "|" + ii.szResName;
                Bitmap cached;
                if (resCache.TryGetValue(key, out cached)) return cached == null ? null : new Bitmap(cached);
                Bitmap result = null;
                // LOAD_LIBRARY_AS_DATAFILE | LOAD_LIBRARY_AS_IMAGE_RESOURCE：只读资源，不执行任何代码
                IntPtr lib = LoadLibraryExW(mod, IntPtr.Zero, 0x00000002 | 0x00000020);
                if (lib != IntPtr.Zero)
                {
                    try
                    {
                        IntPtr h = ii.wResID != 0
                            ? LoadImageW(lib, (IntPtr)ii.wResID, 1 /* IMAGE_ICON */, BIG, BIG, 0)
                            : LoadImageByName(lib, ii.szResName, 1, BIG, BIG, 0);
                        if (h != IntPtr.Zero)
                        {
                            try { result = ToBig(IconToArgbBitmap(h)); } finally { DestroyIcon(h); }
                        }
                    }
                    finally { FreeLibrary(lib); }
                }
                resCache[key] = result;
                return result == null ? null : new Bitmap(result);
            }

            static Bitmap FromExe(uint pid)
            {
                string path = ExePath(pid);
                if (string.IsNullOrEmpty(path)) return null;
                Bitmap cached;
                if (exeCache.TryGetValue(path, out cached)) return cached == null ? null : new Bitmap(cached);
                Bitmap result = null;
                var arr = new IntPtr[1]; var ids = new uint[1];
                if (PrivateExtractIconsW(path, 0, BIG, BIG, arr, ids, 1, 0) == 1 && arr[0] != IntPtr.Zero)
                {
                    try { result = ToBig(IconToArgbBitmap(arr[0])); } finally { DestroyIcon(arr[0]); }
                }
                exeCache[path] = result;
                return result == null ? null : new Bitmap(result);
            }

            static string ExePath(uint pid)
            {
                IntPtr h = OpenProcess(0x1000 /* PROCESS_QUERY_LIMITED_INFORMATION */, false, pid);
                if (h == IntPtr.Zero) return null;
                try
                {
                    var sb = new StringBuilder(1024); int n = sb.Capacity;
                    return QueryFullProcessImageNameW(h, 0, sb, ref n) ? sb.ToString() : null;
                }
                finally { CloseHandle(h); }
            }

            // 小于 32 像素的不算高清
            static Bitmap ToBig(Bitmap b)
            {
                if (b == null) return null;
                if (b.Width < 32 || b.Height < 32) { b.Dispose(); return null; }
                return b;
            }

            // 两张图缩到 16×16 后比较不透明区域的重合度（交集 / 并集）
            static double Match(Bitmap a, Bitmap b)
            {
                bool[] ma = Mask16(a), mb = Mask16(b);
                int inter = 0, uni = 0;
                for (int i = 0; i < 256; i++)
                {
                    if (ma[i] && mb[i]) inter++;
                    if (ma[i] || mb[i]) uni++;
                }
                return uni == 0 ? 0 : (double)inter / uni;
            }

            static bool[] Mask16(Bitmap src)
            {
                var m = new bool[256];
                using (var t = new Bitmap(16, 16, PixelFormat.Format32bppArgb))
                {
                    using (var g = Graphics.FromImage(t))
                    {
                        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                        g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                        g.DrawImage(src, new Rectangle(0, 0, 16, 16));
                    }
                    for (int y = 0; y < 16; y++)
                        for (int x = 0; x < 16; x++)
                            m[y * 16 + x] = t.GetPixel(x, y).A > 96;
                }
                return m;
            }
        }
    }
}
