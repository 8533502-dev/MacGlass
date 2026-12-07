using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

namespace MacGlassBridge
{
    // 控制中心 Wi-Fi / 蓝牙的详情页（和 macOS 一样：点开看到网络 / 设备列表）
    //   wifi-list [scan]        → {"ok":true,"on":true,"networks":[{"ssid","signal","secure","connected","known","profile"}]}
    //   wifi-connect <profile>  → 用已保存的配置连接（没保存过的要输密码，交给 Windows 的网络面板）
    //   wifi-disconnect
    //   wifi-radio on|off       → 软件开关（不支持就 ok:false）
    //   bt-list                 → [{"name","connected","address"}]  已配对的蓝牙设备
    partial class Program
    {
        static readonly bool _wifiReg = AddCommandHandler(WifiCommand);

        [DllImport("wlanapi.dll")] static extern int WlanGetAvailableNetworkList(IntPtr h, ref Guid g, int flags, IntPtr r, out IntPtr list);
        [DllImport("wlanapi.dll")] static extern int WlanScan(IntPtr h, ref Guid g, IntPtr ssid, IntPtr ie, IntPtr r);
        [DllImport("wlanapi.dll")] static extern int WlanConnect(IntPtr h, ref Guid g, ref WlConnParams p, IntPtr r);
        [DllImport("wlanapi.dll")] static extern int WlanDisconnect(IntPtr h, ref Guid g, IntPtr r);
        [DllImport("wlanapi.dll", CharSet = CharSet.Unicode)] static extern int WlanSetProfile(IntPtr h, ref Guid g, int flags, string xml, string sec, bool overwrite, IntPtr r, out int reason);
        [DllImport("wlanapi.dll", CharSet = CharSet.Unicode)] static extern int WlanDeleteProfile(IntPtr h, ref Guid g, string name, IntPtr r);
        [DllImport("wlanapi.dll")] static extern int WlanSetInterface(IntPtr h, ref Guid g, int op, int size, IntPtr data, IntPtr r);
        
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        struct WlConnParams
        {
            public int mode;            // 0 = 用配置
            [MarshalAs(UnmanagedType.LPWStr)] public string profile;
            public IntPtr ssid;
            public IntPtr bssids;
            public int bssType;         // 1 = 基础结构
            public int flags;
        }

