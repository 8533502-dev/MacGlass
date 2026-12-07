using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32;

namespace MacGlassBridge
{
    // 一键切换 macOS 风格鼠标指针（自动备份原方案，关闭或退出时无损恢复）
    //   win32-bridge.exe cursors-apply <curDir> <backupJsonPath>
    //   win32-bridge.exe cursors-restore <backupJsonPath>
    partial class Program
    {
        static readonly bool _cursorsReg = AddCommandHandler(CursorsCommand);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern bool SystemParametersInfoW(uint uiAction, uint uiParam, IntPtr pvParam, uint fWinIni);

        const uint CURSOR_SPI_SETCURSORS = 0x0057;
        const uint CURSOR_SPIF_UPDATEINIFILE = 0x01;
        const uint CURSOR_SPIF_SENDCHANGE = 0x02;

        static readonly string[] CursorRoles = new[]
        {
            "Arrow", "Help", "AppStarting", "Wait", "Crosshair", "IBeam",
            "NWPen", "No", "SizeNS", "SizeWE", "SizeNWSE", "SizeNESW",
            "SizeAll", "UpArrow", "Hand"
        };

        static bool CursorsCommand(string[] args)
        {
            if (args.Length < 1) return false;
            string cmd = args[0].ToLowerInvariant();
            if (cmd == "cursors-apply")
            {
                string dir = args.Length > 1 ? args[1] : "";
                string backup = args.Length > 2 ? args[2] : "";
                Console.WriteLine(ApplyMacCursors(dir, backup));
                return true;
            }
            if (cmd == "cursors-restore")
            {
                string backup = args.Length > 1 ? args[1] : "";
                Console.WriteLine(RestoreMacCursors(backup));
                return true;
            }
            return false;
        }

        static string ApplyMacCursors(string curDir, string backupPath)
        {
            try
            {
                if (string.IsNullOrEmpty(curDir) || !Directory.Exists(curDir))
                    return "{\"ok\":false,\"error\":\"cursor dir missing\"}";

                using (var key = Registry.CurrentUser.OpenSubKey(@"Control Panel\Cursors", true))
                {
                    if (key == null) return "{\"ok\":false,\"error\":\"registry unavailable\"}";

                    // 首次启用时无损备份用户原 Windows 指针方案（已存在备份时不覆盖，避免把 MacGlass 指针当成原方案）
                    if (!string.IsNullOrEmpty(backupPath) && !File.Exists(backupPath))
                    {
                        var bak = new Dictionary<string, object>();
                        bak["Scheme"] = Convert.ToString(key.GetValue("") ?? "");
                        bak["SchemeSource"] = key.GetValue("Scheme Source") ?? 0;
                        foreach (string role in CursorRoles)
                            bak[role] = Convert.ToString(key.GetValue(role) ?? "");
                        string bDir = Path.GetDirectoryName(backupPath);
                        if (!string.IsNullOrEmpty(bDir)) Directory.CreateDirectory(bDir);
                        File.WriteAllText(backupPath, Json.Serialize(bak), Encoding.UTF8);
                    }

                    int applied = 0;
                    foreach (string role in CursorRoles)
                    {
                        string cur = Path.Combine(curDir, role + ".cur");
                        if (!File.Exists(cur)) cur = Path.Combine(curDir, role + ".ani");
                        if (File.Exists(cur))
                        {
                            key.SetValue(role, cur, RegistryValueKind.ExpandString);
                            applied++;
                        }
                    }
                    key.SetValue("", "MacGlass macOS", RegistryValueKind.String);
                    key.SetValue("Scheme Source", 1, RegistryValueKind.DWord);
                    key.Flush();
                    SystemParametersInfoW(CURSOR_SPI_SETCURSORS, 0, IntPtr.Zero, CURSOR_SPIF_UPDATEINIFILE | CURSOR_SPIF_SENDCHANGE);
                    return "{\"ok\":true,\"applied\":" + applied + "}";
                }
            }
            catch (Exception ex)
            {
                return "{\"ok\":false,\"error\":" + Json.Serialize(ex.Message) + "}";
            }
        }

        static string RestoreMacCursors(string backupPath)
        {
            try
            {
                Dictionary<string, object> bak = null;
                if (!string.IsNullOrEmpty(backupPath) && File.Exists(backupPath))
                {
                    try { bak = Json.DeserializeObject(File.ReadAllText(backupPath, Encoding.UTF8)) as Dictionary<string, object>; }
                    catch { bak = null; }
                }
                using (var key = Registry.CurrentUser.OpenSubKey(@"Control Panel\Cursors", true))
                {
                    if (key == null) return "{\"ok\":false,\"error\":\"registry unavailable\"}";
                    if (bak != null)
                    {
                        key.SetValue("", Convert.ToString(bak.ContainsKey("Scheme") ? bak["Scheme"] : ""), RegistryValueKind.String);
                        if (bak.ContainsKey("SchemeSource"))
                        {
                            try { key.SetValue("Scheme Source", Convert.ToInt32(bak["SchemeSource"]), RegistryValueKind.DWord); } catch { }
                        }
                        foreach (string role in CursorRoles)
                        {
                            string v = bak.ContainsKey(role) ? Convert.ToString(bak[role] ?? "") : "";
                            key.SetValue(role, v, RegistryValueKind.ExpandString);
                        }
                    }
                    else
                    {
                        // 没有备份时回退 Windows 默认指针方案
                        key.SetValue("", "Windows Default", RegistryValueKind.String);
                        key.SetValue("Scheme Source", 2, RegistryValueKind.DWord);
                        foreach (string role in CursorRoles)
                            key.SetValue(role, "", RegistryValueKind.ExpandString);
                    }
                    key.Flush();
                    SystemParametersInfoW(CURSOR_SPI_SETCURSORS, 0, IntPtr.Zero, CURSOR_SPIF_UPDATEINIFILE | CURSOR_SPIF_SENDCHANGE);
                }
                try { if (!string.IsNullOrEmpty(backupPath) && File.Exists(backupPath)) File.Delete(backupPath); } catch { }
                return "{\"ok\":true}";
            }
            catch (Exception ex)
            {
                return "{\"ok\":false,\"error\":" + Json.Serialize(ex.Message) + "}";
            }
        }
    }
}
