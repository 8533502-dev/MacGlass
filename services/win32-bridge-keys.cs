using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace MacGlassBridge
{
    // ================= Mac 键位：Alt 当 ⌘ 用（Windows 键盘上 Alt 正好在 Mac ⌘ 的位置） =================
    // win32-bridge.exe keys <父进程 pid>
    //   低级键盘钩子：Alt+C → Ctrl+C 这类改键；Alt+Q 退出应用、Alt+H 隐藏、Alt+M 最小化、⌃⌘Q 锁屏、⌃↑ 调度中心……
    //   别的软件已经注册成全局快捷键的 Alt 组合（比如微信 Alt+A 截图、MacGlass 自己的 Alt+Space）原样放过去。
    //   需要主进程处理的动作输出一行 {"event":"key","action":"..."}。
    partial class Program
    {
        static readonly bool _keysReg = AddCommandHandler(KeysCommand);

        static bool KeysCommand(string[] args)
        {
            if (args.Length == 0 || args[0] != "keys") return false;
            RunMacKeys(args.Length > 1 ? int.Parse(args[1]) : 0);
            return true;
        }

        [DllImport("user32.dll", SetLastError = true)]
        private static extern bool RegisterHotKey(IntPtr hWnd, int id, uint fsModifiers, uint vk);
        [DllImport("user32.dll", SetLastError = true)]
        private static extern bool UnregisterHotKey(IntPtr hWnd, int id);
        [DllImport("user32.dll")]
        private static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);

        const int KM_NONE = 0, KM_SHIFT = 1, KM_CTRL = 2;

        class KeyAction
        {
            public string Kind;      // remap / event / quit / hide / minimize / lock / fullscreen / combo
            public byte Vk;          // remap 目标键
            public bool Ctrl = true; // remap 时带 Ctrl
            public bool Shift;       // remap 时带 Shift
            public byte[] Combo;     // combo：依次按下再倒序松开
            public string Event;
            public bool Once;        // 按住不重复
            public bool Ext;         // 扩展键（方向键、Home/End、Delete）
        }

        static readonly Dictionary<int, KeyAction> keyMap = new Dictionary<int, KeyAction>();
        static readonly Dictionary<int, bool> keyFreeCache = new Dictionary<int, bool>();
        static DateTime keyFreeCheckedAt = DateTime.MinValue;

        static int KeyId(int mods, int vk) { return (mods << 16) | vk; }

        static void MapRemap(int mods, int vk, byte target, bool ctrl, bool shift)
        {
            keyMap[KeyId(mods, vk)] = new KeyAction { Kind = "remap", Vk = target, Ctrl = ctrl, Shift = shift };
        }

        static void BuildKeyMap()
        {
            // Alt+字母 → Ctrl+字母（G、H、M、Q 另有用处）
            foreach (char c in "ABCDEFIJKLNOPRSTUVWXYZ")
            {
                MapRemap(KM_NONE, c, (byte)c, true, false);
                MapRemap(KM_SHIFT, c, (byte)c, true, true); // ⇧⌘T 重新打开标签页、⇧⌘N 新建文件夹/无痕窗口……
            }
            MapRemap(KM_SHIFT, 'Z', (byte)'Y', true, false); // ⇧⌘Z 重做
            for (char d = '0'; d <= '9'; d++) MapRemap(KM_NONE, d, (byte)d, true, false); // ⌘1…9 切标签、⌘0 实际大小
            MapRemap(KM_NONE, 0xBB, 0xBB, true, false); // ⌘= 放大
            MapRemap(KM_NONE, 0xBD, 0xBD, true, false); // ⌘- 缩小
            MapRemap(KM_SHIFT, 0xBB, 0xBB, true, false);
            MapRemap(KM_NONE, 0xBC, 0xBC, true, false); // ⌘, 偏好设置（VS Code 等）
            MapRemap(KM_NONE, 0xBF, 0xBF, true, false); // ⌘/ 注释
            MapRemap(KM_NONE, 0x0D, 0x0D, true, false); // ⌘↩（发送、运行）
            keyMap[KeyId(KM_NONE, 0xDB)] = new KeyAction { Kind = "remap", Vk = 0xA6, Ctrl = false }; // ⌘[ 后退
            keyMap[KeyId(KM_NONE, 0xDD)] = new KeyAction { Kind = "remap", Vk = 0xA7, Ctrl = false }; // ⌘] 前进
            keyMap[KeyId(KM_NONE, 0x26)] = new KeyAction { Kind = "remap", Vk = 0x24, Ctrl = true, Ext = true }; // ⌘↑ 到开头
            keyMap[KeyId(KM_NONE, 0x28)] = new KeyAction { Kind = "remap", Vk = 0x23, Ctrl = true, Ext = true }; // ⌘↓ 到结尾
            keyMap[KeyId(KM_NONE, 0x08)] = new KeyAction { Kind = "backspace" }; // ⌘⌫：访达里删除文件，文字里删到行首

            keyMap[KeyId(KM_NONE, 'Q')] = new KeyAction { Kind = "quit", Once = true };
            keyMap[KeyId(KM_NONE, 'H')] = new KeyAction { Kind = "hide", Once = true };
            keyMap[KeyId(KM_NONE, 'M')] = new KeyAction { Kind = "minimize", Once = true };
            keyMap[KeyId(KM_CTRL, 'Q')] = new KeyAction { Kind = "lock", Once = true };
            keyMap[KeyId(KM_SHIFT, 'Q')] = new KeyAction { Kind = "event", Event = "logout", Once = true };
            keyMap[KeyId(KM_CTRL, 'F')] = new KeyAction { Kind = "remap", Vk = 0x7A, Ctrl = false, Once = true }; // ⌃⌘F 全屏 → F11
            keyMap[KeyId(KM_CTRL, 0x20)] = new KeyAction { Kind = "combo", Combo = new byte[] { 0x5B, 0xBE }, Once = true }; // ⌃⌘空格 表情 → Win+.
            keyMap[KeyId(KM_SHIFT, '3')] = new KeyAction { Kind = "combo", Combo = new byte[] { 0x5B, 0x2C }, Once = true }; // ⇧⌘3 全屏截图 → Win+PrtSc
            keyMap[KeyId(KM_SHIFT, '4')] = new KeyAction { Kind = "combo", Combo = new byte[] { 0x5B, 0xA0, (byte)'S' }, Once = true }; // ⇧⌘4 → Win+Shift+S
            keyMap[KeyId(KM_SHIFT, '5')] = new KeyAction { Kind = "combo", Combo = new byte[] { 0x5B, 0xA0, (byte)'S' }, Once = true };
        }

        // 远程桌面、虚拟机里按键要原样传过去
        static readonly HashSet<string> keyPassthroughApps = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "mstsc", "vmware", "vmware-vmx", "vmconnect", "VirtualBoxVM", "parsecd", "ToDesk", "SunloginClient",
            "AnyDesk", "rustdesk", "msrdc", "Moonlight"
        };
        // 终端里 Ctrl+C 是中断，⌘C/⌘V 改成 Ctrl+Shift+C/V
        static readonly HashSet<string> keyTerminalApps = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "WindowsTerminal", "OpenConsole", "conhost", "mintty", "alacritty", "wezterm-gui", "Hyper", "Tabby", "WarpTerminal"
        };

        static IntPtr keysHook = IntPtr.Zero;
        static LowLevelKeyboardProc keysProc;
        static bool kAlt, kCtrl, kShift, kWin;
        static byte kAltVk = 0xA4;
        static bool kAltSuppressed;                 // 我们已经替应用「松开」了 Alt（物理上还按着）
        static readonly HashSet<int> kSwallowed = new HashSet<int>();
        static readonly BlockingCollection<Action> keyWork = new BlockingCollection<Action>();
        static int keysParentPid;

        static void RunMacKeys(int parentPid)
        {
            keysParentPid = parentPid;
            BuildKeyMap();
            new Thread(() =>
            {
                foreach (var a in keyWork.GetConsumingEnumerable())
                {
                    try { a(); } catch { }
                }
            }) { IsBackground = true }.Start();

            if (parentPid > 0)
            {
                new Thread(() =>
                {
                    try { Process.GetProcessById(parentPid).WaitForExit(); } catch { }
                    Environment.Exit(0);
                }) { IsBackground = true }.Start();
            }
            new Thread(() =>
            {
                try { while (Console.In.ReadLine() != null) { } } catch { }
                Environment.Exit(0);
            }) { IsBackground = true }.Start();

            RefreshKeyFree();
            keysProc = KeysHookProc;
            using (var curProc = Process.GetCurrentProcess())
            using (var curMod = curProc.MainModule)
            {
                keysHook = SetWindowsHookEx(WH_KEYBOARD_LL, keysProc, GetModuleHandle(curMod.ModuleName), 0);
            }
            KeysEmit("{\"ok\":" + (keysHook != IntPtr.Zero ? "true" : "false") + "}");
            // 每 20 秒重新看一次哪些 Alt 组合被别的软件占了（微信、QQ 启动后才注册）
            var t = new System.Windows.Forms.Timer { Interval = 20000 };
            t.Tick += (s, e) => RefreshKeyFree();
            t.Start();
            Application.Run();
        }

        static void KeysEmit(string line)
        {
            lock (Console.Out)
            {
                Console.WriteLine(line);
                Console.Out.Flush();
            }
        }

        static void RefreshKeyFree()
        {
            int id = 0x4D47;
            foreach (var k in keyMap.Keys)
            {
                int mods = k >> 16;
                int vk = k & 0xFFFF;
                uint m = 0x0001 /* MOD_ALT */ | 0x4000 /* MOD_NOREPEAT */;
                if ((mods & KM_SHIFT) != 0) m |= 0x0004;
                if ((mods & KM_CTRL) != 0) m |= 0x0002;
                bool free = RegisterHotKey(IntPtr.Zero, id, m, (uint)vk);
                if (free) UnregisterHotKey(IntPtr.Zero, id);
                lock (keyFreeCache) keyFreeCache[k] = free;
            }
            keyFreeCheckedAt = DateTime.Now;
        }

        static bool IsKeyFree(int k)
        {
            lock (keyFreeCache)
            {
                bool f;
                return !keyFreeCache.TryGetValue(k, out f) || f;
            }
        }

        static string ForegroundProcName(out IntPtr fg, out uint pid)
        {
            fg = GetForegroundWindow();
            pid = 0;
            if (fg == IntPtr.Zero) return "";
            GetWindowThreadProcessId(fg, out pid);
            try { return GetProcInfo(pid).Name ?? ""; } catch { return ""; }
        }

        static IntPtr KeysHookProc(int nCode, IntPtr wParam, IntPtr lParam)
        {
            if (nCode < 0) return CallNextHookEx(keysHook, nCode, wParam, lParam);
            try
            {
                int vk = Marshal.ReadInt32(lParam, 0);
                int flags = Marshal.ReadInt32(lParam, 8);
                if ((flags & 0x10) != 0) return CallNextHookEx(keysHook, nCode, wParam, lParam); // 注入的（包括我们自己的）
                int msg = wParam.ToInt32();
                bool down = msg == 0x100 || msg == 0x104;
                bool up = msg == 0x101 || msg == 0x105;

                // 修饰键状态
                if (vk == 0xA4 || vk == 0xA5 || vk == 0x12)
                {
                    if (down) { kAlt = true; kAltVk = (byte)(vk == 0xA5 ? 0xA5 : 0xA4); }
                    if (up)
                    {
                        kAlt = false;
                        if (kAltSuppressed)
                        {
                            kAltSuppressed = false;
                            return new IntPtr(1); // 已经替应用松开过了
                        }
                    }
                    return CallNextHookEx(keysHook, nCode, wParam, lParam);
                }
                if (vk == 0xA2 || vk == 0xA3 || vk == 0x11) { if (down) kCtrl = true; if (up) kCtrl = false; return CallNextHookEx(keysHook, nCode, wParam, lParam); }
                if (vk == 0xA0 || vk == 0xA1 || vk == 0x10) { if (down) kShift = true; if (up) kShift = false; return CallNextHookEx(keysHook, nCode, wParam, lParam); }
                if (vk == 0x5B || vk == 0x5C) { if (down) kWin = true; if (up) kWin = false; return CallNextHookEx(keysHook, nCode, wParam, lParam); }

                if (up)
                {
                    if (kSwallowed.Remove(vk)) return new IntPtr(1);
                    return CallNextHookEx(keysHook, nCode, wParam, lParam);
                }
                if (!down) return CallNextHookEx(keysHook, nCode, wParam, lParam);

                // ⌃↑ 调度中心、⌃↓ 应用窗口（不带 Alt）
                if (kCtrl && !kAlt && !kShift && !kWin && (vk == 0x26 || vk == 0x28))
                {
                    IntPtr fg0; uint pid0;
                    if (keyPassthroughApps.Contains(ForegroundProcName(out fg0, out pid0))) return CallNextHookEx(keysHook, nCode, wParam, lParam);
                    if (!kSwallowed.Contains(vk))
                    {
                        string ev = vk == 0x26 ? "mission-control" : "app-expose";
                        keyWork.Add(() => KeysEmit("{\"event\":\"key\",\"action\":\"" + ev + "\"}"));
                    }
                    kSwallowed.Add(vk);
                    return new IntPtr(1);
                }

                if (!kAlt || kWin || (kCtrl && kAltVk == 0xA5)) return PassWithAlt(vk, nCode, wParam, lParam);

                int mods = (kShift ? KM_SHIFT : 0) | (kCtrl ? KM_CTRL : 0);
                int key = KeyId(mods, vk);
                KeyAction act;
                if (!keyMap.TryGetValue(key, out act) || !IsKeyFree(key)) return PassWithAlt(vk, nCode, wParam, lParam);

                IntPtr fg; uint pid;
                string pname = ForegroundProcName(out fg, out pid);
                if (keyPassthroughApps.Contains(pname)) return PassWithAlt(vk, nCode, wParam, lParam);

                bool repeat = kSwallowed.Contains(vk);
                kSwallowed.Add(vk);
                if (act.Once && repeat) return new IntPtr(1);

                bool needAltUp = !kAltSuppressed;
                kAltSuppressed = true;
                byte altVk = kAltVk;
                bool shiftDown = kShift, ctrlDown = kCtrl;
                bool terminal = keyTerminalApps.Contains(pname);
                bool explorer = pname.Equals("explorer", StringComparison.OrdinalIgnoreCase);
                keyWork.Add(() =>
                {
                    if (needAltUp) ReleaseAltQuietly(altVk);
                    RunKeyAction(act, vk, fg, pid, shiftDown, ctrlDown, terminal, explorer);
                });
                return new IntPtr(1);
            }
            catch { }
            return CallNextHookEx(keysHook, nCode, wParam, lParam);
        }

        // 不是我们要改的键：如果之前替应用松开了 Alt，先把 Alt 按回去，再放这个键（顺序要对，所以也交给工作线程）
        static IntPtr PassWithAlt(int vk, int nCode, IntPtr wParam, IntPtr lParam)
        {
            if (!kAltSuppressed || !kAlt) return CallNextHookEx(keysHook, nCode, wParam, lParam);
            kAltSuppressed = false;
            byte altVk = kAltVk;
            byte v = (byte)vk;
            keyWork.Add(() =>
            {
                keybd_event(altVk, 0, 0, UIntPtr.Zero);
                keybd_event(v, 0, IsExtendedVk(v) ? 1u : 0u, UIntPtr.Zero);
            });
            return new IntPtr(1);
        }

        static bool IsExtendedVk(byte vk)
        {
            return (vk >= 0x21 && vk <= 0x28) || vk == 0x2D || vk == 0x2E || vk == 0x5B || vk == 0x5C || vk == 0x6F || vk == 0x90;
        }

        // 松开 Alt 前先按一个没用的键（0xE8），不然松 Alt 会激活应用的菜单栏
        static void ReleaseAltQuietly(byte altVk)
        {
            keybd_event(0xE8, 0, 0, UIntPtr.Zero);
            keybd_event(0xE8, 0, 2, UIntPtr.Zero);
            keybd_event(altVk, 0, 2, UIntPtr.Zero);
        }

        static void Tap(byte vk, bool ctrl, bool shift, bool ext)
        {
            uint e = ext ? 1u : 0u;
            if (ctrl) keybd_event(0xA2, 0, 0, UIntPtr.Zero);
            if (shift) keybd_event(0xA0, 0, 0, UIntPtr.Zero);
            keybd_event(vk, 0, e, UIntPtr.Zero);
            keybd_event(vk, 0, e | 2, UIntPtr.Zero);
            if (shift) keybd_event(0xA0, 0, 2, UIntPtr.Zero);
            if (ctrl) keybd_event(0xA2, 0, 2, UIntPtr.Zero);
        }

        static void RunKeyAction(KeyAction act, int srcVk, IntPtr fg, uint pid, bool shiftDown, bool ctrlDown, bool terminal, bool explorer)
        {
            // 物理上还按着的 Shift/Ctrl：目标组合不要它们就先临时松开
            bool tmpShiftUp = false, tmpCtrlUp = false;
            Action releaseMods = () =>
            {
                if (shiftDown) { keybd_event(0xA0, 0, 2, UIntPtr.Zero); tmpShiftUp = true; }
                if (ctrlDown) { keybd_event(0xA2, 0, 2, UIntPtr.Zero); tmpCtrlUp = true; }
            };
            Action restoreMods = () =>
            {
                if (tmpShiftUp) keybd_event(0xA0, 0, 0, UIntPtr.Zero);
                if (tmpCtrlUp) keybd_event(0xA2, 0, 0, UIntPtr.Zero);
            };
            bool own = keysParentPid > 0 && pid == (uint)keysParentPid;
            switch (act.Kind)
            {
                case "remap":
                    {
                        bool shift = act.Shift;
                        if (terminal && (srcVk == 'C' || srcVk == 'V') && !shiftDown) shift = true;
                        releaseMods();
                        Tap(act.Vk, act.Ctrl, shift, act.Ext);
                        restoreMods();
                        break;
                    }
                case "backspace":
                    releaseMods();
                    if (explorer) Tap(0x2E, false, false, true); // 访达 ⌘⌫ = 移到废纸篓
                    else { Tap(0x24, false, true, true); Tap(0x08, false, false, false); }
                    restoreMods();
                    break;
                case "combo":
                    releaseMods();
                    foreach (var k in act.Combo) keybd_event(k, 0, IsExtendedVk(k) ? 1u : 0u, UIntPtr.Zero);
                    for (int i = act.Combo.Length - 1; i >= 0; i--) keybd_event(act.Combo[i], 0, (IsExtendedVk(act.Combo[i]) ? 1u : 0u) | 2, UIntPtr.Zero);
                    restoreMods();
                    break;
                case "event":
                    KeysEmit("{\"event\":\"key\",\"action\":\"" + act.Event + "\"}");
                    break;
                case "lock":
                    LockWorkStation();
                    break;
                case "minimize":
                    if (!own && fg != IntPtr.Zero && !IsShellWindow(fg)) ShowWindow(GetAncestor(fg, 2 /* GA_ROOT */), 6 /* SW_MINIMIZE */);
                    break;
                case "hide":
                    if (!own && pid > 0 && !IsShellWindow(fg)) foreach (var w in VisibleTopWindowsOf(pid)) ShowWindow(w, w == GetAncestor(fg, 2) ? 6 : 7 /* SW_SHOWMINNOACTIVE */);
                    break;
                case "quit":
                    // 访达（资源管理器）不能退出，和 Mac 一样
                    if (!own && pid > 0 && !IsShellWindow(fg) && !explorer)
                        foreach (var w in VisibleTopWindowsOf(pid)) PostMessage(w, WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
                    break;
            }
        }

        static bool IsShellWindow(IntPtr hWnd)
        {
            string cls = GetWindowClassName(hWnd);
            return cls == "Progman" || cls == "WorkerW" || cls == "Shell_TrayWnd" || cls == "Shell_SecondaryTrayWnd";
        }

        static List<IntPtr> VisibleTopWindowsOf(uint pid)
        {
            var list = new List<IntPtr>();
            EnumWindows((h, l) =>
            {
                uint p;
                GetWindowThreadProcessId(h, out p);
                if (p == pid && IsWindowVisible(h) && GetWindowTextLength(h) > 0)
                {
                    int ex = GetWindowLong(h, GWL_EXSTYLE);
                    if ((ex & WS_EX_TOOLWINDOW) == 0) list.Add(h);
                }
                return true;
            }, IntPtr.Zero);
            return list;
        }
    }
}
