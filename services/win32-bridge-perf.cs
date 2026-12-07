using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace MacGlassBridge
{
    // 性能加速引擎（全部使用 Windows 官方公开 API，安全可逆、绝不强杀用户进程）：
    //   perf-status                      读取当前电源计划、供电状态、内存占用与可用内存
    //   perf-power-set high              插电时切换至高性能 / 卓越性能电源计划，返回原计划 GUID
    //   perf-power-set restore <guid>    恢复用户原来的电源计划
    //   perf-eco on|off <pid1,pid2,...>  将后台子进程置入 / 退出 Windows 效率模式（EcoQoS）
    //   perf-trim-mem [excludePid]       温和整理后台闲置进程的工作集内存（EmptyWorkingSet），返回真实释放量
    partial class Program
    {
        static readonly bool _perfReg = AddCommandHandler(PerfCommand);

        [DllImport("powrprof.dll")] static extern uint PowerGetActiveScheme(IntPtr UserRootPowerKey, out IntPtr ActivePolicyGuid);
        [DllImport("powrprof.dll")] static extern uint PowerSetActiveScheme(IntPtr UserRootPowerKey, ref Guid SchemeGuid);
        [DllImport("powrprof.dll", CharSet = CharSet.Unicode)] static extern uint PowerReadFriendlyName(IntPtr RootPowerKey, ref Guid SchemeGuid, IntPtr SubGroupOfPowerSettingsGuid, IntPtr PowerSettingGuid, IntPtr Buffer, ref uint BufferSize);
        [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr hMem);

        [StructLayout(LayoutKind.Sequential)]
        struct PERF_MEMSTATUSEX
        {
            public uint dwLength;
            public uint dwMemoryLoad;
            public ulong ullTotalPhys;
            public ulong ullAvailPhys;
            public ulong ullTotalPageFile;
            public ulong ullAvailPageFile;
            public ulong ullTotalVirtual;
            public ulong ullAvailVirtual;
            public ulong ullAvailExtendedVirtual;
        }
        [DllImport("kernel32.dll", EntryPoint = "GlobalMemoryStatusEx", SetLastError = true)]
        static extern bool PerfGlobalMemoryStatusEx(ref PERF_MEMSTATUSEX lpBuffer);

        [StructLayout(LayoutKind.Sequential)]
        struct PERF_POWER_STATUS
        {
            public byte ACLineStatus;
            public byte BatteryFlag;
            public byte BatteryLifePercent;
            public byte SystemStatusFlag;
            public int BatteryLifeTime;
            public int BatteryFullLifeTime;
        }
        [DllImport("kernel32.dll", EntryPoint = "GetSystemPowerStatus")]
        static extern bool PerfGetSystemPowerStatus(out PERF_POWER_STATUS sps);

        [StructLayout(LayoutKind.Sequential)]
        struct PROCESS_POWER_THROTTLING_STATE
        {
            public uint Version;
            public uint ControlMask;
            public uint StateMask;
        }
        [DllImport("kernel32.dll", SetLastError = true)]
        static extern bool SetProcessInformation(IntPtr hProcess, int ProcessInformationClass, ref PROCESS_POWER_THROTTLING_STATE ProcessInformation, uint ProcessInformationSize);
        [DllImport("kernel32.dll", EntryPoint = "SetPriorityClass", SetLastError = true)]
        static extern bool PerfSetPriorityClass(IntPtr hProcess, uint dwPriorityClass);
        [DllImport("psapi.dll", SetLastError = true)]
        static extern bool EmptyWorkingSet(IntPtr hProcess);

        static readonly Guid GUID_HIGH_PERF = new Guid("8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c");
        static readonly Guid GUID_ULTIMATE_PERF = new Guid("e9a42b02-d5df-448d-aa00-03f14749eb61");
        static readonly Guid GUID_BALANCED = new Guid("381b4222-f694-41f0-9685-ff5bb260df2e");
        static readonly Guid GUID_POWER_SAVER = new Guid("a1841308-3541-4fab-bc81-f71556f20b4a");

        static bool PerfCommand(string[] args)
        {
            if (args.Length == 0) return false;
            string cmd = args[0].ToLowerInvariant();
            if (cmd == "perf-status")
            {
                PerfPrintStatus();
                return true;
            }
            if (cmd == "perf-power-set")
            {
                string mode = args.Length > 1 ? args[1].ToLowerInvariant() : "";
                string guidStr = args.Length > 2 ? args[2] : "";
                PerfPowerSet(mode, guidStr);
                return true;
            }
            if (cmd == "perf-eco")
            {
                bool on = args.Length > 1 && args[1].Equals("on", StringComparison.OrdinalIgnoreCase);
                string pidList = args.Length > 2 ? args[2] : "";
                PerfSetEco(on, pidList);
                return true;
            }
            if (cmd == "perf-trim-mem")
            {
                int excl = 0;
                if (args.Length > 1) int.TryParse(args[1], out excl);
                PerfTrimMemory(excl);
                return true;
            }
            return false;
        }

        static bool GetActivePowerGuid(out Guid g)
        {
            g = Guid.Empty;
            IntPtr ptr = IntPtr.Zero;
            try
            {
                if (PowerGetActiveScheme(IntPtr.Zero, out ptr) == 0 && ptr != IntPtr.Zero)
                {
                    g = (Guid)Marshal.PtrToStructure(ptr, typeof(Guid));
                    return true;
                }
            }
            catch { }
            finally { if (ptr != IntPtr.Zero) LocalFree(ptr); }
            return false;
        }

        static string PowerPlanFriendlyName(Guid g)
        {
            if (g == GUID_BALANCED) return "平衡";
            if (g == GUID_HIGH_PERF) return "高性能";
            if (g == GUID_ULTIMATE_PERF) return "卓越性能";
            if (g == GUID_POWER_SAVER) return "节能";
            try
            {
                uint size = 0;
                PowerReadFriendlyName(IntPtr.Zero, ref g, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, ref size);
                if (size > 0 && size < 4096)
                {
                    IntPtr buf = Marshal.AllocHGlobal((int)size);
                    try
                    {
                        if (PowerReadFriendlyName(IntPtr.Zero, ref g, IntPtr.Zero, IntPtr.Zero, buf, ref size) == 0)
                        {
                            string s = Marshal.PtrToStringUni(buf);
                            if (!string.IsNullOrWhiteSpace(s)) return s.Trim();
                        }
                    }
                    finally { Marshal.FreeHGlobal(buf); }
                }
            }
            catch { }
            return g == Guid.Empty ? "未知" : "自定义计划";
        }

        static bool IsAcPluggedIn()
        {
            try
            {
                PERF_POWER_STATUS sps;
                if (PerfGetSystemPowerStatus(out sps))
                {
                    // 台式机无电池（BatteryFlag=128）或 ACLineStatus=1 均视为插电
                    if (sps.ACLineStatus == 1 || (sps.BatteryFlag & 128) != 0) return true;
                    if (sps.ACLineStatus == 0) return false;
                }
            }
            catch { }
            return true;
        }

        static void ReadMemStats(out int loadPct, out long totalMb, out long availMb)
        {
            loadPct = 0; totalMb = 0; availMb = 0;
            try
            {
                var ms = new PERF_MEMSTATUSEX { dwLength = (uint)Marshal.SizeOf(typeof(PERF_MEMSTATUSEX)) };
                if (PerfGlobalMemoryStatusEx(ref ms))
                {
                    loadPct = (int)ms.dwMemoryLoad;
                    totalMb = (long)(ms.ullTotalPhys / (1024UL * 1024UL));
                    availMb = (long)(ms.ullAvailPhys / (1024UL * 1024UL));
                }
            }
            catch { }
        }

        static bool IsHighPerfScheme(Guid g, string name)
        {
            if (g == GUID_HIGH_PERF || g == GUID_ULTIMATE_PERF) return true;
            if (string.IsNullOrWhiteSpace(name)) return false;
            string n = name.ToLowerInvariant();
            return n.Contains("high performance") || n.Contains("ultimate") || n.Contains("gaming") ||
                   n.Contains("turbo") || n.Contains("extreme") || n.Contains("performance") ||
                   n.Contains("高性能") || n.Contains("卓越") || n.Contains("游戏") || n.Contains("野兽") || n.Contains("狂暴") || n.Contains("极速") || n.Contains("超能");
        }

        static void PerfPrintStatus()
        {
            Guid g;
            bool gotG = GetActivePowerGuid(out g);
            string pName = gotG ? PowerPlanFriendlyName(g) : "未知";
            int loadPct; long totalMb, availMb;
            ReadMemStats(out loadPct, out totalMb, out availMb);
            bool ac = IsAcPluggedIn();
            Console.WriteLine(Json.Serialize(new Dictionary<string, object>
            {
                { "ok", true },
                { "powerGuid", gotG ? g.ToString() : "" },
                { "powerName", pName },
                { "isHighPerf", gotG && IsHighPerfScheme(g, pName) },
                { "acOnline", ac },
                { "memLoadPct", loadPct },
                { "memTotalMb", totalMb },
                { "memAvailMb", availMb },
                { "memUsedMb", Math.Max(0, totalMb - availMb) }
            }));
        }

        static void PerfPowerSet(string mode, string savedGuidStr)
        {
            Guid cur;
            bool hasCur = GetActivePowerGuid(out cur);
            bool ac = IsAcPluggedIn();

            if (mode == "high")
            {
                if (!ac)
                {
                    Console.WriteLine(Json.Serialize(new Dictionary<string, object>
                    {
                        { "ok", false },
                        { "reason", "battery" },
                        { "powerGuid", hasCur ? cur.ToString() : "" },
                        { "powerName", hasCur ? PowerPlanFriendlyName(cur) : "未知" }
                    }));
                    return;
                }
                string curName = hasCur ? PowerPlanFriendlyName(cur) : "未知";
                if (hasCur && IsHighPerfScheme(cur, curName))
                {
                    Console.WriteLine(Json.Serialize(new Dictionary<string, object>
                    {
                        { "ok", true },
                        { "changed", false },
                        { "prevGuid", cur.ToString() },
                        { "powerGuid", cur.ToString() },
                        { "powerName", curName }
                    }));
                    return;
                }
                Guid target = GUID_HIGH_PERF;
                uint rc = PowerSetActiveScheme(IntPtr.Zero, ref target);
                if (rc != 0)
                {
                    target = GUID_ULTIMATE_PERF;
                    rc = PowerSetActiveScheme(IntPtr.Zero, ref target);
                }
                Guid after;
                bool hasAfter = GetActivePowerGuid(out after);
                Console.WriteLine(Json.Serialize(new Dictionary<string, object>
                {
                    { "ok", rc == 0 },
                    { "changed", rc == 0 },
                    { "prevGuid", hasCur ? cur.ToString() : "" },
                    { "powerGuid", hasAfter ? after.ToString() : "" },
                    { "powerName", hasAfter ? PowerPlanFriendlyName(after) : "未知" }
                }));
                return;
            }

            if (mode == "restore")
            {
                Guid restoreG;
                if (!Guid.TryParse(savedGuidStr, out restoreG) || restoreG == Guid.Empty)
                {
                    Console.WriteLine("{\"ok\":false,\"reason\":\"invalid-guid\"}");
                    return;
                }
                uint rc = PowerSetActiveScheme(IntPtr.Zero, ref restoreG);
                Guid after;
                bool hasAfter = GetActivePowerGuid(out after);
                Console.WriteLine(Json.Serialize(new Dictionary<string, object>
                {
                    { "ok", rc == 0 },
                    { "powerGuid", hasAfter ? after.ToString() : "" },
                    { "powerName", hasAfter ? PowerPlanFriendlyName(after) : "未知" }
                }));
                return;
            }
            Console.WriteLine("{\"ok\":false,\"reason\":\"unknown-mode\"}");
        }

        static void PerfSetEco(bool on, string pidCsv)
        {
            int applied = 0;
            if (!string.IsNullOrWhiteSpace(pidCsv))
            {
                var parts = pidCsv.Split(',');
                foreach (var raw in parts)
                {
                    int pid;
                    if (!int.TryParse(raw.Trim(), out pid) || pid <= 4) continue;
                    IntPtr hProc = OpenProcess(0x0200 /* PROCESS_SET_INFORMATION */ | 0x1000 /* PROCESS_QUERY_LIMITED_INFORMATION */, false, (uint)pid);
                    if (hProc == IntPtr.Zero) continue;
                    try
                    {
                        var st = new PROCESS_POWER_THROTTLING_STATE
                        {
                            Version = 1,
                            ControlMask = 1 /* PROCESS_POWER_THROTTLING_EXECUTION_SPEED */,
                            StateMask = on ? 1u : 0u
                        };
                        SetProcessInformation(hProc, 4 /* ProcessPowerThrottling */, ref st, (uint)Marshal.SizeOf(typeof(PROCESS_POWER_THROTTLING_STATE)));
                        PerfSetPriorityClass(hProc, on ? 0x00004000u /* BELOW_NORMAL_CLASS */ : 0x00000020u /* NORMAL_CLASS */);
                        applied++;
                    }
                    catch { }
                    finally { CloseHandle(hProc); }
                }
            }
            Console.WriteLine(Json.Serialize(new Dictionary<string, object> { { "ok", true }, { "on", on }, { "applied", applied } }));
        }

        static void PerfTrimMemory(int excludePid)
        {
            int loadBefore; long totalMb, availBefore;
            ReadMemStats(out loadBefore, out totalMb, out availBefore);

            uint fgPid = 0;
            try
            {
                IntPtr fg = GetForegroundWindow();
                if (fg != IntPtr.Zero) GetWindowThreadProcessId(fg, out fgPid);
            }
            catch { }

            int selfPid = Process.GetCurrentProcess().Id;
            int trimmed = 0;
            // 系统核心进程不触碰，只温和整理普通后台闲置进程的工作集（绝不结束任何进程）
            var skipNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
            {
                "System", "Idle", "Registry", "smss", "csrss", "wininit", "services", "lsass", "svchost",
                "dwm", "explorer", "audiodg", "fontdrvhost", "winlogon", "MsMpEng", "SecurityHealthService"
            };
            try
            {
                foreach (var p in Process.GetProcesses())
                {
                    try
                    {
                        int id = p.Id;
                        if (id <= 4 || id == selfPid || id == excludePid || (fgPid != 0 && (uint)id == fgPid)) continue;
                        if (skipNames.Contains(p.ProcessName)) continue;
                        IntPtr h = OpenProcess(0x0100 /* PROCESS_SET_QUOTA */ | 0x0400 /* PROCESS_QUERY_INFORMATION */, false, (uint)id);
                        if (h == IntPtr.Zero) continue;
                        try
                        {
                            if (EmptyWorkingSet(h)) trimmed++;
                        }
                        finally { CloseHandle(h); }
                    }
                    catch { }
                    finally { p.Dispose(); }
                }
            }
            catch { }

            Thread.Sleep(100);
            int loadAfter; long totalAfter, availAfter;
            ReadMemStats(out loadAfter, out totalAfter, out availAfter);
            long freedMb = Math.Max(0, availAfter - availBefore);
            Console.WriteLine(Json.Serialize(new Dictionary<string, object>
            {
                { "ok", true },
                { "trimmed", trimmed },
                { "beforeAvailMb", availBefore },
                { "afterAvailMb", availAfter },
                { "freedMb", freedMb },
                { "memLoadPct", loadAfter },
                { "memTotalMb", totalAfter },
                { "memAvailMb", availAfter },
                { "memUsedMb", Math.Max(0, totalAfter - availAfter) }
            }));
        }
    }
}
