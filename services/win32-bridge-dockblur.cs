using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace MacGlassBridge
{
    // 程序坞玻璃底下的实时模糊（1:1 macOS：窗口滑到程序坞底下时，透过程序坞看到的是模糊的窗口）。
    // 一个点不中、不抢焦点、不进任务栏的小窗口，形状是程序坞玻璃底板的圆角矩形，紧贴在程序坞窗口下面一层；
    // DWM 负责模糊它后面的东西（系统合成，不截图、不占 CPU）。程序坞页面每次玻璃底板动了（放大、增减图标、滑出滑入）都报位置过来。
    // 住在 desktop-mouse 进程里（它有消息循环，跟 MacGlass 一起退出）；stdin："blur L T R B 圆角 程序坞HWND" / "blur 0"
    partial class Program
    {
        static class DockBlur
        {
            [StructLayout(LayoutKind.Sequential)] struct AccentPolicy { public int AccentState, AccentFlags, GradientColor, AnimationId; }
            [StructLayout(LayoutKind.Sequential)] struct WCAD { public int Attribute; public IntPtr Data; public int SizeOfData; }
            [DllImport("user32.dll")] static extern int SetWindowCompositionAttribute(IntPtr h, ref WCAD d);
            [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint f);
            [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
            [DllImport("user32.dll")] static extern int SetWindowRgn(IntPtr h, IntPtr rgn, bool redraw);
            [DllImport("gdi32.dll")] static extern IntPtr CreateRoundRectRgn(int l, int t, int r, int b, int w, int h);
            [DllImport("user32.dll")] static extern bool SetLayeredWindowAttributes(IntPtr h, uint key, byte alpha, uint flags);
            [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
            [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
            [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr h, int attr, ref int v, int size);

            class BlurForm : Form
            {
                public BlurForm()
                {
                    FormBorderStyle = FormBorderStyle.None;
                    ShowInTaskbar = false;
                    StartPosition = FormStartPosition.Manual;
                    BackColor = Color.Black; // GDI 画的黑色 alpha 是 0：整块都透出后面的模糊
                    Location = new Point(-32000, -32000);
                    Size = new Size(4, 4);
                }
                protected override CreateParams CreateParams
                {
                    get
                    {
                        var cp = base.CreateParams;
                        // TOOLWINDOW（不进任务栏 / Alt+Tab）| NOACTIVATE | TRANSPARENT | TOPMOST。
                        // 不能加 LAYERED：分层窗口上系统的模糊不生效，整块画成不透明的黑色。
                        // 它整个压在程序坞窗口下面，玻璃这块鼠标本来就落在程序坞上，点不到它
                        cp.ExStyle |= 0x80 | 0x08000000 | 0x20 | 0x8;
                        return cp;
                    }
                }
                protected override bool ShowWithoutActivation { get { return true; } }
            }

            static BlurForm form;
            static bool shown;
            static string lastLine = "blur 0";
            static IntPtr lastDock = IntPtr.Zero;
            static System.Windows.Forms.Timer watch;
            static int curL, curT, curW, curH, curRad;

            public static void Init()
            {
                try
                {
                    form = new BlurForm();
                    IntPtr h = form.Handle;
                    // 形状：系统的模糊不认 SetWindowRgn / 模糊区域（实测四个角照样是直角，压在白色窗口上露出灰黑的角），
                    // 只认窗口本身的圆角——交给 Windows 11 画圆角（8 像素），不要它的描边；四边再往里收一点，见 Apply
                    int round = 2; // DWMWCP_ROUND
                    try { DwmSetWindowAttribute(h, 33 /* DWMWA_WINDOW_CORNER_PREFERENCE */, ref round, 4); } catch { }
                    int noBorder = unchecked((int)0xFFFFFFFE); // DWMWA_COLOR_NONE
                    try { DwmSetWindowAttribute(h, 34 /* DWMWA_BORDER_COLOR */, ref noBorder, 4); } catch { }
                    var accent = new AccentPolicy { AccentState = 3 /* ACCENT_ENABLE_BLURBEHIND */, AccentFlags = 0, GradientColor = 0 };
                    int size = Marshal.SizeOf(accent);
                    IntPtr p = Marshal.AllocHGlobal(size);
                    try
                    {
                        Marshal.StructureToPtr(accent, p, false);
                        var d = new WCAD { Attribute = 19 /* WCA_ACCENT_POLICY */, Data = p, SizeOfData = size };
                        SetWindowCompositionAttribute(h, ref d);
                    }
                    finally { Marshal.FreeHGlobal(p); }
                }
                catch { form = null; return; }
                // 程序坞窗口被主程序藏起来 / 又显示出来（游戏、全屏、调度中心）时页面不一定会再报位置：自己看一眼
                watch = new System.Windows.Forms.Timer { Interval = 300 };
                watch.Tick += delegate
                {
                    try
                    {
                        if (lastDock == IntPtr.Zero) return;
                        bool dockVis = IsWindow(lastDock) && IsWindowVisible(lastDock);
                        if (shown && !dockVis) Hide();
                        else if (!shown && dockVis) Apply(lastLine);
                    }
                    catch { }
                };
                watch.Start();
            }

            public static void Set(string line)
            {
                if (form == null || form.IsDisposed) return;
                try { form.BeginInvoke(new Action(() => Apply(line))); } catch { }
            }

            static void Hide()
            {
                if (!shown) return;
                shown = false;
                ShowWindow(form.Handle, 0);
            }

            static void Apply(string line)
            {
                try
                {
                    lastLine = line;
                    var v = line.Split(' ');
                    int l, t, r, b, rad;
                    long dockH;
                    if (v.Length < 7 || !int.TryParse(v[1], out l) || !int.TryParse(v[2], out t) || !int.TryParse(v[3], out r) || !int.TryParse(v[4], out b)
                        || !int.TryParse(v[5], out rad) || !long.TryParse(v[6], out dockH) || r - l < 20 || b - t < 8)
                    { lastDock = IntPtr.Zero; Hide(); return; }
                    IntPtr dock = new IntPtr(dockH);
                    lastDock = dock;
                    if (!IsWindow(dock) || !IsWindowVisible(dock)) { Hide(); return; }
                    IntPtr h = form.Handle;
                    // 往里收：系统 8 像素的小圆角要整个落在程序坞的大圆角（rad）里面，角上才不会露出一块模糊（用户截图里左上角那块）。
                    // 两个圆心在对角线上，要 √2·(rad − 收进 − 8) ≤ rad − 8，即收进 ≥ 0.293·(rad − 8)；再多收 1 像素给抗锯齿
                    int inset = Math.Max(2, (int)Math.Ceiling(0.3 * (rad - 8)) + 1);
                    l += inset; t += inset; r -= inset; b -= inset;
                    int w = r - l, hh = b - t;
                    curL = l; curT = t; curW = w; curH = hh; curRad = rad;
                    // 紧贴在程序坞窗口下面一层（都在置顶层里）：普通窗口在它下面被模糊，程序坞的图标、弹出层都在它上面
                    SetWindowPos(h, dock, l, t, w, hh, 0x0010 /* NOACTIVATE */ | 0x0040 /* SHOWWINDOW */ | 0x0200 /* NOOWNERZORDER */);
                    shown = true;
                }
                catch { }
            }
        }
    }
}
