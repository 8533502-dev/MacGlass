using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

namespace MacGlassBridge
{
    // 控制中心「声音」里的输出设备（和 macOS 一样列出来，点一下切换）
    //   audio-devices [out|in]      → [{"id":..,"name":..,"default":true}]
    //   audio-set-default <id>      → 设成默认设备（控制台 / 多媒体 / 通信三个角色都设）
    // 列设备用公开的 IMMDeviceEnumerator；设默认用系统自己（声音设置）用的 IPolicyConfig，各版本 Windows 10/11 都在
    partial class Program
    {
        static readonly bool _audioDevReg = AddCommandHandler(AudioDeviceCommand);

        [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
        class AdEnumeratorCo { }

        [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IAdEnumerator
        {
            [PreserveSig] int EnumAudioEndpoints(int dataFlow, int stateMask, out IAdCollection devices);
            [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IAdDevice device);
        }

        [Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IAdCollection
        {
            [PreserveSig] int GetCount(out int count);
            [PreserveSig] int Item(int index, out IAdDevice device);
        }

        [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IAdDevice
        {
            [PreserveSig] int Activate(ref Guid iid, int clsCtx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o);
            [PreserveSig] int OpenPropertyStore(int access, out IAdProps props);
            [PreserveSig] int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
            [PreserveSig] int GetState(out int state);
        }

        [Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IAdProps
        {
            [PreserveSig] int GetCount(out int count);
            [PreserveSig] int GetAt(int i, out AdPropKey key);
            [PreserveSig] int GetValue(ref AdPropKey key, out AdPropVariant value);
        }

        [StructLayout(LayoutKind.Sequential)]
        struct AdPropKey { public Guid fmtid; public int pid; }

        [StructLayout(LayoutKind.Explicit)]
        struct AdPropVariant
        {
            [FieldOffset(0)] public short vt;
            [FieldOffset(8)] public IntPtr p;
            [FieldOffset(16)] public IntPtr pad;
        }

        [DllImport("ole32.dll", EntryPoint = "PropVariantClear")] static extern int AdPropClear(ref AdPropVariant v);

        // IPolicyConfig（Windows 7 以后的布局；Windows 10/11 照旧能用）
        [ComImport, Guid("870AF99C-171D-4F9E-AF0D-E63DF40C2BC9")]
        class AdPolicyConfigCo { }

        [Guid("F8679F50-850A-41CF-9C72-430F290290C8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IAdPolicyConfig
        {
            [PreserveSig] int GetMixFormat(string id, IntPtr f);
            [PreserveSig] int GetDeviceFormat(string id, int def, IntPtr f);
            [PreserveSig] int ResetDeviceFormat(string id);
            [PreserveSig] int SetDeviceFormat(string id, IntPtr a, IntPtr b);
            [PreserveSig] int GetProcessingPeriod(string id, int def, IntPtr a, IntPtr b);
            [PreserveSig] int SetProcessingPeriod(string id, IntPtr a);
            [PreserveSig] int GetShareMode(string id, IntPtr m);
            [PreserveSig] int SetShareMode(string id, IntPtr m);
            [PreserveSig] int GetPropertyValue(string id, int store, IntPtr key, IntPtr v);
            [PreserveSig] int SetPropertyValue(string id, int store, IntPtr key, IntPtr v);
            [PreserveSig] int SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string id, int role);
            [PreserveSig] int SetEndpointVisibility(string id, int visible);
        }

        static bool AudioDeviceCommand(string[] args)
        {
            if (args.Length < 1) return false;
            if (args[0] == "audio-devices")
            {
                int flow = args.Length > 1 && args[1] == "in" ? 1 : 0;
                Console.WriteLine(ListAudioDevices(flow));
                return true;
            }
            if (args[0] == "audio-set-default" && args.Length > 1)
            {
                bool ok = false;
                try
                {
                    var pc = (IAdPolicyConfig)new AdPolicyConfigCo();
                    ok = true;
                    for (int role = 0; role < 3; role++) if (pc.SetDefaultEndpoint(args[1], role) != 0) ok = false;
                }
                catch { ok = false; }
                Console.WriteLine("{\"ok\":" + (ok ? "true" : "false") + "}");
                return true;
            }
            return false;
        }

        static string ListAudioDevices(int flow)
        {
            var sb = new StringBuilder("[");
            try
            {
                var en = (IAdEnumerator)new AdEnumeratorCo();
                string defId = "";
                IAdDevice def;
                if (en.GetDefaultAudioEndpoint(flow, 1, out def) == 0 && def != null) { def.GetId(out defId); }
                IAdCollection col;
                if (en.EnumAudioEndpoints(flow, 1 /* DEVICE_STATE_ACTIVE */, out col) != 0 || col == null) return "[]";
                int n; col.GetCount(out n);
                // PKEY_Device_FriendlyName（「扬声器 (Realtek(R) Audio)」）
                var key = new AdPropKey { fmtid = new Guid("A45C254E-DF1C-4EFD-8020-67D146A850E0"), pid = 14 };
                int added = 0;
                for (int i = 0; i < n; i++)
                {
                    IAdDevice d;
                    if (col.Item(i, out d) != 0 || d == null) continue;
                    string id; d.GetId(out id);
                    string name = "";
                    IAdProps props;
                    if (d.OpenPropertyStore(0, out props) == 0 && props != null)
                    {
                        AdPropVariant v;
                        if (props.GetValue(ref key, out v) == 0)
                        {
                            if (v.vt == 31 /* VT_LPWSTR */ && v.p != IntPtr.Zero) name = Marshal.PtrToStringUni(v.p);
                            AdPropClear(ref v);
                        }
                    }
                    if (added++ > 0) sb.Append(',');
                    sb.Append("{\"id\":").Append(Json.Serialize(id ?? ""))
                      .Append(",\"name\":").Append(Json.Serialize(name ?? ""))
                      .Append(",\"default\":").Append(id == defId ? "true" : "false").Append('}');
                }
            }
            catch { }
            sb.Append(']');
            return sb.ToString();
        }
    }
}
