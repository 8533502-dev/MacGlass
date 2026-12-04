using System;
using System.Collections.Generic;
using System.IO;
using System.Text.RegularExpressions;

namespace MacGlassBridge
{
    partial class Program
    {
        // 启动台的应用清单：开始菜单 .lnk 和商店应用之外，再收这几类（装了却搜不到的情况都出在这里）：
        //   1. 开始菜单里的 .url 快捷方式（Steam / Epic 游戏和软件，比如 Wallpaper Engine；普通网页链接不算）
        //   2. 桌面上的快捷方式（只在桌面建了快捷方式的软件）
        //   3. Steam 库里装好的游戏和软件（没建快捷方式的也有）
        //   4. 「已安装的应用」（注册表卸载信息）里有主程序、但开始菜单没有快捷方式的软件
        // 重复的（同名、同一个程序）由 app-catalog.js 去掉；这里放在开始菜单和商店应用后面，那边优先
        static void AppendExtraApps(List<Dictionary<string, object>> results)
        {
            try { AppendUrlShortcuts(results); } catch { }
            try { AppendDesktopShortcuts(results); } catch { }
            try { AppendSteamApps(results); } catch { }
            try { AppendUninstallApps(results); } catch { }
        }

        static Dictionary<string, object> AppItem(string name, string path, string target, string args, string folder, string source, string icon, string iconFrom)
        {
            var d = new Dictionary<string, object>
            {
                { "name", name }, { "path", path }, { "target", target ?? "" }, { "args", args ?? "" }, { "folder", folder ?? "" }, { "source", source }
            };
            if (!string.IsNullOrEmpty(icon)) d["icon"] = icon;
            if (!string.IsNullOrEmpty(iconFrom)) d["iconFrom"] = iconFrom;
            return d;
        }

        // .url 文件：[InternetShortcut] URL=… IconFile=…
        static bool ReadUrlFile(string file, out string url, out string icon)
        {
            url = ""; icon = "";
            try
            {
                foreach (var line in File.ReadAllLines(file))
                {
                    if (line.StartsWith("URL=", StringComparison.OrdinalIgnoreCase)) url = line.Substring(4).Trim();
                    else if (line.StartsWith("IconFile=", StringComparison.OrdinalIgnoreCase)) icon = line.Substring(9).Trim();
                }
            }
            catch { return false; }
            if (url.Length == 0) return false;
            // 网页链接（Node.js 官网、帮助文档）不是应用
            if (Regex.IsMatch(url, @"^(https?|ftp|mailto):", RegexOptions.IgnoreCase)) return false;
            if (icon.Length > 0 && !File.Exists(icon)) icon = "";
            return true;
        }

        static void CollectFiles(string dir, string pattern, List<string> acc, int depth)
        {
            try { acc.AddRange(Directory.GetFiles(dir, pattern)); } catch { }
            if (depth <= 0) return;
            try { foreach (var sub in Directory.GetDirectories(dir)) CollectFiles(sub, pattern, acc, depth - 1); } catch { }
        }

