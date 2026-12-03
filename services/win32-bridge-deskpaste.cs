using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

namespace MacGlassBridge
{
    // 桌面右键菜单的「粘贴」：把剪贴板里复制 / 剪切的文件放到桌面（用 Windows 自己的复制，重名自动改名、大文件有进度条、能撤销）。
    // desktop-paste            → {"ok":true,"count":N,"move":bool}
    // desktop-paste check      → {"ok":true,"has":bool}（菜单打开时决定「粘贴」能不能点）
    // 摆到哪里由 desktop-mac-layout 的「新图标放到右键位置附近」负责
    partial class Program
    {
        static readonly bool _deskPasteReg = AddCommandHandler(DeskPasteCommand);

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        struct SHFILEOPSTRUCTW
        {
            public IntPtr hwnd; public uint wFunc;
            [MarshalAs(UnmanagedType.LPWStr)] public string pFrom;
            [MarshalAs(UnmanagedType.LPWStr)] public string pTo;
            public ushort fFlags; public bool fAnyOperationsAborted; public IntPtr hNameMappings;
            [MarshalAs(UnmanagedType.LPWStr)] public string lpszProgressTitle;
        }
        [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern int SHFileOperationW(ref SHFILEOPSTRUCTW op);

        static bool DeskPasteCommand(string[] args)
        {
            if (args.Length < 1 || args[0] != "desktop-paste") return false;
            bool checkOnly = args.Length > 1 && args[1] == "check";
            var files = new List<string>();
            bool move = false;
            string err = "";
            var t = new System.Threading.Thread(() =>
            {
                try
                {
                    var data = System.Windows.Forms.Clipboard.GetDataObject();
                    if (data != null && data.GetDataPresent(System.Windows.Forms.DataFormats.FileDrop))
                    {
                        var list = data.GetData(System.Windows.Forms.DataFormats.FileDrop) as string[];
                        if (list != null) files.AddRange(list);
                        // 剪切：Preferred DropEffect = 2（移动）
                        var eff = data.GetData("Preferred DropEffect") as System.IO.MemoryStream;
                        if (eff != null && eff.Length >= 4) { var b = new byte[4]; eff.Read(b, 0, 4); move = (BitConverter.ToInt32(b, 0) & 2) != 0; }
                    }
                }
                catch (Exception ex) { err = ex.Message; }
            });
            t.SetApartmentState(System.Threading.ApartmentState.STA);
            t.Start();
            t.Join(3000);
            if (checkOnly)
            {
                Console.WriteLine(Json.Serialize(new Dictionary<string, object> { { "ok", true }, { "has", files.Count > 0 } }));
                return true;
            }
            if (files.Count == 0)
            {
                Console.WriteLine(Json.Serialize(new Dictionary<string, object> { { "ok", false }, { "error", err.Length > 0 ? err : "no files" } }));
                return true;
            }
            string desk = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
            // 本来就在桌面上的文件「复制再粘贴」：Windows 会自动起名「xx - 副本」
            var op = new SHFILEOPSTRUCTW
            {
                wFunc = move ? 1u /* FO_MOVE */ : 2u /* FO_COPY */,
                pFrom = string.Join("\0", files) + "\0\0",
                pTo = desk + "\0\0",
                fFlags = (ushort)(0x0008 /* FOF_RENAMEONCOLLISION */ | 0x0040 /* FOF_ALLOWUNDO */),
            };
            int rc = SHFileOperationW(ref op);
            // 剪切的文件挪走以后清掉剪贴板（和资源管理器一样，不能再粘第二次）
            if (rc == 0 && move)
            {
                var c = new System.Threading.Thread(() => { try { System.Windows.Forms.Clipboard.Clear(); } catch { } });
                c.SetApartmentState(System.Threading.ApartmentState.STA); c.Start(); c.Join(2000);
            }
            Console.WriteLine(Json.Serialize(new Dictionary<string, object> { { "ok", rc == 0 && !op.fAnyOperationsAborted }, { "count", files.Count }, { "move", move }, { "rc", rc } }));
            return true;
        }
    }
}
