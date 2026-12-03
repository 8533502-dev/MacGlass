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
            // HWND_BOTTOM = 1：放到所有非置顶窗口最后面（桌面 Progman 由系统固定在最底下，不会盖住它）
            bool ok = SetWindowPos(new IntPtr(hv), new IntPtr(1), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
            Console.WriteLine(ok ? "{\"ok\":true}" : "{\"ok\":false}");
            return true;
        }
    }
}
