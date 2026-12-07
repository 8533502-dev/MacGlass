using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace MacGlassBridge
{
    // 任务栏藏起来期间一直看着它：资源管理器会自己把任务栏重新显示出来——
    // 铺满屏幕的窗口（启动台、全屏视频、游戏）一关，它就把主屏和副屏的任务栏都 ShowWindow 回来，
    // 设成了自动隐藏的任务栏于是一碰屏幕底边就弹出来（副屏的那条干脆一直挂着）。
    // 守护进程只在「隐藏任务栏」打开时运行；「临时显示任务栏」时守护进程会先停掉，不会打架
    partial class Program
    {
        static class TaskbarGuard
        {
            delegate void WinEventFn(IntPtr hook, uint ev, IntPtr hwnd, int idObject, int idChild, uint thread, uint time);
            [StructLayout(LayoutKind.Sequential)]
            struct MSG { public IntPtr hwnd; public uint message; public IntPtr wParam; public IntPtr lParam; public uint time; public int x, y; }

            [DllImport("user32.dll")] static extern IntPtr SetWinEventHook(uint min, uint max, IntPtr mod, WinEventFn fn, uint pid, uint tid, uint flags);
            [DllImport("user32.dll")] static extern bool UnhookWinEvent(IntPtr h);
            [DllImport("user32.dll")] static extern int GetMessageW(out MSG m, IntPtr h, uint min, uint max);
            [DllImport("user32.dll")] static extern bool TranslateMessage(ref MSG m);
            [DllImport("user32.dll")] static extern IntPtr DispatchMessageW(ref MSG m);
            [DllImport("user32.dll")] static extern UIntPtr SetTimer(IntPtr h, UIntPtr id, uint ms, IntPtr fn);
            [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowW(string cls, string name);
            [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowExW(IntPtr parent, IntPtr after, string cls, string name);
            [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
            [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr h, int cmd);
            [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
            [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr h, StringBuilder s, int n);

            const uint EVENT_OBJECT_SHOW = 0x8002, WM_TIMER = 0x0113;
            static WinEventFn fn;
            static IntPtr hook = IntPtr.Zero;
            static uint hookedPid;
            static volatile bool stopped;
            // MacGlass 卡住期间暂停：任务栏先还给用户，恢复流畅后再接着藏
            public static volatile bool Paused;

            // 守护进程退出、要把任务栏还回去之前先停掉，不然刚显示又被藏回去
            public static void Stop() { stopped = true; }

            public static void Start()
            {
                var t = new Thread(Loop) { IsBackground = true, Name = "taskbar-guard" };
                t.Start();
            }

            static bool IsTray(IntPtr h)
            {
                var sb = new StringBuilder(40);
                GetClassNameW(h, sb, 40);
                string c = sb.ToString();
                return c == "Shell_TrayWnd" || c == "Shell_SecondaryTrayWnd";
            }

            static void HideAll()
            {
                if (stopped || Paused) return;
                // tray-host 自己也注册了一个 Shell_TrayWnd（还一直抢最上层），FindWindow 会先找到它：要找资源管理器的那个
                IntPtr t = FindExplorerTrayWnd();
                if (t != IntPtr.Zero && IsWindowVisible(t)) ShowWindowAsync(t, 0);
                IntPtr s = IntPtr.Zero;
                while ((s = FindWindowExW(IntPtr.Zero, s, "Shell_SecondaryTrayWnd", null)) != IntPtr.Zero)
                    if (IsWindowVisible(s)) ShowWindowAsync(s, 0);
            }

            // 资源管理器重启后进程号变了：重新挂钩
            static void Rehook()
            {
                IntPtr t = FindExplorerTrayWnd();
                uint pid = 0;
                if (t != IntPtr.Zero) GetWindowThreadProcessId(t, out pid);
                if (pid == hookedPid && hook != IntPtr.Zero) return;
                if (hook != IntPtr.Zero) { UnhookWinEvent(hook); hook = IntPtr.Zero; }
                hookedPid = pid;
                if (pid == 0) return;
                hook = SetWinEventHook(EVENT_OBJECT_SHOW, EVENT_OBJECT_SHOW, IntPtr.Zero, fn, pid, 0, 0 /* OUTOFCONTEXT */);
            }

            static void Loop()
            {
                try
                {
                    fn = (h, ev, w, idObject, idChild, th, time) =>
                    {
                        // 任务栏一出现就藏回去（异步，不等资源管理器）
                        if (!stopped && !Paused && idObject == 0 && w != IntPtr.Zero && IsTray(w)) ShowWindowAsync(w, 0);
                    };
                    Rehook();
                    HideAll();
                    // 兜底：每秒看一次（钩子漏掉的、资源管理器刚重启的）
                    SetTimer(IntPtr.Zero, UIntPtr.Zero, 1000, IntPtr.Zero);
                    MSG m;
                    while (GetMessageW(out m, IntPtr.Zero, 0, 0) > 0)
                    {
                        if (m.message == WM_TIMER && m.hwnd == IntPtr.Zero)
                        {
                            try { Rehook(); HideAll(); } catch { }
                            continue;
                        }
                        TranslateMessage(ref m);
                        DispatchMessageW(ref m);
                    }
                }
                catch { }
            }
        }
    }
}