        static bool WifiCommand(string[] args)
        {
            if (args.Length < 1) return false;
            string c = args[0];
            if (c == "bt-list") { Console.WriteLine(BtList()); return true; }
            if (c != "wifi-list" && c != "wifi-connect" && c != "wifi-disconnect" && c != "wifi-radio" && c != "wifi-join") return false;
            IntPtr h = IntPtr.Zero;
            string outJson = "{\"ok\":false}";
            try
            {
                uint neg;
                if (WlanOpenHandle(2, IntPtr.Zero, out neg, out h) != 0) { Console.WriteLine("{\"ok\":false,\"noWifi\":true}"); return true; }
                IntPtr ifl;
                if (WlanEnumInterfaces(h, IntPtr.Zero, out ifl) != 0) { Console.WriteLine("{\"ok\":false,\"noWifi\":true}"); return true; }
                int n = Marshal.ReadInt32(ifl);
                if (n < 1) { WlanFreeMemory(ifl); Console.WriteLine("{\"ok\":false,\"noWifi\":true}"); return true; }
                // 遍历全部无线网卡，优先选已连接(1)或非虚拟/就绪网卡，避免多网卡或 Wi-Fi Direct 排在索引 0 导致 Wi-Fi 控制全失效
                Guid g = Guid.Empty;
                int bestRank = -1;
                try
                {
                    for (int idx = 0; idx < n; idx++)
                    {
                        long off = ifl.ToInt64() + 8 + idx * 532L;
                        byte[] gb = new byte[16];
                        Marshal.Copy(new IntPtr(off), gb, 0, 16);
                        string desc = Marshal.PtrToStringUni(new IntPtr(off + 16)) ?? "";
                        int state = Marshal.ReadInt32(new IntPtr(off + 528));
                        bool virt = desc.IndexOf("Virtual", StringComparison.OrdinalIgnoreCase) >= 0 || desc.IndexOf("Direct", StringComparison.OrdinalIgnoreCase) >= 0;
                        int rank = (state == 1 ? 100 : (state != 0 ? 50 : 10)) + (virt ? 0 : 20);
                        if (rank > bestRank) { bestRank = rank; g = new Guid(gb); }
                    }
                }
                finally { WlanFreeMemory(ifl); }

                if (c == "wifi-connect" && args.Length > 1)
                {
                    var p = new WlConnParams { mode = 0, profile = args[1], ssid = IntPtr.Zero, bssids = IntPtr.Zero, bssType = 1, flags = 0 };
                    outJson = "{\"ok\":" + (WlanConnect(h, ref g, ref p, IntPtr.Zero) == 0 ? "true" : "false") + "}";
                }
                else if (c == "wifi-join" && args.Length > 1)
                {
                    // 密码从标准输入读（--pwd-stdin）：放在命令行参数里，同一用户的别的程序能看到
                    string pwd = args.Length > 2 ? args[2] : "";
                    if (pwd == "--pwd-stdin") { try { Console.InputEncoding = new UTF8Encoding(false); pwd = Console.In.ReadLine() ?? ""; } catch { pwd = ""; } }
                    outJson = WifiJoin(h, g, args[1], pwd);
                }
                else if (c == "wifi-disconnect")
                {
                    outJson = "{\"ok\":" + (WlanDisconnect(h, ref g, IntPtr.Zero) == 0 ? "true" : "false") + "}";
                }
                else if (c == "wifi-radio" && args.Length > 1)
                {
                    // WLAN_PHY_RADIO_STATE { dwPhyIndex, software, hardware }：1 开 2 关
                    IntPtr buf = Marshal.AllocHGlobal(12);
                    try
                    {
                        Marshal.WriteInt32(buf, 0, 0);
                        Marshal.WriteInt32(buf, 4, args[1] == "on" ? 1 : 2);
                        Marshal.WriteInt32(buf, 8, args[1] == "on" ? 1 : 2);
                        int st = WlanSetInterface(h, ref g, 4 /* radio_state */, 12, buf, IntPtr.Zero);
                        outJson = "{\"ok\":" + (st == 0 ? "true" : "false") + ",\"code\":" + st + "}";
                    }
                    finally { Marshal.FreeHGlobal(buf); }
                }
                else
                {
                    if (args.Length > 1 && args[1] == "scan")
                    {
                        WlanScan(h, ref g, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);
                        System.Threading.Thread.Sleep(1500);
                    }
                    bool on = WifiRadioOn(h, g);
                    var sb = new StringBuilder("{\"ok\":true,\"on\":").Append(on ? "true" : "false").Append(",\"networks\":[");
                    IntPtr nl = IntPtr.Zero;
                    if (on && WlanGetAvailableNetworkList(h, ref g, 0, IntPtr.Zero, out nl) == 0 && nl != IntPtr.Zero)
                    {
                        var best = new Dictionary<string, int[]>();   // ssid → [signal, secure, connected, known]
                        var prof = new Dictionary<string, string>();
                        var order = new List<string>();
                        var names = new Dictionary<string, string>();
                        try
                        {
                            int cnt = Marshal.ReadInt32(nl);
                            for (int i = 0; i < cnt; i++)
                            {
                                long e = nl.ToInt64() + 8 + i * 628L;
                                string profile = Marshal.PtrToStringUni(new IntPtr(e)) ?? "";
                                int slen = Math.Min(32, Marshal.ReadInt32(new IntPtr(e + 512)));
                                byte[] sbytes = new byte[Math.Max(0, slen)];
                                if (slen > 0) Marshal.Copy(new IntPtr(e + 516), sbytes, 0, slen);
                                if (slen <= 0) continue; // 隐藏网络
                                string ssidName = SsidDecode(sbytes);
                                string ssid = SsidHex(sbytes); // 按原始字节区分网络（名字可能是 GBK 编码，解出来的文字不可靠）
                                if (!names.ContainsKey(ssid)) names[ssid] = ssidName;
                                int signal = Marshal.ReadInt32(new IntPtr(e + 604));
                                int secure = Marshal.ReadInt32(new IntPtr(e + 608));
                                int flags = Marshal.ReadInt32(new IntPtr(e + 620));
                                int connected = (flags & 1) != 0 ? 1 : 0;
                                int known = (flags & 2) != 0 ? 1 : 0;
                                int[] cur;
                                if (!best.TryGetValue(ssid, out cur)) { best[ssid] = new int[] { signal, secure, connected, known }; order.Add(ssid); }
                                else { cur[0] = Math.Max(cur[0], signal); cur[2] |= connected; cur[3] |= known; }
                                if (known == 1 && profile.Length > 0 && !prof.ContainsKey(ssid)) prof[ssid] = profile;
                            }
                        }
                        finally { WlanFreeMemory(nl); }
                        int k = 0;
                        foreach (var ssid in order)
                        {
                            var v = best[ssid];
                            if (k++ > 0) sb.Append(',');
                            string pf; prof.TryGetValue(ssid, out pf);
                            sb.Append("{\"ssid\":").Append(Json.Serialize(names[ssid])).Append(",\"hex\":").Append(Json.Serialize(ssid)).Append(",\"signal\":").Append(v[0])
                              .Append(",\"secure\":").Append(v[1] != 0 ? "true" : "false")
                              .Append(",\"connected\":").Append(v[2] != 0 ? "true" : "false")
                              .Append(",\"known\":").Append(v[3] != 0 ? "true" : "false")
                              .Append(",\"profile\":").Append(Json.Serialize(pf ?? "")).Append('}');
                        }
                    }
                    sb.Append("]}");
                    outJson = sb.ToString();
                }
            }
            catch { }
            finally { if (h != IntPtr.Zero) WlanCloseHandle(h, IntPtr.Zero); }
            Console.WriteLine(outJson);
            return true;
        }

