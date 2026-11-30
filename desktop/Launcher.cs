using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("GraphMind AI")]
[assembly: AssemblyProduct("GraphMind AI")]
[assembly: AssemblyDescription("GraphMind AI Windows desktop launcher")]

internal static class Launcher
{
    [STAThread]
    private static void Main()
    {
        try
        {
            string local = Environment.GetEnvironmentVariable("LOCALAPPDATA")
                ?? Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            string root = Path.Combine(local, "GraphMind AI", "runtime");
            Directory.CreateDirectory(root);
            var assembly = Assembly.GetExecutingAssembly();
            string id;
            using (var resource = assembly.GetManifestResourceStream("GraphMind.Payload"))
            using (var hash = SHA256.Create())
                id = BitConverter.ToString(hash.ComputeHash(resource)).Replace("-", "").Substring(0, 24);
            string destination = Path.Combine(root, id);
            string executable = Path.Combine(destination, "electron.exe");
            string mutexName = "Local\\GraphMindAI-" + id;
            using (var mutex = new Mutex(false, mutexName))
            {
                try { mutex.WaitOne(); }
                catch (AbandonedMutexException) { }
                try
                {
                    if (!File.Exists(executable))
                        ExtractRuntime(assembly, root, destination);
                }
                finally { mutex.ReleaseMutex(); }
            }
            using (Process.Start(new ProcessStartInfo(executable) { WorkingDirectory = destination }))
            {
                // The Electron process owns the window and its lifetime.
            }
        }
        catch (Exception error)
        {
            MessageBox.Show("GraphMind AI could not start.\n\n" + error.Message,
                "GraphMind AI", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    private static void ExtractRuntime(Assembly assembly, string root, string destination)
    {
        string staging = Path.Combine(root, Guid.NewGuid().ToString("N"));
        string zip = staging + ".zip";
        try
        {
            using (var resource = assembly.GetManifestResourceStream("GraphMind.Payload"))
            using (var output = File.Create(zip))
                resource.CopyTo(output);
            ZipFile.ExtractToDirectory(zip, staging);
            // A previous extraction whose runtime was removed can be rebuilt.
            if (Directory.Exists(destination))
                Directory.Delete(destination, true);
            Directory.Move(staging, destination);
        }
        finally
        {
            if (File.Exists(zip)) File.Delete(zip);
            if (Directory.Exists(staging)) Directory.Delete(staging, true);
        }
    }
}
