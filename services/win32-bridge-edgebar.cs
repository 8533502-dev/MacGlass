using System;
using System.Diagnostics;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace MacGlassBridge
{
    // 程序坞「不自动隐藏」、副屏菜单栏「一直占着」时，向系统登记一条应用栏（AppBar），系统就把那块屏的这一条从工作区里让出来：
    // 最大化的窗口停在程序坞上面、菜单栏下面。直接用 SPI_SETWORKAREA 设，资源管理器 0.1 秒内就会按已登记的应用栏改回去，
    // 只有登记成应用栏才留得住（和主屏顶部那条 TopAppBarForm 一个道理）。
    //   win32-bridge.exe edgebar <父进程 pid> <top|bottom> <屏上一点 x> <y> <厚度，物理像素>   一直运行，父进程退出就注销并退出
    //   win32-bridge.exe edgebar-stop                                                    注销并关掉所有这类应用栏
    partial class Program
    {
        static readonly bool _edgeBarReg = AddCommandHandler(EdgeBarCommand);
        const string EDGEBAR_TITLE = "MacGlassEdgeBar";

        static bool EdgeBarCommand(string[] args)
        {
            if (args == null || args.Length == 0) return false;
            string cmd = args[0].ToLowerInvariant();
            if (cmd == "edgebar")
            {
                if (args.Length < 6) { Console.WriteLine("{\"error\":\"usage: edgebar pid top|bottom x y px\"}"); return true; }
                RunEdgeBar(int.Parse(args[1]), args[2].ToLowerInvariant() == "top", int.Parse(args[3]), int.Parse(args[4]), int.Parse(args[5]));
                return true;
            }
            if (cmd == "edgebar-stop")
            {
                int n = StopEdgeBars();
                Console.WriteLine("{\"ok\":true,\"closed\":" + n + "}");
                return true;
            }
            return false;
        }

        static int StopEdgeBars()
        {
            var found = new System.Collections.Generic.List<IntPtr>();
            EnumWindows((h, l) =>
            {
                var sb = new StringBuilder(64);
                GetWindowText(h, sb, sb.Capacity);
                if (sb.ToString().StartsWith(EDGEBAR_TITLE)) found.Add(h);
                return true;
            }, IntPtr.Zero);
            foreach (var h in found) PostMessage(h, 0x0010 /* WM_CLOSE */, IntPtr.Zero, IntPtr.Zero);
            // 等它们注销完（工作区还回去）再返回，最多 1.5 秒
            for (int i = 0; i < 30 && found.Count > 0; i++)
            {
                bool any = false;
                foreach (var h in found) if (IsWindow(h)) { any = true; break; }
                if (!any) break;
                Thread.Sleep(50);
            }
            return found.Count;
        }

        [DllImport("user32.dll")]
        private static extern bool IsWindow(IntPtr hWnd);

        static void RunEdgeBar(int parentPid, bool top, int x, int y, int thickness)
        {
            var form = new EdgeBarForm(top, new Point(x, y), Math.Max(1, thickness));
            var watcher = new Thread(() =>
            {
                try { Process.GetProcessById(parentPid).WaitForExit(); } catch { }
                try
                {
                    if (!form.IsDisposed && form.IsHandleCreated) form.BeginInvoke(new Action(() => form.Close()));
                    else Application.Exit();
                }
                catch { Application.Exit(); }
            }) { IsBackground = true };
            watcher.Start();
            try { Application.Run(form); } catch { }
            form.Unregister();
        }

        private class EdgeBarForm : Form
        {
            private readonly bool _top;
            private readonly Point _pt;
            private readonly int _px;
            private APPBARDATA _abd;
            private bool _registered;
            private uint _abMsg;

            public EdgeBarForm(bool top, Point pt, int px)
            {
                _top = top;
                _pt = pt;
                _px = px;
                FormBorderStyle = FormBorderStyle.None;
                ShowInTaskbar = false;
                Opacity = 0.0;
                StartPosition = FormStartPosition.Manual;
                var b = Screen.FromPoint(pt).Bounds;
                Location = new Point(b.Left, top ? b.Top : b.Bottom - 1);
                Size = new Size(b.Width, 1);
                Text = EDGEBAR_TITLE + (top ? "Top" : "Bottom");
            }

            protected override CreateParams CreateParams
            {
                get
                {
                    var cp = base.CreateParams;
                    // 工具窗口、不抢焦点、鼠标穿透、分层（完全透明）
                    cp.ExStyle |= WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | 0x00000020 | 0x00080000;
                    return cp;
                }
            }

            protected override bool ShowWithoutActivation { get { return true; } }

            protected override void OnLoad(EventArgs e)
            {
                base.OnLoad(e);
                try
                {
                    _abMsg = RegisterWindowMessageW("MacGlassEdgeBarMsg");
                    _abd = new APPBARDATA();
                    _abd.cbSize = Marshal.SizeOf(typeof(APPBARDATA));
                    _abd.hWnd = Handle;
                    _abd.uCallbackMessage = _abMsg;
                    if (SHAppBarMessage(0 /* ABM_NEW */, ref _abd) != 0) _registered = true;
                    Position();
                }
                catch { }
            }

            private void Position()
            {
                if (!_registered) return;
                var b = Screen.FromPoint(_pt).Bounds;
                _abd.uEdge = _top ? 1u /* ABE_TOP */ : 3u /* ABE_BOTTOM */;
                _abd.rc.Left = b.Left;
                _abd.rc.Right = b.Right;
                if (_top) { _abd.rc.Top = b.Top; _abd.rc.Bottom = b.Top + _px; }
                else { _abd.rc.Bottom = b.Bottom; _abd.rc.Top = b.Bottom - _px; }
                SHAppBarMessage(2 /* ABM_QUERYPOS */, ref _abd);
                // 系统可能因为别的应用栏把它挪了：厚度按我们要的重新算
                if (_top) _abd.rc.Bottom = _abd.rc.Top + _px;
                else _abd.rc.Top = _abd.rc.Bottom - _px;
                SHAppBarMessage(3 /* ABM_SETPOS */, ref _abd);
                try { SetBounds(_abd.rc.Left, _top ? _abd.rc.Top : _abd.rc.Bottom - 1, _abd.rc.Right - _abd.rc.Left, 1); } catch { }
            }

            public void Unregister()
            {
                if (!_registered) return;
                _registered = false;
                try { SHAppBarMessage(1 /* ABM_REMOVE */, ref _abd); } catch { }
            }

            protected override void OnFormClosing(FormClosingEventArgs e)
            {
                Unregister();
                base.OnFormClosing(e);
            }

            protected override void WndProc(ref Message m)
            {
                if (_abMsg != 0 && m.Msg == (int)_abMsg)
                {
                    if (m.WParam.ToInt32() == 1 /* ABN_POSCHANGED */) Position();
                    return;
                }
                if (m.Msg == 0x007E /* WM_DISPLAYCHANGE */) { base.WndProc(ref m); Position(); return; }
                base.WndProc(ref m);
            }
        }
    }
}
