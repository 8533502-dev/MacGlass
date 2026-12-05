using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

namespace MacGlassBridge
{
    // 程序坞右键「再开一个」：只许开一个的软件（微信这类）再开一份。
    //   multi-open <exe> [pid...]
    // 这类软件启动时先找一个「已经在运行」的命名互斥体（名字里带 Instance / SingleInstance…），找到就把已有的窗口叫出来、自己退出。
    // 办法（和常见的多开工具一样）：把正在运行的那几个进程里这种互斥体的句柄关掉，再启动一次。
    // 只碰名字明显是「单实例标记」的互斥体（别的锁关了会让软件出错）；进程有保护、拿不到权限就算了，原样启动一次。
    // 输出 {"ok":true,"closed":N,"started":true}
    partial class Program
    {
        static readonly bool _multiOpenReg = AddCommandHandler(MultiOpenCommand);

        [DllImport("ntdll.dll", EntryPoint = "NtQuerySystemInformation")] static extern int MoQuerySys(int cls, IntPtr buf, int len, out int ret);
        [DllImport("ntdll.dll", EntryPoint = "NtQueryObject")] static extern int MoQueryObj(IntPtr h, int cls, IntPtr buf, int len, out int ret);
        [DllImport("kernel32.dll", EntryPoint = "OpenProcess")] static extern IntPtr MoOpen(uint access, bool inherit, int pid);
        [DllImport("kernel32.dll", EntryPoint = "CloseHandle")] static extern bool MoClose(IntPtr h);
        [DllImport("kernel32.dll", EntryPoint = "GetCurrentProcess")] static extern IntPtr MoSelf();
        [DllImport("kernel32.dll", EntryPoint = "DuplicateHandle")] static extern bool MoDup(IntPtr srcProc, IntPtr src, IntPtr dstProc, out IntPtr dst, uint access, bool inherit, uint opts);

        const int SystemExtendedHandleInformation = 64;
        const uint PROCESS_DUP_HANDLE = 0x0040;
        const uint DUPLICATE_CLOSE_SOURCE = 0x1, DUPLICATE_SAME_ACCESS = 0x2;
        // 「单实例标记」的名字：只认这些，别的互斥体不碰
        static readonly Regex SingleInstanceName = new Regex(@"(instance|singleton|single_?inst|app_?running|already_?running|只能运行一个|多开)", RegexOptions.IgnoreCase);

        static bool MultiOpenCommand(string[] args)
        {
            if (args.Length < 2 || (args[0] != "multi-open" && args[0] != "multi-open-scan")) return false;
            bool dry = args[0] == "multi-open-scan"; // 只列出会关哪些，不关、不启动（排查用）
            string exe = args[1];
            var pids = new List<int>();
            for (int i = 2; i < args.Length; i++) { int p; if (int.TryParse(args[i], out p) && p > 0) pids.Add(p); }
            // 同一个程序的所有进程（主进程、子进程都可能拿着那个互斥体）
            try
            {
                string name = System.IO.Path.GetFileNameWithoutExtension(exe);
                foreach (var pr in Process.GetProcessesByName(name))
                {
                    try { if (!pids.Contains(pr.Id)) pids.Add(pr.Id); } catch { }
                }
            }
            catch { }
            int closed = 0;
            var names = new List<string>();
            try { closed = CloseSingleInstanceMutexes(pids, names, dry); } catch { }
            bool started = false;
            if (!dry) try
            {
                var psi = new ProcessStartInfo(exe) { UseShellExecute = true, WorkingDirectory = System.IO.Path.GetDirectoryName(exe) };
                Process.Start(psi);
                started = true;
            }
            catch { }
            var sb = new StringBuilder("{\"ok\":true,\"closed\":").Append(closed).Append(",\"started\":").Append(started ? "true" : "false").Append(",\"names\":[");
            for (int i = 0; i < names.Count; i++) { if (i > 0) sb.Append(','); sb.Append(Json.Serialize(names[i])); }
            sb.Append("]}");
            Console.WriteLine(sb.ToString());
            return true;
        }

