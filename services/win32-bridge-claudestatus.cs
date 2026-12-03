using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Text;

namespace MacGlassBridge
{
    // Claude Code 的状态栏命令（用户在灵动岛 AI 页点「连接 Claude Code」后才会用上）：
    //   win32-bridge.exe claude-status "<MacGlass 数据目录\ai>"
    // Claude Code 每次刷新状态栏都会把一段 JSON 从标准输入传进来，这里只把 rate_limits（5 小时 / 每周额度）存到 claude-raw.json，
    // 别的（工作目录、会话等）不存。用户原来有自己的状态栏命令的话（claude-orig.json 里记着），把同样的输入转给它、原样输出它的结果。
    partial class Program
    {
        static readonly bool _claudeStatusReg = AddCommandHandler(ClaudeStatusCommand);

        static bool ClaudeStatusCommand(string[] args)
        {
            if (args.Length < 1 || args[0] != "claude-status") return false;
            string dir = args.Length > 1 ? args[1] : "";
            string input = "";
            try
            {
                using (var stdin = Console.OpenStandardInput())
                using (var sr = new StreamReader(stdin, new UTF8Encoding(false)))
                    input = sr.ReadToEnd();
            }
            catch { }
            Dictionary<string, object> j = null;
            try { j = Json.DeserializeObject(input) as Dictionary<string, object>; } catch { }
            try
            {
                if (j != null && j.ContainsKey("rate_limits") && !string.IsNullOrEmpty(dir))
                {
                    Directory.CreateDirectory(dir);
                    var keep = new Dictionary<string, object>
                    {
                        { "at", (long)(DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalMilliseconds },
                        { "rate_limits", j["rate_limits"] },
                    };
                    string tmp = Path.Combine(dir, "claude-raw.json.tmp");
                    File.WriteAllText(tmp, Json.Serialize(keep), new UTF8Encoding(false));
                    string dst = Path.Combine(dir, "claude-raw.json");
                    if (File.Exists(dst)) File.Delete(dst);
                    File.Move(tmp, dst);
                }
            }
            catch { }

            var stdout = Console.OpenStandardOutput();
            Action<string> write = (s) => { var b = new UTF8Encoding(false).GetBytes(s); stdout.Write(b, 0, b.Length); stdout.Flush(); };
            // 用户原来的状态栏命令：照常跑，输出原样交回给 Claude Code
            string orig = "";
            try
            {
                string f = Path.Combine(dir, "claude-orig.json");
                if (File.Exists(f))
                {
                    var o = Json.DeserializeObject(File.ReadAllText(f, Encoding.UTF8)) as Dictionary<string, object>;
                    if (o != null && o.ContainsKey("command")) orig = Convert.ToString(o["command"]);
                }
            }
            catch { }
            if (!string.IsNullOrWhiteSpace(orig))
            {
                try
                {
                    var psi = new ProcessStartInfo("cmd.exe", "/d /s /c \"" + orig + "\"")
                    {
                        UseShellExecute = false, RedirectStandardInput = true, RedirectStandardOutput = true, CreateNoWindow = true,
                        StandardOutputEncoding = new UTF8Encoding(false),
                    };
                    using (var p = Process.Start(psi))
                    {
                        var inb = new UTF8Encoding(false).GetBytes(input);
                        p.StandardInput.BaseStream.Write(inb, 0, inb.Length);
                        p.StandardInput.Close();
                        string outp = p.StandardOutput.ReadToEnd();
                        p.WaitForExit(5000);
                        write(outp);
                    }
                    return true;
                }
                catch { }
            }
            // 没有原来的命令：显示模型名 + 额度
            string line = "Claude";
            try
            {
                var model = j != null && j.ContainsKey("model") ? j["model"] as Dictionary<string, object> : null;
                if (model != null && model.ContainsKey("display_name")) line = Convert.ToString(model["display_name"]);
                var rl = j != null && j.ContainsKey("rate_limits") ? j["rate_limits"] as Dictionary<string, object> : null;
                Func<string, string> pct = (k) =>
                {
                    var w = rl != null && rl.ContainsKey(k) ? rl[k] as Dictionary<string, object> : null;
                    if (w == null || !w.ContainsKey("used_percentage")) return "";
                    return Math.Round(Convert.ToDouble(w["used_percentage"], System.Globalization.CultureInfo.InvariantCulture)) + "%";
                };
                string h5 = pct("five_hour"), wk = pct("seven_day");
                if (h5 != "") line += "  5h " + h5;
                if (wk != "") line += "  7d " + wk;
            }
            catch { }
            write(line);
            return true;
        }
    }
}
