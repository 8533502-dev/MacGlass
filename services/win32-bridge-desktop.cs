using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

namespace MacGlassBridge
{
    // 桌面图标按 macOS 排：从右上角、菜单栏正下方开始，一列从上往下排满再往左一列。
    // desktop-mac-layout <菜单栏高 物理px> <底部留空 物理px> <上次图标数，-1=强制重排>
    //   图标数变了（新建/删除文件）或强制：整体重排；否则只有图标压到菜单栏下面才重排（用户自己拖的位置不动）
    // 先通过资源管理器自己的视图接口关掉「将图标与网格对齐」「自动排列」（否则会被吸回第一行），关不掉再退回改列表样式
    partial class Program
    {
        static readonly bool _desktopReg = AddCommandHandler(DesktopLayoutCommand);

        static readonly bool _deskWinReg = AddCommandHandler(DesktopWinLayoutCommand);
        // desktop-win-layout <l,t,r,b>：「左上角」排法——在主屏的排列区域（屏幕物理像素，已经让开菜单栏和小组件）里，
        // 从左上角开始一列从上往下排满再往右。坐标换成桌面列表自己的坐标再设（多屏时列表的原点在最左边那块屏，不能直接用屏幕坐标）
        static bool DesktopWinLayoutCommand(string[] args)
        {
            if (args.Length < 1 || args[0] != "desktop-win-layout") return false;
            int moved = 0, count = 0;
            string err = "";
            try
            {
                var v = (args.Length > 1 ? args[1] : "").Split(',');
                var pb = System.Windows.Forms.Screen.PrimaryScreen.WorkingArea;
                int L = pb.Left, T = pb.Top, R = pb.Right, B = pb.Bottom;
                int a0, a1, a2, a3;
                if (v.Length == 4 && int.TryParse(v[0], out a0) && int.TryParse(v[1], out a1) && int.TryParse(v[2], out a2) && int.TryParse(v[3], out a3) && a2 > a0 && a3 > a1) { L = a0; T = a1; R = a2; B = a3; }
                IntPtr defView = FindDesktopDefView();
                IntPtr lv = defView == IntPtr.Zero ? IntPtr.Zero : FindWindowEx(defView, IntPtr.Zero, "SysListView32", "FolderView");
                if (lv == IntPtr.Zero && defView != IntPtr.Zero) lv = FindWindowEx(defView, IntPtr.Zero, "SysListView32", null);
                if (lv == IntPtr.Zero) throw new Exception("no desktop list");
                count = (int)SendMessage(lv, 0x1004, IntPtr.Zero, IntPtr.Zero);
                int spacing = (int)SendMessage(lv, 0x1033, IntPtr.Zero, IntPtr.Zero);
                int cellW = Math.Max(64, spacing & 0xFFFF), cellH = Math.Max(64, (spacing >> 16) & 0xFFFF);
                int pad = 8;
                int rows = Math.Max(1, (B - T - pad) / cellH);
                uint pid;
                GetWindowThreadProcessId(lv, out pid);
                IntPtr hProc = OpenProcess(0x0008 | 0x0010 | 0x0020, false, pid);
                if (hProc == IntPtr.Zero) throw new Exception("open explorer");
                IntPtr remote = VirtualAllocEx(hProc, IntPtr.Zero, (UIntPtr)1024, 0x1000 | 0x2000, 0x04);
                try
                {
                    if (remote == IntPtr.Zero) throw new Exception("alloc");
                    RECT lvRect;
                    GetWindowRect(lv, out lvRect);
                    byte[] buf = new byte[8];
                    IntPtr read;
                    int ox = 0, oy = 0;
                    SendMessage(lv, 0x1029 /* LVM_GETORIGIN */, IntPtr.Zero, remote);
                    if (ReadProcessMemory(hProc, remote, buf, 8, out read)) { ox = BitConverter.ToInt32(buf, 0); oy = BitConverter.ToInt32(buf, 4); }
                    for (int i = 0; i < count; i++)
                    {
                        int x = L + pad + (i / rows) * cellW, y = T + pad + (i % rows) * cellH;
                        if (x + cellW > R) { x = R - cellW; }
                        SetItemPos(lv, hProc, remote, i, x - lvRect.Left + ox, y - lvRect.Top + oy);
                        moved++;
                    }
                }
                finally
                {
                    if (remote != IntPtr.Zero) VirtualFreeEx(hProc, remote, UIntPtr.Zero, 0x8000);
                    CloseHandle(hProc);
                }
                InvalidateRect(lv, IntPtr.Zero, true);
            }
            catch (Exception ex) { err = ex.Message; }
            Console.WriteLine(Json.Serialize(new Dictionary<string, object> { { "ok", err.Length == 0 }, { "count", count }, { "moved", moved }, { "error", err } }));
            return true;
        }