        static int CloseSingleInstanceMutexes(List<int> pids, List<string> names, bool dry)
        {
            if (pids.Count == 0) return 0;
            // 系统里所有句柄（扩展格式，64 位）：头 16 字节，每项 40 字节
            int len = 1 << 22;
            IntPtr buf = IntPtr.Zero;
            int ret;
            for (int tries = 0; tries < 8; tries++)
            {
                buf = Marshal.AllocHGlobal(len);
                int st = MoQuerySys(SystemExtendedHandleInformation, buf, len, out ret);
                if (st == 0) break;
                Marshal.FreeHGlobal(buf);
                buf = IntPtr.Zero;
                if (st != unchecked((int)0xC0000004)) return 0; // 不是「缓冲区太小」
                len = Math.Max(len * 2, ret + (1 << 20));
            }
            if (buf == IntPtr.Zero) return 0;
            int closed = 0;
            var procs = new Dictionary<int, IntPtr>();
            try
            {
                long count = Marshal.ReadIntPtr(buf).ToInt64();
                int entry = IntPtr.Size == 8 ? 40 : 28;
                int head = IntPtr.Size * 2;
                var want = new HashSet<int>(pids);
                for (long i = 0; i < count; i++)
                {
                    IntPtr e = new IntPtr(buf.ToInt64() + head + i * entry);
                    int pid = Marshal.ReadIntPtr(e, IntPtr.Size).ToInt32();
                    if (!want.Contains(pid)) continue;
                    IntPtr handle = Marshal.ReadIntPtr(e, IntPtr.Size * 2);
                    IntPtr hp;
                    if (!procs.TryGetValue(pid, out hp)) { hp = MoOpen(PROCESS_DUP_HANDLE, false, pid); procs[pid] = hp; }
                    if (hp == IntPtr.Zero) continue;
                    IntPtr dup;
                    if (!MoDup(hp, handle, MoSelf(), out dup, 0, false, DUPLICATE_SAME_ACCESS)) continue;
                    string type = "", name = "";
                    try
                    {
                        // 先看类型：只查互斥体（Mutant）的名字。别的类型（管道）查名字可能卡住
                        type = MoObjString(dup, 2, true);
                        if (type == "Mutant") name = MoObjString(dup, 1, false);
                    }
                    finally { MoClose(dup); }
                    if (string.IsNullOrEmpty(name)) continue;
                    if (type != "Mutant") continue;
                    string shortName = name.Substring(name.LastIndexOf('\\') + 1);
                    if (dry) { names.Add((SingleInstanceName.IsMatch(shortName) ? "[关] " : "") + shortName); continue; }
                    if (!SingleInstanceName.IsMatch(shortName)) continue;
                    IntPtr dummy;
                    if (MoDup(hp, handle, IntPtr.Zero, out dummy, 0, false, DUPLICATE_CLOSE_SOURCE))
                    {
                        closed++;
                        if (!names.Contains(shortName)) names.Add(shortName);
                    }
                }
            }
            finally
            {
                foreach (var hp in procs.Values) if (hp != IntPtr.Zero) MoClose(hp);
                Marshal.FreeHGlobal(buf);
            }
            return closed;
        }

        // NtQueryObject：cls 1 = 名字，2 = 类型；结果开头是 UNICODE_STRING
        static string MoObjString(IntPtr h, int cls, bool isType)
        {
            int len = 1024;
            IntPtr b = Marshal.AllocHGlobal(len);
            try
            {
                int ret;
                int st = MoQueryObj(h, cls, b, len, out ret);
                if (st != 0) return "";
                int chars = Marshal.ReadInt16(b) / 2;
                IntPtr s = Marshal.ReadIntPtr(b, IntPtr.Size);
                if (chars <= 0 || s == IntPtr.Zero) return "";
                return Marshal.PtrToStringUni(s, chars);
            }
            catch { return ""; }
            finally { Marshal.FreeHGlobal(b); }
        }
    }
}
