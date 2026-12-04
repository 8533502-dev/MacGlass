using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

namespace MacGlassBridge
{
    // 商店应用（设置、计算器、照片…）最小化 / 挂起时，ApplicationFrameHost 的外框里没有 CoreWindow 子窗口了，
    // 以前就只能认成「ApplicationFrameHost」：程序坞多出一个白底蓝框的通用图标（名字是窗口标题），
    // 固定在程序坞上的「系统设置」也不亮；在它上面点「退出」还会结束 ApplicationFrameHost（所有商店应用的外框）。
    // 办法：外框窗口上有应用的 AppUserModelID → 包家族名 → 安装目录 → AppxManifest 里的 exe，
    // 再找正在运行的那个 exe 的进程（挂起的商店应用进程还在）。
    partial class Program
    {
        [DllImport("shell32.dll")] static extern int SHGetPropertyStoreForWindow(IntPtr hwnd, ref Guid iid, [MarshalAs(UnmanagedType.Interface)] out IUwpPropStore store);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern int GetPackagesByPackageFamily(string family, ref uint count, IntPtr[] fullNames, ref uint bufLen, char[] buf);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern int GetPackagePathByFullName(string fullName, ref uint len, StringBuilder path);

        [StructLayout(LayoutKind.Sequential, Pack = 4)]
        struct UwpPropKey { public Guid fmtid; public uint pid; }
        [StructLayout(LayoutKind.Explicit)]
        struct UwpPropVariant { [FieldOffset(0)] public ushort vt; [FieldOffset(8)] public IntPtr p; [FieldOffset(16)] public IntPtr p2; }

        [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IUwpPropStore
        {
            int GetCount(out uint c);
            int GetAt(uint i, out UwpPropKey k);
            int GetValue(ref UwpPropKey k, out UwpPropVariant v);
            int SetValue(ref UwpPropKey k, ref UwpPropVariant v);
            int Commit();
        }
        [DllImport("ole32.dll")] static extern int PropVariantClear(ref UwpPropVariant v);

        // hwnd → 上次认出来的真正应用（外框里有 CoreWindow 的时候记下来）
        static readonly Dictionary<long, ProcInfo> uwpFrameCache = new Dictionary<long, ProcInfo>();
        static void RememberUwpFrame(IntPtr frame, ProcInfo info)
        {
            if (info == null || info.Name.Length == 0) return;
            lock (uwpFrameCache) { uwpFrameCache[frame.ToInt64()] = info; }
        }

        static string WindowAumid(IntPtr hwnd)
        {
            IUwpPropStore st = null;
            try
            {
                var iid = new Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99");
                if (SHGetPropertyStoreForWindow(hwnd, ref iid, out st) != 0 || st == null) return "";
                var key = new UwpPropKey { fmtid = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), pid = 5 }; // PKEY_AppUserModel_ID
                UwpPropVariant v;
                if (st.GetValue(ref key, out v) != 0) return "";
                string s = v.vt == 31 /* VT_LPWSTR */ && v.p != IntPtr.Zero ? Marshal.PtrToStringUni(v.p) : "";
                PropVariantClear(ref v);
                return s ?? "";
            }
            catch { return ""; }
            finally { if (st != null) Marshal.ReleaseComObject(st); }
        }

        static string PackageDirOfFamily(string family)
        {
            try
            {
                uint count = 0, bufLen = 0;
                GetPackagesByPackageFamily(family, ref count, null, ref bufLen, null);
                if (count == 0 || bufLen == 0) return "";
                var names = new IntPtr[count];
                var buf = new char[bufLen];
                if (GetPackagesByPackageFamily(family, ref count, names, ref bufLen, buf) != 0) return "";
                string full = new string(buf).Split('\0')[0];
                uint len = 1024;
                var sb = new StringBuilder((int)len);
                if (GetPackagePathByFullName(full, ref len, sb) != 0) return "";
                return sb.ToString();
            }
            catch { return ""; }
        }

        // 外框里没有 CoreWindow 时：按 AppUserModelID 找真正的应用。找不到返回 false（照旧当 ApplicationFrameHost）
        static bool ResolveUwpFrameByAumid(IntPtr frame, out uint pid, out ProcInfo info)
        {
            pid = 0; info = null;
            lock (uwpFrameCache)
            {
                ProcInfo hit;
                if (uwpFrameCache.TryGetValue(frame.ToInt64(), out hit)) info = hit;
            }
            if (info == null)
            {
                string aumid = WindowAumid(frame);
                int bang = aumid.IndexOf('!');
                if (bang <= 0) return false;
                string dir = PackageDirOfFamily(aumid.Substring(0, bang));
                string manifest = Path.Combine(dir, "AppxManifest.xml");
                if (dir.Length == 0 || !File.Exists(manifest)) return false;
                string xml = File.ReadAllText(manifest);
                string appId = aumid.Substring(bang + 1);
                // 先找 Id 对得上的 <Application>，没有就用第一个 Executable
                var m = System.Text.RegularExpressions.Regex.Match(xml, "<Application[^>]*Id=\"" + System.Text.RegularExpressions.Regex.Escape(appId) + "\"[^>]*Executable=\"([^\"]+)\"|<Application[^>]*Executable=\"([^\"]+)\"[^>]*Id=\"" + System.Text.RegularExpressions.Regex.Escape(appId) + "\"");
                if (!m.Success) m = System.Text.RegularExpressions.Regex.Match(xml, "Executable=\"([^\"]+)\"");
                if (!m.Success) return false;
                string rel = m.Groups[1].Success && m.Groups[1].Value.Length > 0 ? m.Groups[1].Value : m.Groups[2].Value;
                string exe = Path.Combine(dir, rel);
                info = new ProcInfo { Path = exe, Name = Path.GetFileNameWithoutExtension(exe), At = DateTime.UtcNow };
                RememberUwpFrame(frame, info);
            }
            // 正在运行的那个 exe 的进程（挂起的商店应用进程还在）；退出时结束的是它，不是 ApplicationFrameHost
            try
            {
                foreach (var p in Process.GetProcessesByName(info.Name))
                {
                    using (p)
                    {
                        var pi = GetProcInfo((uint)p.Id);
                        if (string.Equals(pi.Path, info.Path, StringComparison.OrdinalIgnoreCase)) { pid = (uint)p.Id; info = pi; break; }
                    }
                }
            }
            catch { }
            return true;
        }
    }
}
