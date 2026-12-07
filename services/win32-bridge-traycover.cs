using System;
using System.Runtime.InteropServices;

namespace MacGlassBridge
{
    // 应用自己的菜单弹出来的那一下，用「点击前的屏幕截图」盖住。
    // 把别的进程的窗口挪走要等那个应用的界面线程配合（QQ 音乐要 7~10ms），这期间屏幕刷新一次，白色原菜单就露一帧；
    // 挪我们自己的窗口不用等谁（0.1ms 级）。所以：转发点击前拍下图标附近的屏幕，应用的窗口一出现就在它上面
    // 摆一块显示截图的窗口（看上去什么都没变），等把应用的窗口挪走了再撤掉。对任何应用都一样。
    partial class Program
    {
        static partial class TrayHost
        {
            static class Cover
            {
                delegate IntPtr CoverProc(IntPtr h, uint m, IntPtr w, IntPtr l);

                [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
                struct WC
                {
                    public int cbSize; public uint style; public IntPtr lpfnWndProc; public int cbClsExtra; public int cbWndExtra;
                    public IntPtr hInstance; public IntPtr hIcon; public IntPtr hCursor; public IntPtr hbrBackground;
                    public string lpszMenuName; public string lpszClassName; public IntPtr hIconSm;
                }
                [StructLayout(LayoutKind.Sequential)] struct PT { public int X, Y; }
                [StructLayout(LayoutKind.Sequential)] struct SZ { public int W, H; }
                [StructLayout(LayoutKind.Sequential)] struct RC { public int L, T, R, B; }
                [StructLayout(LayoutKind.Sequential)] struct BLEND { public byte Op, Flags, Alpha, Format; }
                [StructLayout(LayoutKind.Sequential)]
                struct BMI
                {
                    public int biSize, biWidth, biHeight; public short biPlanes, biBitCount; public int biCompression, biSizeImage, biXPelsPerMeter, biYPelsPerMeter, biClrUsed, biClrImportant;
                }

                [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "RegisterClassExW")] static extern ushort RegClass(ref WC wc);
                [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "CreateWindowExW")]
                static extern IntPtr CreateWnd(uint ex, string cls, string name, uint style, int x, int y, int w, int h, IntPtr parent, IntPtr menu, IntPtr inst, IntPtr param);
                [DllImport("user32.dll", EntryPoint = "DefWindowProcW")] static extern IntPtr DefProc(IntPtr h, uint m, IntPtr w, IntPtr l);
                [DllImport("kernel32.dll", EntryPoint = "GetModuleHandleW")] static extern IntPtr ModHandle(IntPtr name);
                [DllImport("user32.dll", EntryPoint = "GetDC")] static extern IntPtr GetDCx(IntPtr h);
                [DllImport("user32.dll", EntryPoint = "ReleaseDC")] static extern int ReleaseDCx(IntPtr h, IntPtr dc);
                [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr dc);
                [DllImport("gdi32.dll")] static extern IntPtr CreateDIBSection(IntPtr dc, ref BMI bmi, uint usage, out IntPtr bits, IntPtr sec, uint off);
                [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr dc, IntPtr obj);
                [DllImport("gdi32.dll", EntryPoint = "DeleteObject")] static extern bool DelObject(IntPtr obj);
                [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr dc);
                [DllImport("gdi32.dll")] static extern bool BitBlt(IntPtr dst, int x, int y, int w, int h, IntPtr src, int sx, int sy, uint rop);
                [DllImport("user32.dll")] static extern bool UpdateLayeredWindow(IntPtr h, IntPtr dstDC, ref PT dst, ref SZ size, IntPtr srcDC, ref PT src, uint key, ref BLEND blend, uint flags);
                [DllImport("user32.dll", EntryPoint = "SetWindowPos")] static extern bool SetPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
                [DllImport("user32.dll", EntryPoint = "GetWindowRect")] static extern bool WndRect(IntPtr h, out RC r);
                [DllImport("user32.dll", EntryPoint = "GetSystemMetrics")] static extern int Metric(int i);