        static void AppendUrlShortcuts(List<Dictionary<string, object>> results)
        {
            string[] roots = new[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), @"Microsoft\Windows\Start Menu\Programs"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), @"Microsoft\Windows\Start Menu\Programs")
            };
            foreach (var root in roots)
            {
                if (!Directory.Exists(root)) continue;
                var files = new List<string>();
                CollectFiles(root, "*.url", files, 6);
                foreach (var f in files)
                {
                    string url, icon;
                    if (!ReadUrlFile(f, out url, out icon)) continue;
                    string rel = f.Substring(root.Length).TrimStart('\\');
                    results.Add(AppItem(Path.GetFileNameWithoutExtension(f), f, url, "", Path.GetDirectoryName(rel) ?? "", "starturl", icon, ""));
                }
            }
        }

        static void AppendDesktopShortcuts(List<Dictionary<string, object>> results)
        {
            string[] roots = new[]
            {
                Environment.GetFolderPath(Environment.SpecialFolder.CommonDesktopDirectory),
                Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory)
            };
            dynamic wsh = null;
            try { wsh = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell")); } catch { }
            foreach (var root in roots)
            {
                if (string.IsNullOrEmpty(root) || !Directory.Exists(root)) continue;
                var files = new List<string>();
                CollectFiles(root, "*.lnk", files, 0);
                CollectFiles(root, "*.url", files, 0);
                foreach (var f in files)
                {
                    string name = Path.GetFileNameWithoutExtension(f);
                    if (f.EndsWith(".url", StringComparison.OrdinalIgnoreCase))
                    {
                        string url, icon;
                        if (ReadUrlFile(f, out url, out icon)) results.Add(AppItem(name, f, url, "", "", "desktop", icon, ""));
                        continue;
                    }
                    if (wsh == null) continue;
                    string target = "", args = "";
                    try { dynamic sc = wsh.CreateShortcut(f); target = (string)sc.TargetPath ?? ""; args = (string)sc.Arguments ?? ""; } catch { }
                    // 只要指向程序的（指向文档、文件夹的快捷方式不是应用）
                    if (!target.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) || !File.Exists(target)) continue;
                    results.Add(AppItem(name, f, target, args, "", "desktop", "", ""));
                }
            }
        }

        // Steam：注册表里的 Steam 位置 → libraryfolders.vdf 里的各个库 → appmanifest_*.acf（appid、名字、安装目录）
        static void AppendSteamApps(List<Dictionary<string, object>> results)
        {
            // Steam 搬过盘、注册表里还是旧路径的很常见：注册表两处、卸载信息、正在运行的 steam.exe 都试一遍，哪个在用哪个
            var cands = new List<string>();
            try { using (var k = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(@"Software\Valve\Steam")) if (k != null) cands.Add(k.GetValue("SteamPath") as string ?? ""); } catch { }
            try { using (var k = Microsoft.Win32.Registry.LocalMachine.OpenSubKey(@"SOFTWARE\WOW6432Node\Valve\Steam")) if (k != null) cands.Add(k.GetValue("InstallPath") as string ?? ""); } catch { }
            try { using (var k = Microsoft.Win32.Registry.LocalMachine.OpenSubKey(@"SOFTWARE\Valve\Steam")) if (k != null) cands.Add(k.GetValue("InstallPath") as string ?? ""); } catch { }
            try
            {
                using (var k = Microsoft.Win32.Registry.LocalMachine.OpenSubKey(@"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\Steam"))
                    if (k != null) cands.Add(Path.GetDirectoryName((k.GetValue("UninstallString") as string ?? "").Trim('"')) ?? "");
            }
            catch { }
            try { foreach (var p in System.Diagnostics.Process.GetProcessesByName("steam")) { try { cands.Add(Path.GetDirectoryName(p.MainModule.FileName)); } catch { } finally { p.Dispose(); } } } catch { }
            string steam = "";
            foreach (var c0 in cands)
            {
                string c = (c0 ?? "").Replace('/', '\\').TrimEnd('\\');
                if (c.Length > 2 && File.Exists(Path.Combine(c, @"steamapps\libraryfolders.vdf"))) { steam = c; break; }
            }
            if (steam.Length == 0) return;
            var libs = new List<string> { steam };
            try
            {
                string vdf = Path.Combine(steam, @"steamapps\libraryfolders.vdf");
                if (File.Exists(vdf))
                    foreach (Match m in Regex.Matches(File.ReadAllText(vdf), "\"path\"\\s+\"([^\"]+)\""))
                    {
                        string p = m.Groups[1].Value.Replace("\\\\", "\\");
                        if (Directory.Exists(p) && !libs.Exists(x => string.Equals(x.TrimEnd('\\'), p.TrimEnd('\\'), StringComparison.OrdinalIgnoreCase))) libs.Add(p);
                    }
            }
            catch { }
            var seen = new HashSet<string>();
            foreach (var lib in libs)
            {
                string apps = Path.Combine(lib, "steamapps");
                string[] acfs;
                try { acfs = Directory.GetFiles(apps, "appmanifest_*.acf"); } catch { continue; }
                foreach (var acf in acfs)
                {
                    string txt;
                    try { txt = File.ReadAllText(acf); } catch { continue; }
                    string appid = AcfValue(txt, "appid"), name = AcfValue(txt, "name"), dir = AcfValue(txt, "installdir");
                    if (appid.Length == 0 || name.Length == 0 || !seen.Add(appid)) continue;
                    // 运行库、专用服务器、Proton 这类不是给人打开的
                    if (Regex.IsMatch(name, @"redistributable|steamworks|proton|steam linux runtime|dedicated server|sdk\b|\bsoundtrack\b", RegexOptions.IgnoreCase)) continue;
                    string installDir = dir.Length > 0 ? Path.Combine(apps, "common", dir) : "";
                    if (installDir.Length > 0 && !Directory.Exists(installDir)) continue; // 没装完
                    string icon = "";
                    try
                    {
                        string lc = Path.Combine(steam, @"appcache\librarycache");
                        string old = Path.Combine(lc, appid + "_icon.jpg");
                        if (File.Exists(old)) icon = old;
                    }
                    catch { }
                    string exe = installDir.Length > 0 ? MainExeIn(installDir, name) : "";
                    results.Add(AppItem(name, "steam://rungameid/" + appid, "steam://rungameid/" + appid, "", "Steam", "steam", icon, exe));
                }
            }
        }

        static string AcfValue(string txt, string key)
        {
            var m = Regex.Match(txt, "\"" + key + "\"\\s+\"([^\"]*)\"", RegexOptions.IgnoreCase);
            return m.Success ? m.Groups[1].Value : "";
        }

        // 安装目录里的主程序（取图标、或者没有登记主程序时用来启动）：顶层和一层子目录里，名字最像软件名、最大的那个 exe
        static string MainExeIn(string dir, string appName)
        {
            try
            {
                var exes = new List<string>();
                CollectFiles(dir, "*.exe", exes, 1);
                string best = ""; long bestScore = -1;
                string key = Regex.Replace(appName ?? "", @"[^A-Za-z0-9\u4e00-\u9fa5]", "").ToLowerInvariant();
                foreach (var e in exes)
                {
                    string n = Path.GetFileNameWithoutExtension(e).ToLowerInvariant();
                    if (Regex.IsMatch(n, @"^(unins|uninstall|setup|install|update|updater|crash|report|helper|redist|vc_?redist|dxsetup|ue4prereq|launcherhelper|elevate|repair)")) continue;
                    if (Regex.IsMatch(n, @"(crash|report|helper|updater|uninst|setup)")) continue;
                    long size = 0;
                    try { size = new FileInfo(e).Length; } catch { }
                    long score = size / 1024;
                    string nk = Regex.Replace(n, @"[^a-z0-9\u4e00-\u9fa5]", "");
                    if (key.Length > 0 && nk.Length > 0 && (key.Contains(nk) || nk.Contains(key))) score += 1000000000L;
                    if (Path.GetDirectoryName(e).TrimEnd('\\').Length == dir.TrimEnd('\\').Length) score += 1000000; // 顶层优先
                    if (score > bestScore) { bestScore = score; best = e; }
                }
                return best;
            }
            catch { return ""; }
        }

        // 已安装的应用（控制面板「程序和功能」那份清单）：有主程序的才算，组件、运行库、更新补丁不算
        static void AppendUninstallApps(List<Dictionary<string, object>> results)
        {
            var hives = new[]
            {
                new KeyValuePair<Microsoft.Win32.RegistryKey, string>(Microsoft.Win32.Registry.LocalMachine, @"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall"),
                new KeyValuePair<Microsoft.Win32.RegistryKey, string>(Microsoft.Win32.Registry.LocalMachine, @"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall"),
                new KeyValuePair<Microsoft.Win32.RegistryKey, string>(Microsoft.Win32.Registry.CurrentUser, @"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall")
            };
            foreach (var h in hives)
            {
                Microsoft.Win32.RegistryKey root = null;
                try { root = h.Key.OpenSubKey(h.Value); } catch { }
                if (root == null) continue;
                using (root)
                {
                    foreach (var sub in root.GetSubKeyNames())
                    {
                        try
                        {
                            using (var k = root.OpenSubKey(sub))
                            {
                                if (k == null) continue;
                                string name = (k.GetValue("DisplayName") as string ?? "").Trim();
                                if (name.Length == 0) continue;
                                object sc = k.GetValue("SystemComponent");
                                if (sc is int && (int)sc == 1) continue;
                                if (k.GetValue("ParentKeyName") != null) continue;
                                string rt = k.GetValue("ReleaseType") as string ?? "";
                                if (Regex.IsMatch(rt, "update|hotfix|patch", RegexOptions.IgnoreCase)) continue;
                                string icon = Environment.ExpandEnvironmentVariables((k.GetValue("DisplayIcon") as string ?? "").Trim());
                                icon = Regex.Replace(icon, @",\s*-?\d+$", "").Trim().Trim('"');
                                // 登记的专门图标（.ico，或者别的程序）：主程序自己可能没有像样的图标（豆包输入法的设置程序就是空白的）
                                string regIco = icon.EndsWith(".ico", StringComparison.OrdinalIgnoreCase) && File.Exists(icon) ? icon : "";
                                string loc = Environment.ExpandEnvironmentVariables((k.GetValue("InstallLocation") as string ?? "").Trim().Trim('"'));
                                string exe = "";
                                if (icon.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) && File.Exists(icon)
                                    && !Regex.IsMatch(Path.GetFileName(icon), @"^(unins|uninstall|setup|install|update)", RegexOptions.IgnoreCase))
                                    exe = icon;
                                else if (loc.Length > 3 && Directory.Exists(loc))
                                    exe = MainExeIn(loc, name);
                                if (exe.Length == 0) continue;
                                string iconFrom = regIco.Length == 0 && icon.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) && File.Exists(icon) && !string.Equals(icon, exe, StringComparison.OrdinalIgnoreCase) ? icon : "";
                                results.Add(AppItem(name, exe, exe, "", "", "registry", regIco, iconFrom));
                            }
                        }
                        catch { }
                    }
                }
            }
        }
    }
}
