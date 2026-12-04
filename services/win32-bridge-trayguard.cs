using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

namespace MacGlassBridge
{
    // 托盘右键防闪（根治版）：
    // 以前是在 MacGlass 进程里收「应用的菜单显示了」的通知再把菜单挪走，通知要晚 ~16ms，这期间原菜单可能已经画出一帧（罗技、WPS 底部闪一下）。
    // 现在由 mgguard32/64.exe 给托盘应用挂一个在应用自己线程里运行的钩子（mgguard32/64.dll）：
    // 右键那一刻「布防」，应用的菜单一显示就在同一个调用里被挪到屏幕外，还没画出来；原本的位置记在共享内存里，后面的流程照常用。
    // MacGlass 自己要把菜单放回屏幕（显示应用原菜单、点菜单项）之前先「撤防」，否则钩子会再把它挪走。
    partial class Program
    {
        static partial class TrayHost
        {
            static class Guard
            {
                const int MAGIC = 0x4D474744, SLOTS = 32;
                // 字段偏移（和 native/guard/mgguard.h 一致）
                const int O_MAGIC = 0, O_ARMPID = 4, O_DEADLINE = 8, O_GEN = 12, O_REQPID = 16, O_REQSEQ = 20,
                    O_ACK32 = 24, O_OK32 = 28, O_ACK64 = 32, O_OK64 = 36, O_NEXT = 40, O_HID = 44, O_SLOT = 48;

