using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net.NetworkInformation;
using System.Runtime.InteropServices;
using System.Text;

namespace MacGlassBridge
{
    // 灵动岛「系统」「设备」「文件」页的数据（常驻 hub 进程里跑，前后两次之间的差值才算得出 CPU / 网速）：
    //   hub-perf     CPU、GPU、内存、各磁盘、网络上下行、电池
    //   hub-bt       有电量信息的蓝牙设备（耳机、鼠标、键盘…）：名字 + 电量（30 秒缓存）
    //   hub-clipseq  剪贴板序号（变了就说明有新内容）
    partial class Program
    {
        static readonly bool _hubSysReg = AddCommandHandler(HubSys.Command);

        static class HubSys
        {
            [DllImport("kernel32.dll")] static extern bool GetSystemTimes(out long idle, out long kernel, out long user);
            [DllImport("kernel32.dll")] static extern ulong GetTickCount64();
            [DllImport("user32.dll")] static extern uint GetClipboardSequenceNumber();
            [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern uint RegisterClipboardFormatW(string name);
            [DllImport("user32.dll")] static extern bool IsClipboardFormatAvailable(uint f);
            static uint fmtExclude, fmtNoHistory;

            static long pIdle, pKernel, pUser; static bool haveCpu;
            static long pRx, pTx; static long pNetTick;
            static List<PerformanceCounter> gpuCounters; static long gpuListTick; static bool gpuBroken;

            public static bool Command(string[] args)
            {
                if (args.Length < 1) return false;
                switch (args[0])
                {
                    case "hub-perf": Console.WriteLine(Perf()); return true;
                    case "hub-bt": Console.WriteLine(Bt(args.Length > 1 && args[1] == "fresh")); return true;
                    case "hub-clipseq":
                        {
                            // 密码管理器复制密码时会带这两个格式之一：不记进剪贴板历史
                            if (fmtExclude == 0) { fmtExclude = RegisterClipboardFormatW("ExcludeClipboardContentFromMonitorProcessing"); fmtNoHistory = RegisterClipboardFormatW("Clipboard Viewer Ignore"); }
                            bool secret = IsClipboardFormatAvailable(fmtExclude) || IsClipboardFormatAvailable(fmtNoHistory);
                            Console.WriteLine("{\"seq\":" + GetClipboardSequenceNumber() + ",\"secret\":" + (secret ? "true" : "false") + "}");
                            return true;
                        }
                }
                return false;
            }

            static double Cpu()
            {
                long idle, kernel, user;
                if (!GetSystemTimes(out idle, out kernel, out user)) return -1;
                double v = -1;
                if (haveCpu)
                {
                    long dI = idle - pIdle, dK = kernel - pKernel, dU = user - pUser, tot = dK + dU;
                    if (tot > 0) v = Math.Max(0, Math.Min(100, (tot - dI) * 100.0 / tot));
                }
                pIdle = idle; pKernel = kernel; pUser = user; haveCpu = true;
                return v;
            }

            static double Gpu()
            {
                if (gpuBroken) return -1;
                try
                {
                    long now = (long)GetTickCount64();
                    if (gpuCounters == null || now - gpuListTick > 15000)
                    {
                        // 每个进程每个引擎一个实例：3D 引擎加起来就是任务管理器里的 GPU 占用
                        var cat = new PerformanceCounterCategory("GPU Engine");
                        var list = new List<PerformanceCounter>();
                        foreach (var inst in cat.GetInstanceNames())
                            if (inst.EndsWith("engtype_3D", StringComparison.OrdinalIgnoreCase))
                            {
                                var pc = new PerformanceCounter("GPU Engine", "Utilization Percentage", inst, true);
                                try { pc.NextValue(); } catch { }
                                list.Add(pc);
                            }
                        if (gpuCounters != null) foreach (var c in gpuCounters) { try { c.Dispose(); } catch { } }
                        gpuCounters = list;
                        gpuListTick = now;
                        return -1; // 第一次读数是 0，下次才准
                    }
                    double sum = 0;
                    foreach (var c in gpuCounters) { try { sum += c.NextValue(); } catch { } }
                    return Math.Max(0, Math.Min(100, sum));
                }
                catch { gpuBroken = true; return -1; }
            }

            static string Perf()
            {
                var d = new Dictionary<string, object>();
                d["cpu"] = Math.Round(Cpu(), 1);
                d["gpu"] = Math.Round(Gpu(), 1);
                var mem = new MEMORYSTATUSEX();
                if (GlobalMemoryStatusEx(mem))
                {
                    d["memTotal"] = (double)mem.ullTotalPhys;
                    d["memUsed"] = (double)(mem.ullTotalPhys - mem.ullAvailPhys);
                    d["memLoad"] = (int)mem.dwMemoryLoad;
                }
                var disks = new List<object>();
                try
                {
                    foreach (var di in DriveInfo.GetDrives())
                    {
                        try
                        {
                            if (di.DriveType != DriveType.Fixed || !di.IsReady) continue;
                            disks.Add(new Dictionary<string, object> {
                                { "name", di.Name.TrimEnd('\\') }, { "label", di.VolumeLabel ?? "" },
                                { "total", (double)di.TotalSize }, { "free", (double)di.AvailableFreeSpace } });
                        }
                        catch { }
                    }
                }
                catch { }
                d["disks"] = disks;
                try
                {
                    long rx = 0, tx = 0;
                    foreach (var ni in NetworkInterface.GetAllNetworkInterfaces())
                    {
                        if (ni.OperationalStatus != OperationalStatus.Up) continue;
                        if (ni.NetworkInterfaceType == NetworkInterfaceType.Loopback || ni.NetworkInterfaceType == NetworkInterfaceType.Tunnel) continue;
                        try { var st = ni.GetIPStatistics(); rx += st.BytesReceived; tx += st.BytesSent; } catch { }
                    }
                    long now = (long)GetTickCount64();
                    if (pNetTick > 0 && now > pNetTick)
                    {
                        double sec = (now - pNetTick) / 1000.0;
                        d["down"] = Math.Max(0, (rx - pRx) / sec);
                        d["up"] = Math.Max(0, (tx - pTx) / sec);
                    }
                    pRx = rx; pTx = tx; pNetTick = now;
                }
                catch { }
                try
                {
                    var ps = System.Windows.Forms.SystemInformation.PowerStatus;
                    if (ps.BatteryChargeStatus != System.Windows.Forms.BatteryChargeStatus.NoSystemBattery && ps.BatteryLifePercent <= 1.0f)
                    {
                        d["battery"] = (int)Math.Round(ps.BatteryLifePercent * 100);
                        d["charging"] = ps.PowerLineStatus == System.Windows.Forms.PowerLineStatus.Online;
                    }
                }
                catch { }
                d["uptime"] = (double)GetTickCount64() / 1000.0;
                return Json.Serialize(d);
            }

            // ───── 蓝牙电量：设备属性 {104EA319-6EE2-4701-BD47-8DDBF425BBE5} 2（Windows 设置里「蓝牙和其他设备」显示的那个电量）─────
            [StructLayout(LayoutKind.Sequential)] struct SP_DEVINFO_DATA { public uint cbSize; public Guid ClassGuid; public uint DevInst; public IntPtr Reserved; }
            [StructLayout(LayoutKind.Sequential)] struct DEVPROPKEY { public Guid fmtid; public uint pid; }
            [DllImport("setupapi.dll", CharSet = CharSet.Unicode)] static extern IntPtr SetupDiGetClassDevsW(IntPtr classGuid, string enumerator, IntPtr hwnd, uint flags);
            [DllImport("setupapi.dll")] static extern bool SetupDiEnumDeviceInfo(IntPtr set, uint idx, ref SP_DEVINFO_DATA d);
            [DllImport("setupapi.dll", CharSet = CharSet.Unicode)] static extern bool SetupDiGetDevicePropertyW(IntPtr set, ref SP_DEVINFO_DATA d, ref DEVPROPKEY key, out uint type, byte[] buf, uint size, out uint req, uint flags);
            [DllImport("setupapi.dll")] static extern bool SetupDiDestroyDeviceInfoList(IntPtr set);

            static string btCache; static long btTick;
            static readonly Guid BattFmt = new Guid("104EA319-6EE2-4701-BD47-8DDBF425BBE5");
            static readonly Guid DevFmt = new Guid("a45c254e-df1c-4efd-8020-67d146a850e0");

            static string StrProp(IntPtr set, ref SP_DEVINFO_DATA dd, Guid fmt, uint pid)
            {
                var k = new DEVPROPKEY { fmtid = fmt, pid = pid };
                uint type, req;
                var buf = new byte[1024];
                if (!SetupDiGetDevicePropertyW(set, ref dd, ref k, out type, buf, (uint)buf.Length, out req, 0) || type != 0x12 /* STRING */) return "";
                return Encoding.Unicode.GetString(buf, 0, (int)Math.Min(req, (uint)buf.Length)).TrimEnd('\0');
            }

            static string Bt(bool fresh)
            {
                long now = (long)GetTickCount64();
                if (!fresh && btCache != null && now - btTick < 30000) return btCache;
                var found = new Dictionary<string, int>();
                IntPtr set = SetupDiGetClassDevsW(IntPtr.Zero, null, IntPtr.Zero, 0x2 | 0x4 /* PRESENT | ALLCLASSES */);
                if (set != new IntPtr(-1))
                {
                    try
                    {
                        var dd = new SP_DEVINFO_DATA { cbSize = (uint)Marshal.SizeOf(typeof(SP_DEVINFO_DATA)) };
                        var bk = new DEVPROPKEY { fmtid = BattFmt, pid = 2 };
                        var one = new byte[4];
                        for (uint i = 0; i < 4000 && SetupDiEnumDeviceInfo(set, i, ref dd); i++)
                        {
                            uint type, req;
                            if (!SetupDiGetDevicePropertyW(set, ref dd, ref bk, out type, one, 4, out req, 0) || type != 0x3 /* BYTE */) continue;
                            int pct = one[0];
                            if (pct > 100) continue;
                            string name = StrProp(set, ref dd, DevFmt, 14);
                            if (name.Length == 0) name = StrProp(set, ref dd, DevFmt, 2);
                            if (name.Length == 0) continue;
                            // 同一个耳机会挂好几个设备节点（免提、音频、LE）：按名字合并
                            string key = name.Replace(" Hands-Free AG", "").Replace(" Hands-Free", "").Replace(" Avrcp Transport", "").Trim();
                            int old;
                            if (!found.TryGetValue(key, out old) || pct > old) found[key] = pct;
                        }
                    }
                    finally { SetupDiDestroyDeviceInfoList(set); }
                }
                var list = new List<object>();
                foreach (var kv in found) list.Add(new Dictionary<string, object> { { "name", kv.Key }, { "battery", kv.Value } });
                btCache = Json.Serialize(new Dictionary<string, object> { { "devices", list } });
                btTick = now;
                return btCache;
            }
        }
    }
}
