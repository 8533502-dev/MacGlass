using System;
using System.Collections.Generic;
using System.IO;
using System.Threading;

namespace MacGlassBridge
{
    // 调度中心（Mission Control）：一次截好多个窗口，给全屏的窗口总览用
    //   capture-many <maxWidth> <hwnd1> <hwnd2> ...  -> [{hwnd, ok, path, rect:{left,top,right,bottom}}]
    //   window-rects <hwnd1> <hwnd2> ...             -> [{hwnd, ok, rect}]（只取位置，不截图，几十毫秒内返回，先把界面摆出来）
    partial class Program
    {
        static readonly bool _missionReg = AddCommandHandler(MissionCommand);

        static bool MissionCommand(string[] args)
        {
            if (args == null || args.Length == 0) return false;
            string cmd = args[0].ToLowerInvariant();
            if (cmd == "capture-many")
            {
                int maxW = 1280;
                if (args.Length > 1)
                {
                    int v;
                    if (int.TryParse(args[1], out v) && v >= 64 && v <= 7680) maxW = v;
                }
                var hwnds = new List<long>();
                for (int i = 2; i < args.Length; i++)
                {
                    long h;
                    if (long.TryParse(args[i], out h) && h != 0 && !hwnds.Contains(h)) hwnds.Add(h);
                }
                Console.WriteLine(Json.Serialize(CaptureMany(hwnds, maxW)));
                return true;
            }
            if (cmd == "window-rects")
            {
                var list = new List<Dictionary<string, object>>();
                for (int i = 1; i < args.Length; i++)
                {
                    long h;
                    if (!long.TryParse(args[i], out h) || h == 0) continue;
                    RECT vis = new RECT(), win;
                    IntPtr hWnd = new IntPtr(h);
                    bool ok = false;
                    if (!IsIconic(hWnd)) ok = GetVisibleRect(hWnd, out vis, out win);
                    var item = new Dictionary<string, object> { { "hwnd", h.ToString() }, { "ok", ok } };
                    if (ok) item["rect"] = RectJson(vis);
                    list.Add(item);
                }
                Console.WriteLine(Json.Serialize(list));
                return true;
            }
            return false;
        }

        // 每个窗口一个线程（PrintWindow 只和目标窗口的线程打交道，不同窗口之间互不影响），最多等 4.5 秒，
        // 卡住的（未响应的程序）当作失败，界面继续用旧缩略图
        static List<Dictionary<string, object>> CaptureMany(List<long> hwnds, int maxW)
        {
            int n = hwnds.Count;
            var ok = new bool[n];
            var rects = new RECT[n];
            var paths = new string[n];
            var threads = new List<Thread>();
            try { Directory.CreateDirectory(ThumbCacheDir); } catch { }

            for (int i = 0; i < n; i++)
            {
                int idx = i;
                IntPtr hWnd = new IntPtr(hwnds[i]);
                paths[i] = Path.Combine(ThumbCacheDir, "mc-" + hwnds[i].ToString() + ".jpg");
                if (IsHungAppWindow(hWnd)) continue;
                var t = new Thread(delegate ()
                {
                    try
                    {
                        RECT vis;
                        if (CaptureVisibleToFile(hWnd, paths[idx], maxW, out vis))
                        {
                            lock (ok) { rects[idx] = vis; ok[idx] = true; }
                        }
                    }
                    catch { }
                });
                t.IsBackground = true;
                t.Start();
                threads.Add(t);
            }

            DateTime deadline = DateTime.UtcNow.AddMilliseconds(4500);
            foreach (var t in threads)
            {
                int left = (int)(deadline - DateTime.UtcNow).TotalMilliseconds;
                if (left <= 0 || !t.Join(left)) break;
            }

            var result = new List<Dictionary<string, object>>();
            for (int i = 0; i < n; i++)
            {
                bool done;
                RECT r;
                lock (ok) { done = ok[i]; r = rects[i]; }
                var item = new Dictionary<string, object>
                {
                    { "hwnd", hwnds[i].ToString() },
                    { "ok", done },
                    { "path", done ? paths[i] : "" }
                };
                if (done) item["rect"] = RectJson(r);
                result.Add(item);
            }
            return result;
        }
    }
}
