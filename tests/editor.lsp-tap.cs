// Test-only tee. Record the native client's bytes before the real server can
// answer a barrier request. Each language server lifetime gets a separate file.
using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

class LspTap {
    // After a completed barrier the test can hold the next request in flight.
    // Use files in the private bin directory, never project-controlled names.
    static void WaitForRefresh(string folder) {
        string hold = Path.Combine(folder, "hold");
        if (!File.Exists(hold)) return;
        string marker = Path.Combine(folder, "ready.tmp");
        File.WriteAllText(marker, "ready");
        File.Move(marker, Path.Combine(folder, "waiting"));
        var timer = Stopwatch.StartNew();
        while (File.Exists(hold)) {
            if (timer.ElapsedMilliseconds > 5000) throw new TimeoutException("Refresh barrier");
            Thread.Sleep(5);
        }
    }

    // lsp-stall only. Bind one request before forwarding it, then delay only
    // its complete, unmodified reply. Other replies and notifications can pass.
    sealed class SymbolGate {
        readonly string folder, arm;
        volatile string target;
        Thread pending;
        public SymbolGate(string folder, string arm) { this.folder = folder; this.arm = arm; }
        static string Id(string json) {
            return Regex.Match(json, "\"id\"\\s*:\\s*(\\d+)").Groups[1].Value;
        }
        public void Observe(byte[] body) {
            if (target != null || !File.Exists(Path.Combine(folder, "symbol-arm"))) return;
            string json = Encoding.UTF8.GetString(body);
            if (Regex.IsMatch(json, "\"method\"\\s*:\\s*\"textDocument/documentSymbol\"") &&
                Regex.IsMatch(json, "\"uri\"\\s*:\\s*\"file:///[^\"\\r\\n]*/src/App\\.zan\"", RegexOptions.IgnoreCase)) {
                string id = Id(json);
                if (id.Length > 0) target = id;
            }
        }
        void Mark(string name, bool fallback) {
            string path = Path.Combine(folder, "symbol-" + name + ".json");
            long ms = (DateTime.UtcNow.Ticks - 621355968000000000L) / 10000;
            File.WriteAllText(path + ".tmp", "{\"id\":" + target + ",\"at\":" + ms +
                ",\"fallback\":" + (fallback ? "true" : "false") + "}");
            File.Move(path + ".tmp", path);
        }
        public bool Capture(Stream destination, byte[] prefix, byte[] body) {
            if (pending != null || target == null) return false;
            string json = Encoding.UTF8.GetString(body);
            if (Id(json) != target || !Regex.IsMatch(json, "\"result\"\\s*:\\s*\\[") ||
                !Regex.IsMatch(json, "\"name\"\\s*:\\s*\"StallAnchor\"")) return false;
            var clock = Stopwatch.StartNew();
            Mark("ready", false);
            pending = new Thread(() => {
                string release = Path.Combine(folder, "symbol-release");
                while (arm == "B" && !File.Exists(release) && clock.ElapsedMilliseconds < 4500) Thread.Sleep(5);
                lock (destination) {
                    Mark("released", arm == "B" && !File.Exists(release));
                    WriteFrame(destination, prefix, body);
                }
            });
            if (arm == "B") pending.Start();
            else {
                Mark("released", false);
                WriteFrame(destination, prefix, body);
            }
            return true;
        }
        public void Finish() { if (arm == "B" && pending != null) pending.Join(); }
    }

    static void WriteFrame(Stream destination, byte[] prefix, byte[] body) {
        lock (destination) {
            destination.Write(prefix, 0, prefix.Length);
            destination.Write(body, 0, body.Length);
            destination.Flush();
        }
    }

