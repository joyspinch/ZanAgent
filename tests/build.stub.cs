// Windows fixture for tests/build.safety.py. Only the compiler and packer are
// substituted. Git Bash runs the project's actual development build script.
using System;
using System.IO;
using System.Reflection;
using System.Text;
using System.Threading;

class BuildStub {
    static string Option(string[] args, string name) {
        int i = Array.IndexOf(args, name);
        if (i < 0 || i + 1 == args.Length) throw new ArgumentException(name);
        return args[i + 1];
    }

    static int Pack(string web, string output) {
        string root = Path.GetFullPath(web);
        var index = new StringBuilder();
        var blob = new MemoryStream();
        foreach (var file in Directory.GetFiles(root, "*", SearchOption.AllDirectories)) {
            string name = Path.GetFullPath(file).Substring(root.Length).Replace('\\', '/');
            byte[] bytes = File.ReadAllBytes(file);
            index.AppendFormat("index.Add(\"{0}\", new WebAssetEntry(\"{0}\", \"application/octet-stream\", {1}, {2}));\n",
                               name, blob.Length, bytes.Length);
            foreach (byte b in bytes) blob.WriteByte((byte)(b ^ 0xa5));
        }
        // PackWeb currently returns success without writing either output on empty input.
        if (blob.Length == 0 || Environment.GetEnvironmentVariable("FIXTURE_EMPTY_PACK") == "1") {
            Console.WriteLine("fixture: no pack output");
            return 0;
        }
        File.WriteAllText(output, index.ToString());
        File.WriteAllBytes(Path.Combine(Path.GetDirectoryName(output), "web_assets.bin"), blob.ToArray());
        return 0;
    }

    static int Main(string[] args) {
        string self = Assembly.GetExecutingAssembly().Location;
        if (args.Length == 2 && Directory.Exists(args[0])) return Pack(args[0], args[1]);
        if (Array.IndexOf(args, "--publish") >= 0) throw new Exception("Unexpected publish");
        string packages = Environment.GetEnvironmentVariable("FIXTURE_PACKAGES");
        if (!String.IsNullOrEmpty(packages) &&
            !String.Equals(Path.GetFullPath(Option(args, "--pkg-dir")), Path.GetFullPath(packages),
                           StringComparison.OrdinalIgnoreCase)) throw new Exception("Wrong package directory");
        string output = Option(args, "-o");
        if (args[0].EndsWith("PackWeb.zan")) {
            File.Copy(self, output, true);
            return 0;
        }
        string gate = Environment.GetEnvironmentVariable("FIXTURE_GATE");
        if (!String.IsNullOrEmpty(gate)) {
            File.WriteAllText(gate + ".ready", "compiler");
            for (int i = 0; i < 1500 && !File.Exists(gate + ".release"); ++i) Thread.Sleep(20);
            if (!File.Exists(gate + ".release")) throw new TimeoutException("compiler gate");
        }
        if (Environment.GetEnvironmentVariable("FIXTURE_FAIL") == "1") {
            File.WriteAllText(output, "partial compiler output");
            Console.Error.WriteLine("fixture: compiler failed after writing");
            return 17;
        }
        byte[] pack = File.ReadAllBytes(Option(args, "--embed").Split('=')[0]);
        using (var image = File.Create(output)) {
            byte[] header = Encoding.ASCII.GetBytes("fixture exe\n");
            image.Write(header, 0, header.Length);
            image.Write(pack, 0, pack.Length);
        }
        return 0;
    }
}
