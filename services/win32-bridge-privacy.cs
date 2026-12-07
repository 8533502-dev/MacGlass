using System;
using Microsoft.Win32;

namespace MacGlassBridge
{
    // 麦克风 / 摄像头正在被用（灵动岛的隐私指示点）：读 ConsentStore 里各应用的 LastUsedTimeStop，0 = 还没停 = 正在用。
    // 以前在主进程里每 3 秒启动一次 reg.exe 查整棵树（一小时上千个进程），现在在常驻 hub 进程里直接读注册表
    //   hub-privacy → {"mic":true|false,"cam":true|false}
    partial class Program
    {
        static readonly bool _privacyReg = AddCommandHandler(PrivacyCommand);

        static bool PrivacyCommand(string[] args)
        {
            if (args.Length < 1 || args[0] != "hub-privacy") return false;
            bool mic = false, cam = false;
            try
            {
                const string root = @"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\";
                mic = CapInUse(root + "microphone");
                cam = CapInUse(root + "webcam");
            }
            catch { }
            Console.WriteLine("{\"mic\":" + (mic ? "true" : "false") + ",\"cam\":" + (cam ? "true" : "false") + "}");
            return true;
        }

        static bool CapInUse(string path)
        {
            using (var k = Registry.CurrentUser.OpenSubKey(path))
            {
                if (k == null) return false;
                if (AnyRunning(k)) return true;
                using (var np = k.OpenSubKey("NonPackaged"))
                {
                    if (np != null && AnyRunning(np)) return true;
                }
            }
            return false;
        }

        static bool AnyRunning(RegistryKey parent)
        {
            foreach (var name in parent.GetSubKeyNames())
            {
                if (name == "NonPackaged") continue;
                try
                {
                    using (var app = parent.OpenSubKey(name))
                    {
                        if (app == null) continue;
                        object v = app.GetValue("LastUsedTimeStop");
                        if (v is long && (long)v == 0) return true;
                    }
                }
                catch { }
            }
            return false;
        }
    }
}
