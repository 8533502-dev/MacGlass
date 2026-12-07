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
        // 我们自己模拟的按键都带这个标记（dwExtraInfo），键盘钩子靠它认出来、不再处理一遍
        internal static readonly UIntPtr MG_KEY_MARK = new UIntPtr(0x4D474B59); // 'MGKY'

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
        static bool kWinTap; // 按下 Win 之后还没按过别的键：松开时算「单按 Win」
        static byte kAltVk = 0xA4;
        static bool kAltSuppressed;                 // 我们已经替应用「松开」了 Alt（物理上还按着）
        static readonly HashSet<int> kSwallowed = new HashSet<int>();
        static readonly BlockingCollection<Action> keyWork = new BlockingCollection<Action>();
        static int keysParentPid;
        // ⌘Tab（Alt+Tab）用 MacGlass 的切换器，不用 Windows 自带的。
        // 兜底：发出去 0.6 秒 MacGlass 没回 sw-ack（卡住了），这一次就补发真正的 Alt+Tab 给 Windows，不会切不了窗口
        static bool swActive;          // 切换器这一轮还开着（Alt 还按着）
        static bool swFellBack;        // 这一轮已经交给 Windows 了
        static volatile bool swAcked;
        static int swSession;
        static volatile int kLastEventTick = Environment.TickCount;
        [DllImport("user32.dll", EntryPoint = "GetAsyncKeyState")] static extern short KsAsync(int vk);

        // 自检：漏掉了「松开」（按着 Alt 时切到 UAC / 锁屏 / 远程断开，钩子收不到松开）会让我们以为 Alt 一直按着，
        // 之后打的字全被当成快捷键。5 秒没有任何按键、系统也说这个键没按着，就把记的状态清掉（切换器也收起）
        static void KeysSelfCheck()
        {
            int idle = unchecked(Environment.TickCount - kLastEventTick);
            if (idle < 5000) return;
            // 我们替应用「松开」了 Alt 时，系统看到的 Alt 就是松开的（手其实还按着，比如在看 ⌘Tab 切换器）：这种情况等 30 秒再判
            if ((kAltSuppressed || swActive) && idle < 30000) return;
            var fixedKeys = new List<string>();
            bool altDown = (KsAsync(0x12) & 0x8000) != 0, ctrlDown = (KsAsync(0x11) & 0x8000) != 0;
            bool shiftDown = (KsAsync(0x10) & 0x8000) != 0, winDown = ((KsAsync(0x5B) | KsAsync(0x5C)) & 0x8000) != 0;
            if (kAlt && !altDown) { kAlt = false; kAltSuppressed = false; fixedKeys.Add("alt"); }
            if (kCtrl && !ctrlDown) { kCtrl = false; fixedKeys.Add("ctrl"); }
            if (kShift && !shiftDown) { kShift = false; fixedKeys.Add("shift"); }
            if (kWin && !winDown) { kWin = false; fixedKeys.Add("win"); }
            if (swActive && !kAlt)
            {
                swActive = false;
                if (!swFellBack) KeysEmit("{\"event\":\"key\",\"action\":\"switcher-cancel\"}");
                fixedKeys.Add("switcher");
            }
            if (kSwallowed.Count > 0) { kSwallowed.Clear(); fixedKeys.Add("swallowed"); }
            if (fixedKeys.Count > 0) KeysEmit("{\"event\":\"selfheal\",\"what\":\"keys:" + string.Join(",", fixedKeys) + "\"}");
        }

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
                try
                {
                    string ln;
                    while ((ln = Console.In.ReadLine()) != null)
                        if (ln.Trim() == "sw-ack") swAcked = true;
                }
                catch { }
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
            // 和钩子同一个线程（消息循环），改状态不会和钩子打架
            var tc = new System.Windows.Forms.Timer { Interval = 2000 };
            tc.Tick += (s, e) => { try { KeysSelfCheck(); } catch { } };
            tc.Start();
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

        static string kSelfName;
        static bool IsMacGlassProcName(string name)
        {
            if (string.IsNullOrEmpty(name)) return false;
            if (kSelfName == null) { try { kSelfName = keysParentPid > 0 ? (GetProcInfo((uint)keysParentPid).Name ?? "") : ""; } catch { kSelfName = ""; } }
            return (kSelfName.Length > 0 && string.Equals(name, kSelfName, StringComparison.OrdinalIgnoreCase)) || string.Equals(name, "MacGlass Shell", StringComparison.OrdinalIgnoreCase);
        }
        static string ForegroundProcName(out IntPtr fg, out uint pid)
        {
            fg = GetForegroundWindow();
            pid = 0;
            if (fg == IntPtr.Zero) return "";
            GetWindowThreadProcessId(fg, out pid);
            try { return GetProcInfo(pid).Name ?? ""; } catch { return ""; }
        }

        static bool IsGameFullscreenNow(IntPtr fg, string pname)
        {
            if (fg == IntPtr.Zero || IsMacGlassProcName(pname)) return false;
            try { return IsForegroundFullscreen(fg, keysParentPid); } catch { return false; }
        }

        static IntPtr KeysHookProc(int nCode, IntPtr wParam, IntPtr lParam)
        {
            if (nCode < 0) return CallNextHookEx(keysHook, nCode, wParam, lParam);
            try
            {
                kLastEventTick = Environment.TickCount;
                int vk = Marshal.ReadInt32(lParam, 0);
                int flags = Marshal.ReadInt32(lParam, 8);
                // 只放过我们自己补发的按键（带 MG_KEY_MARK / 空格预览的标记）。以前所有「注入的」按键都不管，
                // 远程控制（ToDesk、向日葵、RDP 之外的）发来的按键全是注入的，远程操作时 Mac 键位、⌃↑ 调度中心都不灵
                if ((flags & 0x10) != 0)
                {
                    long extra = Marshal.ReadIntPtr(lParam, 16).ToInt64();
                    if (extra == (long)MG_KEY_MARK.ToUInt64() || extra == QL_REINJECT_MARK) return CallNextHookEx(keysHook, nCode, wParam, lParam);
                }
                int msg = wParam.ToInt32();
                bool down = msg == 0x100 || msg == 0x104;
                bool up = msg == 0x101 || msg == 0x105;
                // 按着 Win 时按了别的键（Shift、Ctrl、Alt 也算）：松开 Win 就不是「单按 Win」。要放在修饰键处理前面——它们处理完就直接返回了
                if (down && vk != 0x5B && vk != 0x5C) kWinTap = false;

                // 修饰键状态
                if (vk == 0xA4 || vk == 0xA5 || vk == 0x12)
                {
                    if (down) { kAlt = true; kAltVk = (byte)(vk == 0xA5 ? 0xA5 : 0xA4); }
                    if (up)
                    {
                        kAlt = false;
                        if (swActive)
                        {
                            swActive = false;
                            if (!swFellBack) keyWork.Add(() => KeysEmit("{\"event\":\"key\",\"action\":\"switcher-commit\"}"));
                        }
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
                if (vk == 0x5B || vk == 0x5C)
                {
                    if (down) { if (!kWin) kWinTap = true; kWin = true; }
                    if (up)
                    {
                        kWin = false;
                        // 单按 Win（中间没按别的键）：打开 MacGlass 的开始菜单，不让 Windows 的开始菜单出来。
                        // 办法：吞掉这次松开，补一个没用的键再替它松开 Win——Windows 看到中间按过别的键，就不弹自己的菜单。
                        // 远程桌面、虚拟机在前台时原样给它们
                        bool tap = kWinTap && !kAlt && !kCtrl && !kShift;
                        kWinTap = false;
                        IntPtr fgW; uint pidW;
                        string fgNameW = ForegroundProcName(out fgW, out pidW);
                        if (tap && !keyPassthroughApps.Contains(fgNameW) && !IsGameFullscreenNow(fgW, fgNameW))
                        {
                            int wvk = vk;
                            keyWork.Add(() =>
                            {
                                keybd_event(0xE8, 0, 0, MG_KEY_MARK);
                                keybd_event(0xE8, 0, 2, MG_KEY_MARK);
                                keybd_event((byte)wvk, 0, 3, MG_KEY_MARK); // 3 = 扩展键 + 松开
                                KeysEmit("{\"event\":\"key\",\"action\":\"start-menu\"}");
                            });
                            return new IntPtr(1);
                        }
                    }
                    return CallNextHookEx(keysHook, nCode, wParam, lParam);
                }

                if (up)
                {
                    if (kSwallowed.Remove(vk)) return new IntPtr(1);
                    return CallNextHookEx(keysHook, nCode, wParam, lParam);
                }
                if (!down) return CallNextHookEx(keysHook, nCode, wParam, lParam);

                // 切换器开着时：Tab / Shift+Tab / ← → 选，Esc 取消，Enter 切换，Q 退出所选应用
                if (swActive && !swFellBack && kAlt)
                {
                    string sev = null;
                    if (vk == 0x09) sev = kShift ? "switcher-prev" : "switcher-next";
                    else if (vk == 0x27 || vk == 0xC0) sev = "switcher-next";
                    else if (vk == 0x25) sev = "switcher-prev";
                    else if (vk == 0x1B) { sev = "switcher-cancel"; swActive = false; }
                    else if (vk == 0x0D) { sev = "switcher-commit"; swActive = false; }
                    else if (vk == 'Q') sev = "switcher-quit";
                    if (sev != null)
                    {
                        string e2 = sev;
                        keyWork.Add(() => KeysEmit("{\"event\":\"key\",\"action\":\"" + e2 + "\"}"));
                        kSwallowed.Add(vk);
                        return new IntPtr(1);
                    }
                }
                if (swActive && swFellBack) return CallNextHookEx(keysHook, nCode, wParam, lParam); // 这一轮交给 Windows 了

                // Win+D：交给 MacGlass 的「显示桌面」（窗口一起缩进程序坞、再按一次一起回来）。Windows 自己处理的话窗口当场就没了，来不及截图播动画。
                // 远程桌面、虚拟机在前台时原样给它们
                if (vk == 'D' && kWin && !kAlt && !kCtrl && !kShift)
                {
                    // 按住不放时的自动重复：已经处理过这一下了，吞掉不再发（以前每个重复都切一次，按久了窗口一会儿收一会儿回来）
                    if (down && kSwallowed.Contains(vk)) return new IntPtr(1);
                    IntPtr fgD; uint pidD;
                    string fgNameD = ForegroundProcName(out fgD, out pidD);
                    if (!keyPassthroughApps.Contains(fgNameD) && !IsGameFullscreenNow(fgD, fgNameD))
                    {
                        kSwallowed.Add(vk);
                        keyWork.Add(() =>
                        {
                            // 补一个没有用的按键：不然松开 Win 时 Windows 以为只按了 Win，会弹出开始菜单
                            keybd_event(0xE8, 0, 0, MG_KEY_MARK);
                            keybd_event(0xE8, 0, 2, MG_KEY_MARK);
                            KeysEmit("{\"event\":\"key\",\"action\":\"show-desktop\"}");
                        });
                        return new IntPtr(1);
                    }
                }

                // ⌘Tab：打开 MacGlass 的切换器（远程桌面、虚拟机这类在前台时原样给它们）
                if (vk == 0x09 && kAlt && !kCtrl && !kWin)
                {
                    IntPtr fgT; uint pidT;
                    string fgNameT = ForegroundProcName(out fgT, out pidT);
                    if (keyPassthroughApps.Contains(fgNameT)) return CallNextHookEx(keysHook, nCode, wParam, lParam);
                    // 全屏的游戏 / 应用（独占全屏、无边框全屏、把鼠标锁在自己窗口里的）：交给 Windows 自带的切换，它会正常把游戏切到后台。
                    // 我们的切换器盖在全屏游戏上，游戏常把「松开 Alt」吃掉，切换器就卡在屏幕上（2026-12-04 凌晨日志：Steam 游戏里连着卡了 14 次）
                    // MacGlass 自己铺满屏的界面（启动台、调度中心）不算：子进程和主进程是同一个 exe
                    try { if (!IsMacGlassProcName(fgNameT) && IsForegroundFullscreen(fgT, keysParentPid)) return CallNextHookEx(keysHook, nCode, wParam, lParam); } catch { }
                    swActive = true;
                    swFellBack = false;
                    swAcked = false;
                    int sess = ++swSession;
                    bool needUp = !kAltSuppressed;
                    kAltSuppressed = true;
                    byte aVk = kAltVk;
                    bool back = kShift;
                    kSwallowed.Add(vk);
                    keyWork.Add(() =>
                    {
                        if (needUp) ReleaseAltQuietly(aVk);
                        KeysEmit("{\"event\":\"key\",\"action\":\"" + (back ? "switcher-prev" : "switcher-next") + "\"}");
                    });
                    new Thread(() =>
                    {
                        Thread.Sleep(600);
                        if (swAcked || sess != swSession) return;
                        keyWork.Add(() =>
                        {
                            if (swAcked || sess != swSession || !swActive || !kAlt) return;
                            // 二次确认物理 Alt 仍按下，避免用户在 600ms 临界点刚松手导致补发悬空 Alt DOWN 卡键
                            if ((GetAsyncKeyState(0x12) & 0x8000) == 0) return;
                            // MacGlass 没反应：把 Alt 按回去、补一个 Tab，让 Windows 自带的切换出来，松开 Alt 照常切
                            swFellBack = true;
                            kAltSuppressed = false;
                            keybd_event(aVk, 0, 0, MG_KEY_MARK);
                            if (back) keybd_event(0xA0, 0, 0, MG_KEY_MARK);
                            keybd_event(0x09, 0, 0, MG_KEY_MARK);
                            keybd_event(0x09, 0, 2, MG_KEY_MARK);
                            if (back) keybd_event(0xA0, 0, 2, MG_KEY_MARK);
                        });
                    }) { IsBackground = true }.Start();
                    return new IntPtr(1);
                }

                // ⌃↑ 调度中心、⌃↓ 应用窗口（不带 Alt）
                if (kCtrl && !kAlt && !kShift && !kWin && (vk == 0x26 || vk == 0x28))
                {
                    IntPtr fg0; uint pid0;
                    string fgName0 = ForegroundProcName(out fg0, out pid0);
                    if (keyPassthroughApps.Contains(fgName0) || IsGameFullscreenNow(fg0, fgName0)) return CallNextHookEx(keysHook, nCode, wParam, lParam);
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
                // 全屏游戏里（如英雄联盟 Alt+Q/W/E/R 自我施法）完全放行原生键位，绝不触发 Mac ⌘Q 退出 / ⌘W 关闭 / ⌘M 最小化
                if (keyPassthroughApps.Contains(pname) || IsGameFullscreenNow(fg, pname)) return PassWithAlt(vk, nCode, wParam, lParam);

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
                keybd_event(altVk, 0, 0, MG_KEY_MARK);
                keybd_event(v, 0, IsExtendedVk(v) ? 1u : 0u, MG_KEY_MARK);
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
            keybd_event(0xE8, 0, 0, MG_KEY_MARK);
            keybd_event(0xE8, 0, 2, MG_KEY_MARK);
            keybd_event(altVk, 0, 2, MG_KEY_MARK);
        }

        static void Tap(byte vk, bool ctrl, bool shift, bool ext)
        {
            uint e = ext ? 1u : 0u;
            if (ctrl) keybd_event(0xA2, 0, 0, MG_KEY_MARK);
            if (shift) keybd_event(0xA0, 0, 0, MG_KEY_MARK);
            keybd_event(vk, 0, e, MG_KEY_MARK);
            keybd_event(vk, 0, e | 2, MG_KEY_MARK);
            if (shift) keybd_event(0xA0, 0, 2, MG_KEY_MARK);
            if (ctrl) keybd_event(0xA2, 0, 2, MG_KEY_MARK);
        }

        static void RunKeyAction(KeyAction act, int srcVk, IntPtr fg, uint pid, bool shiftDown, bool ctrlDown, bool terminal, bool explorer)
        {
            // 物理上还按着的 Shift/Ctrl：目标组合不要它们就先临时松开
            bool tmpShiftUp = false, tmpCtrlUp = false;
            Action releaseMods = () =>
            {
                if (shiftDown) { keybd_event(0xA0, 0, 2, MG_KEY_MARK); tmpShiftUp = true; }
                if (ctrlDown) { keybd_event(0xA2, 0, 2, MG_KEY_MARK); tmpCtrlUp = true; }
            };
            Action restoreMods = () =>
            {
                if (tmpShiftUp) keybd_event(0xA0, 0, 0, MG_KEY_MARK);
                if (tmpCtrlUp) keybd_event(0xA2, 0, 0, MG_KEY_MARK);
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
                    foreach (var k in act.Combo) keybd_event(k, 0, IsExtendedVk(k) ? 1u : 0u, MG_KEY_MARK);
                    for (int i = act.Combo.Length - 1; i >= 0; i--) keybd_event(act.Combo[i], 0, (IsExtendedVk(act.Combo[i]) ? 1u : 0u) | 2, MG_KEY_MARK);
                    restoreMods();
                    break;
                case "event":
                    KeysEmit("{\"event\":\"key\",\"action\":\"" + act.Event + "\"}");
                    break;
                case "lock":
                    LockWorkStation();
                    break;
                case "minimize":
                    if (!own && fg != IntPtr.Zero && !IsShellWindow(fg)) KeysShowWindowAsync(GetAncestor(fg, 2 /* GA_ROOT */), 6 /* SW_MINIMIZE */);
                    break;
                case "hide":
                    // 先告诉 MacGlass 这些窗口是「隐藏」（不播最小化动画、不进程序坞右边的缩略图），再收起来
                    if (!own && pid > 0 && !IsShellWindow(fg))
                    {
                        var hw = VisibleTopWindowsOf(pid);
                        var ids = new System.Text.StringBuilder();
                        foreach (var w in hw) { if (ids.Length > 0) ids.Append(','); ids.Append(w.ToInt64()); }
                        KeysEmit("{\"event\":\"key\",\"action\":\"hiding:" + ids + "\"}");
                        foreach (var w in hw) KeysShowWindowAsync(w, w == GetAncestor(fg, 2) ? 6 : 7 /* SW_SHOWMINNOACTIVE */);
                    }
                    break;
                case "quit":
                    // 访达（资源管理器）不能退出，和 Mac 一样
                    if (!own && pid > 0 && !IsShellWindow(fg) && !explorer)
                        foreach (var w in VisibleTopWindowsOf(pid)) PostMessage(w, WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
                    break;
            }
        }

        [DllImport("user32.dll", EntryPoint = "ShowWindowAsync")]
        static extern bool KeysShowWindowAsync(IntPtr hWnd, int nCmdShow);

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
