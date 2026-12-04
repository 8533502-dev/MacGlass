using System;

namespace MacGlassBridge
{
    // 桌面小组件窗口：点过小组件以后它会跑到别的窗口前面，用 z-bottom 把它压回最底层（桌面图标层之上、所有普通窗口之下），
    // 和 macOS 的桌面小组件一样永远在应用窗口后面。
    partial class Program
    {
        static readonly bool _widgetsReg = AddCommandHandler(WidgetsCommand);

        static bool WidgetsCommand(string[] args)
        {
            if (args == null || args.Length == 0) return false;
            string cmd = args[0].ToLowerInvariant();
            if (cmd != "z-bottom") return false;

            long hv = 0;
            if (args.Length < 2 || !long.TryParse(args[1], out hv) || hv == 0)
            {
                Console.WriteLine("{\"ok\":false,\"error\":\"bad hwnd\"}");
                return true;
            }
            IntPtr w = new IntPtr(hv);
            // check：只有真有普通窗口排到小组件下面时才动（后台启动的程序、没抢到前台的新窗口会被系统放在很靠后的位置）
            if (args.Length >= 3 && args[2] == "check" && !WgNeedsBottom(w))
            {
                Console.WriteLine("{\"ok\":true,\"skipped\":true}");
                return true;
            }
            // HWND_BOTTOM = 1：放到所有非置顶窗口最后面；再把桌面窗口（Progman）放回最底下，小组件就夹在桌面和所有应用窗口中间
            bool ok = SetWindowPos(w, new IntPtr(1), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
            IntPtr shell = WgShell();
            if (shell != IntPtr.Zero) SetWindowPos(shell, new IntPtr(1), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
            Console.WriteLine(ok ? "{\"ok\":true}" : "{\"ok\":false}");
            return true;
        }

        [System.Runtime.InteropServices.DllImport("user32.dll", EntryPoint = "GetShellWindow")] static extern IntPtr WgShell();
        [System.Runtime.InteropServices.DllImport("user32.dll", EntryPoint = "GetWindow")] static extern IntPtr WgGetWindow(IntPtr h, uint cmd);
        [System.Runtime.InteropServices.DllImport("user32.dll", EntryPoint = "IsWindowVisible")] static extern bool WgVisible(IntPtr h);
        [System.Runtime.InteropServices.DllImport("user32.dll", EntryPoint = "IsIconic")] static extern bool WgIconic(IntPtr h);
        [System.Runtime.InteropServices.DllImport("user32.dll", EntryPoint = "GetWindowLongW")] static extern int WgLong(IntPtr h, int i);
        [System.Runtime.InteropServices.DllImport("dwmapi.dll", EntryPoint = "DwmGetWindowAttribute")] static extern int WgDwm(IntPtr h, int a, out int v, int size);

        // 小组件下面（z 序更靠后）有没有看得见的普通应用窗口
        static bool WgNeedsBottom(IntPtr w)
        {
            IntPtr shell = WgShell();
            IntPtr h = WgGetWindow(w, 2 /* GW_HWNDNEXT */);
            int guard = 0;
            while (h != IntPtr.Zero && guard++ < 2000)
            {
                if (h == shell) return false;
                if (WgVisible(h) && !WgIconic(h))
                {
                    int ex = WgLong(h, -20);
                    int cloaked = 0;
                    WgDwm(h, 14 /* DWMWA_CLOAKED */, out cloaked, 4);
                    bool tool = (ex & 0x80) != 0;      // WS_EX_TOOLWINDOW
                    bool noAct = (ex & 0x08000000) != 0; // WS_EX_NOACTIVATE
                    if (cloaked == 0 && !tool && !noAct)
                    {
                        string c = ClassNameOf(h);
                        if (c != "WorkerW" && c != "Progman") return true;
                    }
                }
                h = WgGetWindow(h, 2);
            }
            return false;
        }
        static string ClassNameOf(IntPtr h)
        {
            var sb = new System.Text.StringBuilder(64);
            WgClass(h, sb, 64);
            return sb.ToString();
        }
        [System.Runtime.InteropServices.DllImport("user32.dll", EntryPoint = "GetClassNameW", CharSet = System.Runtime.InteropServices.CharSet.Unicode)] static extern int WgClass(IntPtr h, System.Text.StringBuilder sb, int n);
    }
}