        // 加入一个没保存过的网络：按它的加密方式写一份配置（和 Windows 自己输密码后存的一样），再连接；
        // 8 秒内没连上（多半是密码错）就把这份配置删掉，不留错密码
        //   wifi-join <ssid> [密码]  → {"ok":true} / {"ok":false,"reason":"auth"|"unsupported"|"notfound"}
        // ssid 参数可以是「hex:原始字节」（列表里给的），也可以是名字
        static string WifiJoin(IntPtr h, Guid g, string ssidArg, string password)
        {
            int auth = -1, cipher = 0;
            byte[] raw = null;
            IntPtr nl;
            if (WlanGetAvailableNetworkList(h, ref g, 0, IntPtr.Zero, out nl) == 0)
            {
                int cnt = Marshal.ReadInt32(nl);
                for (int i = 0; i < cnt && auth < 0; i++)
                {
                    long e = nl.ToInt64() + 8 + i * 628L;
                    int slen = Math.Min(32, Marshal.ReadInt32(new IntPtr(e + 512)));
                    if (slen <= 0) continue;
                    byte[] b = new byte[slen];
                    Marshal.Copy(new IntPtr(e + 516), b, 0, slen);
                    if (!SsidMatches(b, ssidArg)) continue;
                    raw = b;
                    auth = Marshal.ReadInt32(new IntPtr(e + 612));
                    cipher = Marshal.ReadInt32(new IntPtr(e + 616));
                }
                WlanFreeMemory(nl);
            }
            if (auth < 0) return "{\"ok\":false,\"reason\":\"notfound\"}";
            string authName, encName;
            if (auth == 1) { authName = "open"; encName = cipher == 0 ? "none" : "WEP"; }
            else if (auth == 7) { authName = "WPA2PSK"; encName = cipher == 2 ? "TKIP" : "AES"; }
            else if (auth == 4) { authName = "WPAPSK"; encName = cipher == 4 ? "AES" : "TKIP"; }
            else if (auth == 9) { authName = "WPA3SAE"; encName = "AES"; }
            else return "{\"ok\":false,\"reason\":\"unsupported\"}"; // 企业网络（账号密码登录）交给 Windows
            string hex = SsidHex(raw);
            string ssid = SsidDecode(raw); // 配置的名字（Windows 网络列表里显示的）；连接按 hex 认
            string esc = System.Security.SecurityElement.Escape(ssid);
            var xml = new StringBuilder();
            xml.Append("<?xml version=\"1.0\"?><WLANProfile xmlns=\"http://www.microsoft.com/networking/WLAN/profile/v1\">")
               .Append("<name>").Append(esc).Append("</name><SSIDConfig><SSID><hex>").Append(hex).Append("</hex><name>").Append(esc).Append("</name></SSID></SSIDConfig>")
               .Append("<connectionType>ESS</connectionType><connectionMode>auto</connectionMode><MSM><security><authEncryption>")
               .Append("<authentication>").Append(authName).Append("</authentication><encryption>").Append(encName).Append("</encryption><useOneX>false</useOneX></authEncryption>");
            if (authName != "open" || encName == "WEP")
                xml.Append("<sharedKey><keyType>").Append(encName == "WEP" ? "networkKey" : "passPhrase").Append("</keyType><protected>false</protected><keyMaterial>")
                   .Append(System.Security.SecurityElement.Escape(password)).Append("</keyMaterial></sharedKey>");
            xml.Append("</security></MSM></WLANProfile>");
            int reason;
            if (WlanSetProfile(h, ref g, 0, xml.ToString(), null, true, IntPtr.Zero, out reason) != 0) return "{\"ok\":false,\"reason\":\"auth\"}";
            var p = new WlConnParams { mode = 0, profile = ssid, ssid = IntPtr.Zero, bssids = IntPtr.Zero, bssType = 1, flags = 0 };
            WlanConnect(h, ref g, ref p, IntPtr.Zero);
            for (int t = 0; t < 16; t++)
            {
                System.Threading.Thread.Sleep(500);
                if (WifiConnectedTo(h, g, "hex:" + hex)) return "{\"ok\":true}";
            }
            WlanDeleteProfile(h, ref g, ssid, IntPtr.Zero);
            return "{\"ok\":false,\"reason\":\"auth\"}";
        }

