using System;
using System.Collections.Generic;
using Microsoft.Win32;

namespace MacGlassBridge
{
    // 这台电脑上「是游戏」的程序：Windows 游戏栏（Game Bar）认出来记在注册表里的每个游戏的 exe 完整路径。
    //   win32-bridge.exe game-exes  →  {"ok":true,"paths":["D:\\Games\\xxx.exe", ...]}
    // MacGlass 用它判断窗口是不是游戏（切换、免打扰），不用再靠写死的游戏名单；名单之外的新游戏也认得
    partial class Program
    {
        static readonly bool _gameExesReg = AddCommandHandler(GameExesCommand);

        static bool GameExesCommand(string[] args)
        {
            if (args.Length < 1 || args[0] != "game-exes") return false;
            var paths = new List<object>();
            try
            {
                using (var root = Registry.CurrentUser.OpenSubKey(@"System\GameConfigStore\Children"))
                {
                    if (root != null)
                    {
                        foreach (string name in root.GetSubKeyNames())
                        {
                            if (paths.Count >= 2000) break;
                            try
                            {
                                using (var k = root.OpenSubKey(name))
                                {
                                    string p = k == null ? null : k.GetValue("MatchedExeFullPath") as string;
                                    if (!string.IsNullOrEmpty(p) && p.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) paths.Add(p);
                                }
                            }
                            catch { }
                        }
                    }
                }
            }
            catch { }
            Console.WriteLine(Json.Serialize(new Dictionary<string, object> { { "ok", true }, { "paths", paths } }));
            return true;
        }
    }
}