    // Only the optional fixtures parse full frames. The default tee stays byte-transparent.
    static void Relay(Stream source, Stream destination, string folder, SymbolGate gate, Stream log = null) {
        var header = new StringBuilder();
        for (;;) {
            int ch = source.ReadByte();
            if (ch < 0) return;
            header.Append((char)ch);
            if (header.Length > 8192) throw new InvalidDataException("Oversized header");
            if (ch != 10 || !header.ToString().EndsWith("\r\n\r\n")) continue;
            var match = Regex.Match(header.ToString(), @"(?i)Content-Length:\s*(\d+)");
            int size = int.Parse(match.Groups[1].Value);
            byte[] body = new byte[size];
            for (int offset = 0; offset < size;) {
                int count = source.Read(body, offset, size - offset);
                if (count == 0) throw new EndOfStreamException();
                offset += count;
            }
            string fixture = Path.Combine(folder, "references.json");
            if (gate == null && File.Exists(fixture)) {
                // Only the scripted references request is outstanding here.
                // Preserve the server id and never replace notifications/errors.
                string response = Encoding.UTF8.GetString(body);
                var id = Regex.Match(response, "\"id\"\\s*:\\s*(\\d+)");
                if (id.Success && Regex.IsMatch(response, "\"result\"\\s*:\\s*\\[")) {
                    body = Encoding.UTF8.GetBytes("{\"jsonrpc\":\"2.0\",\"id\":" +
                        id.Groups[1].Value + ",\"result\":" + File.ReadAllText(fixture) + "}");
                    header.Clear();
                    header.Append("Content-Length: " + body.Length + "\r\n\r\n");
                }
            }
            byte[] prefix = Encoding.ASCII.GetBytes(header.ToString());
            if (log != null) {
                WriteFrame(log, prefix, body);
                gate.Observe(body);
            }
            if (log != null || gate == null || !gate.Capture(destination, prefix, body))
                WriteFrame(destination, prefix, body);
            header.Clear();
        }
    }

    static int Main(string[] args) {
        string folder = AppDomain.CurrentDomain.BaseDirectory;
        string trace = Path.Combine(folder, Guid.NewGuid().ToString("N") + ".wire");
        var start = new ProcessStartInfo(Environment.GetEnvironmentVariable("TEST_REAL_ZAN_LSP"));
        start.UseShellExecute = false;
        start.CreateNoWindow = true;
        start.RedirectStandardInput = true;
        start.RedirectStandardOutput = true;
        foreach (string arg in args) {
            // The fixture supplies only switches and absolute directory names.
            if (arg.Contains("\"") || arg.EndsWith("\\")) throw new ArgumentException(arg);
            start.Arguments += " \"" + arg + "\"";
        }
        using (var log = new FileStream(trace, FileMode.CreateNew, FileAccess.Write, FileShare.Read))
        using (var server = Process.Start(start)) {
            var source = server.StandardOutput.BaseStream;
            var destination = Console.OpenStandardOutput();
            string arm = Environment.GetEnvironmentVariable("TEST_LSP_SYMBOL_ARM");
            var gate = arm == "A" || arm == "B" ? new SymbolGate(folder, arm) : null;
            var output = gate != null || Environment.GetEnvironmentVariable("TEST_LSP_REFERENCE_PROBE") == "1"
                ? System.Threading.Tasks.Task.Run(() => Relay(source, destination, folder, gate))
                : source.CopyToAsync(destination);
            var input = Console.OpenStandardInput();
            var pipe = server.StandardInput.BaseStream;
            byte[] buffer = new byte[16384];
            int size;
            if (gate != null) Relay(input, pipe, folder, gate, log);
            else while ((size = input.Read(buffer, 0, buffer.Length)) > 0) {
                log.Write(buffer, 0, size);
                log.Flush();
                WaitForRefresh(folder);
                pipe.Write(buffer, 0, size);
                pipe.Flush();
            }
            pipe.Close();
            output.GetAwaiter().GetResult();
            if (gate != null) gate.Finish();
            server.WaitForExit();
            return server.ExitCode;
        }
    }
}
