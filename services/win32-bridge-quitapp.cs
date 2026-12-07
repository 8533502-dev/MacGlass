using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace MacGlassBridge
{
    // 「退出」像 macOS 一样真的退出：抖音、微信、QQ 这类软件点关闭只是缩到托盘，进程还在。
    //   quit-app-full <pid> [MacGlass 的 pid] [force]
    // 1. 找出同一个软件的所有进程（同一个程序文件，或同一个安装目录下的：抖音有主程序、托盘、守护十几个进程）
    // 2. 给它们没有主人的顶层窗口发 WM_CLOSE，等最多 2.5 秒
    // 3. 看关完之后还剩什么：
    //    - 冒出了新窗口（「是否保存」这类提示），或者最小化的窗口被它自己还原出来了：停下交给用户，绝不强关（waiting）
    //    - 没有看得见的窗口了（缩到托盘 / 后台）：结束这些进程
    //    - 只剩原来那几个窗口、软件根本不理关闭（抖音最小化时就这样）：再正式请求一次（系统菜单的「关闭」）；
    //      还不理、窗口又都是最小化着的（用户没在用）→ 结束；开在眼前的 → stubborn，让用户确认「强制退出」
    //    force：用户已经确认强制退出，请求一次关闭后直接结束
    // -> { ok, group, closed, killed, waiting, stubborn }
    partial class Program
    {
        static readonly bool _quitAppReg = AddCommandHandler(QuitAppFullCommand);

        delegate bool QaEnumProc(IntPtr h, IntPtr l);
        [DllImport("user32.dll", EntryPoint = "EnumWindows")] static extern bool QaEnum(QaEnumProc cb, IntPtr l);
        [DllImport("user32.dll", EntryPoint = "GetWindowThreadProcessId")] static extern uint QaPid(IntPtr h, out uint pid);
        [DllImport("user32.dll", EntryPoint = "IsWindowVisible")] static extern bool QaVisible(IntPtr h);
        [DllImport("user32.dll", EntryPoint = "IsIconic")] static extern bool QaIconic(IntPtr h);
        [DllImport("user32.dll", EntryPoint = "GetWindow")] static extern IntPtr QaGetWindow(IntPtr h, uint cmd);
        [DllImport("user32.dll", EntryPoint = "GetWindowRect")] static extern bool QaRect(IntPtr h, out QaR r);
        [DllImport("user32.dll", EntryPoint = "GetWindowLongW")] static extern int QaLong(IntPtr h, int i);
        [DllImport("user32.dll", EntryPoint = "GetClassNameW", CharSet = CharSet.Unicode)] static extern int QaClass(IntPtr h, StringBuilder s, int n);
        [DllImport("user32.dll", EntryPoint = "PostMessageW")] static extern bool QaPost(IntPtr h, uint m, IntPtr w, IntPtr l);
        [DllImport("dwmapi.dll", EntryPoint = "DwmGetWindowAttribute")] static extern int QaDwm(IntPtr h, int a, out int v, int size);
        [DllImport("kernel32.dll", EntryPoint = "OpenProcess")] static extern IntPtr QaOpen(uint access, bool inherit, uint pid);
        [DllImport("kernel32.dll", EntryPoint = "CloseHandle")] static extern bool QaClose(IntPtr h);
        [DllImport("kernel32.dll", EntryPoint = "QueryFullProcessImageNameW", CharSet = CharSet.Unicode)] static extern bool QaImage(IntPtr h, int flags, StringBuilder s, ref int n);
        [DllImport("kernel32.dll", EntryPoint = "TerminateProcess")] static extern bool QaTerminate(IntPtr h, uint code);
        struct QaR { public int L, T, R, B; }

        static string QaPath(uint pid)
        {
            IntPtr h = QaOpen(0x1000 /* QUERY_LIMITED_INFORMATION */, false, pid);
            if (h == IntPtr.Zero) return "";
            try
            {
                var sb = new StringBuilder(1024);
                int n = sb.Capacity;
                return QaImage(h, 0, sb, ref n) ? sb.ToString() : "";
            }
            finally { QaClose(h); }
        }

        // 软件的安装目录：从程序所在目录往上走过「版本号 / bin / tray / app」这类子目录（抖音的托盘在 douyin\8.8.0\tray\ 里）。
        // 目录太浅或是公共目录（Windows、Program Files、AppData 根）时不按目录算，只认同一个程序文件
        static string QaAppRoot(string exe)
        {
            try
            {
                string dir = Path.GetDirectoryName(exe);
                for (int i = 0; i < 3 && dir != null; i++)
                {
                    string name = Path.GetFileName(dir).ToLowerInvariant();
                    bool sub = System.Text.RegularExpressions.Regex.IsMatch(name, @"^(v?\d+(\.\d+)+|bin|bin64|x64|x86|tray|app|app-[\d.]+|current|resources)$");
                    if (!sub) break;
                    dir = Path.GetDirectoryName(dir);
                }
                if (dir == null) return "";
                string full = Path.GetFullPath(dir).TrimEnd('\\') + "\\";
                var shared = new List<string>
                {
                    Environment.GetFolderPath(Environment.SpecialFolder.Windows),
                    Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
                    Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),
                    Environment.GetFolderPath(Environment.SpecialFolder.CommonProgramFiles),
                    Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData),
                    Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
                    Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs"),
                    Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Microsoft"),
                };
                foreach (var sdir in shared)
                {
                    if (string.IsNullOrEmpty(sdir)) continue;
                    string s = sdir.TrimEnd('\\') + "\\";
                    if (string.Equals(full, s, StringComparison.OrdinalIgnoreCase)) return "";
                    if (s.StartsWith(full, StringComparison.OrdinalIgnoreCase)) return ""; // 公共目录的上级（比如盘符根）
                }
                if (full.StartsWith(Environment.GetFolderPath(Environment.SpecialFolder.Windows).TrimEnd('\\') + "\\", StringComparison.OrdinalIgnoreCase)) return "";
                if (full.Split(new[] { '\\' }, StringSplitOptions.RemoveEmptyEntries).Length < 2) return "";
                return full;
            }
            catch { return ""; }
        }

        static bool QaUserVisible(IntPtr h)
        {
            if (!QaVisible(h)) return false;
            int cloaked;
            if (QaDwm(h, 14, out cloaked, 4) == 0 && cloaked != 0) return false;
            if (QaIconic(h)) return (QaLong(h, -20) & 0x80) == 0; // 最小化到 Dock 的窗口也算用户的窗口（里面可能有没保存的东西）
            QaR r;
            if (!QaRect(h, out r)) return false;
            if (r.R - r.L < 120 || r.B - r.T < 60) return false;
            if (r.L <= -20000 || r.T <= -20000) return false;
            if ((QaLong(h, -20) & 0x20) != 0) return false; // 点不透的阴影
            return true;
        }

        // 同一个目录下的进程是不是同一个软件：目录可能放了好几个软件（用户把所有软件装在 D:\应用\ 下面，
        // 以前按目录一刀切，退出一个软件把这个目录里 95 个进程全结束了）。
        // 在软件自己的程序目录里的：算；在上层目录里的：要和主程序是同一家公司、同一个产品（抖音的托盘、守护进程都是），才算
        static readonly Dictionary<string, string[]> qaVerCache = new Dictionary<string, string[]>(StringComparer.OrdinalIgnoreCase);
        static string[] QaVer(string path)
        {
            string[] v;
            if (qaVerCache.TryGetValue(path, out v)) return v;
            try
            {
                var fi = System.Diagnostics.FileVersionInfo.GetVersionInfo(path);
                v = new[] { (fi.CompanyName ?? "").Trim(), (fi.ProductName ?? "").Trim() };
            }
            catch { v = new[] { "", "" }; }
            if (qaVerCache.Count > 500) qaVerCache.Clear();
            qaVerCache[path] = v;
            return v;
        }
        static bool QaSameApp(string exe, string exeDir, string path)
        {
            // 程序自己在 bin / 版本号这类子目录里（安装目录是往上找到的）：这个子目录只属于它
            if (exeDir.Length > 3 && path.StartsWith(exeDir, StringComparison.OrdinalIgnoreCase)) return true;
            var a = QaVer(exe);
            var b = QaVer(path);
            if (a[0].Length == 0 || !string.Equals(a[0], b[0], StringComparison.OrdinalIgnoreCase)) return false;
            if (a[1].Length > 0 && b[1].Length > 0 && !string.Equals(a[1], b[1], StringComparison.OrdinalIgnoreCase)) return false;
            return true;
        }

        static bool QuitAppFullCommand(string[] args)
        {
            if (args.Length < 1 || args[0] != "quit-app-full") return false;
            var res = new Dictionary<string, object>();
            try
            {
                uint pid = (uint)SafeInt(args.Length > 1 ? args[1] : "", 0);
                uint self = (uint)SafeInt(args.Length > 2 ? args[2] : "", 0);
                string exe = pid != 0 ? QaPath(pid) : "";
                if (pid == 0 || exe.Length == 0) res["error"] = "no process";
                else
                {
                    string name = Path.GetFileName(exe).ToLowerInvariant();
                    if (name == "explorer.exe" || name == "macglass shell.exe" || name == "win32-bridge.exe" || name == "dwm.exe" || name == "csrss.exe" || name == "winlogon.exe" ||
                        name == "applicationframehost.exe" /* 所有商店应用的外框：结束它会把计算器、设置…一起关掉 */ || name == "shellexperiencehost.exe" || name == "startmenuexperiencehost.exe")
                        res["error"] = "protected";
                    else QuitGroup(pid, self, exe, res, args.Length > 3 && args[3] == "force");
                }
            }
            catch (Exception ex) { res["error"] = ex.Message; }
            res["ok"] = !res.ContainsKey("error");
            Console.WriteLine(Json.Serialize(res));
            return true;
        }

        static void QuitGroup(uint pid, uint self, string exe, Dictionary<string, object> res, bool force)
        {
            string root = QaAppRoot(exe);
            string exeDir = (Path.GetDirectoryName(exe) ?? "").TrimEnd('\\') + "\\";
            if (string.Equals(exeDir, root, StringComparison.OrdinalIgnoreCase)) exeDir = ""; // 程序就在安装目录里：这个目录可能还放着别的软件，只按公司 / 产品认
            uint me = (uint)System.Diagnostics.Process.GetCurrentProcess().Id;
            string selfExe = self != 0 ? QaPath(self) : ""; // MacGlass 主进程的 exe（开发时是 electron.exe）：它的子进程同一个 exe
            var group = new HashSet<uint> { pid };
            foreach (var p in System.Diagnostics.Process.GetProcesses())
            {
                try
                {
                    uint id = (uint)p.Id;
                    if (id == 0 || id == 4 || id == me || id == self) continue;
                    string path = QaPath(id);
                    if (path.Length == 0) continue;
                    // MacGlass 自己（界面、GPU 子进程和主进程是同一个 exe）、系统外壳：不管目录怎么算，都不能算进别的软件里
                    if (selfExe.Length > 0 && string.Equals(path, selfExe, StringComparison.OrdinalIgnoreCase)) continue;
                    string pn = Path.GetFileName(path).ToLowerInvariant();
                    if (pn == "macglass shell.exe" || pn == "win32-bridge.exe" || pn == "explorer.exe" || pn == "dwm.exe" || pn == "csrss.exe" || pn == "winlogon.exe" ||
                        pn == "applicationframehost.exe" || pn == "shellexperiencehost.exe" || pn == "startmenuexperiencehost.exe" || pn == "svchost.exe" || pn == "services.exe") continue;
                    if (string.Equals(path, exe, StringComparison.OrdinalIgnoreCase) || (root.Length > 0 && path.StartsWith(root, StringComparison.OrdinalIgnoreCase) && QaSameApp(exe, exeDir, path)))
                        group.Add(id);
                }
                catch { }
                finally { p.Dispose(); }
            }
            res["group"] = group.Count;
            res["root"] = root;

            // 关之前用户看得见的窗口（和它们是不是最小化着）
            var before = new Dictionary<IntPtr, bool>();
            QaEnum((h, l) => { uint p; QaPid(h, out p); if (group.Contains(p) && QaUserVisible(h)) before[h] = QaIconic(h); return true; }, IntPtr.Zero);

            // 1. 请它们自己关：没有主人的、看得见的顶层窗口发 WM_CLOSE
            int closed = 0;
            QaEnum((h, l) =>
            {
                uint p;
                QaPid(h, out p);
                if (!group.Contains(p)) return true;
                if (QaGetWindow(h, 4) != IntPtr.Zero) return true;
                var cn = new StringBuilder(64);
                QaClass(h, cn, 64);
                string c = cn.ToString();
                if (c == "#32768" || c == "IME" || c == "MSCTFIME UI" || c.StartsWith("tooltips")) return true;
                if (!QaUserVisible(h)) return true;
                if (QaPost(h, 0x0010, IntPtr.Zero, IntPtr.Zero)) closed++;
                return true;
            }, IntPtr.Zero);
            res["closed"] = closed;

            // 2. 等它们退出 / 缩到托盘
            var st = QaWait(group, before, force ? 1200 : 2500);
            if (st.Alive == 0) { res["killed"] = 0; return; }
            if (!force && st.Attention > 0)
            {
                // 冒出了新窗口 / 自己把窗口还原出来了（可能在问要不要保存）：交给用户
                res["waiting"] = st.Attention;
                res["killed"] = 0;
                return;
            }
            if (!force && st.Visible > 0)
            {
                // 只剩原来的窗口：软件没理关闭。再用系统菜单的「关闭」正式请求一次
                foreach (var h in st.Remaining) QaPost(h, 0x0112 /* WM_SYSCOMMAND */, new IntPtr(0xF060 /* SC_CLOSE */), IntPtr.Zero);
                st = QaWait(group, before, 1500);
                if (st.Alive == 0) { res["killed"] = 0; return; }
                if (st.Attention > 0) { res["waiting"] = st.Attention; res["killed"] = 0; return; }
                if (st.Visible > 0)
                {
                    bool allMin = true;
                    foreach (var h in st.Remaining) if (!QaIconic(h)) allMin = false;
                    if (!allMin)
                    {
                        // 窗口开在用户眼前、软件又不理关闭：让用户决定要不要强制退出
                        res["stubborn"] = st.Visible;
                        res["killed"] = 0;
                        return;
                    }
                }
            }
            // 3. 没有看得见的窗口了 / 只剩没人用的最小化窗口 / 用户确认强制退出：结束
            int killed = 0;
            int denied = 0;
            foreach (var p in group)
            {
                IntPtr hp = QaOpen(0x0001 /* TERMINATE */, false, p);
                if (hp == IntPtr.Zero)
                {
                    if (Marshal.GetLastWin32Error() == 5 /* ERROR_ACCESS_DENIED */) denied++;
                    continue;
                }
                if (QaTerminate(hp, 0)) killed++;
                QaClose(hp);
            }
            res["killed"] = killed;
            if (killed == 0 && denied > 0) res["error"] = "access denied";
        }

        class QaState { public int Alive, Visible, Attention; public List<IntPtr> Remaining = new List<IntPtr>(); }

        // 等到进程都退出、或者没有看得见的窗口、或者冒出要用户处理的窗口。Attention = 新冒出来的窗口 + 被还原出来的最小化窗口
        static QaState QaWait(HashSet<uint> group, Dictionary<IntPtr, bool> before, int maxMs)
        {
            var sw = System.Diagnostics.Stopwatch.StartNew();
            var st = new QaState();
            while (true)
            {
                Thread.Sleep(150);
                st = new QaState();
                foreach (var p in group) { IntPtr hp = QaOpen(0x100000 /* SYNCHRONIZE */, false, p); if (hp != IntPtr.Zero) { if (WaitForSingleObjectQa(hp, 0) != 0) st.Alive++; QaClose(hp); } }
                var s2 = st;
                QaEnum((h, l) =>
                {
                    uint p; QaPid(h, out p);
                    if (!group.Contains(p) || !QaUserVisible(h)) return true;
                    bool wasMin;
                    if (!before.TryGetValue(h, out wasMin))
                    {
                        // 新窗口：工具窗口 / 不抢焦点的（「已缩到托盘」这类提示气泡）不算
                        int ex = QaLong(h, -20);
                        if ((ex & 0x80) != 0 || (ex & 0x08000000) != 0) return true;
                        s2.Visible++;
                        // 对话框（有主人、标准对话框、尺寸不大）= 在问用户（「是否保存」）；大的主窗口（关掉小窗后应用把主界面打开了）照样请它关
                        var cn = new StringBuilder(64);
                        QaClass(h, cn, 64);
                        QaR r; QaRect(h, out r);
                        bool dialog = QaGetWindow(h, 4) != IntPtr.Zero || cn.ToString() == "#32770" || ((r.R - r.L) < 1000 && (r.B - r.T) < 800);
                        if (dialog) s2.Attention++; else s2.Remaining.Add(h);
                        return true;
                    }
                    s2.Visible++;
                    if (wasMin && !QaIconic(h)) s2.Attention++;                       // 自己还原出来了
                    else s2.Remaining.Add(h);
                    return true;
                }, IntPtr.Zero);
                if (st.Alive == 0) break;
                // 关窗口之后至少等 600ms 再判断（软件弹「是否保存」需要一点时间）
                if (sw.ElapsedMilliseconds > 600 && (st.Visible == 0 || st.Attention > 0)) break;
                if (sw.ElapsedMilliseconds >= maxMs) break;
            }
            return st;
        }

        [DllImport("kernel32.dll", EntryPoint = "WaitForSingleObject")] static extern uint WaitForSingleObjectQa(IntPtr h, uint ms);
    }
}
