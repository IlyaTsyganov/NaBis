using System;
using System.Drawing;
using System.IO;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Web.WebView2.Core;

class NaBis : Form {
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    readonly Process host = new Process();
    readonly WebView2 web = new WebView2();
    readonly bool test;
    bool closing;
    string root = AppDomain.CurrentDomain.BaseDirectory;
    FormWindowState previous;
    [STAThread] static int Main(string[] args) {
        SetProcessDPIAware();
        Application.EnableVisualStyles();
        bool check = Array.IndexOf(args, "--self-test") >= 0;
        if (check) Environment.ExitCode = 1;
        Application.Run(new NaBis(check));
        return Environment.ExitCode;
    }
    NaBis(bool check) {
        test=check;
        Text = "На бис";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition = FormStartPosition.CenterScreen;
        AutoScaleMode = AutoScaleMode.Dpi;
        AutoScaleDimensions = new SizeF(96,96);
        var screen = Screen.PrimaryScreen.WorkingArea;
        ClientSize = new Size(Math.Min(1300, screen.Width-60), Math.Min(830,screen.Height-90));
        MinimumSize = new Size(620,450);
        BackColor = Color.FromArgb(17,17,20);
        Controls.Add(new Label { Text="на бис", ForeColor=Color.FromArgb(211,252,106),
            Font=new Font("Segoe UI", 30, FontStyle.Bold), Dock=DockStyle.Fill, TextAlign=ContentAlignment.MiddleCenter });
        if (test) { Opacity=0; ShowInTaskbar=false; }
        Shown += StartServer;
        FormClosing += StopServer;
    }
    void Fail(string message) {
        if (closing) return;
        if (!test) MessageBox.Show(this,message,"На бис");
        else Console.Error.WriteLine(message);
        Close();
    }
    async void Connect() {
        try {
            string profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"NaBis","WebView");
            if (test) profile=Path.Combine(Environment.GetEnvironmentVariable("NABIS_HOME"),"test-view");
            web.Dock=DockStyle.Fill;
            web.DefaultBackgroundColor=BackColor;
            Controls.Add(web);
            web.BringToFront();
            var options = new CoreWebView2EnvironmentOptions("--autoplay-policy=no-user-gesture-required");
            var env = await CoreWebView2Environment.CreateAsync(null,profile,options);
            if (closing) return;
            await web.EnsureCoreWebView2Async(env);
            var view=web.CoreWebView2;
            view.Settings.AreDevToolsEnabled=false;
            view.Settings.IsStatusBarEnabled=false;
            view.Settings.IsWebMessageEnabled=false;
            view.Settings.AreHostObjectsAllowed=false;
            view.NavigationStarting += delegate(object s, CoreWebView2NavigationStartingEventArgs e) {
                if (!e.Uri.StartsWith("http://127.0.0.1:8765/", StringComparison.Ordinal)) e.Cancel=true;
            };
            view.NewWindowRequested += delegate(object s, CoreWebView2NewWindowRequestedEventArgs e) {
                e.Handled=true;
                Uri uri;
                if (e.IsUserInitiated && Uri.TryCreate(e.Uri,UriKind.Absolute,out uri) && uri.Scheme=="https")
                    Process.Start(uri.AbsoluteUri);
            };
            view.ContainsFullScreenElementChanged += delegate {
                if(view.ContainsFullScreenElement) {
                    previous=WindowState;
                    WindowState=FormWindowState.Normal;
                    FormBorderStyle=FormBorderStyle.None;
                    WindowState=FormWindowState.Maximized;
                } else {
                    FormBorderStyle=FormBorderStyle.Sizable;
                    WindowState=previous;
                }
            };
            view.NavigationCompleted += async delegate(object s, CoreWebView2NavigationCompletedEventArgs e) {
                if (!e.IsSuccess) { Fail("Не удалось открыть окно караоке."); return; }
                if (!test) return;
                for(int i=0;i<80;i++) {
                    if (await view.ExecuteScriptAsync("!!(window.NaBisWindows && document.querySelector('#source option') && document.querySelector('#countArc') && document.querySelector('#songProgress') && !document.querySelector('#wordLine'))")=="true") {
                        Environment.ExitCode=0; break;
                    }
                    await System.Threading.Tasks.Task.Delay(100);
                }
                Close();
            };
            view.Navigate("http://127.0.0.1:8765/");
            web.Focus();
        } catch (Exception ex) { Fail("Не удалось открыть интерфейс. Проверь установку Microsoft Edge WebView2 Runtime.\n"+ex.Message); }
    }
    void StartServer(object sender, EventArgs e) {
        var info = new ProcessStartInfo(Path.Combine(root, @"runtime\python.exe"),
            "-E -s -B -X utf8 server.py --desktop --no-browser");
        info.WorkingDirectory = Path.Combine(root, "app");
        info.CreateNoWindow = true;
        info.UseShellExecute = false;
        info.RedirectStandardInput = true;
        info.RedirectStandardOutput = true;
        if (Directory.Exists(Path.Combine(root, "models")) && String.IsNullOrEmpty(info.EnvironmentVariables["NABIS_MODELS"]))
            info.EnvironmentVariables["NABIS_MODELS"] = Path.Combine(root, "models");
        host.StartInfo=info;
        try {
            host.OutputDataReceived += delegate(object s, DataReceivedEventArgs line) {
                if (!closing && line.Data=="NABIS_READY") BeginInvoke(new Action(Connect));
            };
            host.Start();
            host.BeginOutputReadLine();
            host.Exited += delegate {
                if (!closing && !IsDisposed) BeginInvoke(new Action(delegate {
                    Fail("Не удалось запустить караоке. Закрой предыдущую копию программы и запусти «На бис» снова.");
                }));
            };
            host.EnableRaisingEvents=true;
        } catch (Exception ex) { Fail(ex.Message); }
    }
    void StopServer(object sender, FormClosingEventArgs e) {
        closing=true;
        web.Dispose();
        try {
            if (!host.HasExited) { host.StandardInput.Close(); host.WaitForExit(7000); }
        } catch (InvalidOperationException) {}
    }
}
