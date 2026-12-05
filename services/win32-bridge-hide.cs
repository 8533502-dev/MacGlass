using System;
using System.Runtime.InteropServices;

namespace MacGlassBridge
{
    // macOS 的「隐藏」/「全部显示」：
    //   hide-windows <hwnd...>   一起收起来（最小化但不抢焦点、不播动画，不进程序坞右边——那边由 MacGlass 记着「这是隐藏的」）
    //   unhide-windows <hwnd...> 还原回原来的位置，不抢前台（和 Mac「全部显示」一样，前台还是你正在用的那个）
    partial class Program
    {
        static readonly bool _hideReg = AddCommandHandler(HideWindowsCommand);
        static readonly bool _startReg = AddCommandHandler(StartMenuCommand);

        // start-menu：打开 / 收起 Windows 自带的开始菜单（Ctrl+Esc，和按 Win 键一样；带 MacGlass 的标记，键盘钩子不拦）
        static bool StartMenuCommand(string[] args)
        {
            if (args.Length < 1 || args[0] != "start-menu") return false;
            SendKeyCombo(0x11, 0x1B);
            Console.WriteLine("{\"ok\":true}");
            return true;
        }
        [DllImport("user32.dll", EntryPoint = "ShowWindowAsync")] static extern bool HwShowAsync(IntPtr h, int cmd);
        [DllImport("user32.dll", EntryPoint = "IsIconic")] static extern bool HwIconic(IntPtr h);

        static bool HideWindowsCommand(string[] args)
        {
            if (args.Length < 1 || (args[0] != "hide-windows" && args[0] != "unhide-windows")) return false;
            bool hide = args[0] == "hide-windows";
            int n = 0;
            for (int i = 1; i < args.Length; i++)
            {
                long v;
                if (!long.TryParse(args[i], out v) || v == 0) continue;
                var h = new IntPtr(v);
                if (!hide && !HwIconic(h)) continue;
                // 异步：卡住的窗口不拖住别的
                if (HwShowAsync(h, hide ? 7 /* SW_SHOWMINNOACTIVE */ : 4 /* SW_SHOWNOACTIVATE */)) n++;
            }
            Console.WriteLine("{\"ok\":true,\"n\":" + n + "}");
            return true;
        }
    }
}