                [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateFileMappingW(IntPtr file, IntPtr sa, uint protect, uint hi, uint lo, string name);
                [DllImport("kernel32.dll")] static extern IntPtr MapViewOfFile(IntPtr map, uint access, uint hi, uint lo, UIntPtr size);
                [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateEventW(IntPtr sa, bool manual, bool initial, string name);
                [DllImport("kernel32.dll")] static extern bool SetEvent(IntPtr h);
                [DllImport("kernel32.dll")] static extern uint GetTickCount();
                [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
                [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
                [DllImport("kernel32.dll")] static extern bool IsWow64Process(IntPtr h, out bool wow);
                [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECTI r);
                [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
                [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
                [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);

                static IntPtr view = IntPtr.Zero;
                static IntPtr ev32 = IntPtr.Zero, ev64 = IntPtr.Zero;
                static Process host32, host64;
                static readonly object reqLock = new object();
                static readonly HashSet<uint> hooked = new HashSet<uint>();
                static readonly HashSet<uint> failed = new HashSet<uint>();
                public static bool Disabled;
                static int lastGen;

                static int R(int off) { return Marshal.ReadInt32(view, off); }
                static void W(int off, int v) { Marshal.WriteInt32(view, off, v); }

                public static bool Ready { get { return view != IntPtr.Zero && !Disabled; } }

                public static void Init()
                {
                    try
                    {
                        if (Environment.GetEnvironmentVariable("MACGLASS_NO_TRAYGUARD") == "1") { Disabled = true; return; }
                        IntPtr map = CreateFileMappingW(new IntPtr(-1), IntPtr.Zero, 0x04 /* PAGE_READWRITE */, 0, 4096, "Local\\MacGlassPopupGuard");
                        if (map == IntPtr.Zero) return;
                        view = MapViewOfFile(map, 0x0002 | 0x0004, 0, 0, UIntPtr.Zero);
                        if (view == IntPtr.Zero) return;
                        W(O_ARMPID, 0);
                        W(O_MAGIC, MAGIC);
                        ev32 = CreateEventW(IntPtr.Zero, false, false, "Local\\MacGlassGuardReq32");
                        ev64 = CreateEventW(IntPtr.Zero, false, false, "Local\\MacGlassGuardReq64");
                        EnsureHosts();
                    }
                    catch { view = IntPtr.Zero; }
                }

                static Process StartHost(string bits)
                {
                    try
                    {
                        string src = AppDomain.CurrentDomain.BaseDirectory;
                        string sExe = Path.Combine(src, "mgguard" + bits + ".exe"), sDll = Path.Combine(src, "mgguard" + bits + ".dll");
                        if (!File.Exists(sExe) || !File.Exists(sDll)) return null;
                        // DLL 会被载进托盘应用里一直占着：从临时目录里按版本分开的副本启动，安装目录里的文件更新时才能覆盖
                        var fi = new FileInfo(sDll);
                        string dir = Path.Combine(Path.GetTempPath(), "macglass-guard", fi.Length.ToString("x") + "-" + fi.LastWriteTimeUtc.Ticks.ToString("x") + "-" + new FileInfo(sExe).Length.ToString("x"));
                        string exe = Path.Combine(dir, "mgguard" + bits + ".exe"), dll = Path.Combine(dir, "mgguard" + bits + ".dll");
                        if (!File.Exists(exe) || !File.Exists(dll))
                        {
                            Directory.CreateDirectory(dir);
                            File.Copy(sDll, dll + ".tmp", true); File.Copy(sExe, exe + ".tmp", true);
                            if (File.Exists(dll)) File.Delete(dll);
                            if (File.Exists(exe)) File.Delete(exe);
                            File.Move(dll + ".tmp", dll); File.Move(exe + ".tmp", exe);
                        }
                        var psi = new ProcessStartInfo(exe, Process.GetCurrentProcess().Id.ToString()) { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = dir };
                        return Process.Start(psi);
                    }
                    catch { return null; }
                }

                static void EnsureHosts()
                {
                    if (host64 == null || host64.HasExited) { host64 = StartHost("64"); lock (reqLock) { hooked.Clear(); failed.Clear(); } }
                    if (host32 == null || host32.HasExited) { host32 = StartHost("32"); lock (reqLock) { hooked.Clear(); failed.Clear(); } }
                }

                static bool Is32(uint pid)
                {
                    IntPtr h = OpenProcess(0x1000 /* QUERY_LIMITED_INFORMATION */, false, pid);
                    if (h == IntPtr.Zero) return false;
                    try { bool wow; return IsWow64Process(h, out wow) && wow; }
                    finally { CloseHandle(h); }
                }

                // 给这个进程挂钩子（每个进程只挂一次；第一次最多等 80ms 助手回话）
                public static bool Hook(uint pid)
                {
                    if (!Ready || pid == 0) return false;
                    lock (reqLock)
                    {
                        if (hooked.Contains(pid)) return true;
                        if (failed.Contains(pid)) return false;
                        try { if ((host64 != null && host64.HasExited) || (host32 != null && host32.HasExited)) { } } catch { }
                        bool is32 = Is32(pid);
                        IntPtr ev = is32 ? ev32 : ev64;
                        var host = is32 ? host32 : host64;
                        if (ev == IntPtr.Zero || host == null) { failed.Add(pid); return false; }
                        int seq = R(O_REQSEQ) + 1;
                        W(O_REQPID, (int)pid);
                        W(O_REQSEQ, seq);
                        SetEvent(ev);
                        var sw = Stopwatch.StartNew();
                        while (sw.ElapsedMilliseconds < 80)
                        {
                            if (R(is32 ? O_ACK32 : O_ACK64) == seq)
                            {
                                bool ok = R(is32 ? O_OK32 : O_OK64) == 1;
                                if (ok) hooked.Add(pid); else failed.Add(pid);
                                return ok;
                            }
                            Thread.SpinWait(200);
                            if (sw.ElapsedMilliseconds > 2) Thread.Sleep(1);
                        }
                        return false; // 助手没回：这次不拦，下次再试
                    }
                }

                // 托盘图标列表变了：后台先给各个应用挂好，第一次右键也不用等
                public static void Prehook(IEnumerable<uint> pids)
                {
                    if (!Ready) return;
                    var list = new List<uint>(pids);
                    ThreadPool.QueueUserWorkItem((_) =>
                    {
                        try { EnsureHosts(); } catch { }
                        foreach (var p in list) { try { Hook(p); } catch { } }
                    });
                }

                public static bool Armed;
                public static bool Arm(uint pid, int ms)
                {
                    Armed = false;
                    if (!Ready || pid == 0) return false;
                    try { if ((host64 != null && host64.HasExited) || (host32 != null && host32.HasExited)) EnsureHosts(); } catch { }
                    if (!Hook(pid)) return false;
                    lastGen = R(O_GEN) + 1;
                    W(O_ARMPID, 0);
                    W(O_GEN, lastGen);
                    W(O_DEADLINE, unchecked((int)(GetTickCount() + (uint)ms)));
                    W(O_ARMPID, (int)pid);
                    Armed = true;
                    return true;
                }

                public static void Disarm()
                {
                    Armed = false;
                    if (view == IntPtr.Zero) return;
                    W(O_ARMPID, 0);
                }

                public static int HidCount { get { return view == IntPtr.Zero ? -1 : R(O_HID); } }

                // 钩子这次（本次右键）替应用藏起来的窗口，原本要放在哪
                public static bool TryOrig(IntPtr w, out int x, out int y)
                {
                    x = y = 0;
                    if (view == IntPtr.Zero || lastGen == 0) return false;
                    int hw = unchecked((int)w.ToInt64());
                    for (int i = 0; i < SLOTS; i++)
                    {
                        int o = O_SLOT + i * 16;
                        if (R(o) == hw && R(o + 12) == lastGen) { x = R(o + 4); y = R(o + 8); return true; }
                    }
                    return false;
                }

                // 钩子藏了、但 MacGlass 没接手的窗口（不是菜单）：放回原位，绝不留一个看不见的窗口
                public static void RestoreStray(ICollection<IntPtr> adopted)
                {
                    if (view == IntPtr.Zero || lastGen == 0) return;
                    for (int i = 0; i < SLOTS; i++)
                    {
                        int o = O_SLOT + i * 16;
                        if (R(o + 12) != lastGen) continue;
                        var w = new IntPtr(R(o));
                        if (adopted != null && adopted.Contains(w)) continue;
                        RECTI r;
                        if (!IsWindow(w) || !IsWindowVisible(w) || !GetWindowRect(w, out r) || r.Left > -20000) continue;
                        SetWindowPos(w, IntPtr.Zero, R(o + 4), R(o + 8), r.Right - r.Left, r.Bottom - r.Top, 0x0001 | 0x0004 | 0x0010);
                    }
                }
            }
        }
    }
}