        static bool DesktopLayoutCommand(string[] args)
        {
            if (args.Length < 1 || args[0] != "desktop-mac-layout") return false;
            int topPx = args.Length > 1 ? SafeInt(args[1], 30) : 30;
            int bottomPx = args.Length > 2 ? SafeInt(args[2], 0) : 0;
            int lastCount = args.Length > 3 ? SafeInt(args[3], -1) : -1;
            // 第 5 个参数：整理方式（name / kind / modified / created / size），给了就按它重排一次
            string sortBy = args.Length > 4 && args[4] != "-" ? args[4] : "";
            // 第 6 个参数：桌面小组件占的位置（物理像素 "l,t,r,b;..."），图标排的时候跳过这些格子
            var avoid = new List<int[]>();
            if (args.Length > 5)
            {
                foreach (var part in args[5].Split(';'))
                {
                    var v = part.Split(',');
                    if (v.Length != 4) continue;
                    int l, t, r, b;
                    if (int.TryParse(v[0], out l) && int.TryParse(v[1], out t) && int.TryParse(v[2], out r) && int.TryParse(v[3], out b) && r > l && b > t)
                        avoid.Add(new[] { l, t, r, b });
                }
            }
            // 第 7 个参数：最近一次在桌面右键的位置（物理像素 "x,y"）：新出现的图标（粘贴、新建）放到这附近；没有就放右上角往下第一个空位
            int pinX = int.MinValue, pinY = int.MinValue;
            if (args.Length > 6 && args[6] != "-")
            {
                var pv = args[6].Split(',');
                int a0, a1;
                if (pv.Length == 2 && int.TryParse(pv[0], out a0) && int.TryParse(pv[1], out a1)) { pinX = a0; pinY = a1; }
            }
            string snap = "";
            int count = 0, moved = 0;
            bool needed = false;
            try
            {
                // 第 8 个参数：记图标位置的文件（MacGlass 的用户数据目录里）
                string posFile = args.Length > 7 && args[7] != "-" ? args[7] : System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "mac-glass-shell", "desk-icons.txt");
                moved = MacDesktopLayout(topPx, bottomPx, lastCount, sortBy, avoid, pinX, pinY, posFile, out count, out needed, out snap);
            }
            catch (Exception ex) { snap = "error " + ex.Message; }
            Console.WriteLine(Json.Serialize(new Dictionary<string, object>
            {
                { "ok", true }, { "count", count }, { "moved", moved }, { "relayout", needed }, { "snap", snap }, { "placed", LastPlaced }
            }));
            return true;
        }

        static int SafeInt(string s, int d)
        {
            int v;
            return int.TryParse(s, out v) ? v : d;
        }

        // ---------- 资源管理器桌面视图（IShellWindows → IShellBrowser → IFolderView2） ----------
        [ComImport, Guid("85CB6900-4D95-11CF-960C-0080C7F4EE85"), InterfaceType(ComInterfaceType.InterfaceIsDual)]
        interface IShellWindowsX
        {
            [PreserveSig] int get_Count(out int c);
            [PreserveSig] int Item(object index, [MarshalAs(UnmanagedType.IDispatch)] out object folder);
            [PreserveSig] int _NewEnum([MarshalAs(UnmanagedType.IUnknown)] out object e);
            [PreserveSig] int Register([MarshalAs(UnmanagedType.IDispatch)] object d, int hwnd, int swClass, out int cookie);
            [PreserveSig] int RegisterPending(int tid, ref object loc, ref object root, int swClass, out int cookie);
            [PreserveSig] int Revoke(int cookie);
            [PreserveSig] int OnNavigate(int cookie, ref object loc);
            [PreserveSig] int OnActivated(int cookie, short active);
            [PreserveSig] int FindWindowSW(ref object loc, ref object root, int swClass, out int hwnd, int options, [MarshalAs(UnmanagedType.IDispatch)] out object disp);
        }

