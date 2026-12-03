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
                moved = MacDesktopLayout(topPx, bottomPx, sortBy.Length > 0 ? -1 : lastCount, sortBy, avoid, pinX, pinY, out count, out needed, out snap);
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

        // 上一次看到的桌面图标名字（用来认出哪些是新出现的）
        static List<object> LastPlaced = new List<object>();
        static string DeskNamesFile() { return System.IO.Path.Combine(System.IO.Path.GetTempPath(), "macglass-desk-names.txt"); }

        static int MacDesktopLayout(int topPx, int bottomPx, int lastCount, string sortBy, List<int[]> avoid, int pinX, int pinY, out int count, out bool needed, out string snap)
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
                bool overlap = false;
                for (int i = 0; i < count; i++)
                {
                    int cx = sx[i] + cellW / 2;
                    if (cx < pb.Left || cx >= pb.Right) continue;
                    if (lastCount >= 0 && freshNames.Contains(names[i])) continue; // 新出现的图标下面单独摆
                    if (sy[i] < startY - 2 && sy[i] > pb.Top - cellH) overlap = true;
                    if (count <= freeCells && blocked(sx[i], sy[i])) overlap = true; // 压在小组件下面了（空格子够才算，不然每次都重排）
                }
                // 只是多了几个图标（不是强制整理）：别的图标一个都不动，新的放到右键的位置附近，或者右上角往下第一个空位（和 macOS 一样）
                if (lastCount >= 0 && sortBy.Length == 0 && prevNames != null && !overlap)
                {
                    var fresh = new List<int>();
                    for (int i = 0; i < count; i++) if (!prevNames.Contains(names[i])) fresh.Add(i);
                    if (fresh.Count == 0 || fresh.Count > 40) { needed = false; return 0; }
                    needed = true;
                    snap = DisableDesktopSnap(lv);
                    var all = new List<int[]>(cells);
                    var taken = new bool[all.Count];
                    var freshSet = new HashSet<int>(fresh);
                    for (int i = 0; i < count; i++)
                    {
                        if (freshSet.Contains(i)) continue;
                        for (int c = 0; c < all.Count; c++)
                            if (Math.Abs(all[c][0] - sx[i]) < cellW / 2 && Math.Abs(all[c][1] - sy[i]) < cellH / 2) { taken[c] = true; break; }
                    }
                    bool usePin = pinX != int.MinValue && pinX >= pb.Left && pinX < pb.Right && pinY >= pb.Top && pinY < pb.Bottom;
                    foreach (int i in fresh)
                    {
                        int best = -1;
                        if (usePin)
                        {
                            long bestD = long.MaxValue;
                            for (int c = 0; c < freeCells; c++)
                            {
                                if (taken[c]) continue;
                                long dx = all[c][0] + cellW / 2 - pinX, dy = all[c][1] + cellH / 2 - pinY;
                                long d = dx * dx + dy * dy;
                                if (d < bestD) { bestD = d; best = c; }
                            }
                        }
                        else
                        {
                            for (int c = 0; c < all.Count; c++) if (!taken[c]) { best = c; break; }
                        }
                        if (best < 0) break;
                        taken[best] = true;
                        if (SetItemPos(lv, hProc, remote, i, all[best][0] - lvRect.Left + ox, all[best][1] - lvRect.Top + oy)) moved++;
                        LastPlaced.Add(new Dictionary<string, object> { { "name", names[i] }, { "x", all[best][0] }, { "y", all[best][1] }, { "from", sx[i] + "," + sy[i] }, { "pin", usePin } });
                    }
                    InvalidateRect(lv, IntPtr.Zero, true);
                    return moved;
                }

                needed = lastCount < 0 || lastCount != count || overlap;
                if (!needed) return 0;
                for (int i = 0; i < count; i++) mine.Add(i);

                snap = DisableDesktopSnap(lv);

                // 没指定整理方式：保持大致的现有顺序（按「从右往左第几列、从上往下第几行」）
                mine.Sort((a, b) =>
                {
                    int ca = (int)Math.Round((rightX - cellW - sx[a]) / (double)cellW);
                    int cb = (int)Math.Round((rightX - cellW - sx[b]) / (double)cellW);
                    if (ca != cb) return ca.CompareTo(cb);
                    return sy[a].CompareTo(sy[b]);
                });
                if (sortBy.Length > 0)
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
                    mine.Sort((a, b) =>
                    {
                        int r = 0;
                        if (sortBy == "kind") r = string.CompareOrdinal(kind(a), kind(b));
                        else if (sortBy == "modified") r = mtime(b).CompareTo(mtime(a));
                        else if (sortBy == "created") r = ctime(b).CompareTo(ctime(a));
                        else if (sortBy == "size") r = size(b).CompareTo(size(a));
                        if (r == 0) r = cmpName.Compare(names[a], names[b]);
                        return r;
                    });
                }

                for (int k = 0; k < mine.Count; k++)
                {
                    int i = mine[k];
                    // 从右上角一列一列往下排，碰到小组件的格子就跳过去
                    if (cells.Count == 0) break;
                    int[] cxy = cells[Math.Min(k, cells.Count - 1)];
                    int tx = cxy[0], ty = cxy[1];
                    if (Math.Abs(tx - sx[i]) <= 2 && Math.Abs(ty - sy[i]) <= 2) continue;
                    int vx = tx - lvRect.Left + ox;
                    int vy = ty - lvRect.Top + oy;
                    byte[] pt = new byte[8];
                    BitConverter.GetBytes(vx).CopyTo(pt, 0);
                    BitConverter.GetBytes(vy).CopyTo(pt, 4);
                    IntPtr wrote;
                    WriteProcessMemory(hProc, remote, pt, 8, out wrote);
                    SendMessage(lv, 0x1031 /* LVM_SETITEMPOSITION32 */, new IntPtr(i), remote);
                    moved++;
                }
                InvalidateRect(lv, IntPtr.Zero, true);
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
