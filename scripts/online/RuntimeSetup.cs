using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Reflection;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

// Runs from the temporary NSIS plug-in directory before the old version is
// removed. Only the build-time resource can specify URLs, hashes and filenames.
internal static class RuntimeSetup {
    static readonly string Root = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "runtime");
    static readonly CancellationTokenSource Stop = new CancellationTokenSource();

    static async Task Fetch(string[] part, Action<string> status) {
        string label = part[0], url = part[1], checksum = part[2];
        var request = WebRequest.CreateHttp(url);
        request.UserAgent = "Videotape-Windows-Setup";
        var token = Stop.Token;
        var watch = Stopwatch.StartNew();
        status("Downloading " + label + "...");
        using (token.Register(request.Abort))
        using (var response = await request.GetResponseAsync())
        using (var input = response.GetResponseStream())
        using (var file = new FileStream(Path.Combine(Root, label + ".tmp"), FileMode.CreateNew,
                FileAccess.ReadWrite, FileShare.None, 65536, FileOptions.DeleteOnClose)) {
            if (response.ResponseUri.Scheme != "https") throw new IOException("HTTPS is required.");
            var buffer = new byte[65536];
            int count;
            while ((count = await input.ReadAsync(buffer, 0, buffer.Length, token)) > 0) {
                file.Write(buffer, 0, count);
                if (file.Length > 268435456) throw new IOException("Unexpected download size.");
                if (watch.ElapsedMilliseconds > 150) {
                    status(String.Format("Downloading {0}   {1:N1} MB", label, file.Length / 1048576.0));
                    watch.Restart();
                }
            }
            status("Verifying " + label + "...");
            await Task.Run(() => {
                file.Position = 0;
                using (var hash = SHA256.Create()) {
                    string digest = BitConverter.ToString(hash.ComputeHash(file)).Replace("-", "");
                    if (!String.Equals(digest, checksum, StringComparison.OrdinalIgnoreCase))
                        throw new IOException("SHA-256 mismatch for " + label);
                }
                token.ThrowIfCancellationRequested();
                file.Position = 0;
                if (part.Length == 4) {
                    Save(file, part[3]);
                    return;
                }
                using (var archive = new ZipArchive(file, ZipArchiveMode.Read, true)) {
                    for (int i = 3; i < part.Length; i += 2) {
                        token.ThrowIfCancellationRequested();
                        var entry = archive.GetEntry(part[i]);
                        if (entry == null) throw new IOException("Missing entry " + part[i]);
                        using (var stream = entry.Open()) Save(stream, part[i + 1]);
                    }
                }
            }, token);
        }
    }

    static void Save(Stream input, string name) {
        var path = Path.Combine(Root, name);
        Directory.CreateDirectory(Path.GetDirectoryName(path));
        using (var output = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            input.CopyTo(output);
    }

    static async Task Download(Action<string> status) {
        ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
        Stop.CancelAfter(TimeSpan.FromMinutes(30));
        Directory.CreateDirectory(Root);
        using (var plan = new StreamReader(Assembly.GetExecutingAssembly().GetManifestResourceStream("Downloads"))) {
            string line;
            while ((line = plan.ReadLine()) != null) await Fetch(line.Split('\t'), status);
        }
    }

    [STAThread]
    static int Main(string[] args) {
        if (args.Length == 1 && args[0] == "/quiet") {
            try { Download(Console.WriteLine).GetAwaiter().GetResult(); return 0; }
            catch (Exception e) { Console.Error.WriteLine(e); return 1; }
        }
        Application.EnableVisualStyles();
        var form = new Form { Text = "Videotape Setup", Width = 460, Height = 175, MaximizeBox = false,
            StartPosition = FormStartPosition.CenterScreen, FormBorderStyle = FormBorderStyle.FixedDialog };
        var status = new Label { Left = 20, Top = 18, Width = 405, Height = 24 };
        var progress = new ProgressBar { Left = 20, Top = 49, Width = 405, Height = 15,
            Style = ProgressBarStyle.Marquee };
        var cancel = new Button { Text = "Cancel", Left = 337, Top = 84, Width = 88, Height = 27 };
        int result = 1;
        bool finished = false;
        cancel.Click += (s, e) => form.Close();
        form.FormClosing += (s, e) => {
            if (!finished) { e.Cancel = true; cancel.Enabled = false; Stop.Cancel(); }
        };
        form.Controls.AddRange(new Control[] { status, progress, cancel });
        form.Shown += async (s, e) => {
            try { await Download(text => status.Text = text); result = 0; }
            catch (Exception error) {
                if (cancel.Enabled) MessageBox.Show(form, "Could not prepare the media tools. Check your connection and try again.\n\n"
                    + error.Message, form.Text, MessageBoxButtons.OK, MessageBoxIcon.Error);
            } finally { finished = true; form.Close(); }
        };
        Application.Run(form);
        return result;
    }
}