        static bool WifiConnectedTo(IntPtr h, Guid g, string ssid)
        {
            IntPtr nl;
            if (WlanGetAvailableNetworkList(h, ref g, 0, IntPtr.Zero, out nl) != 0) return false;
            bool hit = false;
            int cnt = Marshal.ReadInt32(nl);
            for (int i = 0; i < cnt && !hit; i++)
            {
                long e = nl.ToInt64() + 8 + i * 628L;
                if ((Marshal.ReadInt32(new IntPtr(e + 620)) & 1) == 0) continue;
                int slen = Math.Min(32, Marshal.ReadInt32(new IntPtr(e + 512)));
                if (slen <= 0) continue;
                byte[] b = new byte[slen];
                Marshal.Copy(new IntPtr(e + 516), b, 0, slen);
                hit = SsidMatches(b, ssid);
            }
            WlanFreeMemory(nl);
            return hit;
        }

        static string SsidHex(byte[] b)
        {
            var sbh = new StringBuilder();
            foreach (byte x in b) sbh.Append(x.ToString("X2"));
            return sbh.ToString();
        }
        // 网络名的字节按 UTF-8 解，解不通（老路由器常用 GBK 存中文名）再按 GBK，最后按 Latin-1
        static string SsidDecode(byte[] b)
        {
            try { return new UTF8Encoding(false, true).GetString(b); } catch { }
            try { return Encoding.GetEncoding(936, EncoderFallback.ExceptionFallback, DecoderFallback.ExceptionFallback).GetString(b); } catch { }
            return Encoding.GetEncoding(28591).GetString(b);
        }
        static bool SsidMatches(byte[] b, string arg)
        {
            if (arg != null && arg.StartsWith("hex:")) return string.Equals(SsidHex(b), arg.Substring(4), StringComparison.OrdinalIgnoreCase);
            return SsidDecode(b) == arg;
        }