        [ComImport, Guid("6D5140C1-7436-11CE-8034-00AA006009FA"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IServiceProviderX
        {
            [PreserveSig] int QueryService(ref Guid sid, ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object obj);
        }

        [ComImport, Guid("000214E2-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IShellBrowserX
        {
            [PreserveSig] int GetWindow(out IntPtr h);
            [PreserveSig] int ContextSensitiveHelp(int f);
            [PreserveSig] int InsertMenusSB(IntPtr a, IntPtr b);
            [PreserveSig] int SetMenuSB(IntPtr a, IntPtr b, IntPtr c);
            [PreserveSig] int RemoveMenusSB(IntPtr a);
            [PreserveSig] int SetStatusTextSB(IntPtr a);
            [PreserveSig] int EnableModelessSB(int a);
            [PreserveSig] int TranslateAcceleratorSB(IntPtr a, short b);
            [PreserveSig] int BrowseObject(IntPtr a, uint b);
            [PreserveSig] int GetViewStateStream(uint a, out IntPtr b);
            [PreserveSig] int GetControlWindow(uint a, out IntPtr b);
            [PreserveSig] int SendControlMsg(uint a, uint b, IntPtr c, IntPtr d, out IntPtr e);
            [PreserveSig] int QueryActiveShellView([MarshalAs(UnmanagedType.IUnknown)] out object view);
        }

        [ComImport, Guid("1af3a467-214f-4298-908e-06b03e0b39f9"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IFolderView2X
        {
            // IFolderView（14 个，只占位）
            [PreserveSig] int F0(); [PreserveSig] int F1(); [PreserveSig] int F2(); [PreserveSig] int F3();
            [PreserveSig] int F4(); [PreserveSig] int F5(); [PreserveSig] int F6(); [PreserveSig] int F7();
            [PreserveSig] int F8(); [PreserveSig] int F9(); [PreserveSig] int F10(); [PreserveSig] int F11();
            [PreserveSig] int F12(); [PreserveSig] int F13();
            // IFolderView2：SetGroupBy … SetText（7 个占位）
            [PreserveSig] int G0(); [PreserveSig] int G1(); [PreserveSig] int G2(); [PreserveSig] int G3();
            [PreserveSig] int G4(); [PreserveSig] int G5(); [PreserveSig] int G6();
            [PreserveSig] int SetCurrentFolderFlags(uint mask, uint flags);
            [PreserveSig] int GetCurrentFolderFlags(out uint flags);
        }

        const uint FWF_AUTOARRANGE = 0x1, FWF_SNAPTOGRID = 0x4;

        static string DisableDesktopSnap(IntPtr listView)
        {
            string how = "";
            object sw = null;
            try
            {
                sw = Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("9BA05972-F6A8-11CF-A442-00A0C90A8F39")));
                var shellWindows = (IShellWindowsX)sw;
                object loc = 0; // CSIDL_DESKTOP
                object root = null;
                int hwnd;
                object disp;
                int hr = shellWindows.FindWindowSW(ref loc, ref root, 8 /* SWC_DESKTOP */, out hwnd, 1 /* SWFO_NEEDDISPATCH */, out disp);
                if (hr != 0 || disp == null) throw new Exception("FindWindowSW " + hr);
                var sp = (IServiceProviderX)disp;
                Guid sid = new Guid("4C96BE40-915C-11CF-99D3-00AA004AE837"); // SID_STopLevelBrowser
                Guid iid = new Guid("000214E2-0000-0000-C000-000000000046"); // IID_IShellBrowser
                object sbObj;
                hr = sp.QueryService(ref sid, ref iid, out sbObj);
                if (hr != 0 || sbObj == null) throw new Exception("QueryService " + hr);
                object viewObj;
                hr = ((IShellBrowserX)sbObj).QueryActiveShellView(out viewObj);
                if (hr != 0 || viewObj == null) throw new Exception("QueryActiveShellView " + hr);
                var fv = (IFolderView2X)viewObj;
                uint flags;
                fv.GetCurrentFolderFlags(out flags);
                if ((flags & (FWF_AUTOARRANGE | FWF_SNAPTOGRID)) != 0)
                {
                    hr = fv.SetCurrentFolderFlags(FWF_AUTOARRANGE | FWF_SNAPTOGRID, 0);
                    how = hr == 0 ? "shell-off" : "shell-fail " + hr;
                }
                else how = "shell-already";
                Marshal.ReleaseComObject(viewObj);
                Marshal.ReleaseComObject(sbObj);
                Marshal.ReleaseComObject(disp);
            }
            catch (Exception ex) { how = "shell-error " + ex.Message; }
            finally { if (sw != null) try { Marshal.ReleaseComObject(sw); } catch { } }

            // 兜底：直接去掉列表控件上的样式
            if (!how.StartsWith("shell-off") && !how.StartsWith("shell-already"))
            {
                const int LVS_AUTOARRANGE = 0x0100;
                const int LVS_EX_SNAPTOGRID = 0x00080000;
                int style = GetWindowLong(listView, GWL_STYLE);
                if ((style & LVS_AUTOARRANGE) != 0) SetWindowLong(listView, GWL_STYLE, style & ~LVS_AUTOARRANGE);
                SendMessage(listView, 0x1036 /* LVM_SETEXTENDEDLISTVIEWSTYLE */, new IntPtr(LVS_EX_SNAPTOGRID), IntPtr.Zero);
                how += " +lv";
            }
            return how;
        }

        // 桌面上一个图标对应的文件：在「桌面」和「公用桌面」里按显示名找（扩展名可能被隐藏）
        static string FindDesktopFile(string name)
        {
            if (string.IsNullOrEmpty(name)) return "";
            foreach (var dir in new[] {
                Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
                Environment.GetFolderPath(Environment.SpecialFolder.CommonDesktopDirectory) })
            {
                try
                {
                    if (string.IsNullOrEmpty(dir)) continue;
                    string full = System.IO.Path.Combine(dir, name);
                    if (System.IO.File.Exists(full) || System.IO.Directory.Exists(full)) return full;
                    foreach (var f in System.IO.Directory.GetFileSystemEntries(dir, name + ".*"))
                        return f;
                }
                catch { }
            }
            return "";
        }

        [DllImport("user32.dll", EntryPoint = "UpdateWindow")] static extern bool DkUpdateWindow(IntPtr h);

        // 一起滑过去：约 0.32 秒，先快后慢地停进格子（缓入缓出），每帧把每个图标挪到插值的位置并马上画出来
        static void AnimateIconMoves(IntPtr lv, IntPtr hProc, IntPtr remote, Dictionary<int, int[]> from, int[] sx, int[] sy, int offX, int offY)
        {
            const double ms = 320;
            var sw = System.Diagnostics.Stopwatch.StartNew();
            while (true)
            {
                double t = Math.Min(1, sw.Elapsed.TotalMilliseconds / ms);
                double e = t < 0.5 ? 4 * t * t * t : 1 - Math.Pow(-2 * t + 2, 3) / 2;
                foreach (var kv in from)
                {
                    int i = kv.Key;
                    int x = (int)Math.Round(kv.Value[0] + (sx[i] - kv.Value[0]) * e);
                    int y = (int)Math.Round(kv.Value[1] + (sy[i] - kv.Value[1]) * e);
                    SetItemPos(lv, hProc, remote, i, x + offX, y + offY);
                }
                DkUpdateWindow(lv);
                if (t >= 1) break;
                System.Threading.Thread.Sleep(8);
            }
        }

        static bool SetItemPos(IntPtr lv, IntPtr hProc, IntPtr remote, int index, int vx, int vy)
        {
            byte[] pt = new byte[8];
            BitConverter.GetBytes(vx).CopyTo(pt, 0);
            BitConverter.GetBytes(vy).CopyTo(pt, 4);
            IntPtr wrote;
            WriteProcessMemory(hProc, remote, pt, 8, out wrote);
            SendMessage(lv, 0x1031 /* LVM_SETITEMPOSITION32 */, new IntPtr(index), remote);
            return true;
        }

        static string ReadItemText(IntPtr lv, IntPtr hProc, IntPtr remote, int index)
        {
            // LVITEMW（64 位资源管理器）：iSubItem@8，pszText@24，cchTextMax@32；文字缓冲放在 remote+256
            byte[] item = new byte[88];
            long textAddr = remote.ToInt64() + 256;
            BitConverter.GetBytes(0).CopyTo(item, 8);
            BitConverter.GetBytes(textAddr).CopyTo(item, 24);
            BitConverter.GetBytes(260).CopyTo(item, 32);
            IntPtr io;
            WriteProcessMemory(hProc, remote, item, item.Length, out io);
            int n = (int)SendMessage(lv, 0x1073 /* LVM_GETITEMTEXTW */, new IntPtr(index), remote);
            if (n <= 0) return "";
            byte[] txt = new byte[n * 2];
            ReadProcessMemory(hProc, new IntPtr(textAddr), txt, txt.Length, out io);
            return System.Text.Encoding.Unicode.GetString(txt);
        }

        // 桌面图标位置：每行「名字 \t 离主屏右边 \t 离主屏上边」（物理像素）。不在桌面上的旧记录也留着（同名文件放回来时回到原处），最多 600 条
        static Dictionary<string, int[]> LoadDeskPositions(string file)
        {
            var d = new Dictionary<string, int[]>();
            try
            {
                if (!System.IO.File.Exists(file)) return d;
                foreach (var line in System.IO.File.ReadAllLines(file, System.Text.Encoding.UTF8))
                {
                    var p = line.Split('\t');
                    int a, b;
                    if (p.Length == 3 && p[0].Length > 0 && int.TryParse(p[1], out a) && int.TryParse(p[2], out b)) d[p[0]] = new[] { a, b };
                }
            }
            catch { }
            return d;
        }
        static void SaveDeskPositions(string file, Dictionary<string, int[]> saved, string[] names, int[] sx, int[] sy, int right, int top)
        {
            try
            {
                var cur = new Dictionary<string, int[]>();
                for (int i = 0; i < names.Length; i++)
                    if (!string.IsNullOrEmpty(names[i]) && names[i].IndexOf('\t') < 0 && names[i].IndexOf('\n') < 0 && !cur.ContainsKey(names[i])) cur[names[i]] = new[] { right - sx[i], sy[i] - top };
                var sb = new System.Text.StringBuilder();
                int n = 0;
                foreach (var kv in cur) { sb.Append(kv.Key).Append('\t').Append(kv.Value[0]).Append('\t').Append(kv.Value[1]).Append('\n'); n++; }
                foreach (var kv in saved)
                {
                    if (cur.ContainsKey(kv.Key) || n >= 600) continue;
                    sb.Append(kv.Key).Append('\t').Append(kv.Value[0]).Append('\t').Append(kv.Value[1]).Append('\n'); n++;
                }
                string text = sb.ToString();
                string old = System.IO.File.Exists(file) ? System.IO.File.ReadAllText(file, System.Text.Encoding.UTF8) : "";
                if (old == text) return;
                string dir = System.IO.Path.GetDirectoryName(file);
                if (!string.IsNullOrEmpty(dir)) System.IO.Directory.CreateDirectory(dir);
                System.IO.File.WriteAllText(file, text, new System.Text.UTF8Encoding(false));
            }
            catch { }
        }

        // 上一次看到的桌面图标名字（用来认出哪些是新出现的）
        static List<object> LastPlaced = new List<object>();
        static string DeskNamesFile() { return System.IO.Path.Combine(System.IO.Path.GetTempPath(), "macglass-desk-names.txt"); }

        static int MacDesktopLayout(int topPx, int bottomPx, int lastCount, string sortBy, List<int[]> avoid, int pinX, int pinY, string posFile, out int count, out bool needed, out string snap)
        {
            count = 0; needed = false; snap = "";
            LastPlaced = new List<object>();
            IntPtr defView = FindDesktopDefView();
            if (defView == IntPtr.Zero) return 0;
            IntPtr lv = FindWindowEx(defView, IntPtr.Zero, "SysListView32", "FolderView");
            if (lv == IntPtr.Zero) lv = FindWindowEx(defView, IntPtr.Zero, "SysListView32", null);
            if (lv == IntPtr.Zero) return 0;
            count = (int)SendMessage(lv, 0x1004 /* LVM_GETITEMCOUNT */, IntPtr.Zero, IntPtr.Zero);
            if (count <= 0) return 0;
            // 「将图标与网格对齐」「自动排列」开着时，工作区一变（开了某些窗口、任务栏 / 应用栏动了一下）资源管理器就把图标重新吸格子：
            // 一整列往上跳、压到菜单栏下面，窗口关了又跳回来。Mac 排法下一直保持关着（便宜的检查，每次都看）
            try
            {
                bool autoArr = (GetWindowLong(lv, -16) & 0x0100) != 0;
                bool snapGrid = ((long)SendMessage(lv, 0x1037 /* LVM_GETEXTENDEDLISTVIEWSTYLE */, IntPtr.Zero, IntPtr.Zero) & 0x00080000) != 0;
                if (autoArr || snapGrid) snap = DisableDesktopSnap(lv);
            }
            catch { }

            var pb = System.Windows.Forms.Screen.PrimaryScreen.Bounds;
            int spacing = (int)SendMessage(lv, 0x1033 /* LVM_GETITEMSPACING */, IntPtr.Zero, IntPtr.Zero);
            int cellW = Math.Max(64, spacing & 0xFFFF);
            int cellH = Math.Max(64, (spacing >> 16) & 0xFFFF);
            // 和 macOS 一样：第一个图标离菜单栏、离屏幕右边的空隙差不多（实测：上 18、右 22；右边多一点给长文件名留地方）。
            // 图标在格子里水平居中、上面约 5px 内边距；「中等图标」48px 里看得见的部分约 40px（2560×1440 / 100% 实测校准过）
            double ui = Math.Max(1.0, topPx / 24.0);
            int visW = (int)Math.Round(40 * ui);
            int startY = pb.Top + topPx + (int)Math.Round(18 * ui) - (int)Math.Round(5 * ui);
            int rightX = pb.Right - (int)Math.Round(7 * ui) + (cellW - visW) / 2;
            int maxRows = Math.Max(1, (pb.Bottom - bottomPx - startY) / cellH);
            // 这个格子（图标 + 文件名）和哪个小组件重叠：跳过（留 8px 空隙，和 macOS 一样不贴着小组件）
            Func<int, int, bool> blocked = (tx, ty) =>
            {
                if (avoid == null) return false;
                foreach (var a in avoid)
                    if (tx < a[2] + 8 && tx + cellW > a[0] - 8 && ty < a[3] + 8 && ty + cellH > a[1] - 8) return true;
                return false;
            };

            uint pid;
            GetWindowThreadProcessId(lv, out pid);
            IntPtr hProc = OpenProcess(0x0008 | 0x0010 | 0x0020, false, pid);
            if (hProc == IntPtr.Zero) return 0;
            IntPtr remote = VirtualAllocEx(hProc, IntPtr.Zero, (UIntPtr)1024, 0x1000 | 0x2000, 0x04);
            int moved = 0;
            try
            {
                if (remote == IntPtr.Zero) return 0;
                RECT lvRect;
                GetWindowRect(lv, out lvRect);
                byte[] buf = new byte[8];
                IntPtr read;
                int ox = 0, oy = 0;
                SendMessage(lv, 0x1029 /* LVM_GETORIGIN */, IntPtr.Zero, remote);
                if (ReadProcessMemory(hProc, remote, buf, 8, out read)) { ox = BitConverter.ToInt32(buf, 0); oy = BitConverter.ToInt32(buf, 4); }

                var sx = new int[count];
                var sy = new int[count];
                for (int i = 0; i < count; i++)
                {
                    SendMessage(lv, 0x1010 /* LVM_GETITEMPOSITION */, new IntPtr(i), remote);
                    ReadProcessMemory(hProc, remote, buf, 8, out read);
                    sx[i] = BitConverter.ToInt32(buf, 0) - ox + lvRect.Left;
                    sy[i] = BitConverter.ToInt32(buf, 4) - oy + lvRect.Top;
                }

                // macOS 的桌面图标都在主显示器（有菜单栏那块）上：整体重排时（启动、图标数变了、选了整理方式）副屏上的也一起排回来；
                // 平时只看主屏上的有没有压到菜单栏（用户自己拖到副屏的不会被马上拉回）
                // 所有格子：先是不碰小组件的，再是碰到的（空格子不够时才用，不会把图标排到屏幕外面去）
                var cells = new List<int[]>();
                var spill = new List<int[]>();
                for (int col = 0; ; col++)
                {
                    int tx0 = rightX - cellW * (col + 1);
                    if (tx0 < pb.Left) break;
                    for (int row = 0; row < maxRows; row++)
                    {
                        int ty0 = startY + cellH * row;
                        (blocked(tx0, ty0) ? spill : cells).Add(new[] { tx0, ty0 });
                    }
                }
                int freeCells = cells.Count;
                cells.AddRange(spill);
                // 所有图标的名字：和上次比，认出新出现的（粘贴、新建、下载到桌面）
                var names = new string[count];
                for (int i = 0; i < count; i++) names[i] = ReadItemText(lv, hProc, remote, i);
                HashSet<string> prevNames = null;
                try { if (System.IO.File.Exists(DeskNamesFile())) prevNames = new HashSet<string>(System.IO.File.ReadAllLines(DeskNamesFile(), System.Text.Encoding.UTF8)); } catch { }
                bool namesSame = prevNames != null && prevNames.Count == count;
                if (namesSame) foreach (var nm in names) if (!prevNames.Contains(nm)) { namesSame = false; break; }
                if (!namesSame) { try { System.IO.File.WriteAllLines(DeskNamesFile(), names, System.Text.Encoding.UTF8); } catch { } }

                HashSet<string> freshNames = new HashSet<string>();
                if (prevNames != null) foreach (var nm in names) if (!prevNames.Contains(nm)) freshNames.Add(nm);
                var mine = new List<int>();
                int cnt = count; // out 参数不能在 lambda 里用

                // ---- 和 macOS 一样记住每个图标的位置：MacGlass 重开、资源管理器重启、刷新以后都放回原处 ----
                var saved = LoadDeskPositions(posFile);
                // 资源管理器重启过（桌面列表换了一个）：它会按自己的记录重新摆，当成「启动」放回我们记下的位置
                bool lvChanged = false;
                try
                {
                    string lvf = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "macglass-desk-lv.txt");
                    string cur = lv.ToInt64().ToString();
                    string old = System.IO.File.Exists(lvf) ? System.IO.File.ReadAllText(lvf).Trim() : "";
                    if (old != cur) { lvChanged = old.Length > 0; System.IO.File.WriteAllText(lvf, cur); }
                }
                catch { }
                var vs = System.Windows.Forms.SystemInformation.VirtualScreen;
                Func<int, bool> onPrimary = (i) => sx[i] + cellW / 2 >= pb.Left && sx[i] + cellW / 2 < pb.Right && sy[i] + cellH / 2 >= pb.Top && sy[i] + cellH / 2 < pb.Bottom;
                Func<int, int, bool> okSpot = (x, y) =>
                {
                    if (x + cellW / 2 < vs.Left || x + cellW / 2 >= vs.Right || y + cellH / 2 < vs.Top || y + cellH / 2 >= vs.Bottom) return false;
                    bool prim = x + cellW / 2 >= pb.Left && x + cellW / 2 < pb.Right && y + cellH / 2 >= pb.Top && y + cellH / 2 < pb.Bottom;
                    // 和 macOS 一样桌面哪里都能放，程序坞后面也行（以前底部整条不让放，拖过去会弹回上面）；只是不能出屏幕、不能压到菜单栏下面。
                    // bottomPx 只管自动排列（新图标从上往下排时不排到程序坞那一行）
                    if (prim && (y < startY - 2 || y + cellH > pb.Bottom + cellH / 4 || x < pb.Left - cellW / 4 || x + cellW > pb.Right + cellW / 4)) return false;
                    if (prim && blocked(x, y)) return false;
                    return true;
                };
                // 用户点「整理」「整理方式」时图标滑到新位置（和访达一样），不是一下跳过去：先只记下要去哪，算完一起播
                bool animMoves = false;
                var animFrom = new Dictionary<int, int[]>();
                Func<int, int, int, bool> moveTo = (i, x, y) =>
                {
                    if (Math.Abs(x - sx[i]) <= 2 && Math.Abs(y - sy[i]) <= 2) return false;
                    if (animMoves)
                    {
                        if (!animFrom.ContainsKey(i)) animFrom[i] = new[] { sx[i], sy[i] };
                        sx[i] = x; sy[i] = y;
                        return true;
                    }
                    if (!SetItemPos(lv, hProc, remote, i, x - lvRect.Left + ox, y - lvRect.Top + oy)) return false;
                    sx[i] = x; sy[i] = y;
                    return true;
                };
                // 已经放好的图标占的地方（两个图标中心离得比 0.6 格还近就算叠在一起）
                var placed = new List<int[]>();
                Func<int, int, bool> clash = (x, y) =>
                {
                    foreach (var q in placed) if (Math.Abs(q[0] - x) < cellW * 0.6 && Math.Abs(q[1] - y) < cellH * 0.6) return true;
                    return false;
                };
                // 离 (x, y) 最近的空格子（先找不碰小组件的）
                Func<int, int, int> nearestFree = (x, y) =>
                {
                    int best = -1; long bestD = long.MaxValue;
                    for (int pass = 0; pass < 2 && best < 0; pass++)
                        for (int c = pass == 0 ? 0 : freeCells; c < (pass == 0 ? freeCells : cells.Count); c++)
                        {
                            if (clash(cells[c][0], cells[c][1])) continue;
                            long dx = cells[c][0] - x, dy = cells[c][1] - y, d = dx * dx + dy * dy;
                            if (d < bestD) { bestD = d; best = c; }
                        }
                    return best;
                };
                // 看起来的顺序：从右往左第几列、从上往下第几行
                Comparison<int> readingOrder = (a2, b2) =>
                {
                    int ca = (int)Math.Round((rightX - cellW - sx[a2]) / (double)cellW);
                    int cb = (int)Math.Round((rightX - cellW - sx[b2]) / (double)cellW);
                    if (ca != cb) return ca.CompareTo(cb);
                    return sy[a2].CompareTo(sy[b2]);
                };
                // 「整理」：每个图标吸到离它最近的格子，相对位置不变（访达的「整理」）；onlyBad=true 只挪压到菜单栏 / 小组件下面、或叠在一起的
                Func<bool, bool, int> cleanUp = (onlyBad, gridOnly) =>
                {
                    int mv = 0;
                    var order = new List<int>();
                    for (int i = 0; i < cnt; i++) if (onPrimary(i)) order.Add(i); else placed.Add(new[] { sx[i], sy[i] });
                    order.Sort(readingOrder);
                    var todo = new List<int>();
                    foreach (int i in order)
                    {
                        bool onCell = false;
                        for (int c = 0; c < freeCells; c++) if (Math.Abs(cells[c][0] - sx[i]) <= 2 && Math.Abs(cells[c][1] - sy[i]) <= 2) { onCell = true; break; }
                        bool fine = okSpot(sx[i], sy[i]) && !clash(sx[i], sy[i]) && (onCell || (onlyBad && !gridOnly));
                        if (fine) placed.Add(new[] { sx[i], sy[i] }); else todo.Add(i);
                    }
                    foreach (int i in todo)
                    {
                        int c = nearestFree(sx[i], sy[i]);
                        if (c < 0) { placed.Add(new[] { sx[i], sy[i] }); continue; }
                        if (moveTo(i, cells[c][0], cells[c][1])) mv++;
                        placed.Add(new[] { sx[i], sy[i] });
                    }
                    return mv;
                };

                // 启动、刷新、工作区变了、资源管理器重启：放回记下的位置。还没记过位置的老用户：现在的位置就当记下的（不整体重排）
                bool restoreCase = (lastCount < 0 || lvChanged) && (saved.Count > 0 || prevNames != null);
                bool keepSort = sortBy.StartsWith("keep-");
                string sortKey = keepSort ? sortBy.Substring(5) : sortBy;
                bool fullRelayout = false;
                if (sortKey == "cleanup" || (sortKey == "grid" && !restoreCase))
                {
                    // 整理 / 排序方式「对齐网格」
                    snap = DisableDesktopSnap(lv);
                    animMoves = sortKey == "cleanup";
                    moved = cleanUp(false, true);
                    needed = moved > 0;
                }
                else if (sortKey.Length > 0 && sortKey != "grid")
                {
                    // 整理方式 / 排序方式（名称、种类…）：按顺序重排；「排序方式」一直保持，只有顺序不对时才动
                    fullRelayout = true;
                }
                else if (restoreCase)
                {
                    // 启动、刷新、工作区变了、资源管理器重启：放回记下的位置；没记过的、位置不合适的就近找空格子
                    var used = new HashSet<string>();
                    var rest = new List<int>();
                    for (int i = 0; i < count; i++)
                    {
                        int[] sv;
                        if (!used.Contains(names[i]) && saved.TryGetValue(names[i], out sv))
                        {
                            int tx = pb.Right - sv[0], ty = pb.Top + sv[1];
                            if (okSpot(tx, ty) && !clash(tx, ty))
                            {
                                used.Add(names[i]);
                                if (moveTo(i, tx, ty)) moved++;
                                placed.Add(new[] { tx, ty });
                                continue;
                            }
                        }
                        rest.Add(i);
                    }
                    rest.Sort(readingOrder);
                    foreach (int i in rest)
                    {
                        if (okSpot(sx[i], sy[i]) && !clash(sx[i], sy[i])) { placed.Add(new[] { sx[i], sy[i] }); continue; }
                        int c = nearestFree(sx[i], sy[i]);
                        if (c >= 0 && moveTo(i, cells[c][0], cells[c][1])) moved++;
                        placed.Add(new[] { sx[i], sy[i] });
                    }
                    if (moved > 0) snap = DisableDesktopSnap(lv);
                    needed = moved > 0;
                }
                else if (lastCount < 0 || prevNames == null)
                {
                    // 第一次用（还没记过位置）：和 macOS 一样从右上角排一遍
                    fullRelayout = true;
                }
                else
                {
                    // 平时：新出现的图标放到右键的位置附近（或右上角往下第一个空位）；以前记过位置的同名图标放回原处；别的一个都不动
                    var fresh = new List<int>();
                    for (int i = 0; i < count; i++) if (freshNames.Contains(names[i])) fresh.Add(i);
                    if (fresh.Count > 0 && fresh.Count <= 40)
                    {
                        snap = DisableDesktopSnap(lv);
                        var freshSet = new HashSet<int>(fresh);
                        for (int i = 0; i < count; i++) if (!freshSet.Contains(i)) placed.Add(new[] { sx[i], sy[i] });
                        bool usePin = pinX != int.MinValue && pinX >= pb.Left && pinX < pb.Right && pinY >= pb.Top && pinY < pb.Bottom;
                        foreach (int i in fresh)
                        {
                            int[] sv; int tx, ty; bool viaSaved = false;
                            if (saved.TryGetValue(names[i], out sv) && okSpot(pb.Right - sv[0], pb.Top + sv[1]) && !clash(pb.Right - sv[0], pb.Top + sv[1])) { tx = pb.Right - sv[0]; ty = pb.Top + sv[1]; viaSaved = true; }
                            else
                            {
                                int c = usePin ? nearestFree(pinX - cellW / 2, pinY - cellH / 2) : -1;
                                if (c < 0) for (int k = 0; k < cells.Count; k++) if (!clash(cells[k][0], cells[k][1])) { c = k; break; }
                                if (c < 0) break;
                                tx = cells[c][0]; ty = cells[c][1];
                            }
                            string from = sx[i] + "," + sy[i];
                            if (moveTo(i, tx, ty)) moved++;
                            placed.Add(new[] { tx, ty });
                            LastPlaced.Add(new Dictionary<string, object> { { "name", names[i] }, { "x", tx }, { "y", ty }, { "from", from }, { "pin", usePin && !viaSaved }, { "saved", viaSaved } });
                        }
                        needed = true;
                    }
                    // 压到菜单栏 / 小组件下面、或者叠在一起的：只把这几个挪到最近的空格子（不再整体重排）
                    if (fresh.Count == 0)
                    {
                        placed.Clear();
                        int mv = cleanUp(true, false);
                        if (mv > 0) { snap = DisableDesktopSnap(lv); moved += mv; needed = true; }
                    }
                    // 「排序方式：对齐网格」：拖开的图标吸回格子
                    if (keepSort && sortKey == "grid") { placed.Clear(); moved += cleanUp(false, true); }
                }

                if (fullRelayout)
                {
                    for (int i = 0; i < count; i++) mine.Add(i);
                    mine.Sort(readingOrder);
                    if (sortKey.Length > 0)
                    {
                        // 和访达「整理方式」一样：名称/种类升序，日期/大小新的、大的在前
                        var files = new Dictionary<int, string>();
                        foreach (int i in mine) files[i] = FindDesktopFile(names[i]);
                        var cmpName = StringComparer.Create(System.Globalization.CultureInfo.CurrentCulture, true);
                        Func<int, bool> isDir = (i) => files[i].Length > 0 && System.IO.Directory.Exists(files[i]);
                        Func<int, string> kind = (i) => isDir(i) ? "" : System.IO.Path.GetExtension(files[i]).ToLowerInvariant();
                        Func<int, DateTime> mtime = (i) => { try { return files[i].Length == 0 ? DateTime.MinValue : System.IO.File.GetLastWriteTime(files[i]); } catch { return DateTime.MinValue; } };
                        Func<int, DateTime> ctime = (i) => { try { return files[i].Length == 0 ? DateTime.MinValue : System.IO.File.GetCreationTime(files[i]); } catch { return DateTime.MinValue; } };
                        Func<int, long> size = (i) => { try { return files[i].Length == 0 || isDir(i) ? -1 : new System.IO.FileInfo(files[i]).Length; } catch { return -1; } };
                        mine.Sort((a2, b2) =>
                        {
                            int r = 0;
                            if (sortKey == "kind") r = string.CompareOrdinal(kind(a2), kind(b2));
                            else if (sortKey == "modified") r = mtime(b2).CompareTo(mtime(a2));
                            else if (sortKey == "created") r = ctime(b2).CompareTo(ctime(a2));
                            else if (sortKey == "size") r = size(b2).CompareTo(size(a2));
                            if (r == 0) r = cmpName.Compare(names[a2], names[b2]);
                            return r;
                        });
                    }
                    bool any = false;
                    for (int k = 0; k < mine.Count && cells.Count > 0; k++)
                    {
                        int[] cxy = cells[Math.Min(k, cells.Count - 1)];
                        if (Math.Abs(cxy[0] - sx[mine[k]]) > 2 || Math.Abs(cxy[1] - sy[mine[k]]) > 2) { any = true; break; }
                    }
                    if (any)
                    {
                        snap = DisableDesktopSnap(lv);
                        animMoves = sortKey.Length > 0 && !keepSort && lastCount >= 0 && prevNames != null; // 用户点的「整理方式」；第一次排不播
                        for (int k = 0; k < mine.Count && cells.Count > 0; k++)
                        {
                            int[] cxy = cells[Math.Min(k, cells.Count - 1)];
                            if (moveTo(mine[k], cxy[0], cxy[1])) moved++;
                        }
                    }
                    needed = any;
                }
                if (animFrom.Count > 0) AnimateIconMoves(lv, hProc, remote, animFrom, sx, sy, ox - lvRect.Left, oy - lvRect.Top);
                if (moved > 0) InvalidateRect(lv, IntPtr.Zero, true);
                // 记下现在每个图标的位置（用户拖过的也记）：下次放回这里
                SaveDeskPositions(posFile, saved, names, sx, sy, pb.Right, pb.Top);
            }
            finally
            {
                if (remote != IntPtr.Zero) VirtualFreeEx(hProc, remote, UIntPtr.Zero, 0x8000);
                CloseHandle(hProc);
            }
            return moved;
        }
    }
}
