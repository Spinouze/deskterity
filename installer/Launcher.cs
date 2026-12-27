using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("Deskterity")]
[assembly: AssemblyProduct("Deskterity")]

/// Starts Deskterity without a console, and stays until it has finished.
static class Launcher
{
    [STAThread]
    static int Main(string[] args)
    {
        string root = AppDomain.CurrentDomain.BaseDirectory;
        string node = Path.Combine(root, "runtime", "node.exe");
        string app = Path.Combine(root, "app");
        // The installer looks for this name, so that it never replaces files in use.
        using (new Mutex(false, "DeskterityIsRunning"))
        {
            try
            {
                var start = new ProcessStartInfo(node, "\"" + Path.Combine(app, "server", "index.ts") + "\" --window" + (Array.IndexOf(args, "--background") < 0 ? "" : " --background"))
                {
                    WorkingDirectory = app,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                };
                using (Process process = Process.Start(start))
                {
                    process.WaitForExit();
                    return process.ExitCode;
                }
            }
            catch (Exception error)
            {
                MessageBox.Show(
                    "Deskterity n'a pas pu démarrer. Réinstalle-le, puis réessaie.\n" +
                    "Deskterity could not start. Install it again, then retry.\n\n" + error.Message,
                    "Deskterity", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return 1;
            }
        }
    }
}