        static bool WifiRadioOn(IntPtr h, Guid g)
        {
            try
            {
                int size; IntPtr data;
                if (WlanQueryInterface(h, ref g, 4, IntPtr.Zero, out size, out data, IntPtr.Zero) != 0 || data == IntPtr.Zero) return true;
                int phys = Marshal.ReadInt32(data);
                bool on = false;
                for (int i = 0; i < Math.Min(phys, 64); i++)
                {
                    int sw = Marshal.ReadInt32(data, 4 + i * 12 + 4);
                    int hw = Marshal.ReadInt32(data, 4 + i * 12 + 8);
                    if (sw == 1 && hw == 1) on = true;
                }
                WlanFreeMemory(data);
                return on;
            }
            catch { return true; }
        }

        // ---------- 蓝牙：已配对的设备 ----------
        [DllImport("BluetoothApis.dll")] static extern IntPtr BluetoothFindFirstDevice(IntPtr searchParams, IntPtr info);
        [DllImport("BluetoothApis.dll")] static extern bool BluetoothFindNextDevice(IntPtr find, IntPtr info);
        [DllImport("BluetoothApis.dll")] static extern bool BluetoothFindDeviceClose(IntPtr find);

        static string BtList()
        {
            var sb = new StringBuilder("[");
            IntPtr sp = Marshal.AllocHGlobal(40), info = Marshal.AllocHGlobal(560);
            try
            {
                for (int i = 0; i < 40; i++) Marshal.WriteByte(sp, i, 0);
                Marshal.WriteInt32(sp, 0, 40);
                Marshal.WriteInt32(sp, 4, 1);   // 已认证
                Marshal.WriteInt32(sp, 8, 1);   // 记住的
                Marshal.WriteInt32(sp, 16, 1);  // 已连接
                for (int i = 0; i < 560; i++) Marshal.WriteByte(info, i, 0);
                Marshal.WriteInt32(info, 0, 560);
                IntPtr f = BluetoothFindFirstDevice(sp, info);
                if (f == IntPtr.Zero) return "[]";
                var seen = new HashSet<long>();
                int k = 0;
                do
                {
                    long addr = Marshal.ReadInt64(info, 8);
                    bool conn = Marshal.ReadInt32(info, 20) != 0;
                    string name = Marshal.PtrToStringUni(new IntPtr(info.ToInt64() + 64)) ?? "";
                    if (seen.Add(addr) && name.Length > 0)
                    {
                        if (k++ > 0) sb.Append(',');
                        sb.Append("{\"name\":").Append(Json.Serialize(name)).Append(",\"connected\":").Append(conn ? "true" : "false")
                          .Append(",\"address\":\"").Append(addr.ToString("X12")).Append("\"}");
                    }
                    for (int i = 4; i < 560; i++) Marshal.WriteByte(info, i, 0);
                } while (BluetoothFindNextDevice(f, info));
                BluetoothFindDeviceClose(f);
            }
            catch { }
            finally { Marshal.FreeHGlobal(sp); Marshal.FreeHGlobal(info); }
            sb.Append(']');
            return sb.ToString();
        }
    }
}