                [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")] static extern IntPtr SetLongPtr64(IntPtr h, int i, IntPtr v);
                // 32 位 Windows 的 user32 里没有 SetWindowLongPtrW（它只是 64 位的导出），要用 SetWindowLongW
                [DllImport("user32.dll", EntryPoint = "SetWindowLongW")] static extern int SetLong32(IntPtr h, int i, int v);
                static IntPtr SetLongPtr(IntPtr h, int i, IntPtr v) { return IntPtr.Size == 8 ? SetLongPtr64(h, i, v) : new IntPtr(SetLong32(h, i, v.ToInt32())); }

                static CoverProc proc;
                static IntPtr wnd, memDC, bmp, oldBmp;
                static int capX, capY, capW, capH, bmpW, bmpH;
                static bool haveCap, shown;
                static int depth;
                public static double LastCaptureMs;

                static bool Ensure()
                {
                    if (wnd != IntPtr.Zero && IsWin(wnd)) return true;
                    wnd = IntPtr.Zero;
                    // 别人发 WM_CLOSE 也不关（关了以后所有遮挡都悄悄失效）
                    if (proc == null) proc = (h, m, w, l) => m == 0x0010 ? IntPtr.Zero : DefProc(h, m, w, l);
                    IntPtr inst = ModHandle(IntPtr.Zero);
                    var wc = new WC { cbSize = Marshal.SizeOf(typeof(WC)), lpfnWndProc = Marshal.GetFunctionPointerForDelegate(proc), hInstance = inst, lpszClassName = "MacGlassTrayCover" };
                    RegClass(ref wc);
                    // TOPMOST | TOOLWINDOW | LAYERED | TRANSPARENT（点得穿）| NOACTIVATE
                    wnd = CreateWnd(0x00000008 | 0x00000080 | 0x00080000 | 0x00000020 | 0x08000000, "MacGlassTrayCover", "", 0x80000000, 0, 0, 0, 0, IntPtr.Zero, IntPtr.Zero, inst, IntPtr.Zero);
                    return wnd != IntPtr.Zero;
                }

                // 转发右键之前：拍下图标附近（应用的菜单会出现的地方）
                [DllImport("user32.dll", EntryPoint = "GetCursorPos")] static extern bool CursorPos(out PT p);
                [DllImport("user32.dll", EntryPoint = "IsWindow")] static extern bool IsWin(IntPtr h);
                [DllImport("user32.dll", EntryPoint = "MonitorFromPoint")] static extern IntPtr MonFromPt(PT p, uint flags);
                [StructLayout(LayoutKind.Sequential)] struct MINFO { public int cbSize; public int l, t, r, b; public int wl, wt, wr, wb; public uint flags; }
                [DllImport("user32.dll", EntryPoint = "GetMonitorInfoW")] static extern bool MonInfo(IntPtr m, ref MINFO mi);

                public static void Capture(int anchorX)
                {
                    PT cp; int cursorX = CursorPos(out cp) ? cp.X : anchorX;
                    haveCap = false;
                    var sw = System.Diagnostics.Stopwatch.StartNew();
                    try
                    {
                        if (!Ensure()) return;
                        int vx = Metric(76), vy = Metric(77), vw = Metric(78), vh = Metric(79);
                        int lo = Math.Min(anchorX, cursorX) - 760, hi = Math.Max(anchorX, cursorX) + 760;
                        // 竖直方向从图标所在屏的顶边开始（上面还摆了一块屏时，不能从整个虚拟桌面的顶边算）
                        int top = vy, bottom = vy + vh;
                        try
                        {
                            var mi = new MINFO { cbSize = Marshal.SizeOf(typeof(MINFO)) };
                            IntPtr hm = MonFromPt(new PT { X = anchorX, Y = cp.Y }, 2 /* NEAREST */);
                            if (hm != IntPtr.Zero && MonInfo(hm, ref mi)) { top = mi.t; bottom = mi.b; }
                        }
                        catch { }
                        capX = Math.Max(vx, lo); capY = top;
                        capW = Math.Min(vx + vw, hi) - capX; capH = Math.Min(bottom - top, 1000);
                        if (capW <= 0 || capH <= 0) return;
                        if (memDC == IntPtr.Zero || bmpW != capW || bmpH != capH)
                        {
                            if (memDC != IntPtr.Zero) { SelectObject(memDC, oldBmp); DelObject(bmp); DeleteDC(memDC); memDC = IntPtr.Zero; bmp = IntPtr.Zero; bmpW = 0; bmpH = 0; }
                            IntPtr sdc = GetDCx(IntPtr.Zero);
                            if (sdc == IntPtr.Zero) { haveCap = false; return; }
                            try
                            {
                                IntPtr dc = CreateCompatibleDC(sdc);
                                if (dc == IntPtr.Zero) { haveCap = false; return; }
                                var bmi = new BMI { biSize = Marshal.SizeOf(typeof(BMI)), biWidth = capW, biHeight = -capH, biPlanes = 1, biBitCount = 32 };
                                IntPtr bits;
                                IntPtr b = CreateDIBSection(sdc, ref bmi, 0, out bits, IntPtr.Zero, 0);
                                if (b == IntPtr.Zero) { DeleteDC(dc); haveCap = false; return; }
                                memDC = dc; bmp = b;
                                oldBmp = SelectObject(memDC, bmp);
                                bmpW = capW; bmpH = capH;
                            }
                            finally { ReleaseDCx(IntPtr.Zero, sdc); }
                        }
                        IntPtr scr = GetDCx(IntPtr.Zero);
                        if (scr == IntPtr.Zero) { haveCap = false; return; }
                        try { haveCap = BitBlt(memDC, 0, 0, capW, capH, scr, capX, capY, 0x00CC0020 | 0x40000000); }
                        finally { ReleaseDCx(IntPtr.Zero, scr); }
                    }
                    catch { haveCap = false; }
                    LastCaptureMs = sw.Elapsed.TotalMilliseconds;
                }

                // 右键刚转发：整块截图立刻盖上（见 TrayHost.GuardUntilHidden）
                static bool pre, preOwned;
                public static bool PreShow()
                {
                    if (!haveCap || wnd == IntPtr.Zero) return false;
                    try
                    {
                        var dst = new PT { X = capX, Y = capY };
                        var size = new SZ { W = capW, H = capH };
                        var src = new PT { X = 0, Y = 0 };
                        var bl = new BLEND { Op = 0, Flags = 0, Alpha = 255, Format = 0 };
                        if (!UpdateLayeredWindow(wnd, IntPtr.Zero, ref dst, ref size, memDC, ref src, 0, ref bl, 0x4)) return false;
                        SetLongPtr(wnd, -8, IntPtr.Zero);
                        SetPos(wnd, new IntPtr(-1), capX, capY, capW, capH, 0x0010 | 0x0040);
                        shown = true;
                        pre = true;
                        preOwned = false;
                        return true;
                    }
                    catch { return false; }
                }
                // 保持在最上面（应用的菜单也是置顶窗口，后出现的会压在前面）
                public static void Raise()
                {
                    if (pre && shown) SetPos(wnd, new IntPtr(-1), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010);
                }
                public static void PreEnd()
                {
                    if (!pre) return;
                    pre = false;
                    preOwned = false;
                    if (shown) { shown = false; try { SetPos(wnd, IntPtr.Zero, 0, 0, 0, 0, 0x0080 | 0x0001 | 0x0002 | 0x0004 | 0x0010); SetLongPtr(wnd, -8, IntPtr.Zero); } catch { } }
                }

                // 应用的窗口刚出现：在它上面摆截图
                public static void Enter(IntPtr w)
                {
                    depth++;
                    if (pre)
                    {
                        // 整块已经盖着：再认这个菜单当「主人」，附属窗口永远在主人上面，应用再把菜单提到最前也压不过遮挡
                        if (!preOwned) { preOwned = true; try { SetLongPtr(wnd, -8, w); SetPos(wnd, new IntPtr(-1), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010); } catch { } }
                        return;
                    }
                    if (!haveCap || wnd == IntPtr.Zero) return;
                    try
                    {
                        RC r;
                        if (!WndRect(w, out r)) return;
                        int l = Math.Max(r.L, capX), t = Math.Max(r.T, capY), rr = Math.Min(r.R, capX + capW), b = Math.Min(r.B, capY + capH);
                        if (rr <= l || b <= t) return;
                        var dst = new PT { X = l, Y = t };
                        var size = new SZ { W = rr - l, H = b - t };
                        var src = new PT { X = l - capX, Y = t - capY };
                        var bl = new BLEND { Op = 0, Flags = 0, Alpha = 255, Format = 0 };
                        // ULW_OPAQUE：截图没有透明通道，整块不透明
                        if (!UpdateLayeredWindow(wnd, IntPtr.Zero, ref dst, ref size, memDC, ref src, 0, ref bl, 0x4)) return;
                        // 设成应用这个窗口的「附属窗口」：系统让附属窗口永远在它上面，应用显示后再把自己提到最上层，遮挡也跟着在上面
                        SetLongPtr(wnd, -8 /* GWLP_HWNDPARENT */, w);
                        // HWND_TOPMOST，SWP_NOACTIVATE | SWP_SHOWWINDOW
                        SetPos(wnd, new IntPtr(-1), l, t, rr - l, b - t, 0x0010 | 0x0040);
                        shown = true;
                    }
                    catch { }
                }

                // 处理完（应用的窗口已经挪走 / 决定不管它）：撤掉
                public static void Leave()
                {
                    if (depth > 0) depth--;
                    if (depth > 0 || !shown || pre) return;
                    shown = false;
                    try { SetPos(wnd, IntPtr.Zero, 0, 0, 0, 0, 0x0080 | 0x0001 | 0x0002 | 0x0004 | 0x0010); SetLongPtr(wnd, -8, IntPtr.Zero); } catch { }
                }

                public static void Drop()
                {
                    haveCap = false;
                    depth = 0;
                    pre = false;
                    preOwned = false;
                    if (shown) { shown = false; try { SetPos(wnd, IntPtr.Zero, 0, 0, 0, 0, 0x0080 | 0x0001 | 0x0002 | 0x0004 | 0x0010); SetLongPtr(wnd, -8, IntPtr.Zero); } catch { } }
                }
            }
        }
    }
}
